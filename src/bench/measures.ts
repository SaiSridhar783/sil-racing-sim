// What the scenarios measure. Pure functions over logs; one array element is one millisecond.

import { TROUBLE, type Channel } from "../host/names.gen.ts";
import type { Log } from "./scenario.ts";

export const WHEELS = ["fl", "fr", "rl", "rr"] as const;
export type Wheel = (typeof WHEELS)[number];
export type PerWheel<Quantity extends string> = `${Quantity}_${Wheel}`;

/** Brake regulations stop judging below this speed: a wheel may lock at walking pace. */
export const WALKING_PACE = 15 / 3.6;
const LOCKED = -0.9;

export const degrees = (radians: number) => (radians * 180) / Math.PI;

/** Milliseconds from `from` until `holds`; Infinity, which no check accepts, if it never does. */
export function delay(log: { ticks: number }, from: number, holds: (tick: number) => boolean): number {
  for (let tick = from; tick < log.ticks; tick++) if (holds(tick)) return tick - from;
  return Infinity;
}

/** Milliseconds from `from` until `holds` stays true up to `to`. */
export function settling(from: number, to: number, holds: (tick: number) => boolean): number {
  let tick = to;
  while (tick > from && holds(tick - 1)) tick--;
  return tick - from;
}

/** Longest unbroken time `holds`, in milliseconds. */
export function longest(from: number, to: number, holds: (tick: number) => boolean): number {
  let best = 0;
  let run = 0;
  for (let tick = from; tick < to; tick++) {
    run = holds(tick) ? run + 1 : 0;
    best = Math.max(best, run);
  }
  return best;
}

export const highest = (column: Float64Array, from = 0, to = column.length) =>
  column.subarray(from, to).reduce((a, b) => Math.max(a, b), -Infinity);

export const lowest = (column: Float64Array, from = 0, to = column.length) =>
  column.subarray(from, to).reduce((a, b) => Math.min(a, b), Infinity);

/** Largest deviation from zero, either way. */
export const largest = (column: Float64Array, from = 0, to = column.length) =>
  column.subarray(from, to).reduce((a, b) => Math.max(a, Math.abs(b)), 0);

/** 0 for an empty window. */
export function mean(column: Float64Array, from = 0, to = column.length): number {
  const window = column.subarray(from, to);
  return window.reduce((a, b) => a + b, 0) / Math.max(1, window.length);
}

/** The tick at which a stop that began at `from` drops below `speed`, or the end of the log. */
export const slowerThan = (log: Log<"speed">, speed: number, from: number) =>
  Math.min(log.ticks, from + delay(log, from, (tick) => log.speed[tick] < speed));

/** Metres travelled from `from` to the end of the log. */
export const distance = (log: Log<"speed">, from: number) =>
  log.speed.subarray(from).reduce((metres, speed) => metres + speed * 0.001, 0);

/**
 * Tyre force used over tyre force available, all four wheels, from 0.2 s after the pedal to walking pace.
 * The first 0.2 s belong to the hydraulics. 0 if the car is that slow already.
 */
export function gripUsed(log: Log<"speed" | PerWheel<"fx" | "fy" | "f_max">>, pedal: number): number {
  const end = slowerThan(log, WALKING_PACE, pedal);
  let used = 0;
  let available = 0;
  for (const wheel of WHEELS) {
    const fx = log[`fx_${wheel}` as const];
    const fy = log[`fy_${wheel}` as const];
    const most = log[`f_max_${wheel}` as const];
    for (let tick = pedal + 200; tick < end; tick++) {
      used += Math.hypot(fx[tick], fy[tick]);
      available += most[tick];
    }
  }
  return available > 0 ? used / available : 0;
}

/**
 * Longest unbroken time with a wheel locked above walking pace, in milliseconds. Wheels that take turns
 * count as one lock: the car is short of a wheel all the same.
 */
export function lockTime(log: Log<"speed" | PerWheel<"slip">>, from = 0, wheels: readonly Wheel[] = WHEELS): number {
  const slips = wheels.map((wheel) => log[`slip_${wheel}` as const]);
  return longest(from, log.ticks, (tick) => log.speed[tick] > WALKING_PACE && slips.some((slip) => slip[tick] < LOCKED));
}

/** Largest angle between where the car points and where it goes, in degrees, above walking pace. */
export const sideslip = (log: Log<"speed" | "beta">, from: number) =>
  degrees(largest(log.beta.map((angle, tick) => (log.speed[tick] > WALKING_PACE ? angle : 0)), from));

/** Milliseconds from `from` until the ECU reports this trouble code. */
export function reportedAfter(log: Log<"ecu_dtc">, from: number, code: (typeof TROUBLE)[number]): number {
  const bit = 1 << TROUBLE.indexOf(code);
  return delay(log, from, (tick) => (log.ecu_dtc[tick] & bit) !== 0);
}

/** Channel names of all four wheels, for `record`. */
export const perWheel = <Quantity extends string>(...quantities: Quantity[]) =>
  quantities.flatMap((quantity) => WHEELS.map((wheel) => `${quantity}_${wheel}` as PerWheel<Quantity> & Channel));
