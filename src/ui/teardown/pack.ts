// Shapes on their way from a worker to the graphics card: corners shared, every share in one byte, triangles in the order the
// card likes best, and two simpler versions for when the part is small in the picture.

import { BufferAttribute, BufferGeometry, InterleavedBuffer, InterleavedBufferAttribute, Sphere, type TypedArray, Vector3 } from "three";
import { MeshoptEncoder } from "meshoptimizer/encoder";
import { MeshoptSimplifier } from "meshoptimizer/simplifier";

const SHARES = ["color", "finish", "skin"] as const;

export interface Packed {
  points: Float32Array;
  /** Painted panels mirror the studio, where a byte would show as ripples. */
  normals: Int8Array | Int16Array;
  tangents: Int8Array;
  /** Three bytes each, and one that stays empty. */
  shares: Record<(typeof SHARES)[number], Uint8Array>;
  uv: Float32Array | null;
  /** All levels of detail, one after the other. */
  triangles: Uint32Array | Uint16Array;
  levels: readonly Level[];
}

export interface Level {
  start: number;
  count: number;
}

/** Positions are kept to a thousandth of a millimetre, so that corners which were turned and moved apart meet again. */
const GRAIN = 1e6;
/** How far each level may stray from the shape, as a share of its radius. */
export const STRAY = [0, 0.006, 0.025] as const;
/** What a normal that points elsewhere counts against that: with too little, flat lids look crumpled from afar. */
const BEND = 0.08;

/** To be awaited once before the first pack(). */
export const readyToPack = () => Promise.all([MeshoptEncoder.ready, MeshoptSimplifier.ready]);

export function pack(shape: BufferGeometry, painted = false): Packed {
  const count = shape.getAttribute("position").count;
  const uv = painted ? shape.getAttribute("uv") : undefined;
  // One row of words for each corner: position 0-2, normal 3-4, colour, finish, skin 5-7, tangent 8, uv 9-10.
  const size = uv ? 11 : 9;
  const rows = new Uint32Array(count * size);
  const [floats, shorts, signed, bytes] = [Float32Array, Int16Array, Int8Array, Uint8Array].map((Kind) => new Kind(rows.buffer));
  const fill = (name: string, width: number, into: TypedArray, word: number, value: (v: number) => number) => {
    const from = shape.getAttribute(name);
    const perWord = 4 / into.BYTES_PER_ELEMENT;
    for (let i = 0; i < count; i++) for (let k = 0; k < width; k++) into[(i * size + word) * perWord + k] = value(from.getComponent(i, k));
  };
  // Adding 0 turns -0 into 0, which has other bits.
  fill("position", 3, floats, 0, (v) => Math.round(v * GRAIN) / GRAIN + 0);
  if (painted) fill("normal", 3, shorts, 3, (v) => Math.round(v * 32767));
  else fill("normal", 3, signed, 3, (v) => Math.round(v * 127));
  SHARES.forEach((name, i) => fill(name, 3, bytes, 5 + i, (v) => Math.round(v * 255)));
  fill("tangent", 4, signed, 8, (v) => Math.round(v * 127));
  if (uv) fill("uv", 2, floats, 9, (v) => v);

  const { kept, corners } = weld(rows, size);
  const [remap] = MeshoptEncoder.reorderMesh(corners, true, false);
  const column = (word: number, width: number) => {
    const out = new Uint32Array(kept.length * width);
    kept.forEach((row, i) => out.set(rows.subarray(row * size + word, row * size + word + width), remap[i] * width));
    return out.buffer;
  };
  const points = new Float32Array(column(0, 3));
  const normals = painted ? new Int16Array(column(3, 2)) : new Int8Array(column(3, 1));
  const levels = simplify(corners, points, normals);
  const triangles = new (kept.length > 65535 ? Uint32Array : Uint16Array)(levels.reduce((sum, { length }) => sum + length, 0));
  let end = 0;
  return {
    points,
    normals,
    tangents: new Int8Array(column(8, 1)),
    shares: { color: new Uint8Array(column(5, 1)), finish: new Uint8Array(column(6, 1)), skin: new Uint8Array(column(7, 1)) },
    uv: uv ? new Float32Array(column(9, 2)) : null,
    triangles,
    levels: levels.map((level) => {
      triangles.set(level, end);
      end += level.length;
      return { start: end - level.length, count: level.length };
    }),
  };
}

/** Finds rows that occur more than once: `kept` lists the different ones, `corners` says for each row which of them it is. */
function weld(rows: Uint32Array, size: number): { kept: number[]; corners: Uint32Array } {
  const count = rows.length / size;
  const table = new Int32Array(2 ** Math.ceil(Math.log2(count * 2 + 1))).fill(-1);
  const kept: number[] = [];
  const corners = new Uint32Array(count);
  const same = (a: number, b: number) => {
    for (let k = 0; k < size; k++) if (rows[a * size + k] !== rows[b * size + k]) return false;
    return true;
  };
  for (let i = 0; i < count; i++) {
    let slot = 0;
    for (let k = 0; k < size; k++) {
      slot = Math.imul(slot ^ rows[i * size + k], 0x9e3779b1);
      slot ^= slot >>> 15;
    }
    slot &= table.length - 1;
    while (table[slot] >= 0 && !same(kept[table[slot]], i)) slot = (slot + 1) & (table.length - 1);
    if (table[slot] < 0) table[slot] = kept.push(i) - 1;
    corners[i] = table[slot];
  }
  return { kept, corners };
}

/** The triangles themselves, then fewer of them for every step of STRAY. */
function simplify(triangles: Uint32Array, points: Float32Array, normals: Packed["normals"]): Uint32Array[] {
  const radius = roundness(new BufferAttribute(points, 3));
  const directions = Float32Array.from(normals, (v) => v / (normals.BYTES_PER_ELEMENT === 2 ? 32767 : 127));
  const levels = [triangles];
  for (const stray of STRAY.slice(1)) {
    const [fewer] = MeshoptSimplifier.simplifyWithAttributes(triangles, points, 3, directions, 4, [BEND, BEND, BEND], null, 0, stray * radius, ["ErrorAbsolute", "Permissive"]);
    // A thin gasket would vanish altogether.
    levels.push(fewer.length > 0 ? fewer : levels[levels.length - 1]);
  }
  return levels;
}

function roundness(points: BufferAttribute): number {
  const middle = new BufferGeometry().setAttribute("position", points);
  middle.computeBoundingSphere();
  return (middle.boundingSphere ?? new Sphere(new Vector3(), 0)).radius;
}

export function unpack({ points, normals, tangents, shares, uv, triangles, levels }: Packed): BufferGeometry {
  const geometry = new BufferGeometry();
  const padded = (array: TypedArray, width: number) => new InterleavedBufferAttribute(new InterleavedBuffer(array, 4), width, 0, true);
  geometry.setAttribute("position", new BufferAttribute(points, 3));
  geometry.setAttribute("normal", padded(normals, 3));
  geometry.setAttribute("tangent", padded(tangents, 4));
  for (const name of SHARES) geometry.setAttribute(name, padded(shares[name], 3));
  if (uv) geometry.setAttribute("uv", new BufferAttribute(uv, 2));
  geometry.setIndex(new BufferAttribute(triangles, 1));
  geometry.setDrawRange(levels[0].start, levels[0].count);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}

/** What can change hands without a copy. */
export const buffersOf = ({ points, normals, tangents, shares, uv, triangles }: Packed): ArrayBuffer[] =>
  [points, normals, tangents, ...Object.values(shares), triangles, ...(uv ? [uv] : [])].map(({ buffer }) => buffer as ArrayBuffer);
