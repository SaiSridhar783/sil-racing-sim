import { beforeAll, expect, test } from "bun:test";
import { WALKING_PACE } from "../bench/measures.ts";
import { Player } from "../bench/scenario.ts";
import { SCENARIOS } from "../bench/scenarios.ts";
import { type Build, openBuild } from "../host/firmware.ts";
import { BELIEFS, DECISIONS, REASON, REASONS_BYTES, REASONS_LAYOUT, type ReasonName } from "../host/reasons.gen.ts";
import { Sim } from "../host/sim.ts";
import { Recorder, TRUTHS } from "./recorder.ts";

const load = async (name: string) =>
  openBuild(name, await Bun.file(new URL(`../../builds/${name}.wasm`, import.meta.url)).arrayBuffer());

let rig: Build;
let ecu: Build;
beforeAll(async () => {
  [rig, ecu] = await Promise.all([load("rig"), load("ecu")]);
});

/** A car on the circuit that brakes hard from the first second on. */
async function braking() {
  const sim = await Sim.create({ rig, ecu, params: { start_speed: 50, start_s: 100 } });
  const recorder = new Recorder(sim);
  const drive = (ticks: number) => {
    for (; ticks > 0; ticks--) {
      sim.step();
      recorder.record();
    }
  };
  drive(1000);
  sim.set("in_throttle", 0);
  sim.set("in_brake", 1);
  return { sim, recorder, drive };
}

/** What a recorder should give back for the tick just done. */
function now(sim: Sim) {
  const table = sim.reasons()!;
  return {
    tick: sim.tick,
    truth: Object.fromEntries(TRUTHS.map((channel) => [channel, Math.fround(sim.get(channel))])),
    firmware: {
      why: Object.fromEntries(DECISIONS.map((slot, i) => [slot, REASON[table.getUint8(4 + i)]])),
      believed: Object.fromEntries(BELIEFS.map((belief, i) => [belief, table.getFloat32(4 + DECISIONS.length + 4 * i, true)])),
    },
  };
}

/** A car that has decided this about its front left brake, one reason per sample. */
function deciding(...reasons: ReasonName[]) {
  const table = new DataView(new ArrayBuffer(REASONS_BYTES));
  table.setUint32(0, REASONS_LAYOUT, true);
  const sim = { tick: 1, get: () => sim.tick, reasons: () => table };
  const recorder = new Recorder(sim as unknown as Sim);
  for (const reason of reasons) {
    table.setUint8(4, REASON.indexOf(reason));
    recorder.record();
    sim.tick += 2;
  }
  return recorder;
}

test("gives back what was true and what the firmware said, for every tick", async () => {
  const { sim, recorder, drive } = await braking();
  const then = [];
  for (let i = 0; i < 40; i++) {
    drive(i === 0 ? 1 : 14);
    then.push(now(sim));
  }
  expect(then.map(({ tick }) => recorder.at(tick) as unknown)).toEqual(then);
  // Between two samples the last one is still in force.
  expect(recorder.at(then[5].tick + 1)).toEqual(recorder.at(then[5].tick));
  expect(recorder.at(0)).toBeNull();
  expect(recorder.at(sim.tick + 1)).toEqual(recorder.at(sim.tick));
  expect(recorder.at(sim.tick + 2)).toBeNull();
});

test("a rewind takes back what came after it, and the car may then do something else", async () => {
  const { sim, recorder, drive } = await braking();
  drive(500);
  const moment = sim.save();
  const before = recorder.at(1499);
  drive(500);
  const abandoned = recorder.at(1999)!;
  sim.restore(moment);
  recorder.rewind();
  expect(recorder.at(1501)).toBeNull();
  expect(recorder.at(1999)).toBeNull();
  expect(recorder.lowest(["vx"], 1.501, 2)).toBeNull();
  expect(recorder.at(1499)).toEqual(before);
  sim.set("in_brake", 0);
  drive(500);
  expect(recorder.at(1999)!.truth.master_bar).toBeLessThan(abandoned.truth.master_bar);
});

test("remembers one minute, and a rewind does not bring back what was written over", async () => {
  const { sim, recorder, drive } = await braking();
  drive(59_000);
  expect(recorder.at(1)).not.toBeNull();
  const moment = sim.save();
  drive(2000);
  expect(recorder.at(2000)).toBeNull();
  expect(recorder.at(2001)!.tick).toBe(2001);
  sim.restore(moment);
  recorder.rewind();
  expect(recorder.at(2000)).toBeNull();
  expect(recorder.at(60_000)!.tick).toBe(59_999);
  recorder.reset();
  expect(recorder.at(2001)).toBeNull();
});

test("an ECU without power says nothing, and the truth is still there", async () => {
  const { sim, recorder, drive } = await braking();
  drive(200);
  sim.rebootEcu(100);
  drive(200);
  expect(recorder.at(1251)!.firmware).toBeNull();
  expect(recorder.at(1251)!.truth.vx).toBeGreaterThan(10);
  expect(recorder.at(1399)!.firmware!.why.brake_fl).toBe("PowerUpRelease");
  expect(recorder.explains).toBe(true);
});

test("a decision that lasts less than 6 ms is left out of the changes", () => {
  const recorder = deciding(
    "PedalDecides", "PedalDecides", "PedalDecides", "WheelTooSlow", "WheelTooSlow", "PedalDecides", "PedalDecides", "PedalDecides",
    "GripToSpare", "GripToSpare", "GripToSpare", "GripToSpare");
  expect(recorder.changes("brake_fl", 11, 100)).toEqual([{ tick: 1, why: "PedalDecides" }, { tick: 17, why: "GripToSpare" }]);
  expect(recorder.changes("brake_fl", 19, 2)).toEqual([{ tick: 17, why: "GripToSpare" }]);
});

test("a rule steps in when it changes what the driver gets", () => {
  const recorder = deciding("PedalDecides", "TooSlowForAbs", "AbsOff", "Nothing", "WheelTooSlow", "PedalDecides");
  expect(recorder.acts(["brake_fl"], 0, 0.008)).toBe(false);
  expect(recorder.acts(["brake_fl"], 0, 0.009)).toBe(true);
  expect(recorder.acts(["brake_fr", "torque"], 0, 0.009)).toBe(false);
  expect(recorder.acts(["brake_fl"], 0.011, 1)).toBe(false);
});

test("the lowest value counts the sample that was in force when the time began", () => {
  const recorder = deciding("Nothing", "Nothing", "Nothing");
  expect(recorder.lowest(["rpm", "vx"], 0.004, 0.005)).toBe(3);
  expect(recorder.lowest(["rpm"], 0.007, 1)).toBeNull();
});

test("what the firmware says of an emergency stop is true of itself", async () => {
  const sim = await Sim.create({ rig, ecu });
  const recorder = new Recorder(sim);
  const player = new Player(SCENARIOS.find(({ id }) => id === "ABS-1")!.runs[0], sim, []);
  const seen = { WheelTooSlow: 0, GripToSpare: 0, worst: 0 };
  while (!player.ended) {
    player.advance(1);
    recorder.record();
    if (sim.tick % 2 === 0) continue;
    const { truth, firmware } = recorder.at(sim.tick)!;
    const { why, believed } = firmware!;
    // It knows nothing before the first wheel speed has come.
    if (truth.vx > WALKING_PACE && why.speed !== "Nothing") seen.worst = Math.max(seen.worst, Math.abs(believed.car_speed - truth.vx));
    if (truth.vx < 3) continue;
    for (const wheel of ["fl", "fr", "rl", "rr"] as const) {
      const reason = why[`brake_${wheel}`];
      if (reason !== "WheelTooSlow" && reason !== "GripToSpare") continue;
      seen[reason]++;
      const beyond = -believed[`slip_${wheel}`] - believed.slip_target;
      expect(reason === "WheelTooSlow" ? beyond : -beyond).toBeGreaterThan(-0.0001);
    }
  }
  expect(Math.min(seen.WheelTooSlow, seen.GripToSpare)).toBeGreaterThan(1000);
  // The limit of REF-1, m/s.
  expect(seen.worst).toBeLessThan(1);
});
