// The shape of the car, without its wheels. x forward from the centre of gravity, y left, z up from the ground at rest, metres.

import { BufferAttribute, BufferGeometry, CylinderGeometry, SphereGeometry } from "three";
import { sheetPosition } from "./livery.ts";
import { box, Parts, plate, standing } from "./parts.ts";

type Row = readonly number[];
type Point = readonly [number, number, number];

export const AXLES = [1.463, -1.197] as const;
export const ARCHES = [
  [AXLES[0], 0.395],
  [AXLES[1], 0.41],
] as const;
export const ARCH_CENTRE = 0.345;
export const TAIL = -2.02;

/** x, bottom z, bottom half-width, flank half-width, flank z, crown half-width, crown z, valley z (half way in), centre z */
export const HULL: readonly Row[] = [
  [2.46, 0.13, 0.5, 0.56, 0.3, 0.36, 0.445, 0.455, 0.46],
  [2.38, 0.11, 0.78, 0.82, 0.33, 0.6, 0.52, 0.5, 0.5],
  [2.24, 0.1, 0.92, 0.945, 0.38, 0.72, 0.605, 0.555, 0.55],
  [2.02, 0.1, 0.96, 0.99, 0.44, 0.79, 0.69, 0.605, 0.6],
  [1.75, 0.1, 0.97, 1.01, 0.52, 0.815, 0.765, 0.645, 0.64],
  [1.463, 0.1, 0.97, 1.015, 0.56, 0.82, 0.795, 0.685, 0.68],
  [1.15, 0.1, 0.96, 1.0, 0.54, 0.81, 0.78, 0.735, 0.735],
  [0.92, 0.09, 0.95, 0.955, 0.48, 0.8, 0.77, 0.775, 0.78],
  [0.5, 0.08, 0.94, 0.9, 0.44, 0.79, 0.78, 0.79, 0.79],
  [0.0, 0.08, 0.94, 0.9, 0.45, 0.8, 0.8, 0.81, 0.81],
  [-0.4, 0.08, 0.95, 0.945, 0.5, 0.825, 0.84, 0.83, 0.83],
  [-0.8, 0.09, 0.97, 1.01, 0.58, 0.85, 0.885, 0.855, 0.85],
  [-1.197, 0.1, 0.98, 1.025, 0.6, 0.855, 0.895, 0.84, 0.83],
  [-1.55, 0.12, 0.97, 1.015, 0.6, 0.85, 0.88, 0.835, 0.83],
  [-1.85, 0.2, 0.94, 0.98, 0.6, 0.83, 0.862, 0.85, 0.85],
  [TAIL, 0.32, 0.9, 0.94, 0.6, 0.8, 0.86, 0.87, 0.875],
];

/** x, base half-width, base z, roof-edge half-width, roof-edge z, centre z */
export const CABIN: readonly Row[] = [
  [1.06, 0.6, 0.755, 0.4, 0.762, 0.765],
  [0.9, 0.72, 0.77, 0.5, 0.815, 0.835],
  [0.6, 0.79, 0.78, 0.545, 0.945, 0.975],
  [0.28, 0.8, 0.79, 0.55, 1.065, 1.1],
  [0.05, 0.8, 0.8, 0.55, 1.115, 1.15],
  [-0.2, 0.8, 0.815, 0.545, 1.125, 1.165],
  [-0.5, 0.79, 0.835, 0.53, 1.1, 1.145],
  [-0.85, 0.74, 0.85, 0.48, 1.025, 1.075],
  [-1.25, 0.66, 0.855, 0.42, 0.935, 0.98],
  [-1.65, 0.58, 0.85, 0.38, 0.87, 0.895],
];

/** One row at any x. Monotone cubic, so that a station never overshoots its neighbours. */
export function station(table: readonly Row[], x: number): number[] {
  let i = 0;
  while (i < table.length - 2 && x < table[i + 1][0]) i++;
  const step = table[i + 1][0] - table[i][0];
  const u = (x - table[i][0]) / step;
  const slope = (row: number, k: number) => (table[row + 1][k] - table[row][k]) / (table[row + 1][0] - table[row][0]);
  const tangent = (row: number, k: number) => {
    if (row === 0) return slope(0, k);
    if (row === table.length - 1) return slope(row - 1, k);
    const [before, after] = [slope(row - 1, k), slope(row, k)];
    return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
  };
  return table[i].map((_, k) =>
    k === 0
      ? x
      : (1 + 2 * u) * (1 - u) ** 2 * table[i][k] +
        u * (1 - u) ** 2 * step * tangent(i, k) +
        u * u * (3 - 2 * u) * table[i + 1][k] +
        u * u * (u - 1) * step * tangent(i + 1, k),
  );
}

/** Catmull-Rom through the points, `u` of the way along a segment. */
export function onCurve(points: readonly (readonly [number, number])[], segment: number, u: number): [number, number] {
  const at = (i: number) => points[Math.min(points.length - 1, Math.max(0, i))];
  const [a, b, c, d] = [at(segment - 1), at(segment), at(segment + 1), at(segment + 2)];
  const blend = (k: 0 | 1) =>
    0.5 * (2 * b[k] + (c[k] - a[k]) * u + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * u * u + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * u ** 3);
  return [blend(0), blend(1)];
}

/** The whole curve, `steps` per segment. */
function curve(points: readonly (readonly [number, number])[], steps: number): [number, number][] {
  const out: [number, number][] = [];
  for (let segment = 0; segment < points.length - 1; segment++) {
    for (let step = 0; step < steps; step++) out.push(onCurve(points, segment, step / steps));
  }
  out.push([...points[points.length - 1]]);
  return out;
}

/** Lower edge of the body where it passes over a wheel, 0 elsewhere. */
function arch(x: number): number {
  const heights = ARCHES.map(([centre, radius]) => (Math.abs(x - centre) < radius ? ARCH_CENTRE + Math.sqrt(radius ** 2 - (x - centre) ** 2) : 0));
  return Math.max(...heights);
}

const STEPS = 3;
/** Points of a hull section from the sill to the crown of the wing; the rest is the upper side. */
const CROWN = 5 * STEPS;

/** Half a cross-section of the hull from the sill over the flank and the crown of the wing to the centreline. */
function hullSection(x: number): [number, number][] {
  const [, bottom, bottomWidth, flankWidth, flank, , crown] = station(HULL, x);
  const overWheel = arch(x);
  const low = Math.max(bottom, overWheel);
  const middle = Math.max(flank, low + 0.03);
  return curve(hullKnots(x, overWheel > 0 ? flankWidth : bottomWidth, low, middle, Math.max(crown, middle + 0.05)), STEPS);
}

/** What the curve of a hull section goes through: half-width and height of the sill, height of the flank and of the crown. */
export function hullKnots(x: number, sill: number, low: number, middle: number, top: number): [number, number][] {
  const [, , , flankWidth, , crownWidth, , valley, centre] = station(HULL, x);
  return [
    [sill, low],
    [sill + (flankWidth - sill) * 0.75, low + (middle - low) * 0.5],
    [flankWidth, middle],
    [flankWidth - 0.035, middle + (top - middle) * 0.55],
    [crownWidth + (flankWidth - crownWidth) * 0.42, top - 0.022],
    [crownWidth, top],
    [crownWidth - 0.13, top - (top - valley) * 0.45 - 0.006],
    [crownWidth * 0.5, valley],
    [0, centre],
  ];
}

function cabinSection(x: number, lift = 0): [number, number][] {
  return curve(cabinKnots(x), 4).map(([y, z]) => [y === 0 ? 0 : y + lift * 0.6, z + lift]);
}

export function cabinKnots(x: number): [number, number][] {
  const [, baseWidth, base, roofWidth, roof, centre] = station(CABIN, x);
  return [
    [baseWidth, base - 0.03],
    [baseWidth + (roofWidth - baseWidth) * 0.45, base + (roof - base) * 0.52],
    [roofWidth + 0.02, roof - 0.012],
    [roofWidth - 0.07, roof + (centre - roof) * 0.42],
    [roofWidth * 0.45, centre - (centre - roof) * 0.16],
    [0, centre],
  ];
}

/** A surface through rows of points; `keep` leaves out cells, `paint` finds each point's place on the livery. */
function skin(rows: readonly (readonly Point[])[], keep: (i: number, j: number) => boolean = () => true, paint?: (p: Point) => [number, number]): BufferGeometry {
  const width = rows[0].length;
  const index: number[] = [];
  for (let i = 0; i + 1 < rows.length; i++) {
    for (let j = 0; j + 1 < width; j++) {
      const at = i * width + j;
      if (keep(i, j)) index.push(at, at + 1, at + width, at + 1, at + width + 1, at + width);
    }
  }
  const points = rows.flat();
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(points.flat()), 3));
  if (paint) geometry.setAttribute("uv", new BufferAttribute(new Float32Array(points.flatMap(paint)), 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** The other side of the car. */
function mirrored(half: BufferGeometry): BufferGeometry {
  const other = half.clone().scale(1, -1, 1);
  const index = Array.from(other.index!.array);
  for (let i = 0; i < index.length; i += 3) [index[i], index[i + 1]] = [index[i + 1], index[i]];
  other.setIndex(index);
  other.computeVertexNormals();
  return other;
}

/** Shading must not show where the two halves meet. */
function weldCentreline(geometry: BufferGeometry): BufferGeometry {
  const [position, normal] = [geometry.getAttribute("position"), geometry.getAttribute("normal")];
  for (let i = 0; i < position.count; i++) {
    if (Math.abs(position.getY(i)) > 1e-6) continue;
    const length = Math.hypot(normal.getX(i), normal.getZ(i));
    normal.setXYZ(i, normal.getX(i) / length, 0, normal.getZ(i) / length);
  }
  return geometry;
}

const both = (build: (side: 1 | -1) => void) => {
  build(1);
  build(-1);
};

/** Stations every 6 cm, and closer around the wheel arches so that these are round. */
function hullStations(): number[] {
  const stations = new Set<number>([TAIL]);
  for (let x = HULL[0][0]; x > TAIL; x -= 0.06) stations.add(Number(x.toFixed(3)));
  for (const [centre, radius] of ARCHES) {
    for (let i = 0; i <= 16; i++) stations.add(Number((centre + radius * Math.cos((Math.PI * i) / 16)).toFixed(4)));
  }
  return [...stations].sort((a, b) => b - a);
}

const TAIL_MIDDLE = 0.6;

/** The outline of the tail seen from behind, all the way round. */
const TAIL_OUTLINE = (() => {
  const half = hullSection(TAIL);
  const [width, low] = half[0];
  const under = Array.from({ length: 11 }, (_, i): [number, number] => [-width + (2 * width * (i + 1)) / 12, low]);
  return [...half, ...half.toReversed().map(([y, z]): [number, number] => [-y, z]), ...under, half[0]];
})();

/** x of the painted tail, `share` of the way from its middle to its outline. */
const tailBulge = (share: number) => TAIL - 0.085 * Math.sqrt(1 - Math.min(1, share) ** 3);

/** x of the painted tail at a point of the rear view. */
export function tailDepth(y: number, z: number): number {
  // The outline is convex, so the edge that a point is nearest to is the one it has gone furthest towards.
  let share = 0;
  for (let i = 1; i < TAIL_OUTLINE.length; i++) {
    const [[ay, az], [by, bz]] = [TAIL_OUTLINE[i - 1], TAIL_OUTLINE[i]];
    const towards = (py: number, pz: number) => py * (bz - az) - (pz - TAIL_MIDDLE) * (by - ay);
    const whole = towards(ay, az);
    if (Math.abs(whole) > 1e-9) share = Math.max(share, towards(y, z) / whole);
  }
  return tailBulge(share);
}

/** A band that follows the tail. */
function tailBand([y0, y1]: readonly [number, number], [z0, z1]: readonly [number, number], proud: number): BufferGeometry {
  const rows = Array.from({ length: 6 }, (_, j) => {
    const z = z0 + ((z1 - z0) * j) / 5;
    return Array.from({ length: 21 }, (_, i): Point => {
      const y = y0 + ((y1 - y0) * i) / 20;
      return [tailDepth(y, z) - proud, y, z];
    });
  });
  return skin(rows);
}

export interface BodyShape {
  /** Painted with the livery. */
  paint: BufferGeometry;
  /** Carbon, metal and rubber, coloured per vertex. */
  trim: BufferGeometry;
  glass: BufferGeometry;
  lamps: BufferGeometry;
}

const CARBON = { colour: "#17191c", metal: 0.25 };
const BLACK = { colour: "#040405" };
const STEEL = { colour: "#a4a8ad", metal: 1 };

export function buildBody(colour: string): BodyShape {
  const [paint, trim, glass, lamps] = [new Parts(), new Parts(), new Parts(), new Parts()];
  addHull(paint);
  addCabin(paint, glass, trim);
  addFront(trim, glass, lamps);
  addSides(paint, trim, glass, colour);
  addWing(trim);
  addTail(trim, lamps);
  return { paint: paint.build(), trim: trim.build(), glass: glass.build(), lamps: lamps.build() };
}

function addHull(paint: Parts): void {
  const rows = hullStations().map((x) => hullSection(x).map(([y, z]): Point => [x, y, z]));
  const side = skin(rows, (_, j) => j < CROWN, (p) => sheetPosition("side", p));
  paint.add(side);
  paint.add(repainted(mirrored(side), "side"));
  const top = weldCentreline(skin(rows, (_, j) => j >= CROWN, (p) => sheetPosition("top", p)));
  paint.add(top);
  paint.add(repainted(weldCentreline(mirrored(top)), "top"));

  // The tail closes the hull with a crowned panel, plain in the body colour.
  const rings = [1, 0.985, 0.95, 0.86, 0.7, 0.45, 0].map((share) =>
    TAIL_OUTLINE.map(([y, z]): Point => [tailBulge(share), y * share, TAIL_MIDDLE + (z - TAIL_MIDDLE) * share]),
  );
  paint.add(skin(rings, undefined, () => sheetPosition("top", [2.52, 0, 0])));
}

function repainted(geometry: BufferGeometry, view: "side" | "top"): BufferGeometry {
  const [position, uv] = [geometry.getAttribute("position"), geometry.getAttribute("uv")];
  for (let i = 0; i < position.count; i++) uv.setXY(i, ...sheetPosition(view, [position.getX(i), position.getY(i), position.getZ(i)]));
  return geometry;
}

/** Dark glass all round, with the roof, pillars and engine cover as a painted skin on top. */
function addCabin(paint: Parts, glass: Parts, trim: Parts): void {
  const stations = Array.from({ length: 61 }, (_, i) => 1.06 - i * 0.045);
  const half = skin(stations.map((x) => cabinSection(x).map(([y, z]): Point => [x, y, z])));
  glass.add(weldCentreline(half));
  glass.add(weldCentreline(mirrored(half)));
  const last = cabinSection(0).length - 1;
  const painted = (i: number, j: number) => {
    const x = stations[i];
    if (x >= 0.24) return j >= 7 && j < 10;
    if (x > -0.62) return j >= 8;
    return j < 13 || j >= last - 3;
  };
  const cover = skin(stations.map((x) => cabinSection(x, 0.006).map(([y, z]): Point => [x, y, z])), painted, (p) => sheetPosition("top", p));
  paint.add(weldCentreline(cover));
  paint.add(repainted(weldCentreline(mirrored(cover)), "top"));

  // White strip across the top of the windscreen, wiper, roof aerial and air scoop.
  const strip = [0.42, 0.36, 0.3, 0.24].map((x) => {
    const section = cabinSection(x, 0.009).slice(9);
    return [...section, ...section.slice(0, -1).toReversed().map(([y, z]): [number, number] => [-y, z])].map(([y, z]): Point => [x, y, z]);
  });
  trim.add(skin(strip), { colour: "#e9ebee" });
  trim.add(box(0.5, 0.012, 0.012), BLACK, { at: [0.74, 0.12, 0.91], turn: [0, 0.42, 0.35] });
  trim.add(new CylinderGeometry(0.004, 0.004, 0.22, 5), BLACK, { at: [-0.42, 0.24, 1.24], turn: [Math.PI / 2, 0, 0] });
  trim.add(standing([[0.1, 1.15], [0.08, 1.2], [-0.3, 1.18], [-0.42, 1.14]], 0.24), CARBON);
  trim.add(box(0.01, 0.2, 0.034), BLACK, { at: [0.1, 0, 1.178] });
}

/** A patch lying on the front wing, for the headlights. `along` in x, `around` in points of the section. */
function wingPatch(along: readonly [number, number], around: (u: number) => readonly [number, number], lift: number): BufferGeometry {
  const rows = Array.from({ length: 11 }, (_, i) => {
    const u = i / 10;
    const x = along[0] + (along[1] - along[0]) * u;
    const section = hullSection(x);
    const [from, to] = around(u);
    return Array.from({ length: 7 }, (_, j): Point => {
      const at = from + ((to - from) * j) / 6;
      const k = Math.min(section.length - 2, Math.floor(at));
      const [a, b] = [section[k], section[k + 1]];
      const [y, z] = [a[0] + (b[0] - a[0]) * (at - k), a[1] + (b[1] - a[1]) * (at - k)];
      return [x + lift * 0.5, y + lift * 0.6, z + lift * 0.6];
    });
  });
  return skin(rows);
}

function addFront(trim: Parts, glass: Parts, lamps: Parts): void {
  // Splitter: a blade standing 9 cm proud of the bumper, with fences at its ends.
  trim.add(plate([[2.55, 0], [2.53, 0.45], [2.44, 0.8], [2.28, 0.97], [1.9, 1], [1.9, -1], [2.28, -0.97], [2.44, -0.8], [2.53, -0.45]], 0.022), CARBON, { at: [0, 0, 0.072] });
  // Bulkheads: nothing may show through the mouth.
  trim.add(box(0.02, 1.7, 0.4), BLACK, { at: [2.2, 0, 0.32] });
  trim.add(box(0.02, 1.3, 0.34), BLACK, { at: [2.32, 0, 0.29] });
  // The mouth follows the nose: a dark mesh with a bar and a tow hook.
  const mouth = (z: number, half: number, proud: number) =>
    Array.from({ length: 15 }, (_, i): Point => {
      const y = half * (i / 7 - 1);
      return [2.476 + proud - 0.1 * (y / 0.62) ** 2 - 0.05 * Math.abs(y / 0.62) ** 6, y, z];
    });
  trim.add(skin([mouth(0.165, 0.6, 0), mouth(0.2, 0.62, 0.004), mouth(0.31, 0.6, 0), mouth(0.355, 0.5, -0.012)]), BLACK);
  trim.add(skin([mouth(0.25, 0.6, 0.014), mouth(0.272, 0.6, 0.014)]), CARBON);
  for (let i = -4; i <= 4; i++) trim.add(box(0.012, 0.007, 0.17), { colour: "#1c1f23" }, { at: [2.482 - 0.1 * (i * 0.13 / 0.62) ** 2, i * 0.13, 0.26] });
  trim.add(box(0.05, 0.05, 0.05), { colour: "#c81f1f" }, { at: [2.47, 0.36, 0.13] });
  both((side) => {
    for (const [x, z, length] of [
      [2.12, 0.4, 0.34],
      [2.08, 0.27, 0.42],
    ]) {
      trim.add(box(length, 0.1, 0.008), CARBON, { at: [x, side * 1.01, z], turn: [0, 0.22, -side * 0.1] });
    }
  });
  // Headlights: a dark lens let into the wing, with two lit blades and a yellow lens inside, as endurance cars have.
  // Below them the corner intakes, with a blade across.
  const lens = wingPatch([2.27, 1.96], (u) => [8.2 + 2 * u, 13.2 - 0.6 * u], 0.005);
  const blade = wingPatch([2.255, 2.0], (u) => [11.6 + 0.4 * u, 12.2 + 0.2 * u], 0.012);
  const lower = wingPatch([2.24, 2.1], (u) => [9.2 + 0.8 * u, 9.9 + 0.8 * u], 0.012);
  for (const [shape, parts, finish] of [
    [lens, glass, {}],
    [blade, lamps, { colour: "#f3f7ff" }],
    [lower, lamps, { colour: "#ffd35a" }],
    [wingPatch([2.35, 2.16], (u) => [2.2, 7.4 - 1.4 * u], 0.005), trim, BLACK],
    [wingPatch([2.35, 2.15], () => [4.4, 4.9], 0.02), trim, CARBON],
  ] as const) {
    parts.add(shape, finish);
    parts.add(mirrored(shape), finish);
  }
}

function addSides(paint: Parts, trim: Parts, glass: Parts, colour: string): void {
  // Floor, skirts and the black inside of the wheel arches.
  trim.add(box(4.2, 1.5, 0.05), BLACK, { at: [0.2, 0, 0.12] });
  trim.add(box(2.0, 1.9, 0.03), CARBON, { at: [0.1, 0, 0.075] });
  both((side) => {
    for (const [centre, radius] of ARCHES) {
      trim.add(new CylinderGeometry(radius, radius, 0.42, 28, 1, true, -Math.PI / 2, Math.PI), BLACK, { at: [centre, side * 0.79, ARCH_CENTRE] });
    }
    trim.add(standing([[0.85, 0.06], [-0.72, 0.06], [-0.76, 0.16], [0.8, 0.09]], 0.012), CARBON, { at: [0, side * 0.985, 0] });
    paint.add(plain(new SphereGeometry(1, 16, 10).scale(0.085, 0.1, 0.048)), {}, { at: [0.67, side * 0.945, 0.925] });
    glass.add(box(0.004, 0.15, 0.068), {}, { at: [0.6, side * 0.945, 0.925] });
    trim.add(box(0.03, 0.16, 0.014), CARBON, { at: [0.66, side * 0.82, 0.865], turn: [side * 0.45, 0, 0] });
    trim.add(new CylinderGeometry(0.03, 0.03, 0.05, 12), { colour }, { at: [-0.98, side * 1.0, 0.72] });
  });
}

/** In the body colour, with nothing of the livery on it. */
function plain(geometry: BufferGeometry): BufferGeometry {
  const uv = geometry.getAttribute("uv");
  for (let i = 0; i < uv.count; i++) uv.setXY(i, ...sheetPosition("top", [2.52, 0, 0]));
  return geometry;
}

function wingProfile(chord: number, thickness: number, camber: number): BufferGeometry {
  const steps = 14;
  const surface = (side: 1 | -1) =>
    Array.from({ length: steps + 1 }, (_, i): [number, number] => {
      const u = i / steps;
      return [-u * chord, -camber * 4 * u * (1 - u) + side * thickness * 1.4 * Math.sqrt(u) * (1 - u)];
    });
  return standing([...surface(1), ...surface(-1).toReversed()], 1.8);
}

function addWing(trim: Parts): void {
  trim.add(wingProfile(0.3, 0.03, 0.035), CARBON, { at: [-1.86, 0, 1.115], turn: [0, 0.12, 0] });
  trim.add(wingProfile(0.09, 0.012, 0.01), CARBON, { at: [-2.15, 0, 1.155], turn: [0, 0.5, 0] });
  both((side) => {
    trim.add(standing([[-1.84, 1.06], [-1.84, 1.155], [-2.2, 1.2], [-2.24, 1.19], [-2.24, 1.02], [-2.05, 1.0]], 0.012), CARBON, { at: [0, side * 0.905, 0] });
    // Swan necks: they hold the wing from above and leave its underside clean.
    trim.add(
      standing([[-1.55, 0.86], [-1.66, 1.1], [-1.8, 1.2], [-1.96, 1.165], [-1.96, 1.145], [-1.82, 1.165], [-1.73, 1.08], [-1.68, 0.86]], 0.014),
      CARBON,
      { at: [0, side * 0.42, 0] },
    );
  });
}

function addTail(trim: Parts, lamps: Parts): void {
  trim.add(tailBand([-0.83, 0.83], [0.63, 0.79], 0.008), BLACK);
  trim.add(tailBand([-0.8, 0.8], [0.705, 0.712], 0.011), CARBON);
  trim.add(tailBand([-0.36, 0.36], [0.36, 0.47], 0.008), BLACK);
  trim.add(tailBand([-0.86, 0.86], [0.818, 0.826], 0.003), { colour: "#050506" });
  lamps.add(tailBand([-0.09, 0.09], [0.39, 0.44], 0.015), { colour: "#ff1408", brakes: 1 });
  both((side) => {
    const span = ([a, b]: readonly [number, number]) => (side > 0 ? [a, b] : [-b, -a]) as [number, number];
    lamps.add(tailBand(span([0.34, 0.8]), [0.745, 0.773], 0.014), { colour: "#ff1408", brakes: 1 });
    lamps.add(tailBand(span([0.772, 0.8]), [0.655, 0.745], 0.014), { colour: "#ff1408", brakes: 1 });
    lamps.add(tailBand(span([0.6, 0.74]), [0.662, 0.682], 0.014), { colour: "#ff7a10", brakes: 0.4 });
    trim.add(new CylinderGeometry(0.062, 0.062, 0.12, 24, 1, true), STEEL, { at: [-2.09, side * 0.15, 0.53], turn: [0, 0, Math.PI / 2] });
    trim.add(new CylinderGeometry(0.054, 0.054, 0.12, 24, 1, true), { colour: "#26282b", metal: 0.6 }, { at: [-2.088, side * 0.15, 0.53], turn: [0, 0, Math.PI / 2] });
    trim.add(new CylinderGeometry(0.056, 0.056, 0.004, 20), BLACK, { at: [-2.11, side * 0.15, 0.53], turn: [0, 0, Math.PI / 2] });
    trim.add(tailBand(span([0.7, 0.88]), [0.42, 0.56], 0.007), BLACK);
  });
  // Diffuser with six strakes, between the tyres so that these show.
  trim.add(box(0.74, 1.26, 0.015), CARBON, { at: [-1.76, 0, 0.215], turn: [0, 0.27, 0] });
  for (const y of [-0.62, -0.38, -0.13, 0.13, 0.38, 0.62]) {
    trim.add(standing([[-1.42, 0.09], [-2.12, 0.09], [-2.16, 0.33], [-1.42, 0.12]], 0.012), CARBON, { at: [0, y, 0] });
  }
}

