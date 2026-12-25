// What the page reads out of the track table: the corners by number, and points beside the road.

import type { TrackTable } from "../host/sim.ts";
import type { Circuit } from "./session.ts";
import type { Shot } from "./stage.ts";

export type Point = Shot["position"];

export interface Corner {
  /** Counted from the start line, from 1. */
  number: number;
  /** For the middle of a sentence. */
  name: string;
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

/** Real corners have names. Their road is not made of straights and arcs, so where they begin and end comes from the survey. */
const BRANDS_HATCH = [
  ["Paddock Hill Bend", 112, 369], ["Druids", 552, 671], ["Graham Hill Bend", 750, 902], ["Surtees", 1149, 1335], ["Hawthorn Bend", 1963, 2125],
  ["Westfield Bend", 2326, 2504], ["Sheene Curve", 2588, 2840], ["Stirlings Bend", 2951, 3028], ["Clark Curve", 3396, 3717],
] as const;

export function findCorners(track: TrackTable, circuit: Circuit): Corner[] {
  const s = track.column("s");
  const kappa = track.column("kappa");
  if (circuit === 2) {
    return BRANDS_HATCH.map(([name, from, to], i) => {
      const inside = Array.from(s.keys()).filter((node) => s[node] >= from && s[node] <= to);
      const apex = s[inside.reduce((best, node) => (Math.abs(kappa[node]) > Math.abs(kappa[best]) ? node : best))];
      return { number: i + 1, name, from, to, apex };
    });
  }
  const bend = kappa.map((kappa) => (Math.abs(kappa) > STRAIGHT ? kappa : 0));
  const corners: Corner[] = [];
  let open: Corner | null = null;
  bend.forEach((kappa, i) => {
    if (open && Math.sign(kappa) !== Math.sign(bend[i - 1])) open = null;
    if (kappa === 0) return;
    if (!open) corners.push((open = { number: corners.length + 1, name: `turn ${corners.length + 1}`, from: s[i], to: s[i], apex: s[i] }));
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
