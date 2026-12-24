import { describe, expect, test } from "bun:test";
import type { Channel } from "../host/names.gen.ts";
import type { Sim } from "../host/sim.ts";
import { Opening } from "./opening.ts";
import { gapBetween, Trail } from "./trail.ts";

const LAP = 1000;

/** A car on a round track that waits, then drives at a steady speed. */
class SteadyCar {
  tick = 0;
  readonly track = { length: LAP };
  constructor(private s: number, private readonly speed: number, private readonly waits = 0) {}
  get(channel: Channel): number {
    if (channel === "s") return this.s;
    return channel === "speed" ? this.speed : 0;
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
