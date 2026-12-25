import { beforeAll, describe, expect, test } from "bun:test";
import type { Scenario } from "../bench/scenario.ts";
import { type Build, openBuild } from "../host/firmware.ts";
import { Sim } from "../host/sim.ts";
import { laps } from "../bench/laps.ts";
import { driveAgain, pack, ROLLING, type Tape, tapeOf, unpack } from "../host/tape.ts";
import { Session } from "./session.ts";
import { ENGINES } from "./teardown/engines.ts";

const load = async (name: string) =>
  openBuild(name, await Bun.file(new URL(`../../builds/${name}.wasm`, import.meta.url)).arrayBuffer());

let rig: Build;
let ecu: Build;
beforeAll(async () => {
  [rig, ecu] = await Promise.all([load("rig"), load("ecu")]);
});

const racing = () => Session.create(rig, ecu);

function run(session: Session, seconds: number): void {
  for (let tenth = 0; tenth < seconds * 10; tenth++) session.advance(0.1);
}

const tickOf = (session: Session) => session.cars[0].sim.tick;
const state = (session: Session) => ({
  cars: session.cars.map(({ sim, trail }) => ({ tick: sim.tick, print: sim.fingerprint(), distance: trail.distance, trail: trail.timeAt(100) })),
  gap: session.gap,
});

describe("rewind", () => {
  test("goes back at least the seconds asked for, both cars together", async () => {
    const session = await racing();
    run(session, 12.5);
    session.rewind(5);
    expect(session.cars.map(({ sim }) => sim.tick)).toEqual([7000, 7000]);
  });

  test("continues bit for bit as it did the first time, charts and gap included", async () => {
    const session = await racing();
    run(session, 9);
    const before = state(session);
    run(session, 5);
    session.rewind(5);
    expect(state(session)).toEqual(before);
    run(session, 5);
    const again = state(session);
    session.rewind(5);
    run(session, 5);
    expect(state(session)).toEqual(again);
  });

  test("reaches ten seconds back and no further", async () => {
    const session = await racing();
    run(session, 14);
    session.rewind(5);
    session.rewind(5);
    expect(tickOf(session)).toBe(4000);
    session.rewind(5);
    expect(tickOf(session)).toBe(4000);
  });

  test("stops at the start of a young run", async () => {
    const session = await racing();
    run(session, 2);
    session.rewind(5);
    expect(tickOf(session)).toBe(0);
  });

  test("keeps the dials as they are now", async () => {
    const session = await racing();
    run(session, 14);
    const locked = () => session.cars[1].sim.get("slip_fl") < -0.9;
    const brakesInto = () => {
      let seen = false;
      for (let tenth = 0; tenth < 40; tenth++) {
        session.advance(0.1);
        seen ||= locked();
      }
      return seen;
    };
    session.rewind(5);
    expect(brakesInto()).toBe(true);
    session.turnDial(1, "dial_abs", 5);
    session.rewind(4);
    expect(session.dial(1, "dial_abs")).toBe(5);
    expect(brakesInto()).toBe(false);
  });

  test("a restart and another firmware begin a new history", async () => {
    const session = await racing();
    run(session, 8);
    session.restart();
    session.rewind(5);
    expect(tickOf(session)).toBe(0);
    run(session, 8);
    await session.install(1, ecu);
    session.rewind(5);
    expect(tickOf(session)).toBe(0);
  });
});

describe("engines", () => {
  test("the rig has the same engines in the same order", async () => {
    const session = await racing();
    for (const { id, redline } of ENGINES) {
      session.fitEngine(0, id);
      expect(session.cars[0].sim.get("redline")).toBe(redline);
    }
  });

  test("another engine sends both cars back to the grid and changes one of them", async () => {
    const session = await racing();
    run(session, 4);
    const usual = state(session).cars;
    session.fitEngine(1, "v6");
    expect(session.cars.map(({ sim }) => sim.tick)).toEqual([0, 0]);
    expect([session.engineOf(0).id, session.engineOf(1).id]).toEqual(["flat-6", "v6"]);
    run(session, 4);
    expect(state(session).cars[0]).toEqual(usual[0]);
    expect(state(session).cars[1]).not.toEqual(usual[1]);
    expect(session.cars[1].sim.get("ecu_dtc")).toBe(0);
  });

  test("stays in the car through a rewind, a restart, another scene and another firmware", async () => {
    const session = await racing();
    session.fitEngine(0, "i4");
    const redline = () => session.cars[0].sim.get("redline");
    run(session, 9);
    const before = state(session);
    run(session, 5);
    session.rewind(5);
    expect(state(session)).toEqual(before);
    expect(redline()).toBe(6800);
    session.enter("drive");
    expect(redline()).toBe(6800);
    await session.install(0, ecu);
    expect(redline()).toBe(6800);
    expect(session.engineOf(0).id).toBe("i4");
  });
});

describe("a hidden fault", () => {
  const breakage = { at: 3000, act: (sim: Sim) => sim.set("fault_drag_fl", 6) };
  const prints = (session: Session) => session.cars.map(({ sim }) => sim.fingerprint());
  const same = ([a, b]: string[]) => a === b;

  test("comes at its tick, and until then both cars are one and the same", async () => {
    const session = await racing();
    session.investigate(breakage);
    for (let ms = 0; ms < 3000; ms++) session.advance(0.001);
    expect(tickOf(session)).toBe(3000);
    expect(same(prints(session))).toBe(true);
    // In frames of another length the fault still comes at the same tick.
    run(session, 1);
    expect(same(prints(session))).toBe(false);
    const [, broken] = prints(session);
    session.restart();
    run(session, 4);
    expect(prints(session)[1]).toBe(broken);
  });

  test("breaks the car again in the same way after a rewind", async () => {
    const session = await racing();
    session.investigate(breakage);
    run(session, 6);
    const before = state(session);
    session.rewind(5);
    expect(tickOf(session)).toBe(1000);
    expect(same(prints(session))).toBe(true);
    run(session, 5);
    expect(state(session)).toEqual(before);
  });

  test("is the only difference: nobody turns a dial or swaps an engine", async () => {
    const session = await racing();
    session.fitEngine(0, "v8");
    session.investigate(null);
    session.turnDial(1, "dial_abs", 8);
    expect(session.engineOf(0).id).toBe("flat-6");
    run(session, 20);
    expect(same(prints(session))).toBe(true);
    session.enter("race");
    expect(session.engineOf(0).id).toBe("v8");
  });

  test("a test on the pad leaves the race where it stood", async () => {
    const { onPad } = await import("./mystery/pad.ts");
    const session = await racing();
    session.investigate(breakage);
    run(session, 5);
    const before = state(session);
    await session.watch(onPad("straight", breakage), ecu, ({ track }) => `${track.length} m of road`);
    expect([session.sealed, session.scene]).toEqual([true, "replay"]);
    run(session, 8);
    expect(session.results).toEqual(["the healthy one: 0 m of road", "yours: 0 m of road"]);
    session.resume();
    expect([session.scene, session.finished, session.canRewind]).toEqual(["mystery", false, true]);
    expect(state(session)).toEqual(before);
  });
});

describe("the second circuit", () => {
  const lengths = (session: Session) => session.cars.map(({ sim }) => Math.round(sim.track.length));

  test("is there after the next start, and the first one comes back as it was", async () => {
    const session = await racing();
    run(session, 3);
    const first = state(session);
    session.moveTo(2);
    session.restart();
    expect([session.venue, ...lengths(session)]).toEqual([{ venue: 2 }, 3905, 3905]);
    session.moveTo(0);
    session.restart();
    run(session, 3);
    expect(state(session)).toEqual(first);
  });

  test("is not used for a mystery fault, and a scenario brings its own", async () => {
    const session = await racing();
    session.moveTo(2);
    session.enter("mystery");
    expect([session.circuit, ...lengths(session)]).toEqual([0, 3986, 3986]);
    await session.watch(laps.find(({ id }) => id === "LAP-3")!, ecu);
    expect(session.circuit).toBe(2);
    await session.watch(laps.find(({ id }) => id === "LAP-1")!, ecu);
    expect(session.circuit).toBe(0);
  });

  test("a lap of it survives the way through a link and brings its circuit", async () => {
    const sim = await Sim.create({ rig, ecu, params: { ...ROLLING, venue: 2 } });
    while (sim.get("last_lap") === 0) sim.step();
    const tape = await unpack(await pack(tapeOf(sim, ecu, { rewinds: 0, slow: false })));
    expect(await driveAgain(tape, rig, ecu)).toEqual({ time: sim.get("last_lap"), clean: true, same: true });
    const session = await racing();
    await session.chase(tape, ecu);
    expect([session.circuit, ...lengths(session)]).toEqual([2, 3905, 3905]);
    session.moveTo(0);
    session.restart();
    expect([session.circuit, session.chased]).toEqual([0, null]);
  }, 30_000);
});

describe("a recorded lap", () => {
  const SECONDS = 9;
  /** Not a good drive, but one by hand: a new throttle, brake and steering angle now and then, and a turned dial. */
  async function recorded(): Promise<{ tape: Tape; print: string }> {
    const sim = await Sim.create({ rig, ecu, params: { ...ROLLING, engine: 2, dial_tc: 3, dial_abs: 0 } });
    while (sim.tick < SECONDS * 1000) {
      const beat = sim.tick / 250;
      if (Number.isInteger(beat)) {
        sim.set("in_steer", ((beat % 5) - 2) / 64);
        sim.set("in_throttle", beat % 3 ? 1 : 0.5);
        sim.set("in_brake", beat % 7 ? 0 : 0.25);
      }
      if (sim.tick === 4000) sim.set("dial_abs", 6);
      sim.step();
    }
    return { tape: tapeOf(sim, ecu, { rewinds: 0, slow: false }), print: sim.fingerprint() };
  }

  test("is repeated by car B to the last bit, also after a rewind", async () => {
    const { tape, print } = await recorded();
    const session = await racing();
    await session.chase(tape, ecu);
    expect([session.chased, session.engineOf(0).id, session.dial(1, "dial_tc")]).toEqual([tape, "v8", 3]);
    session.turnDial(1, "dial_abs", 11);
    run(session, 7);
    session.rewind(4);
    expect(tickOf(session)).toBe(3000);
    run(session, SECONDS - 3);
    expect(session.cars[1].sim.fingerprint()).toBe(print);
  });

  test("stays with its scene, its engine and its firmware", async () => {
    const { tape } = await recorded();
    const session = await racing();
    await session.chase(tape, ecu);
    session.enter("race");
    expect(session.chased).toBeNull();
    session.enter("drive");
    expect(session.chased).toBe(tape);
    session.fitEngine(0, "v6");
    expect(session.chased).toBe(tape);
    session.fitEngine(1, "v6");
    expect(session.chased).toBeNull();
    await session.chase(tape, ecu);
    session.dismiss();
    expect(session.chased).toBeNull();
  });

  test("a lap of the driver model is over once and is not a person's", async () => {
    const session = await racing();
    const ends: (Tape | null)[] = [];
    session.onFinish = (tape) => ends.push(tape);
    session.enter("drive");
    run(session, 84);
    expect(ends).toEqual([]);
    run(session, 6);
    expect(ends).toEqual([null]);
    session.rewind(5);
    run(session, 5);
    expect(ends).toEqual([null, null]);
  });
});

test("a replay gives the stopping distances and cannot be rewound", async () => {
  const { SCENARIOS } = await import("../bench/scenarios.ts");
  const session = await racing();
  session.fitEngine(0, "v8");
  await session.watch(SCENARIOS.find(({ id }) => id === "ABS-1") as Scenario, ecu);
  expect(session.engineOf(0).id).toBe("flat-6");
  expect(session.canRewind).toBe(false);
  run(session, 15);
  expect(session.finished).toBe(true);
  const metres = session.results.map((result) => Number(/: (\d+) m$/.exec(result)![1]));
  expect(metres).toHaveLength(2);
  expect(metres[0]).toBeLessThan(metres[1] * 0.9);
});
