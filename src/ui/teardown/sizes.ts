// The dimensions of an engine that follow from its spec, and the axes its parts are placed in.
// Engine axes: x along the crank to the front, y to the left, z up. The origin is the middle of the crankshaft.

import { Matrix4, Vector3 } from "three";
import { type Cylinder, type EngineSpec, type Layout, layOut } from "./engines.ts";
import { Frame, SECTION } from "./part.ts";
import type { Point, Spot } from "./shapes.ts";

const DEGREE = Math.PI / 180;

/** One row of cylinders. In its own axes z runs up the bores and y points to the inside of the vee. */
export interface Bank {
  /** Which way its x axis points: 1 = to the front of the car. */
  side: 1 | -1;
  frame: Frame;
  cylinders: readonly Cylinder[];
  /** Middle of the bank along its own x axis. */
  centre: number;
  /** Between and beside the cylinders, where bearings and bolts have room. */
  gaps: readonly number[];
}

/** Everything that follows from bore, stroke and layout. Metres. */
export interface Sizes {
  spec: EngineSpec;
  layout: Layout;
  banks: readonly Bank[];
  /** Bore relative to 100 mm; pins and bearings scale with it. */
  scale: number;
  rod: number;
  /** Wrist pin to piston crown. */
  crown: number;
  /** Crank axis to the head gasket. */
  deck: number;
  /** Crank axis to the lower end of the cylinders. */
  skirt: number;
  length: number;
  width: number;
  /** Lower edge of the block, where the sump is bolted on, and half its width. */
  rail: { z: number; y: number };
  /** Front and rear face of the block along the crank. The timing drive sits in front of it, flywheel and clutch behind. */
  front: number;
  back: number;
  /** How far the rods move out of the block. Everything above them moves further. */
  lift: number;
  /** 1 = intake inside the vee and exhaust outside, -1 = the other way round. */
  flow: 1 | -1;
  /** Where the engine hands its exhaust gas to the car, behind its rear face. */
  outlets: readonly Spot[];
}

/** Heights above the head gasket and distances across the bank, the same for every engine. */
export const HEAD = {
  /** Middle of the intake and exhaust ports, which open at the side faces of the head, `width / 2` from the middle of the bank. */
  ports: 0.045,
  /** Upper face of the head, where the valve cover is bolted on. */
  top: 0.135,
  /** Highest point of the valve cover. */
  cover: 0.175,
  /** Camshafts: up, and to either side of the middle of the bank. */
  cam: { up: 0.132, across: 0.046 },
};

/** The timing chains run in planes this far in front of the block, one per bank; the front cover closes `cover` in front of it. */
export const TIMING = { chains: [0.012, 0.026], cover: 0.042 };

export function measure(spec: EngineSpec): Sizes {
  const { bore, stroke } = spec;
  const layout = layOut(spec);
  const rows = spec.firing.length / spec.banks.length;
  const [rodLength, crown] = [1.65 * stroke, 0.3 * bore];
  const deck = stroke / 2 + rodLength + crown;
  const [skirt, width] = [deck - stroke - 0.05, bore + 0.05];
  const banks = spec.banks.map((lean, index): Bank => {
    const [sin, cos] = [Math.sin(lean * DEGREE), Math.cos(lean * DEGREE)];
    const side = lean >= 0 ? -1 : 1;
    const inside = new Vector3(0, side * cos, -side * sin);
    const cylinders = layout.cylinders.filter(({ bank }) => bank === index);
    const centre = (side * cylinders.reduce((sum, { x }) => sum + x, 0)) / rows;
    const gaps = Array.from({ length: rows + 1 }, (_, i) => centre + (i - rows / 2) * layout.pitch);
    return { side, frame: new Frame(new Matrix4().makeBasis(new Vector3(side, 0, 0), inside, new Vector3(0, sin, cos))), cylinders, centre, gaps };
  });
  const flat = Math.abs(spec.banks[0]) === 90;
  const length = rows * layout.pitch + 0.03;
  const [front, back] = [1, -1].map((end) => end * (length / 2 + Math.max(...banks.map(({ centre }) => Math.abs(centre)))));
  return {
    spec, layout, banks, scale: bore / 0.1, rod: rodLength, crown, deck, skirt, width,
    length, front, back,
    rail: flat ? { z: -width / 2 - 0.012, y: skirt + 0.01 } : { z: -0.06, y: 0.5 * stroke + 0.062 },
    lift: rodLength + crown + 0.3,
    flow: spec.hotVee ? -1 : 1,
    outlets: (banks.length === 2 ? [1, -1] : [1]).map((side): Spot => [back - 0.04, side * 0.17, 0.22]),
  };
}

/** Turns with the crank. `at` is the place at crank angle 0. */
export const turning = (at: Matrix4, ratio = 1) => (crank: number) => new Matrix4().makeRotationX(-crank * ratio * DEGREE).multiply(at);

/** Axes across the crank at `x`: the first points at the given angle, the third to the front. */
export const acrossCrank = (x: number, angle: number) => SECTION.put([0, 0, x], [0, 0, (90 - angle) * DEGREE]);

/** Points on an arc, angles in degrees. */
export const arc = (radius: number, from: number, to: number, steps: number, [x, y]: Point = [0, 0]): Point[] =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const angle = (from + ((to - from) * i) / steps) * DEGREE;
    return [x + radius * Math.cos(angle), y + radius * Math.sin(angle)];
  });
