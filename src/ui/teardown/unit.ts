// What a mechanic takes out in one go, and which corner of the car it belongs to.

import { WHEELS, type Wheel } from "../../bench/measures.ts";
import type { Part, Place, System } from "./part.ts";

export const WHERE: Readonly<Record<Wheel, string>> = { fl: "front left", fr: "front right", rl: "rear left", rr: "rear right" };

/** Nearer to the middle of the car than this, metres ahead and aside, a part belongs to no corner. */
const MIDDLE = [0.5, 0.1] as const;

/** The corner of the car a copy belongs to, found from where it sits: copies per corner differ from part to part. */
export function cornerOf({ id, origin }: System, { at }: Place): Wheel | null {
  // Left and right of an engine are banks of cylinders, not corners.
  if (id === "engine") return null;
  const { elements } = typeof at === "function" ? at(0, 0) : at;
  const [x, y] = [origin[0] + elements[12], origin[1] + elements[13]];
  if (Math.abs(x) < MIDDLE[0] || Math.abs(y) < MIDDLE[1]) return null;
  return WHEELS[(x > 0 ? 0 : 2) + (y > 0 ? 0 : 1)];
}

/** What comes out of the car in one piece. */
export interface Unit {
  /** `System.id` */
  system: string;
  /** Names of its parts, the one that breaks first. A name alone is not enough: some occur in two systems. */
  parts: readonly string[];
  /** The corners it can sit in. Empty = wherever these parts are. */
  corners: readonly Wheel[];
}

export function holds({ system, parts, corners }: Unit, item: { system: System; part: Part }, copy: number): boolean {
  if (item.system.id !== system || !parts.includes(item.part.name)) return false;
  const corner = cornerOf(item.system, item.part.places[copy]);
  return corners.length === 0 || (corner !== null && corners.includes(corner));
}
