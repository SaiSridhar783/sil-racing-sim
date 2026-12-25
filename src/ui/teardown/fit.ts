// Where the systems meet. Metres in the axes of scene/body.ts: x forward from the centre of gravity, y left, z up from the ground.
// The car is mid-engined: driver, engine, clutch, differential, gears, tail.

import { AXLES } from "../scene/body.ts";
import { TYRES } from "../scene/wheel.ts";
import type { Spot } from "./shapes.ts";
import type { Sizes } from "./sizes.ts";

/** Wheel centres. */
export const HUBS = TYRES.map(({ radius, halfTrack }, axle) => ({ x: AXLES[axle], y: halfTrack, z: radius }));

/** The crankshaft and the gearbox input shaft share one axis. Every engine ends at `back`, where the gearbox is bolted on. */
export const CRANK = { z: 0.27, back: -0.98 };
/** A place in the car, seen from the engine. */
export const fromEngine = (sizes: Sizes, [x, y, z]: Spot): Spot => [x - CRANK.back + sizes.back, y, z - CRANK.z];

/** Output flanges of the differential. */
export const DIFFERENTIAL = { x: AXLES[1], y: 0.12, z: 0.31 };
/** Rearmost point of the gearbox. */
export const GEARBOX_END = -1.68;

/** Inner joints of the wishbones: distance in front of and behind the axle, half the distance across the car, heights. */
export const PICKUPS = [
  { along: 0.17, y: 0.31, lower: 0.17, upper: 0.42 },
  { along: 0.18, y: 0.27, lower: 0.18, upper: 0.45 },
] as const;
/** Outer joints of the wishbones on the upright: how far inside the wheel centre, and their heights. */
export const JOINTS = [
  { inset: 0.085, lower: 0.165, upper: 0.49 },
  { inset: 0.085, lower: 0.175, upper: 0.51 },
] as const;
/** Across the car, measured outwards from the wheel centre: the face the wheel is clamped against, the middle of the brake disc
 * and the space for the upright. */
export const CORNER = { wheelFace: 0.045, disc: -0.005, upright: [-0.115, -0.045] } as const;
export const DISCS = [{ radius: 0.195, thickness: 0.034 }, { radius: 0.19, thickness: 0.032 }] as const;
/** What sits on the wheel axis: distances outwards from the wheel centre, radii around the axis. The bell of the brake disc lies on
 * the flange of the hub, the wheel lies on the bell, and one nut in the middle clamps all of it. The first pin points up. */
export const HUB = {
  flange: { face: 0.037, radius: 0.078 },
  spigot: { radius: 0.0435, end: 0.056 },
  pins: { count: 5, circle: 0.0625, radius: 0.0085, end: 0.068 },
  /** Countersunk M6, half way between the pins; they hold the bell while the wheel is off. */
  screws: { count: 5, circle: 0.0625 },
  thread: { radius: 0.0375, end: 0.104 },
  /** Splined hole for the driveshaft, rear only. */
  spline: 0.0165,
  /** Toothed ring for the wheel speed sensor, on the inner end of the hub. */
  ring: { radius: 0.056, from: -0.128, to: -0.118 },
} as const;
/** The calipers sit in front of both axles, their middle `rise` degrees above the horizontal. Two M12 studs stand in the upright, parallel to
 * the line from the axle through the middle of the caliper: `half` to either side of it, on faces `seat` from the axle, `inset` from the middle of
 * the disc towards the car. */
export const CALIPER = { rise: 10, half: 0.0755, seat: 0.125, inset: 0.036 };
/** Eyes of the dampers, bolts along x: on the chassis and on the lower wishbone. Left side; the rear ones pass behind the driveshaft. */
export const DAMPERS = [
  { top: [1.463, 0.385, 0.625], bottom: [1.463, 0.66, 0.19] },
  { top: [-1.262, 0.35, 0.72], bottom: [-1.262, 0.655, 0.2] },
] as const;
/** Bearing blocks of the anti-roll bars, bolted to the subframes. */
export const ROLL_BARS = [
  { x: 1.69, y: 0.25, z: 0.25 },
  { x: -1.08, y: 0.3, z: 0.62 },
] as const;
/** The steering rack lies across the car. */
export const RACK = { x: 1.3, z: 0.21 };
/** Steering column: hub of the steering wheel, joint in front of the bulkhead, pinion. */
export const COLUMN = [[0.42, 0.37, 0.72], [1.06, 0.37, 0.56], [1.3, 0.3, 0.26]] as const;

/** Rubber bushes with upright M12 bolts, left and right: ends of the arms that carry the front of the engine, and lugs of the gearbox. The chassis
 * has a bracket under each. */
export const ENGINE_MOUNTS = { x: -0.36, y: 0.34, z: 0.22 };
export const GEARBOX_MOUNTS = { x: -1.55, y: 0.17, z: 0.2 };
/** Where a hose or loom of the engine ends in a coupling and that of the car begins. Oil runs across the car here, the others along it. */
export const COUPLINGS = {
  waterOut: [-0.3, 0.3, 0.46],
  waterBack: [-0.3, -0.3, 0.46],
  oilToTank: [-0.44, -0.46, 0.34],
  oilToPump: [-0.44, -0.46, 0.24],
  fuel: [-0.28, 0.2, 0.72],
  wiring: [-0.26, -0.15, 0.74],
} as const;
/** The uprights of the rear wing are bolted through the deck to the rear of the chassis here. */
export const WING_MOUNTS = { x: -1.7, y: 0.3, z: 0.84 };

/** The survival cell, from the pedals to the wall in front of the engine. */
export const CELL = { front: 1.02, back: -0.24, floor: 0.1, sill: 0.78, roof: 1.08 };
/** The driver sits on the left. */
export const DRIVER = { x: 0.02, y: 0.37 };

/** Boxes that belong to one system but must be left free by the others: centre and size. */
export const ROOM = {
  fuelCell: { at: [1.47, 0, 0.45], size: [0.6, 0.48, 0.3] },
  radiator: { at: [2.05, 0, 0.36], size: [0.12, 1.1, 0.36] },
  battery: { at: [0.62, -0.42, 0.2], size: [0.2, 0.18, 0.17] },
  ecu: { at: [0.28, -0.42, 0.17], size: [0.2, 0.15, 0.05] },
  powerBox: { at: [0.02, -0.42, 0.18], size: [0.22, 0.17, 0.07] },
  absUnit: { at: [1.08, -0.42, 0.5], size: [0.12, 0.1, 0.1] },
  oilTank: { at: [-0.5, -0.58, 0.42], size: [0.2, 0.2, 0.5] },
} as const;
