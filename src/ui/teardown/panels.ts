// The skin of the car, taken off panel by panel. Its shape is that of scene/body.ts, so that the assembled car is the one that races.

import { BufferAttribute, BufferGeometry, Matrix4, Vector3 } from "three";
import { ARCH_CENTRE, ARCHES, cabinKnots, HULL, hullKnots, onCurve, station, TAIL, tailDepth } from "../scene/body.ts";
import { sheetPosition } from "../scene/livery.ts";
import { WING_MOUNTS } from "./fit.ts";
import type { Part, Place, System } from "./part.ts";
import { block, bolt, circle, cut, FINISH, type Finish, nut, pipe, place, type Point, rod, rounded, Solid, type Spot, tube,
  turned } from "./shapes.ts";

// Surfaces of the left half. The first number runs along the car, the second from the sill over the shoulder to the middle.

type Surface = (u: number, v: number) => Spot;

const mix = (a: number, b: number, share: number) => a + (b - a) * share;
const plus = (a: Spot, b: Spot, times = 1): Spot => [a[0] + b[0] * times, a[1] + b[1] * times, a[2] + b[2] * times];
const minus = (a: Spot, b: Spot) => plus(a, b, -1);
const cross = (a: Spot, b: Spot): Spot => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Spot, b: Spot) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const size = (a: Spot) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: Spot): Spot => {
  const length = size(a);
  return length > 1e-12 ? [a[0] / length, a[1] / length, a[2] / length] : [-1, 0, 0];
};
const steps = (count: number) => Array.from({ length: count + 1 }, (_, i) => i / count);
/** The larger of two numbers, rounded off where they are about the same. */
const larger = (a: number, b: number, round: number) => Math.max(a, b) + Math.max(0, round - Math.abs(a - b)) ** 2 / (4 * round);

const along = (knots: readonly Point[], v: number): Point => {
  const segment = Math.min(knots.length - 2, Math.floor(v));
  return onCurve(knots, segment, v - segment);
};

/** Shoulder line, where the livery changes from the side view to the top view, and the middle of the car. */
const [CROWN, MIDDLE] = [5, 8];

/** Remembers the last section, because most points are asked for several to a section. */
const latest = <T>(make: (x: number) => T) => {
  let [at, kept] = [Number.NaN, undefined as T];
  return (x: number): T => {
    if (x !== at) [at, kept] = [x, make(x)];
    return kept;
  };
};

const hullAt = latest((x) => {
  const [, bottom, sill, , flank, , crown] = station(HULL, x);
  let over = 0;
  for (const [centre, radius] of ARCHES) if (Math.abs(x - centre) < radius) over = ARCH_CENTRE + Math.sqrt(radius ** 2 - (x - centre) ** 2);
  const middle = larger(flank, over + 0.03, 0.08);
  return hullKnots(x, sill, bottom, middle, larger(crown, middle + 0.05, 0.04));
});
const hull: Surface = (x, reach) => {
  const v = Math.min(MIDDLE, Math.max(0, reach));
  const [y, z] = along(hullAt(x), v);
  return [x, v >= MIDDLE ? 0 : y, z];
};

/** Painted panels lie 6 mm above the glass. */
const LIFT = 0.006;
const CABIN_MIDDLE = 5;
const glassAt = latest(cabinKnots);
const cabinAt = (lift: number): Surface => (x, reach) => {
  const v = Math.min(CABIN_MIDDLE, Math.max(0, reach));
  const [y, z] = along(glassAt(x), v);
  return v >= CABIN_MIDDLE ? [x, 0, z + lift] : [x, y + lift * 0.6 * Math.min(1, y / 0.1), z + lift];
};
const [glazing, cabin] = [cabinAt(0), cabinAt(LIFT)];

/** The painted tail: from its middle (0) to its edge (1), and around the edge; -1 to 0 is the lower edge. */
const TAIL_MIDDLE = 0.6;
const tail: Surface = (reach, v) => {
  const [, y, z] = hull(TAIL, v);
  const angle = (Math.max(0, reach) * Math.PI) / 2;
  const share = Math.sin(angle) ** (2 / 3);
  return [TAIL - 0.085 * Math.cos(angle), y * Math.min(1, 1 + v) * share, TAIL_MIDDLE + (z - TAIL_MIDDLE) * share];
};
/** The same, seen from behind: a point of the picture and how far inside the panel. */
const behind = (y: number, z: number, inside = 0): Spot => [tailDepth(y, z) + inside, y, z];

/** Points out of the car. */
function normalOf(surface: Surface, u: number, v: number): Spot {
  const [du, dv] = [0.002, 0.02];
  const n = unit(cross(minus(surface(u, v + dv), surface(u, v - dv)), minus(surface(u + du, v), surface(u - du, v))));
  return Math.abs(surface(u, v)[1]) < 1e-6 ? unit([n[0], 0, n[2]]) : n;
}
/** A point above (or below) the skin. */
const raise = (surface: Surface, u: number, v: number, by: number): Spot => plus(surface(u, v), normalOf(surface, u, v), by);

/** Where on a section one of its coordinates has a value. */
function find(surface: Surface, x: number, from: number, to: number, axis: 1 | 2, value: number): number {
  const rising = surface(x, to)[axis] > surface(x, from)[axis];
  for (let i = 0; i < 30; i++) {
    const half = (from + to) / 2;
    if (surface(x, half)[axis] < value === rising) from = half;
    else to = half;
  }
  return (from + to) / 2;
}

/** A place on the skin and the direction out of the car. */
interface Seat { at: Spot; up: Spot }
type Look = "side" | "top" | "rear";
type Finder = (look: Look, x: number, b: number) => Seat;
const seatAt = (surface: Surface, x: number, v: number): Seat => ({ at: surface(x, v), up: normalOf(surface, x, v) });
const onHull: Finder = (look, x, b) => seatAt(hull, x, look === "side" ? find(hull, x, 0, CROWN, 2, b) : find(hull, x, 3, MIDDLE, 1, b));
const onCabin: Finder = (look, x, b) => seatAt(cabin, x, look === "side" ? find(cabin, x, 0, 3, 2, b) : find(cabin, x, 0.5, CABIN_MIDDLE, 1, b));
const onTail: Finder = (_, y, z) => {
  const e = 0.004;
  const [dy, dz] = [tailDepth(y + e, z) - tailDepth(y - e, z), tailDepth(y, z + e) - tailDepth(y, z - e)];
  return { at: behind(y, z), up: unit([-1, dy / (2 * e), dz / (2 * e)]) };
};
/** Above a point of the plan; works on both sides of the car. */
const over = (finder: Finder, x: number, y: number, by = 0): Spot => {
  const { at, up } = finder("top", x, Math.abs(y));
  const spot = plus(at, up, by);
  return y < 0 ? [spot[0], -spot[1], spot[2]] : spot;
};

// Outlines are drawn as the car is seen from the side (x, z), from above (x, y) or from behind (y, z).

/** How far inside an outline a point lies, metres. */
type Keep = (spot: Spot) => number;
const SEEN: Record<Look, readonly [0 | 1, 1 | 2]> = { side: [0, 2], top: [0, 1], rear: [1, 2] };

function within(look: Look, outline: readonly Point[]): Keep {
  const [first, second] = SEEN[look];
  const sides = outline.map((from, i) => {
    const to = outline[(i + 1) % outline.length];
    const [dx, dy] = [to[0] - from[0], to[1] - from[1]];
    return [from[0], from[1], dx, dy, dx * dx + dy * dy || 1] as const;
  });
  const [lowA, lowB, highA, highB] = [
    Math.min(...outline.map(([a]) => a)), Math.min(...outline.map(([, b]) => b)), Math.max(...outline.map(([a]) => a)),
      Math.max(...outline.map(([, b]) => b)),
  ];
  return (spot) => {
    const [a, b] = [spot[first], spot[second]];
    // Far away, the distance to the box around it will do.
    const far = Math.max(lowA - a, a - highA, lowB - b, b - highB);
    if (far > 0.12) return -far;
    let [near, inside] = [1e9, false];
    for (const [x, y, dx, dy, square] of sides) {
      const share = Math.min(1, Math.max(0, ((a - x) * dx + (b - y) * dy) / square));
      near = Math.min(near, (a - x - share * dx) ** 2 + (b - y - share * dy) ** 2);
      if (y > b !== y + dy > b && a < x + (dx * (b - y)) / dy) inside = !inside;
    }
    return inside ? Math.sqrt(near) : -Math.sqrt(near);
  };
}
const all = (...keeps: Keep[]): Keep => (spot) => {
  let least = 1e9;
  for (const keep of keeps) least = Math.min(least, keep(spot));
  return least;
};
const not = (keep: Keep): Keep => (spot) => -keep(spot);
const any = (...keeps: Keep[]) => not(all(...keeps.map(not)));
const grown = (keep: Keep, by: number): Keep => (spot) => keep(spot) + by;

/** Rounds the corners of an outline. */
const soften = (outline: readonly Point[], radius: number): Point[] =>
  outline.flatMap((corner, i): Point[] => {
    const towards = ([x, y]: Point): Point => {
      const length = Math.hypot(x - corner[0], y - corner[1]);
      const step = Math.min(radius, length * 0.45) / length;
      return [mix(corner[0], x, step), mix(corner[1], y, step)];
    };
    const [from, to] = [towards(outline[(i + outline.length - 1) % outline.length]), towards(outline[(i + 1) % outline.length])];
    const bend = (u: number, k: 0 | 1) => (1 - u) ** 2 * from[k] + 2 * u * (1 - u) * corner[k] + u * u * to[k];
    return steps(radius > 0.04 ? 10 : radius > 0.015 ? 5 : 3).map((u): Point => [bend(u, 0), bend(u, 1)]);
  });

// Meshes: three corners for every triangle, counterclockwise from outside.

/** `look` tells where on the livery a corner finds its paint; "plain" is the body colour. */
interface Corner extends Seat { look: Look | "plain" }
type Range = readonly [from: number, to: number, steps: number];
/** The edge of a `bare` one is stiff enough without a second layer. */
interface Patch { surface: Surface; u: Range; v: Range; look?: Corner["look"]; keep?: Keep; bare?: boolean }

/**
 * The part of a surface where `keep` is positive. Triangles are divided only where the surface or the outline bends, always the same
 * way on both sides of an edge, and then cut along the outline.
 */
function trim({ surface, u, v, look = "plain" }: Patch, keep: Keep, tolerance = 0.0035, finest = 0.016): Corner[] {
  interface Dot { u: number; v: number; at: Spot; keep: number }
  const dots: Dot[] = [];
  const add = (a: number, b: number) => {
    const at = surface(a, b);
    return dots.push({ u: a, v: b, at, keep: keep(at) }) - 1;
  };
  const key = (a: number, b: number) => (a < b ? a * 4e6 + b : b * 4e6 + a);
  const long = (a: number, b: number) => size(minus(dots[a].at, dots[b].at));
  const middles = new Map<number, number>();
  const middle = (a: number, b: number): number => {
    let found = middles.get(key(a, b));
    if (found === undefined) middles.set(key(a, b), (found = add((dots[a].u + dots[b].u) / 2, (dots[a].v + dots[b].v) / 2)));
    return found;
  };
  /** Whether an edge strays from the surface, or passes over a piece of the outline. */
  const bent = (a: number, b: number): boolean => {
    const [A, B, length] = [dots[a], dots[b], long(a, b)];
    if (length < finest || Math.max(A.keep, B.keep) < -length) return false;
    const M = dots[middle(a, b)];
    if (size(minus(M.at, [(A.at[0] + B.at[0]) / 2, (A.at[1] + B.at[1]) / 2, (A.at[2] + B.at[2]) / 2])) > Math.min(2.5 * tolerance,
      0.0025)) return true;
    if (A.keep > 0 !== B.keep > 0) return false;
    const close = Math.min(Math.abs(A.keep), Math.abs(B.keep), Math.abs(M.keep)) < length / 4;
    return A.keep > 0 !== M.keep > 0 || (close && length > 2 * finest && Math.abs(M.keep - (A.keep + B.keep) / 2) > 3 * tolerance);
  };
  const crossings = new Map<number, number>();
  const crossing = (a: number, b: number): number => {
    const known = crossings.get(key(a, b));
    if (known !== undefined) return known;
    let [from, to] = a < b ? [dots[a], dots[b]] : [dots[b], dots[a]];
    let found = -1;
    for (let i = 0; i < 4; i++) {
      const share = from.keep / (from.keep - to.keep);
      found = add(mix(from.u, to.u, share), mix(from.v, to.v, share));
      if (Math.abs(dots[found].keep) < 1e-5) break;
      if (dots[found].keep > 0 === from.keep > 0) from = dots[found];
      else to = dots[found];
    }
    crossings.set(key(a, b), found);
    return found;
  };

  const grid = steps(u[2]).map((i) => steps(v[2]).map((j) => add(mix(u[0], u[1], i), mix(v[0], v[1], j))));
  type Triangle = readonly [number, number, number];
  let triangles: Triangle[] = [];
  for (let i = 0; i < u[2]; i++) {
    for (let j = 0; j < v[2]; j++) {
      const [a, b, c, d] = [grid[i][j], grid[i][j + 1], grid[i + 1][j + 1], grid[i + 1][j]];
      triangles.push([a, b, c], [a, c, d]);
    }
  }
  /** Where the outline passes through a triangle: the edges it crosses. */
  const crossed = (ends: Triangle) => [0, 1, 2].map((i) => [ends[i],
    ends[(i + 1) % 3]] as const).filter(([a, b]) => dots[a].keep >= 0 !== dots[b].keep >= 0);
  for (let round = 0; round < 8; round++) {
    const divided = new Set<number>();
    for (const ends of triangles) {
      for (const i of [0, 1, 2]) if (bent(ends[i], ends[(i + 1) % 3])) divided.add(key(ends[i], ends[(i + 1) % 3]));
      const edges = crossed(ends);
      if (edges.length < 2 || edges.every(([a, b]) => long(a, b) < finest)) continue;
      const [from, to] = edges.map(([a, b]) => dots[crossing(a, b)]);
      if (Math.abs(keep(surface((from.u + to.u) / 2, (from.v + to.v) / 2))) < tolerance / 2) continue;
      for (const [a, b] of edges) if (long(a, b) >= finest) divided.add(key(a, b));
    }
    if (!divided.size) break;
    triangles = triangles.flatMap((ends): Triangle[] => {
      const cuts = ends.map((end, i) => (divided.has(key(end, ends[(i + 1) % 3])) ? middle(end, ends[(i + 1) % 3]) : -1));
      const count = cuts.filter((i) => i >= 0).length;
      if (count === 0) return [ends];
      // Turned so that the first edge is divided and, if two are, the last is not.
      const first = [0, 1, 2].find((i) => cuts[i] >= 0 && (count !== 2 || cuts[(i + 2) % 3] < 0))!;
      const [a, b, c] = [0, 1, 2].map((i) => ends[(first + i) % 3]);
      const [ab, bc, ca] = [0, 1, 2].map((i) => cuts[(first + i) % 3]);
      if (count === 3) return [[a, ab, ca], [ab, b, bc], [ca, bc, c], [ab, bc, ca]];
      return count === 2 ? [[ab, b, bc], [a, ab, bc], [a, bc, c]] : [[a, ab, c], [ab, b, c]];
    });
  }
  const corners: Corner[] = [];
  const done = new Map<number, Corner>();
  const corner = (i: number): Corner => {
    let found = done.get(i);
    if (!found) done.set(i, (found = { at: dots[i].at, up: normalOf(surface, dots[i].u, dots[i].v), look }));
    return found;
  };
  // Along the car and from sill to middle runs clockwise when the first number falls towards the tail.
  const flip = u[1] < u[0];
  const emit = (a: number, b: number, c: number) => {
    const [A, B, C] = [corner(a), corner(b), corner(c)];
    if (size(cross(minus(B.at, A.at), minus(C.at, A.at))) < 1e-10) return;
    corners.push(...(flip ? [A, C, B] : [A, B, C]));
  };
  for (const ends of triangles) {
    const ring = ends.flatMap((from, i) => {
      const to = ends[(i + 1) % 3];
      const inside = dots[from].keep >= 0;
      return [...(inside ? [from] : []), ...(inside !== dots[to].keep >= 0 ? [crossing(from, to)] : [])];
    });
    for (let i = 2; i < ring.length; i++) emit(ring[0], ring[i - 1], ring[i]);
  }
  return corners;
}

/** Two triangles between an edge and its copy one step further out. */
const strip = (a: Corner, b: Corner, nextA: Corner, nextB: Corner) => [b, a, nextA, b, nextA, nextB];

interface Rim {
  /** Radius of the rolled edge. */
  roll?: (spot: Spot) => number;
  /** How far the edge is turned inwards. */
  depth?: number;
  /** Places where the panel goes on in another patch. */
  open?: (spot: Spot) => boolean;
}

/** Rolls every free edge inwards. */
function rim(corners: readonly Corner[], { roll = () => 0.0015, depth = 0.01, open = () => false }: Rim = {}): Corner[] {
  const name = ({ at }: Corner) => at.map((v) => Math.round(v * 5e4) + 0).join();
  const edges = new Map<string, [Corner, Corner]>();
  for (let i = 0; i < corners.length; i += 3) {
    for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
      const [from, to] = [corners[i + a], corners[i + b]];
      if (!edges.delete(`${name(to)}|${name(from)}`)) edges.set(`${name(from)}|${name(to)}`, [from, to]);
    }
  }
  const middle = (a: Corner, b: Corner) => Math.abs(a.at[1]) < 1e-6 && Math.abs(b.at[1]) < 1e-6;
  const free = [...edges.values()].filter(([a, b]) => name(a) !== name(b) && !middle(a, b) && !(open(a.at) && open(b.at)));
  const outwards = new Map<string, Spot>();
  for (const [a, b] of free) {
    const way = cross(unit(minus(b.at, a.at)), a.up);
    for (const end of [a, b]) outwards.set(name(end), plus(outwards.get(name(end)) ?? [0, 0, 0], way));
  }
  // One edge will do where several lie in line.
  const starts = new Map<string, [Corner, Corner]>();
  const forked = free.filter((edge) => starts.size === starts.set(name(edge[0]), starts.get(name(edge[0])) ?? edge).size);
  const straight = ([a, b]: [Corner, Corner], [, c]: [Corner, Corner]) => size(minus(c.at, a.at)) < 0.045 &&
    dot(unit(minus(b.at, a.at)), unit(minus(c.at, b.at))) > 0.9998 && dot(a.up, c.up) > 0.995;
  for (const from of [...starts.keys()]) {
    for (let edge = starts.get(from); edge; ) {
      const [end, following] = [name(edge[1]), starts.get(name(edge[1]))];
      if (!following || end === from || !straight(edge, following)) break;
      starts.delete(end);
      starts.set(from, (edge = [edge[0], following[1]]));
    }
  }
  // Steps outwards and down in radii, 2 being the far end of the turned edge, and quarters by which the surface has turned.
  type Ring = readonly [out: number, down: number, lean: number];
  const at = (corner: Corner, [out, down, lean]: Ring): Corner => {
    const radius = roll(corner.at);
    let way = unit(outwards.get(name(corner))!);
    if (Math.abs(corner.at[1]) < 1e-6) way = unit([way[0], 0, way[2]]);
    const spot = plus(plus(corner.at, way, radius * out), corner.up,
      down === 2 ? -Math.max(depth, radius > 0.004 ? radius + 0.004 : 0) : -radius * down);
    const up = plus(plus([0, 0, 0], corner.up, Math.cos((lean * Math.PI) / 2)), way, Math.sin((lean * Math.PI) / 2));
    return { at: spot, up, look: corner.look };
  };
  const half = Math.SQRT1_2;
  const [flat, slope, folded, end]: Ring[] = [[0, 0, 0], [half, 1 - half, 0.5], [1, 1, 1], [1, 2, 1]];
  return [...starts.values(), ...forked].flatMap(([a, b]) => {
    const rings = roll(a.at) > 0.004 ? [flat, slope, folded, end] : roll(a.at) > 0 ? [flat, folded, end] : [folded, end];
    return rings.slice(1).flatMap((next, i) => strip(at(a, rings[i]), at(b, rings[i]), at(a, next), at(b, next)));
  });
}

/** A panel with rolled edges. */
function shell(patches: readonly Patch[], keep: Keep, edge: Rim = {}, tolerance?: number, finest?: number): Corner[] {
  const corners = patches.flatMap((patch) => trim(patch, patch.keep ? all(keep, patch.keep) : keep, tolerance, finest));
  return [...corners, ...rim(corners, edge)];
}

/** A board with a back wall, for what is seen from both sides. */
function board(patches: readonly Patch[], keep: Keep, depth: number, tolerance?: number, finest?: number): Corner[] {
  const corners = patches.flatMap((patch) => trim(patch, keep, tolerance, finest));
  return [...corners, ...rim(corners, { roll: () => 0, depth }), ...lining(corners, depth)];
}

/** The inner face: turned round and `depth` further in. */
const lining = (corners: readonly Corner[], depth: number): Corner[] =>
  corners.map((_, i) => {
    const { at, up, look } = corners[i % 3 === 1 ? i + 1 : i % 3 === 2 ? i - 1 : i];
    return { at: plus(at, up, -depth), up: plus([0, 0, 0], up, -1), look };
  });

/** The same thing for the other side of the car. */
const other = (corners: readonly Corner[]): Corner[] =>
  corners.map((_, i) => {
    const { at, up, look } = corners[i % 3 === 0 ? i + 1 : i % 3 === 1 ? i - 1 : i];
    return { at: [at[0], -at[1], at[2]], up: [up[0], -up[1], up[2]], look };
  });
const twin = (corners: readonly Corner[]) => [...corners, ...other(corners)];

function surfaceOf(corners: readonly Corner[]): BufferGeometry {
  const fill = (name: "at" | "up") => {
    const numbers = new Float32Array(corners.length * 3);
    corners.forEach((corner, i) => numbers.set(corner[name], 3 * i));
    return new BufferAttribute(numbers, 3);
  };
  return new BufferGeometry().setAttribute("position", fill("at")).setAttribute("normal", fill("up"));
}
/** Lacquer. The material finds the livery through `uv` and shows bare carbon on the back. */
function painted(corners: readonly Corner[]): BufferGeometry {
  const uv = new Float32Array(corners.length * 2);
  // The livery draws the edges of bonnet and bumper on the shoulder too. Here real gaps show them, so the shoulder takes its paint from beside
  // these lines.
  const below = (spot: Spot): Spot => {
    const [x, y, z] = spot;
    return z < 0.705 || x < 0.9 || x > 2 ? spot : [NOSE(spot) > 0 ? Math.max(x, 1.96) : Math.min(x, 1.862), y, 0.705];
  };
  corners.forEach(({ at, look }, i) => uv.set(look === "side" ? sheetPosition(look, below(at))
    : sheetPosition("top", look === "top" ? at : [2.52, 0, 0]), 2 * i));
  const shape = new Solid().add(surfaceOf(corners), { ...FINISH.plastic, colour: "#338ced" }).build();
  shape.setAttribute("uv", new BufferAttribute(uv, 2));
  return shape;
}
const made = (corners: readonly Corner[], finish: Finish) => new Solid().add(surfaceOf(corners), finish).build();

/** A bent plate over the unit square; `thickness` lies behind its face. */
function sheet(at: (s: number, t: number) => Spot, [columns, rows]: Point, thickness: number): Corner[] {
  const e = 1e-3;
  const dot = (s: number, t: number): Corner => ({
    at: at(s, t),
    up: unit(cross(minus(at(Math.min(1, s + e), t), at(Math.max(0, s - e), t)), minus(at(s, Math.min(1, t + e)), at(s, Math.max(0, t - e))))),
    look: "plain",
  });
  const grid = steps(columns).map((s) => steps(rows).map((t) => dot(s, t)));
  const deep = ({ at: spot, up }: Corner, way: Spot): Corner => ({ at: plus(spot, up, -thickness), up: way, look: "plain" });
  const corners: Corner[] = [];
  for (let i = 0; i < columns; i++) {
    for (let j = 0; j < rows; j++) {
      const [a, b, c, d] = [grid[i][j], grid[i + 1][j], grid[i + 1][j + 1], grid[i][j + 1]];
      corners.push(a, b, c, a, c, d, ...[b, a, c, c, a, d].map((corner) => deep(corner, plus([0, 0, 0], corner.up, -1))));
    }
  }
  const border = [
    ...grid.map((column) => column[0]), ...grid[columns].slice(1), ...grid.toReversed().slice(1).map((column) => column[rows]),
    ...grid[0].toReversed().slice(1),
  ];
  for (let i = 0; i + 1 < border.length; i++) {
    const [a, b] = [border[i], border[i + 1]];
    const way = unit(cross(minus(b.at, a.at), a.up));
    corners.push(...strip({ ...a, up: way }, { ...b, up: way }, deep(a, way), deep(b, way)));
  }
  return corners;
}

/** Crossed wires within an outline, laid on whatever `at` describes. */
function net(outline: readonly Point[], at: (a: number, b: number) => Spot, pitch: number, radius = 0.0012, lean = 0.6): Corner[] {
  const wires: Corner[] = [];
  for (const angle of [lean, -lean]) {
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    const corners = outline.map(([a, b]): Point => [a * cos + b * sin, b * cos - a * sin]);
    const heights = corners.map(([, height]) => height);
    for (let height = Math.min(...heights) + pitch / 2; height < Math.max(...heights); height += pitch) {
      const ends = corners
        .flatMap(([a, b], i) => {
          const [c, d] = corners[(i + 1) % corners.length];
          return b > height !== d > height ? [a + ((height - b) / (d - b)) * (c - a)] : [];
        })
        .sort((a, b) => a - b);
      for (let i = 0; i + 1 < ends.length; i += 2) {
        const length = ends[i + 1] - ends[i];
        if (length < 0.004) continue;
        const bends = Math.max(1, Math.round(length / 0.12));
        const spots = steps(bends).map((share) => mix(ends[i], ends[i + 1], share)).map((a) => at(a * cos - height * sin, a * sin + height * cos));
        wires.push(...wire(spots, radius));
      }
    }
  }
  return wires;
}
/** Three-sided is enough for a millimetre. */
function wire(spots: readonly Spot[], radius: number): Corner[] {
  const rings = spots.map((spot, i) => {
    const way = unit(minus(spots[Math.min(spots.length - 1, i + 1)], spots[Math.max(0, i - 1)]));
    const aside = unit(cross(way, Math.abs(way[2]) > 0.8 ? [1, 0, 0] : [0, 0, 1]));
    const across = cross(way, aside);
    return [0, 1, 2, 3].map((k): Corner => {
      const angle = (2 * Math.PI * (k % 3)) / 3;
      const up = plus(plus([0, 0, 0], aside, Math.cos(angle)), across, Math.sin(angle));
      return { at: plus(spot, up, radius), up, look: "plain" };
    });
  });
  return rings.slice(1).flatMap((next, i) => [0, 1, 2].flatMap((k) => [rings[i][k], rings[i][k + 1], next[k + 1], rings[i][k], next[k + 1],
    next[k]]));
}

/** A hollow stiffener glued to the inside of a panel, along points of its skin. */
function rib(seats: readonly Seat[], width = 0.036, height = 0.011): Corner[] {
  const profile = [[-width / 2, 0.002], [-width / 2 + 0.007, height], [width / 2 - 0.007, height], [width / 2, 0.002]] as const;
  const lines = seats.map(({ at, up }, i) => {
    const across = unit(cross(up, minus(seats[Math.min(seats.length - 1, i + 1)].at, seats[Math.max(0, i - 1)].at)));
    return profile.map(([aside, down]) => plus(plus(at, across, aside), up, -down));
  });
  return lines.slice(1).flatMap((next, i) =>
    [0, 1, 2].flatMap((k) => {
      const [a, b, c, d] = [lines[i][k], next[k], next[k + 1], lines[i][k + 1]];
      const up = unit(cross(minus(d, a), minus(b, a)));
      return [a, d, c, a, c, b].map((at): Corner => ({ at, up, look: "plain" }));
    }),
  );
}
/** Seats along a line drawn on the car. */
const line = (finder: Finder, look: Look, from: Point, to: Point, count = 6) =>
  steps(count).map((share) => finder(look, mix(from[0], to[0], share), mix(from[1], to[1], share)));

/** Stands on the skin: z points out of the car, x as far forwards as it can. */
function stand({ at, up }: Seat, side: 1 | -1 = 1, sink = 0): Matrix4 {
  const [n, spot] = [up, plus(at, up, -sink)].map(([x, y, z]): Spot => [x, side * y, z]);
  const forwards = unit(plus([1, 0, 0], n, -n[0]));
  return new Matrix4().makeBasis(new Vector3(...forwards), new Vector3(...cross(n, forwards)), new Vector3(...n)).setPosition(...spot);
}
/** With its own z along a direction. */
function pointing(at: Spot, way: Spot): Matrix4 {
  const z = unit(way);
  const x = unit(cross(Math.abs(z[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], z));
  return new Matrix4().makeBasis(new Vector3(...x), new Vector3(...cross(z, x)), new Vector3(...z)).setPosition(...at);
}
/** For plates drawn in x and z that stand upright along the car. */
const upright = (shape: BufferGeometry, y = 0) => shape.rotateX(Math.PI / 2).translate(0, y, 0);

// Where one panel ends and the next begins: the shut lines of scene/livery.ts.

/** Half of the gap between two panels, and the radius of the edge inside it. */
const GAP = 0.003;
const NOSE = within("side", [[1.7, 0.2], [1.95, 0.2], [1.93, 0.62], [1.86, 0.75], [1.86, 1], [3, 1], [3, -1], [1.7, -1]]);
const DOOR = within("side", soften([[0.78, 0.25], [0.86, 0.6], [0.8, 0.79], [0.8, 1.3], [-0.5, 1.3], [-0.5, 0.84], [-0.4, 0.6], [-0.42, 0.25]],
  0.02));
const REAR = within("side", [[-1.66, -1], [-1.66, 0.3], [-1.7, 0.6], [-1.68, 0.86], [-1.68, 2], [-4, 2], [-4, -1]]);
const BONNET = within("top", soften([[2.3, -1], [2.3, 0.55], [2.02, 0.68], [1.1, 0.66], [1.1, -1]], 0.05));
/** Seam between roof and engine cover, and the open rear end of the cabin. */
const [SEAM, CABIN_END] = [-0.653, -1.64];
const COVER = within("top", soften([[SEAM, -1], [-0.66, 0.5], [-1.9, 0.42], [-1.9, -1]], 0.03));
const SILL = 0.25;
const ARCH: Keep = (spot) => Math.min(...ARCHES.map(([centre, radius]) => Math.hypot(spot[0] - centre, spot[2] - ARCH_CENTRE) - radius));

const ARCHED = grown(ARCH, -0.0015);

/** Where the cabin meets the hull. */
const FEET = steps(45).map((share) => {
  const x = mix(1.06, CABIN_END, share);
  let [low, high] = [0, 2];
  for (let i = 0; i < 26; i++) {
    const v = (low + high) / 2;
    const [, y, z] = cabin(x, v);
    if (z > hull(x, find(hull, x, 3, MIDDLE, 1, y))[2]) high = v;
    else low = v;
  }
  return { x, v: high, at: cabin(x, high) };
});
const footAt = (x: number) => {
  const share = Math.min(0.99999, Math.max(0, (1.06 - x) / (1.06 - CABIN_END))) * (FEET.length - 1);
  const [a, b] = [FEET[Math.floor(share)], FEET[Math.floor(share) + 1]];
  return { v: mix(a.v, b.v, share % 1), z: mix(a.at[2], b.at[2], share % 1), y: mix(a.at[1], b.at[1], share % 1) };
};
const CABIN = within("top", [[1.06, -1], ...FEET.map(({ at }): Point => [at[0], at[1]]), [CABIN_END, -1]]);

const smooth = (x: number, from: number, to: number) => {
  const share = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return share * share * (3 - 2 * share);
};
/** Lower edge of the painted roof and windscreen pillar on a section of the cabin, and the edge towards the windscreen. */
const eave = (x: number) => mix(1.75, 2, smooth(x, 0.3, 0.12));
const PILLAR = 2.5;
const HEADER = 0.205;
const planOf = (x: number, v: number): Point => [x, cabin(x, v)[1]];
const sideOf = (x: number, v: number): Point => [x, cabin(x, v)[2]];
const between = (from: number, to: number, count: number) => steps(count).map((share) => mix(from, to, share));
const ROOF = within("top", [
  [-0.65, -1], ...between(-0.65, 1.045, 34).map((x) => planOf(x, eave(x))), ...between(1.045, HEADER + 0.045, 14).map((x) => planOf(x, PILLAR)),
  ...steps(5).map((u): Point => [HEADER + 0.045 * (1 - u) ** 2, planOf(HEADER, PILLAR)[1] - 0.045 * u ** 2]), [HEADER, -1],
]);
const SCREEN = within("top", [[1.056, -1], ...between(1.056, HEADER - 0.02, 18).map((x): Point => [x, planOf(x, PILLAR)[1] + 0.012]),
  [HEADER - 0.02, -1]]);
const HATCH = within("top", soften([[0.11, 0.18], [0.11, 0.45], [-0.31, 0.45], [-0.31, 0.18]], 0.05));
const SCUTTLE_EDGE = within("top", [[1.1, -1], [1.1, 0.66], [1.02, 0.6], [0.99, 0.6], [0.99, -1]]);

/** The side window, the carbon plate in front of it that carries the mirror, and the black plate behind it. */
const [WINDOW_FRONT, WINDOW_REAR] = [0.6, -0.49];
const top = (x: number) => sideOf(x, eave(x) - 0.05);
const bottom = (x: number): Point => [x, footAt(x).z + 0.008];
const WINDOW = soften([
  ...between(WINDOW_FRONT - 0.09, WINDOW_REAR - 0.05, 10).map(top), ...between(WINDOW_REAR, WINDOW_FRONT, 10).map(bottom),
], 0.02);
const SAIL = soften([...between(0.985, WINDOW_FRONT - 0.082, 8).map(top), ...between(WINDOW_FRONT + 0.008, 0.985, 6).map(bottom)], 0.008);
const BLIND = soften([...between(WINDOW_REAR - 0.058, -0.649, 4).map(top), ...between(-0.649, WINDOW_REAR - 0.008, 4).map(bottom)], 0.008);
const VENT_PANE = rounded(0.33, 0.1, 0.03, [0, 0.93]);

// Openings
const lampAt = (s: number, t: number): readonly [number, number] => [mix(2.27, 1.96, s), mix((8.2 + 2 * s) / 3, (13.2 - 0.6 * s) / 3, t)];
const drawn = (spot: Spot): Point => [spot[0], spot[2]];
const LAMP = soften([...steps(6).map((s) => drawn(hull(...lampAt(s, 0)))), ...steps(6).map((s) => drawn(hull(...lampAt(1 - s, 1))))], 0.025);
const SCOOP = soften([...steps(4).map((s) => drawn(hull(mix(2.35, 2.16, s), 0.75))),
  ...steps(4).map((s) => drawn(hull(mix(2.16, 2.35, s), mix(2, 2.47, s))))], 0.025);
const RADIATOR = soften([[1.84, 0.12], [1.8, 0.47], [1.46, 0.418], [1.5, 0.1]], 0.008);
const GILL = soften([[1.045, 0.33], [1.082, 0.65], [0.885, 0.585], [0.838, 0.435], [0.92, 0.33]], 0.02);
const INTAKE = soften([[-0.47, 0.53], [-0.53, 0.725], [-0.79, 0.75], [-0.77, 0.51]], 0.025);
const PIN = { x: [2.18, 1.2], y: 0.52 };
const SLOTS = Array.from({ length: 6 }, (_, i) => 1.66 - i * 0.068);
/** As dark in the livery; its rear edge is a little wider. */
const slot = (x: number, from: number, to: number) => soften([[x, from], [x, to], [x - 0.035, to + 0.005], [x - 0.035, from - 0.01]], 0.004);
const LOUVRES = Array.from({ length: 8 }, (_, i) => -1.02 - i * 0.075);
const GLASS_STRIP = soften([...between(-0.7, -1.56, 8).map((x) => planOf(x, 3.25)), ...between(-1.56, -0.7, 8).map((x) => planOf(x, 4.25))], 0.02);
/** Openings of the tail, seen from behind. */
const LAMP_BAND = soften([[-1, 0.635], [0.83, 0.635], [0.83, 0.79], [-1, 0.79]], 0.03);
const RAIN_BAND = soften([[-1, 0.376], [0.225, 0.376], [0.225, 0.452], [-1, 0.452]], 0.02);
const OUTLET = soften([[0.7, 0.42], [0.88, 0.42], [0.88, 0.56], [0.7, 0.56]], 0.025);
const EXHAUST = { y: 0.15, z: 0.53 };
const PIPE_HOLE = circle(0.063, 32, [EXHAUST.y, EXHAUST.z]);
/** The tow strap and the towing eye reach through here, on the right only. */
const STRAP_SLOT = rounded(0.05, 0.042, 0.008, [0.55, 0.345]);
const EYE_SLOT = rounded(0.094, 0.027, 0.012, [0.3, 0.352]);
const DECK = { x: WING_MOUNTS.x, y: WING_MOUNTS.y };

/** The side of the hull. The upper side dips as low as some of the openings and the wheel arches, so these are cut out here only. */
const side = (from: number, to: number, count: number, ...cuts: Keep[]): Patch =>
  ({ surface: hull, u: [from, to, count], v: [0, CROWN, 2 * CROWN], look: "side", keep: all(ARCHED, ...cuts) });
const upper = (from: number, to: number, count: number): Patch => ({ surface: hull, u: [from, to, count], v: [CROWN, MIDDLE, 6], look: "top" });

// Panels

interface Panel {
  /** Where the left one goes. */
  way: Spot;
  patches: readonly Patch[];
  keep: Keep;
  /** Louvres in the middle, left out of `keep` because no edge of double thickness runs around them. */
  slots?: Keep;
  edge?: Rim;
  /** Fasteners, on the left. */
  seats: readonly Seat[];
  /** More painted pieces. */
  extra?: () => Corner[];
  ribs?: () => (readonly Seat[])[];
  blades?: () => Corner[];
  nets?: () => Corner[];
  /** What is cut out of the right half only. */
  right?: Keep;
}

const shut = (keep: Keep) => grown(keep, -GAP);
const beside = (keep: Keep) => grown(not(keep), -GAP);
/** An opening in a panel. */
const without = (look: Look, outline: readonly Point[]) => beside(within(look, outline));
const hole = (x: number, y: number, radius: number): Keep => (spot) => Math.hypot(spot[0] - x, spot[1] - y) - radius;

const sideSeats = (finder: Finder, spots: readonly Point[]) => spots.map(([x, z]) => finder("side", x, z));
const topSeats = (finder: Finder, spots: readonly Point[]) => spots.map(([x, y]) => finder("top", x, y));

/** A slat across an opening in the upper side, sunk at its front edge. */
const slat = (finder: Finder, x: number, from: number, to: number, chord: number, low: number, high = -0.004): Corner[] =>
  sheet((s, t) => over(finder, x - chord * t, mix(to, from, s), mix(low, high, t)), [Math.max(2, Math.round((to - from) / 0.03)), 1], 0.0016);
/** A blade standing in an opening of the side. */
const fin = (from: Point, to: Point, depth: number): Corner[] =>
  sheet((s, t) => {
    const { at, up } = onHull("side", mix(from[0], to[0], s), mix(from[1], to[1], s));
    return plus(at, up, -0.001 - depth * t);
  }, [6, 1], 0.004);

const sunk = (look: Look, x: number, b: number, by: number) => { const { at, up } = onHull(look, x, b); return plus(at, up, -by); };

const bumper: Panel = {
  way: [1.05, 0, 0],
  patches: [side(2.46, 1.85, 10, without("side", LAMP), without("side", SCOOP)), upper(2.46, 1.85, 10)],
  keep: all(shut(NOSE), beside(BONNET)),
  edge: { roll: ([x]) => (x > 2.455 ? 0.011 : 0.0015) },
  seats: [
    ...sideSeats(onHull, [[1.972, 0.3], [1.968, 0.46], [1.955, 0.6]]),
    ...topSeats(onHull, [[2.325, 0.14], [2.325, 0.42], [2.2, 0.635], [2.06, 0.705]]),
  ],
  ribs: () => [line(onHull, "side", [2.3, 0.14], [1.98, 0.14]), line(onHull, "top", [2.37, 0.02], [2.37, 0.42], 5)],
  blades: () => sheet((s, t) => raise(hull, mix(2.36, 2.15, s), 1.45 + 0.17 * t, 0.012 - 0.02 * t), [8, 1], 0.004),
  nets: () => net(SCOOP, (x, z) => sunk("side", x, z, 0.03), 0.016),
};
const bonnet: Panel = {
  way: [0.45, 0, 0.95],
  patches: [upper(2.32, 1.08, 20)],
  keep: all(shut(BONNET), without("top", RADIATOR), ...PIN.x.map((x) => hole(x, PIN.y, 0.0085))),
  seats: [],
  ribs: () => [
    line(onHull, "top", [2.25, 0.055], [1.13, 0.055], 14), line(onHull, "top", [2.2, 0.5], [1.86, 0.55]),
      line(onHull, "top", [1.42, 0.08], [1.42, 0.6]),
    line(onHull, "top", [1.88, 0.08], [1.88, 0.6]), line(onHull, "top", [1.4, 0.38], [1.14, 0.5], 4),
  ],
  // The hot air of the radiator leaves between these blades.
  blades: () => [
    ...Array.from({ length: 5 }, (_, i) => 1.812 - i * 0.068).flatMap((x) => {
      const share = (1.84 - x) / 0.36;
      return slat(onHull, x, mix(0.122, 0.104, share) - 0.012, mix(0.47, 0.418, share) + 0.012, 0.062, -0.028);
    }),
    // Walls at the ends of the blades.
    ...([[0.118, 0.098], [0.474, 0.42]] as const).flatMap(([front, rear]) => sheet((s, t) =>
      over(onHull, mix(1.85, 1.455, s), mix(front, rear, s), -0.001 - 0.032 * t), [6, 1], 0.0016)),
  ],
};
const wing: Panel = {
  way: [0.35, 0.85, 0.3],
  patches: [side(1.97, 0.77, 20, without("side", GILL)), upper(1.97, 0.77, 20)],
  keep: all(
    beside(NOSE), beside(DOOR), beside(BONNET), beside(SCUTTLE_EDGE), grown(beside(CABIN), -0.003),
    (spot) => (spot[0] < 1.4 ? spot[2] - SILL - GAP : 1),
  ),
  slots: all(...SLOTS.map((x) => without("top", slot(x, 0.71, 0.9)))),
  seats: [...sideSeats(onHull, [[1.905, 0.32], [1.9, 0.48], [1.88, 0.66], [0.825, 0.3], [0.885, 0.67]]),
    ...topSeats(onHull, [[1.78, 0.71], [1.18, 0.69], [0.95, 0.7]])],
  extra: () => [0.38, 0.45, 0.52].flatMap((z) => fin([1.075, z + 0.04], [0.835, z], 0.03)),
  ribs: () => [line(onHull, "top", [1.78, 0.73], [1.22, 0.73], 10), line(onHull, "side", [1.0, 0.7], [1.0, 0.77], 2)],
  blades: () => SLOTS.flatMap((x) => slat(onHull, x + 0.012, 0.698, 0.908, 0.046, -0.022, -0.005)),
};
const doorPanel: Panel = {
  way: [0, 1.15, 0.1],
  patches: [side(0.87, -0.51, 23), { ...upper(0.87, -0.51, 23), v: [CROWN, 6, 1] }],
  keep: all(shut(DOOR), grown(beside(CABIN), -0.002), (spot) => spot[2] - SILL - GAP, without("side", rounded(0.15, 0.05, 0.02, [-0.31, 0.675]))),
  seats: [],
  ribs: () => [
    line(onHull, "side", [0.78, 0.5], [-0.36, 0.5], 14), line(onHull, "side", [0.76, 0.33], [-0.36, 0.33], 14),
      line(onHull, "side", [0.45, 0.31], [0.45, 0.74]),
    line(onHull, "side", [0.05, 0.31], [0.05, 0.74]),
  ],
  // Window frame and door handle.
  blades: () => {
    const window = within("side", WINDOW);
    const ring = board([{ surface: cabinAt(-0.006), u: [WINDOW_FRONT + 0.03, -0.57, 24], v: [0, 2.1, 4] }],
      all(grown(window, 0.02), grown(not(window), 0.016)), 0.012, 0.003, 0.028);
    const handle = sheet((s, t) => { const { at, up } = onHull("side", mix(-0.24, -0.38, s), mix(0.655, 0.695, t)); return plus(at, up,
      0.001 - 0.012 * smooth(s, 0.75, 1)); }, [8, 2], 0.004);
    const rail = [0.876, 0.984].flatMap((z) => sheet((s, t) => { const { at, up } = onCabin("side", mix(0.18, -0.34, s),
      z - 0.007 + 0.014 * t); return plus(at, up, -LIFT - 0.0045); }, [6, 1], 0.004));
    return [...ring, ...handle, ...rail];
  },
};
const quarter: Panel = {
  way: [-0.35, 0.95, 0.25],
  patches: [
    side(-0.38, -1.72, 22, grown(not(CABIN), 0.002), without("side", INTAKE)), { ...upper(-0.38, -1.72, 22), keep: grown(not(CABIN), 0.002) },
    { surface: cabin, u: [SEAM - GAP, CABIN_END, 16], v: [0, 3, 9], look: "top", keep: grown(CABIN, 0.002), bare: true },
  ],
  keep: all(beside(DOOR), beside(REAR), beside(COVER), (spot) => (spot[0] > -1.2 ? spot[2] - SILL - GAP : 1)),
  edge: { open: (spot) => spot[0] < SEAM + 0.01 && Math.abs(CABIN(spot)) < 0.004 },
  seats: [
    ...sideSeats(onHull, [[-0.45, 0.31], [-0.445, 0.47], [-0.55, 0.795], [-1.645, 0.42], [-1.67, 0.6]]), ...topSeats(onHull, [[-1.665, 0.74]]),
    ...topSeats(onCabin, [[-0.72, 0.53], [-1.0, 0.505], [-1.3, 0.485], [-1.58, 0.468]]),
  ],
  extra: () => [
    ...fin([-0.485, 0.62], [-0.79, 0.63], 0.05),
    ...sheet((s, t) => {
      const [, y, z] = cabin(CABIN_END, mix(footAt(CABIN_END).v, find(cabin, CABIN_END, 0, 5, 1, 0.44), s));
      return [CABIN_END, y, mix(over(onHull, CABIN_END, y)[2] - 0.002, z, t)];
    }, [6, 1], 0.002),
  ],
  ribs: () => [line(onHull, "side", [-0.62, 0.3], [-0.62, 0.47], 3), line(onHull, "side", [-0.8, 0.79], [-1.58, 0.8], 10),
    line(onHull, "top", [-0.85, 0.8], [-1.6, 0.76], 10)],
  blades: () => board([{ surface: cabinAt(0.001), u: [WINDOW_REAR + 0.02, -0.66, 4], v: [0, 2.2, 3] }], within("side", BLIND), 0.003),
  nets: () => net(INTAKE, (x, z) => sunk("side", x, z, 0.045), 0.016),
};
const roofPatch: Patch = { surface: cabin, u: [1.05, -0.65, 28], v: [1.5, CABIN_MIDDLE, 4], look: "top" };
const roof: Panel = {
  way: [0, 0, 1.4],
  patches: [roofPatch],
  keep: grown(ROOF, -0.0015),
  // Lies on the glass, so its edge is short.
  edge: { depth: 0.0055 },
  seats: topSeats(onCabin, [[0.17, 0.1], [0.17, 0.4], [-0.62, 0.1], [-0.62, 0.42], [-0.2, 0.52]]),
  ribs: () => [line(onCabin, "top", [0.17, 0.15], [-0.62, 0.15], 8), line(onCabin, "top", [-0.4, 0.03], [-0.4, 0.5]),
    line(onCabin, "top", [0.15, 0.03], [0.15, 0.5])],
};
const cover: Panel = {
  way: [-0.45, 0, 1.35],
  patches: [
    { surface: cabin, u: [SEAM - GAP, CABIN_END, 16], v: [1.5, CABIN_MIDDLE, 10], look: "top" }, upper(CABIN_END, -1.92, 5),
  ],
  keep: all(
    shut(COVER), without("top", GLASS_STRIP), ...[-0.05, 0.05].map((x) => hole(DECK.x + x, DECK.y, 0.007)),
  ),
  slots: all(...LOUVRES.map((x) => without("top", slot(x, -0.5, 0.113)))),
  seats: [...topSeats(onCabin, [[-0.69, 0.1], [-0.69, 0.42], [-0.98, 0.437], [-1.28, 0.42], [-1.56, 0.405]]),
    ...topSeats(onHull, [[-1.875, 0.1], [-1.875, 0.36]])],
  ribs: () => [line(onCabin, "top", [-0.72, 0.38], [-1.58, 0.33], 10), line(onCabin, "top", [-0.93, 0.02], [-0.93, 0.1], 2),
    line(onHull, "top", [-1.78, 0.02], [-1.78, 0.38], 4)],
  blades: () => [
    ...LOUVRES.flatMap((x) => slat(onCabin, x + 0.012, 0, 0.122, 0.046, -0.022)),
    ...sheet((s, t) => { const y = 0.43 * (1 - s); return [CABIN_END + 0.004, y, over(onHull, CABIN_END, y)[2] + 0.012 * t - 0.002]; }, [6, 1],
      0.003),
  ],
  // The step behind the cabin is open: the engine bay breathes out here.
  nets: () => net([[0, 0.832], [0.42, 0.837], ...between(0.42, 0, 6).map((y): Point => [y, over(onCabin, CABIN_END, y)[2] - 0.003])],
    (y, z) => [CABIN_END + 0.006, y, z], 0.016),
};
const rearBumper: Panel = {
  way: [-1.05, 0, 0],
  patches: [
    side(-1.65, TAIL, 7), upper(-1.65, TAIL, 7),
    ...([[0, CROWN, 5], [CROWN, MIDDLE, 3], [-1, 0, 2]] as const).map((v): Patch => ({
      surface: tail, u: [1, 0, 7], v, bare: true,
      keep: all(...[LAMP_BAND, RAIN_BAND, OUTLET, PIPE_HOLE].map((outline) => without("rear", outline))),
    })),
  ],
  keep: all(shut(REAR), beside(COVER)),
  seats: [...sideSeats(onHull, [[-1.7, 0.36], [-1.722, 0.55]]), ...topSeats(onHull, [[-1.715, 0.62], [-1.715, 0.8], [-1.93, 0.2], [-1.94, 0.6]])],
  ribs: () => [line(onHull, "side", [-1.75, 0.55], [-1.99, 0.55], 4), line(onHull, "top", [-1.97, 0.1], [-1.97, 0.7], 6)],
  blades: tailPlate,
  right: (spot) => (spot[0] < TAIL + 0.05 ? all(without("rear", EYE_SLOT), without("rear", STRAP_SLOT))(spot) : 1),
};
const sill: Panel = {
  way: [0, 0.75, -0.1],
  patches: [{ ...side(1.09, -0.8, 30), v: [0, 2, 2], bare: true }],
  // Its lower edge stands on the floor.
  keep: (spot) => Math.min(SILL - GAP - spot[2], spot[2] - 0.082),
  edge: { depth: 0.02 },
  seats: sideSeats(onHull, [[1.0, 0.2], [0.66, 0.2], [0.28, 0.2], [-0.1, 0.2], [-0.45, 0.2], [-0.73, 0.2]]),
};

const hatchSeats = topSeats(onCabin, [[0.085, 0.24], [0.085, 0.4], [-0.285, 0.24], [-0.285, 0.4]]);
const HATCH_WAY: Spot = [-0.1, 0.1, 1.6];

/** Everything held by quarter turns, with the sides it is held on. */
const HELD: readonly (readonly [Pick<Panel, "way" | "seats">, readonly (1 | -1)[]])[] = [
  ...[bumper, wing, quarter, roof, cover, rearBumper, sill].map((panel): readonly [Panel, readonly (1 | -1)[]] => [panel, [1, -1]]),
  [{ way: HATCH_WAY, seats: hatchSeats }, [1]],
];

// Placing

const HERE = new Matrix4();
const vector = (way: Spot, hand: 1 | -1 = 1) => new Vector3(way[0], hand * way[1], way[2]);
/** Made where it sits. */
const here = (way: Spot, out = way, hand: 1 | -1 = 1): Place[] => [{ at: HERE, away: vector(way, hand), out: vector(out, hand) }];
const moved = (at: Matrix4, away: Spot, out = away, hand: 1 | -1 = 1): Place => ({ at, away: vector(away, hand), out: vector(out, hand) });
const HANDS = [1, -1] as const;
const both = (place: (hand: 1 | -1) => Place) => HANDS.map(place);
/** Leaves with its panel and further, along its own axis. */
const loose = (seat: Seat, way: Spot, hand: 1 | -1 = 1, sink = 0, further = 0.14): Place => moved(stand(seat, hand, sink),
  plus(way, seat.up, further), way, hand);

const once = <T>(make: () => T) => {
  let kept: T | undefined;
  return () => (kept ??= make());
};

const LACQUER = { colour: "#0b0c0e", metal: 0, rough: 0.12, skin: "plain" } satisfies Finish;
const WHITE = { colour: "#eef3fb", metal: 0, rough: 0.12, skin: "plain" } satisfies Finish;
const YELLOW = { colour: "#ffc93a", metal: 0, rough: 0.12, skin: "plain" } satisfies Finish;
const RED = { colour: "#c40d08", metal: 0, rough: 0.1, skin: "plain" } satisfies Finish;
const AMBER = { colour: "#ff7a10", metal: 0, rough: 0.1, skin: "plain" } satisfies Finish;
const WEBBING = { colour: "#c4161a", metal: 0, rough: 0.85, skin: "rubber" } satisfies Finish;
const SILVERED = { colour: "#eef1f4", metal: 1, rough: 0.03, skin: "plain" } satisfies Finish;

export function panels(): System {
  return {
    id: "body", name: "Body and wing", origin: [0, 0, 0], out: [0, 0, 0],
    parts: [...skins(), ...openings(), ...lamps(), ...underbody(), ...rearWing(), ...hardware()],
  };
}

/**
 * What is glued to the inside of a panel: an edge of double thickness, ribs, blades and nets. All of it is turned inside out, because
 * the lacquer shows bare carbon on the back.
 */
function inner({ patches, keep, ribs, blades, nets }: Panel): Corner[] {
  const doubled = (patch: Patch): Keep => {
    const whole = patch.keep ? all(keep, patch.keep) : keep;
    return (spot) => { const inside = whole(spot); return Math.min(inside - 0.005, 0.038 - inside); };
  };
  const edge = lining(patches.filter(({ bare }) => !bare).flatMap((patch) => trim(patch, doubled(patch), 0.01, 0.05)), 0.0045);
  const pieces = [...edge, ...(ribs?.() ?? []).flatMap((seats) => rib(seats)), ...(blades?.() ?? []), ...(nets?.() ?? [])];
  return lining(pieces, 0);
}

function receptacle(): BufferGeometry {
  return new Solid()
    .add(cut([[-0.02, 0.003], [-0.02, -0.003], [-0.006, -0.0105], [0.006, -0.0105], [0.02, -0.003], [0.02, 0.003], [0.006, 0.0105],
      [-0.006, 0.0105]], 0.0016), FINISH.zinc, place([0, 0, -0.001]))
    .add(turned([[0, -0.012], [0.0075, -0.012], [0.0075, -0.001]], 7), FINISH.zinc)
    .add(turned([[0.005, 0], [0, 0]], 6), { ...FINISH.plastic, colour: "#08090a" })
    .build();
}

function skins(): Part[] {
  const parts: Part[] = [];
  const add = (group: string, name: string, panel: Panel, sided: boolean, spec: string, job: string) => {
    const half = (keep: Keep) => [...shell(panel.patches, panel.slots ? all(keep, panel.slots) : keep, panel.edge),
      ...(panel.extra?.() ?? []), ...inner({ ...panel, keep })];
    const corners = once(() => half(panel.keep));
    for (const hand of sided ? HANDS : ([1] as const)) {
      const title = sided ? `${hand > 0 ? "Left" : "Right"} ${name}` : `${name[0].toUpperCase()}${name.slice(1)}`;
      parts.push({
        group, name: title, spec, job, look: "paint", places: here(panel.way, panel.way, hand),
        shape: () => painted(sided ? (hand > 0 ? corners() : other(corners()))
          : panel.right ? [...corners(), ...other(half(all(panel.keep, panel.right)))] : twin(corners())),
      });
    }
  };
  add("Front", "front bumper", bumper, false, "Carbon, 2 mm",
    "The first thing to be hit, so it comes off in one minute: fourteen quarter turns and the lamp plugs.");
  add("Front", "front wing", wing, true, "Carbon, 2 mm",
    "Covers the wheel. The slots on top let out the air that the tyre pumps into the arch and would lift the car.");
  add("Bonnet", "bonnet", bonnet, false, "Carbon, 2 mm, 5.5 kg",
    "Hot air from the radiator leaves through its two openings and presses the nose down.");
  add("Doors", "door skin", doorPanel, true, "Carbon, 2 mm", "The whole door weighs about 7 kg. Ribs and window frame are glued to its inside.");
  add("Doors", "sill panel", sill, true, "Carbon, 2 mm",
    "Closes the side below the door and guards the edge of the floor when the car runs over a kerb.");
  add("Rear", "rear quarter panel", quarter, true, "Carbon, 2 mm",
    "Covers the rear wheel and feeds air to the engine bay through the intake in front of it.");
  add("Rear", "engine cover", cover, false, "Carbon, 2 mm",
    "Lifts off for work on the engine. The louvres let the heat out without letting much rain in.");
  add("Rear", "rear bumper", rearBumper, false, "Carbon, 2 mm, steel mesh",
    "Closes the tail around exhaust and lamps. Hot air from the engine bay is sucked out through its mesh.");

  const roofCorners = once(() => [
    ...shell([roofPatch], all(roof.keep, beside(HATCH)), roof.edge), ...other(shell([roofPatch], roof.keep, roof.edge)),
    ...twin(inner({ ...roof, keep: all(roof.keep, beside(HATCH)) })),
  ]);
  parts.push(
    {
      group: "Roof", name: "Roof with pillar covers", spec: "Carbon, 2 mm", look: "paint", places: here(roof.way),
      shape: () => painted(roofCorners()),
      job: "Skin over the steel cage. The lighter it is, the lower the centre of gravity of the car.",
    },
    {
      group: "Roof", name: "Rescue hatch", spec: "Carbon, four quarter turns", look: "paint", places: here(HATCH_WAY),
      job: "Marshals open it from outside to lift the driver out with the spine kept straight.",
      shape: () => painted(shell([{ ...roofPatch, u: [0.13, -0.33, 8] }], shut(HATCH), roof.edge)),
    },
    {
      group: "Roof", name: "Air scoop", spec: "Carbon", places: here([0.15, 0, 1.6]), shape: airScoop,
      job: "Takes in the only cool air there is on a closed car and leads it to the driver's helmet.",
    },
    {
      group: "Roof", name: "Aerial", spec: "Spring steel, 200 mm", places: here([-0.25, 0.2, 1.7]), shape: aerial,
      job: "Radio and live data to the pit wall. It bends when a tree or a mechanic gets in the way.",
    },
  );
  return parts;
}

function airScoop(): BufferGeometry {
  const height = (x: number) => 0.055 * smooth(x, -0.44, 0.02) + 0.001;
  const wide = 0.12;
  const bulge = (value: number) => Math.sign(value) * Math.abs(value) ** 0.5;
  const shellOf = sheet((s, t) => {
    const [x, angle] = [mix(0.1, -0.42, s), Math.PI * t];
    const [px, y, z] = over(onCabin, x, wide * bulge(Math.cos(angle)), 0.001);
    return [px, y, z + height(x) * bulge(Math.sin(angle))];
  }, [14, 20], 0.003);
  const flange = [1, -1].flatMap((hand) =>
    sheet((s, t) => over(onCabin, mix(0.1, -0.44, s), hand * mix(wide - 0.004, wide + 0.018, hand > 0 ? t : 1 - t) , 0.0025), [12, 1], 0.002),
  );
  const solid = new Solid().add(surfaceOf([...shellOf, ...flange]), FINISH.carbon);
  solid.add(surfaceOf(net(rounded(0.226, 0.044, 0.018, [0, 1.174]), (y, z) => [0.075, y, z], 0.01)), FINISH.black);
  for (const x of [0.07, -0.08, -0.23, -0.38]) for (const y of [0.129, -0.129]) solid.put(rivet(), pointing(over(onCabin, x, y, 0.0025), [0, 0, 1]));
  return solid.build();
}
const rivet = once(() => new Solid().add(turned([[0.004, 0], [0.0035, 0.0012], [0, 0.002]], 8), FINISH.steel).build());

function aerial(): BufferGeometry {
  const [x, y, z] = over(onCabin, -0.42, 0.24);
  return new Solid()
    .add(turned([[0.019, 0], [0.019, 0.006], [0.012, 0.012], [0.008, 0.03], [0, 0.03]], 24), FINISH.rubber, place([x, y, z]))
    .add(turned([[0.0045, 0.03], [0.0045, 0.05], [0.0016, 0.054], [0.0013, 0.196], [0, 0.196]], 10), FINISH.black, place([x, y, z]))
    .add(turned([[0, 0.192], [0.003, 0.194], [0.003, 0.2], [0, 0.202]], 10), FINISH.black, place([x, y, z]))
    .build();
}

/** Mesh and glass: what fills the openings. */
function openings(): Part[] {
  const screen = SCREEN;
  const SCREEN_WAY: Spot = [0.35, 0, 0.72];
  const parts: Part[] = [
    {
      group: "Front", name: "Nose mesh", spec: "Steel wire, 1.2 mm", places: here([1.3, 0, 0.05], bumper.way), shape: noseMesh,
      job: "Keeps stones, tyre rubber and grass out of the radiator behind it.",
    },
    {
      group: "Bonnet", name: "Scuttle panel", spec: "Carbon", places: here([0.62, 0, 0.62]), shape: scuttle,
      job: "Closes the gap between bonnet and windscreen; rain runs off to both sides and the wiper turns in it.",
    },
    {
      group: "Glass", name: "Windscreen", spec: "Laminated glass, heated, 6 mm", look: "glass", places: here(SCREEN_WAY),
      job: "Bonded into the frame. Peel-off films on the outside are torn away at pit stops to get a clean view back.",
      shape: () => made(twin(shell([{ surface: glazing, u: [1.06, HEADER - 0.03, 16], v: [2.2, CABIN_MIDDLE, 3] }], screen,
        { depth: 0.006, roll: () => 0.001 })), FINISH.ceramic),
    },
    {
      group: "Glass", name: "Windscreen print and sun strip", spec: "Black enamel, white film",
      places: here([0.35 * 0.8, 0, 0.72 * 0.8], SCREEN_WAY), shape: screenPrint,
      job: "The black edge shields the glue from sunlight; the strip keeps the low sun out of the driver's eyes.",
    },
    {
      group: "Glass", name: "Rear windows", spec: "Polycarbonate, 3 mm", look: "glass", places: here([-0.3, 0, 1.25], cover.way),
      job: "Two strips in the engine cover. Marshals can see a fire in the engine bay before anyone opens it.",
      shape: () => made(twin(shell([{ surface: cabinAt(0.003), u: [-0.68, -1.6, 14], v: [2.9, 4.6, 3] }], grown(within("top", GLASS_STRIP), -0.0015),
        { depth: 0.003, roll: () => 0.0008 })), FINISH.ceramic),
    },
    {
      group: "Glass", name: "Sliding vent", spec: "Polycarbonate, 3 mm", look: "glass",
      job: "The driver pushes it back for fresh air, or to talk to a mechanic without opening the door.",
      shape: () => new Solid().add(cut(rounded(0.2, 0.094, 0.006), 0.003, [], 0.0006), FINISH.ceramic).build(),
      places: both((hand) => moved(stand(onCabin("side", 0.06, 0.93), hand, LIFT + 0.0065), [0, 0.8, 0.09], doorPanel.way, hand)),
    },
    {
      group: "Glass", name: "Wiper arm", spec: "Steel, spring-loaded", places: here([0.75, 0, 0.9]), shape: () => wiper().arm,
      job: "One arm sweeps the middle of the screen. The spring presses the blade down harder than on a road car.",
    },
    {
      group: "Glass", name: "Wiper blade", spec: "Rubber, 500 mm", places: here([0.8, 0, 1.0]), shape: () => wiper().blade,
      job: "Clears the glass in the rain; it lies along the air flow so that it does not lift at speed.",
    },
    {
      group: "Glass", name: "Wiper motor", spec: "12 V, two speeds", places: here([0.62, 0, 0.4]), shape: wiperMotor, inside: true,
      job: "A worm gear turns the spindle that carries the wiper arm.",
    },
  ];
  const pane = once(() => shell([{ surface: glazing, u: [WINDOW_FRONT + 0.01, -0.56, 18], v: [0, 2.1, 4] }],
    all(within("side", WINDOW), without("side", VENT_PANE)), { depth: 0.003, roll: () => 0.0008 }));
  for (const hand of HANDS) {
    parts.push({
      group: "Glass", name: `${hand > 0 ? "Left" : "Right"} side window`, spec: "Polycarbonate, 3 mm", look: "glass",
      places: here([0, 1.35, 0.14], doorPanel.way, hand),
      job: "Half the weight of glass and it does not shatter. A hard coating keeps the wiper cloth from scratching it.",
      shape: () => made(hand > 0 ? pane() : other(pane()), FINISH.ceramic),
    });
  }
  return parts;
}

/** Front face of the nose mesh. */
const mouth = (y: number, z: number, proud = 0): Spot => [2.468 + proud - 0.1 * (y / 0.62) ** 2 - 0.05 * Math.abs(y / 0.62) ** 6, y, z];

function noseMesh(): BufferGeometry {
  const half = steps(16).map((i) => hull(2.46, 8 * i)).filter(([, , z]) => z > 0.17);
  const edge: Point[] = [
    [0.518, 0.168], ...half.map(([, y, z]): Point => [Math.max(0, y - 0.004), z - 0.006]),
      ...half.toReversed().slice(1).map(([, y, z]): Point => [-Math.max(0, y - 0.004), z - 0.006]), [-0.518, 0.168],
  ];
  // A framed gap for the hook of the crane: the towing eye stands behind it.
  const [gap, frame] = [0, 0.014].map((by) => rounded(0.104 + by, 0.05 + by, 0.022 + by / 2, [0.32, 0.36]));
  const solid = new Solid().add(surfaceOf(net([...edge, edge[0], ...gap, gap[0]], (y, z) => mouth(y, z), 0.014, 0.0014)), FINISH.black);
  solid.add(surfaceOf(sheet((s, t) => {
    const i = Math.round(s * gap.length) % gap.length;
    return mouth(mix(gap[i][0], frame[i][0], t), mix(gap[i][1], frame[i][1], t), 0.003);
  }, [gap.length, 1], 0.006)), FINISH.anodisedRed);
  const bar = sheet((s, t) => mouth(mix(-0.56, 0.56, s), mix(0.25, 0.272, t), 0.008), [16, 1], 0.012);
  const uprights = Array.from({ length: 9 }, (_, i) => (i - 4) * 0.13).flatMap((y) => sheet((s, t) => mouth(y + 0.0035 - 0.007 * s,
    mix(0.17, Math.abs(y) > 0.5 ? 0.34 : 0.44, 1 - t), -0.002), [1, 4], 0.01));
  return solid.add(surfaceOf([...bar, ...uprights]), FINISH.carbon).build();
}

function scuttle(): BufferGeometry {
  const keep = all(shut(SCUTTLE_EDGE), hole(1.077, 0, 0.011));
  const panel = twin(shell([upper(1.105, 0.985, 4)], keep));
  return new Solid().add(surfaceOf(panel), FINISH.carbon).add(tube(0.0145, 0.0095, -0.004, 0.003, 20), FINISH.rubber,
    pointing(over(onHull, 1.077, 0), [0, 0, 1])).build();
}

function screenPrint(): BufferGeometry {
  const surface = cabinAt(-0.0066);
  const edge = trim({ surface, u: [1.06, HEADER - 0.03, 16], v: [2.2, CABIN_MIDDLE, 3] },
    (spot) => { const inside = SCREEN(spot); return Math.min(inside - 0.001, 0.034 - inside); }, 0.001);
  const strip_ = sheet((s, t) => raise(glazing, mix(0.42, HEADER + 0.01, s), mix(CABIN_MIDDLE, PILLAR + 0.06, t), 0.0012), [4, 12], 0.0006);
  return new Solid().add(surfaceOf(twin(edge)), LACQUER).add(surfaceOf(twin(strip_)), { ...WHITE, colour: "#e9ebee", rough: 0.4 }).build();
}

/** Pivot, joint between arm and blade, and the ends of the blade, seen from above. */
const WIPER = { pivot: [1.077, 0], joint: [0.74, 0.115], ends: [[0.97, 0.03], [0.51, 0.2]] } as const;
const onScreen = (x: number, y: number, by: number) => (x > 1.05 ? over(onHull, x, y, by + 0.012) : over(onCabin, x, y, by - LIFT));

const wiper = once(() => {
  const { pivot, joint, ends } = WIPER;
  const aside = -0.03;
  const armLine = (s: number): Point => [mix(pivot[0], joint[0], s), mix(pivot[1], joint[1], s) + aside * Math.sin(Math.PI * s * 0.9) * 0.6];
  const arm = new Solid()
    .add(surfaceOf(sheet((s, t) => { const [x, y] = armLine(s); return onScreen(x, y + (0.5 - t) * mix(0.02, 0.009, s),
      0.024 + 0.012 * Math.sin(Math.PI * s)); }, [16, 2], 0.004)), FINISH.black)
    .add(turned([[0.013, -0.006], [0.014, 0], [0.014, 0.016], [0.011, 0.02], [0, 0.02]], 20), FINISH.black,
      pointing(onScreen(...pivot, 0.012), [0, 0, 1]))
    .put(nut(8), pointing(onScreen(...pivot, 0.031), [0, 0, 1]))
    .add(rod(0.004, -0.014, 0.014, 10), FINISH.steel, pointing(onScreen(...joint, 0.026), [0.35, 1, 0]));
  for (const s of [0.16, 0.2, 0.24, 0.28, 0.32]) arm.add(tube(0.005, 0.0035, -0.004, 0.004, 10), FINISH.steel,
    pointing(onScreen(...armLine(s), 0.027), minus(onScreen(...armLine(s + 0.02), 0), onScreen(...armLine(s), 0))));
  const on = (s: number, by: number) => onScreen(mix(ends[0][0], ends[1][0], s), mix(ends[0][1], ends[1][1], s), by);
  const lip = sheet((s, t) => on(s, mix(0.001, 0.013, t)), [18, 1], 0.0022);
  const back = sheet((s, t) => { const [x, y, z] = on(s, 0.013 + 0.003 * Math.sin(Math.PI * s)); return [x, y + (0.5 - t) * 0.013, z]; }, [18, 1],
    0.004);
  const blade = new Solid().add(surfaceOf(lip), FINISH.rubber).add(surfaceOf(back), FINISH.plastic).add(block(0.04, 0.016, 0.016, 0.002),
    FINISH.plastic, pointing(on(0.5, 0.018), [0, 0, 1]));
  return { arm: arm.build(), blade: blade.build() };
});

function wiperMotor(): BufferGeometry {
  const top = over(onHull, WIPER.pivot[0], 0);
  const at = (x: number, y: number, z: number, turn?: Spot) => place([top[0] + x, y, top[2] + z], turn);
  return new Solid()
    .add(turned([[0, -0.05], [0.0055, -0.05], [0.0055, 0.012], [0.0035, 0.014], [0.0035, 0.03], [0, 0.03]], 16), FINISH.turned, at(0, 0, 0))
    .add(tube(0.011, 0.0056, -0.05, -0.006, 20), FINISH.cast, at(0, 0, 0))
    .add(cut(soften([[-0.03, -0.028], [0.03, -0.028], [0.034, 0.05], [-0.034, 0.05]], 0.016), 0.03, [], 0.003), FINISH.cast, at(0, -0.01, -0.062))
    .add(turned([[0, -0.09], [0.02, -0.09], [0.026, -0.084], [0.026, 0], [0, 0]], 28), FINISH.steel, at(0, 0.035, -0.062, [Math.PI / 2, 0, 0]))
    .add(block(0.022, 0.014, 0.016, 0.0015), FINISH.plastic, at(0.034, 0.03, -0.062))
    .add(pipe([[top[0] + 0.045, 0.03, top[2] - 0.062], [top[0] + 0.07, 0.03, top[2] - 0.07], [top[0] + 0.09, 0.07, top[2] - 0.09]], 0.0035, 10, 8),
      FINISH.rubber)
    .build();
}

function lamps(): Part[] {
  const HEAD: Spot = [1.3, 0, 0.12];
  const glass = () => shell([{ surface: hull, u: [2.29, 1.94, 10], v: [2.4, 4.7, 3] }], grown(within("side", LAMP), -0.0005),
    { depth: 0.003, roll: () => 0.001 });
  const parts: Part[] = [
    {
      group: "Lamps", name: "Headlamp lenses", spec: "Polycarbonate, 3 mm", look: "glass", places: here([1.55, 0, 0.2], bumper.way),
      job: "Follow the shape of the bumper. For night races a yellow film goes over them.", shape: () => made(twin(glass()), FINISH.ceramic),
    },
    {
      group: "Lamps", name: "Headlamp housings", spec: "Carbon tubs, black bezels", places: here([0.8, 0, 0], bumper.way),
      job: "Hold the lamps and their wiring. One plug behind each of them frees the whole bumper.", shape: headlampHousings,
    },
    {
      group: "Lamps", name: "Light guides", spec: "Clear acrylic, 9 mm", look: "glass", places: here([1.12, 0, 0.1], bumper.way),
      job: "LEDs at one end light the whole rod: the upper one is the daytime light, the lower one the indicator.",
      shape: () => HANDS.reduce((solid, hand) => GUIDES.reduce((all_, guide) => all_.add(pipe(steps(12).map((s): Spot => {
        const [x, y, z] = guideAt(guide, s, -0.0115);
        return [x, hand * y, z];
      }), 0.0045, 16, 8), FINISH.ceramic), solid), new Solid()).build(),
    },
    {
      group: "Rear", name: "Tail pipe surrounds", spec: "Titanium, 1.2 mm", places: here([-1.25, 0, 0], rearBumper.way), shape: pipeSurrounds,
      job: "Keep the carbon around the pipes from scorching: the gas behind them is hotter than 600 degrees.",
    },
    {
      group: "Lamps", name: "Tail lamps", spec: "24 LEDs a side, 12 V", places: here([-1.35, 0, 0.05], rearBumper.way),
      job: "Glow as tail lamps and light up fully under braking; the amber blocks are the indicators.",
      shape: () => tailLamp().reduce((solid, [corners, finish]) => solid.add(surfaceOf(twin(corners)), finish), new Solid()).build(),
    },
  ];
  parts.push(
    {
      group: "Lamps", name: "LED projector", spec: "30 W, with heat sink", shape: lampUnit,
      job: "A silvered bowl gathers the light of four LED chips. The fins behind it carry off their heat.",
      places: HANDS.flatMap((hand) => LAMP_UNITS.map(([s, t]) => moved(lampUnitAt(s, t, hand), HEAD, bumper.way, hand))),
    },
    {
      group: "Lamps", name: "Projector lens", spec: "Glass, 57 mm", look: "glass",
      shape: () => new Solid().add(turned([[0, 0.003], [0.0285, 0.003], [0.0285, 0.0055], [0.0265, 0.009], [0.022, 0.0129],
        [0.013, 0.0166], [0, 0.0178]], 28), FINISH.ceramic).build(),
      job: "Bundles the light into a beam that reaches 300 metres ahead.",
      places: HANDS.flatMap((hand) => LAMP_UNITS.map(([s, t]) => moved(lampUnitAt(s, t, hand), plus(HEAD, [0.12, 0, 0.03]), bumper.way, hand))),
    },
  );
  return parts;
}

const LAMP_UNITS = [[0.3, 0.5], [0.645, 0.53]] as const;
function lampUnitAt(s: number, t: number, hand: 1 | -1): Matrix4 {
  const [x, y, z] = raise(hull, ...lampAt(s, t), -0.05);
  return pointing([x, hand * y, z], [1, hand * 0.12, 0.05]);
}
const lampUnit = () => {
  const heatSink = { ...FINISH.black, rough: 0.55 };
  const solid = new Solid()
    .add(turned([[0.0345, -0.021], [0.0345, 0.0085], [0.0335, 0.0105], [0.031, 0.0105], [0.0295, 0.0075]], 28), FINISH.plastic)
    .add(turned([[0.0295, 0.0075], [0.0285, 0.003], [0.0275, 0.003]], 28), SILVERED)
    // The bowl, silvered inside.
    .add(turned([[0.0275, 0.003], [0.0255, -0.006], [0.021, -0.013], [0.0145, -0.0175], [0.0095, -0.019]], 28), SILVERED)
    .add(cut(circle(0.0098, 16), 0.001), WHITE, place([0, 0, -0.0185]))
    .add(cut(rounded(0.051, 0.051, 0.006), 0.005, [], 0.0006), heatSink, place([0, 0, -0.0235]));
  for (const x of HANDS) for (const y of HANDS) solid.add(cut(plank(0.0034, 0.0034), 0.0008), { ...YELLOW, rough: 0.35 },
    place([x * 0.0025, y * 0.0025, -0.0178])).add(rod(0.0022, -0.0265, -0.021, 8), FINISH.steel, place([x * 0.021, y * 0.021, 0]));
  for (let i = 0; i < 9; i++) solid.add(cut(plank(0.0014, 0.049), 0.02), heatSink, place([(i - 4) * 0.0059, 0, -0.036]));
  return solid.add(block(0.017, 0.012, 0.012, 0.001), FINISH.plastic, place([0, 0, -0.052])).build();
};

/** The two light guides of a lamp: where they run between its lower and its upper edge. */
interface Guide { x: Point; low: number; climb: number; ribs: number; finish: Finish }
const GUIDES: readonly Guide[] = [
  { x: [2.243, 2.0], low: 12.08, climb: 0.28, ribs: 50, finish: WHITE },
  { x: [2.228, 2.02], low: 9.35, climb: 0.9, ribs: 26, finish: { ...AMBER, colour: "#ff9412" } },
];
const guideAt = ({ x, low, climb: rise }: Guide, s: number, by: number, aside = 0): Spot =>
  raise(hull, mix(x[0], x[1], s), (low + rise * s + aside) / 3, by);

function headlampHousings(): BufferGeometry {
  const bowl = (share: number) => 1 - Math.abs(2 * share - 1) ** 7;
  const inside = (s: number, t: number, depth: number) => raise(hull, ...lampAt(s, t), depth);
  const tub = sheet((s, t) => inside(mix(1.03, -0.03, s), mix(-0.05, 1.05, t), -0.006 - 0.095 * bowl(s) * bowl(t)), [10, 7], 0.002);
  const lens = within("side", LAMP);
  // The black border printed on the lens.
  const border = trim({ surface: hull, u: [2.29, 1.94, 10], v: [2.4, 4.7, 3] }, all(grown(lens, -0.001), grown(not(lens), 0.011)), 0.0014, 0.018)
    .map((corner): Corner => ({ ...corner, at: plus(corner.at, corner.up, -0.0036) }));
  // The bezel: a wall behind the edge of the lens and a face through which the projectors look.
  const edge = [...LAMP.filter((_, i) => i % 2 === 0), LAMP[0]].map(([x, z]) => onHull("side", x, z));
  const wall = sheet((s, t) => { const { at, up } = edge[Math.round(s * (edge.length - 1))]; return plus(at, up, mix(-0.004, -0.034, t)); },
    [edge.length - 1, 1], 0.0012);
  const DEEP = 0.031;
  const units = LAMP_UNITS.map(([s, t]) => ({ axes: lampUnitAt(s, t, 1), out: normalOf(hull, ...lampAt(s, t)) }));
  /** Distance to the axis of a projector. */
  const clear = units.map(({ axes: { elements: e } }): Keep => (spot) =>
    size(cross(minus(spot, [e[12], e[13], e[14]]), [e[8], e[9], e[10]])) - 0.0362);
  const face = trim({ surface: hull, u: [2.29, 1.94, 10], v: [2.4, 4.7, 3] },
    all(grown(lens, 0.014), ...units.map(({ out }, i): Keep => (spot) => clear[i](plus(spot, out, -DEEP)))), 0.001, 0.014)
    .map((corner): Corner => ({ ...corner, at: plus(corner.at, corner.up, -DEEP) }));
  // Every projector sits in a tube that ends in the bezel.
  const tubes = units.flatMap(({ axes, out }, i) => {
    const [across, up, ahead] = [0, 1, 2].map((k) => new Vector3().setFromMatrixColumn(axes, k).dot(new Vector3(...out)));
    return trim({ surface: (a, b) => {
      const [x, y] = [0.0365 * Math.cos(a), 0.0365 * Math.sin(a)];
      const at = new Vector3(x, y, mix(-0.03, (0.05 - DEEP + 0.001 - x * across - y * up) / ahead, b)).applyMatrix4(axes);
      return [at.x, at.y, at.z];
    }, u: [0, 2 * Math.PI, 28], v: [0, 1, 1] }, clear[1 - i], 0.001, 0.008);
  });
  const solid = new Solid().add(surfaceOf(twin(tub)), FINISH.carbon).add(surfaceOf(twin([...border, ...wall])), LACQUER)
    .add(surfaceOf(twin([...face, ...tubes])), { ...FINISH.plastic, rough: 0.4 });
  for (const guide of GUIDES) {
    // Ribs behind the rod throw its light forwards.
    const ribs = sheet((s, t) => guideAt(guide, s, -0.0185 - 0.0014 * (Math.round(s * guide.ribs) % 2), mix(-0.13, 0.13, t)),
      [guide.ribs, 1], 0.002);
    const lips = HANDS.flatMap((hand) => sheet((s, t) => guideAt(guide, s, mix(-0.0325, -0.0095, t), hand * 0.17), [12, 1], hand * 0.0016));
    solid.add(surfaceOf(twin(ribs)), guide.finish).add(surfaceOf(twin(lips)), LACQUER);
  }
  const back = inside(0.55, 0.45, -0.1);
  for (const hand of HANDS) {
    const wire = [back, plus(back, [-0.02, -0.05, -0.02]), plus(back, [-0.05, -0.1, -0.09])].map(([x, y, z]): Spot => [x, hand * y, z]);
    const inward: Spot = [-0.1, -hand, -0.4];
    solid.add(rod(0.013, 0, 0.02, 20), FINISH.plastic, pointing(wire[0], inward)).add(tube(0.0155, 0.013, 0.004, 0.012, 20), FINISH.anodisedRed,
      pointing(wire[0], inward))
      .add(pipe(wire, 0.0045, 12, 8), FINISH.rubber);
    // Two wires from every lamp to the plug.
    for (const [s, t] of LAMP_UNITS) for (const [k, finish] of [[1, WEBBING], [-1, FINISH.rubber]] as const) {
      const at = new Vector3(k * 0.004, 0, -0.056).applyMatrix4(lampUnitAt(s, t, hand));
      const from: Spot = [at.x, at.y, at.z];
      solid.add(pipe([from, plus(from, [-0.018, 0, -0.004]), plus(wire[0], [0.012, hand * 0.012, 0.016]), wire[0]], 0.0015, 8, 4), finish);
    }
  }
  return solid.build();
}

/** A block lying in the tail, `proud` of the paint. */
const tailBlock = (y: readonly [number, number], z: readonly [number, number], proud: number, thickness: number, columns = 6): Corner[] =>
  sheet((s, t) => behind(mix(y[1], y[0], s), mix(z[0], z[1], t), -proud), [columns, 1], thickness);

const tailLens = (y: number, z: number, wide: number, high: number): Corner[] =>
  sheet((s, t) => behind(y + wide * (1 - s), z + high * t, -0.001 - 0.0017 * (Math.sin(Math.PI * s) * Math.sin(Math.PI * t)) ** 0.5), [4, 2], 0.004);

function tailLamp(): (readonly [Corner[], Finish])[] {
  const cells = Array.from({ length: 12 }, (_, i) => 0.35 + i * 0.0355);
  return [
    [[...tailBlock([0.335, 0.808], [0.738, 0.78], -0.004, 0.012, 14), ...tailBlock([0.764, 0.808], [0.648, 0.738], -0.004, 0.012, 2),
      ...tailBlock([0.594, 0.746], [0.656, 0.688], -0.004, 0.012, 5)], LACQUER],
    [[...cells.flatMap((y) => tailLens(y, 0.745, 0.032, 0.028)), ...[0.655, 0.683, 0.711].flatMap((z) => tailLens(0.772, z, 0.028, 0.025))], RED],
    [[0.6, 0.635, 0.67, 0.705].flatMap((y) => tailLens(y, 0.662, 0.031, 0.02)), AMBER],
  ];
}

function pipeSurrounds(): BufferGeometry {
  const at = (radius: number, angle: number): Spot => behind(EXHAUST.y + radius * Math.cos(angle), EXHAUST.z + radius * Math.sin(angle), -0.0016);
  const ring = sheet((s, t) => at(mix(0.0615, 0.077, t), 2 * Math.PI * s), [40, 1], 0.0014);
  const collar = sheet((s, t) => plus(at(0.0617, -2 * Math.PI * s), [0.022 * t, 0, 0]), [40, 1], 0.0012);
  const solid = new Solid().add(surfaceOf(twin([...ring, ...collar])), FINISH.titanium);
  for (const hand of HANDS) for (let i = 0; i < 6; i++) {
    const [x, y, z] = at(0.0693, (i + 0.5) * Math.PI / 3);
    solid.put(rivet(), pointing([x - 0.0002, hand * y, z], [-1, 0, 0]));
  }
  return solid.build();
}

/** A plate behind the openings of the tail, with a mesh that lets out the heat; the left half. */
function tailPlate(): Corner[] {
  const back = 0.02;
  const grille = soften([[-1, 0.645], [0.575, 0.645], [0.575, 0.73], [-1, 0.73]], 0.02);
  const outlet = soften([[0.712, 0.43], [0.868, 0.43], [0.868, 0.55], [0.712, 0.55]], 0.02);
  const keep = all(
    any(...[LAMP_BAND, RAIN_BAND, OUTLET].map((outline) => grown(within("rear", outline), 0.02))), not(within("rear", grille)),
      not(within("rear", outlet)),
    (spot) => Math.hypot(spot[1] - EXHAUST.y, spot[2] - EXHAUST.z) - 0.066,
    // Left free for the rain light.
    not(within("rear", rounded(0.204, 0.066, 0.014, [0, 0.415]))),
  );
  return [
    ...board([{ surface: (y, z) => behind(y, z, back), u: [0.9, 0, 10], v: [0.34, 0.81, 6] }], keep, 0.006, 0.003, 0.018),
    ...net([[0, 0.645], [0.575, 0.645], [0.575, 0.73], [0, 0.73]], (y, z) => behind(y, z, back + 0.003), 0.016),
    ...net(outlet, (y, z) => behind(y, z, back + 0.003), 0.016),
    ...tailBlock([0, 0.57], [0.684, 0.692], -0.008, 0.01, 9),
  ];
}

/** Height of the diffuser: flat floor first, then a straight climb. */
const DIFFUSER = { front: -1.36, rear: -2.14, half: 0.635 };
const FLOOR = { low: 0.066, high: 0.078 };
const climb = (x: number) => { const run = Math.max(0, -1.4 - x); return FLOOR.low + 0.29 * run - 0.29 * 0.1 * (1 - Math.exp(-run / 0.1)); };
const STRAKES = [0.62, 0.38, 0.13];
/** The floor comes in three panels, which meet here. */
const JOINTS = [1.12, -0.86] as const;
/** Holes for the feet of the air jacks, and for a trolley jack under the cups of the sills. */
const JACK_HOLES = [[1.868, 0, 0.027], [-0.6, 0.7, 0.027], [-0.6, -0.7, 0.027], [0.88, 0.7, 0.033], [0.88, -0.7, 0.033]] as const;
const COVERS: readonly Point[] = [[1.36, 0], [-1.2, 0]];
const DRAIN: Point = [-0.66, 0];
/** A duct sunk into the floor after the pattern of the NACA: where it begins, how far it reaches, and half its width along the way. */
const DUCT = { x: -0.92, y: 0.4, long: 0.21, deep: 0.034, wide: 0.048 };
const DUCT_SHAPE = [0.083, 0.16, 0.236, 0.313, 0.389, 0.466, 0.614, 0.766, 0.916, 0.99, 1].map((wide, i): Point => [i, wide]);
const ductAt = (s: number) => DUCT.wide * along(DUCT_SHAPE, 10 * s)[1];

const DIFFUSER_STAY = { foot: [-1.872, 0.2, climb(-1.872) + 0.0135], head: [-1.974, 0.2, 0.3085] } as const;

function underbody(): Part[] {
  const SPLITTER: Spot = [1.2, 0, -0.32];
  const REARWARDS: Spot = [-1.1, 0, -0.32];
  /** The panels of the floor part a little on their way down. */
  const down = (x: number): Spot => [x > JOINTS[0] ? 0.16 : x < JOINTS[1] ? -0.16 : 0, 0, -0.5];
  const DOWN = down(0);
  const below = (x: number, y: number, z: number, way: Spot, hand: 1 | -1): Place => moved(place([x, hand * y, z], [Math.PI, 0, 0]),
    plus(way, [0, 0, -0.1]), way);
  const planes = [{ front: [2.15, 0.355], rear: [1.9, 0.425] }, { front: [2.15, 0.215], rear: [1.885, 0.29] }] as const;
  const plane = () => planes.flatMap(({ front, rear }) => {
    const at = (s: number) => onHull("side", mix(front[0], rear[0], s), mix(front[1], rear[1], s) + 0.02 * s * s);
    const blade = sheet((s, t) => { const { at: spot } = at(s); return [spot[0], spot[1] - 0.001 + 0.1 * t * smooth(s, -0.3, 0.45),
      spot[2] + 0.028 * t ** 4 * s]; }, [10, 6], 0.004);
    const flange = sheet((s, t) => { const x = mix(front[0], rear[0], s); const { at: spot } = at(s); const seat = onHull("side", x,
      spot[2] + 0.024 * t); return plus(seat.at, seat.up, 0.0032); }, [10, 1], 0.003);
    return [...blade, ...flange];
  });
  const planeScrews = planes.flatMap(({ front, rear }) => [0.12, 0.5, 0.88].map((s) => {
    const { at, up } = onHull("side", mix(front[0], rear[0], s), mix(front[1], rear[1], s) + 0.02 * s * s + 0.013);
    return { at: plus(at, up, 0.0032), up };
  }));
  const PLANE: Spot = [1.25, 0, 0];
  const strakeScrews = STRAKES.flatMap((y) => HANDS.flatMap((hand) => [-1.52, -1.76, -2.0].map((x) => {
    const slope: Spot = unit([0.27, 0, 1]);
    return moved(pointing([x, hand * y - 0.008, climb(x) + 0.0062], slope), plus(REARWARDS, slope, 0.12), REARWARDS);
  })));
  const parts: Part[] = [{
    group: "Front", name: "Dive planes", spec: "Carbon, 4 mm, two on each side", places: here(PLANE, bumper.way),
    job: "Small wings that push the nose down and send a vortex past the front wheel.", shape: () => made(twin(plane()), FINISH.carbon),
  }];
  const stay = { foot: [2.505, 0.28, 0.0835], head: [2.462, 0.28, 0.252] } as const;
  parts.push(
    {
      group: "Underbody", name: "Splitter", spec: "Carbon over foam, 22 mm", places: here(SPLITTER), shape: splitter,
      job: "Splits the air at the nose: high pressure on top, suction below. It makes a third of the downforce of the car.",
    },
    {
      group: "Underbody", name: "Splitter stay", spec: "Steel, with rod ends", shape: () => stayShape(size(minus(stay.head, stay.foot))),
      job: "Keeps the splitter from bending under 150 kg of downforce. Turning it sets the height of the lip.",
      places: both((hand) => { const flip = ([x, y, z]: Spot): Spot => [x, hand * y,
        z]; return moved(pointing(flip(stay.foot), minus(flip(stay.head), flip(stay.foot))), [1.42, 0, -0.12], SPLITTER); }),
    },
    {
      group: "Underbody", name: "Front floor panel", spec: "Carbon sandwich, 12 mm", places: here(down(2)), shape: () => floorPanel(JOINTS[0], 3),
      job: "Leads the air from the splitter under the car. The hole in front is for the foot of the front air jack.",
    },
    {
      group: "Underbody", name: "Centre floor panel", spec: "Carbon sandwich, 12 mm", places: here(DOWN),
      shape: () => floorPanel(JOINTS[1], JOINTS[0]),
      job: "The smooth underside lets the air rush through below the car, which sucks it to the road.",
    },
    {
      group: "Underbody", name: "Rear floor panel", spec: "Carbon sandwich, 12 mm", places: here(down(-2)), shape: () => floorPanel(-3, JOINTS[1]),
      job: "Comes off on its own, so that the gearbox can be reached without taking down the whole floor.",
    },
    {
      group: "Underbody", name: "Floor duct", spec: "Kevlar, NACA shape", shape: floorDuct,
      job: "Drinks air from below without a scoop that sticks out, and blows it at the gearbox and the rear brakes.",
      places: both((hand) => moved(place([DUCT.x, hand * DUCT.y, 0]), plus(down(-2), [0, 0, 0.14]), down(-2))),
    },
    {
      group: "Underbody", name: "Access cover", spec: "Aluminium, 3 mm", shape: () => floorCover(rounded(0.13, 0.1, 0.02)),
      job: "The mechanic reaches the steering rack or the drain plug of the gearbox here and leaves the floor on the car.",
      places: COVERS.map(([x, y]) => moved(place([x, y, FLOOR.low]), plus(down(x), [0, 0, -0.1]), down(x))),
    },
    {
      group: "Underbody", name: "Drain cover", spec: "Aluminium, 3 mm", shape: () => floorCover(circle(0.058, 36)),
      job: "Sits below the drain plug of the oil sump: engine oil is changed after almost every race.",
      places: [moved(place([...DRAIN, FLOOR.low]), plus(DOWN, [0, 0, -0.1]), DOWN)],
    },
    {
      group: "Underbody", name: "Skid block", spec: "Pressed beech, 8 mm", shape: skidBlock,
      job: "Scrapes over the road before the floor does. Scrutineers measure it to see if the car ran too low.",
      places: [
        ...[0.14, 0.42].flatMap((y) => both((hand) => moved(place([2.36, hand * y, 0.061]), plus(SPLITTER, [0, 0, -0.12]), SPLITTER))),
        ...HANDS.flatMap((hand) => [0.86, 0.34, -0.18, -0.7].map((x) => moved(place([x, hand * 0.3, FLOOR.low]), plus(DOWN, [0, 0, -0.12]), DOWN))),
      ],
    },
    {
      group: "Underbody", name: "Side skirt", spec: "Carbon, 6 mm", job: "A fence along the floor that keeps air from being sucked in from the side.",
      shape: () => new Solid().add(upright(cut(soften([[0.95, 0.06], [-0.72, 0.06], [-0.76, 0.17], [-0.7, 0.17], [-0.62, 0.095], [0.9, 0.09]],
        0.012), 0.006, [], 0.001)), FINISH.carbon).build(),
      places: both((hand) => moved(place([0, hand * 0.957, 0]), [0, 0.45, -0.38], [0, 0.2, -0.45], hand)),
    },
    {
      group: "Underbody", name: "Diffuser", spec: "Carbon, 6 mm", places: here(REARWARDS), shape: diffuser,
      job: "The air under the car slows down and spreads here, and that pulls it faster under the floor in front.",
    },
    {
      group: "Underbody", name: "Diffuser stay", spec: "Steel, with rod ends",
      shape: () => stayShape(size(minus(DIFFUSER_STAY.head, DIFFUSER_STAY.foot))),
      job: "Hangs the rear end of the diffuser on the crash beam, or the suction below would bend it down.",
      places: both((hand) => moved(pointing([DIFFUSER_STAY.foot[0], hand * DIFFUSER_STAY.foot[1], DIFFUSER_STAY.foot[2]], minus(DIFFUSER_STAY.head,
        DIFFUSER_STAY.foot)), plus(REARWARDS, [0, 0, 0.12]), REARWARDS)),
    },
    {
      group: "Underbody", name: "Diffuser strake", spec: "Carbon, 5 mm", shape: strake,
      job: "Keeps the air going straight back when the car slides sideways.",
      places: STRAKES.flatMap((y) => both((hand) => moved(place([0, hand * y, 0]), plus(REARWARDS, [-0.08, 0, -0.3]), REARWARDS))),
    },
    {
      group: "Fasteners", name: "Countersunk screw", spec: "M6 × 20", shape: flatScrew,
      job: "Holds floor, dive planes, strakes and end plates. Its head lies flush so that the air does not notice it.",
      places: [...plateScrews(), ...HANDS.flatMap((hand) => planeScrews.map((seat) => loose(seat, PLANE, hand))), ...strakeScrews,
        ...HANDS.flatMap((hand) => [
        ...[[2.42, 0.17], [2.41, 0.4], [2.3, 0.72], [2.15, 0.88], [1.98, 0.92]].map(([x, y]) => below(x, y, 0.0605, SPLITTER, hand)),
        ...[[1.84, 0.12], [1.84, 0.45], [1.45, 0.5], [0.95, 0.9], [0.6, 0.9], [0.2, 0.9], [-0.2, 0.9], [-0.6, 0.9], [0.95, 0.1], [0.05, 0.1],
          [-1.05, 0.55], [-1.3, 0.25], [-1.3, 0.55],
          ...JOINTS.flatMap((x) => [0.1, 0.3, 0.5].flatMap((y): Point[] => [[x + 0.018, y], [x - 0.018, y]])),
        ].map(([x, y]) => below(x, y, FLOOR.low, down(x), hand)),
      ]),
      ...[DRAIN, ...COVERS].flatMap(([x, y], i) => [1, -1].flatMap((a) => HANDS.map((b) =>
        below(x + a * (i ? 0.055 : 0.035), y + b * (i ? 0.04 : 0.035), FLOOR.low, plus(down(x), [0, 0, -0.08]), 1)))),
      ...([0, 1] as const).flatMap((axle) => HANDS.flatMap((hand) => linerSeats(axle).map((seat) =>
        moved(pointing([seat.at[0], hand * seat.at[1], seat.at[2]], [seat.up[0], hand * seat.up[1], seat.up[2]]),
          plus(LINER_WAYS[axle], seat.up, 0.1), [wing, quarter][axle].way, hand)))),
      ],
    },
  );
  return parts;
}

/** The head lies flush at z = 0 in a cup of aluminium, which spreads its load over the carbon. The shank points down. */
function flatScrew(): BufferGeometry {
  const [d, end, pitch] = [0.006, -0.02, 0.001];
  return new Solid()
    .add(turned([[1.42 * d, 0.0003], [d, 0]], 16), FINISH.milled)
    .add(turned([[0.48 * d, -0.5 * d], [d, 0], [0.42 * d, 0.0003]], 14), FINISH.black)
    .add(turned([[0.42 * d, 0.0003], [0, 0.0002]], 6), { ...FINISH.plastic, colour: "#050506" })
    .add(turned([[0, end], [0.48 * d, end], [0.48 * d, -0.5 * d]], 6), { ...FINISH.black, pitch })
    .build();
}

function splitter(): BufferGeometry {
  const half: Point[] = [[2.55, 0.0], [2.53, 0.45], [2.44, 0.8], [2.28, 0.97], [1.93, 1.0]];
  const outline = soften([...half, ...half.toReversed().slice(0, -1).map(([x, y]): Point => [x, -y])], 0.06);
  const solid = new Solid().add(cut(outline, 0.022, [], 0.006), FINISH.carbon, place([0, 0, 0.072]));
  solid.put(scrapes(2.42, 0.7, 0.061));
  // The wall that joins it to the lower edge of the bumper.
  const front: Spot[] = [[2.462, 0, 0.17], [2.462, 0.25, 0.17], [2.455, 0.47, 0.168]];
  const wall = [...front, ...between(2.43, 1.94, 14).map((x): Spot => { const [, y, z] = hull(x, 0); return [x, y - 0.007, z + 0.02]; })];
  const at = (s: number) => { const share = Math.min(0.99999, s) * (wall.length - 1); const i = Math.floor(share); return plus(wall[i],
    minus(wall[i + 1], wall[i]), share - i); };
  solid.add(surfaceOf(twin(sheet((s, t) => { const [x, y, z] = at(s); return [x, y, mix(0.082, z, t)]; }, [34, 1], 0.003))), FINISH.carbon);
  for (const hand of HANDS) {
    solid.add(cut(soften([[2.22, 0], [2.16, 0.055], [1.95, 0.055], [1.94, 0]], 0.02), 0.006, [], 0.001), FINISH.carbon,
      new Matrix4().makeBasis(new Vector3(1, 0, 0), new Vector3(0, 0, 1), new Vector3(0, -1, 0)).setPosition(0, hand * 0.982, 0.082));
    solid.add(cut(rounded(0.05, 0.036, 0.006), 0.003, [], 0.0006), FINISH.milled, place([2.505, hand * 0.28, 0.0845]));
    for (const x of [-0.018, 0.018]) solid.put(rivet(), place([2.505 + x, hand * 0.28, 0.086]));
  }
  return solid.build();
}

/** Stands on z = 0, with an eye at each end. */
function stayShape(length: number): BufferGeometry {
  const solid = new Solid()
    .add(turned([[0, 0.022], [0.0045, 0.022], [0.0045, 0.05], [0.0045, length - 0.022], [0, length - 0.022]], 14), { ...FINISH.steel, pitch: 0.001 })
    .add(cut(circle(0.0075, 6), length - 0.09, [], 0.0008), FINISH.anodisedBlue, place([0, 0, length / 2]));
  for (const z of [0.012, length - 0.012]) {
    solid.add(tube(0.0095, 0.006, -0.004, 0.004, 16), FINISH.zinc, place([0, 0, z], [Math.PI / 2, 0, 0]));
    solid.add(rod(0.0055, -0.0055, 0.0055, 12), FINISH.turned, place([0, 0, z], [Math.PI / 2, 0, 0]));
    solid.add(cut(circle(0.0065, 6), 0.006), FINISH.steel, place([0, 0, z === 0.012 ? 0.026 : length - 0.026]));
    solid.add(rod(0.0028, -0.013, 0.013, 8), FINISH.black, place([0, 0, z], [Math.PI / 2, 0, 0]));
    for (const y of [-0.0085, 0.0085]) solid.add(cut(soften([[-0.009, -0.016], [0.009, -0.016], [0.009, 0.006], [-0.009, 0.006]], 0.005), 0.0025),
      FINISH.milled, place([0, y, z], [Math.PI / 2, 0, 0]).multiply(place([0, 0, 0], [0, 0, z === 0.012 ? 0 : Math.PI])));
  }
  return solid.build();
}

const plank = (length: number, width: number): Point[] => [[-length / 2, -width / 2], [length / 2, -width / 2], [length / 2, width / 2],
  [-length / 2, width / 2]];

/** What is left of an outline between two places along the car. */
const slice = (outline: readonly Point[], from: number, to: number): Point[] =>
  ([[from, 1], [to, -1]] as const).reduce<readonly Point[]>((rest, [x, side_]) => rest.flatMap((a, i): Point[] => {
    const b = rest[(i + 1) % rest.length];
    const [stays, next] = [(a[0] - x) * side_ > 0, (b[0] - x) * side_ > 0];
    return [...(stays ? [a] : []), ...(stays === next ? [] : [[x, mix(a[1], b[1], (x - a[0]) / (b[0] - a[0]))] as Point])];
  }), outline) as Point[];

function floorPanel(rear: number, front: number): BufferGeometry {
  const half: Point[] = [[1.927, 0.0], [1.927, 0.62], [1.86, 0.54], [1.08, 0.54], [1.0, 0.66], [0.98, 0.95], [-0.74, 0.95], [-0.8, 0.62],
    [-1.36, 0.632]];
  const outline = soften([...half, ...half.toReversed().slice(0, -1).map(([x, y]): Point => [x, -y])], 0.05);
  const mine = ([x]: readonly [number, ...unknown[]]) => x > rear && x < front;
  const jacks = JACK_HOLES.filter(mine);
  const ducts = mine([DUCT.x]) ? HANDS.map((hand) => ductOutline(0.001).map(([x, y]): Point => [DUCT.x + x, hand * DUCT.y + y])) : [];
  // Opening in the floor, opening in the frame behind it, and the frame.
  const covers = [
    ...COVERS.filter(mine).map((at) => [rounded(0.133, 0.103, 0.021, at), rounded(0.09, 0.055, 0.012, at), rounded(0.16, 0.13, 0.03, at)]),
    ...[DRAIN].filter(mine).map((at) => [circle(0.0595, 36, at), circle(0.027, 24, at), circle(0.075, 28, at)]),
  ];
  const solid = new Solid().add(cut(slice(outline, rear + 0.001, front - 0.001), FLOOR.high - FLOOR.low,
    [...jacks.map(([x, y, radius]) => circle(radius, 28, [x, y])), ...ducts, ...covers.map(([opening]) => opening)], 0.0008), FINISH.carbon,
    place([0, 0, (FLOOR.low + FLOOR.high) / 2]));
  const above = (x: number, y: number, by = 0) => place([x, y, FLOOR.high + by]);
  // The covers lie against these frames, so that they end flush with the floor.
  for (const [, opening, frame] of covers) solid.add(cut(frame, 0.003, [opening]), FINISH.milled, place([0, 0, FLOOR.high + 0.0015 - 0.0088]));
  const beam = (from: Point, to: Point, width: number) =>
    solid.add(cut(plank(Math.hypot(to[0] - from[0], to[1] - from[1]), width), 0.007, [], 0.003), FINISH.carbon,
      place([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, FLOOR.high + 0.0035], [0, 0, Math.atan2(to[1] - from[1], to[0] - from[0])]));
  for (const hand of HANDS) {
    for (const [from, to, y] of [[1.8, -1.3, 0.2], [0.9, -0.68, 0.55], [0.86, -0.66, 0.84]]) {
      const [a, b] = [Math.min(from, front - 0.045), Math.max(to, rear + 0.045)];
      if (a > b) beam([a, hand * y], [b, hand * y], 0.05);
    }
    for (const x of [1.4, 0.8, -0.5, -1.24].filter((x) => mine([x]))) beam([x, hand * 0.24], [x, hand * (x > 0.95 || x < -0.75 ? 0.5 : 0.8)], 0.04);
    for (const x of [0.6, 0.2, -0.2, -0.6].filter((x) => mine([x]))) solid.add(tube(0.011, 0.0035, 0, 0.004, 14), FINISH.anodisedBlue,
      above(x, hand * 0.9));
  }
  // The neighbours are screwed to these strips.
  if (mine([0])) for (const x of JOINTS) solid.add(block(0.066, 1.06, 0.004, 0.0008), FINISH.milled, above(x, 0, 0.002));
  // Steel on both sides of every hole for a jack, and marks that show the crew where to push the trolley.
  for (const [x, y, radius] of jacks) {
    const plate = cut(rounded(0.104, 0.104, 0.014), 0.003, [circle(radius - 0.0005, 28)]);
    solid.add(plate, FINISH.steel, above(x, y, 0.0015)).add(plate, FINISH.steel, place([x, y, FLOOR.low + 0.0009]));
    for (const a of HANDS) for (const b of HANDS) solid.put(rivet(), place([x + a * 0.042, y + b * 0.042, FLOOR.low - 0.0006], [Math.PI, 0, 0]));
    for (const a of HANDS) solid.add(cut([[0.064, 0], [0.094, 0.018], [0.094, -0.018]], 0.0004), { ...YELLOW, rough: 0.5 },
      place([x, y, FLOOR.low], [0, 0, (a * Math.PI) / 2]));
  }
  if (mine([0])) solid.put(scrapes(0.9, 0.75, FLOOR.low));
  return solid.build();
}

/** Bright scratches along the car where the road has touched the carbon. */
function scrapes(front: number, half: number, z: number): BufferGeometry {
  const solid = new Solid();
  for (let i = 0; i < 26; i++) {
    const [a, b, c] = [1, 2, 3].map((k) => (k * 0.6180339 * (i + 1) + 0.37 * k * k) % 1);
    solid.add(cut(plank(0.05 + 0.22 * c, 0.0007 + 0.0016 * b * b), 0.0003), { ...FINISH.plastic, colour: "#83868b", rough: 0.8 },
      place([front - 0.12 - 0.5 * a * a, (2 * b - 1) * half, z], [0, 0, 0.02 * (c - 0.5)]));
  }
  return solid.build();
}

/** Seen from above; its narrow end points forwards. */
const ductOutline = (by: number): Point[] => [1, -1].flatMap((hand) => {
  const line_ = steps(10).map((s): Point => [-s * DUCT.long, hand * (ductAt(s) + by)]);
  return hand > 0 ? line_ : line_.toReversed();
});

function floorDuct(): BufferGeometry {
  const { long, deep } = DUCT;
  const roof = (s: number) => FLOOR.low + 0.0012 + deep * s;
  const kevlar = { colour: "#a8863c", metal: 0, rough: 0.5, skin: "plain" } satisfies Finish;
  // Beyond the mouth a short tunnel leads the air into the car.
  const [end, high] = [-long - 0.045, FLOOR.high + 0.001];
  const ramp = sheet((s, t) => [-s * long, mix(ductAt(s), -ductAt(s), t), roof(s)], [10, 1], 0.0015);
  const tunnel = sheet((s, t) => [mix(-long, end, s), mix(DUCT.wide, -DUCT.wide, t), roof(1) + 0.006 * s], [2, 1], 0.0015);
  const walls = HANDS.flatMap((hand) => [
    ...sheet((s, t) => [-s * long, hand * ductAt(s), mix(FLOOR.low + 0.0005, roof(s), hand > 0 ? t : 1 - t)], [10, 1], 0.0015),
    ...sheet((s, t) => [mix(-long, end, s), hand * DUCT.wide, mix(high, roof(1) + 0.006 * s, hand > 0 ? t : 1 - t)], [2, 1], 0.0015),
    // The flange that is riveted to the floor.
    ...sheet((s, t) => {
      const x = mix(-0.01, end, s);
      return [x, hand * (ductAt(Math.min(1, -x / long)) + mix(0.0015, 0.014, hand > 0 ? 1 - t : t)), high];
    }, [12, 1], 0.0015),
  ]);
  const solid = new Solid().add(surfaceOf([...ramp, ...tunnel, ...walls]), kevlar);
  for (const hand of HANDS) for (const x of [-0.05, -0.12, -0.19]) solid.put(rivet(), place([x, hand * (ductAt(-x / long) + 0.0085), high]));
  return solid.build();
}

/** Its lower face is the floor's; screws go through its rim. */
const floorCover = (outline: readonly Point[]) => new Solid().add(cut(outline, 0.003, [], 0.0005), FINISH.milled, place([0, 0, 0.0015])).build();

/** The lower face is worn bright where it has touched the road, most of all in front. */
function skidBlock(): BufferGeometry {
  const wood = (colour: string): Finish => ({ colour, metal: 0, rough: 0.75, skin: "plain" });
  const profile: Point[] = [[0.1, 0], [0.1, -0.0025], [0.072, -0.0078], [0.06, -0.008], [-0.095, -0.008], [-0.1, -0.0065], [-0.1, 0]];
  const solid = new Solid().add(upright(cut(profile, 0.08, [], 0.0006)), wood("#86654a"));
  const end = (x: number, rough: readonly number[]) => rough.map((by, i): Point => [x + by, 0.0385 - (0.077 * i) / (rough.length - 1)]);
  const worn = [...end(0.052, [-0.004, 0.006, 0.001, 0.007, -0.002, 0.004]), ...end(-0.06, [0.01, -0.012, 0.004, -0.02, 0.002, -0.006]).toReversed()];
  solid.add(cut(worn.toReversed(), 0.0004), wood("#b59a7a"), place([0, 0, -0.008]));
  // Grit drags straight scratches over it.
  for (const [x, y, long] of [[0.01, 0.017, 0.09], [-0.02, 0.006, 0.07], [0.005, -0.009, 0.1], [-0.03, -0.02, 0.06], [-0.05, 0.024, 0.05]]) {
    solid.add(cut(plank(long, 0.0011), 0.0005), wood("#54443a"), place([x, y, -0.0081], [0, 0, 0.02 * Math.sin(90 * x)]));
  }
  for (const x of [0.052, -0.07]) {
    solid.add(turned([[0.0095, 0], [0.0095, 0.0003], [0.0085, 0.0011], [0, 0.0012]], 12), FINISH.titanium, place([x, 0, -0.0078], [Math.PI, 0, 0]))
      .add(cut(circle(0.0031, 6), 0.0004), { ...FINISH.plastic, colour: "#050506" }, place([x, 0, -0.0089]));
  }
  // Holes that tell the scrutineers how much is left.
  for (const x of [0.03, -0.01, -0.045]) solid.add(turned([[0.004, 0], [0, 0]], 10), FINISH.steel,
    place([x, 0, -0.0086], [Math.PI, 0, 0]));
  return solid.build();
}

function diffuser(): BufferGeometry {
  const { front, rear, half } = DIFFUSER;
  const roofOf = sheet((s, t) => { const x = mix(rear, front, s); return [x, mix(-half, half, t), climb(x) + 0.006]; }, [30, 6], 0.006);
  const walls = [1, -1].flatMap((hand) => sheet((s, t) => {
    const x = mix(front, rear, hand > 0 ? 1 - s : s);
    return [x, hand * (half + 0.002), mix(Math.min(climb(x), 0.085), climb(x) + 0.03 * smooth(x, front, front - 0.15), t)];
  }, [22, 1], 0.004));
  const lip = sheet((s, t) => [rear - 0.004 * t, mix(half, -half, s), climb(rear) + 0.004 + 0.016 * t], [4, 2], 0.004);
  const solid = new Solid().add(surfaceOf([...roofOf, ...walls, ...lip]), FINISH.carbon);
  for (const y of [-0.5, -0.255, 0, 0.255, 0.5]) solid.add(surfaceOf(rib(between(-1.46, -2.08,
    5).map((x): Seat => ({ at: [x, y, climb(x) + 0.004], up: [-0.26, 0, -0.96] })), 0.05, 0.014)), FINISH.carbon);
  return solid.build();
}

function strake(): BufferGeometry {
  const lower: Point[] = [[-1.44, 0.075], [-2.08, 0.09], [-2.13, 0.13]];
  const outline: Point[] = [...soften([[-1.42, climb(-1.42)], ...lower, [-2.13, climb(-2.13)]], 0.03).filter(([x, z]) => z < climb(x) - 0.002),
    ...between(-2.13, -1.42, 14).map((x): Point => [x, climb(x) - 0.0006])];
  const flange = sheet((s, t) => { const x = mix(-2.1, -1.46, s); return [x, 0.018 - 0.036 * (1 - t), climb(x) - 0.0004]; }, [12, 1], 0.003);
  const solid = new Solid().add(upright(cut(outline, 0.005, [], 0.0012)), FINISH.carbon).add(surfaceOf(flange), FINISH.carbon);
  // Angles on the other side: a kerb hits the strake from there.
  for (const x of [-1.64, -1.88]) {
    const slope = Math.atan(0.27);
    solid.add(upright(cut([[-0.02, -0.0005], [0.02, -0.0005], [0.02, -0.026], [-0.02, -0.026]], 0.0025), 0.0037), FINISH.milled,
      place([x, 0, climb(x)], [0, slope, 0]));
    solid.add(cut(plank(0.04, 0.02), 0.0025), FINISH.milled, place([x, 0.0125, climb(x) - 0.002], [0, slope, 0]));
    for (const a of HANDS) solid.put(rivet(), place([x, 0.005, climb(x)], [0, slope, 0]).multiply(place([a * 0.012, 0, -0.015],
      [-Math.PI / 2, 0, 0])));
  }
  return solid.build();
}

/** Outline of a wing in x and z: leading edge at 0, trailing edge at -chord. */
function airfoil(chord: number, thickness: number, camber: number, count = 22): Point[] {
  const surface = (side_: 1 | -1) => steps(count).map((share): Point => {
    const u = (1 - Math.cos(Math.PI * share)) / 2;
    return [-u * chord, -camber * 4 * u * (1 - u) + side_ * (thickness * 1.4 * Math.sqrt(u) * (1 - u) + 0.0009 * u)];
  });
  return [...surface(1).toReversed(), ...surface(-1).slice(1)];
}

/** From end to end along y, smooth around and closed at the trailing edge and at both ends. */
function wingBody(outline: readonly Point[], half: number): Solid {
  const corners: Corner[] = [];
  const last = outline.length - 1;
  const up = (i: number): Spot => {
    const [a, b] = [outline[Math.max(0, i - 1)], outline[Math.min(last, i + 1)]];
    return unit([b[1] - a[1], 0, a[0] - b[0]]).map((v) => -v) as unknown as Spot;
  };
  const dot = (i: number, y: number, way = up(i)): Corner => ({ at: [outline[i][0], y, outline[i][1]], up: way, look: "plain" });
  const face = (i: number, j: number, way?: Spot) => corners.push(...[dot(i, half, way), dot(i, -half, way), dot(j, -half, way), dot(i, half, way),
    dot(j, -half, way), dot(j, half, way)]);
  for (let i = 0; i < last; i++) face(i, i + 1);
  face(last, 0, [-1, 0, 0]);
  return new Solid().add(surfaceOf(corners), FINISH.carbon).add(upright(cut(outline, 0.004), half - 0.0021),
    FINISH.carbon).add(upright(cut(outline, 0.004), 0.0021 - half), FINISH.carbon);
}

const MAIN = { chord: 0.3, thickness: 0.03, camber: 0.035, at: [-1.86, 0, 1.115], turn: 0.12 } as const;
const FLAP = { chord: 0.09, thickness: 0.012, camber: 0.01, at: [-2.148, 0, 1.166], turn: 0.5 } as const;
const SPAN = 0.899;

/** The wing leaves backwards and up, its end plates sideways as well. */
const [WING, PLATE]: Spot[] = [[-1.1, 0, 0.75], [-1.1, 0.3, 0.75]];
/** A point of a wing: share of its chord and height above its middle line. */
const onWing = (foil: typeof MAIN | typeof FLAP, share: number, y: number, by = 0) =>
  place(foil.at, [0, foil.turn, 0]).multiply(place([-share * foil.chord, y, by - foil.camber * 4 * share * (1 - share)]));
const plateScrews = (): Place[] =>
  ([[MAIN, 0.2], [MAIN, 0.5], [MAIN, 0.75], [FLAP, 0.25], [FLAP, 0.65]] as const).flatMap(([foil, share]) => both((hand) =>
    moved(onWing(foil, share, hand * 0.9092).multiply(new Matrix4().makeRotationX((-hand * Math.PI) / 2)), plus(PLATE, [0, 0.16, 0]), WING, hand)));

function rearWing(): Part[] {
  const [NECK, FLAPPED]: Spot[] = [[-0.8, 0, 0.5], [-1.35, 0, 0.92]];
  const neck = swanNeck();
  const upon = (x: number, z: number, hand: 1 | -1, inward = false) => place([x, hand * WING_MOUNTS.y + (inward ? -hand : hand) * 0.0145, z],
    [(inward ? hand : -hand) * Math.PI / 2, 0, 0]);
  return [
    {
      group: "Rear wing", name: "Main plane", spec: "Carbon, 1.8 m by 300 mm", places: here(WING),
      job: "An aircraft wing upside down. At 250 km/h it presses the rear wheels down with half a tonne.",
      shape: () => {
        const solid = new Solid().put(wingBody(airfoil(MAIN.chord, MAIN.thickness, MAIN.camber), SPAN).build(), place(MAIN.at, [0, MAIN.turn, 0]));
        for (const hand of HANDS) for (const share of [0.2, 0.5, 0.75]) solid.add(tube(0.0065, 0.003, -0.003, 0.0004, 14), FINISH.steel,
          onWing(MAIN, share, hand * SPAN).multiply(place([0, 0, 0], [-hand * Math.PI / 2, 0, 0])));
        return solid.build();
      },
    },
    {
      group: "Rear wing", name: "Flap", spec: "Carbon, 90 mm", places: here(FLAPPED, WING),
      job: "Air through the slot in front of it keeps the flow attached at steep angles.",
      shape: () => new Solid().put(wingBody(airfoil(FLAP.chord, FLAP.thickness, FLAP.camber, 14), SPAN).build(),
        place(FLAP.at, [0, FLAP.turn, 0])).build(),
    },
    {
      group: "Rear wing", name: "Gurney flap", spec: "Aluminium angle, 12 mm", places: here([-1.55, 0, 1.0], WING),
      job: "A tiny upright strip that adds more downforce than drag. Teams swap it to trim the car for a track.",
      shape: gurney,
    },
    {
      group: "Rear wing", name: "End plate", spec: "Carbon, 8 mm", shape: endPlate,
      job: "Stops the high pressure above from spilling round the tip to the low pressure below.",
      places: both((hand) => moved(place([0, hand * 0.905, 0]), PLATE, WING, hand)),
    },
    {
      group: "Rear wing", name: "Swan neck", spec: "Aluminium, 12 mm", shape: neck.shape,
      job: "Holds the wing from above, because the lower side makes most of the downforce and has to stay clean.",
      places: both((hand) => moved(place([0, hand * WING_MOUNTS.y, 0]), NECK, WING)),
    },
    {
      group: "Rear wing", name: "Wing bracket", spec: "Aluminium, bonded and screwed", shape: wingBracket,
      job: "The neck is bolted between its cheeks. The rear bolt fits any of five holes, one degree apart.",
      places: both((hand) => moved(place([0, hand * WING_MOUNTS.y, 0]), [-0.95, 0, 0.68], WING)),
    },
    {
      group: "Rear wing", name: "Wing angle bolt", spec: "M8 × 40", shape: () => bolt(8, 40),
      job: "Two for each neck: the front one is the pivot, the rear one sets the angle.",
      places: HANDS.flatMap((hand) => neck.holes.map(([x, z]) => moved(upon(x, z, hand), [-0.95, 0.16, 0.68], WING, hand))),
    },
    {
      group: "Rear wing", name: "Wing angle nut", spec: "M8, self-locking", shape: () => nut(8),
      job: "The nylon ring in it grips the thread, so it cannot shake loose.",
      places: HANDS.flatMap((hand) => neck.holes.map(([x, z]) => moved(upon(x, z, hand, true), [-0.95, -0.12, 0.68], WING, hand))),
    },
    {
      group: "Rear wing", name: "Wing foot bolt", spec: "M10 × 45", shape: () => bolt(10, 45),
      job: "Goes through the engine cover into the chassis: the downforce must not rest on the bodywork.",
      places: HANDS.flatMap((hand) => [-0.05, 0.05].map((x) => moved(place([DECK.x + x, hand * DECK.y, WING_MOUNTS.z + 0.0145]), [-0.8, 0, 0.75],
        WING))),
    },
  ];
}

function gurney(): BufferGeometry {
  const lay = place(FLAP.at, [0, FLAP.turn, 0]);
  const angle: Point[] = [[-0.0905, -0.001], [-0.092, -0.001], [-0.092, 0.0125], [-0.0905, 0.0125], [-0.0905, 0.0028], [-0.076, 0.0036],
    [-0.076, 0.0024]];
  const solid = new Solid().add(upright(cut(angle, 2 * SPAN - 0.002)), FINISH.milled, lay);
  for (let i = -5; i <= 5; i++) solid.put(rivet(), lay.clone().multiply(place([-0.083, i * 0.165, 0.0032])));
  return solid.build();
}

function endPlate(): BufferGeometry {
  const outline = soften([[-1.825, 1.05], [-1.835, 1.165], [-2.19, 1.232], [-2.246, 1.232], [-2.246, 1.02], [-2.05, 0.995]], 0.03);
  const slits = [0, 1, 2].map((i) => soften([[-2.12 - i * 0.034, 1.035], [-2.108 - i * 0.034, 1.035], [-2.118 - i * 0.034, 1.115],
    [-2.13 - i * 0.034, 1.115]], 0.006));
  // Holes for other flap angles.
  const holes = [0.62, 0.78, 0.94].map((angle) => circle(0.0033, 10, [FLAP.at[0] - 0.066 * Math.cos(angle), FLAP.at[2] + 0.066 * Math.sin(angle)]));
  return new Solid().add(upright(cut(outline, 0.008, [...slits, ...holes], 0.0015)), FINISH.carbon).build();
}

/** A plate that leaves the deck, passes in front of the wing and comes down on it. */
function swanNeck(): { shape: () => BufferGeometry; holes: readonly Point[] } {
  const path = [
    [-1.7, 0.86, 0.12], [-1.688, 0.9, 0.09], [-1.664, 0.98, 0.074], [-1.652, 1.06, 0.066], [-1.672, 1.135, 0.06], [-1.73, 1.195, 0.057],
      [-1.81, 1.222, 0.053], [-1.9, 1.212, 0.05],
    [-1.965, 1.19, 0.048], [-2.02, 1.172, 0.044],
  ] as const;
  const foil = steps(24).map((share): readonly [number, number, number] => {
    const at = Math.min(8.9999, share * 9);
    const [i, u] = [Math.floor(at), at % 1];
    const [x, z] = onCurve(path.map(([a, b]) => [a, b] as const), i, u);
    return [x, z, mix(path[i][2], path[i + 1][2], u)];
  });
  const edge = (hand: 1 | -1) => foil.map(([x, z, width], i): Point => {
    const [a, b] = [foil[Math.max(0, i - 1)], foil[Math.min(foil.length - 1, i + 1)]];
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    return [x + (hand * width * (b[1] - a[1])) / (2 * length), z - (hand * width * (b[0] - a[0])) / (2 * length)];
  });
  const outline = [...edge(1), ...edge(-1).toReversed()];
  const pivot: Point = [-1.915, 1.196];
  const row = Array.from({ length: 5 }, (_, i): Point => [pivot[0] - 0.082 * Math.cos(0.3 - i * 0.12 + 0.24),
    pivot[1] - 0.082 * Math.sin(0.3 - i * 0.12 + 0.24) + 0.022]);
  const windows = [[4, 0.03], [8, 0.026], [12, 0.024], [16, 0.022]].map(([i, width]) => circle(width / 2 + 0.002, 16, [foil[i][0], foil[i][1]]));
  const shape = () => {
    const foot = WING_MOUNTS.z + 0.004;
    const solid = new Solid().add(upright(cut(outline, 0.012, [...windows, ...[pivot, ...row].map((at) => circle(0.0042, 10, at))], 0.0015)),
      FINISH.milled);
    solid.add(cut(rounded(0.15, 0.07, 0.014), 0.01, [circle(0.0055, 10, [-0.05, 0]), circle(0.0055, 10, [0.05, 0])], 0.0015), FINISH.milled,
      place([DECK.x, 0, foot + 0.005]));
    solid.add(cut(rounded(0.158, 0.078, 0.016), 0.012), FINISH.rubber, place([DECK.x, 0, foot - 0.006]));
    for (const hand of HANDS) solid.add(cut([[0.0055, 0.0095], [0.028, 0.0095], [0.0055, 0.04]], 0.006), FINISH.milled,
      new Matrix4().makeBasis(new Vector3(0, hand, 0), new Vector3(0, 0, 1), new Vector3(hand, 0, 0)).setPosition(DECK.x, 0, foot));
    // One to five dots tell the holes apart.
    row.forEach(([x, z], i) => { for (let dot = 0; dot <= i; dot++) solid.add(cut(circle(0.0009, 5), 0.0004), FINISH.black,
      place([x + (dot - i / 2) * 0.0024, -0.0061, z + 0.0068], [Math.PI / 2, 0, 0])); });
    return solid.build();
  };
  return { shape, holes: [pivot, row[2]] };
}

function wingBracket(): BufferGeometry {
  const solid = new Solid();
  const seat = (share: number): Spot => { const { elements } = onWing(MAIN, share, 0, 0.0205); return [elements[12], 0, elements[14]]; };
  const [front, rear] = [seat(0.14), seat(0.5)];
  const slope = Math.atan2(rear[2] - front[2], front[0] - rear[0]);
  const middle: Spot = [(front[0] + rear[0]) / 2, 0, (front[2] + rear[2]) / 2];
  solid.add(cut(rounded(0.122, 0.074, 0.014), 0.005, [], 0.001), FINISH.milled, place(middle, [0, slope, 0]));
  for (const x of [-0.048, 0.048]) for (const y of [-0.028, 0.028]) solid.put(rivet(), place(middle, [0, slope, 0]).multiply(place([x, y, 0.0025])));
  const cheek = soften([[-1.892, front[2] - 0.004], [-1.892, 1.212], [-1.94, 1.216], [-2.015, 1.196], [-2.02, rear[2] - 0.004]], 0.016);
  const { holes } = swanNeck();
  for (const y of [-0.0102, 0.0102]) solid.add(upright(cut(cheek, 0.008, holes.map((at) => circle(0.0042, 14, at)), 0.001), y), FINISH.milled);
  return solid.build();
}

/** Hinges, latches, mirrors, liners, pins and everything a mechanic turns. */
function hardware(): Part[] {
  const DOOR_WAY = doorPanel.way;
  const inwards = (x: number, z: number, by: number): Seat => { const { at, up } = onHull("side", x, z); return { at: plus(at, up, -by), up }; };
  const hinges = [inwards(0.842, 0.62, 0.034), inwards(0.815, 0.4, 0.034)];
  const latch = inwards(-0.375, 0.56, 0.03);
  const mirrorWay: Spot = [0.25, 1.25, 0.3];
  const parts: Part[] = [
    {
      group: "Doors", name: "Door hinge", spec: "Aluminium, lift-off pin", shape: hinge, inside: true,
      job: "Pull the pin and the door comes off: quicker than opening it for a mechanic in a hurry.",
      places: HANDS.flatMap((hand) => hinges.map((seat) => moved(stand(seat, hand), [0, 0.62, 0.05], DOOR_WAY, hand))),
    },
    {
      group: "Doors", name: "Hinge bolt", spec: "M6 × 16", shape: () => bolt(6, 16), inside: true,
      job: "Two hold the hinge to the door, two to the cage.",
      places: HANDS.flatMap((hand) => hinges.flatMap((seat) => HINGE_BOLTS.map(([x, y]) => moved(stand(seat, hand).multiply(place([x, y, 0.005])),
        [0, 0.74, 0.06], DOOR_WAY, hand)))),
    },
    {
      group: "Doors", name: "Door latch", spec: "Steel claw, cable release", shape: doorLatch, inside: true,
      job: "Closes around a striker on the cage. It has to open from inside and outside even after a crash.",
      places: both((hand) => moved(stand(latch, hand), [0, 0.66, 0.05], DOOR_WAY, hand)),
    },
    {
      group: "Doors", name: "Door pull strap", spec: "Nylon webbing, 25 mm", shape: pullStrap, inside: true,
      job: "Weighs 20 grams and does what the whole armrest does in a road car.",
      places: both((hand) => moved(stand(inwards(-0.13, 0.58, 0.016), hand), [0, 0.7, 0.06], DOOR_WAY, hand)),
    },
    {
      group: "Mirrors", name: "Mirror shell", spec: "Carbon", shape: mirrorShell, look: "paint",
      job: "A drop-shaped cover; a flat mirror alone would whistle and cost speed.",
      places: both((hand) => moved(place([0.6, hand * 0.945, 0.925]), [0.5, 1.38, 0.38], DOOR_WAY, hand)),
    },
    {
      group: "Fasteners", name: "Quarter-turn fastener", spec: "Steel, 19 mm head", shape: quarterTurn,
      job: "Half a second with a screwdriver: a quarter turn frees it, and it stays in its panel.",
      places: HELD.flatMap(([{ way, seats }, hands]) => hands.flatMap((hand) => seats.map((seat) => loose(seat, way, hand)))),
    },
    {
      group: "Fasteners", name: "Quarter-turn receptacle", spec: "Steel, spring wire inside", shape: receptacle, inside: true,
      job: "Sits under the panel. Its spring wire snaps into the spiral groove of the fastener and pulls it tight.",
      places: HELD.flatMap(([{ way, seats }, hands]) => hands.flatMap((hand) => seats.map((seat) => moved(stand(seat, hand, 0.0045),
        plus(way, seat.up, -0.16), way, hand)))),
    },
    {
      group: "Fasteners", name: "Bonnet pin", spec: "Steel, 10 mm", shape: bonnetPin,
      job: "Screwed to the front frame. The bonnet drops over it and cannot fly up, even if a fastener fails.",
      places: PIN.x.flatMap((x) => both((hand) => moved(place(over(onHull, x, hand * PIN.y)), [0.36, 0, 0.6], [0.36, 0, 0.7]))),
    },
    {
      group: "Fasteners", name: "Bonnet pin clip", spec: "Spring steel, with plate and lanyard", shape: pinClip,
      job: "Pushed through the hole in the pin. The wire keeps it from getting lost in a hectic pit stop.",
      places: PIN.x.flatMap((x) => both((hand) => { const seat = onHull("top", x, PIN.y); return loose(seat, bonnet.way, hand, 0, 0.18); })),
    },
    {
      group: "Fasteners", name: "Tow strap", spec: "Webbing, holds 3 tonnes", shape: towStrap,
      job: "A crane or a tractor hooks in here to pull the car out of the gravel.",
      places: [moved(place([2.458, 0.4, 0.118]), [1.45, 0, -0.1], bumper.way),
        moved(place([-2.085, -0.55, 0.345], [0, 0, Math.PI]), [-1.4, 0, -0.05], rearBumper.way)],
    },
    {
      group: "Fasteners", name: "Rescue arrow", spec: "Red sticker", shape: rescueArrow,
      job: "Shows marshals where the tow straps and the jacking points are.",
      places: [
        ...both((hand) => loose(onHull("side", 0.42, 0.17), sill.way, hand, 0, 0.12)),
        ...both((hand) => loose(onHull("side", -0.6, 0.17), sill.way, hand, 0, 0.12)),
        loose({ at: over(onHull, 2.4, 0.33), up: onHull("top", 2.4, 0.33).up }, bumper.way), loose(onTail("rear", 0.55, 0.4), rearBumper.way, -1),
      ],
    },
    {
      group: "Fasteners", name: "Air lance socket", spec: "Aluminium, 30 bar", shape: airSocket,
      job: "The crew plugs in compressed air here and the car lifts itself on its three jacks.",
      places: [moved(stand(onHull("side", -0.98, 0.79)), plus(quarter.way, [0, 0.2, 0.1]), quarter.way)],
    },
  ];
  const mirror = once(mirrorArm);
  const liners = [once(() => liner(0)), once(() => liner(1))];
  for (const hand of HANDS) {
    const title = hand > 0 ? "Left" : "Right";
    const lined = (axle: 0 | 1) => ({
      spec: "Carbon, 1.5 mm",
      places: [moved(place([ARCHES[axle][0], hand * 0.79, ARCH_CENTRE]), LINER_WAYS[axle], [wing, quarter][axle].way, hand)],
      shape: () => made(hand > 0 ? liners[axle]() : other(liners[axle]()), FINISH.carbon),
    });
    parts.push({
      group: "Front", name: `${title} front wheel arch liner`, ...lined(0),
      job: "Catches the stones and rubber the tyre throws up. The slots line up with those of the wing.",
    }, {
      group: "Rear", name: `${title} rear wheel arch liner`, ...lined(1), job: "Keeps water and pebbles away from the engine and its belts.",
    }, {
      group: "Mirrors", name: `${title} mirror with arm`, spec: "Convex glass, carbon arm",
      places: here(mirrorWay, DOOR_WAY, hand), shape: () => mirror()(hand),
      job: "The plate fills the corner of the window. A mechanic sets the glass on its ball joint with two fingers.",
    });
  }
  return parts;
}

const LINER_WAYS = [[0.18, 0.5, 0.1], [-0.2, 0.55, 0.1]] as const;
const HINGE_BOLTS: readonly Point[] = [[-0.03, 0.013], [-0.03, -0.013], [0.03, 0.013], [0.03, -0.013]];

/** Lies flat: z points out of the car, the pin runs along y. */
function hinge(): BufferGeometry {
  const solid = new Solid();
  for (const hand of HANDS) {
    const outline = soften([[0.006 * hand, -0.024], [0.046 * hand, -0.022], [0.046 * hand, 0.022], [0.006 * hand, 0.024]], 0.006);
    solid.add(cut(outline, 0.005, [0.013, -0.013].map((y) => circle(0.0033, 8, [0.03 * hand, y])), 0.0008), FINISH.milled, place([0, 0, 0.0025]));
  }
  const lying = (y: number) => place([0, y, 0.005], [-Math.PI / 2, 0, 0]);
  for (const [y, finish] of [[-0.018, FINISH.milled], [0, FINISH.cast], [0.018, FINISH.milled]] as const) solid.add(tube(0.0085, 0.0042, -0.0085,
    0.0085, 12), finish, lying(y));
  return solid
    .add(rod(0.004, -0.032, 0.03, 14), FINISH.turned, lying(0)).add(turned([[0, 0.03], [0.007, 0.03], [0.007, 0.034], [0, 0.036]], 16), FINISH.steel,
      lying(0))
    .add(tube(0.0085, 0.0068, -0.0008, 0.0008, 12), FINISH.steel, place([0, 0.043, 0.005]))
    .build();
}

function doorLatch(): BufferGeometry {
  const body = soften([[-0.032, -0.03], [0.026, -0.03], [0.032, 0.0], [0.026, 0.034], [-0.032, 0.034]], 0.008);
  const solid = new Solid()
    .add(cut(body, 0.004, [circle(0.0035, 10, [0.018, 0.022]), circle(0.0035, 10, [0.018, -0.02]), circle(0.0035, 10, [-0.022, 0.024])], 0.0006),
      FINISH.zinc, place([0, 0, 0.002]))
    .add(cut(body.map(([x, y]): Point => [x * 0.86, y * 0.86]), 0.004, [], 0.0006), FINISH.steel, place([0, 0, -0.016]))
    .add(cut(soften([[-0.03, -0.006], [0.0, -0.012], [0.014, 0.004], [0.002, 0.018], [-0.03, 0.016], [-0.03, 0.01], [-0.008, 0.007], [-0.008, 0.001],
      [-0.03, 0.0]], 0.003), 0.008, [], 0.0008), FINISH.black, place([0, 0, -0.006]));
  for (const [x, y] of [[0.006, 0.004], [0.018, 0.022], [0.018, -0.02], [-0.022, 0.024]]) solid.add(rod(0.0034, -0.018, 0.0046, 12), FINISH.steel,
    place([x, y, 0]));
  return solid
    .add(pipe([[0.024, -0.014, -0.004], [0.05, -0.018, -0.002], [0.08, -0.008, 0.002], [0.1, 0, 0.004]], 0.0025, 14, 8), FINISH.rubber)
    .add(rod(0.0035, 0, 0.014, 10), FINISH.steel, pointing([0.022, -0.014, -0.004], [1, -0.1, 0])).build();
}

/** Hangs between two screws, bowed into the car. */
function pullStrap(): BufferGeometry {
  const bow = (s: number) => -0.004 - 0.03 * Math.sin(Math.PI * s) ** 1.2;
  const solid = new Solid().add(surfaceOf(sheet((s, t) => [mix(-0.1, 0.1, s), 0.0125 - 0.025 * t, bow(s)], [16, 1], 0.0018)), WEBBING);
  for (const x of [-0.092, 0.092]) {
    solid.add(cut(rounded(0.022, 0.03, 0.004), 0.002, [], 0.0005), FINISH.steel, place([x, 0, -0.0085]));
    solid.add(turned([[0.0055, -0.0125], [0.0055, -0.0095]], 14).rotateX(Math.PI).translate(0, 0, -0.022), FINISH.black, place([x, 0, 0]));
    solid.add(rod(0.0055, -0.0125, -0.009, 14), FINISH.black, place([x, 0, 0]));
  }
  return solid.build();
}

/** Origin in the middle of its open rear end. */
function mirrorShell(): BufferGeometry {
  const bulge = (value: number) => Math.sign(value) * Math.abs(value) ** 0.8;
  const drop = sheet((s, t) => {
    const lean = mix(0.004, Math.PI / 2, s);
    const [wide, angle] = [Math.sin(lean) ** 0.85, 2 * Math.PI * t];
    return [0.155 * Math.cos(lean), 0.1 * wide * bulge(Math.cos(angle)), 0.048 * wide * bulge(Math.sin(angle))];
  }, [8, 28], 0.0025);
  return painted(drop);
}

function mirrorArm(): (hand: 1 | -1) => BufferGeometry {
  const plate = shell([{ surface: cabinAt(0.002), u: [1.0, 0.49, 12], v: [0, 2.2, 4] }], within("side", SAIL), { depth: 0.006 }, 0.0015, 0.02);
  const roots = [0.655, 0.685].map((x) => onCabin("side", x, 0.862).at[1] - 0.014);
  const arm = [0, 1].flatMap((i) => sheet((s, t) => {
    const angle = 2 * Math.PI * t;
    const [x, y, z] = [0.655 + 0.03 * i, mix(roots[i], 0.9, s), mix(0.862, 0.905, s) + 0.012 * Math.sin(Math.PI * s)];
    return [x + 0.011 * Math.cos(angle), y, z + 0.0045 * Math.sin(angle)];
  }, [5, 8], 0.001));
  const screws = [[0.72, 0.8], [0.62, 0.8], [0.6, 0.875]].map(([x, z]) => onCabin("side", x, z));
  return (hand) => {
    const flip = (corners: Corner[]) => surfaceOf(hand > 0 ? corners : other(corners));
    const face = new Matrix4().makeBasis(new Vector3(0, 1, 0), new Vector3(0, 0, 1), new Vector3(1, 0, 0));
    const at = (x: number) => new Matrix4().makeTranslation(x, hand * 0.945, 0.925).multiply(face);
    const outline = Array.from({ length: 40 }, (_, i): Point => {
      const [c, s] = [Math.cos((i * Math.PI) / 20), Math.sin((i * Math.PI) / 20)];
      return [0.0955 * Math.sign(c) * Math.abs(c) ** 0.8, 0.0438 * Math.sign(s) * Math.abs(s) ** 0.8];
    });
    const solid = new Solid().add(flip(plate), FINISH.carbon).add(flip(arm), FINISH.carbon)
      .add(cut(outline, 0.004, [], 0.0008), FINISH.plastic, at(0.61)).add(cut(outline.map(([y, z]): Point => [y * 0.95, z * 0.92]), 0.002, [],
        0.0004), SILVERED, at(0.6075))
      .add(turned([[0, -0.008], [0.01, -0.005], [0.012, 0], [0.01, 0.005], [0.006, 0.012], [0.006, 0.03], [0, 0.03]], 18), FINISH.black, at(0.622))
      .add(block(0.09, 0.05, 0.006, 0.001), FINISH.carbon, at(0.655));
    for (const seat of screws) solid.put(flatScrew(), stand(seat, hand, 0.0036));
    return solid.build();
  };
}

/** Left one, around the wheel axis; the wheel turns about y. */
const LINED = [0.195, -0.19] as const;
function linerSurface(axle: 0 | 1): Surface {
  const radius = ARCHES[axle][1] + 0.0045;
  const [straight, arc] = [0.13, Math.PI * radius];
  // From the lower front edge over the wheel to the lower rear edge; the second number runs to the middle of the car.
  return (u, v) => {
    const way = (1 - u) * (arc + 2 * straight) - straight;
    if (way < 0) return [radius, v, way];
    if (way > arc) return [-radius, v, arc - way];
    return [radius * Math.cos(way / radius), v, radius * Math.sin(way / radius)];
  };
}

function liner(axle: 0 | 1): Corner[] {
  const surface = linerSurface(axle);
  const [outer, inside] = LINED;
  const vents = axle === 0 ? [-0.14, -0.07, 0, 0.07, 0.14].map((x) => within("top",
    soften([[x - 0.02, -0.06], [x + 0.02, -0.06], [x + 0.02, 0.09], [x - 0.02, 0.09]], 0.015))) : [];
  /** The skin dips behind the shoulder. */
  const under: Keep = ([x, y, z]) => (y > -0.03 || z < 0.25 ? 1 : over(onHull, ARCHES[axle][0] + x, 0.79 + y)[2] - ARCH_CENTRE - 0.02 - z);
  /** The crash can passes the front one. */
  const notch = without("rear", soften([[-0.3, -0.084], [-0.092, -0.084], [-0.092, 0.114], [-0.3, 0.114]], 0.02));
  const keep = all(under, (spot) => (axle === 0 && spot[0] > 0.2 ? notch(spot) : 1),
    ...vents.map((one): Keep => (spot) => (spot[2] > 0 ? -one(spot) : 1)));
  const skin = shell([{ surface, u: [0, 1, 24], v: [inside, outer, 2] }], keep, { depth: 0.004, roll: () => 0 }, 0.0015, 0.02);
  const bead = [0.115, 0.165].flatMap((y) => rib(steps(24).map((u) => ({ at: surface(u, y),
    up: normalOf(surface, u, y).map((n) => -n) as unknown as Spot })), 0.02, 0.006));
  return [...skin, ...bead];
}
/** Along the outer edge of a liner, heads towards the wheel. */
const linerSeats = (axle: 0 | 1): Seat[] => [0.06, 0.27, 0.5, 0.73, 0.94].map((u) => {
  const surface = linerSurface(axle);
  const inwards = normalOf(surface, u, 0.182).map((n) => -n) as unknown as Spot;
  const [x, y, z] = plus(surface(u, 0.182), inwards, 0.0042);
  return { at: [ARCHES[axle][0] + x, 0.79 + y, ARCH_CENTRE + z], up: inwards };
});

/** The head lies on z = 0. */
function quarterTurn(): BufferGeometry {
  return new Solid()
    .add(turned([[0.0108, 0], [0.01, 0.0013], [0.0084, 0.0013], [0.008, 0.0003], [0, 0.0009]], 16), FINISH.steel)
    .add(cut([[-0.0066, -0.0009], [0.0066, -0.0009], [0.0066, 0.0009], [-0.0066, 0.0009]], 0.0008), { ...FINISH.plastic, colour: "#08090a" },
      place([0, 0, 0.0007], [0, 0, 0.6]))
    .add(turned([[0, -0.0165], [0.0042, -0.0155], [0.0042, 0]], 6), FINISH.steel)
    .build();
}

/** z = 0 is the skin of the bonnet. */
function bonnetPin(): BufferGeometry {
  return new Solid()
    .add(turned([[0, -0.075], [0.0045, -0.075], [0.005, -0.074], [0.005, -0.03]], 16), { ...FINISH.steel, pitch: 0.0015 })
    .add(turned([[0.005, -0.03], [0.005, 0.02], [0.003, 0.0275], [0, 0.0285]], 16), FINISH.turned)
    .add(cut(circle(0.0085, 6), 0.007, [circle(0.005, 12)]), FINISH.steel, place([0, 0, -0.04]))
    .add(cut(circle(0.0085, 6), 0.007, [circle(0.005, 12)]), FINISH.steel, place([0, 0, -0.058]))
    .add(cut(circle(0.013, 20), 0.003, [circle(0.0052, 12)]), FINISH.rubber, place([0, 0, -0.0345]))
    .build();
}

function pinClip(): BufferGeometry {
  const high = 0.012;
  const solid = new Solid()
    .add(cut(circle(0.0185, 24), 0.0014, [circle(0.0062, 12)]), FINISH.milled, place([0, 0, 0.0008]))
    .add(pipe([[0.022, 0, high], [0.0, 0, high], [-0.024, 0, high], [-0.034, 0.005, high], [-0.036, 0.012, high], [-0.028, 0.016, high],
      [-0.016, 0.011, high], [-0.004, 0.0068, high], [0.01, 0.0072, high], [0.022, 0.012, high]], 0.0012, 26, 4), FINISH.steel);
  for (const angle of [0.6, 2.7, 4.8]) solid.put(rivet(), place([0.0135 * Math.cos(angle), 0.0135 * Math.sin(angle),
    0.0014]).multiply(new Matrix4().makeScale(0.6, 0.6, 0.6)));
  return solid
    .add(pipe([[-0.036, 0.012, high], [-0.05, 0.016, 0.006], [-0.062, 0.006, 0.003], [-0.055, -0.012, 0.003], [-0.035, -0.02, 0.003],
      [-0.015, -0.0125, 0.003]], 0.0009, 14, 3), FINISH.steel).build();
}

/** Loops forwards out of the car; the origin is where it leaves the bodywork. */
function towStrap(): BufferGeometry {
  const loop = sheet((s, t) => {
    const angle = mix(-Math.PI * 0.5, Math.PI * 0.5, s);
    const straight = 0.03;
    return [straight + 0.045 * Math.cos(angle), 0.0225 - 0.045 * t, 0.017 * Math.sin(angle)];
  }, [16, 2], 0.003);
  const legs = HANDS.flatMap((hand) => sheet((s, t) => [mix(-0.05, 0.03, hand > 0 ? 1 - s : s), 0.0225 - 0.045 * t, hand * 0.017], [2, 1], 0.003));
  const solid = new Solid().add(surfaceOf([...loop, ...legs]), WEBBING);
  for (const y of [-0.016, 0.016]) solid.add(block(0.05, 0.0012, 0.0006, 0.0001), { ...WHITE, rough: 0.8 }, place([-0.005, y, 0.0173]));
  return solid.build();
}

/** Points along x. Flat enough to lie on any panel. */
function rescueArrow(): BufferGeometry {
  const arrow: Point[] = [[0.034, 0], [0.004, 0.026], [0.004, 0.011], [-0.03, 0.011], [-0.03, -0.011], [0.004, -0.011], [0.004, -0.026]];
  return new Solid()
    .add(cut(arrow.map(([x, y]): Point => [x * 1.16, y * 1.2]), 0.0006), { ...WHITE, rough: 0.35 }, place([0, 0, 0.0009]))
    .add(cut(arrow, 0.0006), { ...RED, rough: 0.35 }, place([0, 0, 0.0013])).build();
}

function airSocket(): BufferGeometry {
  return new Solid()
    .add(turned([[0, -0.03], [0.012, -0.03], [0.016, -0.004], [0.026, -0.004], [0.027, 0.0], [0.027, 0.003], [0.022, 0.005], [0.022, 0.016],
      [0.0205, 0.018], [0.0145, 0.018], [0.0145, 0.004], [0, 0.004]], 32), FINISH.anodisedBlue)
    .add(turned([[0.006, 0.004], [0.006, 0.013], [0.004, 0.015], [0, 0.015]], 18), FINISH.turned)
    .add(tube(0.0143, 0.012, 0.009, 0.0125, 24), FINISH.rubber)
    .build();
}
