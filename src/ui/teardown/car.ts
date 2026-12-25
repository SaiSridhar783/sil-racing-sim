// Everything the car is made of. The page and its workers both build this list, so a shape has the same number in each.

import type { BufferGeometry } from "three";
import { brakes } from "./brakes.ts";
import { chassis } from "./chassis.ts";
import { driveline } from "./driveline.ts";
import { engine } from "./engine.ts";
import { ENGINES } from "./engines.ts";
import { panels } from "./panels.ts";
import type { Part, System } from "./part.ts";
import { cooling, electronics, exhaust } from "./services.ts";
import { measure, type Sizes } from "./sizes.ts";
import { suspension } from "./suspension.ts";
import { wheels } from "./wheels.ts";

/** The same whichever engine is fitted. */
const FIXED: readonly (() => System)[] = [driveline, suspension, brakes, wheels, chassis, cooling, electronics, panels];
const FITTED: readonly ((sizes: Sizes) => System)[] = [engine, exhaust];

export const sizesOf = (id: string) => measure(ENGINES.find((spec) => spec.id === id) ?? ENGINES[0]);

export const fixedSystems = () => FIXED.map((make) => make());
export const fittedSystems = (sizes: Sizes) => FITTED.map((make) => make(sizes));

/** The shapes of a system, each once. */
export const shapesOf = ({ parts }: System): (() => BufferGeometry)[] => [...new Set(parts.map(({ shape }) => shape))];

/** What a fastener is called at the end of its name. Everything else is a component. */
const FASTENERS = {
  bolts: /\b(bolt|screw|stud)$/i,
  nuts: /\bnut$/i,
  washers: /\bwasher$/i,
  "other fasteners": /\b(circlip|clip|clamp|rivet|dowel|split pin|snap ring|fastener)$/i,
};
export type Fastener = keyof typeof FASTENERS;

export const fastener = ({ name }: Part): Fastener | null =>
  (Object.keys(FASTENERS) as Fastener[]).find((kind) => FASTENERS[kind].test(name.split(",")[0])) ?? null;
