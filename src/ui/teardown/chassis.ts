// What everything else is bolted to: tub, roll cage, subframes and crash structures, and the cockpit with all that the driver touches.
// Drawn in the axes of the car: x to the front, y to the left, z up.

import { BufferAttribute, BufferGeometry, CatmullRomCurve3, Matrix4, Vector3 } from "three";
import { CLUTCH_LINE, plain } from "./driveline.ts";
import { COLUMN, COUPLINGS, DAMPERS, DRIVER, ENGINE_MOUNTS, GEARBOX_MOUNTS, HUBS, PICKUPS, RACK, ROLL_BARS, WING_MOUNTS } from "./fit.ts";
import { hull } from "./loops.ts";
import { type Part, type Place, SECTION, type System } from "./part.ts";
import { bar, box, carve, extrusion, type Field, grown, join, meet, moved, sculpt } from "./sculpt.ts";
import { block, bolt, circle, cut, type Finish, FINISH, place, type Point, rod, rounded, Solid, solid, type Spot, tube, turned } from "./shapes.ts";
import { FEET, LUG, TOE_LINK } from "./suspension.ts";
import { chance, printed } from "./wheels.ts";

type Hand = 1 | -1;
const HANDS: readonly Hand[] = [1, -1];

const CAGE: Finish = { colour: "#b9bec4", metal: 0, rough: 0.38, skin: "plain" };
const FRAME: Finish = { colour: "#5d646d", metal: 0.35, rough: 0.42, skin: "plain" };
const FOAM: Finish = { colour: "#2a2c31", metal: 0, rough: 0.95, skin: "rubber" };
const SUEDE: Finish = { colour: "#1a1b1e", metal: 0, rough: 0.96, skin: "rubber" };
const FOIL: Finish = { colour: "#ffc75f", metal: 1, rough: 0.11, skin: "plain" };
const painted = (colour: string, rough = 0.5, metal = 0): Finish => ({ colour, metal, rough, skin: "plain" });
const WEBBING = painted("#a5141c", 0.82);
const NET = painted("#17181b", 0.85);
const BRAID = painted("#8f9398", 0.5, 0.8);
const SCREEN = painted("#04060a", 0.1);
const WHITE = painted("#e8eaec");
const YELLOW = painted("#f0c419");
const RED = painted("#d01f26");
const GREEN = painted("#27c25a");
const BLUE = painted("#2f7de0");

// Directions

const vector = ([x, y, z]: Spot) => new Vector3(x, y, z);
const plus = (a: Spot, b: Spot, share = 1): Spot => [a[0] + share * b[0], a[1] + share * b[1], a[2] + share * b[2]];
const minus = (a: Spot, b: Spot) => plus(a, b, -1);
const between = (a: Spot, b: Spot, share: number) => plus(a, minus(b, a), share);
const across = ([x, y, z]: Spot, hand: Hand): Spot => [x, y * hand, z];

/** z along `along`, x as close to `aside` as can be. */
function aim(at: Spot, along: Spot, aside: Spot = [0, 0, 1]): Matrix4 {
  const z = vector(along).normalize();
  const x = vector(aside).addScaledVector(z, -vector(aside).dot(z));
  if (x.lengthSq() < 1e-6) x.set(1, 0, 0).addScaledVector(z, -z.x);
  x.normalize();
  return new Matrix4().makeBasis(x, z.clone().cross(x), z).setPosition(...at);
}
/** For outlines seen from the right side of the car, drawn in x and z. Their thickness lies along y. */
const SIDE = aim([0, 0, 0], [0, -1, 0], [1, 0, 0]);
const side = (y: number, x = 0, z = 0) => SIDE.clone().setPosition(x, y, z);
/** Seen from the front of the car, drawn in y and z. */
const front = (x: number, y = 0, z = 0) => SECTION.put([y, z, x]);
/** An outline in x and z, as wide as from one y to another. */
const slab = (outline: readonly Point[], from: number, to: number, round = 0.002) => moved(extrusion(outline, -to, -from, round), SIDE);

const spot = (at: Matrix4, away: Spot, out?: Spot): Place => ({ at, away: vector(away), ...(out && { out: vector(out) }) });
const here = (away: Spot, out?: Spot): Place[] => [spot(new Matrix4(), away, out)];

// Bent, woven and welded

/** The line along the middle of a bent tube: straight runs with an arc at every corner. */
function bent(points: readonly Spot[], reach = 0.07, steps = 5): Vector3[] {
  const corners = points.map(vector);
  const line = [corners[0]];
  for (let i = 1; i + 1 < corners.length; i++) {
    const corner = corners[i];
    const [before, after] = [corners[i - 1].clone().sub(corner), corners[i + 1].clone().sub(corner)];
    const run = Math.min(reach, before.length() * 0.48, after.length() * 0.48);
    const [from, to] = [before, after].map((way) => corner.clone().addScaledVector(way.normalize(), run));
    for (let s = 0; s <= steps; s++) line.push(from.clone().lerp(corner, s / steps).lerp(corner.clone().lerp(to, s / steps), s / steps));
  }
  return [...line, corners[corners.length - 1]];
}

const flowing = (points: readonly Spot[], steps: number) => new CatmullRomCurve3(points.map(vector)).getSpacedPoints(steps);

/** A piece of a line, from one share of its length to another. */
function stretch(line: readonly Vector3[], from: number, to: number, steps: number): Vector3[] {
  const lengths = line.slice(1).map((point, i) => point.distanceTo(line[i]));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  return Array.from({ length: steps + 1 }, (_, step) => {
    let left = (from + ((to - from) * step) / steps) * total;
    let i = 0;
    while (i < lengths.length - 1 && left > lengths[i]) left -= lengths[i++];
    return line[i].clone().lerp(line[i + 1], left / lengths[i]);
  });
}

function surface(points: readonly Vector3[], index: number[]): BufferGeometry {
  const shape = new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array(points.flatMap(({ x, y, z }) => [x, y, z])), 3));
  shape.setIndex(index);
  shape.computeVertexNormals();
  return shape;
}

/** A skin over rings of points that run anticlockwise when they come towards you. `lids` close both ends. */
function skinned(rings: readonly (readonly Vector3[])[], lids = true): BufferGeometry {
  const count = rings[0].length;
  const points = rings.flat();
  const index: number[] = [];
  for (let i = 0; i + 1 < rings.length; i++) {
    for (let j = 0; j < count; j++) {
      const [a, b] = [i * count + j, i * count + ((j + 1) % count)];
      index.push(a, b, b + count, a, b + count, a + count);
    }
  }
  if (lids) {
    for (const [ring, last] of [[rings[0], 0], [rings[rings.length - 1], 1]] as const) {
      const start = points.length;
      points.push(...ring);
      for (let j = 1; j + 1 < count; j++) index.push(start, start + j + 1 - last, start + j + last);
    }
  }
  return surface(points, index);
}

interface Sweep {
  /** Where the x of the outline points at the start. */
  aside?: Spot;
  swell?: (step: number) => number;
  closed?: boolean;
  /** Keeps the edges of the outline, as on a strap. */
  sharp?: boolean;
  lids?: boolean;
}

/** Pulls an outline along a line. */
function swept(line: readonly Vector3[], outline: readonly Point[], { aside = [0.13, 0.31, 0.94], swell = () => 1, closed = false, sharp = false, lids = !closed }: Sweep = {}): BufferGeometry {
  const last = line.length - 1;
  let x = vector(aside);
  const rings = line.map((point, i) => {
    const along = closed && (i === 0 || i === last) ? line[1].clone().sub(line[last - 1]) : line[Math.min(last, i + 1)].clone().sub(line[Math.max(0, i - 1)]);
    along.normalize();
    x = x.clone().addScaledVector(along, -x.dot(along));
    if (x.lengthSq() < 1e-8) x.set(1, 0, 0).addScaledVector(along, -along.x);
    x.normalize();
    const [y, size] = [along.clone().cross(x), swell(i)];
    return outline.map(([a, b]) => point.clone().addScaledVector(x, a * size).addScaledVector(y, b * size));
  });
  if (!sharp) return skinned(rings, lids);
  // One strip for each side of the outline.
  const [points, index]: [Vector3[], number[]] = [[], []];
  outline.forEach((_, j) => rings.forEach((ring, i) => {
    const at = points.length;
    points.push(ring[j], ring[(j + 1) % outline.length]);
    if (i > 0) index.push(at - 2, at - 1, at + 1, at - 2, at + 1, at);
  }));
  return surface(points, index);
}

const hosed = (points: readonly Spot[], radius: number, steps = 6 * points.length, sides = 8) => swept(flowing(points, steps), circle(radius, sides));
const flat = (width: number, thickness: number): Point[] => [[width / 2, thickness / 2], [-width / 2, thickness / 2], [-width / 2, -thickness / 2], [width / 2, -thickness / 2]];
const strap = (points: readonly Spot[], width: number, aside: Spot, steps: number) => swept(flowing(points, steps), flat(width, 0.0022), { aside, sharp: true });

/**
 * A TIG weld, laid by hand: scales that lie on each other like a row of coins, each bent forward in its middle. `outwards` is the side
 * from which it can be seen; there is nothing below it.
 */
function bead(line: readonly Vector3[], outwards: (point: Vector3) => Vector3, radius = 0.0036): BufferGeometry {
  const lengths = line.slice(1).map((point, i) => point.distanceTo(line[i]));
  const total = lengths.reduce((sum, length) => sum + length, 0);
  const closed = line[0].distanceTo(line[line.length - 1]) < 1e-6;
  const scales = Math.max(3, Math.round(total / 0.0036));
  const spotAt = (share: number) => {
    let [i, rest] = [0, (closed ? (share + 1) % 1 : Math.min(1, Math.max(0, share))) * total];
    while (i < lengths.length - 1 && rest > lengths[i]) rest -= lengths[i++];
    return line[i].clone().lerp(line[i + 1], rest / lengths[i]);
  };
  // Each scale rises steeply and runs out under the next one.
  const steps = [...Array.from({ length: scales }, (_, i) => [[i, 1.08], [i + 0.74, 0.86]] as const).flat(), [scales, closed ? 1.08 : 0.6] as const];
  const profile = [[-1.75, 0], [0, 0.6], [1.75, 0]] as const;
  const points = steps.flatMap(([step, size]) => {
    const [before, at, after] = [step - 0.5, step, step + 0.5].map((v) => spotAt(v / scales));
    const along = after.sub(before).normalize();
    const up = outwards(at);
    up.addScaledVector(along, -up.dot(along)).normalize();
    const aside = along.clone().cross(up);
    return profile.map(([angle, lead]) => at.clone().addScaledVector(up, radius * size * Math.cos(angle)).addScaledVector(aside, radius * size * Math.sin(angle)).addScaledVector(along, (lead * total) / scales));
  });
  const index = steps.slice(1).flatMap((_, ring) => [0, 1].flatMap((side) => {
    const [a, b] = [3 * ring + side, 3 * ring + side + 1];
    return [a, b, b + 3, a, b + 3, a + 3];
  }));
  return surface(points, index);
}
const seam = (from: Spot, to: Spot, up: Spot, radius?: number) => bead([vector(from), vector(to)], () => vector(up), radius);
/** All around, seen along the z of `at`. */
const ellipse = (at: Matrix4, a: number, b = a, steps = 32) =>
  Array.from({ length: steps + 1 }, (_, i) => new Vector3(a * Math.cos((2 * Math.PI * i) / steps), b * Math.sin((2 * Math.PI * i) / steps), 0).applyMatrix4(at));
/** Around a tube that leaves a plate along the z of `at`. */
const collar = (at: Matrix4, a: number, b = a) => {
  const [middle, along] = [new Vector3().setFromMatrixPosition(at), new Vector3().setFromMatrixColumn(at, 2)];
  return bead(ellipse(at, a, b), (point) => point.clone().sub(middle).normalize().add(along));
};

interface Tube {
  points: readonly Spot[];
  radius: number;
  reach?: number;
}
const tubeOf = (radius: number, ...points: Spot[]): Tube => ({ points, radius });
const twin = (tubes: readonly Tube[]): Tube[] => HANDS.flatMap((hand) => tubes.map((one) => ({ ...one, points: one.points.map((point) => across(point, hand)) })));

/** Tubes welded together. Wherever one ends on another, of this frame or of the `others`, there is a weld around it. */
function weldment(tubes: readonly Tube[], finish: Finish, others: readonly Tube[] = []): Solid {
  const frame = new Solid();
  const lines = new Map([...tubes, ...others].map((one) => [one, bent(one.points, one.reach)]));
  for (const one of tubes) {
    const line = lines.get(one)!;
    const { radius } = one;
    frame.add(swept(line, circle(radius, radius > 0.017 ? 16 : 10), { lids: false }), finish);
    for (const [end, next] of [[line[0], line[1]], [line[line.length - 1], line[line.length - 2]]]) {
      const inwards = next.clone().sub(end).normalize();
      const mother = nearest(end, one, lines);
      // An end that stays open to view when the frame is lifted off.
      if (!mother || others.some(({ points }) => mother.from === points)) {
        const lip = aim(end.toArray(), inwards.toArray()).multiply(place([0, 0, 0], [Math.PI, 0, 0]));
        frame.add(turned([[radius, 0], [radius - 0.0025, 0], [radius - 0.0025, -0.005]], 13), finish, lip).add(turned([[radius - 0.0024, -0.005], [0, -0.005]], 7), FINISH.plastic, lip);
      }
      if (mother) frame.add(saddle(end, inwards, radius, mother), finish);
    }
  }
  return frame;
}

interface Mother {
  from: Tube["points"];
  at: Vector3;
  along: Vector3;
  radius: number;
}

function nearest(end: Vector3, self: Tube, lines: ReadonlyMap<Tube, readonly Vector3[]>): Mother | null {
  let best: Mother | null = null;
  let distance = 0.009;
  for (const [other, line] of lines) {
    if (other === self) continue;
    for (let i = 0; i + 1 < line.length; i++) {
      const run = line[i + 1].clone().sub(line[i]);
      const share = Math.min(1, Math.max(0, end.clone().sub(line[i]).dot(run) / run.lengthSq()));
      const gap = line[i].clone().addScaledVector(run, share).distanceTo(end);
      if (gap < distance) [best, distance] = [{ from: other.points, at: line[i], along: run.normalize(), radius: other.radius }, gap];
    }
  }
  return best;
}

const flattenedOn = (axis: Vector3, way: Vector3) => way.addScaledVector(axis, -way.dot(axis));
/** The weld where a tube of this radius, going away along `inwards`, meets another. */
function saddle(end: Vector3, inwards: Vector3, radius: number, mother: Mother): BufferGeometry {
  const ring = aim(end.toArray(), inwards.toArray(), [0.3, 0.5, 0.8]);
  const flattened = (way: Vector3) => way.clone().addScaledVector(mother.along, -way.dot(mother.along));
  const line = ellipse(ring, radius, radius, 2 * Math.max(8, Math.round(radius * 700))).map((point) => {
    const [way, gap] = [flattened(inwards), flattened(point.clone().sub(mother.at))];
    const [a, b, c] = [way.lengthSq(), gap.dot(way), gap.lengthSq() - mother.radius ** 2];
    const along = a < 0.03 ? 0 : (-b + Math.sqrt(Math.max(0, b * b - a * c))) / a;
    return point.addScaledVector(inwards, Math.min(along, 4 * radius + mother.radius));
  });
  return bead(line, (point) => flattenedOn(inwards, point.clone().sub(end)).normalize().add(inwards));
}

const bolted = (size: number, length: number) => () => bolt(size, length);

// Tub

/** Thickness of the walls and landmarks of the tub: front and rear face, underside, both sides of the sills, heights of the walls. */
const WALL = 0.014;
const TUB = { front: 1.02, back: -0.24, under: 0.1, sill: 0.32, inner: 0.64, outer: 0.845, wall: 0.78, bulkhead: 0.735 };
const FLOOR = TUB.under + WALL;
const COLUMN_HOLE: Point = [0.37, 0.5725];
const LOOM_HOLE: Point = [-0.42, 0.66];
/** In the rear wall: for the connector of the engine and for a nozzle of the fire extinguisher. */
const PLUG_HOLE: Point = [COUPLINGS.wiring[1], COUPLINGS.wiring[2]];
const NOZZLE_HOLE: Point = [-0.34, 0.735];
/** The tunnel takes pipes and looms from the radiator to the engine; the niche in the rear wall takes the front end of long engines. */
const TUNNEL = { half: 0.115, top: 0.3 };
const NICHE = { half: 0.3, top: 0.645, depth: 0.072 };

/** Aluminium angles, glued and riveted into the corners between the panels: a corner, the two ways its sides point, its length. */
const ANGLES: readonly { at: Spot; a: Spot; b: Spot; length: number }[] = HANDS.flatMap((hand) => {
  const [fore, aft, up, inwards]: Spot[] = [[1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, -hand, 0]];
  const [nose, back] = [TUB.front - WALL, TUB.back + WALL];
  return [
    { at: [nose, hand * 0.378, FLOOR], a: aft, b: up, length: 0.48 }, { at: [nose, hand * 0.628, 0.52], a: aft, b: inwards, length: 0.36 },
    { at: [back, hand * 0.46, FLOOR], a: fore, b: up, length: 0.3 }, { at: [back, hand * 0.628, 0.51], a: fore, b: inwards, length: 0.42 },
    { at: [0.39, hand * TUB.inner, FLOOR], a: inwards, b: up, length: 1.14 },
  ] as const;
});

function tub(): BufferGeometry {
  const { front: nose, back, under, sill, inner, outer, wall, bulkhead } = TUB;
  const { half, top } = TUNNEL;
  const result = new Solid();
  const panel = (outline: readonly Point[], at: Matrix4, holes: readonly (readonly Point[])[] = [], thickness = WALL) => result.add(cut(outline, thickness, holes, 0.0016), FINISH.carbon, at);
  const length = nose - back;
  const mouth = rounded(2 * half - 0.028, top - under - 0.022, 0.02, [0, (top + under) / 2 - 0.004]);
  for (const hand of HANDS) {
    const floor = [[back + 0.002, hand * (half - WALL)], [nose - 0.002, hand * (half - WALL)], [nose - 0.002, hand * inner], [back + 0.002, hand * inner]] as Point[];
    panel(hand > 0 ? floor : floor.reverse(), place([0, 0, under + WALL / 2]));
    // The sill is a closed box.
    const [width, height] = [outer - inner, sill - under];
    panel(rounded(width, height, 0.03), front((back + 0.955) / 2, hand * (inner + width / 2), under + height / 2), [rounded(width - 0.024, height - 0.024, 0.02)], 0.955 - back);
    result.add(cut(rounded(width - 0.004, height - 0.004, 0.029), 0.003, [], 0.0006), FINISH.milled, front(0.9565, hand * (inner + width / 2), under + height / 2));
    // Sides of the footwell, and of the space behind the seat.
    panel([[0.7, sill - 0.012], [nose - WALL, sill - 0.012], [nose - WALL, bulkhead - 0.012], [0.955, bulkhead - 0.012], [0.93, bulkhead - 0.03]], side(hand * (inner - 0.005)));
    panel([[back + WALL, sill - 0.012], [0.04, sill - 0.012], [0.02, sill + 0.012], [-0.15, sill + 0.022], [-0.168, sill + 0.045], [-0.168, wall - 0.06], [-0.18, wall - 0.04], [back + WALL, wall - 0.04]], side(hand * (inner - 0.005)));
    // Where the driver climbs over the sill there is a mat.
    result.add(cut(rounded(0.42, 0.13, 0.02), 0.002, [], 0.0006), FOAM, place([0.36, hand * 0.745, sill + 0.001]));
  }
  const arch = (y: number, z: number, radius: number): Point[] => [0, 1, 2, 3, 4].map((i) => [y - radius + radius * Math.cos((i * Math.PI) / 8), z - radius + radius * Math.sin((i * Math.PI) / 8)]);
  const mirror = (points: readonly Point[]) => points.map(([y, z]): Point => [-y, z]).reverse();
  const [outside, inside] = [[[half + 0.028, FLOOR - 0.001], [half + 0.028, FLOOR + 0.003], [half, FLOOR + 0.003], ...arch(half, top, 0.03)] as Point[], [[half - WALL, FLOOR - 0.001], ...arch(half - WALL, top - WALL, 0.018)] as Point[]];
  panel([...outside, ...mirror(outside), ...mirror(inside).reverse(), ...[...inside].reverse()], front((nose + back + NICHE.depth) / 2 - 0.007), [], length - NICHE.depth - 0.014);
  // The wall in front of the engine and its niche.
  const niche = rounded(2 * NICHE.half, NICHE.top - under, 0.03, [0, (NICHE.top + under) / 2]);
  const hollow = rounded(2 * NICHE.half - 0.024, NICHE.top - under - 0.024, 0.02, [0, (NICHE.top + under) / 2]);
  panel(mirrored([[0, wall], [0.715, wall], [0.752, wall - 0.012], [0.765, wall - 0.05], [0.765, 0.4], [0.8, 0.36], [0.8, under + 0.04], [0.78, under], [0, under]]).reverse(), front(back + WALL / 2), [hollow, circle(0.022, 24, LOOM_HOLE), circle(0.0178, 24, PLUG_HOLE), circle(0.0118, 18, NOZZLE_HOLE)]);
  panel(niche, front(back + (NICHE.depth + WALL) / 2), [hollow], NICHE.depth - WALL);
  panel(niche, front(back + NICHE.depth - 0.006), [mouth], 0.012);
  // The wall in front of the pedals.
  panel(mirrored([[0, bulkhead], [0.59, bulkhead], [0.625, bulkhead - 0.012], [inner, bulkhead - 0.045], [inner, under + 0.01], [inner - 0.012, under], [0, under]]).reverse(), front(nose - WALL / 2), [mouth, circle(0.034, 28, COLUMN_HOLE), circle(0.022, 24, LOOM_HOLE)]);
  const rib = (from: Spot, to: Spot, radius = 0.0115) => result.add(swept([0, 0.004, 0.02, 0.05, 0.95, 0.98, 0.996, 1].map((share) => vector(between(from, to, share))), circle(radius, 14), { swell: (i) => [0.3, 0.7, 0.95, 1, 1, 0.95, 0.7, 0.3][i] }), FINISH.carbon);
  for (const x of [nose - WALL + 0.002, nose - 0.002]) {
    rib([x, -0.32, 0.67], [x, -0.59, 0.4]);
    rib([x, -0.32, 0.33], [x, -0.59, 0.6]);
    rib([x, 0.16, 0.6], [x, -0.16, 0.6]);
  }
  for (const hand of HANDS) {
    rib([-0.13, hand * 0.17, FLOOR - 0.002], [-0.13, hand * 0.59, FLOOR - 0.002]);
    rib([0.56, hand * 0.17, FLOOR - 0.002], [0.56, hand * 0.59, FLOOR - 0.002]);
    rib([back + WALL - 0.002, hand * 0.1, 0.7], [back + WALL - 0.002, hand * 0.38, 0.7]);
  }
  for (const { at, a, b, length: long } of ANGLES) {
    const [x, y] = [vector(a), vector(b)];
    result.add(cut([[0, 0], [0.018, 0], [0.018, 0.0016], [0.004, 0.0016], [0.0016, 0.004], [0.0016, 0.018], [0, 0.018]], long, [], 0.0004), FINISH.milled, new Matrix4().makeBasis(x, y, x.clone().cross(y)).setPosition(...at));
  }
  // Blocks of aluminium let into the panels wherever a bolt goes in.
  for (const { at: [x, y, z], way } of [...frontFlanges(), ...rearFlanges()]) {
    result.add(turned([[0.043, 0], [0.0425, 0.0006], [0, 0.0006]], 36), FINISH.milled, aim([x, y, z], [way, 0, 0])).add(turned([[0.043, 0], [0.0425, 0.0012], [0, 0.0012]], 36), FINISH.milled, aim([x - way * WALL, y, z], [-way, 0, 0]));
  }
  for (const hand of HANDS) result.put(jackingPoint(), place([0.88, hand * 0.7, 0.0835]));
  // Rubber lips in the holes.
  const lip = (radius: number) => turned([[radius - 0.006, -0.009], [radius + 0.004, -0.0095], [radius + 0.004, 0.0095], [radius - 0.006, 0.009], [radius - 0.006, -0.009]], 24);
  result.add(lip(0.034), FINISH.rubber, front(nose - WALL / 2, ...COLUMN_HOLE));
  for (const x of [nose, back + WALL]) result.add(lip(0.022), FINISH.rubber, front(x - WALL / 2, ...LOOM_HOLE));
  return result.add(printed("CHASSIS 007", 0.022, 0.0006), WHITE, place([0.62, -0.69, sill])).build();
}

/** Where the left rear stay passes the upper firewall. */
const THROUGH_WALL: Point = [0.4971, 1.0407];
/** Closes the car between the tub and the roof, behind the main hoop. */
function upperWall(): BufferGeometry {
  const half: Point[] = [[0.75, 0.757], [0.75, 0.8], [0.69, 0.915], [0.6, 1.045], [0.47, 1.098], [0.24, 1.112], [0, 1.115]];
  const outline = [...half, ...half.slice(0, -1).reverse().map(([y, z]): Point => [-y, z])];
  const sheet = new Solid().add(cut(outline, 0.0016, [circle(0.02, 18, [-0.3, 0.84]), ...HANDS.map((hand) => circle(0.0215, 22, [hand * THROUGH_WALL[0], THROUGH_WALL[1]]))], 0.0003), FINISH.milled, front(TUB.back - 0.0012));
  // Beads pressed into the sheet so that it does not drum.
  const beads: [number, number, number][] = [[-0.56, -0.4, 0.86], [-0.18, 0.56, 0.86], [-0.5, 0.5, 0.95], [-0.4, 0.4, 1.03]];
  for (const [from, to, z] of beads) {
    const ends = [0, 0.004, 0.02, 0.05];
    const along = [...ends, ...ends.map((v) => to - from - v).reverse()];
    sheet.add(swept(along.map((v) => new Vector3(TUB.back + 0.004, from + v, z)), circle(0.0105, 14), { swell: (i) => [0.05, 0.5, 0.9, 1, 1, 0.9, 0.5, 0.05][i] }), FINISH.milled);
  }
  // Collars around the rear stays.
  for (const hand of HANDS) sheet.add(turned([[0.019, -0.007], [0.028, -0.005], [0.028, 0.005], [0.019, 0.007]], 24), FINISH.rubber, aim([TUB.back - 0.0012, hand * THROUGH_WALL[0], THROUGH_WALL[1]], [1, 0, 0.27]));
  return sheet.add(turned([[0.013, -0.006], [0.024, -0.005], [0.024, 0.005], [0.013, 0.006], [0.013, -0.006]], 20), FINISH.rubber, front(TUB.back - 0.0012, -0.3, 0.84)).build();
}

/** Gold foil on the engine side of the wall, and in its niche. */
const SHIELDS: readonly { at: Point; size: Point; x: number }[] = [
  { at: [0.43, 0.53], size: [0.24, 0.27], x: TUB.back }, { at: [-0.4, 0.5], size: [0.18, 0.24], x: TUB.back },
  { at: [0, 0.683], size: [0.6, 0.058], x: TUB.back }, { at: [0, 0.485], size: [0.52, 0.27], x: TUB.back + 0.058 },
];
function heatShield(): BufferGeometry {
  const foil = new Solid();
  SHIELDS.forEach(({ at: [y, z], size: [width, height], x }, i) => {
    const [columns, rows] = [Math.round(width / 0.0125), Math.round(height / 0.0125)];
    // Crumpled by hand, smoothed out again and pressed on along its edge: creases that run anywhere, and flat bits between them.
    const at = (a: number, b: number): Vector3 => {
      const luck = (k: number) => chance(a * 31 + b * 7.3 + i * 101 + k * 17);
      const [across, up] = [a % columns ? a + 0.8 * (luck(1) - 0.5) : a, b % rows ? b + 0.8 * (luck(2) - 0.5) : b];
      const edge = Math.min(1, 0.4 * Math.min(a, columns - a, b, rows - b));
      return new Vector3(x - 0.0006 - edge * (0.0035 * luck(3) ** 2 + 0.0016 * (1 + Math.sin(0.9 * a + 1.7 * Math.sin(0.55 * b + i)))), y + width * (0.5 - across / columns), z + height * (up / rows - 0.5));
    };
    const corners = Array.from({ length: columns * rows }, (_, k) => [k % columns, Math.floor(k / columns)]).flatMap(([a, b]) => {
      const [p, q, r, s] = [at(a, b), at(a + 1, b), at(a + 1, b + 1), at(a, b + 1)];
      return p.distanceTo(r) < q.distanceTo(s) ? [p, q, r, p, r, s] : [p, q, s, q, r, s];
    });
    foil.add(surface(corners, corners.map((_, k) => k)), FOIL);
  });
  return foil.build();
}

const rivet = () => solid(turned([[0.0042, 0], [0.0032, 0.0011], [0, 0.0016]], 7), FINISH.steel);

function rivets(): Place[] {
  const inTub = ANGLES.flatMap(({ at, a, b, length }) => {
    const along = vector(a).cross(vector(b)).toArray();
    const count = Math.round(length / 0.06);
    return Array.from({ length: count }, (_, i) => ((i + 0.5) / count - 0.5) * length).flatMap((run) => [[a, b], [b, a]].map(([on, up]) => spot(aim(plus(plus(plus(at, along, run), on, 0.011), up, 0.0016), up), [0, 0, 0])));
  });
  const onTunnel = Array.from({ length: 11 }, (_, i) => HANDS.map((hand) => spot(place([-0.1 + i * 0.1, hand * 0.13, FLOOR + 0.003]), [0, 0, 0]))).flat();
  const facing = (x: number, y: number, z: number, away: Spot) => spot(aim([x, y, z], [-1, 0, 0]), away);
  const edge: Point[] = [[0.735, 0.83], [0.675, 0.92], [0.605, 1.02], [0.5, 1.075], [0.36, 1.09], [0.21, 1.1], [0.07, 1.103], ...[0.02, 0.1, 0.2, 0.28, 0.37, 0.46, 0.55, 0.64, 0.73].map((y): Point => [y, 0.7685])];
  return [
    ...inTub, ...onTunnel,
    ...edge.flatMap(([y, z]) => HANDS.map((hand) => facing(TUB.back - 0.002, hand * y, z, [-0.42, 0, 0.62]))),
    ...SHIELDS.flatMap(({ at: [y, z], size: [width, height], x }) => [-1, 0, 1].flatMap((a) => HANDS.map((b) =>
      facing(x - 0.0025, y + a * (width / 2 - 0.012), z + b * (height / 2 - 0.012), [-0.42, 0, 0])))),
  ];
}

/** A steel cup under the sill for the trolley jack. */
const jackingPoint = () => new Solid()
  .add(turned([[0, 0.004], [0.017, 0.004], [0.021, 0], [0.027, 0], [0.03, 0.003], [0.03, 0.012], [0, 0.012]], 24), FINISH.steel)
  .add(cut(rounded(0.082, 0.082, 0.01), 0.004, [], 0.0008), FINISH.steel, place([0, 0, 0.014]))
  .add(turned([[0, 0.0035], [0.015, 0.0035]], 20), FINISH.rubber).build();

// Roll cage

/** The hoop behind the driver stands just in front of the wall. */
const HOOP = -0.14;
const FOOT = TUB.sill + 0.008;
const MAIN: Tube = tubeOf(0.0225, [HOOP, 0.72, FOOT], [HOOP, 0.72, 0.77], [HOOP, 0.588, 1.035], [HOOP, 0.46, 1.083], [HOOP, -0.46, 1.083], [HOOP, -0.588, 1.035], [HOOP, -0.72, 0.77], [HOOP, -0.72, FOOT]);
const FRONT_HOOPS = twin([tubeOf(0.019, [HOOP, 0.5, 1.068], [0.06, 0.498, 1.06], [0.3, 0.49, 1.007], [0.62, 0.485, 0.89], [0.86, 0.5, 0.775], [0.9, 0.64, 0.7], [0.885, 0.72, 0.6], [0.88, 0.72, FOOT])]);
const HEADER: Tube = tubeOf(0.0175, [0.3, 0.49, 1.007], [0.3, 0.3, 1.02], [0.3, -0.3, 1.02], [0.3, -0.49, 1.007]);
const DASH_TUBE: Tube = tubeOf(0.0175, [0.881, 0.57, 0.7375], [0.881, -0.57, 0.7375]);
const CROSSING: Point = [0.371, 0.5395];
const DOOR: readonly Tube[] = [
  tubeOf(0.019, [HOOP, 0.72, 0.7], [0.881, 0.72, 0.38]), tubeOf(0.019, [HOOP, 0.72, 0.39], [CROSSING[0], 0.72, CROSSING[1]]), tubeOf(0.019, [CROSSING[0], 0.72, CROSSING[1]], [0.8855, 0.72, 0.604]),
];
const ROOF: readonly Tube[] = [
  tubeOf(0.0175, [HOOP, 0.44, 1.083], [0.3, -0.44, 1.0105]), tubeOf(0.0175, [HOOP, -0.44, 1.083], [0.08, 0, 1.0468]), tubeOf(0.0175, [0.08, 0, 1.0468], [0.3, 0.44, 1.0105]),
];
/** Behind the seats: the bar for the shoulder belts and four struts. */
const HARNESS_BAR = 0.655;
const BACK: readonly Tube[] = [
  tubeOf(0.0175, [HOOP, 0.72, HARNESS_BAR], [HOOP, -0.72, HARNESS_BAR]),
  ...twin([tubeOf(0.0175, [HOOP, 0.652, 0.905], [HOOP, 0.08, HARNESS_BAR]), tubeOf(0.0175, [HOOP, 0.08, HARNESS_BAR], [HOOP, 0.72, 0.36])]),
];
/** Where the rear stays stand on the rear subframe. */
const STAY = { x: -0.985, y: 0.476, z: 0.796 };

/** From the main hoop to the subframe, past the engine. */
function rearStays(): BufferGeometry {
  const stays = weldment(twin([tubeOf(0.019, [HOOP, 0.5, 1.068], [STAY.x + 0.014, STAY.y, STAY.z + 0.048], [STAY.x, STAY.y, STAY.z + 0.006])]), CAGE, [MAIN]);
  for (const hand of HANDS) {
    stays.add(cut(rounded(0.11, 0.056, 0.012), 0.008, HANDS.map((k) => circle(0.0052, 12, [k * 0.041, 0])), 0.0008), CAGE, place([STAY.x, hand * STAY.y, STAY.z + 0.004]))
      .add(collar(place([STAY.x + 0.001, hand * STAY.y, STAY.z + 0.0085]), 0.0205, 0.0195), CAGE);
  }
  return stays.build();
}

const CAGE_FEET: readonly Spot[] = [[HOOP, 0.72, TUB.sill], [0.88, 0.72, TUB.sill]];
function hoop(tubes: readonly Tube[], foot: Spot, others: readonly Tube[] = []): BufferGeometry {
  const frame = weldment(tubes, CAGE, others);
  for (const at of HANDS.map((hand) => across(foot, hand))) {
    frame.add(cut(rounded(0.118, 0.102, 0.014), 0.008, FOOT_BOLTS.map((point) => circle(0.0052, 10, point)), 0.001), CAGE, place(plus(at, [0, 0, 0.004])))
      .add(collar(place(plus(at, [0, 0, 0.0088])), tubes[0].radius + 0.001), CAGE);
  }
  return frame.build();
}
const FOOT_BOLTS: readonly Point[] = HANDS.flatMap((x) => HANDS.map((y): Point => [x * 0.042, y * 0.036]));

/** With the brackets for the door: two for its hinges, one with the striker for its latch. */
function doorCross(hand: Hand): BufferGeometry {
  const own = DOOR.map((one) => ({ ...one, points: one.points.map((point) => across(point, hand)) }));
  const y = hand * 0.72;
  const striker = tubeOf(0.011, [HOOP, y, 0.56], [-0.2, y + hand * 0.05, 0.56], [-0.33, y + hand * 0.13, 0.56]);
  const frame = weldment([...own, striker], CAGE, [MAIN, ...FRONT_HOOPS]);
  // A plate over the crossing of the bars.
  frame.add(cut(rounded(0.15, 0.09, 0.02), 0.003, HANDS.map((k) => circle(0.018, 18, [k * 0.045, 0])), 0.0008), CAGE, side(y - hand * 0.0195, ...CROSSING));
  for (const [x, z] of [[0.842, 0.62], [0.815, 0.4]]) {
    frame.add(cut([[-0.03, -0.018], [0.018, -0.018], [0.018, 0.018], [-0.03, 0.018]], 0.13, [circle(0.009, 14, [-0.006, 0])], 0.001), CAGE, side(y + hand * 0.0775, 0.866, z))
      .add(cut(rounded(0.89 - x + 0.03, 0.06, 0.006), 0.005, HANDS.map((k) => circle(0.0034, 10, [0, k * 0.018])), 0.0006), CAGE, side(y + hand * 0.1445, (x + 0.86) / 2, z));
  }
  return frame.add(cut(rounded(0.05, 0.06, 0.008), 0.005, [], 0.0008), CAGE, side(y + hand * 0.137, -0.345, 0.56))
    .add(hosed([[-0.355, y + hand * 0.138, 0.575], [-0.355, y + hand * 0.165, 0.573], [-0.355, y + hand * 0.165, 0.547], [-0.355, y + hand * 0.138, 0.545]], 0.004), FINISH.turned).build();
}

/** Two tubes run along its x and y; the plate stands on both. */
function gusset(): BufferGeometry {
  const plate = new Solid().add(cut([[0.02, 0.018], [0.104, 0.018], [0.018, 0.104], [0.018, 0.02]], 0.0025, [circle(0.0135, 20, [0.047, 0.047])], 0.0005), CAGE)
    .add(turned([[0.0135, 0.0012], [0.0165, 0.0012], [0.0175, 0.0034], [0.0145, 0.0036], [0.0135, 0.0012]], 20), CAGE, place([0.047, 0.047, 0]));
  for (const z of [0.0022, -0.0022]) plate.add(seam([0.024, 0.0185, z], [0.1, 0.0185, z], [0, 0.4, z / 0.0022], 0.0024), CAGE).add(seam([0.0185, 0.024, z], [0.0185, 0.1, z], [0.4, 0, z / 0.0022], 0.0024), CAGE);
  return plate.build();
}
/** The corner on the left side, and the directions of the two tubes that meet there. */
const GUSSETS: readonly [Spot, Spot, Spot][] = [
  [[HOOP, 0.722, HARNESS_BAR + 0.002], [0, 0, 1], [0, -1, 0]], [[HOOP, 0.5, 1.07], [0, -1, 0], [1, 0, -0.03]],
  [[0.3, 0.49, 1.009], [0, -1, 0], [-0.24, 0.01, 0.055]], [[0.3, 0.49, 1.009], [0, -1, 0], [0.32, -0.005, -0.117]],
];

function cagePadding(): BufferGeometry {
  const pads = new Solid();
  const arc = (radius: number, from: number, to: number, count: number) =>
    Array.from({ length: count }, (_, i): Point => { const angle = ((from + ((to - from) * i) / (count - 1)) * Math.PI) / 180; return [radius * Math.cos(angle), radius * Math.sin(angle)]; });
  const sleeve = (line: readonly Vector3[], inner: number, open: Spot) => {
    pads.add(swept(line, [...arc(inner + 0.017, 40, 320, 16), ...arc(inner + 0.0005, 320, 40, 12)], { aside: open }), FOAM);
    for (const share of [0.12, 0.5, 0.88]) {
      const i = Math.min(line.length - 2, Math.max(1, Math.round(share * (line.length - 1))));
      const at = aim(line[i].toArray(), line[i + 1].clone().sub(line[i - 1]).toArray(), open);
      pads.add(tube(inner + 0.0182, inner + 0.016, -0.0022, 0.0022, 20), FINISH.plastic, at).add(block(0.007, 0.006, 0.006, 0.0008), FINISH.plastic, at.clone().multiply(place([-inner - 0.02, 0, 0])));
    }
  };
  sleeve(stretch(bent(MAIN.points), 0.165, 0.295, 12), 0.0225, [-1, 0, 0]);
  sleeve(stretch(bent(FRONT_HOOPS[0].points), 0.045, 0.37, 14), 0.019, [0, 0.5, 1]);
  sleeve(stretch(bent(DOOR[0].points), 0.6, 0.92, 4), 0.019, [0, 1, 0]);
  return pads.build();
}

// Subframes

/** Cross plates of milled aluminium close the frames in front of the fuel cell and behind the gearbox. */
const PLATE = 1.785;
const TAIL_PLATE = -1.7;
/** Tubes of the left side, from the tub to the cross plates. */
const LOWER: Tube = tubeOf(0.0145, [TUB.front + 0.004, 0.268, 0.165], [PLATE - 0.01, 0.268, 0.165]);
const MIDDLE: Tube = tubeOf(0.0145, [TUB.front + 0.004, 0.268, 0.42], [PLATE - 0.01, 0.268, 0.42]);
const UPPER: Tube = tubeOf(0.0145, [TUB.front + 0.004, 0.268, 0.665], [DAMPERS[0].top[0], 0.268, 0.637], [PLATE - 0.01, 0.268, 0.555]);
const REAR_LOWER: Tube = tubeOf(0.0175, [TUB.back - 0.004, 0.475, 0.135], [-0.9, 0.475, 0.135], [-1.035, 0.252, 0.148], [-1.2, 0.235, 0.148], [-1.5, 0.235, 0.148], [TAIL_PLATE + 0.01, 0.235, 0.196]);
const REAR_MIDDLE: Tube = tubeOf(0.0145, [-1.041, 0.262, 0.45], [-1.12, 0.235, 0.45], [TAIL_PLATE + 0.01, 0.235, 0.45]);
const REAR_UPPER: Tube = tubeOf(0.0175, [TUB.back - 0.004, 0.5, 0.712], [-1.04, 0.475, 0.768], [DAMPERS[1].top[0], 0.3, 0.768], [TAIL_PLATE + 0.01, 0.3, 0.768]);

interface Flange {
  at: Spot;
  /** To the front or to the rear: the side on which the tube arrives. */
  way: Hand;
}
const flanges = (tubes: readonly Tube[], x: number, way: Hand): Flange[] => twin(tubes).map(({ points }) => {
  const [first, last] = [points[0], points[points.length - 1]];
  const [, y, z] = Math.abs(first[0] - x) < Math.abs(last[0] - x) ? first : last;
  return { at: [x, y, z], way };
});
const frontFlanges = () => flanges([LOWER, MIDDLE, UPPER], TUB.front, 1);
const nosePlates = () => flanges([LOWER, MIDDLE, UPPER], PLATE - 0.006, -1);
const rearFlanges = () => flanges([REAR_LOWER, REAR_UPPER], TUB.back, -1);
const tailPlates = () => flanges([REAR_LOWER, REAR_MIDDLE, REAR_UPPER], TAIL_PLATE + 0.006, 1);
const FLANGE_BOLTS = circle(0.027, 3, [0, 0], Math.PI / 2);
const holesOf = (list: readonly Flange[]) => list.flatMap(({ at: [, y, z] }) => FLANGE_BOLTS.map(([a, b]) => circle(0.0045, 10, [y + a, z + b])));

function addFlange(frame: Solid, { at: [x, y, z], way }: Flange, radius: number) {
  const outline = hull(FLANGE_BOLTS.flatMap((point) => circle(0.0115, 9, point)));
  frame.add(cut(outline, 0.008, FLANGE_BOLTS.map((point) => circle(0.0045, 8, point)), 0.0008), FRAME, front(x + way * 0.004, y, z))
    .add(collar(aim([x + way * 0.0088, y, z], [way, 0, 0]), radius), FRAME);
}

/** A pair of plates that take a joint between them, drawn in y and z. `feet` are where they are welded on, `tube` is what runs through them there. */
function addLugs(frame: Solid, x: number, holes: readonly Point[], feet: readonly Point[], hand: Hand, tube?: readonly [Point, number]) {
  const turn = (points: readonly Point[]) => points.map(([y, z]): Point => [hand * y, z]);
  const outline = hull(turn([...holes.flatMap((hole) => circle(0.0165, 28, hole)), ...feet]));
  for (const k of HANDS) {
    frame.add(cut(outline, LUG.to - LUG.from, turn(holes).map((hole) => circle(0.0061, 18, hole)), 0.0009), FRAME, front(x + (k * (LUG.from + LUG.to)) / 2));
    if (tube) frame.add(collar(aim([x + k * (LUG.to - 0.0004), ...turn([tube[0]])[0]], [k, 0, 0]), tube[1]), FRAME);
  }
}

/** Where the bearing of an anti-roll bar stands. */
const barShelf = (axle: 0 | 1) => ROLL_BARS[axle].z - FEET.block.below;
const addShelf = (frame: Solid, axle: 0 | 1, hand: Hand) => frame.add(cut(rounded(0.088, 0.036, 0.008), 0.01, HANDS.map((k) => circle(0.0045, 10, [k * FEET.block.along, 0])), 0.0008), FRAME,
  place([ROLL_BARS[axle].x, hand * ROLL_BARS[axle].y, barShelf(axle) - 0.005]));

function frontSubframe(): BufferGeometry {
  const strut = (from: Spot, to: Spot) => tubeOf(0.0115, from, to);
  const [damperX, damperY, damperZ] = DAMPERS[0].top;
  const frame = weldment([
    ...twin([
      LOWER, MIDDLE, UPPER,
      strut([1.05, 0.268, 0.42], [1.19, 0.268, 0.165]), strut([1.35, 0.268, 0.165], [damperX, 0.268, 0.42]), strut([damperX, 0.268, 0.42], [1.59, 0.268, 0.165]),
      strut([1.05, 0.268, 0.42], [1.25, 0.268, 0.6505]), strut([1.25, 0.268, 0.6505], [damperX, 0.268, 0.42]), strut([damperX, 0.268, 0.42], [1.67, 0.268, 0.5826]),
      // Under the eye of the damper.
      strut([damperX, 0.342, 0.602], [damperX, 0.268, 0.42]),
    ]),
    // The fuel cell stands on these.
    strut([1.4065, 0.268, 0.2925], [1.4065, -0.268, 0.2925]), strut([1.5265, 0.268, 0.2925], [1.5265, -0.268, 0.2925]), strut([1.74, 0.268, 0.165], [1.74, -0.268, 0.165]),
  ], FRAME);
  for (const flange of [...frontFlanges(), ...nosePlates()]) addFlange(frame, flange, 0.0145);
  const { along, y, lower, upper } = PICKUPS[0];
  const shelf = RACK.z - FEET.rack.below;
  for (const hand of HANDS) {
    for (const k of HANDS) {
      const x = HUBS[0].x + k * along;
      addLugs(frame, x, [[y, lower]], circle(0.0185, 14, [0.268, 0.165]), hand, [[0.268, 0.165], 0.0145]);
      addLugs(frame, x, [[y, upper]], circle(0.0185, 14, [0.268, 0.42]), hand, [[0.268, 0.42], 0.0145]);
      for (const end of HANDS) frame.add(tube(0.0085, 0.0045, -0.032, -0.012, 12), FRAME, place([RACK.x + end * FEET.rack.along, hand * FEET.rack.y, shelf]));
      const { x: barX, y: barY } = ROLL_BARS[0];
      frame.add(cut(hull([[hand * (barY - 0.014), barShelf(0) - 0.01], [hand * (barY + 0.014), barShelf(0) - 0.01], ...circle(0.012, 8, [hand * 0.268, 0.165])]), 0.004, [], 0.0006), FRAME, front(barX + k * 0.03));
    }
    addLugs(frame, damperX, [[damperY, damperZ]], [...circle(0.0185, 14, [0.268, 0.637]), [0.335, 0.59]], hand);
    frame.add(block(0.023, 0.07, 0.004), FRAME, place([damperX, hand * 0.31, damperZ + 0.026]));
    addShelf(frame, 0, hand);
    frame.add(seam([RACK.x - 0.045, hand * 0.259, shelf], [RACK.x + 0.045, hand * 0.259, shelf], [0, -hand, 1.4]), FRAME);
  }
  // The steering rack stands on a plate between the lower tubes.
  const windows = [rounded(0.052, 0.075, 0.018, [0, -0.135]), rounded(0.076, 0.09, 0.018, [0, -0.036]), rounded(0.052, 0.12, 0.018, [0, 0.1])];
  const screws = HANDS.flatMap((hand) => HANDS.map((k) => circle(0.0045, 10, [k * FEET.rack.along, hand * FEET.rack.y])));
  return frame.add(cut(rounded(0.1, 0.52, 0.006), 0.012, [...windows, ...screws], 0.001), FRAME, place([RACK.x, 0, shelf - 0.006])).build();
}

/** The crash cans sit on the outer ends of the front plate. Two clamps in its middle hold the front jack. */
const CAN = { y: 0.62, z: 0.36, from: PLATE + 0.006, to: 2.26 };
const CAN_BOLTS: readonly Point[] = HANDS.flatMap((k) => [-0.085, 0, 0.085].map((up): Point => [k * 0.064, up]));
const FRONT_JACK = 1.868;
const JACK_RADIUS = 0.0255;
const mirrored = (half: readonly Point[]): Point[] => [...half, ...half.slice(1, -1).reverse().map(([y, z]): Point => [-y, z])];

/** Reaches from a wall at x = `wall` around a jack. */
function addClamp(frame: Solid, [x, y, z]: Spot, wall: number) {
  const outline = hull([...circle(0.037, 28, [x, y]), [wall, y + 0.034], [wall, y - 0.034]]);
  frame.add(cut(outline, 0.022, [circle(JACK_RADIUS, 32, [x, y])], 0.0012), FINISH.milled, place([0, 0, z])).add(block(0.012, 0.0016, 0.0226, 0.0002), FINISH.plastic, place([x + 0.0318, y, z]));
}

function crossPlate(): BufferGeometry {
  const outline = mirrored([[0, 0.597], [0.29, 0.597], [0.312, 0.578], [0.335, 0.49], [0.55, 0.468], [0.69, 0.468], [0.7, 0.458], [0.7, 0.262], [0.69, 0.252], [0.55, 0.252], [0.335, 0.225], [0.312, 0.14], [0.29, 0.122], [0, 0.122]]);
  const windows = HANDS.flatMap((hand) => [
    rounded(0.17, 0.34, 0.03, [hand * 0.128, 0.36]), rounded(0.085, 0.13, 0.025, [hand * 0.385, 0.36]), rounded(0.07, 0.12, 0.025, [hand * 0.495, 0.36]), circle(0.034, 24, [hand * CAN.y, CAN.z]),
    ...CAN_BOLTS.map(([y, z]) => circle(0.0045, 10, [hand * CAN.y + y, CAN.z + z])),
  ]);
  const plate = new Solid().add(cut(outline, 0.012, [...windows, ...holesOf(nosePlates())], 0.0012), FINISH.milled, front(PLATE));
  for (const z of [0.21, 0.5]) addClamp(plate, [FRONT_JACK, 0, z], PLATE + 0.005);
  for (const z of [0.59, 0.127]) plate.add(block(0.028, 0.57, 0.006, 0.001), FINISH.milled, place([PLATE + 0.019, 0, z]));
  return plate.build();
}

/** A tapering box of laminate, open at both ends: along the outside, over the rim and back inside. Each section is x, width, height. */
function horn(sections: readonly Spot[], thickness: number, z = 0): BufferGeometry {
  const wall = (inset: number) => sections.map(([x, width, height]) =>
    rounded(width - 2 * inset, height - 2 * inset, Math.min(width, height) * 0.24 - inset, [0, z]).map(([a, b]) => new Vector3(x, a, b)));
  const outside = wall(0);
  const rings = [...outside, ...wall(thickness).reverse(), outside[0]];
  return skinned(sections[0][0] < sections[1][0] ? rings : rings.map((ring) => [...ring].reverse()), false);
}

function crashCan(): BufferGeometry {
  const length = CAN.to - CAN.from;
  const can = new Solid().add(horn([[0, 0.112, 0.162], [0.02, 0.104, 0.154], [0.1, 0.1, 0.148], [0.25, 0.092, 0.134], [length - 0.05, 0.082, 0.116], [length, 0.079, 0.111]], 0.0045), FINISH.carbon)
    .add(cut(rounded(0.155, 0.206, 0.016), 0.006, [rounded(0.094, 0.144, 0.02), ...CAN_BOLTS.map((point) => circle(0.0045, 10, point))], 0.001), FINISH.carbon, front(0.003))
    .add(printed("CRASH TESTED", 0.013, 0.0006), WHITE, aim([0.245, 0.0466, -0.0065], [0.0267, 1, 0], [-1, 0.0267, 0]));
  for (const x of [0.29, 0.35, 0.41]) {
    const [width, height] = [0.092 - (0.012 * (x - 0.25)) / 0.2, 0.134 - (0.02 * (x - 0.25)) / 0.2];
    can.add(cut(rounded(width + 0.006, height + 0.006, 0.024), 0.004, [rounded(width - 0.002, height - 0.002, 0.021)], 0.001), FINISH.carbon, front(x));
  }
  return can.build();
}

const BEAM = 2.285;
/** Two chambers above each other, open at the ends. */
function chambers(line: readonly Vector3[], depth: number, height: number): Solid {
  const beam = new Solid();
  for (const up of [-height / 4, height / 4]) {
    const profile = (inset: number) => rounded(depth - 2 * inset, height / 2 - 2 * inset, 0.005 - inset, [0, up]);
    beam.add(swept(line, profile(0), { aside: [1, 0, 0], lids: false }), FINISH.milled).add(swept(line, profile(0.003).reverse(), { aside: [1, 0, 0], lids: false }), FINISH.milled);
    for (const [end, way] of [[line[0], -1], [line[line.length - 1], 1]] as const) {
      const along = way < 0 ? line[1].clone().sub(end) : end.clone().sub(line[line.length - 2]);
      beam.add(cut(profile(0), 0.0006, [profile(0.003)]), FINISH.milled, aim(end.toArray(), along.toArray(), [1, 0, 0]));
    }
  }
  return beam;
}

function crossBeam(): BufferGeometry {
  const { y, z, to } = CAN;
  const beam = chambers(bent([[BEAM - 0.004, 0.72, z], [BEAM, 0.52, z], [BEAM + 0.012, 0, z], [BEAM, -0.52, z], [BEAM - 0.004, -0.72, z]], 0.12), 0.036, 0.1);
  for (const hand of HANDS) beam.add(cut(rounded(0.11, 0.142, 0.012), 0.006, HANDS.map((k) => circle(0.0045, 10, [0, k * 0.062])), 0.001), FINISH.milled, front(to + 0.003, hand * y, z));
  return beam.build();
}

/** The plate it is welded to lies at x = 0. */
const towingEye = () => new Solid()
  .add(cut(hull([...circle(0.034, 24, [0.05, 0]), [0.004, 0.034], [0.004, -0.034]]), 0.012, [circle(0.021, 24, [0.05, 0])], 0.003), FINISH.anodisedRed)
  .add(cut(rounded(0.046, 0.092, 0.008), 0.01, HANDS.map((k) => circle(0.0045, 12, [0, k * 0.0375])), 0.0015), FINISH.anodisedRed, aim([0.005, 0, 0], [1, 0, 0])).build();
const EYES: readonly { at: Spot; way: Hand; away: Spot; out: Spot }[] = [
  { at: [BEAM + 0.0268, 0.32, CAN.z], way: 1, away: [1.45, 0, 0], out: [0.95, 0, 0] }, { at: [-1.9952, -0.3, 0.352], way: -1, away: [-1.25, 0, 0], out: [-0.95, 0, 0] },
];

const REAR_JACK: Point = [-0.6, 0.7];

function rearSubframe(): BufferGeometry {
  const axle = HUBS[1].x;
  const { along, y, lower, upper } = PICKUPS[1];
  const [damperX, damperY, damperZ] = DAMPERS[1].top;
  const [toeX, foreX] = [axle - along, axle + along];
  // The turbines of some engines blow past in front of this.
  const post = foreX - 0.058;
  const node: Spot = [damperX, 0.3, 0.768];
  const { x: barX, y: barY } = ROLL_BARS[1];
  const mountX = GEARBOX_MOUNTS.x;
  const strut = (from: Spot, to: Spot, radius = 0.0125) => tubeOf(radius, from, to);
  const frame = weldment([
    ...twin([
      REAR_LOWER, REAR_MIDDLE, REAR_UPPER,
      strut([post, 0.248, 0.148], [post, 0.2504, 0.45]), strut([toeX, 0.235, 0.148], [toeX, 0.235, 0.45]), strut([post, 0.2504, 0.45], node), strut([toeX, 0.235, 0.45], node),
      strut([toeX, 0.235, 0.45], [-1.65, 0.3, 0.768]), strut([toeX, 0.235, 0.45], [-1.65, 0.235, 0.1859]),
      // Beside the engine, behind the oil tank.
      strut([-0.64, 0.4876, 0.7399], [-0.86, 0.475, 0.135], 0.0145), strut([-0.86, 0.475, 0.135], [-1.0, 0.476, 0.766], 0.0145),
      // Under the bearings of the anti-roll bar.
      strut([barX, barY, barShelf(1) - 0.014], [barX, 0.2487, 0.45], 0.009), strut([barX, barY, barShelf(1) - 0.014], [-1.155, 0.2717, 0.587], 0.009),
    ]),
    // Dips under the clutch housing.
    { points: [[-1.05, 0.2505, 0.148], [-1.05, 0.2, 0.108], [-1.05, -0.2, 0.108], [-1.05, -0.2505, 0.148]], radius: 0.0125, reach: 0.03 },
    strut(node, across(node, -1), 0.0145),
    // Between the feet of the gearbox, and low enough to pass under it.
    { points: [[mountX, 0.235, 0.1615], [mountX, 0.145, 0.1615], [mountX, 0.1, 0.143], [mountX, -0.1, 0.143], [mountX, -0.145, 0.1615], [mountX, -0.235, 0.1615]], radius: 0.0105, reach: 0.02 },
  ], FRAME);
  for (const flange of [...rearFlanges(), ...tailPlates()]) addFlange(frame, flange, flange.at[2] === 0.45 ? 0.0145 : 0.0175);
  for (const hand of HANDS) {
    addLugs(frame, foreX, [[y, lower]], circle(0.0195, 14, [0.25, 0.148]), hand);
    addLugs(frame, foreX, [[y, upper]], [[0.256, 0.468], [0.284, 0.468]], hand);
    frame.add(block(0.041, 0.028, 0.006), FRAME, place([foreX, hand * y, 0.4712]));
    addLugs(frame, toeX, [[y, lower], [TOE_LINK.y, TOE_LINK.z]], [[0.226, 0.15], [0.226, 0.27], [0.245, 0.15]], hand);
    addLugs(frame, toeX, [[y, upper]], circle(0.0185, 14, [0.235, 0.45]), hand, [[0.235, 0.45], 0.0145]);
    addLugs(frame, damperX, [[damperY, damperZ]], circle(0.0215, 14, [0.3, 0.768]), hand);
    addShelf(frame, 1, hand);
    // For engine and gearbox: a plate with a hole for the M12 bolt, on two webs.
    const pad = ({ x, y: at, z }: typeof ENGINE_MOUNTS, under: number, width: number, webs: readonly Point[]) => {
      const top = z - under;
      frame.add(cut(rounded(0.078, width, 0.01), 0.008, [circle(0.0065, 14)], 0.001), FRAME, place([x, hand * at, top - 0.004]));
      const web = hull([[at - width * 0.42, top - 0.008], [at + width * 0.45, top - 0.008], ...webs].map(([a, b]): Point => [hand * a, b]));
      for (const k of HANDS) frame.add(cut(web, 0.004, [], 0.0006), FRAME, front(x + k * 0.027));
    };
    pad(ENGINE_MOUNTS, 0.022, 0.078, circle(0.0165, 10, [0.475, 0.135]));
    pad(GEARBOX_MOUNTS, 0.0172, 0.07, [[0.15, 0.158], [0.2, 0.158]]);
    // Foot of the rear stay.
    frame.add(cut(rounded(0.11, 0.056, 0.012), 0.008, HANDS.map((k) => circle(0.0045, 12, [k * 0.041, 0])), 0.0008), FRAME, place([STAY.x, hand * STAY.y, STAY.z - 0.0042]));
    // The rear jack hangs on a sheet behind the oil tank.
    const sheet: Point[] = [[0.485, 0.75], [0.49, 0.135], [0.735, 0.19], [0.735, 0.56], [0.52, 0.752]];
    frame.add(cut(hull(sheet.map(([a, b]): Point => [hand * a, b])), 0.004, [rounded(0.13, 0.13, 0.03, [hand * 0.625, 0.27]), rounded(0.13, 0.13, 0.03, [hand * 0.625, 0.44]), circle(0.045, 22, [hand * 0.565, 0.6])], 0.0006),
      FRAME, front(-0.648));
    for (const z of [0.21, 0.5]) addClamp(frame, [REAR_JACK[0], hand * REAR_JACK[1], z], -0.645);
    // The rear wing stands on this.
    const top = WING_MOUNTS.z - 0.0165;
    frame.add(cut(rounded(0.158, 0.07, 0.01), 0.012, [-0.05, 0.05].map((x) => circle(0.0045, 12, [x, 0])), 0.0012), FINISH.milled, place([WING_MOUNTS.x, hand * WING_MOUNTS.y, top - 0.006]));
    // Its webs are welded to the tube and pass over the flange and the plate behind it.
    for (const k of [-0.0185, 0.0185]) {
      const web: Point[] = [[-0.066, top - 0.011], [-0.066, top - 0.015], [0.032, top - 0.0155], [0.032, 0.758], [0.1, 0.758], [0.074, top - 0.011]];
      frame.add(cut(web, 0.005, [circle(0.008, 16, [0.058, 0.788])], 0.0008), FRAME, side(hand * WING_MOUNTS.y + k, WING_MOUNTS.x));
    }
  }
  return frame.build();
}

/** Middle of the left tailpipe. */
const TAILPIPE: Point = [0.15, 0.53];
const TAIL_BOX = { from: TAIL_PLATE - 0.006, to: -1.965, z: 0.352 };
const TAIL_BOLTS: readonly Point[] = HANDS.flatMap((k): Point[] => [[k * 0.196, 0.05], [k * 0.196, -0.05], [k * 0.07, -0.082]]);

function tailPlate(): BufferGeometry {
  const outline = mirrored([[0, 0.72], [0.19, 0.735], [0.262, 0.804], [0.33, 0.804], [0.342, 0.79], [0.342, 0.7], [0.275, 0.42], [0.277, 0.172], [0.262, 0.154], [0, 0.154]]);
  const windows = HANDS.flatMap((hand) => [circle(0.086, 32, [hand * TAILPIPE[0], TAILPIPE[1]]), rounded(0.13, 0.055, 0.02, [hand * 0.085, 0.665])]);
  const screws = [...holesOf(tailPlates()), ...TAIL_BOLTS.map(([y, z]) => circle(0.0045, 10, [y, TAIL_BOX.z + z]))];
  const plate = new Solid().add(cut(outline, 0.012, [...windows, rounded(0.26, 0.045, 0.02, [0, 0.212]), rounded(0.28, 0.09, 0.025, [0, TAIL_BOX.z]), ...screws], 0.0012), FINISH.milled, front(TAIL_PLATE));
  for (const hand of HANDS) plate.add(tube(0.092, 0.086, -0.012, 0.012, 32), FINISH.milled, front(TAIL_PLATE, hand * TAILPIPE[0], TAILPIPE[1]));
  return plate.build();
}

function tailBox(): BufferGeometry {
  const { from, to, z } = TAIL_BOX;
  return chambers(bent([[-1.93, 0.6, z], [-1.98, 0.42, z], [-1.98, -0.42, z], [-1.93, -0.6, z]], 0.1), 0.03, 0.08)
    .add(horn([[from, 0.35, 0.128], [from - 0.02, 0.338, 0.118], [-1.83, 0.31, 0.108], [to, 0.27, 0.092]], 0.0045, z), FINISH.carbon)
    .add(cut(hull([...rounded(0.43, 0.14, 0.02), ...rounded(0.2, 0.2, 0.02)]), 0.006, [rounded(0.325, 0.108, 0.025), ...TAIL_BOLTS.map((point) => circle(0.0045, 10, point))], 0.001), FINISH.carbon, front(from - 0.003, 0, z)).build();
}

// Air jacks

const jackCylinder = () => new Solid()
  .add(turned([[0.0205, 0.115], [0.024, 0.115], [0.0255, 0.117], [0.0255, 0.545], [0.024, 0.549], [0, 0.549]], 28), { ...FINISH.black, rough: 0.3 })
  .add(turned([[0.0195, 0.112], [0.0275, 0.112], [0.0285, 0.114], [0.0285, 0.13], [0.0275, 0.132], [0.0255, 0.132]], 28), FINISH.anodisedBlue)
  .add(turned([[0.0255, 0.53], [0.0275, 0.53], [0.0285, 0.532], [0.0285, 0.553], [0.026, 0.556], [0, 0.556]], 28), FINISH.anodisedBlue)
  .add(cut(circle(0.0085, 6), 0.012), FINISH.anodisedRed, place([0, 0, 0.562])).add(rod(0.005, 0.565, 0.575, 12), FINISH.steel).build();

/** Its foot stands over the hole in the flat floor. */
const jackPiston = () => new Solid()
  .add(turned([[0, 0.084], [0.021, 0.084], [0.024, 0.087], [0.024, 0.096], [0.021, 0.1], [0.0185, 0.101]], 28), FINISH.steel)
  .add(turned([[0.0185, 0.1], [0.0185, 0.508], [0.0165, 0.51]], 28), FINISH.turned)
  .add(turned([[0.0165, 0.508], [0.0203, 0.508], [0.0203, 0.5145], [0.0185, 0.5145], [0.0185, 0.5185], [0.0203, 0.5185], [0.0203, 0.527], [0.0185, 0.527], [0.0185, 0.531], [0.0203, 0.531], [0.0203, 0.538], [0, 0.538]], 28), FINISH.milled)
  .add(tube(0.02045, 0.018, 0.5147, 0.5183, 24), FINISH.rubber).add(tube(0.02045, 0.018, 0.5272, 0.5308, 24), FINISH.rubber).build();

/** From the socket behind the left door to all three jacks. */
function airLines(): BufferGeometry {
  const lines = new Solid();
  const top = 0.576;
  const run = (...points: Spot[]) => lines.add(swept(bent(points, 0.035, 4), circle(0.0042, 7)), BLUE);
  const [left, right, middle]: Spot[] = [[REAR_JACK[0], REAR_JACK[1], top], [REAR_JACK[0], -REAR_JACK[1], top], [FRONT_JACK, 0, top]];
  run([-0.96, 0.9, 0.77], [-0.9, 0.78, 0.715], [-0.67, 0.62, 0.705], [-0.6, 0.7, 0.68], left);
  run([-0.67, 0.62, 0.705], [-0.668, 0.53, 0.68], [-0.668, 0.525, 0.097], [-0.668, -0.525, 0.097], [-0.668, -0.53, 0.6], [-0.655, -0.565, 0.605], [-0.63, -0.62, 0.64], [-0.6, -0.69, 0.66], right);
  run([-0.668, 0.525, 0.097], [-0.28, 0.525, 0.1], [-0.28, 0.12, 0.11], [-0.26, 0.06, 0.15], [1.0, 0.06, 0.15], [1.1, 0.225, 0.145], [1.68, 0.225, 0.145], [1.74, 0.16, 0.235], [1.825, 0.07, 0.235], [1.825, 0.045, 0.6], [FRONT_JACK - 0.01, 0, 0.625], middle);
  const fitting = (at: Spot, along: Spot) => lines.add(turned([[0.0045, -0.012], [0.0078, -0.01], [0.0078, 0.01], [0.0045, 0.012]], 12), FINISH.anodisedBlue, aim(at, along));
  for (const at of [left, right, middle]) fitting(plus(at, [0, 0, 0.006]), [0, 0, 1]);
  fitting([-0.67, 0.62, 0.705], [1, 0.6, 0]);
  fitting([-0.65, 0.525, 0.097], [1, 0, 0]);
  return lines.add(tube(0.011, 0.006, -0.012, 0.03, 16), FINISH.anodisedBlue, aim([-0.96, 0.9, 0.77], [-0.4, 0.75, 0.3])).build();
}

// Seat and harness, drawn around the driver

const SEAT = place([DRIVER.x, DRIVER.y, 0]);

/** The space the driver fills: legs, hips, back, shoulders, head. */
function hollowOfSeat(): Field {
  const leaning = (size: Spot, at: Spot, lean: number) => moved(box(size, 0.055), place(at, [0, lean, 0]));
  return join(0.045,
    leaning([0.3, 0.37, 0.29], [0.241, 0, 0.337], -0.2), leaning([0.36, 0.36, 0.26], [0.191, 0, 0.314], -0.3),
    leaning([0.4, 0.35, 0.4], [0.139, 0, 0.503], -0.34), leaning([0.4, 0.47, 0.17], [0.088, 0, 0.682], -0.22), leaning([0.42, 0.27, 0.28], [0.106, 0, 0.858], -0.03));
}
/** Everything in front of the rim, drawn in x and z. */
const OPENING: readonly Point[] = [
  [0.5, 0.222], [0.372, 0.235], [0.345, 0.27], [0.322, 0.325], [0.29, 0.338], [0.215, 0.37], [0.18, 0.46], [0.135, 0.58], [0.11, 0.66], [0.09, 0.715], [0.04, 0.745], [0.045, 0.77], [0.1, 0.8], [0.115, 0.85], [0.105, 0.915], [0.06, 0.95], [-0.03, 0.965], [-0.05, 1.1], [0.7, 1.1],
];

function seatShell(): BufferGeometry {
  const inner = hollowOfSeat();
  const slots = [
    ...HANDS.map((hand) => box([0.2, 0.066, 0.026], 0.008, [-0.1, hand * 0.082, 0.685])), ...HANDS.map((hand) => box([0.06, 0.1, 0.02], 0.006, [0.14, hand * 0.2, 0.255])),
    box([0.028, 0.1, 0.1], 0.008, [0.27, 0, 0.17]),
  ];
  const shell = sculpt(carve(0, grown(inner, 0.0085), inner, slab(OPENING, -0.4, 0.4, 0), ...slots), { finish: FINISH.carbon, cell: 0.0056, error: 0.0004 });
  return new Solid().put(shell).add(printed("FIA 8862", 0.014, 0.0004), WHITE, aim([-0.1165, 0.052, 0.86], [-1, 0, 0.03], [0, -1, 0])).build();
}

function seatPads(): BufferGeometry {
  const inner = hollowOfSeat();
  const cloth: Finish = { ...FOAM, colour: "#474c55" };
  const regions = join(0,
    slab([[0.05, 0.15], [0.395, 0.17], [0.4, 0.285], [0.2, 0.235], [0.07, 0.235]], -0.17, 0.17),
    slab([[-0.13, 0.33], [0.1, 0.33], [0.06, 0.45], [0.02, 0.655], [-0.13, 0.655]], -0.155, 0.155),
    slab([[-0.13, 0.78], [0.095, 0.79], [0.095, 0.915], [-0.13, 0.94]], -0.15, 0.15),
    ...HANDS.map((hand) => slab([[0, 0.62], [0.09, 0.62], [0.07, 0.7], [-0.02, 0.7]], hand > 0 ? 0.13 : -0.25, hand > 0 ? 0.25 : -0.13)));
  return sculpt(meet(carve(0, inner, grown(inner, -0.026)), regions), { finish: cloth, cell: 0.0056 });
}

/** An angle plate, bolted through the floor below and into the shell beside the hips. */
const seatRail = () => new Solid()
  .add(cut([[-0.19, FLOOR], [0.19, FLOOR], [0.19, FLOOR + 0.03], [0.165, 0.262], [0.115, 0.262], [0.07, 0.205], [-0.07, 0.205], [-0.115, 0.262], [-0.165, 0.262], [-0.19, FLOOR + 0.03]], 0.005,
    [...HANDS.flatMap((k) => [circle(0.0043, 12, [k * 0.14, 0.235]), circle(0.022, 20, [k * 0.115, 0.165])]), rounded(0.09, 0.035, 0.015, [0, 0.165])], 0.0008), FINISH.milled, side(0))
  .add(cut(rounded(0.38, 0.034, 0.003), 0.005, HANDS.map((k) => rounded(0.034, 0.009, 0.0044, [k * 0.15, 0.004])), 0.0008), FINISH.milled, place([0, 0.0145, FLOOR + 0.0025])).build();
/** Middle of the seat brackets. */
const RAIL = { x: DRIVER.x + 0.16, aside: 0.2005 };

const SHOULDER: readonly Spot[] = [[-0.156, 0.075, 0.682], [-0.12, 0.076, 0.69], [-0.075, 0.078, 0.692], [-0.052, 0.078, 0.672], [-0.036, 0.076, 0.62], [-0.004, 0.07, 0.51], [0.03, 0.058, 0.4], [0.07, 0.04, 0.315], [0.125, 0.024, 0.272], [0.168, 0.012, 0.262]];
const BUCKLE: Spot = [0.196, 0, 0.262];
/** What clicks into the buckle. */
const tongue = (length: number, width: number) => cut(rounded(length, width, 0.004), 0.004, [], 0.0008);

function shoulderBelts(): BufferGeometry {
  const belts = new Solid();
  for (const hand of HANDS) {
    const wrap = Array.from({ length: 15 }, (_, i): Spot => [HOOP - DRIVER.x + 0.0205 * Math.cos(1.2 + i * 0.36), hand * 0.075, HARNESS_BAR + 0.0205 * Math.sin(1.2 + i * 0.36)]);
    belts.add(strap(SHOULDER.map((point) => across(point, hand)), 0.05, [0, 1, 0], 34), WEBBING).add(strap(wrap, 0.05, [0, 1, 0], 18), WEBBING)
      .add(block(0.03, 0.044, 0.003, 0.0005), WHITE, aim([-0.02, hand * 0.0735, 0.566], [0.96, 0, 0.27], [-0.27, 0, 0.96]))
      .add(tongue(0.03, 0.036), FINISH.steel, aim([0.166, hand * 0.0125, 0.264], [0.1, 0, 1], [1, hand * -0.35, 0]));
  }
  return belts.build();
}

const LAP: readonly Spot[] = [[0.158, 0.214, 0.178], [0.153, 0.2145, 0.212], [0.146, 0.202, 0.25], [0.15, 0.17, 0.27], [0.165, 0.11, 0.268], [0.183, 0.05, 0.263]];
const CROTCH: readonly Spot[] = [[0.275, 0.03, 0.135], [0.275, 0.028, 0.18], [0.268, 0.026, 0.212], [0.25, 0.02, 0.236], [0.225, 0.012, 0.254]];

function lapBelts(): BufferGeometry {
  const belts = new Solid();
  for (const hand of HANDS) {
    belts.add(strap(LAP.map((point) => across(point, hand)), 0.045, [1, 0, 0], 22), WEBBING).add(strap(CROTCH.map((point) => across(point, hand)), 0.03, [0, 1, 0], 14), WEBBING)
      .add(tongue(0.03, 0.032), FINISH.steel, aim([0.186, hand * 0.044, 0.264], [0, 0, 1], [1, 0, 0])).add(tongue(0.05, 0.012), FINISH.steel, aim([0.16, hand * 0.215, 0.171], [0, 1, 0], [1, 0, 0]));
  }
  return belts.build();
}

function buckle(): BufferGeometry {
  const lock = new Solid()
    .add(turned([[0, -0.007], [0.029, -0.007], [0.031, -0.005], [0.031, 0.004], [0.029, 0.0065], [0.0235, 0.007], [0.0235, 0.005], [0, 0.005]], 32), FINISH.black)
    .add(turned([[0.0225, 0.005], [0.0225, 0.0085], [0.021, 0.01], [0, 0.0105]], 28), FINISH.anodisedRed)
    .add(cut(rounded(0.04, 0.009, 0.004), 0.007, [], 0.0015), FINISH.anodisedRed, place([0, 0, 0.0133], [0, 0, Math.PI / 4]));
  for (let i = 0; i < 6; i++) lock.add(block(0.014, 0.024, 0.0045, 0.0006), FINISH.steel, place([0, 0, -0.001], [0, 0, (i * Math.PI) / 3]).multiply(place([0.031, 0, 0])));
  return lock.build();
}

/** The strap runs over the middle bar; pulling its loose end shortens it. */
const adjuster = () => new Solid()
  .add(cut(rounded(0.046, 0.062, 0.005), 0.0026, HANDS.map((k) => rounded(0.011, 0.05, 0.002, [k * 0.0115, 0])), 0.0006), FINISH.steel, place([0, 0, 0.0035]))
  .add(rod(0.0042, -0.026, 0.026, 12), FINISH.black, place([0, 0, 0.006], [Math.PI / 2, 0, 0]))
  .add(strap([[-0.02, 0, 0.0075], [0, 0, 0.0112], [0.02, 0, 0.0065], [0.05, 0, 0.009], [0.068, 0, 0.0115]], 0.045, [0, 1, 0], 12), WEBBING).build();

const eyeBolt = () => new Solid()
  .add(swept(ellipse(place([0, 0, 0.021], [Math.PI / 2, 0, 0]), 0.0165, 0.0165, 20), circle(0.0048, 8), { closed: true }), FINISH.zinc)
  .add(turned([[0.0135, 0], [0.0135, 0.003], [0.0125, 0.005], [0.0055, 0.006]], 20), FINISH.zinc)
  .add(turned([[0, -0.024], [0.0055, -0.024], [0.0055, 0]], 12), { ...FINISH.zinc, pitch: 0.0015 }).build();

// Steering wheel, as the driver sees it: x to the right, y up, z towards the driver

const DOWN_COLUMN = vector(minus(COLUMN[1], COLUMN[0])).normalize().toArray();
const WHEEL = aim(COLUMN[0], minus([0, 0, 0], DOWN_COLUMN), [0, -1, 0]);
const FACE = 0.035;
/** Places words around a point. */
const centred = (words: string, height: number, x: number, y: number) => place([x - ((5.6 * words.length - 1.6) * height) / 12, y - height / 2, 0]);

function steeringWheel(): BufferGeometry {
  const grip = (hand: Hand, radius: number) => {
    const path: Spot[] = [[0.07, 0.078, 0.018], [0.112, 0.0815, 0.017], [0.139, 0.062, 0.016], [0.1445, 0.02, 0.016], [0.141, -0.025, 0.016], [0.128, -0.068, 0.017], [0.1, -0.081, 0.018], [0.07, -0.079, 0.018]];
    const line = flowing(path.map(([x, y, z]): Spot => [hand * x, y, z]), 22).map((point): Spot => point.toArray());
    return line.slice(1).map((end, i) => bar(line[i], end, radius));
  };
  const body = carve(0, join(0.012, box([0.186, 0.17, 0.03], 0.012, [0, -0.002, 0.02]), ...HANDS.map((hand) => join(0, ...grip(hand, 0.0125)))),
    box([0.4, 0.3, 0.05], 0, [0, 0, FACE + 0.025]), box([0.112, 0.066, 0.02], 0.003, [0, 0.026, FACE + 0.0055]));
  const covers = join(0, ...HANDS.map((hand) => meet(join(0, ...grip(hand, 0.0158)), box([0.09, 0.124, 0.06], 0.004, [hand * 0.147, -0.002, 0.016]))));
  const wheel = new Solid().put(sculpt(body, { finish: FINISH.carbon, cell: 0.0026 })).put(sculpt(covers, { finish: SUEDE, cell: 0.0028 }));
  for (const x of [0.086, -0.086]) for (const y of [0.074, -0.078]) wheel.add(screwHead(0.004), FINISH.black, place([x, y, FACE]));
  return wheel.build();
}
const screwHead = (radius: number) => turned([[radius, 0], [radius * 0.9, radius * 0.35], [radius * 0.45, radius * 0.4], [radius * 0.45, radius * 0.15], [0, radius * 0.15]], 12);

const LIGHTS = [GREEN, GREEN, GREEN, GREEN, YELLOW, YELLOW, YELLOW, RED, RED, RED, BLUE, BLUE];
type Words = readonly [words: string, height: number, x: number, y: number, finish: Finish];

function wheelDisplay(): BufferGeometry {
  const display = new Solid()
    .add(cut(rounded(0.111, 0.065, 0.004), 0.008, [], 0.0008), FINISH.plastic, place([0, 0.026, 0.0315])).add(cut(rounded(0.1, 0.05, 0.002), 0.0006), SCREEN, place([0, 0.0215, 0.0357]));
  const lines: readonly Words[] = [
    ["4", 0.026, -0.0085, 0.0095, WHITE], ["267", 0.0095, -0.045, 0.031, WHITE], ["KM/H", 0.0036, -0.045, 0.0245, GREEN], ["1.47.3", 0.0075, 0.0135, 0.0325, YELLOW], ["-0.21", 0.0065, 0.0135, 0.0205, GREEN],
    ["TC 4", 0.0052, -0.045, 0.0115, YELLOW], ["ABS 5", 0.0052, -0.045, 0.003, BLUE], ["FUEL 38", 0.0046, 0.0135, 0.0105, WHITE], ["OIL 104", 0.0046, 0.0135, 0.003, WHITE],
  ];
  for (const [words, height, x, y, finish] of lines) display.add(printed(words, height, 0.0002), finish, place([x, y, 0.0361]));
  LIGHTS.forEach((light, i) => display.add(turned([[0.0031, 0], [0.0031, 0.001], [0.0018, 0.0022], [0, 0.0025]], 10), light, place([(i - 5.5) * 0.0084, 0.0525, 0.0353])));
  return display.build();
}

const BUTTONS: readonly [label: string, x: number, y: number, finish: Finish][] = [
  ["PIT", -0.077, 0.05, RED], ["RADIO", -0.077, 0.022, GREEN], ["N", -0.077, -0.006, YELLOW], ["LAMPS", 0.077, 0.05, BLUE], ["DRINK", 0.077, 0.022, WHITE], ["OK", 0.077, -0.006, GREEN], ["PAGE", 0, -0.052, WHITE],
];
function buttons(): BufferGeometry {
  const set = new Solid();
  for (const [label, x, y, finish] of BUTTONS) {
    set.add(turned([[0.0092, 0], [0.0092, 0.0022], [0.0084, 0.003], [0.0068, 0.003], [0.0068, 0.0012]], 20), FINISH.black, place([x, y, FACE]))
      .add(turned([[0.0063, 0.001], [0.0063, 0.0046], [0.0054, 0.0055], [0, 0.0057]], 18), finish, place([x, y, FACE]))
      .add(printed(label, 0.0036, 0.0002), WHITE, centred(label, 0.0036, x, y - 0.0125).multiply(place([0, 0, FACE])));
  }
  return set.build();
}

/** A knob with the same twelve settings as in the drive tab; 0 is off. */
function dial(name: string, finish: Finish, setting: number): BufferGeometry {
  const angle = (step: number) => Math.PI * 1.25 - (step * Math.PI * 1.5) / 11;
  const knob = circle(1, 36).map(([x, y], i): Point => [x * (i % 3 ? 0.0118 : 0.0108), y * (i % 3 ? 0.0118 : 0.0108)]);
  const result = new Solid().add(turned([[0.0145, 0], [0.0145, 0.0012], [0.0125, 0.0018]], 24), FINISH.black)
    .add(cut(knob, 0.011, [], 0.0012), finish, place([0, 0, 0.0072]))
    .add(block(0.0125, 0.0024, 0.0008, 0.0002), WHITE, place([0, 0, 0.0129], [0, 0, angle(setting)]).multiply(place([0.0048, 0, 0])))
    .add(printed(name, 0.0045, 0.0002), WHITE, centred(name, 0.0045, 0, -0.0205));
  for (let step = 0; step < 12; step++) {
    result.add(printed(String(step), 0.0029, 0.0002), WHITE, centred(String(step), 0.0029, 0.0178 * Math.cos(angle(step)), 0.0178 * Math.sin(angle(step))));
  }
  return result.build();
}
const DIALS: readonly Spot[] = [[-0.048, -0.05, FACE], [0.048, -0.05, FACE]];

/** The right one; turned over it is the left one. */
const shiftPaddle = () => new Solid()
  .add(cut([[0.04, -0.016], [0.066, -0.024], [0.104, -0.03], [0.124, -0.012], [0.13, 0.02], [0.126, 0.044], [0.11, 0.054], [0.094, 0.05], [0.078, 0.028], [0.06, 0.018], [0.04, 0.016]], 0.003, [circle(0.006, 14, [0.082, 0])], 0.0007), FINISH.carbon)
  .add(block(0.022, 0.026, 0.009, 0.001), FINISH.black, place([0.047, 0, 0])).add(rod(0.0025, -0.016, 0.016, 10), FINISH.steel, place([0.041, 0, 0], [Math.PI / 2, 0, 0])).build();

const quickRelease = () => new Solid()
  .add(turned([[0.0137, -0.027], [0.0185, -0.027], [0.0195, -0.026], [0.0195, -0.022], [0.0185, -0.021], [0.0185, -0.002], [0.034, -0.002], [0.035, -0.001], [0.035, 0.004], [0.034, 0.005], [0.0137, 0.005], [0.0137, -0.027]], 32), FINISH.milled)
  .add(turned([[0.0188, -0.0205], [0.0265, -0.0205], [0.0275, -0.0195], [0.0275, -0.014], [0.0265, -0.013], [0.0225, -0.012], [0.0225, -0.006], [0.0188, -0.005], [0.0188, -0.0205]], 32), FINISH.anodisedRed)
  .add(turned([[0, 0.002], [0.0137, 0.002], [0.0137, 0.003], [0, 0.003]], 20), FINISH.black).build();
const WHEEL_SCREWS = circle(0.0268, 6, [0, 0], Math.PI / 6);

// Dashboard

function dashboard(): BufferGeometry {
  const outer = join(0.03, slab([[0.7, 0.69], [0.688, 0.782], [0.72, 0.8], [0.92, 0.756], [0.92, 0.69]], -0.465, 0.465, 0.018), slab([[0.69, 0.7], [0.648, 0.884], [0.7, 0.887], [0.92, 0.758], [0.92, 0.7]], DRIVER.y - 0.125, DRIVER.y + 0.095, 0.02));
  const inside = join(0.03, slab([[0.707, 0.6], [0.695, 0.78], [0.722, 0.794], [0.914, 0.751], [0.914, 0.6]], -0.459, 0.459, 0.012), slab([[0.6, 0.6], [0.6, 0.88], [0.698, 0.881], [0.916, 0.752], [0.916, 0.6]], DRIVER.y - 0.119, DRIVER.y + 0.089, 0.016));
  const dash = new Solid().put(sculpt(carve(0, outer, inside, box([1, 1.2, 0.1], 0, [0.8, 0, 0.672])), { finish: SUEDE, cell: 0.0048 }));
  // They blow at the windscreen.
  for (const y of [-0.3, -0.15, 0]) dash.add(block(0.018, 0.1, 0.004, 0.001), FINISH.plastic, place([0.84, y, 0.769], [0, 0.193, 0]));
  return dash.build();
}

/** Seen by the driver, like the steering wheel. */
const DISPLAY = aim([0.668, DRIVER.y, 0.822], [-1, 0, 0.16], [0, -1, 0]);
function dashDisplay(): BufferGeometry {
  const screen = new Solid().add(cut(rounded(0.176, 0.098, 0.008), 0.02, [], 0.002), FINISH.black, place([0, 0, -0.011])).add(cut(rounded(0.158, 0.078, 0.003), 0.0008), SCREEN, place([0, 0, -0.0008]));
  // Revs as a row of blocks, red at the end.
  for (let i = 0; i < 24; i++) screen.add(cut(flat(0.0048, 0.006 + 0.00025 * i), 0.0004), i > 20 ? RED : i > 16 ? YELLOW : GREEN, place([-0.0713 + i * 0.0062, 0.029, -0.0002]));
  const lines: readonly Words[] = [
    ["4", 0.034, -0.011, -0.014, WHITE], ["LAP 12", 0.0058, -0.074, 0.012, WHITE], ["1.46.982", 0.0085, -0.074, -0.001, YELLOW], ["P3", 0.0085, -0.074, -0.016, GREEN], ["WATER 88", 0.0052, 0.026, 0.012, WHITE],
    ["OIL 104", 0.0052, 0.026, 0.002, WHITE], ["BOX 9", 0.0052, 0.026, -0.008, WHITE], ["FUEL 38.4", 0.0052, 0.026, -0.018, BLUE], ["TYRES 1.92 1.93 1.90 1.91", 0.0042, -0.045, -0.032, WHITE],
  ];
  for (const [words, height, x, y, finish] of lines) screen.add(printed(words, height, 0.0002), finish, place([x, y, -0.0002]));
  return screen.add(turned([[0, -0.034], [0.0095, -0.034], [0.009, -0.02], [0, -0.02]], 14), FINISH.black, place([0.04, 0, 0]))
    .add(hosed([[0.04, 0, -0.03], [0.04, 0, -0.06], [0.04, -0.04, -0.1], [0.05, -0.07, -0.16]], 0.0045), FINISH.rubber).build();
}

/** Hangs from the tube across the car; the saddles of the column are screwed to it from below. Drawn along the column and up. */
function columnBracket(): BufferGeometry {
  const alongColumn = aim(COLUMN[0], DOWN_COLUMN);
  const hanger: Spot = [DASH_TUBE.points[0][0], COLUMN[0][1], DASH_TUBE.points[0][2]];
  const { x: height, z: far } = vector(hanger).applyMatrix4(alongColumn.clone().invert());
  const web = new Matrix4().makeBasis(new Vector3(0, 0, 1), new Vector3(1, 0, 0), new Vector3(0, 1, 0));
  const outline = hull([[0.155, 0.038], [0.505, 0.038], [0.505, 0.052], [0.155, 0.05], ...circle(0.0245, 24, [far, height])]);
  const bracket = new Solid();
  for (const k of HANDS) {
    const holes = [circle(0.0177, 22, [far, height]), circle(0.0165, 18, [far + 0.004, height - 0.053]), circle(0.0125, 16, [far - 0.05, 0.07]), circle(0.0085, 14, [far - 0.095, 0.062])];
    bracket.add(cut(outline, 0.004, holes, 0.0006), FINISH.milled, alongColumn.clone().multiply(place([0, k * 0.026, 0])).multiply(web));
  }
  return bracket.add(cut(rounded(0.35, 0.074, 0.006, [0.33, 0]), 0.005, [rounded(0.13, 0.036, 0.012, [0.325, 0]), ...[0.18, 0.47].flatMap((z) => HANDS.map((k) => circle(0.0029, 10, [z, k * 0.0315])))], 0.0008), FINISH.milled,
    alongColumn.clone().multiply(place([0.0405, 0, 0])).multiply(aim([0, 0, 0], [-1, 0, 0]))).add(tube(0.0245, 0.0177, -0.024, 0.024, 26), FINISH.milled, aim(hanger, [0, 1, 0])).build();
}

/** Turned towards the driver, right of the steering wheel. */
const PANEL = aim([0.648, 0.055, 0.728], [-0.92, 0.32, 0.22], [-0.3, -0.95, 0]);
const SWITCHES: readonly [label: string, x: number, y: number][] = [
  ["IGN", -0.085, 0.022], ["FUEL", -0.045, 0.022], ["FAN", -0.085, -0.03], ["LIGHT", -0.045, -0.03], ["RAIN", -0.005, -0.03], ["WIPER", 0.035, -0.03], ["DEMIST", 0.075, -0.03],
];
function switchPanel(): BufferGeometry {
  const panel = new Solid().add(cut(rounded(0.236, 0.112, 0.008), 0.004, [], 0.0008), FINISH.carbon, place([0, 0, -0.002])).add(cut(rounded(0.224, 0.1, 0.006), 0.03, [], 0.001), FINISH.plastic, place([0, 0, -0.0195]))
    // The start button.
    .add(turned([[0.0145, 0], [0.0145, 0.003], [0.013, 0.004], [0.0105, 0.004], [0.0105, 0.001]], 24), FINISH.milled, place([0, 0.024, 0]))
    .add(turned([[0.01, 0.001], [0.01, 0.0055], [0.0088, 0.0065], [0, 0.0062]], 22), GREEN, place([0, 0.024, 0]));
  for (const [words, x, y] of [...SWITCHES, ["START", 0, 0.024] as const]) panel.add(printed(words, 0.0042, 0.0002), WHITE, centred(words, 0.0042, x, y - 0.0195));
  for (const x of [0.108, -0.108]) for (const y of [0.046, -0.046]) panel.add(screwHead(0.0036), FINISH.black, place([x, y, 0]));
  for (const x of [-0.06, 0.06]) panel.add(block(0.018, 0.03, 0.05, 0.002), FINISH.milled, place([x, 0.03, -0.055]));
  return panel.build();
}

const toggle = () => new Solid().add(cut(circle(0.0068, 6), 0.0024, [], 0.0003), FINISH.steel, place([0, 0, 0.0012]))
  .add(turned([[0.0045, 0.002], [0.0045, 0.0055], [0.0036, 0.0065], [0.0022, 0.0065]], 12), FINISH.steel)
  .add(turned([[0.0013, 0], [0.0021, 0.012], [0.0024, 0.0165], [0.0012, 0.018], [0, 0.0182]], 10), FINISH.turned, place([0, 0, 0.004], [-0.38, 0, 0])).build();

/** Has to be lifted before the switch can be moved. */
const switchGuard = () => new Solid()
  .add(cut([[-0.018, 0], [-0.013, 0], [-0.013, 0.004], [-0.005, 0.018], [0.017, 0.0235], [0.0195, 0.026], [0.014, 0.029], [-0.008, 0.023], [-0.018, 0.006]], 0.0165, [], 0.0008), FINISH.anodisedRed, aim([0, 0, 0], [1, 0, 0], [0, 1, 0]))
  .add(rod(0.0022, -0.0105, 0.0105, 10), FINISH.steel, aim([0, -0.0155, 0.0035], [1, 0, 0])).build();

// Pedals

const PIVOT: Point = [0.805, 0.142];
const PEDALS = { clutch: 0.475, brake: 0.37, throttle: 0.27 };
/** Height at which the pedals push the master cylinders, and where these are screwed on. */
const PUSH = 0.198;
const CYLINDER_WALL = 0.8675;
const CYLINDERS = [PEDALS.brake + 0.026, PEDALS.brake - 0.026, PEDALS.clutch];
const PEDAL_BOLTS: readonly Point[] = [[0.65, 0.23], [0.65, 0.51], [0.95, 0.23], [0.95, 0.51], [0.8, 0.225], [0.8, 0.52]];

function pedalBox(): BufferGeometry {
  const slots = [0.45, 0.4, 0.34, 0.29].flatMap((y) => [rounded(0.09, 0.022, 0.0105, [0.7, y]), rounded(0.05, 0.022, 0.0105, [0.935, y])]);
  const base = new Solid().add(cut(rounded(0.35, 0.34, 0.014, [0.8, 0.37]), 0.009, [...slots, ...PEDAL_BOLTS.map((point) => rounded(0.022, 0.009, 0.0044, point))], 0.001), FINISH.milled, place([0, 0, FLOOR + 0.0045]));
  const upright = hull([[PIVOT[0] - 0.045, FLOOR + 0.007], [PIVOT[0] + 0.04, FLOOR + 0.007], ...circle(0.014, 20, PIVOT)]);
  for (const y of Object.values(PEDALS)) {
    base.add(rod(0.006, -0.024, 0.024, 16), FINISH.turned, aim([PIVOT[0], y, PIVOT[1]], [0, 1, 0]));
    for (const k of HANDS) base.add(cut(upright, 0.006, [], 0.0008), FINISH.milled, side(y + k * 0.0165)).add(cut(circle(0.009, 6), 0.006, [], 0.0006), FINISH.steel, aim([PIVOT[0], y + k * 0.0225, PIVOT[1]], [0, k, 0]));
  }
  // Wall for the master cylinders.
  const wall: Point[] = [[0.332, FLOOR + 0.007], [0.505, FLOOR + 0.007], [0.505, PUSH + 0.014], [0.495, PUSH + 0.024], [0.455, PUSH + 0.024], [0.44, PUSH], [0.42, PUSH + 0.024], [0.342, PUSH + 0.024], [0.332, PUSH + 0.014]];
  base.add(cut(wall, 0.01, CYLINDERS.map((y) => circle(0.0135, 20, [y, PUSH])), 0.001), FINISH.milled, front(CYLINDER_WALL - 0.005));
  for (const y of [0.337, 0.435, 0.5]) base.add(cut([[0.866, FLOOR + 0.007], [0.94, FLOOR + 0.007], [0.866, PUSH - 0.02]], 0.006, [], 0.0008), FINISH.milled, side(y));
  // Stop and travel sensor of the throttle.
  return base.add(block(0.02, 0.034, 0.06, 0.002), FINISH.milled, place([0.862, PEDALS.throttle, FLOOR + 0.039])).add(rod(0.0065, 0, 0.022, 14), FINISH.rubber, aim([0.852, PEDALS.throttle, FLOOR + 0.055], [-1, 0, 0]))
    .add(turned([[0.014, 0], [0.014, 0.014], [0.012, 0.016], [0, 0.016]], 20), FINISH.plastic, aim([PIVOT[0], PEDALS.throttle - 0.0255, PIVOT[1]], [0, -1, 0]))
    .add(hosed([[0.812, 0.236, 0.142], [0.83, 0.225, 0.14], [0.9, 0.225, 0.13], [0.975, 0.225, 0.2], [0.995, 0.225, 0.4]], 0.003), FINISH.rubber).build();
}

function pedal(kind: keyof typeof PEDALS): BufferGeometry {
  const y = PEDALS[kind];
  const [width, height, top] = kind === "throttle" ? [0.05, 0.13, 0.335] : kind === "brake" ? [0.085, 0.062, 0.345] : [0.055, 0.062, 0.345];
  const z = top - height / 2;
  const x = PIVOT[0] - 0.012 - (z - PIVOT[1]) * 0.1;
  const outline = [...hull([...circle(0.0135, 20, PIVOT), ...circle(0.015, 20, [PIVOT[0], PUSH])])].filter(([, up]) => up < PUSH + 0.002);
  // Up on the front side, down on the rear side.
  outline.sort((a, b) => Math.atan2(a[1] - 0.17, a[0] - PIVOT[0]) - Math.atan2(b[1] - 0.17, b[0] - PIVOT[0]));
  const lowest = outline.findIndex(([, up]) => up === Math.min(...outline.map((point) => point[1])));
  const loop = [...outline.slice(lowest), ...outline.slice(0, lowest)];
  const right = loop.filter(([a]) => a >= PIVOT[0] - 1e-9);
  const left = loop.filter(([a]) => a < PIVOT[0] - 1e-9);
  const arm = [...right, [x + 0.016, z + 0.01], [x + 0.002, z + 0.018], [x + 0.002, z - 0.022], ...left] as Point[];
  const pad = aim([x, y, z], [-1, 0, 0.2], [0, -1, 0]);
  const reach = (share: number): Point => [PIVOT[0] + (x + 0.008 - PIVOT[0]) * share, PUSH + 0.012 + (z - PUSH - 0.012) * share];
  const holes = kind === "throttle" ? [-0.041, -0.014, 0.014, 0.041].map((up) => rounded(0.028, 0.012, 0.0055, [0, up])) : HANDS.map((k) => circle(0.007, 16, [k * 0.3 * width, 0]));
  const result = new Solid()
    .add(cut(arm, 0.014, [circle(0.0062, 14, PIVOT), circle(0.0065, 14, reach(0.3)), circle(0.0055, 14, reach(0.62))], 0.0012), FINISH.milled, side(y))
    .add(cut(rounded(width, height, 0.008), 0.006, holes, 0.001), FINISH.milled, pad);
  // Teeth for wet soles.
  for (const up of kind === "throttle" ? [-0.42, -0.21, 0, 0.21, 0.42] : [-0.38, -0.2, 0.2, 0.38]) {
    for (const aside of [-0.4, -0.2, 0, 0.2, 0.4]) result.add(cut(circle(0.0018, 5), 0.0024), FINISH.milled, pad.clone().multiply(place([aside * width, up * height, 0.0036])));
  }
  if (kind === "brake") result.add(tube(0.0135, 0.0098, -0.0145, 0.0145, 22), FINISH.steel, aim([PIVOT[0], y, PUSH], [0, 1, 0]));
  return result.build();
}

/** One rod through the pedal pushes two cylinders. Turning it shifts the force between them. */
function balanceBar(): BufferGeometry {
  const [x, y] = [PIVOT[0], PEDALS.brake];
  const through = aim([x, y, PUSH], [0, 1, 0]);
  const result = new Solid().add(rod(0.0036, -0.055, 0.05, 14), { ...FINISH.steel, pitch: 0.0012 }, through)
    .add(turned([[0.004, -0.007], [0.0085, -0.005], [0.0097, 0], [0.0085, 0.005], [0.004, 0.007]], 20), FINISH.bronze, through);
  for (const k of HANDS) {
    result.add(rod(0.0085, -0.0085, 0.0085, 18), FINISH.zinc, through.clone().multiply(place([0, 0, k * 0.026]))).add(rod(0.0032, 0, 0.05, 10), FINISH.steel, aim([x, y + k * 0.026, PUSH], [1, 0, 0]));
  }
  // The cable to the knob on the dashboard.
  return result.add(hosed([[x, y - 0.05, PUSH], [x + 0.01, y - 0.062, PUSH + 0.004], [x + 0.045, y - 0.085, PUSH + 0.03], [x + 0.055, y - 0.17, PUSH + 0.11], [x + 0.04, y - 0.27, 0.45], [0.78, 0.07, 0.62], [0.72, 0.03, 0.7]], 0.0032, 30), FINISH.rubber)
    .add(cut(circle(0.0075, 6), 0.012, [], 0.0006), FINISH.anodisedRed, through.clone().multiply(place([0, 0, -0.053]))).build();
}

/** Points forward from the wall of the pedal box. */
const masterCylinder = () => new Solid()
  .add(turned([[0.0045, -0.02], [0.007, -0.019], [0.0075, -0.0145], [0.0095, -0.013], [0.0095, -0.0095], [0.0115, -0.008], [0.0125, 0.004]], 20), FINISH.rubber)
  .add(turned([[0.0128, -0.006], [0.0128, 0], [0.0165, 0], [0.0165, 0.01], [0.0142, 0.0115], [0.0142, 0.082], [0.0155, 0.0835], [0.0155, 0.094], [0.0125, 0.096], [0.0105, 0.104], [0, 0.104]], 24), { ...FINISH.black, metal: 0.6 })
  .add(tube(0.0148, 0.0142, 0.03, 0.05, 24), FINISH.anodisedBlue)
  .add(rod(0.0062, 0, 0.021, 14), FINISH.black, aim([0, 0, 0.066], [1, 0, 0])).add(cut(circle(0.008, 6), 0.008, [], 0.0006), FINISH.anodisedBlue, aim([0.0225, 0, 0.066], [1, 0, 0])).build();
const RESERVOIRS: readonly Spot[] = [[0.972, 0.47, 0.63], [0.972, 0.528, 0.63], [0.972, 0.586, 0.63]];

const reservoir = () => new Solid()
  .add(turned([[0, -0.034], [0.018, -0.034], [0.022, -0.03], [0.022, 0.02], [0.02, 0.022], [0, 0.022]], 24), painted("#d9d6c3", 0.35)).add(turned([[0.0225, -0.031], [0.0226, 0.004]], 24), painted("#c9a94f", 0.35))
  .add(cut(circle(1, 48).map(([x, y], i): Point => [x * (i % 2 ? 0.0245 : 0.0235), y * (i % 2 ? 0.0245 : 0.0235)]), 0.016, [], 0.0015), FINISH.plastic, place([0, 0, 0.028]))
  .add(turned([[0.0065, -0.046], [0.0065, -0.034]], 12), FINISH.plastic).add(block(0.004, 0.034, 0.03, 0.0006), FINISH.milled, place([0.0305, 0, -0.005]))
  .add(tube(0.0236, 0.022, -0.012, 0, 24), FINISH.milled).build();

function brakeLines(): BufferGeometry {
  const lines = new Solid();
  CYLINDERS.forEach((y, i) => {
    const [x, tankY, z] = RESERVOIRS[i];
    const inlet: Spot = [CYLINDER_WALL + 0.066, y, PUSH + 0.026];
    lines.add(hosed([[x, tankY, z - 0.036], [x, tankY, z - 0.09], [0.955 - 0.004 * i, tankY * 0.6 + y * 0.4, 0.42], [inlet[0], y, 0.3], [inlet[0], y, 0.255], inlet], 0.0078, 26), FINISH.rubber);
    for (const at of [[x, tankY, z - 0.042], plus(inlet, [0, 0, 0.012])] as Spot[]) lines.add(tube(0.0092, 0.0078, -0.004, 0.004, 14), FINISH.steel, place(at));
    // Out through the wall to the hydraulic unit.
    const outlet: Spot = [CYLINDER_WALL + 0.104, y, PUSH];
    const end: Spot = [TUB.front - WALL, 0.18 - 0.018 * i, 0.3];
    lines.add(turned([[0.0062, 0], [0.0062, 0.01], [0.0035, 0.012]], 12), FINISH.anodisedBlue, aim(outlet, [1, 0, 0]))
      .add(hosed([plus(outlet, [0.008, 0, 0]), plus(outlet, [0.02, 0, 0.006]), [0.99, y - 0.004, 0.24], [0.992, y - 0.03, 0.27], plus(end, [-0.018, 0.02, 0]), end], 0.0028, 26, 7), BRAID)
      .add(turned([[0.0075, 0], [0.0075, 0.012], [0.0032, 0.014]], 6), FINISH.anodisedBlue, aim(end, [-1, 0, 0]));
  });
  return lines.build();
}

/** From the third union in the front wall through the tunnel, along the right side of the rear subframe and up to the bell housing. */
function clutchLine(): BufferGeometry {
  const line = new Solid();
  const [x, y, z] = CLUTCH_LINE;
  const lane = -0.071;
  const points = bent([
    [TUB.front - 0.001, 0.144, 0.3], [1.036, 0.144, 0.3], [1.036, 0.144, 0.252], [1.036, lane, 0.252], [1.036, lane, 0.12], [-0.267, lane, 0.116],
    [-0.267, -0.447, 0.114], [-0.8, -0.447, 0.114], [-0.845, -0.4515, 0.138], [-0.89, -0.4515, 0.157], [-0.93, -0.42, 0.1705], [-0.983, -0.334, 0.172], [-1.003, -0.297, 0.203], [-1.045, -0.242, 0.212], [-1.052, -0.236, 0.25],
    [-1.052, -0.236, 0.37], [-1.038, -0.19, z], [x + 0.022, y, z], [x + 0.005, y, z],
  ], 0.018, 4);
  line.add(swept(points, circle(0.003, 8)), FINISH.milled);
  for (const share of [0.12, 0.3, 0.47, 0.6, 0.72, 0.86]) {
    const i = Math.round(share * (points.length - 2));
    line.add(tube(0.0044, 0.0029, -0.004, 0.004, 12), FINISH.plastic, aim(points[i].clone().lerp(points[i + 1], 0.5).toArray(), points[i + 1].clone().sub(points[i]).toArray()));
  }
  return line.add(cut(circle(0.0068, 6), 0.009, [], 0.0006), FINISH.anodisedBlue, aim([TUB.front + 0.0045, 0.144, 0.3], [1, 0, 0])).add(cut(circle(0.0066, 6), 0.009, [], 0.0006), FINISH.anodisedBlue, aim([x + 0.0078, y, z], [1, 0, 0])).build();
}

function footPlate(): BufferGeometry {
  const holes = Array.from({ length: 21 }, (_, i): Point => [0.42 + 0.036 * (i % 3), 0.205 + 0.055 * Math.floor(i / 3)]);
  const plate = new Solid().add(cut(rounded(0.13, 0.42, 0.014, [0.455, 0.37]), 0.003, holes.map((point) => circle(0.0095, 12, point)), 0.0006), FINISH.milled, place([0, 0, FLOOR + 0.0195]))
    // Heel stop.
    .add(cut([[0.514, FLOOR + 0.018], [0.518, FLOOR + 0.018], [0.518, FLOOR + 0.046], [0.514, FLOOR + 0.046]], 0.4, [], 0.0006), FINISH.milled, side(0.37));
  for (const y of [0.17, 0.57]) for (const x of [0.4, 0.51]) plate.add(rod(0.006, FLOOR, FLOOR + 0.018, 10), FINISH.milled, place([x, y, 0]));
  return plate.build();
}

// Safety and comfort

const BOTTLE: Spot = [0.13, -0.205, 0.206];
function extinguisher(): BufferGeometry {
  const lying = aim(BOTTLE, [1, 0, 0]);
  const gauge = lying.clone().multiply(place([0, 0.018, 0.355], [-Math.PI / 2, 0, 0]));
  const bottle = new Solid()
    .add(turned([[0, 0], [0.03, 0.001], [0.05, 0.008], [0.061, 0.022], [0.064, 0.04], [0.064, 0.29], [0.061, 0.308], [0.05, 0.322], [0.03, 0.33], [0.016, 0.332], [0.016, 0.345]], 32), painted("#c0161c", 0.28), lying)
    .add(turned([[0.0645, 0.11], [0.0645, 0.24]], 32), WHITE, lying)
    .add(turned([[0.014, 0.34], [0.02, 0.341], [0.02, 0.368], [0.014, 0.37], [0.012, 0.37], [0.012, 0.392], [0.01, 0.395], [0, 0.395]], 24), FINISH.milled, lying)
    .add(rod(0.0055, 0.018, 0.034, 12), FINISH.anodisedRed, lying.clone().multiply(aim([0, 0, 0.355], [1, 0, 0]))).add(tube(0.012, 0.01, 0, 0.012, 18), FINISH.steel, gauge).add(rod(0.01, 0, 0.0095, 16), WHITE, gauge);
  // Letters that lie on the round side, read from the right door.
  const words = printed("FIRE", 0.022, 0.0004);
  const letters = words.getAttribute("position");
  for (let i = 0; i < letters.count; i++) {
    const angle = (letters.getY(i) - 0.011) / 0.0646 + 0.75;
    letters.setXYZ(i, 0.14 + letters.getX(i), -0.0656 * Math.cos(angle), 0.0656 * Math.sin(angle));
  }
  words.computeVertexNormals();
  bottle.add(words, RED, place(BOTTLE));
  // Two steel bands on a cradle.
  for (const x of [0.07, 0.275]) {
    bottle.add(tube(0.0662, 0.0642, x - 0.011, x + 0.011, 32), FINISH.steel, lying).add(block(0.022, 0.13, 0.026, 0.002), FINISH.milled, place([BOTTLE[0] + x, BOTTLE[1], FLOOR + 0.0135]))
      .add(block(0.022, 0.018, 0.012, 0.001), FINISH.steel, place(plus(BOTTLE, [x, -0.052, 0.046]))).put(bolt(6, 16), place(plus(BOTTLE, [x, -0.052, 0.052])));
  }
  return bottle.build();
}

/** The nozzles: two for the driver, one that looks through the wall at the engine. */
const NOZZLES: readonly { at: Spot; way: Spot }[] = [
  { at: [0.6, 0.165, 0.66], way: [-0.8, 0.45, -0.3] }, { at: [0.6, 0.6, 0.62], way: [-0.8, -0.5, -0.4] }, { at: [-0.247, ...NOZZLE_HOLE], way: [-1, 0, -0.25] },
];
function nozzlePipes(): BufferGeometry {
  const pipes = new Solid();
  const start = plus(BOTTLE, [0.355, 0, 0.035]);
  const [branch, tee]: Spot[] = [[0.52, -0.135, 0.33], [0.8, 0.028, 0.665]];
  const run = (...points: Spot[]) => pipes.add(swept(bent(points, 0.03, 4), circle(0.004, 9)), FINISH.milled);
  run(start, plus(start, [0, 0, 0.07]), branch, [0.88, -0.135, 0.33], [0.905, -0.1, 0.62], [0.865, -0.02, 0.665], tee, [0.7, 0.13, 0.665], NOZZLES[0].at);
  run(tee, [0.94, 0.08, 0.705], [0.94, 0.5, 0.705], [0.85, 0.55, 0.685], [0.74, 0.61, 0.655], NOZZLES[1].at);
  run(branch, [-0.06, -0.135, 0.335], [-0.112, -0.2, 0.6], [-0.112, -0.34, 0.735], NOZZLES[2].at);
  for (const { at, way } of NOZZLES) {
    pipes.add(turned([[0.006, -0.012], [0.0085, -0.011], [0.0085, 0.004], [0.0105, 0.006], [0.0105, 0.016], [0.0085, 0.0175], [0.0035, 0.0175], [0.0035, 0.012], [0, 0.012]], 16), FINISH.anodisedRed, aim(at, way));
  }
  for (const [at, along] of [[start, [0, 0, 1]], [branch, [1, 0, 0]], [tee, [1, 0, 0]]] as [Spot, Spot][]) pipes.add(rod(0.0075, -0.009, 0.009, 12), FINISH.anodisedBlue, aim(at, along));
  return pipes.build();
}

/** Sits in the panel beside the switches; its cable goes to the valve of the bottle. */
const HANDLE = PANEL.clone().multiply(place([0.072, 0.026, 0]));
const pullHandle = () => new Solid()
  .add(turned([[0.013, 0], [0.013, 0.004], [0.0075, 0.006], [0.0075, 0.012], [0.003, 0.012]], 20), FINISH.milled).add(rod(0.0028, 0.01, 0.026, 10), FINISH.steel)
  .add(cut(rounded(0.052, 0.013, 0.006), 0.012, [], 0.0025), RED, place([0, 0, 0.03])).add(printed("PULL", 0.0062, 0.0002), WHITE, centred("PULL", 0.0062, 0, 0).multiply(place([0, 0, 0.036]))).build();

/** Corners of the net: rear bottom, front bottom, front top, rear top. */
const NET_AT: readonly Spot[] = [[-0.065, 0.7, 0.735], [0.56, 0.665, 0.725], [0.46, 0.535, 0.915], [-0.065, 0.56, 1.01]];
const OUT_OF_NET: Spot = [0, 0.9, 0.4];
function windowNet(): BufferGeometry {
  const net = new Solid();
  const at = (s: number, t: number, off = 0): Spot => plus(between(between(NET_AT[0], NET_AT[1], s), between(NET_AT[3], NET_AT[2], s), t), OUT_OF_NET, off);
  const weave = (points: readonly Spot[], aside: Spot) => net.add(swept(points.map(vector), flat(0.018, 0.0018), { aside, sharp: true }), NET);
  const [columns, rows] = [9, 6];
  /** Over one, under the next. */
  const wave = (step: number, line: number) => (step % 2 ? 0 : (((step / 2 + line) % 2) - 0.5) * 0.0036);
  for (let i = 0; i <= columns; i++) weave(Array.from({ length: 2 * rows + 1 }, (_, k) => at(0.015 + (0.97 * i) / columns, k / (2 * rows), wave(k, i))), [1, 0, 0]);
  for (let j = 0; j <= rows; j++) weave(Array.from({ length: 2 * columns + 1 }, (_, k) => at(k / (2 * columns), 0.02 + (0.96 * j) / rows, -wave(k, j))), [0, -0.45, 0.9]);
  // Rods along both edges; the upper one snaps out with a button.
  for (const t of [-0.012, 1.012]) net.add(swept([at(-0.035, t), at(1.035, t)].map(vector), circle(0.0055, 10)), FINISH.steel);
  const lock = aim(at(1.02, 1.01), minus([0, 0, 0], OUT_OF_NET), [1, 0, 0]);
  return net.add(cut(rounded(0.036, 0.026, 0.004), 0.012, [], 0.0015), FINISH.black, lock).add(rod(0.008, 0.004, 0.009, 14), RED, lock).build();
}

const HELMET: Spot = [0.06, 0.24, 0.99];
function helmetHose(): BufferGeometry {
  const line = flowing([[-0.092, 0.06, 0.845], [-0.075, 0.062, 0.885], [-0.02, 0.08, 0.95], [0.01, 0.13, 0.985], [0.045, 0.19, 0.995], HELMET], 110);
  const way = line[line.length - 1].clone().sub(line[line.length - 6]).toArray();
  return new Solid().add(swept(line, circle(0.0155, 9), { swell: (i) => (i % 4 < 2 ? 1 : 0.86) }), painted("#26282c", 0.6))
    .add(turned([[0.0125, -0.012], [0.0172, -0.012], [0.0172, 0.008], [0.0145, 0.012], [0.0135, 0.026], [0.011, 0.026], [0.011, -0.01]], 20), FINISH.anodisedBlue, aim(HELMET, way))
    // Fan and filter, strapped to the cage.
    .add(cut(rounded(0.1, 0.1, 0.02), 0.042, [], 0.003), FINISH.plastic, aim([-0.098, 0.06, 0.785], [1, 0, 0], [0, 1, 0])).add(rod(0.0175, 0, 0.026, 18), FINISH.plastic, place([-0.094, 0.06, 0.825]))
    .add(turned([[0.036, 0], [0.036, 0.003], [0.03, 0.004], [0.028, 0.0015], [0.012, 0.0015], [0.01, 0.004], [0, 0.0045]], 24), FINISH.black, aim([-0.0772, 0.06, 0.778], [1, 0, 0])).build();
}

const DRINK: Spot = [0.05, 0, 0.302];
function drinkBottle(): BufferGeometry {
  const bottle = new Solid()
    .add(turned([[0, 0], [0.03, 0], [0.034, 0.004], [0.034, 0.06], [0.031, 0.068], [0.031, 0.082], [0.034, 0.09], [0.034, 0.145], [0.028, 0.16], [0.02, 0.165]], 28), painted("#d7dde3", 0.25))
    .add(turned([[0.022, 0.162], [0.0225, 0.164], [0.0225, 0.182], [0.02, 0.185], [0.006, 0.187], [0.006, 0.196], [0, 0.196]], 24), FINISH.anodisedRed)
    .add(hosed([[0, 0, 0.19], [0, 0.002, 0.22], [-0.01, 0.03, 0.25], [-0.02, 0.09, 0.3], [-0.01, 0.12, 0.42], [0.05, 0.17, 0.48], [0.11, 0.22, 0.5]], 0.0035, 34, 7), painted("#5fa8d8", 0.3))
    .add(rod(0.0042, 0, 0.03, 10), FINISH.plastic, aim([0.11, 0.22, 0.5], [0.8, 0.6, 0.1]))
    .add(tube(0.0375, 0.0345, 0, 0.008, 28), FINISH.steel).add(tube(0.0375, 0.0345, 0.092, 0.104, 28), FINISH.steel);
  for (const angle of [0.5, 2.6, 4.7]) bottle.add(block(0.0025, 0.014, 0.1, 0.0005), FINISH.steel, place([0.0365 * Math.cos(angle), 0.0365 * Math.sin(angle), 0.052], [0, 0, angle]));
  return bottle.build();
}

const MIRROR: Spot = [0.267, 0.02, 0.947];
function insideMirror(): BufferGeometry {
  const line = Array.from({ length: 13 }, (_, i) => new Vector3(-0.02 * (1 - ((i - 6) / 6) ** 2), 0.17 - (0.34 * i) / 12, 0));
  const glass = line.map((point) => point.clone().add(new Vector3(-0.0118, 0, 0)));
  return new Solid().add(swept(line, rounded(0.024, 0.062, 0.01), { aside: [1, 0, 0] }), FINISH.carbon).add(swept(glass, rounded(0.002, 0.052, 0.0009), { aside: [1, 0, 0] }), painted("#dfe6ec", 0.04, 1))
    .add(rod(0.0055, 0, 0.07, 12), FINISH.black, aim([0, 0, 0], [0.45, 0, 1])).add(tube(0.0235, 0.0176, -0.012, 0.012, 22), FINISH.black, aim([0.033, 0, 0.073], [0, 1, 0])).build();
}

// All of it

/** Ways out of the car: the cage rises, the ends leave forwards and backwards, the furniture goes to the left. */
const RISE: Spot = [0, 0, 1];
const NOSE: Spot = [0.42, 0, 0];
const REAR: Spot = [-0.5, 0, 0];
const LEFT: Spot = [0, 1.35, 0];
/** When the whole car comes apart. */
const THROUGH_ROOF: Spot = [0, 0, 1.08];
const NOSE_OUT: Spot = [0.95, 0, 0];
const TAIL_OUT: Spot = [-0.95, 0, 0];

export function chassis(): System {
  const parts: Part[] = [];
  type Text = readonly [name: string, spec: string, job: string];
  const add = (group: string, [name, spec, job]: Text, shape: () => BufferGeometry, places: readonly Place[], more: Partial<Part> = {}) => { parts.push({ group, name, spec, job, shape, places, ...more }); };
  const flangeBolts = (list: readonly Flange[], away: Spot) => list.flatMap(({ at: [x, y, z], way }) =>
    FLANGE_BOLTS.map(([a, b]) => spot(aim([x + way * 0.008, y + a, z + b], [way, 0, 0]), plus(away, [way * 0.11, 0, 0]))));

  add("Tub", ["Carbon tub", "Carbon over aluminium honeycomb, 72 kg", "Everything is bolted to it, and the driver sits in it. It bends less than a millimetre in a hard corner."], tub, here([0, 0, 0]));
  add("Tub", ["Upper firewall", "Aluminium sheet, 1.6 mm", "Keeps fire, fumes and noise of the engine away from the driver."], upperWall, here([-0.3, 0, 0.62]));
  add("Tub", ["Heat shield", "Gold-coated foil", "Gold throws most of the radiated heat back. Without it the driver would sit against an oven."], heatShield, here([-0.3, 0, 0]));
  add("Tub", ["Blind rivet", "4 mm, aluminium", "Set from one side with a pulling tool, for sheets that carry little load."], rivet, rivets());

  const cage = "Roll cage";
  add(cage, ["Main hoop", "25CrMo4 tube, 45 × 2.5 mm", "Bent from one piece. Behind the seats it carries a cross of struts and the bar for the shoulder belts."], () => hoop([MAIN, ...BACK], CAGE_FEET[0]), here(RISE));
  add(cage, ["Front hoops with roof cross", "25CrMo4 tube, 38 × 2.5 mm", "Follow the windscreen down to the sills. The cross keeps the roof square when the car lands on one corner."], () => hoop([...FRONT_HOOPS, HEADER, DASH_TUBE, ...ROOF], CAGE_FEET[1], [MAIN]), here(plus(RISE, [0.3, 0, 0])));
  for (const hand of HANDS) {
    add(cage, [hand > 0 ? "Left door cross" : "Right door cross", "25CrMo4 tube, 38 × 2.5 mm", "Stops another car from coming through the door. It also carries the hinges and the striker of the latch."], () => doorCross(hand), here(plus(RISE, [0.13, hand * 0.3, 0])));
  }
  add(cage, ["Rear stays", "25CrMo4 tube, 38 × 2.5 mm", "Prop the main hoop against the rear subframe."], rearStays, here(plus(RISE, [-0.32, 0, 0])));
  add(cage, ["Gusset", "Steel sheet, 2.5 mm", "Spreads the load of a corner over a longer weld. The hole saves weight where the sheet does no work."], gusset, GUSSETS.flatMap(([at, a, b]) => HANDS.map((hand) => {
    const [x, y] = [a, b].map((way) => vector(across(way, hand)).normalize());
    const inwards = x.clone().add(y).toArray();
    return spot(new Matrix4().makeBasis(x, y, x.clone().cross(y)).setPosition(...across(at, hand)), plus(plus(RISE, [at[0] > 0 ? 0.3 : 0, 0, 0]), inwards, 0.12));
  })));
  const feet = CAGE_FEET.flatMap((at) => HANDS.map((hand) => across(at, hand)));
  add(cage, ["Cage foot bolt", "M10 × 40, class 12.9", "Four per foot of the cage, screwed into aluminium blocks inside the sill."], plain(10, 40), feet.flatMap((at) => FOOT_BOLTS.map(([x, y]) => spot(place(plus(at, [x, y, 0.008])), [at[0] > 0 ? 0.3 : 0, 0, 1.12]))));
  add(cage, ["Cage padding", "Fire-resistant foam, 17 mm", "Required wherever the driver's helmet or knees can reach a tube."], cagePadding, here(plus(RISE, [0, 0.3, 0.4])));

  const nose = "Front structure";
  add(nose, ["Front subframe", "Welded steel tube, 29 × 1.5 mm", "Holds suspension, steering rack and fuel cell. After a crash it is changed as a whole."], frontSubframe, here(NOSE));
  add(nose, ["Front cross plate", "7075 aluminium, milled, 12 mm", "Ties the ends of the subframe together and carries both crash cans and the front jack."], crossPlate, here(plus(NOSE, [0.26, 0, 0]), NOSE_OUT));
  add(nose, ["Crash can", "Carbon, 4.5 mm wall", "Shatters from front to rear and uses up the force of a crash, so that the driver is slowed gently."], crashCan, HANDS.map((hand) => spot(place([CAN.from, hand * CAN.y, CAN.z]), plus(NOSE, [0.5, 0, 0]), NOSE_OUT)));
  add(nose, ["Front cross beam", "Aluminium, two chambers", "Makes both cans work together when only one side of the car hits something."], crossBeam, here(plus(NOSE, [0.75, 0, 0]), NOSE_OUT));
  add(nose, ["Towing eye", "Billet aluminium, red by the rules", "Marshals must find it at a glance. The whole car can be pulled by it."], towingEye, EYES.map(({ at, way, away, out }) => spot(place(at, [0, 0, way > 0 ? 0 : Math.PI]), away, out)));
  add(nose, ["Crash structure bolt", "M8 × 25, class 10.9", "Crash cans, tail and towing eyes come off with these, so the crew can swap them in the pits."], plain(8, 25), [
    ...HANDS.flatMap((hand) => CAN_BOLTS.map(([y, z]) => spot(aim([CAN.from + 0.006, hand * CAN.y + y, CAN.z + z], [1, 0, 0]), plus(NOSE, [0.6, 0, 0]), NOSE_OUT))),
    ...HANDS.flatMap((hand) => HANDS.map((k) => spot(aim([CAN.to + 0.006, hand * CAN.y, CAN.z + k * 0.062], [1, 0, 0]), plus(NOSE, [0.87, 0, 0]), NOSE_OUT))),
    ...EYES.flatMap(({ at, way, away, out }) => HANDS.map((k) => spot(aim(plus(at, [way * 0.01, k * 0.0375, 0]), [way, 0, 0]), plus(away, [way * 0.12, 0, 0]), out))),
    ...TAIL_BOLTS.map(([y, z]) => spot(aim([TAIL_BOX.from - 0.006, y, TAIL_BOX.z + z], [-1, 0, 0]), plus(REAR, [-0.6, 0, 0]), TAIL_OUT)),
  ]);

  const rear = "Rear structure";
  add(rear, ["Rear subframe", "Welded steel tube, 35 × 2 mm", "Carries engine, gearbox, rear suspension and the wing. The engine is lifted out between its tubes."], rearSubframe, here(REAR));
  add(rear, ["Rear cross plate", "7075 aluminium, milled, 12 mm", "Closes the frame behind the gearbox. The tailpipes pass through the two round openings."], tailPlate, here(plus(REAR, [-0.24, 0, 0])));
  add(rear, ["Rear crash structure", "Carbon box, aluminium beam", "The same idea as in front: it crumbles so that the gearbox and the cockpit stay whole."], tailBox, here(plus(REAR, [-0.5, 0, 0]), TAIL_OUT));
  add(rear, ["Subframe bolt", "M10 × 30, class 12.9", "Three at each end of every tube. Without them both ends of the car roll away from the tub."], plain(10, 30), [
    ...flangeBolts(frontFlanges(), NOSE), ...flangeBolts(nosePlates(), NOSE), ...flangeBolts(rearFlanges(), REAR), ...flangeBolts(tailPlates(), REAR),
    ...HANDS.flatMap((hand) => HANDS.map((k) => spot(place([STAY.x + k * 0.041, hand * STAY.y, STAY.z + 0.008]), plus(RISE, [-0.32, 0, 0.1])))),
  ]);

  const jacks: { at: Spot; away: Spot; out?: Spot }[] = [{ at: [FRONT_JACK, 0, 0], away: plus(NOSE, [0.26, 0, 0]), out: NOSE_OUT }, ...HANDS.map((hand) => ({ at: [REAR_JACK[0], hand * REAR_JACK[1], 0] as Spot, away: plus(REAR, [0, hand * 0.3, 0]) }))];
  add("Air jacks", ["Jack cylinder", "Aluminium, 51 mm", "Compressed air at 30 bar lifts the car in about a second."], jackCylinder, jacks.map(({ at, away, out }) => spot(place(at), plus(away, [0, 0, 0.55]), out)), { casing: true });
  add("Air jacks", ["Jack piston", "Hard-chromed tube, 37 mm", "Shoots down through the floor and carries a third of the car. A spring pulls it back."], jackPiston, jacks.map(({ at, away, out }) => spot(place(at), away, out)));
  add("Air jacks", ["Air line", "Nylon, 8 mm", "Leads from the socket behind the door to all three jacks, so that they lift together."], airLines, here([-0.05, 0, -0.25]));

  // The seat and everything around it.
  const seat = plus(LEFT, [-0.75, 0, 0.1]);
  const seatPart = (group: string, text: Text, shape: () => BufferGeometry, away: Spot) => add(group, text, shape, [spot(SEAT, away, THROUGH_ROOF)]);
  seatPart("Seat", ["Seat shell", "Carbon and aramid, 6 kg", "Wraps around hips, shoulders and helmet. In a crash from the side the wings hold the head."], seatShell, seat);
  seatPart("Seat", ["Seat pads", "Foam, moulded to the driver", "Each driver of the team has his own set. It is swapped together with the driver."], seatPads, plus(seat, [0.55, 0, -0.04]));
  add("Seat", ["Seat bracket", "Aluminium, 5 mm", "Bolts the seat to the floor. The seat does not slide; the pedals are moved instead."], seatRail,
    HANDS.map((hand) => spot(place([RAIL.x, DRIVER.y + hand * RAIL.aside, 0], [0, 0, hand > 0 ? 0 : Math.PI]), plus(seat, [0, hand * 0.16, -0.08]), THROUGH_ROOF)));
  add("Seat", ["Seat bolt", "M8 × 20", "Four go into the shell, four into the floor. In a crash they hold twenty times the weight of the driver."], bolted(8, 20), HANDS.flatMap((hand) => HANDS.flatMap((k) => [
    spot(aim([RAIL.x + k * 0.14, DRIVER.y + hand * (RAIL.aside + 0.0025), 0.235], [0, hand, 0]), plus(seat, [0, hand * 0.24, -0.08]), THROUGH_ROOF),
    spot(place([RAIL.x + k * 0.15, DRIVER.y + hand * (RAIL.aside + 0.0185), FLOOR + 0.005]), plus(seat, [0, hand * 0.16, 0.06]), THROUGH_ROOF),
  ])));

  const harness = plus(seat, [0.55, 0, 0.72]);
  const onSeat = (at: Matrix4, away: Spot) => spot(SEAT.clone().multiply(at), plus(harness, away), THROUGH_ROOF);
  seatPart("Harness", ["Shoulder belts", "Polyester webbing, 50 mm", "Go around the bar of the cage, level with the shoulders: any lower and they would press on the spine."], shoulderBelts, harness);
  seatPart("Harness", ["Lap and crotch belts", "Polyester webbing, 45 and 30 mm", "Hold the driver by the hips. The crotch belts keep the lap belt from sliding up to the stomach."], lapBelts, plus(harness, [0, 0, -0.18]));
  add("Harness", ["Buckle", "Aluminium, quarter turn", "One turn frees all six belts at once, because the driver has to be out of the car in seven seconds."], buckle, [onSeat(aim(BUCKLE, [-0.22, 0, 1], [0, -1, 0]), [0.16, 0, -0.02])]);
  add("Harness", ["Belt adjuster", "Steel, three bars", "Pull the loose end and the belt gets shorter; lift the slide and it lets go."], adjuster, HANDS.flatMap((hand) => [
    onSeat(aim([0.012, hand * 0.065, 0.462], [0.955, 0, 0.297], [0.29, hand * -0.1, -0.95]), [0.1, 0, 0]), onSeat(aim([0.158, hand * 0.14, 0.2715], [0.05, 0, 1], [0.22, -hand, 0]), [0, 0, -0.1]),
  ]));
  add("Harness", ["Eye bolt", "7/16 inch, forged", "Screwed into steel plates in the tub. The clips of the belts hang in them."], eyeBolt, HANDS.flatMap((hand) => [
    onSeat(place([0.16, hand * 0.215, FLOOR + 0.005]), [0, hand * 0.05, -0.26]), onSeat(place([0.275, hand * 0.03, FLOOR - 0.001]), [0.05, 0, -0.26]),
  ]));

  const wheel = "Steering wheel";
  const wheelAway = plus(LEFT, [0.4, 0, 0.3]);
  const onWheel = (towards: number, at: Spot = [0, 0, 0], turn?: Spot): Place => spot(WHEEL.clone().multiply(place(at, turn)), plus(wheelAway, DOWN_COLUMN, -towards), THROUGH_ROOF);
  add(wheel, ["Steering wheel", "Carbon, 300 mm wide", "Flat at top and bottom: the hands never leave the grips, and the driver has to climb out over it."], steeringWheel, [onWheel(0)]);
  add(wheel, ["Wheel display", "Colour screen, 12 shift lights", "Shows gear, speed and lap time. The lights fill up as the revs rise; at blue it is time to shift."], wheelDisplay, [onWheel(0.1)]);
  add(wheel, ["Push buttons", "Sealed, with coloured caps", "Pit lane speed limiter, radio, neutral, headlamp flash, drink, confirm and next page."], buttons, [onWheel(0.17)]);
  add(wheel, ["Traction control dial", "Twelve steps, yellow", "The dial you turn in the Drive tab. It sets how much the rear tyres may slip."], () => dial("TC", YELLOW, 4), [onWheel(0.24, DIALS[0])]);
  add(wheel, ["ABS dial", "Twelve steps, blue", "The dial you turn in the Drive tab. It sets how early the brakes let go before a wheel locks."], () => dial("ABS", BLUE, 5), [onWheel(0.24, DIALS[1])]);
  add(wheel, ["Shift paddle", "Carbon, magnetic click", "Right for the next gear up, left for down. The hands stay on the wheel."], shiftPaddle, [onWheel(-0.09, [0, 0, 0.0005]), onWheel(-0.09, [0, 0, 0.0005], [0, Math.PI, 0])]);
  add(wheel, ["Quick release", "Aluminium, 28 splines", "Pull the red ring and the wheel comes off. Without that nobody would get in or out."], quickRelease, [onWheel(-0.17)]);
  add(wheel, ["Wheel screw", "M5 × 16", "Six of them clamp the quick release to the wheel."], bolted(5, 16), WHEEL_SCREWS.map(([x, y]) => onWheel(-0.24, [x, y, -0.002], [Math.PI, 0, 0])));

  const dash = "Dashboard";
  const dashAway = plus(LEFT, [0.55, 0.05, 0.5]);
  const panelAway = plus(dashAway, [-0.1, 0, 0]);
  add(dash, ["Dashboard shell", "Carbon, flocked", "Black like felt, so that nothing is mirrored in the windscreen."], dashboard, here(plus(dashAway, [0, 0, 0.22]), THROUGH_ROOF));
  add(dash, ["Dashboard display", "7 inch, with data logger", "Shows what the engineers want the driver to know, and records it all for the time after the race."], dashDisplay, [spot(DISPLAY, plus(dashAway, [-0.08, 0, 0.1]), THROUGH_ROOF)]);
  add(dash, ["Column bracket", "Aluminium, 4 mm", "Hangs the steering column from the tube that crosses the cage."], columnBracket, here(plus(dashAway, [0.16, 0, -0.14]), THROUGH_ROOF));
  add(dash, ["Switch panel", "Carbon plate, sealed switches", "Ignition, pumps, fan and lamps. A driver finds each of them with a glove and in the dark."], switchPanel, [spot(PANEL, panelAway, THROUGH_ROOF)]);
  const onPanel = (x: number, y: number, up: number): Place => spot(PANEL.clone().multiply(place([x, y, 0])), plus(panelAway, [-0.92, 0.32, 0.22], up), THROUGH_ROOF);
  add(dash, ["Toggle switch", "Sealed, 20 A", "A lever can be felt through a glove; a touch screen cannot."], toggle, SWITCHES.map(([, x, y]) => onPanel(x, y, 0.07)));
  add(dash, ["Switch guard", "Red aluminium cover", "Has to be lifted first. Nobody should switch off the engine with an elbow."], switchGuard, SWITCHES.slice(0, 2).map(([, x, y]) => onPanel(x, y, 0.14)));

  const pedals = "Pedals";
  const pedalAway = plus(LEFT, [0.28, 0, 0]);
  const pedalPart = (text: Text, shape: () => BufferGeometry, by: Spot) => add(pedals, text, shape, here(plus(pedalAway, by), THROUGH_ROOF));
  pedalPart(["Pedal box", "Milled aluminium", "Slides forwards and backwards on the floor to fit the driver."], pedalBox, [0, 0, 0]);
  pedalPart(["Clutch pedal", "Milled aluminium", "Needed only to pull away. On the move the gearbox shifts without it."], () => pedal("clutch"), [-0.2, 0.04, 0.06]);
  pedalPart(["Brake pedal", "Milled aluminium", "Takes a push of more than 100 kg from the left foot, dozens of times per lap."], () => pedal("brake"), [-0.2, 0, 0.06]);
  pedalPart(["Throttle pedal", "Milled aluminium", "Joined to the engine by nothing but a sensor and a wire."], () => pedal("throttle"), [-0.2, -0.04, 0.06]);
  pedalPart(["Brake balance bar", "Threaded steel rod in a bronze ball", "Splits the push of the foot between front and rear brakes. A knob on the dashboard turns it."], balanceBar, [-0.03, 0, 0.19]);
  add(pedals, ["Master cylinder", "19 mm bore, aluminium", "Turns the push of the foot into pressure: one for the front brakes, one for the rear, one for the clutch."], masterCylinder, CYLINDERS.map((y) => spot(aim([CYLINDER_WALL, y, PUSH], [1, 0, 0]), plus(pedalAway, [0.16, 0, 0.06]), THROUGH_ROOF)));
  add(pedals, ["Fluid reservoir", "Clear plastic, 80 ml", "As the pads wear, fluid flows from here into the brakes. A falling level shows it."], reservoir, RESERVOIRS.map((at) => spot(place(at), plus(pedalAway, [0.16, 0, 0.16]), THROUGH_ROOF)));
  pedalPart(["Fluid lines", "Rubber and braided steel", "From the reservoirs to the cylinders, and on through the wall to the hydraulic unit of the ABS."], brakeLines, [0.3, 0, 0.06]);
  add(pedals, ["Clutch line", "Aluminium pipe, 6 mm", "Carries the push of the clutch pedal through the tunnel to the release cylinder in the bell housing."], clutchLine, here([-0.05, 0, -0.3]));
  pedalPart(["Foot plate", "Aluminium, 3 mm", "The heels rest here. Dirt falls through the holes, and their edges give grip in the rain."], footPlate, [0, 0, 0]);
  add(pedals, ["Pedal box bolt", "M8 × 20", "Six bolts in slots: loosen, slide, tighten."], bolted(8, 20), PEDAL_BOLTS.map(([x, y]) => spot(place([x, y, FLOOR + 0.009]), plus(pedalAway, [0, 0, 0.3]), THROUGH_ROOF)));

  const safety = "Safety";
  const right: Spot = [0, -1.05, 0.05];
  add(safety, ["Fire extinguisher", "Foam, 4 litres, electric valve", "Fills cockpit and engine bay with foam. The driver sets it off, or a marshal from outside."], extinguisher, here(right, THROUGH_ROOF));
  add(safety, ["Nozzles and pipe", "Aluminium pipe, 8 mm", "Two nozzles aim at the driver, one at the engine."], nozzlePipes, here(plus(right, [0, -0.35, 0.3]), THROUGH_ROOF));
  add(safety, ["Extinguisher handle", "Red T-handle on a cable", "Works even when the battery is gone."], pullHandle, [spot(HANDLE, plus(panelAway, [-0.92, 0.32, 0.22], 0.14), THROUGH_ROOF)]);
  add(safety, ["Window net", "Woven polyester, 18 mm", "Keeps the arms of the driver inside the car when it rolls over."], windowNet, here([-0.1, 0.85, 0.75], THROUGH_ROOF));

  const comfort = "Comfort";
  add(comfort, ["Helmet cooling", "Fan, filter and hose", "Blows fresh air into the helmet. On a summer day the cockpit gets hotter than 50 degrees."], helmetHose, here(plus(right, [0.05, 0, 0.55]), THROUGH_ROOF));
  add(comfort, ["Drinks bottle", "0.7 litres, with a tube", "A driver can sweat more than a litre per hour. The button on the wheel starts a small pump."], drinkBottle, [spot(place(DRINK), plus(right, [0.55, 0.05, 0.15]), THROUGH_ROOF)]);
  add(comfort, ["Inside mirror", "Curved glass, 340 mm", "Little can be seen past the engine, but it shows who sits beside you in the next corner."], insideMirror, [spot(place(MIRROR), plus(RISE, [0.42, 0, 0.12]), THROUGH_ROOF)]);

  return { id: "chassis", name: "Chassis and cockpit", origin: [0, 0, 0], out: [0, 0, 0], parts };
}
