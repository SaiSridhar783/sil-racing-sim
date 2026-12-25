// What the teardown view knows about a part, and the axes in which parts are placed.

import { type BufferGeometry, MathUtils, Matrix4, Vector3 } from "three";
import { place, type Spot } from "./shapes.ts";

export interface Place {
  /** Where one copy sits. Moving parts follow the crank angle, in degrees, and settle as `apart` goes from 0 to 1. */
  at: Matrix4 | ((crank: number, apart: number) => Matrix4);
  /** How far it moves when its system is taken apart. */
  away: Vector3;
  /** How far it moves when the whole car comes apart, if not with the rest of its system: each wheel goes its own way. */
  out?: Vector3;
}

export interface Part {
  name: string;
  /** Heading in the list of parts. */
  group: string;
  /** Size, thread or material. */
  spec: string;
  /** What it is there for. */
  job: string;
  /** Made on demand, in a worker. Parts with the same function share the result. */
  shape: () => BufferGeometry;
  places: readonly Place[];
  /** Turns to glass while the engine runs, to show what moves inside. */
  casing?: boolean;
  /** Painted with the livery (its shape then keeps the `uv` of scene/body.ts), or see-through. */
  look?: "paint" | "glass";
  /** Out of sight until its system is taken apart, so the view of the whole car leaves it out. */
  inside?: boolean;
}

/** What comes out of the car in one piece: the engine, the gearbox, the brakes. */
export interface System {
  id: string;
  name: string;
  /** Where its own origin sits in the car. */
  origin: Spot;
  /** How far it moves when the whole car comes apart. */
  out: Spot;
  parts: readonly Part[];
}

/** Share of the way a part has gone. What goes furthest sits outermost, so it leaves first. */
export function progress(apart: number, distance: number, farthest: number): number {
  const share = 0.4;
  const start = farthest > 0 ? (1 - distance / farthest) * (1 - share) : 0;
  return MathUtils.smootherstep(apart, start, start + share);
}

/** Axes that share the origin of their system. */
export class Frame {
  constructor(private readonly axes: Matrix4) {}

  put(at: Spot, turn?: Spot): Matrix4 {
    return this.axes.clone().multiply(place(at, turn));
  }

  way(x: number, y: number, z: number): Vector3 {
    return new Vector3(x, y, z).applyMatrix4(this.axes);
  }
}

/** The car's own axes: x to the front, y to the left, z up. */
export const CAR = new Frame(new Matrix4());

/** For outlines seen from the front of the car: drawn in y and z, `thickness` along x. */
export const SECTION = new Frame(new Matrix4().makeBasis(new Vector3(0, 1, 0), new Vector3(0, 0, 1), new Vector3(1, 0, 0)));
