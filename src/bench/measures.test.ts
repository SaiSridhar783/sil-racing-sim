import { describe, expect, test } from "bun:test";
import { delay, distance, gripUsed, lockTime, longest, mean, settling, sideslip, WHEELS } from "./measures.ts";

/** A log of `ticks` milliseconds; channels not given are zero. */
function log(ticks: number, channels: Record<string, (tick: number) => number>): any {
  const columns = new Proxy({} as Record<string, unknown>, {
    get: (known, name: string) =>
      (known[name] ??= name === "ticks" ? ticks : Float64Array.from({ length: ticks }, (_, tick) => channels[name]?.(tick) ?? 0)),
  });
  return columns;
}

const everyWheel = (quantity: string, value: (tick: number) => number) =>
  Object.fromEntries(WHEELS.map((wheel) => [`${quantity}_${wheel}`, value]));

describe("time", () => {
  test("delay counts from the event, and is infinite when nothing happens or the event never came", () => {
    expect(delay({ ticks: 100 }, 20, (tick) => tick >= 50)).toBe(30);
    expect(delay({ ticks: 100 }, 20, () => false)).toBe(Infinity);
    expect(delay({ ticks: 100 }, Infinity, () => true)).toBe(Infinity);
  });

  test("settling ignores a condition that holds only for a while", () => {
    const holds = (tick: number) => (tick >= 30 && tick < 40) || tick >= 60;
    expect(settling(20, 100, holds)).toBe(40);
    expect(settling(20, 100, () => true)).toBe(0);
    expect(settling(20, 100, () => false)).toBe(80);
  });

  test("longest finds the longest unbroken stretch inside the window", () => {
    const holds = (tick: number) => tick < 40 || (tick >= 50 && tick < 60);
    expect(longest(0, 100, holds)).toBe(40);
    expect(longest(35, 100, holds)).toBe(10);
  });
});

test("distance from 50 m/s at 10 m/s² is v² / 2a", () => {
  const stop = log(6000, { speed: (tick) => (tick < 1000 ? 50 : 50 - (tick - 1000) / 100) });
  expect(distance(stop, 1000)).toBeCloseTo(125, 1);
});

test("mean of an empty window is 0", () => {
  expect(mean(new Float64Array([3, 5]))).toBe(4);
  expect(mean(new Float64Array([3, 5]), 2)).toBe(0);
});

describe("grip used", () => {
  const forces = { ...everyWheel("fx", () => -300), ...everyWheel("fy", () => 400), ...everyWheel("f_max", () => 1000) };

  test("combines braking and cornering force", () => {
    expect(gripUsed(log(1000, { speed: () => 50, ...forces }), 0)).toBeCloseTo(0.5, 9);
  });

  test("ignores the first 0.2 s and everything after the car first reaches 15 km/h", () => {
    const outside = (tick: number) => tick < 300 || tick >= 700;
    const run = { speed: (tick: number) => (tick < 700 ? 50 : 4), ...forces, ...everyWheel("fx", (tick) => (outside(tick) ? 0 : -300)) };
    expect(gripUsed(log(1000, run), 100)).toBeCloseTo(0.5, 9);
  });

  test("is 0, not NaN, for a car that hardly moves", () => {
    expect(gripUsed(log(1000, { speed: () => 1, ...forces }), 0)).toBe(0);
  });
});

describe("lock time", () => {
  test("starts anew when the wheel turns, and joins wheels that take turns", () => {
    const front = (tick: number) => ((tick >= 100 && tick < 150) || (tick >= 200 && tick < 230) ? -1 : -0.1);
    const rear = (tick: number) => (tick >= 230 && tick < 270 ? -1 : -0.1);
    expect(lockTime(log(500, { speed: () => 50, slip_fl: front }))).toBe(50);
    expect(lockTime(log(500, { speed: () => 50, slip_fl: front, slip_rr: rear }))).toBe(70);
    expect(lockTime(log(500, { speed: () => 50, slip_fl: front, slip_rr: rear }), 160, ["rl", "rr"])).toBe(40);
  });

  test("does not count below 15 km/h, nor wheelspin", () => {
    expect(lockTime(log(500, { speed: (tick) => (tick < 30 ? 5 : 4), slip_fl: () => -1 }))).toBe(30);
    expect(lockTime(log(500, { speed: () => 50, slip_rl: () => 1 }))).toBe(0);
  });
});

test("sideslip is in degrees, either way, and only above 15 km/h", () => {
  const run = log(300, { speed: (tick) => (tick < 200 ? 50 : 4), beta: (tick) => (tick < 100 ? 0.1 : tick < 200 ? -0.2 : 1) });
  expect(sideslip(run, 0)).toBeCloseTo(11.459, 3);
});
