import { describe, expect, test } from "bun:test";
import { Bus, type BusFault } from "./bus.ts";
import { openBuild, openFirmware } from "./firmware.ts";
import { MESSAGE, TROUBLE } from "./names.gen.ts";
import { Sim } from "./sim.ts";

const bytes = (file: string) => Bun.file(new URL(`../../builds/${file}`, import.meta.url)).arrayBuffer();
const rig = await openBuild("rig", await bytes("rig.wasm"));
const ecu = await openFirmware("release", await bytes("ecu.wasm"));

/** A complete firmware by the ABI whose timer interrupt hits `unreachable`. */
const crashingFirmware = () => {
  const section = (id: number, ...body: number[]) => [id, body.length, ...body];
  const name = (text: string) => [text.length, ...new TextEncoder().encode(text)];
  return new Uint8Array([
    0, 0x61, 0x73, 0x6d, 1, 0, 0, 0,
    ...section(1, 3, 0x60, 0, 0, 0x60, 0, 1, 0x7f, 0x60, 3, 0x7f, 0x7f, 0x7f, 0),
    ...section(3, 4, 1, 0, 2, 0),
    ...section(7, 4, ...name("ecu_version"), 0, 0, ...name("ecu_init"), 0, 1, ...name("ecu_can_rx"), 0, 2, ...name("ecu_tick"), 0, 3),
    ...section(10, 4, 4, 0, 0x41, 0, 0x0b, 2, 0, 0x0b, 2, 0, 0x0b, 3, 0, 0, 0x0b),
  ]).buffer;
};

describe("bus", () => {
  const run = (faults: BusFault[], ticks = 1000) => {
    const bus = new Bus();
    bus.reset(7, faults);
    const heard: number[][] = [];
    for (let tick = 0; tick < ticks; tick++) {
      for (const f of bus.arrivals(tick)) heard.push([tick, f.id, f.lo, f.hi]);
      bus.send(tick, "rig", 5, tick, -1);
      bus.send(tick, "rig", 3, tick, -1);
    }
    return heard;
  };

  test("delivers after one tick, lowest id first, as unsigned words", () => {
    expect(run([], 3)).toEqual([[1, 3, 0, 0xffffffff], [1, 5, 0, 0xffffffff], [2, 3, 1, 0xffffffff], [2, 5, 1, 0xffffffff]]);
  });

  test("drop loses the stated share of one id only", () => {
    const heard = run([{ kind: "drop", id: 5, rate: 0.2 }]);
    expect(heard.filter(([, id]) => id === 3).length).toBe(999);
    expect(Math.abs(heard.filter(([, id]) => id === 5).length / 999 - 0.8)).toBeLessThan(0.05);
  });

  test("corrupt flips exactly one bit", () => {
    for (const [tick, id, lo, hi] of run([{ kind: "corrupt", id: 5, rate: 1 }])) {
      const flipped = [lo ^ (tick - 1), hi ^ -1].map((word) => (word >>> 0).toString(2).replaceAll("0", "").length);
      expect(flipped[0] + flipped[1]).toBe(id === 5 ? 1 : 0);
    }
  });

  test("freeze repeats the last frame sent before the fault", () => {
    const bus = new Bus();
    bus.reset(7, []);
    bus.send(0, "rig", 5, 11, 0);
    bus.faults = [{ kind: "freeze", id: 5 }];
    bus.send(1, "rig", 5, 22, 0);
    bus.send(2, "rig", 5, 33, 0);
    expect(bus.arrivals(3).map((f) => f.lo)).toEqual([11, 11, 11]);
  });

  test("delay postpones every frame, and the same seed repeats the same faults", () => {
    expect(run([{ kind: "delay", ms: 4 }], 8)[0][0]).toBe(5);
    const faults: BusFault[] = [{ kind: "corrupt", id: 3, rate: 0.5 }, { kind: "drop", id: 5, rate: 0.5 }];
    expect(run(faults)).toEqual(run(faults));
  });
});

describe("sim", () => {
  test("a reset repeats a fresh start bit for bit, and the seed matters", async () => {
    const start = { params: { start_speed: 30, start_s: 100 } };
    const sim = await Sim.create({ rig, ecu, ...start });
    sim.step(3000);
    const first = sim.fingerprint();
    sim.set("grip", 0.3);
    sim.reset(start);
    sim.step(3000);
    expect(sim.fingerprint()).toBe(first);
    sim.reset({ params: { ...start.params, seed: 2 } });
    sim.step(3000);
    expect(sim.fingerprint()).not.toBe(first);
  });

  test("a saved moment continues bit for bit, bus faults included, as often as you like", async () => {
    const faults: BusFault[] = [{ kind: "corrupt", id: MESSAGE.Imu, rate: 0.3 }, { kind: "drop", id: MESSAGE.WheelSpeeds, rate: 0.2 }];
    const sim = await Sim.create({ rig, ecu, params: { start_speed: 40, start_s: 100 }, faults });
    sim.step(1500);
    const moment = sim.save();
    sim.step(2000);
    const first = sim.fingerprint();
    for (let again = 0; again < 2; again++) {
      sim.restore(moment);
      sim.set("dial_abs", 5);
      sim.step(2000);
      expect(sim.fingerprint()).toBe(first);
    }
    sim.restore(moment);
    sim.set("in_brake", 1);
    sim.step(2000);
    expect(sim.fingerprint()).not.toBe(first);
  });

  test("remembers every value written since the reset, and forgets those of an abandoned stretch", async () => {
    const setup = { params: { start_speed: 30, engine: 1 }, faults: [] };
    const sim = await Sim.create({ rig, ecu, ...setup });
    const written = () => {
      const list = [];
      for (let write = sim.written; write; write = write.before) list.unshift([write.tick, write.param, write.value]);
      return list;
    };
    expect(sim.setup).toEqual(setup);
    sim.set("in_steer", NaN); // It is NaN already.
    sim.set("in_brake", 1);
    sim.step(5);
    sim.set("in_brake", 1);
    const moment = sim.save();
    sim.set("in_brake", 0.5);
    sim.step(5);
    sim.restore(moment);
    sim.set("in_brake", NaN);
    sim.set("in_brake", 0);
    expect(written()).toEqual([[0, "in_brake", 1], [5, "in_brake", NaN], [5, "in_brake", 0]]);
    sim.reset();
    expect(written()).toEqual([]);
    expect(sim.setup).toEqual({ params: {}, faults: [] });
  });

  test("parameters stay live after rig_init has grown the memory", async () => {
    const sim = await Sim.create({ rig, ecu, params: { start_speed: 30, start_s: 100 } });
    sim.set("in_brake", 1);
    sim.set("in_throttle", 0);
    sim.step(500);
    expect(sim.get("brake")).toBe(1);
  });

  test("unplugging the ECU's frames reaches the actuators, and the trace shows them as lost", async () => {
    const faults: BusFault[] = [{ kind: "drop", id: MESSAGE.TorqueCmd, rate: 1 }];
    const sim = await Sim.create({ rig, ecu, params: { start_speed: 30 }, faults });
    sim.step(200);
    expect(sim.get("ecu_alive")).toBe(0);
    expect(sim.bus.trace.some((f) => f.id === MESSAGE.TorqueCmd && f.lost)).toBe(true);
  });

  test("an engine the firmware does not know introduces itself, and is noticed if it cannot", async () => {
    const introduced = (sim: Sim) => sim.bus.trace.some(({ id }) => id === MESSAGE.EngineCoding);
    const start = { start_speed: 30, in_throttle: 1 };
    const sim = await Sim.create({ rig, ecu, params: start });
    sim.step(1);
    expect(introduced(sim)).toBe(false);
    sim.reset({ params: { ...start, engine: 2 } });
    sim.step(1);
    expect(introduced(sim)).toBe(true);
    sim.step(1000);
    expect(sim.get("ecu_dtc")).toBe(0);
    sim.reset({ params: { ...start, engine: 2 }, faults: [{ kind: "drop", id: MESSAGE.EngineCoding, rate: 1 }] });
    sim.step(1000);
    expect(sim.get("ecu_dtc")).toBe(1 << TROUBLE.indexOf("WRONG_ENGINE"));
  });

  test("a crashing firmware is reported and the car carries on", async () => {
    const sim = await Sim.create({ rig, ecu: await openBuild("bad", crashingFirmware()), params: { start_speed: 30 } });
    sim.step(100);
    expect(sim.crash).toMatch(/unreachable/i);
    expect(sim.get("time")).toBeCloseTo(0.1, 6);
  });
});

describe("openFirmware", () => {
  test("explains what is wrong with a file it refuses", async () => {
    expect(openFirmware("notes.txt", new TextEncoder().encode("hello").buffer)).rejects.toThrow("not a WebAssembly module");
    expect(openFirmware("rig.wasm", await bytes("rig.wasm"))).rejects.toThrow("does not export ecu_version");
    expect(openFirmware("bad.wasm", crashingFirmware())).rejects.toThrow("crashed on power-up");
  });
});
