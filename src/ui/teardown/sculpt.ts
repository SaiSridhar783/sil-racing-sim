// Castings. A body is described here by the distance to its surface, which lets shapes flow into each other like molten metal.
// crates/sculpt lays triangles over it: sharp where faces meet, smooth where they blend. Lengths in metres.

import { BufferAttribute, BufferGeometry, CatmullRomCurve3, Color, type Matrix4, Vector3 } from "three";
import { MeshoptSimplifier } from "meshoptimizer/simplifier";
import { FINISH, type Finish, type Point, SKINS, type Spot } from "./shapes.ts";

export interface Field {
  /** Kind and numbers, as crates/sculpt/src/body.rs reads them. */
  code: readonly number[];
  /** Lowest and highest corner of a box around everything solid. */
  low: Spot;
  high: Spot;
}

const each = (value: (axis: number) => number): Spot => [value(0), value(1), value(2)];
const least = (spots: readonly Spot[]) => each((axis) => Math.min(...spots.map((spot) => spot[axis])));
const most = (spots: readonly Spot[]) => each((axis) => Math.max(...spots.map((spot) => spot[axis])));
const codes = (bodies: readonly Field[]) => bodies.flatMap(({ code }) => code);
const line = (outline: readonly Point[]) => [outline.length, ...outline.flat()];

// Bodies. `round` is the radius of their edges.

export const box = (size: Spot, round = 0.002, at: Spot = [0, 0, 0]): Field => ({
  code: [0, ...at, ...size.map((v) => v / 2 - round), round],
  low: each((axis) => at[axis] - size[axis] / 2),
  high: each((axis) => at[axis] + size[axis] / 2),
});

/** A bar with ball ends; `tip` is its radius at the second end. */
export const bar = (from: Spot, to: Spot, radius: number, tip = radius): Field => ({
  code: [1, ...from, ...to, radius, tip],
  low: each((axis) => Math.min(from[axis] - radius, to[axis] - tip)),
  high: each((axis) => Math.max(from[axis] + radius, to[axis] + tip)),
});

/** A cylinder with flat ends between two points. */
export function drum(from: Spot, to: Spot, radius: number, round = 0.001): Field {
  const length = Math.hypot(...each((axis) => to[axis] - from[axis]));
  // A tilted disc reaches less far along the axis it is tilted towards.
  const reach = each((axis) => radius * Math.sqrt(Math.max(0, 1 - ((to[axis] - from[axis]) / length) ** 2)));
  return {
    code: [2, ...from, ...to, radius, round],
    low: each((axis) => Math.min(from[axis], to[axis]) - reach[axis]),
    high: each((axis) => Math.max(from[axis], to[axis]) + reach[axis]),
  };
}

/** An outline in x and y, from one height to another. */
export function extrusion(outline: readonly Point[], from: number, to: number, round = 0.001): Field {
  const [xs, ys] = [0, 1].map((axis) => outline.map((point) => point[axis]));
  return { code: [3, from, to, round, ...line(outline)], low: [Math.min(...xs), Math.min(...ys), from], high: [Math.max(...xs), Math.max(...ys), to] };
}

/** An outline of (radius, z) spun about z: bells, housings, pulleys. */
export function spun(outline: readonly Point[]): Field {
  const [radii, heights] = [0, 1].map((axis) => outline.map((point) => point[axis]));
  const reach = Math.max(...radii);
  return { code: [4, ...line(outline)], low: [-reach, -reach, Math.min(...heights)], high: [reach, reach, Math.max(...heights)] };
}

/** A bar bent through the given points; its radius may change along the way, as in the snail of a turbocharger. */
export function hose(points: readonly Spot[], radius: number, tip = radius, steps = 6 * points.length): Field {
  const curve = new CatmullRomCurve3(points.map((point) => new Vector3(...point))).getSpacedPoints(steps).map((v): Spot => [v.x, v.y, v.z]);
  const at = (i: number) => radius + ((tip - radius) * i) / steps;
  return join(0, ...curve.slice(1).map((end, i) => bar(curve[i], end, at(i), at(i + 1))));
}

// What can be done with them

/**
 * Melts bodies into one. `blend` is the width of the fillet between them; 0 leaves a sharp corner. The fillet also swells
 * faces that lie in one plane, so whatever has to be flat is cut flat afterwards: carve(0, casting, box above the face).
 */
export const join = (blend: number, ...bodies: readonly Field[]): Field => ({
  code: [5, blend, bodies.length, ...codes(bodies)],
  low: least(bodies.map(({ low }) => low)),
  high: most(bodies.map(({ high }) => high)),
});

/** Takes holes out of a body. `blend` rounds the edges they leave; it is either 0 or wider than a cell. */
export const carve = (blend: number, body: Field, ...holes: readonly Field[]): Field => ({ ...body, code: [6, blend, holes.length, ...body.code, ...codes(holes)] });

/** Keeps what is inside both. */
export const meet = (a: Field, b: Field): Field => ({ code: [7, ...a.code, ...b.code], low: most([a.low, b.low]), high: least([a.high, b.high]) });

/** Leaves a wall of this thickness under the surface. */
export const hollow = (body: Field, wall: number): Field => ({ ...body, code: [8, wall, ...body.code] });

/** Thicker by this much all around, or thinner. */
export const grown = ({ code, low, high }: Field, by: number): Field => ({ code: [9, by, ...code], low: each((axis) => low[axis] - by), high: each((axis) => high[axis] + by) });

/** Turns and moves a body. */
export function moved({ code, low, high }: Field, matrix: Matrix4): Field {
  const m = matrix.elements;
  const corners = Array.from({ length: 8 }, (_, i): Spot => {
    const { x, y, z } = new Vector3(...each((axis) => (i & (1 << axis) ? high : low)[axis])).applyMatrix4(matrix);
    return [x, y, z];
  });
  return { code: [10, m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10], m[12], m[13], m[14], ...code], low: least(corners), high: most(corners) };
}

// From distance to triangles

interface Sculptor {
  memory: WebAssembly.Memory;
  words: (count: number) => number;
  cast: (cell: number, machined: number) => number;
}

let sculptor: Sculptor | null = null;

/** Takes builds/sculpt.wasm. To be awaited once before the first sculpt(). */
export async function prepare(module: WebAssembly.Module): Promise<void> {
  const { exports } = await WebAssembly.instantiate(module);
  await MeshoptSimplifier.ready;
  sculptor = exports as unknown as Sculptor;
}

export interface Casting {
  /** The raw surface. */
  finish?: Finish;
  /** Whatever lies inside these bodies has been cut to size and is bright. */
  machined?: readonly Field[];
  cut?: Finish;
  /** Size of the smallest detail that matters. Smaller ones come out coarse, and those below a quarter of it can get lost. */
  cell?: number;
  /** How far the surface may stray to save triangles: 0.0003 to 0.0006 for large castings and for parts that come in dozens. */
  error?: number;
}

const crossed = (u: ArrayLike<number>, w: ArrayLike<number>) => [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
const dot = (u: ArrayLike<number>, w: ArrayLike<number>) => u[0] * w[0] + u[1] * w[1] + u[2] * w[2];

/**
 * Tools leave their marks around holes and shafts, and along x on flat faces. Returns for each point the axis they turned about,
 * which the way the normals of its triangles differ gives away. One answer for each point lets others join the triangles again.
 */
function turnedAbout(corners: Uint32Array, points: Float32Array, light: Float32Array): Float32Array {
  const axes = new Float32Array(points.length);
  // How much more bent than flat surface there is around each point.
  const bent = new Float32Array(points.length / 3);
  for (let i = 0; i < corners.length; i += 3) {
    const triangle = corners.subarray(i, i + 3);
    const [a, b, c] = [...triangle].map((point) => points.subarray(3 * point, 3 * point + 3));
    const [u, v, w] = [...triangle].map((point) => light.subarray(4 * point, 4 * point + 3));
    const sides = [crossed(u, v), crossed(v, w), crossed(w, u)];
    const turn = sides.reduce((most, next) => (dot(next, next) > dot(most, most) ? next : most));
    const size = Math.sqrt(dot(turn, turn));
    const facing = crossed([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]]);
    const area = Math.sqrt(dot(facing, facing));
    for (const point of triangle) {
      // Below two degrees it counts as flat.
      bent[point] += size > 0.035 ? area : -area;
      if (size <= 0.035) continue;
      const axis = axes.subarray(3 * point, 3 * point + 3);
      const share = (dot(axis, turn) < 0 ? -area : area) / size;
      for (let k = 0; k < 3; k++) axis[k] += share * turn[k];
    }
  }
  for (let point = 0; point < bent.length; point++) {
    const axis = axes.subarray(3 * point, 3 * point + 3);
    if (bent[point] <= 0) axis.set(Math.abs(light[4 * point + 1]) < 0.9 ? [0, 1, 0] : [0, 0, 1]);
    // Neighbours have to agree about the sign.
    else if (dot(axis, [0.36, 0.48, 0.8]) < 0) axis.set(axis.map((v) => -v));
  }
  return axes;
}

export function sculpt(body: Field, { finish = FINISH.cast, machined = [], cut = FINISH.milled, cell = 0.003, error }: Casting = {}): BufferGeometry {
  if (!sculptor) throw new Error("prepare() comes before sculpt()");
  const { memory, words, cast } = sculptor;
  const code = [...body.low, ...body.high, ...body.code, ...codes(machined)];
  if (!code.every(Number.isFinite)) throw new Error("sculpt(): the body is empty, has no length or contains a number that is not finite");
  if (!(cell > 0)) throw new Error(`sculpt(): a cell of ${cell} m`);
  const address = words(code.length);
  new Float64Array(memory.buffer, address, code.length).set(code);
  const answer = cast(cell, machined.length);
  const [pointCount, pointsAt, lightAt, marksAt, cornerCount, trianglesAt, complaint] = new Uint32Array(memory.buffer, answer, 7);
  if (complaint) throw new Error(`sculpt(): ${new TextDecoder().decode(new Uint8Array(memory.buffer, pointsAt, complaint))}`);
  if (!cornerCount) throw new Error("sculpt(): nothing is left of the body");
  // Memory may move the next time the module works, so nothing keeps a view of it.
  const points = new Float32Array(memory.buffer, pointsAt, 3 * pointCount);
  const light = new Float32Array(memory.buffer, lightAt, 4 * pointCount);
  // 1 for bright points, 2 for points that must stay.
  const marks = new Uint32Array(memory.buffer, marksAt, pointCount);
  const dense = new Uint32Array(memory.buffer, trianglesAt, cornerCount);

  // Few triangles where it is flat, more where the shape or the light changes. The simplifier weighs light against the size of
  // the whole body.
  const stray = error ?? Math.min(cell / 18, 0.00025);
  const turn = ((error ? 100 : 800) * stray) / Math.max(...body.high.map((v, axis) => v - body.low[axis]));
  const keep = Uint8Array.from(marks, (mark) => mark >> 1);
  const [corners] = MeshoptSimplifier.simplifyWithAttributes(dense, points, 3, light, 4, [turn, turn, turn, turn / 3], keep, 0, stray, ["ErrorAbsolute"]);

  const count = corners.length;
  const [position, normal, color, skin, tangent, finishes] = [3, 3, 3, 3, 4, 3].map((size) => new Float32Array(count * size));
  const looks = [finish, cut].map(({ colour, metal, rough, skin }) => ({ colour: new Color(colour).toArray(), finish: [metal, rough, 0], kind: SKINS.indexOf(skin) / 255 }));
  const axes = turnedAbout(corners, points, light);
  for (let i = 0; i < count; i++) {
    const [point, at] = [corners[i], 3 * i];
    const [x, y, z, open] = [light[4 * point], light[4 * point + 1], light[4 * point + 2], light[4 * point + 3]];
    const look = looks[marks[point] & 1];
    for (let k = 0; k < 3; k++) {
      position[at + k] = points[3 * point + k];
      color[at + k] = look.colour[k];
      finishes[at + k] = look.finish[k];
    }
    normal[at] = x;
    normal[at + 1] = y;
    normal[at + 2] = z;
    skin[at] = look.kind;
    skin[at + 1] = open;
    const way = crossed(axes.subarray(3 * point, 3 * point + 3), [x, y, z]);
    const size = Math.sqrt(dot(way, way)) || 1;
    tangent.set([way[0] / size, way[1] / size, way[2] / size], 4 * i);
    tangent[4 * i + 3] = 1;
  }
  const geometry = new BufferGeometry();
  for (const [name, values] of Object.entries({ position, normal, color, finish: finishes, skin, tangent })) {
    geometry.setAttribute(name, new BufferAttribute(values, values.length / count));
  }
  return geometry;
}
