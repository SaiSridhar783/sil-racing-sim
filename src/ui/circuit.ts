// What the page reads out of the track table: the corners by number, and points beside the road.

import type { TrackTable } from "../host/sim.ts";
import type { Shot } from "./stage.ts";

export type Point = Shot["position"];

export interface Corner {
  /** Counted from the start line, from 1. */
  number: number;
  /** Metres along the circuit. */
  from: number;
  to: number;
  /** Where the road bends most. */
  apex: number;
}

/** A place on the road and the way it runs there. */
export interface Place {
  x: number;
  y: number;
  z: number;
  heading: number;
}

/** Gentler than this counts as straight, 1/m. */
const STRAIGHT = 1 / 400;

export function findCorners(track: TrackTable): Corner[] {
  const s = track.column("s");
  const bend = track.column("kappa").map((kappa) => (Math.abs(kappa) > STRAIGHT ? kappa : 0));
  const corners: Corner[] = [];
  let open: Corner | null = null;
  bend.forEach((kappa, i) => {
    if (open && Math.sign(kappa) !== Math.sign(bend[i - 1])) open = null;
    if (kappa === 0) return;
    if (!open) corners.push((open = { number: corners.length + 1, from: s[i], to: s[i], apex: s[i] }));
    open.to = s[i];
    if (Math.abs(kappa) > Math.abs(bend[Math.round(open.apex / s[1])])) open.apex = s[i];
  });
  return corners;
}

/** The corner a car at `s` is in, or else the nearest one. */
export function nearestCorner(corners: readonly Corner[], s: number): Corner {
  const distance = (corner: Corner) => Math.max(corner.from - s, s - corner.to, 0);
  return corners.reduce((best, corner) => (distance(corner) < distance(best) ? corner : best));
}

/** The point this many metres ahead of, left of and above a place. */
export function offset({ x, y, z, heading }: Place, ahead: number, left: number, up: number): Point {
  const [cos, sin] = [Math.cos(heading), Math.sin(heading)];
  return [x + cos * ahead - sin * left, y + sin * ahead + cos * left, z + up];
}
