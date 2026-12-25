import { describe, expect, test } from "bun:test";
import type { Channel } from "../host/names.gen.ts";
import type { Sim } from "../host/sim.ts";
import { Opening } from "./opening.ts";
import type { Plot } from "./quantities.ts";
import { gapBetween, Trail } from "./trail.ts";

const LAP = 1000;

/** A car on a round track that waits, then drives at a steady speed. */
class SteadyCar {
  tick = 0;
  readonly track = { length: LAP };
  constructor(private s: number, private readonly speed: number, private readonly waits = 0) {}
  get(channel: Channel): number {
    if (channel === "s") return this.s;
    if (channel === "engine_torque") return this.tick % 2 ? 100 : 300;
    return channel === "speed" ? this.speed : channel === "rpm" ? this.tick : 0;
  }
  step(): void {
    if (this.tick >= this.waits) this.s = (this.s + this.speed / 1000) % LAP;
    this.tick++;
  }
}

function race(cars: SteadyCar[], ms: number): Trail[] {
  const trails = cars.map((car) => new Trail(car as unknown as Sim));
  for (let i = 0; i < ms; i++) {
    for (const [j, car] of cars.entries()) {
      car.step();
      trails[j].record();
    }
  }
  return trails;
}

describe("time gap", () => {
  test("is the time between two cars passing the same place", () => {
    const [a, b] = race([new SteadyCar(LAP - 8, 50), new SteadyCar(LAP - 8, 50, 300)], 4000);
    expect(gapBetween(a, b, 4)).toBeCloseTo(0.3, 2);
    expect(gapBetween(b, a, 4)).toBeCloseTo(-0.3, 2);
  });
  test("keeps counting after a lap and across the start line", () => {
    const [a, b] = race([new SteadyCar(LAP - 8, 50), new SteadyCar(LAP - 8, 40)], 30_000);
    expect(a.distance).toBeCloseTo(1492, 0);
    expect(gapBetween(a, b, 30)).toBeCloseTo(30 - 1200 / 50, 1);
  });
  test("does not count the time both cars wait on the grid", () => {
    const [a, b] = race([new SteadyCar(LAP - 8, 50, 2000), new SteadyCar(LAP - 8, 50, 2100)], 2200);
    expect(gapBetween(a, b, 2.2)).toBeCloseTo(0.1, 2);
  });
});

describe("what the charts show", () => {
  const plot = (channel: Channel) => ({ of: (get: (channel: Channel) => number) => get(channel) }) as Plot;
  const [clock, torque] = [plot("rpm"), plot("engine_torque")];

  test("is known where the car has been, for the last two kilometres", () => {
    const [trail] = race([new SteadyCar(LAP - 150, 50)], 60_000);
    expect(trail.distance).toBeCloseTo(2850, 0);
    expect([-150, 2851, 801].map((metre) => trail.valueAt(clock, metre))).toEqual([null, null, null]);
    for (const metre of [803, 2000, 2849]) expect(trail.valueAt(clock, metre + 0.7)).toBeCloseTo((metre + 150) * 20, -2);
  });

  test("engine torque is the mean over a metre", () => {
    const [trail] = race([new SteadyCar(0, 50)], 1000);
    expect(trail.valueAt(torque, 20)).toBeCloseTo(200, 6);
  });

  test("is the same again after a rewind", () => {
    const car = new SteadyCar(0, 50);
    const trail = new Trail(car as unknown as Sim);
    const drive = (ms: number) => {
      for (let i = 0; i < ms; i++) {
        car.step();
        trail.record();
      }
    };
    const shown = () => Array.from({ length: 2600 }, (_, metre) => [trail.valueAt(clock, metre), trail.valueAt(torque, metre)]);
    drive(40_013);
    const moment = trail.save();
    const { tick } = car;
    const s = car.get("s");
    drive(10_000);
    const first = shown();
    trail.restore(moment);
    expect([trail.valueAt(clock, 2001), trail.valueAt(clock, 400)]).toEqual([null, null]);
    expect(trail.valueAt(clock, 1000)).not.toBeNull();
    Object.assign(car, { tick, s });
    drive(10_000);
    expect(shown()).toEqual(first);
  });
});

describe("opening", () => {
  const car = (x: number) => ({ get: (channel: Channel) => (channel === "x" ? x : 0) });
  const opening = new Opening();
  const at = (time: number, lockedAt: number | null = null) =>
    opening.at({ time, lockedAt, cars: [car(300), car(290)] });

  test("the lamps go out when the drivers release the launch button", () => {
    expect([0, 0.41, 1.99, 2].map((time) => at(time)!.lamps)).toEqual([1, 2, 5, null]);
  });
  test("slows down only while the first wheel is locked", () => {
    expect([10, 10.8, 11.8].map((time) => at(time, 10.7)!.pace)).toEqual([1, 0.35, 1]);
  });
  test("hands over to the trackside cameras and ends", () => {
    expect(at(15.6)!.shot).not.toBeNull();
    expect(at(15.7)!.shot).toBeNull();
    expect(at(30)).toBeNull();
  });
});
