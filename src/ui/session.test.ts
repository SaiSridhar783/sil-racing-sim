import { beforeAll, describe, expect, test } from "bun:test";
import type { Scenario } from "../bench/scenario.ts";
import { type Build, openBuild } from "../host/firmware.ts";
import { Session } from "./session.ts";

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

test("a replay gives the stopping distances and cannot be rewound", async () => {
  const { SCENARIOS } = await import("../bench/scenarios.ts");
  const session = await racing();
  await session.watch(SCENARIOS.find(({ id }) => id === "ABS-1") as Scenario, ecu);
  expect(session.canRewind).toBe(false);
  run(session, 15);
  expect(session.finished).toBe(true);
  const metres = session.results.map((result) => Number(/: (\d+) m$/.exec(result)![1]));
  expect(metres).toHaveLength(2);
  expect(metres[0]).toBeLessThan(metres[1] * 0.9);
});
