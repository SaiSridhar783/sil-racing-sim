// What keeps the engine alive and informed: exhaust, cooling, oil, fuel and electronics.

import { BoxGeometry, BufferGeometry, Float32BufferAttribute, Matrix4, QuadraticBezierCurve3, Vector3 } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { tailDepth } from "../scene/body.ts";
import { GEARBOX_OIL } from "./driveline.ts";
import { CELL, COUPLINGS, CRANK, ROOM } from "./fit.ts";
import { around, hull } from "./loops.ts";
import type { Part, Place, System } from "./part.ts";
import {
  block, bolt, circle, cut, FINISH, type Finish, lettering, nut, place, type Point, rod, rounded, Solid, solid, type Spot, tube, turned, washer,
} from "./shapes.ts";
import { box, carve, drum, join, sculpt } from "./sculpt.ts";
import { arc, type Sizes } from "./sizes.ts";

const { PI, cos, sin } = Math;
const HANDS = [1, -1] as const;
type Hand = (typeof HANDS)[number];
const X: Spot = [1, 0, 0];
const Y: Spot = [0, 1, 0];
const Z: Spot = [0, 0, 1];
const BACK: Spot = [-1, 0, 0];

const WELD: Finish = { colour: "#c9c2b6", metal: 1, rough: 0.3, skin: "plain" };
const BURNT: Finish = { ...WELD, skin: "heated" };
const FOIL: Finish = { colour: "#c8b083", metal: 1, rough: 0.42, skin: "plain" };
const HOT: Finish = { ...FINISH.exhaust, rough: 0.4 };
const TITANIUM: Finish = { colour: "#b5afa5", metal: 1, rough: 0.3, skin: "heated" };
const WOOL: Finish = { colour: "#d8c79a", metal: 0, rough: 1, skin: "cast" };
const INK: Finish = { colour: "#e9ebee", metal: 0, rough: 0.5, skin: "plain" };
const NIGHT: Finish = { colour: "#060607", metal: 0, rough: 0.9, skin: "plain" };
const SATIN: Finish = { colour: "#b4b8bd", metal: 1, rough: 0.42, skin: "plain" };
const FINS: Finish = { colour: "#7d8288", metal: 0.85, rough: 0.5, skin: "plain" };
const PIPEWORK: Finish = { colour: "#c6cace", metal: 1, rough: 0.24, skin: "plain" };
const SILICONE: Finish = { colour: "#1c3f8c", metal: 0, rough: 0.5, skin: "rubber" };
const CLOTH: Finish = { colour: "#1b1c1f", metal: 0.1, rough: 0.7, skin: "carbon" };
const FOAM: Finish = { colour: "#a59468", metal: 0, rough: 1, skin: "cast" };
const GLASS: Finish = { colour: "#b8741c", metal: 0, rough: 0.08, skin: "plain" };
const RED: Finish = { colour: "#c5161c", metal: 0, rough: 0.4, skin: "plain" };
const BRAID: Finish = { colour: "#8f9499", metal: 0.95, rough: 0.34, skin: "carbon" };
const plastic = (colour: string, rough = 0.5): Finish => ({ colour, metal: 0, rough, skin: "plain" });
const anodised = (colour: string): Finish => ({ colour, metal: 1, rough: 0.34, skin: "plain" });

// Putting things in place

const vector = (spot: Spot) => new Vector3(...spot);
const spotOf = ({ x, y, z }: Vector3): Spot => [x, y, z];
const plus = ([a, b, c]: Spot, [x, y, z]: Spot): Spot => [a + x, b + y, c + z];
const across = ([x, y, z]: Spot, hand: Hand): Spot => [x, hand * y, z];
const between = (from: Spot, to: Spot) => spotOf(vector(to).sub(vector(from)));
const seen = (axes: Matrix4, spot: Spot) => spotOf(vector(spot).applyMatrix4(axes));
const HERE = new Matrix4();

/** The third axis looks along `along`, the second as far up as it can. Along the car, outlines are therefore drawn in y and z. */
function aim(at: Spot, along: Spot, up: Spot = Math.hypot(along[0], along[1]) < 0.01 * Math.abs(along[2]) ? X : Z): Matrix4 {
  const z = vector(along).normalize();
  const y = vector(up).addScaledVector(z, -z.dot(vector(up))).normalize();
  return new Matrix4().makeBasis(y.clone().cross(z), y, z).setPosition(...at);
}

const goes = (away: Spot, at: Matrix4 = HERE): Place => ({ at, away: vector(away) });

type Maker = (name: string, spec: string, job: string, shape: () => BufferGeometry, places: readonly Place[], more?: Partial<Part>) => void;
const into = (parts: Part[], group: string): Maker => (name, spec, job, shape, places, more) => parts.push({ group, name, spec, job, shape, places, ...more });

// Shapes that shapes.ts does not have

/** A line through the points with rounded corners. The rounding starts `reach` before a corner, or half way to the next one. */
function bent(points: readonly Spot[], reach = 0.05, steps = 6): Vector3[] {
  const corners = points.map(vector);
  const line = [corners[0]];
  for (let i = 1; i < corners.length - 1; i++) {
    const [before, corner, after] = [corners[i - 1], corners[i], corners[i + 1]];
    const towards = (other: Vector3) => corner.clone().lerp(other, Math.min(0.49, reach / corner.distanceTo(other)));
    line.push(...new QuadraticBezierCurve3(towards(before), corner, towards(after)).getPoints(steps));
  }
  return [...line, corners[corners.length - 1]];
}

/** Lays triangles between rings of equally many points, which run anticlockwise when the next ring lies towards the eye. */
function loft(rings: readonly (readonly Vector3[])[], closed = false): BufferGeometry {
  const count = rings[0].length;
  const index: number[] = [];
  for (let i = 0; i < rings.length - (closed ? 0 : 1); i++) {
    for (let j = 0; j < count; j++) {
      const next = ((i + 1) % rings.length) * count;
      const [a, b, c, d] = [i * count + j, i * count + ((j + 1) % count), next + j, next + ((j + 1) % count)];
      index.push(a, b, d, a, d, c);
    }
  }
  const shape = new BufferGeometry();
  shape.setAttribute("position", new Float32BufferAttribute(rings.flatMap((ring) => ring.flatMap(spotOf)), 3));
  shape.setIndex(index);
  shape.computeVertexNormals();
  return shape;
}

/** Pulls an outline along a line. */
function swept(line: readonly Vector3[], outline: readonly Point[], closed = false, swell: (step: number) => number = () => 1): BufferGeometry {
  const last = line.length - 1;
  let x = new Vector3(0.13, 0.31, 0.94);
  return loft(line.map((point, i) => {
    const [before, after] = closed ? [(i + last) % line.length, (i + 1) % line.length] : [Math.max(0, i - 1), Math.min(last, i + 1)];
    const along = line[after].clone().sub(line[before]).normalize();
    x = x.clone().addScaledVector(along, -x.dot(along)).normalize();
    const y = along.clone().cross(x);
    return outline.map(([a, b]) => point.clone().addScaledVector(x, a * swell(i)).addScaledVector(y, b * swell(i)));
  }), closed);
}

const hose = (points: readonly Spot[], radius: number, reach?: number, sides = 14) => swept(bent(points, reach), circle(radius, sides));

/** The scales of a weld laid by hand. */
const seam = (line: readonly Vector3[], radius = 0.0022, closed = true) => swept(line, circle(radius, 5), closed, (i) => (i % 2 ? 0.8 : 1.12));
const ring = (radius: number, steps: number, axes = HERE) => circle(radius, steps).map(([x, y]) => new Vector3(x, y, 0).applyMatrix4(axes));
const weld = (radius: number, axes = HERE) => seam(ring(radius, 2 * Math.round(radius * 600), axes));

/** Twelve triangles, for small things that come in hundreds. */
const brick = (x: number, y: number, z: number) => new BoxGeometry(x, y, z);

/** Flat triangles, three points each. */
function sheet(points: readonly Vector3[]): BufferGeometry {
  const shape = new BufferGeometry();
  shape.setAttribute("position", new Float32BufferAttribute(points.flatMap(spotOf), 3));
  shape.computeVertexNormals();
  return shape;
}
/** A convex outline as a face without thickness. */
const face = (outline: readonly Point[]) =>
  sheet(outline.slice(1, -1).flatMap((point, i) => [outline[0], point, outline[i + 2]].map(([x, y]) => new Vector3(x, y, 0))));

/** Printed letters around the origin. Each stroke of lettering() becomes a flat strip with blunt ends. */
function print(text: string, height: number): BufferGeometry {
  const at = lettering(text, height, 0.0001).getAttribute("position");
  const [left, size] = [((5.6 * text.length - 1.6) * height) / 12, lettering("-", height).getAttribute("position").count];
  const strips = Array.from({ length: at.count / size }, (_, stroke) => {
    const points = Array.from({ length: size }, (_, i): Point => [at.getX(stroke * size + i), at.getY(stroke * size + i)]);
    const middle = [0, 1].map((axis) => (Math.min(...points.map((point) => point[axis])) + Math.max(...points.map((point) => point[axis]))) / 2);
    const [x, y] = points.reduce((far, next) => (Math.hypot(next[0] - middle[0], next[1] - middle[1]) > Math.hypot(far[0] - middle[0], far[1] - middle[1]) ? next : far));
    const [reach, wide] = [Math.hypot(x - middle[0], y - middle[1]), height / 13];
    const outline: Point[] = [[reach, 0], [reach - 0.6 * wide, wide], [0.6 * wide - reach, wide], [-reach, 0], [0.6 * wide - reach, -wide], [reach - 0.6 * wide, -wide]];
    return face(outline).applyMatrix4(place([middle[0] - left, middle[1] - height / 2, 0], [0, 0, Math.atan2(y - middle[1], x - middle[0])]));
  });
  return mergeGeometries(strips);
}

/** Worm drive clamp around z. */
function hoseClamp(radius: number): BufferGeometry {
  const clamp = new Solid().add(turned([[radius, -0.0048], [radius + 0.0012, -0.0044], [radius + 0.0012, 0.0044], [radius, 0.0048]], 28), FINISH.steel);
  for (let i = -4; i <= 4; i++) {
    const angle = 1.2 + i * 0.1;
    clamp.add(face(rounded(0.0008, 0.005, 0.0003)), NIGHT, aim([cos(angle) * (radius + 0.0014), sin(angle) * (radius + 0.0014), 0], [cos(angle), sin(angle), 0]));
  }
  const screw = (y: number) => aim([radius + 0.005, y, 0], Y);
  return clamp.add(block(0.0085, 0.013, 0.012, 0.0012), FINISH.steel, place([radius + 0.004, 0, 0]))
    .add(rod(0.0036, -0.011, 0.009, 12), FINISH.steel, screw(0)).add(cut(circle(0.0045, 6), 0.004), FINISH.steel, screw(0.011))
    .add(face(rounded(0.0055, 0.0011, 0.0003)), NIGHT, screw(0.0132)).build();
}

// Exhaust

/** The pipes on the left: from the engine through the catalytic converter and the rear cross plate of the chassis into the silencer. */
const EXHAUST = {
  start: [CRANK.back - 0.04, 0.17, 0.49] as Spot,
  cat: [[-1.136, 0.17, 0.492], [-1.384, 0.166, 0.522]] as [Spot, Spot],
  bend: [-1.5, 0.156, 0.53] as Spot,
  end: [-1.738, 0.15, 0.53] as Spot,
};
const PIPE = 0.03;
/** Lips that a V-band clamp pulls together. */
const LIP = PIPE + 0.006;
const SILENCER = { front: -1.735, rear: -1.945, z: 0.53, width: 0.5, height: 0.144, core: 0.044, tip: -2.09, tail: 0.054 };
const MIDDLE = (SILENCER.front + SILENCER.rear) / 2;
/** The closer to the ports, the more colour. */
const heat = (x: number) => Math.max(0, Math.min(0.72, 0.72 + (x + 1.02) * 0.98));

const lip = () =>
  turned([[PIPE - 0.0018, 0.011], [PIPE - 0.0018, 0], [LIP, 0], [LIP, 0.0018], [LIP - 0.004, 0.005], [LIP - 0.005, 0.005], [LIP - 0.0053, 0.011]], 36);
const CAT = { length: vector(EXHAUST.cat[0]).distanceTo(vector(EXHAUST.cat[1])), radius: 0.052, from: 0.056, to: 0.194 };
const alongCat = (hand: Hand) => aim(across(EXHAUST.cat[0], hand), across(between(...EXHAUST.cat), hand));

/** Two layers of steel braid over a bellows, drawn as crossing strands. */
function flexSection(hand: Hand): BufferGeometry {
  const [from, to] = [EXHAUST.start, EXHAUST.cat[0]].map((spot) => across(spot, hand));
  const [first, last] = [plus(from, [-0.018, 0, 0]), plus(to, [0.018, 0, 0])];
  const middle = bent([from, plus(from, [-0.05, 0, 0]), to], 0.04, 5);
  const body = new Solid().add(swept(middle, circle(PIPE + 0.001, 28)), FINISH.exhaust, HERE, heat).add(swept(middle, circle(PIPE - 0.0012, 20).reverse()), HOT, HERE, heat);
  for (const way of HANDS) {
    for (let k = 0; k < 20; k++) {
      const strand = Array.from({ length: 13 }, (_, i) => {
        const angle = (2 * PI * k) / 20 + way * i * 0.13;
        const r = PIPE + 0.0036 + 0.003 * Math.sqrt(sin((PI * i) / 12)) + 0.0006 * way * (i % 2 ? 1 : -1);
        return new Vector3(first[0] + ((last[0] - first[0]) * i) / 12, from[1] + r * cos(angle), from[2] + r * sin(angle));
      });
      body.add(swept(strand, circle(0.0021, 5)), HOT, HERE, (x) => 0.6 * heat(x));
    }
  }
  for (const at of [first, last]) {
    body.add(turned([[PIPE + 0.001, -0.009], [PIPE + 0.0055, -0.0085], [PIPE + 0.0055, 0.0085], [PIPE + 0.001, 0.009]], 36), FINISH.steel, aim(at, X));
  }
  return body.add(lip(), HOT, aim(from, BACK), heat).add(lip(), HOT, aim(to, across(between(EXHAUST.cat[1], EXHAUST.cat[0]), hand)), heat).build();
}

const catWall = (inset: number): Point[] => [
  [PIPE - inset, 0.008], [PIPE - inset, 0.016], [PIPE + 0.003 - inset, 0.022], [CAT.radius - 0.003 - inset, 0.048], [CAT.radius - inset, CAT.from], [CAT.radius - inset, CAT.to],
  [CAT.radius - 0.003 - inset, CAT.to + 0.008], [PIPE + 0.003 - inset, CAT.length - 0.022], [PIPE - inset, CAT.length - 0.016], [PIPE - inset, CAT.length - 0.008],
];

function catHousing(): BufferGeometry {
  const hot = (_x: number, _y: number, z: number) => 0.62 - 1.1 * z;
  const body = new Solid().add(turned(catWall(0), 44), HOT, HERE, hot).add(turned(catWall(0.0014).reverse(), 32), HOT, HERE, hot)
    .add(lip(), HOT, HERE, hot).add(lip(), HOT, aim([0, 0, CAT.length], [0, 0, -1]), hot);
  for (const [z, r] of [[0.013, PIPE], [CAT.from, CAT.radius], [CAT.to, CAT.radius], [CAT.length - 0.013, PIPE]]) body.add(weld(r, place([0, 0, z])), BURNT, HERE, hot);
  // Pressed grooves hold the honeycomb; the long seam runs along the underside.
  const [r, up] = [CAT.radius - 0.001, CAT.radius + 0.0018];
  for (const z of [0.075, 0.175]) body.add(turned([[r, z - 0.004], [up, z - 0.0015], [up, z + 0.0015], [r, z + 0.004]], 44), HOT, HERE, hot);
  const under = Array.from({ length: 60 }, (_, i) => new Vector3(0, -CAT.radius, CAT.from + 0.004 + (i * (CAT.to - CAT.from - 0.008)) / 59));
  body.add(seam(under, 0.0018, false), BURNT, HERE, hot);
  // Type plate, and the arrow that says which way round it goes in.
  const onPlate = (x: number, y: number, z: number) => aim([CAT.radius + 0.0006, 0, 0.125], X, Y).multiply(place([x, y, z]));
  const arrow: Point[] = [[-0.006, 0], [-0.001, 0.003], [-0.001, 0.0012], [0.004, 0.0012], [0.004, -0.0012], [-0.001, -0.0012], [-0.001, -0.003]];
  body.add(cut(rounded(0.05, 0.026, 0.003), 0.0012), FINISH.steel, onPlate(0, 0, 0)).add(print("FIA 100 CPI", 0.0046), NIGHT, onPlate(0, 0.004, 0.0006))
    .add(print("FLOW", 0.0052), NIGHT, onPlate(0.004, -0.006, 0.0006)).add(cut(arrow, 0.0004), NIGHT, onPlate(-0.014, -0.006, 0.0006));
  for (const { at, along } of shieldSeats()) body.add(rod(0.0045, -0.0135, -0.0002, 12), HOT, aim(at, along), hot);
  return body.build();
}

/** The heat shield covers the upper side, where looms and dampers are. Its screws, in the axes of the converter. */
const SHIELD = { radius: CAT.radius + 0.012, from: -14, to: 164 };
const shieldSeats = () => [15, 135].flatMap((angle) => [0.078, 0.172].map((z) => {
  const [x, y] = [cos((angle * PI) / 180), sin((angle * PI) / 180)];
  return { at: [x * SHIELD.radius, y * SHIELD.radius, z] as Spot, along: [x, y, 0] as Spot };
}));

function catShield(): BufferGeometry {
  const { radius, from, to } = SHIELD;
  const shield = new Solid().add(cut([...arc(radius + 0.0014, from, to, 26), ...arc(radius, to, from, 26)], 0.118), FOIL, place([0, 0, 0.125]));
  // Rolled edges and pressed ribs keep the thin sheet from singing.
  const rib = (z: number, inset: number, thick: number) => swept(arc(radius + 0.0008, from + inset, to - inset, 26).map(([x, y]) => new Vector3(x, y, z)), circle(thick, 6));
  for (const z of [0.066, 0.184]) shield.add(rib(z, 0, 0.0019), FOIL);
  for (const z of [0.102, 0.125, 0.148]) shield.add(rib(z, 6, 0.0022), FOIL);
  for (let i = 0; i < 9; i++) for (const z of [0.0905, 0.1135, 0.1365, 0.1595]) {
    const angle = ((from + 20 + i * 17.2) * PI) / 180;
    shield.add(dimple(), FOIL, aim([cos(angle) * (radius + 0.0013), sin(angle) * (radius + 0.0013), z], [cos(angle), sin(angle), 0]));
  }
  return shield.build();
}
const dimple = () => turned([[0.0038, 0], [0.0022, 0.0011], [0, 0.0014]], 8);

/** Foil wound into cells, seen on the faces where the gas goes in and out. */
function honeycomb(): BufferGeometry {
  const [radius, size] = [CAT.radius - 0.0075, 0.0058];
  const holes: Point[][] = [];
  for (let row = -9; row <= 9; row++) for (let column = -9; column <= 9; column++) {
    const [x, y] = [(column + Math.abs(row % 2) / 2) * size, row * size * 0.866];
    if (Math.hypot(x, y) < radius - 0.0045) holes.push(circle(size * 0.5, 6, [x, y], PI / 6));
  }
  const half = (CAT.to - CAT.from) / 2 - 0.002;
  const comb = new Solid().add(tube(radius, radius - 0.001, 0.006 - half, half - 0.006, 40), HOT);
  // Rings of foil in between, so that a cut shows channels and not a solid block.
  for (let k = 1; k < 8; k++) comb.add(tube(k * size, k * size - 0.0005, 0.007 - half, half - 0.007, 10), HOT);
  for (const end of HANDS) {
    comb.add(cut(circle(radius, 40), 0.006, holes), { ...HOT, rough: 0.55 }, place([0, 0, end * (half - 0.003)]))
      .add(face(circle(radius - 0.001, 24)), NIGHT, aim([0, 0, end * (half - 0.0065)], [0, 0, end]));
  }
  return comb.build();
}

/** Where the three springs of the slip joint pull, seen along the pipe. */
const SPRINGS = [PI / 2, (7 * PI) / 6, (11 * PI) / 6];
/** An ear for a spring, standing on a pipe. */
const hook = () => cut(hull([...circle(0.0055, 12, [0.0455, 0]), [0.031, 0.008], [0.031, -0.008]]), 0.0025, [circle(0.0024, 10, [0.0465, 0])], 0.0004);
const turnedBy = (angle: number) => place([0, 0, 0], [0, 0, angle]);

function linkPipe(hand: Hand): BufferGeometry {
  const { cat, bend, end } = EXHAUST;
  const way = [cat[1], spotOf(vector(cat[1]).lerp(vector(cat[0]), -0.18)), bend, plus(end, [0.05, 0, 0]), plus(end, [-0.02, 0, 0])].map((spot) => across(spot, hand));
  const middle = bent(way, 0.07, 7);
  const pipe = new Solid().add(swept(middle, circle(PIPE, 32)), FINISH.exhaust, HERE, heat).add(swept(middle, circle(PIPE - 0.0014, 24).reverse()), HOT, HERE, heat)
    .add(lip(), HOT, aim(way[0], between(way[0], way[1])), heat);
  for (const share of [0.12, 0.38, 0.62]) {
    const i = Math.round(share * (middle.length - 1));
    pipe.add(weld(PIPE, aim(spotOf(middle[i]), spotOf(middle[i + 1].clone().sub(middle[i])))), BURNT, HERE, heat);
  }
  const collar = aim(plus(across(end, hand), [0.075, 0, 0]), X);
  pipe.add(tube(PIPE + 0.003, PIPE - 0.0002, -0.004, 0.004, 32), HOT, collar, heat);
  for (const angle of SPRINGS) pipe.add(hook(), FINISH.steel, collar.clone().multiply(turnedBy(angle)));
  return pipe.add(tube(0.009, 0.005, -0.004, 0.009, 16), HOT, probeSeat(hand), heat).add(weld(0.009, probeSeat(hand)), BURNT, HERE, heat).build();
}
const probeSeat = (hand: Hand) => aim(plus(across(EXHAUST.bend, hand), [0, 0.6 * PIPE * hand, 0.8 * PIPE - 0.001]), [0, 0.6 * hand, 0.8], X);

/** Where the cable of the left probe meets the rear loom. */
const PROBE_END: Spot = [-1.3, 0.17, 0.7425];
function gasProbe(hand: Hand): BufferGeometry {
  const seat = probeSeat(hand);
  const [x, y, z] = across(PROBE_END, hand);
  return new Solid().add(rod(0.0022, -0.028, 0.02, 10), FINISH.exhaust, seat).add(cut(circle(0.0085, 6), 0.008, [], 0.0008), FINISH.steel, seat.clone().multiply(place([0, 0, 0.0135])))
    .add(tube(0.0062, 0.002, 0.0175, 0.03, 14), FINISH.steel, seat).add(turned([[0.002, 0.03], [0.0045, 0.03], [0.004, 0.048], [0.0022, 0.052]], 12), FINISH.steel, seat)
    .add(hose([seen(seat, [0, 0, 0.05]), seen(seat, [0, 0, 0.085]), [-1.45, hand * 0.215, 0.725], [-1.37, y, z], [x - 0.02, y, z]], 0.0021, 0.03, 8), BRAID)
    .add(block(0.012, 0.018, 0.024, 0.0015), plastic("#d9a514"), aim([x - 0.013, y, z], X)).build();
}

function slipSpring(): BufferGeometry {
  const coil = Array.from({ length: 73 }, (_, i) => new Vector3(0.0052 * cos((i * PI) / 4), 0.0052 * sin((i * PI) / 4), 0.0125 + (0.036 * i) / 72));
  const eye = (points: Spot[]) => hose(points, 0.0011, 0.004, 6);
  return new Solid().add(swept(coil, circle(0.0011, 5)), FINISH.steel)
    .add(eye([[0, 0, 0], [0.004, 0, -0.002], [0.0052, 0, 0.006], [0.0052, 0, 0.0125]]), FINISH.steel)
    .add(eye([[0.0052, 0, 0.0485], [0.0052, 0, 0.055], [0.004, 0, 0.0645], [0, 0, 0.0625]]), FINISH.steel).build();
}

/** A wedge around both lips; bolt and nut are parts of their own. */
function vBand(): BufferGeometry {
  const r = LIP;
  const clamp = new Solid().add(tube(r + 0.0033, r + 0.002, -0.0058, 0.0058, 40), FINISH.turned)
    .add(turned([[r - 0.0045, -0.0085], [r + 0.0008, -0.005], [r + 0.0022, -0.0035], [r + 0.0022, 0.0035], [r + 0.0008, 0.005], [r - 0.0045, 0.0085]], 40), FINISH.steel);
  for (const y of HANDS) {
    clamp.add(tube(0.0052, 0.0031, -0.008, 0.008, 14), FINISH.steel, place([r + 0.0095, y * 0.0095, 0]))
      .add(cut(rounded(0.011, 0.005, 0.001), 0.013), FINISH.steel, place([r + 0.0045, y * 0.0105, 0]));
  }
  return clamp.build();
}

const STRAIGHT = (SILENCER.width - SILENCER.height) / 2;
/** The silencer seen from behind: two half circles and straight lines. */
const oval = (inset = 0, steps = 16): Point[] => {
  const r = SILENCER.height / 2 - inset;
  return [...arc(r, -90, 90, steps, [STRAIGHT, 0]), ...arc(r, 90, 270, steps, [-STRAIGHT, 0])];
};
/** A sheet bent to this shape, `length` wide. */
const band = (outside: number, inside: number, length: number) => {
  const edge = (inset: number, z: number) => oval(inset).map(([x, y]) => new Vector3(x, y, (z * length) / 2));
  const wall = (inset: number, way: Hand) => loft([edge(inset, -way), edge(inset, way)]);
  return mergeGeometries([wall(outside, 1), wall(inside, -1), ...HANDS.map((way) => loft(way > 0 ? [edge(outside, 1), edge(inside, 1)] : [edge(inside, -1), edge(outside, -1)]))]);
};
const inSilencer = (x: number, y = 0, z = 0) => aim([x, y, SILENCER.z + z], X);
/** Lower eyes of the hangers, on top of the silencer. */
const HANGER: Spot = [-1.79, 0.178, 0.622];

function silencerShell(): BufferGeometry {
  const { front, rear, height } = SILENCER;
  const top = SILENCER.z + height / 2;
  const shell = new Solid().add(band(0, 0.0016, front - rear - 0.006), TITANIUM, inSilencer(MIDDLE));
  for (const x of [front - 0.03, rear + 0.03]) shell.add(swept(oval(-0.0004).map(([y, z]) => new Vector3(x, y, SILENCER.z + z)), circle(0.0026, 6), true), TITANIUM);
  for (const hand of HANDS) for (const k of HANDS) {
    const y = hand * HANGER[1] + k * 0.0105;
    shell.add(cut(hull([...circle(0.011, 16), [0.018, -0.0225], [-0.018, -0.0225]]), 0.003, [circle(0.0032, 14)], 0.0005), FINISH.steel, aim([HANGER[0], y, HANGER[2]], [0, hand, 0]))
      .add(seam(Array.from({ length: 12 }, (_, i) => new Vector3(HANGER[0] - 0.018 + (i * 0.036) / 11, y + k * 0.0022, top)), 0.0016, false), WELD);
  }
  // To be read from behind the car.
  const onBadge = (y: number, z: number) => aim([MIDDLE, 0, top + 0.0003], Z, X).multiply(place([0, y, z]));
  return shell.add(cut(rounded(0.15, 0.052, 0.005), 0.0008), FINISH.black, onBadge(0, 0)).add(print("SIL RACING", 0.013), INK, onBadge(0.007, 0.0005))
    .add(print("SILENCER 105 DB", 0.0065), INK, onBadge(-0.013, 0.0005)).build();
}

/** Pressed sheet with a rolled rim. `mouths` say where pipes are welded in, and how wide. */
function endPlate(x: number, out: Hand, mouths: readonly Point[]): Solid {
  const plate = new Solid().add(cut(oval(0.0018), 0.0025, mouths.map(([y, r]) => circle(r, 30, [y, 0])), 0.0005), TITANIUM, inSilencer(x), heat)
    .add(band(0.0018, 0.0034, 0.012), TITANIUM, inSilencer(x - out * 0.0065), heat);
  for (const [y, r] of mouths) plate.add(weld(r, inSilencer(x + out * 0.0015, y)), BURNT, HERE, heat);
  // Beads against drumming.
  for (const z of [-0.036, 0, 0.036]) plate.add(rod(0.0028, -0.085, 0.085, 8), TITANIUM, aim([x, 0, SILENCER.z + z], Y), heat);
  return plate;
}

function frontPlate(inlets: readonly Hand[]): BufferGeometry {
  const { front, core } = SILENCER;
  const y = EXHAUST.end[1];
  const plate = endPlate(front, 1, inlets.map((hand): Point => [hand * y, PIPE + 0.0024]));
  for (const hand of HANDS) {
    const axes = inSilencer(front, hand * y);
    if (!inlets.includes(hand)) {
      plate.add(turned([[core, 0.001], [core - 0.004, 0.006], [0, 0.0075]], 32), TITANIUM, axes, heat).add(weld(core, inSilencer(front + 0.0015, hand * y)), BURNT);
      continue;
    }
    plate.add(tube(PIPE + 0.0024, PIPE + 0.0004, -0.012, 0.022, 32), HOT, axes, heat);
    for (const angle of SPRINGS) plate.add(hook(), FINISH.steel, axes.clone().multiply(place([0, 0, 0.012], [0, 0, angle])));
  }
  return plate.build();
}

function rearPlate(): BufferGeometry {
  const { rear, core } = SILENCER;
  const y = EXHAUST.end[1];
  const plate = endPlate(rear, -1, HANDS.map((hand): Point => [hand * y, core + 0.003]));
  for (const hand of HANDS) plate.add(tube(core + 0.003, core + 0.001, -0.026, 0.006, 36), HOT, inSilencer(rear, hand * y), heat);
  return plate.build();
}

/** A tube with punched holes: dark spots do. */
function perforated(radius: number, half: number, bare: number): BufferGeometry {
  const pipe = new Solid().add(tube(radius, radius - 0.0012, -half, half, 36), HOT);
  const [step, count] = [0.0095, 2 * Math.round(radius * 260)];
  const rows = Math.floor((2 * (half - bare)) / step);
  for (let i = 0; i < rows; i++) for (let k = 0; k < count; k++) {
    const angle = (2 * PI * (k + (i % 2) / 2)) / count;
    const [x, y, z] = [cos(angle), sin(angle), (i - (rows - 1) / 2) * step];
    for (const out of HANDS) {
      const r = out > 0 ? radius + 0.0001 : radius - 0.0013;
      pipe.add(face(circle(0.0027, 6)), NIGHT, aim([x * r, y * r, z], [out * x, out * y, 0]));
    }
  }
  return pipe.build();
}

function woolPack(): BufferGeometry {
  const [r, y, hole] = [SILENCER.height / 2 - 0.004, EXHAUST.end[1], SILENCER.core + 0.0015];
  const outside = (grow: number, inset: number) => [...arc(r + grow, inset, 90, 10, [STRAIGHT, 0]), ...arc(r + grow, 90, 180 - inset, 10, [-STRAIGHT, 0])];
  const outline = [...outside(0, 0), ...arc(hole, 180, 0, 16, [-y, 0]), ...arc(hole, 180, 0, 16, [y, 0])];
  // The slab in the middle has a groove for the balance tube.
  const [groove, length] = [0.0265, SILENCER.front - SILENCER.rear - 0.016];
  const from = (Math.asin(groove / hole) * 180) / PI;
  const pack = new Solid().add(cut([...outside(0, 0), ...arc(hole, 180, from, 13, [-y, 0]), ...arc(hole, 180 - from, 0, 13, [y, 0])], 2 * groove, [], 0.002), WOOL);
  const slab = cut(outline, length / 2 - groove, [], 0.002);
  for (const end of HANDS) pack.add(slab, WOOL, place([0, 0, end * (length / 4 + groove / 2)]));
  // Bound with thread, so that the gas does not blow it out.
  for (const z of [-0.06, 0, 0.06]) pack.add(swept(outside(0.0004, 4).map(([a, b]) => new Vector3(a, b, z)), circle(0.0011, 5)), plastic("#a08b57", 0.9));
  return pack.build();
}

function tailPipe(): BufferGeometry {
  const { rear, tip, tail, core } = SILENCER;
  const length = rear - 0.012 - tip;
  const hot = (_x: number, _y: number, z: number) => 0.42 * Math.max(0, z / length - 0.4);
  const r = core + 0.003;
  const wall: Point[] = [
    [r, 0], [r + 0.0014, 0], [r + 0.0014, 0.03], [tail - 0.0015, 0.045], [tail - 0.0015, length - 0.008], [tail, length - 0.005], [tail, length - 0.0015], [tail - 0.0015, length],
    [tail - 0.004, length - 0.0015], [tail - 0.0045, length - 0.005], [tail - 0.0055, length - 0.02], [core - 0.002, 0.05], [r, 0.03], [r, 0],
  ];
  return new Solid().add(turned(wall, 48), { ...TITANIUM, rough: 0.24 }, HERE, hot).add(weld(tail - 0.0012, place([0, 0, 0.046])), BURNT, HERE, hot)
    // Slots let the clamp squeeze it.
    .put(solid(mergeGeometries(HANDS.map((x) => block(0.0022, 0.0016, 0.02, 0.0002).translate(x * (r + 0.0006), 0, 0.0098))), NIGHT)).build();
}

/** Two cheeks with the rubber between them, on a plate that is screwed to the rear cross plate of the chassis. */
function hangerBracket(): BufferGeometry {
  const steel: Finish = { ...FINISH.steel, colour: "#777a7f" };
  const [wall, eye] = [-1.7065, HANGER[2] + 0.028];
  const bracket = new Solid().add(cut(rounded(0.04, 0.052, 0.006), 0.003, HANDS.map((k) => circle(0.0033, 12, [k * 0.0115, 0.0165])), 0.0004), steel, aim([wall - 0.0015, 0, 0.662], X));
  const cheek = cut(hull([[wall - 0.003, 0.637], [wall - 0.003, 0.662], ...circle(0.011, 14, [HANGER[0], eye])]), 0.003, [circle(0.0033, 12, [HANGER[0], eye])], 0.0004);
  for (const y of HANDS) {
    bracket.add(cheek, steel, new Matrix4().makeBasis(vector(X), vector(Z), vector([0, -1, 0])).setPosition(0, y * 0.0105, 0))
      .add(seam(Array.from({ length: 9 }, (_, i) => new Vector3(wall - 0.0033, y * 0.0125, 0.638 + i * 0.003)), 0.0014, false), WELD);
  }
  return bracket.build();
}

/** Rubber figure of eight, with a sleeve for each of the two bolts. */
function hangerRubber(): BufferGeometry {
  const eyes: Point[] = [[0, 0], [0, 0.028]];
  const rubber = new Solid().add(cut(hull(eyes.flatMap((eye) => circle(0.0125, 16, eye))), 0.0125, eyes.map((eye) => circle(0.0051, 12, eye)), 0.0018), FINISH.rubber);
  for (const [x, y] of eyes) rubber.add(tube(0.0052, 0.0033, -0.0088, 0.0088, 14), FINISH.steel, place([x, y, 0]));
  return rubber.build();
}

function lowerShield(): BufferGeometry {
  const shield = new Solid().add(cut(rounded(SILENCER.front - SILENCER.rear - 0.02, 0.36, 0.012), 0.0012, [], 0.0003), FOIL, place([MIDDLE, 0, 0.4425]));
  for (const x of HANDS) shield.add(rod(0.0022, -0.17, 0.17, 6), FOIL, aim([MIDDLE + x * 0.088, 0, 0.4422], Y));
  for (let i = -3; i <= 3; i++) for (let k = -7; k <= 7; k++) shield.add(dimple(), FOIL, place([MIDDLE + i * 0.024, k * 0.0225, 0.4419], [PI, 0, 0]));
  return shield.build();
}
const LOWER_SEATS: readonly Point[] = HANDS.flatMap((x) => HANDS.map((y): Point => [MIDDLE + x * 0.06, y * 0.158]));

const rivet = (size: number) =>
  solid(turned([[0, -2 * size], [size / 2, -2 * size], [size / 2, 0], [size, 0], [size * 0.85, size * 0.32], [size * 0.3, size * 0.45], [0, size * 0.45]], 12), FINISH.steel);

export function exhaust(sizes: Sizes): System {
  const hands = sizes.outlets.map(([, y]): Hand => (y > 0 ? 1 : -1));
  const parts: Part[] = [];
  const each = (away: Spot, at: (hand: Hand) => Matrix4): Place[] => hands.map((hand) => goes(across(away, hand), at(hand)));
  const handed = (add: Maker, name: string, spec: string, job: string, shape: (hand: Hand) => BufferGeometry, away: Spot) => {
    for (const hand of hands) add(hands.length === 2 ? `${name}, ${hand > 0 ? "left" : "right"}` : name, spec, job, () => shape(hand), [goes(across(away, hand))]);
  };

  // It all comes off towards the rear.
  const pipes = into(parts, "Pipes");
  const joints = [[EXHAUST.start, X, 0.1], [EXHAUST.cat[0], between(EXHAUST.cat[1], EXHAUST.cat[0]), -0.12], [EXHAUST.cat[1], between(EXHAUST.cat[1], EXHAUST.cat[0]), -0.86]] as const;
  const onJoints = (up: number, inner = HERE) => joints.flatMap(([at, along, x]) =>
    each([x, up / 3, up], (hand) => aim(across(at, hand), across(along, hand)).multiply(turnedBy(hand > 0 ? 0.9 : PI - 0.9)).multiply(inner)));
  pipes("V-band clamp", "Stainless steel, 72 mm", "One bolt draws its wedge over both lips and presses them together all around.", vBand, onJoints(0.16));
  pipes("V-band bolt", "M6 × 35", "Undo this one bolt and the pipe comes off. That is why race cars use such clamps.",
    () => bolt(6, 35, "hex", FINISH.steel), onJoints(0.24, aim([LIP + 0.0095, 0.0147, 0], Y)));
  pipes("V-band nut", "M6, copper-plated, self-locking", "Copper keeps it from seizing on the hot bolt.", () => nut(6, FINISH.copper), onJoints(0.2, aim([LIP + 0.0095, -0.0147, 0], [0, -1, 0])));
  pipes("Joint gasket", "Graphite in steel, 1 mm", "Fills the last scratches between the lips. A leak would spoil the reading of the lambda sensor.",
    () => solid(tube(LIP - 0.0005, PIPE - 0.001, -0.0004, 0.0004, 40), FINISH.copper), joints.flatMap(([at, along, x]) => each([x + 0.02, 0, 0], (hand) => aim(across(at, hand), across(along, hand)))));
  handed(pipes, "Flex section", "Steel bellows under two layers of braid", "The engine shakes in its rubber mounts, the silencer does not. This piece gives way between them.", flexSection, [-0.02, 0, 0]);
  handed(pipes, "Link pipe", "Inconel, 60 × 1.4 mm", "Leads the gas through the rear plate of the chassis. Straw and blue show how hot the metal has been.", linkPipe, [-1.0, 0, 0]);
  pipes("Slip joint spring", "Stainless steel, 60 mm", "Three of them hold the pipe in the silencer and let it slide: hot, the exhaust is 9 mm longer than cold.", slipSpring,
    hands.flatMap((hand) => SPRINGS.map((angle) => goes([-1.16, hand * 0.1 * cos(angle), 0.1 * sin(angle)],
      aim(plus(across(EXHAUST.end, hand), [0.0125, 0, 0]), X).multiply(turnedBy(angle)).multiply(place([0.0465, 0, 0]))))));
  handed(pipes, "Exhaust gas probe", "Thermocouple, up to 1,250 °C", "Tells the engine control unit how hot the gas is. Too hot means the mixture is too lean.", gasProbe, [-1.0, 0.08, 0.14]);

  const cats = into(parts, "Catalytic converters");
  cats("Converter housing", "Stainless steel, 104 mm", "Holds the honeycomb. Its cones spread the gas over the whole face.", catHousing, each([-0.24, 0, 0], alongCat), { casing: true });
  cats("Fibre mat", "Ceramic, 6 mm", "Swells when it gets hot and grips the honeycomb without crushing it.",
    () => solid(tube(CAT.radius - 0.0026, CAT.radius - 0.0073, CAT.from + 0.004, CAT.to - 0.004, 36), { ...FINISH.ceramic, rough: 0.95, skin: "cast" }),
    each([-0.46, 0, 0], alongCat), { inside: true });
  cats("Honeycomb", "Steel foil, 100 cells per square inch", "Platinum and rhodium on a surface as large as a tennis court turn poison into water, nitrogen and CO₂.", honeycomb,
    each([-0.66, 0, 0], (hand) => alongCat(hand).multiply(place([0, 0, (CAT.from + CAT.to) / 2]))), { inside: true });
  // Mirrored: it reaches further down on the outside of the car.
  const shieldAxes = (hand: Hand) => alongCat(hand).multiply(turnedBy(hand > 0 ? (30 * PI) / 180 : 0));
  cats("Heat shield", "Aluminium, dimpled, 1.4 mm", "Keeps the glow of the converter off dampers, looms and bodywork.", catShield, each([-0.24, 0.05, 0.2], shieldAxes));
  const seats = (lift: number, out: number) => hands.flatMap((hand) => shieldSeats().map(({ at, along }): Place => {
    const axes = shieldAxes(hand).multiply(aim(plus(at, [along[0] * lift, along[1] * lift, 0]), along));
    return { at: axes, away: new Vector3(0, 0, 1).transformDirection(axes).multiplyScalar(out).add(new Vector3(-0.24, hand * 0.05, 0.2)) };
  }));
  cats("Shield washer", "M5, wide", "Spreads the pull of the screw, so that it does not tear out of the thin sheet.", () => washer(5), seats(0.0014, 0.05));
  cats("Shield screw", "M5 × 12, stainless", "Holds the shield on spacers, with air behind it.", () => bolt(5, 12, "socket", FINISH.steel), seats(0.0022, 0.09));

  const silencer = into(parts, "Silencer");
  silencer("Front plate", "Titanium sheet, 2.5 mm", hands.length === 2 ? "Takes both pipes. Its beads stop it from ringing like a bell." : "Takes the pipe. The other opening is closed, because this engine has only one.",
    () => frontPlate(hands), [goes([-1.2, 0, 0])]);
  silencer("Silencer shell", "Titanium, 1.6 mm", "Regulations limit the noise. This box takes away what would hurt the ears and leaves the rest.", silencerShell, [goes([-1.4, 0, 0])], { casing: true });
  const half = (SILENCER.front - SILENCER.rear) / 2 - 0.004;
  silencer("Perforated tube", "Inconel, 88 mm", "The gas flows straight through; the sound goes out through the holes and gets lost in the wool.",
    () => perforated(SILENCER.core, half, 0.012), HANDS.map((hand) => goes([-1.7, 0, 0], inSilencer(MIDDLE, hand * EXHAUST.end[1]))), { inside: true });
  silencer("Balance tube", "Inconel, 50 mm", "Joins both sides. Pulses of one bank smooth out those of the other.", () => perforated(0.025, 0.104, 0.006), [goes([-1.7, 0, 0], aim([MIDDLE, 0, SILENCER.z], Y))], { inside: true });
  silencer("Steel wool pack", "Steel wool and basalt fibre", "Turns sound into heat. It burns away slowly and is changed every few races.", woolPack,
    [1, -1].map((up) => goes([-1.7, 0, up * 0.17], inSilencer(MIDDLE).multiply(place([0, 0, 0], [up > 0 ? 0 : PI, 0, 0])))), { inside: true });
  silencer("Rear plate", "Titanium sheet, 2.5 mm", "Screwed on, so that the wool can be changed.", rearPlate, [goes([-1.96, 0, 0])]);
  const rim = (x: number, away: number) => around(oval(-0.0001), 0.058).map(([y, z]) => {
    const out = vector([0, Math.abs(y) < STRAIGHT ? 0 : y - Math.sign(y) * STRAIGHT, z]).normalize();
    return goes([away, 0.1 * out.y, 0.1 * out.z], aim([x, y, SILENCER.z + z], spotOf(out), X));
  });
  silencer("Plate rivet", "Steel, 4.8 mm", "The front plate stays on for good.", () => rivet(0.0048), rim(SILENCER.front - 0.008, -1.2));
  silencer("Plate screw", "M5 × 10, stainless", "Undo them all around and the wool pack slides out to the rear.", () => bolt(5, 10, "socket", FINISH.steel), rim(SILENCER.rear + 0.008, -1.96));

  const tail = into(parts, "Tail pipes and hangers");
  const onTails = (away: number, inner: (hand: Hand) => Matrix4 = () => HERE) =>
    HANDS.map((hand) => goes([away, 0, 0], aim([SILENCER.rear - 0.012, hand * EXHAUST.end[1], SILENCER.z], BACK).multiply(inner(hand))));
  tail("Tail pipe", "Titanium, 108 mm", "Leads the gas out through the tail. It ends behind the body, so that no gas is sucked into the cockpit.", tailPipe, onTails(-2.2));
  tail("Tail pipe clamp", "Stainless steel, 98 mm", "Squeezes the slotted end of the tail pipe onto the silencer.", () => hoseClamp(SILENCER.core + 0.0044),
    onTails(-2.1, (hand) => place([0, 0, 0.011], [0, 0, hand > 0 ? PI - 0.6 : 0.6])));
  const hang = (away: Spot, at: Spot, along: Spot) => HANDS.map((hand) => goes(across(away, hand), aim(across(at, hand), across(along, hand))));
  tail("Hanger bracket", "Sheet steel, 3 mm", "Screwed to the rear plate of the chassis.", hangerBracket, HANDS.map((hand) => goes([-1.36, 0, 0.36], place([0, hand * HANGER[1], 0]))));
  tail("Hanger rubber", "Heat-resistant rubber", "The silencer swings a little in it instead of tearing off its lugs.", hangerRubber, hang([-1.4, 0, 0.2], HANGER, Y));
  const eyes = [[0, 0.2], [0.028, 0.36]] as const;
  tail("Hanger bolt", "M6 × 35", "Two for each rubber: one in the bracket, one in the lugs of the silencer.", () => bolt(6, 35, "hex", FINISH.steel),
    eyes.flatMap(([up, away]) => hang([-1.4, 0.12, away], plus(HANGER, [0, 0.0122, up]), Y)));
  tail("Hanger nut", "M6, self-locking", "The locking ring holds it even though the silencer never stops shaking.", () => nut(6), eyes.flatMap(([up, away]) => hang([-1.4, -0.06, away], plus(HANGER, [0, -0.0122, up]), [0, -1, 0])));
  tail("Bracket screw", "M6 × 16", "Two on each side, in the milled plate behind the gearbox.", () => bolt(6, 16),
    HANDS.flatMap((hand) => HANDS.map((k) => goes([-1.58, 0, 0.36], aim([-1.7095, hand * HANGER[1] + k * 0.0115, 0.6785], BACK)))));
  tail("Lower heat shield", "Aluminium, dimpled, 1.2 mm", "Keeps the crash box below from cooking.", lowerShield, [goes([-1.4, 0, -0.36])]);
  tail("Shield spacer", "Steel, 14 mm", "Leaves a layer of air, which stops heat better than metal.", () => solid(tube(0.005, 0.0027, -0.0145, 0, 14), FINISH.steel), LOWER_SEATS.map(([x, y]) => goes([-1.4, 0, -0.28], place([x, y, 0.458]))));
  tail("Lower shield screw", "M5 × 20", "Holds shield and spacer to the shell.", () => bolt(5, 20, "socket", FINISH.steel), LOWER_SEATS.map(([x, y]) => goes([-1.4, 0, -0.44], place([x, y, 0.4418], [PI, 0, 0]))));
  return { id: "exhaust", name: "Exhaust system", origin: [0, 0, 0], out: [-1.15, 0, 0.6], parts };
}

// Cooling. The radiator leans forwards, so that the hot air rises to the outlets in the bonnet. In its axes x points to the left, y up and z to the front.

const LEAN = 0.17;
const RADIATOR = aim([2.052, 0, 0.36], [cos(LEAN), 0, -sin(LEAN)]);
/** Middle of the tanks at both ends, and how high the hoses join them: hot at the left, cold at the right. */
const TANK = { x: 0.49, neck: 0.019, hot: 0.085, cold: -0.1, reach: -0.064 };
const neckOf = (hand: Hand) => (hand > 0 ? TANK.hot : TANK.cold);
/** Middle of a fan, seen from the middle of the radiator, and radius of its opening. */
const FAN = { x: 0.222, radius: 0.1435, plate: -0.0525, arms: -0.078 };

/** The folded sheet between two tubes of a cooler: `width` along x, `height` along y, `depth` along z. */
function folds(width: number, height: number, depth: number, pitch: number, y: number): Vector3[] {
  const count = 2 * Math.round(width / pitch);
  const at = (i: number, z: number) => new Vector3(-width / 2 + (i * width) / count, y + ((i % 2 ? 1 : -1) * height) / 2, (z * depth) / 2);
  return Array.from({ length: count }, (_, i) => {
    const [a, b, c, d] = [at(i, -1), at(i + 1, -1), at(i + 1, 1), at(i, 1)];
    return [a, b, c, a, c, d, c, b, a, d, c, a];
  }).flat();
}

/** Flat tubes along x with folded fins between them. */
function coolerCore(width: number, height: number, depth: number, tubes: number, pitch: number): Solid {
  const step = height / (tubes - 1);
  const [flat, body] = [cut(rounded(depth, 0.0026, 0.0012), width), new Solid()];
  for (let i = 0; i < tubes; i++) body.add(flat, SATIN, aim([0, i * step - height / 2, 0], X, Y));
  const rows = Array.from({ length: tubes - 1 }, (_, i) => folds(width, step - 0.0026, depth - 0.003, pitch, (i + 0.5) * step - height / 2));
  return body.add(sheet(rows.flat()), FINS);
}

function radiatorCore(): BufferGeometry {
  const core = coolerCore(0.914, 0.314, 0.044, 22, 0.0104);
  for (const up of HANDS) {
    core.add(block(0.916, 0.0045, 0.05, 0.0008), SATIN, place([0, up * 0.1605, 0])).add(block(0.916, 0.008, 0.002, 0.0004), SATIN, place([0, up * 0.1585, 0.024]));
    core.add(block(0.004, 0.33, 0.052, 0.0008), SATIN, place([up * 0.4575, 0, 0]));
    for (const x of HANDS) core.add(rod(0.0065, 0, 0.014, 14), FINISH.milled, aim([x * 0.36, up * 0.1625, 0], [0, up, 0]));
  }
  return core.build();
}

function endTank(hand: Hand): BufferGeometry {
  const { x, neck, reach } = TANK;
  const [side, up] = [hand * x, neckOf(hand)];
  const cast = carve(0,
    join(0.006, box([0.064, 0.334, 0.05], 0.014, [side, 0, 0]), drum([side, up, 0], [side, up, reach], neck, 0.001), ...[-0.12, -0.04, 0.04, 0.12].map((y) => box([0.068, 0.005, 0.054], 0.002, [side, y, 0]))),
    box([0.1, 1, 1], 0, [side - hand * 0.0808, 0, 0]), box([0.054, 0.32, 0.042], 0.01, [side - hand * 0.004, 0, 0]), drum([side, up, 0], [side, up, reach - 0.01], neck - 0.0025, 0));
  const tank = new Solid().put(sculpt(cast, { finish: SATIN, cell: 0.0033, error: 0.0004 }))
    .add(seam(around(rounded(0.05, 0.332, 0.008), 0.006).map(([z, y]) => new Vector3(side - hand * 0.03, y, z)), 0.002), WELD)
    .add(weld(neck, place([side, up, -0.0255])), WELD)
    .add(turned([[neck, -0.003], [neck + 0.0014, 0], [neck, 0.003]], 28), SATIN, place([side, up, reach + 0.005]));
  if (hand > 0) return tank.build();
  // Lowest point: drain. Highest point: way out for air bubbles.
  return tank.add(rod(0.009, -0.036, -0.02, 18), SATIN, place([side, -0.145, 0])).add(rod(0.0085, 0, 0.008, 18), SATIN, aim([side, 0.165, 0], Y)).build();
}

function fanShroud(): BufferGeometry {
  const { x, radius, plate, arms } = FAN;
  const outline = rounded(0.896, 0.318, 0.022);
  const mouths = HANDS.map((hand) => circle(radius, 56, [hand * x, 0]));
  const vents = HANDS.flatMap((side) => [rounded(0.036, 0.07, 0.006, [0, side * 0.11]), rounded(0.04, 0.036, 0.006, [side * 0.42, 0.13]), rounded(0.04, 0.036, 0.006, [side * 0.42, -0.13])]);
  const shroud = new Solid().add(cut(outline, 0.003, [...mouths, ...vents], 0.0006), FINISH.carbon, place([0, 0, plate]))
    .add(cut(outline, 0.028, [rounded(0.891, 0.313, 0.0195)]), FINISH.carbon, place([0, 0, plate + 0.0155]));
  // Flaps open by themselves when the car is fast and more air comes in than the fans can take.
  for (const vent of vents) shroud.add(cut(vent.map(([a, b]): Point => [a * 1.004, b]), 0.0015), FINISH.rubber, place([0, 0, plate - 0.0022]));
  for (const hand of HANDS) {
    shroud.add(turned([[radius, plate], [radius + 0.004, plate], [radius + 0.003, arms - 0.002], [radius + 0.001, arms - 0.004], [radius, arms - 0.002], [radius, plate]], 56), FINISH.carbon, place([hand * x, 0, 0]));
    for (let k = 0; k < 6; k++) {
      const angle = (k * PI) / 3 + 0.3;
      shroud.add(block(0.112, 0.011, 0.004, 0.001), FINISH.carbon, place([hand * x + 0.091 * cos(angle), 0.091 * sin(angle), arms], [0, 0, angle]))
        .add(brick(0.11, 0.003, 0.012), FINISH.carbon, place([hand * x + 0.09 * cos(angle), 0.09 * sin(angle), arms + 0.006], [0, 0, angle]));
    }
    shroud.add(cut(circle(0.039, 32), 0.005, [circle(0.0245, 24), ...MOTOR_SCREWS.map((at) => circle(0.0028, 10, at))], 0.0006), FINISH.carbon, place([hand * x, 0, arms]));
  }
  for (const { at: [a, b, c] } of SHROUD_SCREWS) shroud.add(block(0.02, 0.002, 0.046, 0.0005), FINISH.steel, place([a, b - Math.sign(b) * 0.001, c - 0.009]));
  return shroud.build();
}
const MOTOR_SCREWS = circle(0.0315, 3, [0, 0], 0.8);
const SHROUD_SCREWS = HANDS.flatMap((up) => [-0.42, -0.22, 0, 0.22, 0.42].map((x) => ({ at: [x, up * 0.1652, -0.014] as Spot, along: [0, up, 0] as Spot })));

/** Nine twisted blades in a ring, which keeps the air from slipping around their tips. */
function fan(): BufferGeometry {
  const rotor = new Solid();
  const wing: Point[] = [[0.5, 0], [0.42, 0.045], [0.2, 0.075], [-0.1, 0.075], [-0.35, 0.04], [-0.5, 0], [-0.35, -0.012], [-0.1, 0.012], [0.2, 0.012], [0.42, -0.008]];
  const blade = loft([0.028, 0.055, 0.085, 0.112, 0.134].map((r, i) => {
    const [chord, pitch, sweep] = [0.036 + 0.0045 * i, 0.95 - 0.13 * i, 0.012 * (i - 1) ** 2 * 0.25];
    return wing.map(([a, b]) => new Vector3(r, chord * (a * cos(pitch) - b * sin(pitch)) + sweep, chord * (a * sin(pitch) + b * cos(pitch))));
  }));
  for (let k = 0; k < 9; k++) rotor.add(blade, plastic("#191a1d", 0.42), turnedBy((2 * PI * k) / 9));
  rotor.add(turned([[0.1335, -0.011], [0.1365, -0.012], [0.1365, 0.011], [0.1335, 0.012], [0.1335, -0.011]], 60), plastic("#191a1d", 0.42))
    .add(turned([[0.012, -0.018], [0.034, -0.018], [0.036, -0.014], [0.036, 0.008], [0.031, 0.015], [0.02, 0.018], [0, 0.019]], 36), plastic("#191a1d", 0.42));
  for (let k = 0; k < 9; k++) rotor.add(block(0.013, 0.0016, 0.004, 0.0004), plastic("#191a1d", 0.42), turnedBy((2 * PI * k) / 9).multiply(place([0.0255, 0, 0.0155])));
  // A clip in one place: the rotor was balanced.
  return rotor.add(block(0.004, 0.012, 0.008, 0.0006), FINISH.steel, place([0.1355, 0, 0.008])).add(cut(circle(0.006, 6), 0.004, [], 0.0006), FINISH.steel, place([0, 0, 0.02])).build();
}

function fanMotor(): BufferGeometry {
  const motor = new Solid().add(turned([[0, -0.036], [0.019, -0.036], [0.0235, -0.032], [0.0235, 0]], 32), { ...FINISH.black, rough: 0.35 }).add(rod(0.004, 0, 0.034, 12), FINISH.turned)
    .add(cut(circle(0.0385, 32), 0.003, MOTOR_SCREWS.map((at) => circle(0.0028, 10, at)), 0.0005), FINISH.zinc, place([0, 0, -0.0015]));
  for (let k = 0; k < 8; k++) motor.add(face(rounded(0.0045, 0.012, 0.002)), NIGHT, aim([0.0237 * cos(k * PI / 4), 0.0237 * sin(k * PI / 4), -0.02], [cos(k * PI / 4), sin(k * PI / 4), 0]));
  for (const x of [-0.003, 0.003]) motor.add(hose([[0.012, x, -0.034], [0.018, x, -0.042], [0.05, x - 0.02, -0.036], [0.06, x - 0.08, -0.03], [0.06, x - 0.115, -0.03]], 0.002, 0.012, 7), x > 0 ? RED : FINISH.plastic);
  return motor.put(plug(0.007, "#3a3c40"), aim([0.06, -0.113, -0.03], [0, -1, 0])).build();
}

/** Plug at the end of a cable, which arrives from below at z = 0: grip, coloured locking ring, tongue. */
function plug(r: number, colour: string): BufferGeometry {
  const sides = r > 0.008 ? 24 : 16;
  const shell = new Solid().add(turned([[0.45 * r, -1.6 * r], [0.62 * r, -1.6 * r], [0.7 * r, 0], [r, 0.25 * r], [r, 1.6 * r]], sides - 4), FINISH.plastic)
    .add(turned([[r, 1.55 * r], [1.28 * r, 1.6 * r], [1.32 * r, 1.75 * r], [1.32 * r, 2.65 * r], [1.24 * r, 2.8 * r], [0, 2.8 * r]], sides), anodised(colour));
  const ribs = r > 0.008 ? 14 : 10;
  for (let k = 0; k < ribs; k++) shell.add(brick(0.16 * r, 0.2 * r, 0.85 * r), anodised(colour), turnedBy((2 * PI * k) / ribs).multiply(place([1.34 * r, 0, 2.2 * r])));
  return shell.build();
}

/** Two halves, so that the crash beam in the middle stays free. Seen in the axes of the radiator. */
function inletDuct(): BufferGeometry {
  const duct = new Solid();
  for (const hand of HANDS) {
    const section = ([middle, width, height, z]: readonly number[], inset: number) =>
      rounded(width - 2 * inset, height - 2 * inset, 0.022 - inset, [hand * middle, 0]).map(([x, y]) => new Vector3(x, y, z));
    const stations = [[0.231, 0.452, 0.332, 0.0295], [0.231, 0.448, 0.328, 0.045], [0.231, 0.432, 0.3, 0.1], [0.231, 0.418, 0.262, 0.155], [0.231, 0.414, 0.25, 0.184]];
    duct.add(loft([...stations.map((station) => section(station, 0)), ...stations.toReversed().map((station) => section(station, 0.0022))], true), FINISH.carbon)
      .add(swept(section([0.231, 0.448, 0.328, 0.03], 0), circle(0.004, 7), true), FINISH.rubber).add(swept(section(stations[4], 0.001), circle(0.0024, 7), true), FINISH.carbon);
    // Vanes spread the air over the whole height.
    for (const y of [-0.045, 0.045]) duct.add(block(0.41, 0.0022, 0.11, 0.0006), FINISH.carbon, place([hand * 0.231, y, 0.125]));
    duct.add(print("KEEP CLEAR", 0.012), INK, aim([hand * 0.231, 0.1553, 0.092], [0, 1, 0.27], [0, 0, -1]));
  }
  return duct.build();
}

const radiatorRubber = () =>
  solid(turned([[0.0066, 0], [0.013, 0], [0.013, 0.004], [0.0095, 0.0045], [0.0095, 0.0085], [0.013, 0.009], [0.013, 0.013], [0.0066, 0.013], [0.0066, 0]], 20), FINISH.rubber);
const drainPlug = () => new Solid().put(washer(10, FINISH.copper)).put(bolt(10, 12, "hex", FINISH.anodisedBlue), place([0, 0, 0.0016])).build();

// Water pipes. Behind the radiator they pass the cross plate, turn in front of the tub and run through its tunnel to the niche behind the seats.

const WATER = { radius: 0.019, y: 0.385, join: 1.0, end: -0.13 };
/** Both pipes run on the left half of the tunnel, because the belts of the longest engine reach into the niche on the right. */
const laneOf = (hand: Hand): Point => (hand > 0 ? [0.068, 0.185] : [0.044, 0.2415]);
const alongNeck = (hand: Hand, z: number) => seen(RADIATOR, [hand * TANK.x, neckOf(hand), z]);
const frontPipe = (hand: Hand): Spot[] => [
  [1.715, hand * WATER.y, 0.348], [1.55, hand * WATER.y, 0.32], [1.085, hand * WATER.y, 0.25], [1.085, ...laneOf(hand)], [WATER.join, ...laneOf(hand)],
];
const hoseFront = (hand: Hand): Spot[] => [alongNeck(hand, -0.034), alongNeck(hand, -0.1), [1.815, hand * 0.4, 0.37], [1.76, hand * WATER.y, 0.355], [1.69, hand * WATER.y, 0.3437]];
/** The coupling ends in an elbow that points down and towards the middle. */
const ELBOW = { start: [-0.268, 0.262, 0.42] as Spot, along: [0, 0.689, 0.725] as Spot };
const onElbow = (hand: Hand, far: number) => across(spotOf(vector(ELBOW.start).addScaledVector(vector(ELBOW.along), far)), hand);
/** Up the niche behind the seats: the left one under the front end of the engine, the right one over it. */
const hoseRear = (hand: Hand): Spot[] => [
  [WATER.end + 0.028, ...laneOf(hand)], [-0.2105, ...laneOf(hand)],
  ...(hand > 0 ? [[-0.2105, 0.2505, 0.22], [-0.2105, 0.2505, 0.36]] : [[-0.2105, 0.044, 0.345], [-0.2105, -0.17, 0.345], [-0.2105, -0.2505, 0.375]]) as Spot[],
  onElbow(hand, 0), onElbow(hand, 0.03),
];
/** Where hoses are clamped: point, direction, how far the clamp goes, and in the narrow tunnel where its screw points. */
const HOSE_JOINTS = (hand: Hand): readonly (readonly [Spot, Spot, Spot, number?])[] => [
  [alongNeck(hand, -0.049), between(alongNeck(hand, 0), alongNeck(hand, -1)), [0.32, 0.42 * hand, 0.1]],
  [[1.705, hand * WATER.y, 0.3463], [1, 0, 0.17], [0.05, 0.42 * hand, 0.1]],
  [[WATER.join + 0.018, ...laneOf(hand)], X, [0.06, 0, -0.34], hand > 0 ? -2.4 : PI],
  [[WATER.join - 0.018, ...laneOf(hand)], X, [-0.06, 0, -0.34], hand > 0 ? -2.4 : PI],
  [[WATER.end + 0.012, ...laneOf(hand)], X, [-0.02, 0.3 * hand, -0.16], hand > 0 ? -2.4 : PI],
  [onElbow(hand, 0.019), across(ELBOW.along, hand), [-0.12, 0.3 * hand, 0.03]],
];

const pair = (one: (hand: Hand) => Solid) => () => one(1).put(one(-1).build()).build();
const waterPipe = (body: Solid, points: readonly Spot[]) => {
  const middle = bent(points, 0.055, 6);
  body.add(swept(middle, circle(WATER.radius, 24)), PIPEWORK).add(swept(middle, circle(WATER.radius - 0.0015, 14).reverse()), PIPEWORK);
  for (const [i, k] of [[0, 1], [middle.length - 1, middle.length - 2]]) {
    const inwards = middle[k].clone().sub(middle[i]).normalize();
    body.add(turned([[WATER.radius, -0.003], [WATER.radius + 0.0015, 0], [WATER.radius, 0.003]], 24), PIPEWORK, aim(spotOf(middle[i].clone().addScaledVector(inwards, 0.004)), spotOf(inwards)));
  }
  return body;
};
/** A silicone hose with the fabric showing at its ends. */
const siliconeHose = (points: readonly Spot[]) => {
  const middle = bent(points, 0.045, 6);
  return new Solid().add(swept(middle, circle(WATER.radius + 0.0042, 24)), SILICONE).add(swept(middle, circle(WATER.radius, 14).reverse()), FINISH.rubber)
    .add(cut(circle(WATER.radius + 0.0042, 24), 0.0006, [circle(WATER.radius, 24)]), FINISH.rubber, aim(points[0], between(points[0], points[1])))
    .add(cut(circle(WATER.radius + 0.0042, 24), 0.0006, [circle(WATER.radius, 24)]), FINISH.rubber, aim(points[points.length - 1], between(points[points.length - 1], points[points.length - 2])));
};

function frontWaterPipes(hand: Hand): Solid {
  const pipes = waterPipe(new Solid(), frontPipe(hand));
  const [from, to]: Spot[] = [[1.085, hand * WATER.y, 0.25], [1.085, ...laneOf(hand)]];
  for (const share of [0.25, 0.75]) pipes.add(weld(WATER.radius, aim(spotOf(vector(from).lerp(vector(to), share)), between(from, to))), WELD);
  // The header tank feeds the cold side.
  return hand > 0 ? pipes : pipes.add(rod(0.008, 0, 0.036, 16), PIPEWORK, place([1.655, -WATER.y, 0.338])).add(weld(0.008, place([1.655, -WATER.y, 0.3578])), WELD);
}

function waterCoupling(hand: Hand): Solid {
  const [x, y, z] = hand > 0 ? COUPLINGS.waterOut : COUPLINGS.waterBack;
  const elbow = bent([onElbow(hand, 0), [-0.268, y, z], [x + 0.006, y, z]], 0.024, 7);
  return new Solid().add(swept(elbow, circle(0.0185, 24)), FINISH.milled).add(turned([[0.0185, -0.003], [0.02, 0], [0.0185, 0.003]], 24), FINISH.milled, aim(onElbow(hand, 0.004), across(ELBOW.along, hand)))
    .add(turned([[0.0185, 0], [0.0245, 0], [0.0255, 0.001], [0.0255, 0.009], [0.0245, 0.01], [0.017, 0.01], [0.017, 0.004], [0, 0.004]], 32), FINISH.anodisedBlue, aim([x + 0.01, y, z], BACK));
}

/** Header tank: highest point of the water, behind the right side of the radiator. */
const HEADER: Spot = [1.842, -0.43, 0.533];
function headerTank(): BufferGeometry {
  const [x, y, z] = HEADER;
  const axes = aim(HEADER, Y);
  const tank = new Solid().add(turned([[0, -0.1], [0.028, -0.099], [0.042, -0.092], [0.047, -0.08], [0.047, 0.08], [0.042, 0.092], [0.028, 0.099], [0, 0.1]], 36), SATIN, axes)
    .add(weld(0.0465, axes.clone().multiply(place([0, 0, -0.081]))), WELD).add(weld(0.0465, axes.clone().multiply(place([0, 0, 0.081]))), WELD)
    .add(tube(0.018, 0.0155, 0.04, 0.056, 28), SATIN, place([x, y - 0.045, z])).add(face(circle(0.0155, 28)), plastic("#1d5a3a", 0.05), place([x, y - 0.045, z + 0.0472])).add(weld(0.018, place([x, y - 0.045, z + 0.0452])), WELD)
    .add(rod(0.0085, -0.056, -0.04, 16), SATIN, place([x, y + 0.07, z])).add(rod(0.0085, 0.099, 0.108, 16), SATIN, aim([x, y, z + 0.022], [0, -1, 0]))
    .add(print("COOLANT", 0.012), NIGHT, aim([x - 0.0472, y, z + 0.004], BACK)).add(print("OPEN WHEN COLD", 0.0065), RED, aim([x - 0.0472, y, z - 0.012], BACK));
  for (const k of HANDS) {
    tank.add(tube(0.0485, 0.0471, -0.007, 0.007, 36), FINISH.steel, axes.clone().multiply(place([0, 0, k * 0.055])))
      .add(cut(hull([[1.7925, 0.452], [1.7925, 0.468], [1.8, 0.5], [1.81, 0.497]]), 0.014), FINISH.steel, new Matrix4().makeBasis(vector(X), vector(Z), vector([0, -1, 0])).setPosition(0, y + k * 0.055, 0));
  }
  return tank.build();
}
function pressureCap(): BufferGeometry {
  const cap = new Solid().add(turned([[0.0155, -0.006], [0.0225, -0.006], [0.0235, -0.004], [0.0235, 0.006], [0.021, 0.0085], [0, 0.0095]], 30), FINISH.anodisedBlue)
    .add(turned([[0, -0.0125], [0.0085, -0.0125], [0.0145, -0.0095], [0.0145, -0.006]], 24), FINISH.bronze).add(print("1.8 BAR", 0.0048), INK, place([0, 0, 0.0097]));
  for (const k of HANDS) cap.add(block(0.013, 0.009, 0.01, 0.002), FINISH.anodisedBlue, place([k * 0.0265, 0, 0]));
  return cap.build();
}
function headerLines(): BufferGeometry {
  const [x, y, z] = HEADER;
  const lines = line(new Solid(), [[x, y + 0.07, z - 0.056], [x, y + 0.07, 0.41], [1.71, -0.372, 0.41], [1.655, -WATER.y, 0.405], [1.655, -WATER.y, 0.374]], 0.0062, CLOTH, 0.03);
  const top = seen(RADIATOR, [-TANK.x, 0.173, 0]);
  return line(lines, [top, plus(top, [0.004, 0, 0.03]), [1.95, -0.566, 0.572], [x, -0.572, z + 0.022], [x, y - 0.108, z + 0.022]], 0.0048, CLOTH, 0.024).build();
}

/** Aluminium hose end in the colours of every race car: it is screwed on at z = 0 and the hose, of this radius, leaves downwards. */
function fitting(r: number): BufferGeometry {
  return new Solid()
    .add(turned([[r, -5.2 * r], [1.4 * r, -5.2 * r], [1.55 * r, -4.9 * r], [1.55 * r, -3.3 * r], [1.4 * r, -3.1 * r]], 16), FINISH.anodisedRed)
    .add(cut(circle(1.72 * r, 6), 1.1 * r, [], 0.12 * r), FINISH.anodisedRed, place([0, 0, -2.6 * r]))
    .add(turned([[1.3 * r, -2.1 * r], [1.3 * r, -1.7 * r]], 16), FINISH.turned)
    .add(cut(circle(1.85 * r, 6, [0, 0], 0.3), 1.2 * r, [], 0.12 * r), FINISH.anodisedBlue, place([0, 0, -1.1 * r]))
    .add(turned([[1.55 * r, -0.5 * r], [1.55 * r, -0.1 * r], [1.45 * r, 0], [0, 0]], 16), FINISH.anodisedBlue).build();
}

/** Adds a hose with a hose end on either side. */
function line(body: Solid, points: readonly Spot[], radius: number, finish = BRAID, reach = 0.05): Solid {
  const [from, second, before, to] = [points[0], points[1], points[points.length - 2], points[points.length - 1]];
  return body.add(hose(points, radius, reach, 12), finish).put(fitting(radius), aim(from, between(second, from))).put(fitting(radius), aim(to, between(before, to)));
}

// Oil

const [TANK_X, TANK_Y] = [ROOM.oilTank.at[0] - 0.015, ROOM.oilTank.at[1]];
/** The tank stands on its own axes, with heights above the ground. Its pipes touch the wall like a tangent. */
const OIL = { radius: 0.08, rim: 0.646, tangent: COUPLINGS.oilToPump[0] - TANK_X, out: COUPLINGS.oilToPump[2], in: 0.58, bands: [0.3, 0.52] };
const onOil = (z = 0) => place([TANK_X, TANK_Y, z]);

function oilTank(): BufferGeometry {
  const { radius, rim, tangent, out } = OIL;
  const profile: Point[] = [
    [0, 0.174], [0.03, 0.174], [0.036, 0.182], [radius - 0.004, 0.214], [radius, 0.222], [radius, rim - 0.008], [radius + 0.006, rim - 0.005], [radius + 0.006, rim], [radius - 0.002, rim],
    [radius - 0.002, 0.223], [radius - 0.006, 0.216], [0.034, 0.185], [0, 0.178],
  ];
  const tank = new Solid().add(turned(profile, 48), SATIN).add(weld(radius, place([0, 0, 0.222])), WELD)
    .add(seam(Array.from({ length: 130 }, (_, i) => new Vector3(-radius * 0.94, radius * 0.342, 0.226 + i * 0.0031)), 0.0017, false), WELD)
    .add(rod(0.0135, 0.02, 0.078, 22), SATIN, aim([tangent, 0, out], Y)).add(rod(0.0115, 0.02, 0.07, 22), SATIN, aim([tangent, 0, OIL.in], [0, -1, 0]))
    .add(cut(circle(0.012, 6), 0.007, [], 0.0008), FINISH.anodisedBlue, place([0, 0, 0.171]));
  // Where the pipes run into the round wall.
  for (const [z, r, way] of [[out, 0.0135, 1], [OIL.in, 0.0115, -1]]) tank.add(weld(r + 0.0004, aim([tangent, way * 0.034, z], [0.35, way, 0])), WELD);
  // The scale beside the sight tube, on the side that is seen when the engine cover is off.
  const mark = (z: number, height: number, text: string) => tank.add(print(text, height), NIGHT, aim([-0.82 * (radius + 0.0004), 0.572 * (radius + 0.0004), z], [-0.82, 0.572, 0], [-0.572, -0.82, 0]));
  mark(0.41, 0.014, "OIL 10W-60");
  for (const at of SIGHT.ends) tank.add(rod(0.006, 0, 0.016, 14), SATIN, aim([...SIGHT.on(radius - 0.002), at] as Spot, [...SIGHT.on(1), 0] as Spot));
  return tank.build();
}
/** Runs up the rear side of the tank. */
const SIGHT = { ends: [0.262, 0.56], on: (r: number): [number, number] => [-0.985 * r, -0.174 * r] };
function sightTube(): BufferGeometry {
  const [low, high] = SIGHT.ends;
  const [x, y] = SIGHT.on(OIL.radius + 0.0185);
  const sight = new Solid().add(rod(0.0052, low + 0.008, low + 0.19, 14), GLASS).add(tube(0.0056, 0.0046, low + 0.19, high - 0.008, 14), plastic("#e6e2d2", 0.12));
  for (const z of [low, high]) sight.add(cut(rounded(0.016, 0.016, 0.003), 0.02, [], 0.0012), FINISH.anodisedBlue, place([0, 0, z])).add(cut(circle(0.0065, 6), 0.008, [], 0.0008), FINISH.steel, place([0, 0, z + (z === low ? -0.013 : 0.013)]));
  for (const [z, colour] of [[low + 0.11, FINISH.anodisedRed], [low + 0.22, FINISH.anodisedRed]] as const) sight.add(tube(0.0072, 0.0057, -0.0018, 0.0018, 16), colour, place([0, 0, z]));
  return sight.build().translate(x, y, 0);
}

/** Oil and air arrive together and circle down the wall; the air stays in the middle. Plates below stop the oil from surging. */
function swirlPot(): BufferGeometry {
  const pot = new Solid().add(turned([[0.048, 0.5], [0.048, 0.61], [0.046, 0.61], [0.046, 0.501], [0.02, 0.47], [0.0215, 0.469], [0.048, 0.5]], 36), SATIN);
  const ramp = Array.from({ length: 40 }, (_, i) => {
    const [angle, z] = [-1.5 - i * 0.24, 0.6 - i * 0.0022];
    return [[0.0485, 0], [0.0765, 0.001], [0.0765, 0.0025], [0.0485, 0.0015]].map(([r, up]) => new Vector3(r * cos(angle), r * sin(angle), z + up));
  });
  pot.add(loft(ramp.toReversed()), SATIN);
  for (const z of [0.285, 0.36, 0.43]) {
    const holes = [0.03, 0.05, 0.066].flatMap((r, i) => circle(r, 8 + 6 * i).map((at) => circle(0.0045, 8, at)));
    pot.add(cut(circle(0.0765, 40), 0.0016, [circle(0.014, 16), ...holes]), SATIN, place([0, 0, z]));
  }
  for (let k = 0; k < 3; k++) pot.add(rod(0.0028, 0.25, 0.5, 8), FINISH.steel, turnedBy((k * 2 * PI) / 3 + 0.5).multiply(place([0.04, 0, 0])));
  return pot.build();
}

function oilTankLid(): BufferGeometry {
  const { radius, rim } = OIL;
  return new Solid().add(turned([[radius - 0.0025, rim - 0.01], [radius - 0.0025, rim], [radius + 0.006, rim], [radius + 0.006, rim + 0.004], [radius - 0.008, rim + 0.007], [0.05, rim + 0.011], [0, rim + 0.012]], 48), FINISH.turned)
    .add(turned([[radius + 0.0055, rim - 0.006], [radius + 0.0085, rim - 0.003], [radius + 0.0085, rim + 0.003], [radius + 0.0055, rim + 0.0055]], 48), FINISH.steel)
    .add(block(0.022, 0.012, 0.011, 0.0015), FINISH.steel, place([0, radius + 0.014, rim])).put(bolt(5, 24, "hex", FINISH.steel), aim([0.012, radius + 0.015, rim], X))
    .add(turned([[0, 0.655], [0.03, 0.655], [0.031, 0.658], [0.031, 0.672], [0.029, 0.675], [0, 0.675]], 24), FINISH.anodisedBlue, place([-0.022, -0.018, 0]))
    .add(block(0.05, 0.006, 0.007, 0.0015), FINISH.anodisedBlue, place([-0.022, -0.018, 0.678])).add(rod(0.009, 0.65, 0.662, 16), FINISH.milled, place([0.04, 0.012, 0])).build();
}

/** Bands around the tank and a frame that is bolted to the wall behind the seats. */
function oilTankBracket(): BufferGeometry {
  const frame = new Solid();
  const front = CELL.back - 0.0055 - TANK_X;
  for (const z of OIL.bands) {
    frame.add(tube(OIL.radius + 0.0018, OIL.radius + 0.0002, z - 0.009, z + 0.009, 44), FINISH.steel).add(tube(OIL.radius + 0.0002, OIL.radius + 0.0001, z - 0.0105, z + 0.0105, 44), FINISH.rubber);
    for (const y of [0.05, -0.05]) frame.add(cut(rounded(0.022, 0.004, 0.001), front - 0.064), { ...FINISH.black, rough: 0.5 }, aim([(front + 0.064) / 2, y, z], X, Y));
  }
  const wall = rounded(0.13, 0.3, 0.012, [0, 0.41]);
  frame.add(cut(wall, 0.004, [rounded(0.085, 0.16, 0.02, [0, 0.41]), ...WALL_BOLTS.map(([y, z]) => circle(0.0034, 12, [y, z]))], 0.0008), { ...FINISH.black, rough: 0.5 }, aim([front, 0, 0], X));
  return frame.build();
}
const WALL_BOLTS: readonly Point[] = HANDS.flatMap((y) => [0.274, 0.546].map((z): Point => [y * 0.05, z]));

/** Oil mist from the tank ends here instead of on the track. */
const CATCH: Spot = [-0.325, -0.6, 0.4];
function catchCan(): BufferGeometry {
  const [x, y, z] = CATCH;
  const can = new Solid();
  const axes = place(CATCH);
  can.add(turned([[0, 0], [0.027, 0], [0.032, 0.004], [0.032, 0.088], [0.028, 0.094], [0, 0.095]], 32), { ...FINISH.black, rough: 0.35 }, axes).add(weld(0.0315, axes.clone().multiply(place([0, 0, 0.089]))), WELD)
    .add(rod(0.007, -0.012, 0, 12), FINISH.anodisedBlue, axes).add(print("OIL CATCH", 0.008), INK, aim([x - 0.0323, y, z + 0.045], BACK))
    .add(rod(0.0095, 0.094, 0.104, 16), FINISH.anodisedBlue, axes);
  // A small cotton filter lets the air out.
  const pleats = Array.from({ length: 48 }, (_, i): Point => circle(i % 2 ? 0.0185 : 0.0155, 48)[i]);
  can.add(cut(pleats, 0.03), RED, axes.clone().multiply(place([0, 0, 0.123]))).add(turned([[0.012, 0.102], [0.0205, 0.103], [0.0205, 0.109], [0.012, 0.109]], 24), FINISH.rubber, axes)
    .add(turned([[0.0205, 0.137], [0.0205, 0.142], [0.017, 0.146], [0, 0.146]], 24), FINISH.rubber, axes);
  return line(can, [[TANK_X + 0.04, TANK_Y + 0.012, 0.662], [TANK_X + 0.04, TANK_Y + 0.012, 0.7], [-0.37, -0.615, 0.68], [-0.374, -0.615, 0.5], [-0.372, -0.605, 0.478], [x - 0.031, y - 0.002, 0.478]], 0.0062, CLOTH, 0.028).build();
}

/** The same cooler serves engine and gearbox. Its pipes look along z, near the edge at -x. */
const COOLER = { x: -0.112, y: 0.07, reach: 0.034 };
const [ENGINE_COOLER, GEARBOX_COOLER] = [aim([-0.42, -0.8, 0.36], Y), aim([-0.42, 0.8, 0.36], [0, -1, 0])];
const COOLER_FEET: readonly Point[] = HANDS.flatMap((x) => HANDS.map((y): Point => [x * 0.112, y * 0.131]));
function oilCooler(): BufferGeometry {
  const cooler = coolerCore(0.196, 0.218, 0.036, 14, 0.0078);
  for (const up of HANDS) {
    cooler.add(block(0.2, 0.004, 0.042, 0.0008), SATIN, place([0, up * 0.1125, 0])).add(cut(rounded(0.026, 0.042, 0.008), 0.232, [], 0.002), SATIN, aim([up * 0.111, 0, 0], Y))
      .add(seam(around(rounded(0.043, 0.226, 0.006), 0.0055).map(([z, y]) => new Vector3(up * 0.0985, y, z)), 0.0016), WELD)
      .add(cut(circle(0.0125, 24), COOLER.reach - 0.02, [], 0.001), SATIN, place([COOLER.x, up * COOLER.y, (COOLER.reach + 0.019) / 2])).add(weld(0.0125, place([COOLER.x, up * COOLER.y, 0.0213])), WELD);
  }
  for (const [x, y] of COOLER_FEET) cooler.add(cut(rounded(0.024, 0.036, 0.006), 0.003, [circle(0.0068, 16, [0, Math.sign(y) * 0.006])], 0.0005), FINISH.steel, place([x, y - Math.sign(y) * 0.006, 0]));
  return cooler.add(print("SIL COOLING", 0.011), NIGHT, aim([0.111, 0, 0.0212], Z, BACK)).build();
}
const coolerRubber = () => new Solid().put(bolt(6, 34, "socket"), place([0, 0, 0.0095])).put(washer(6), place([0, 0, 0.0085]))
  .add(turned([[0.0032, -0.0085], [0.0105, -0.0085], [0.0105, -0.002], [0.0066, -0.0016], [0.0066, 0.0016], [0.0105, 0.002], [0.0105, 0.0085], [0.0032, 0.0085]], 18), FINISH.rubber).build();
const coolerPort = (axes: Matrix4, up: Hand, out = 0) => seen(axes, [COOLER.x, up * COOLER.y, COOLER.reach + out]);

function engineOilHoses(): BufferGeometry {
  const [low, high] = [coolerPort(ENGINE_COOLER, -1), coolerPort(ENGINE_COOLER, 1)];
  const [x, y, z] = COUPLINGS.oilToTank;
  const first = line(new Solid(), [[x, y - 0.034, z], [x, y - 0.074, z], [-0.392, -0.58, z - 0.005], [-0.36, -0.665, 0.31], [low[0], -0.69, low[2]], low], 0.0095, BRAID, 0.03);
  return line(first, [high, plus(high, [0, 0.055, 0]), [-0.325, -0.7, 0.51], [-0.38, -0.725, 0.56], [-0.44, -0.725, OIL.in], [TANK_X + OIL.tangent, TANK_Y - 0.07, OIL.in]], 0.0095, BRAID, 0.03).build();
}

function gearboxOilHoses(): BufferGeometry {
  const { out, back } = GEARBOX_OIL;
  const way = (z: number, low: number): Spot[] => [[-1.36, 0.203, z], [-1.12, 0.21, z], [-1.06, 0.34, 0.5 * (z + 0.36)], [-0.95, 0.53, 0.36], [-0.8, 0.572, low], [-0.66, 0.598, low], [-0.56, 0.635, low]];
  const [low, high] = [coolerPort(GEARBOX_COOLER, -1), coolerPort(GEARBOX_COOLER, 1)];
  const first = line(new Solid(), [plus(out, [0.026, 0, 0]), plus(out, [0.13, 0, 0]), ...way(0.389, 0.285), [low[0], 0.7, low[2]], low], 0.0085, CLOTH, 0.05);
  return line(first, [plus(back, [0.026, 0, 0]), plus(back, [0.08, 0, 0]), ...way(0.411, 0.44), [high[0], 0.7, high[2]], high], 0.0085, CLOTH, 0.05).build();
}

/** Sealed on both sides as soon as they are pulled apart. The face lies at z = 0. */
const dryBreak = () => new Solid().add(turned([[0.0125, -0.036], [0.0125, -0.028], [0.0165, -0.026], [0.0165, -0.02]], 24), FINISH.milled)
  .add(turned([[0.0175, -0.022], [0.019, -0.021], [0.019, -0.003], [0.0175, -0.0015], [0.0145, -0.0015], [0.0145, -0.006], [0, -0.006]], 30), FINISH.anodisedBlue)
  .add(turned([[0.019, -0.014], [0.0202, -0.013], [0.0202, -0.009], [0.019, -0.008]], 30), FINISH.anodisedRed).add(turned([[0.009, -0.006], [0.008, -0.003], [0, -0.002]], 20), FINISH.turned).build();

// Fuel. The safety cell lies in front of the pedals, between the tubes of the front subframe.

const [CELL_X] = ROOM.fuelCell.at;
const FUEL = { bottom: 0.305, top: 0.565, plate: 0.5735, width: 0.6, depth: 0.48 };
/** Where things stand on the plate, seen from its middle. */
const ON_PLATE = { fill: [-0.14, 0], feed: [0, 0.095], power: [0.1, 0.07], vent: [0.12, -0.05], level: [0.095, 0] } satisfies Record<string, Point>;
const onPlate = ([x, y]: Point, z: number = FUEL.plate + 0.003) => place([CELL_X + x, y, z]);
const PLATE_BOLTS = around(rounded(0.374, 0.274, 0.042), 0.053);

function fuelContainer(): BufferGeometry {
  const { bottom, top, width, depth } = FUEL;
  const wall = rounded(width, depth, 0.03);
  const crate = new Solid().add(cut(wall, top - bottom - 0.004, [rounded(width - 0.006, depth - 0.006, 0.027)]), FINISH.carbon, place([CELL_X, 0, (top + bottom) / 2]))
    .add(cut(wall, 0.003, [], 0.001), FINISH.carbon, place([CELL_X, 0, bottom + 0.0015])).add(cut(wall, 0.004, [rounded(0.35, 0.25, 0.04)], 0.001), FINISH.carbon, place([CELL_X, 0, top - 0.002]));
  // Pressed ribs, and the plates that every inspector looks for first.
  for (const k of [-0.2, -0.1, 0.1, 0.2]) for (const hand of HANDS) crate.add(block(0.018, 0.0036, 0.2, 0.001), FINISH.carbon, place([CELL_X + k, hand * (depth / 2 + 0.0008), 0.435]));
  for (const hand of HANDS) {
    const label = (y: number, z: number) => aim([CELL_X + hand * (width / 2 + 0.0004), 0, 0.44], [hand, 0, 0]).multiply(place([0, y, z]));
    crate.add(cut(rounded(0.2, 0.09, 0.006), 0.0008), plastic("#d8b21e"), label(0, 0)).add(print("FUEL 102 L", 0.018), NIGHT, label(0.018, 0.0005))
      .add(print("SAFETY CELL FT3-1999", 0.0085), NIGHT, label(-0.008, 0.0005)).add(print("REPLACE 2028-06", 0.0085), RED, label(-0.028, 0.0005));
  }
  return crate.build();
}

function bladder(): BufferGeometry {
  const { bottom, top, width, depth } = FUEL;
  const [height, middle] = [top - bottom - 0.012, (top + bottom) / 2 - 0.001];
  const round = 0.032;
  const skin = { ...FINISH.rubber, colour: "#19191b" };
  const level = (inset: number, z: number) =>
    rounded(width - 0.012 - 2 * inset, depth - 0.012 - 2 * inset, 0.045 - inset).map(([x, y]) => new Vector3(CELL_X + x, y, middle + z));
  // From the floor up the wall and in to the opening, with soft edges.
  const edge = (degrees: number, up: Hand) => level(round * (1 - cos((degrees * PI) / 180)), up * (height / 2 - round * (1 - sin((degrees * PI) / 180))));
  const mouth = rounded(0.33, 0.23, 0.036).map(([x, y]) => new Vector3(CELL_X + x, y, middle + height / 2));
  const wall = [...[90, 65, 40, 20, 0].map((degrees) => edge(degrees, -1)), ...[0, 20, 40, 65, 90].map((degrees) => edge(degrees, 1)), mouth];
  const bag = new Solid().add(loft(wall), skin).add(loft(wall.toReversed()), skin).add(cut(rounded(width - 0.07, depth - 0.07, 0.02), 0.002), skin, place([CELL_X, 0, middle - height / 2 + 0.001]));
  for (const x of [-0.2, -0.1, 0.1, 0.2]) for (const hand of HANDS) bag.add(hose([[CELL_X + x, hand * 0.2335, bottom + 0.045], [CELL_X + x, hand * 0.2335, top - 0.045]], 0.003, 0.01, 8), skin);
  return bag.add(cut(rounded(0.348, 0.248, 0.04), 0.004, [rounded(0.33, 0.23, 0.036)], 0.0008), FINISH.milled, place([CELL_X, 0, top - 0.0065])).build();
}

/** One quarter; the middle stays free for the collector and the lift pumps. */
function foamBlock(): BufferGeometry {
  const quarter: Point[] = [[0.276, 0.03], [0.276, 0.216], [0.008, 0.216], ...arc(0.07, 83.4, 25.4, 8)];
  return solid(cut(quarter, 0.216, [], 0.004), FOAM);
}

function fuelPump(length: number): BufferGeometry {
  return new Solid().add(turned([[0.006, 0], [0.0165, 0.001], [0.0185, 0.004], [0.0185, 0.02]], 24), FINISH.plastic).add(turned([[0.019, 0.02], [0.019, length - 0.014]], 24), FINISH.zinc)
    .add(turned([[0.0185, length - 0.014], [0.0185, length - 0.004], [0.015, length], [0.0045, length], [0.0045, length + 0.014], [0.0055, length + 0.015], [0.0045, length + 0.018], [0, length + 0.018]], 24), FINISH.plastic)
    .add(block(0.012, 0.007, 0.01, 0.001), plastic("#b8bcc2"), place([0, 0.011, length + 0.003])).build();
}

function collector(): BufferGeometry {
  const pot = new Solid().add(turned([[0, 0.314], [0.061, 0.314], [0.063, 0.316], [0.063, 0.5], [0.0665, 0.501], [0.0665, 0.504], [0.0615, 0.504], [0.0615, 0.318], [0, 0.318]], 40), SATIN);
  // Flaps let fuel in and never out again.
  for (let k = 0; k < 4; k++) {
    const axes = turnedBy((k * PI) / 2 + PI / 4).multiply(aim([0.0632, 0, 0.336], X));
    pot.add(cut(rounded(0.034, 0.022, 0.003), 0.002, [], 0.0005), FINISH.milled, axes).add(cut(rounded(0.026, 0.015, 0.002), 0.0022, [], 0.0004), FINISH.rubber, axes.clone().multiply(place([0, -0.001, 0.0016])))
      .add(rod(0.0014, -0.015, 0.015, 8), FINISH.steel, axes.clone().multiply(aim([0, 0.0085, 0.002], X, Y)));
  }
  return pot.add(print("COLLECTOR 2 L", 0.0075), NIGHT, aim([-0.064, 0, 0.44], BACK)).build();
}

function levelSensor(): BufferGeometry {
  const sensor = new Solid().add(tube(0.0065, 0.0055, -0.245, -0.004, 16), SATIN).add(cut(circle(0.0145, 6), 0.007, [], 0.001), FINISH.anodisedBlue, place([0, 0, 0.0035])).add(rod(0.009, 0.007, 0.016, 18), FINISH.plastic);
  for (let i = 0; i < 9; i++) sensor.add(face(circle(0.0018, 8)), NIGHT, aim([-0.0066, 0, -0.03 - i * 0.025], BACK));
  return sensor.put(plug(0.0062, "#c23a1e"), aim([0, 0, 0.0325], [0, 0, -1])).add(hose([[0, 0, 0.034], [0, 0, 0.046], [0.004, 0.03, 0.054], [0.005, 0.064, 0.057]], 0.0022, 0.012, 8), FINISH.plastic).build();
}

function fuelPlate(): BufferGeometry {
  const outline = rounded(0.4, 0.3, 0.054);
  const bore = ([x, y]: Point, r: number) => circle(r, 20, [x, y]);
  const plate = new Solid().add(cut(outline, 0.006, [bore(ON_PLATE.fill, 0.028), bore(ON_PLATE.feed, 0.008), bore(ON_PLATE.vent, 0.008), bore(ON_PLATE.level, 0.007)], 0.001), FINISH.milled, place([CELL_X, 0, FUEL.plate]))
    .add(print("FILL", 0.01), NIGHT, onPlate([ON_PLATE.fill[0], -0.062], FUEL.plate + 0.0031)).add(print("FEED", 0.007), NIGHT, onPlate([0, 0.068], FUEL.plate + 0.0031))
    .add(print("VENT", 0.007), NIGHT, onPlate([ON_PLATE.vent[0], -0.085], FUEL.plate + 0.0031)).add(print("SIL-07", 0.014), NIGHT, onPlate([0.01, 0], FUEL.plate + 0.0031));
  plate.add(cut(circle(0.014, 6), 0.008, [], 0.001), FINISH.anodisedBlue, onPlate(ON_PLATE.feed, FUEL.plate + 0.007)).add(tube(0.0095, 0.006, 0, 0.012, 20), FINISH.anodisedBlue, onPlate(ON_PLATE.feed, FUEL.plate + 0.01));
  // Sealed connector for the pumps.
  plate.add(cut(rounded(0.034, 0.034, 0.004), 0.004, [], 0.0006), FINISH.black, onPlate(ON_PLATE.power, FUEL.plate + 0.005)).add(tube(0.0125, 0.0105, 0, 0.016, 24), FINISH.black, onPlate(ON_PLATE.power));
  for (let i = 0; i < 9; i++) plate.add(rod(0.0009, 0, 0.012, 6), FINISH.gold, onPlate([ON_PLATE.power[0] + (i ? 0.0065 * cos((i * PI) / 4) : 0), ON_PLATE.power[1] + (i ? 0.0065 * sin((i * PI) / 4) : 0)]));
  for (const x of HANDS) for (const y of HANDS) plate.put(bolt(4, 8), onPlate([ON_PLATE.power[0] + x * 0.0125, ON_PLATE.power[1] + y * 0.0125], FUEL.plate + 0.007));
  return plate.build();
}

/** The nozzle of the fuel rig locks onto the three lugs and pushes the valve down. */
function refuelCoupling(): BufferGeometry {
  const neck = new Solid().add(cut(circle(0.044, 36), 0.006, REFUEL_BOLTS.map((at) => circle(0.0028, 10, at)), 0.001), FINISH.milled, place([0, 0, 0.003]))
    .add(turned([[0.0305, 0.006], [0.0305, 0.05], [0.0335, 0.053], [0.0335, 0.084], [0.031, 0.088], [0.0285, 0.088], [0.0285, 0.076], [0, 0.076]], 44), FINISH.milled)
    .add(turned([[0.027, 0.076], [0.026, 0.081], [0.01, 0.083], [0, 0.0835]], 36), FINISH.anodisedRed).add(turned([[0.0338, 0.056], [0.0352, 0.0575], [0.0338, 0.059]], 36), FINISH.rubber)
    .add(rod(0.0075, 0.028, 0.046, 14), FINISH.anodisedBlue, aim([0, 0, 0.026], [0.7, -0.7, 0]));
  for (let k = 0; k < 3; k++) neck.add(cut([...arc(0.0385, -18, 18, 6), ...arc(0.032, 18, -18, 6)], 0.007, [], 0.001), FINISH.turned, place([0, 0, 0.0785], [0, 0, (k * 2 * PI) / 3 + 0.5]));
  return neck.build();
}
const REFUEL_BOLTS = circle(0.0385, 6);

function ventValve(): BufferGeometry {
  const valve = new Solid().add(turned([[0.0075, -0.008], [0.0075, 0], [0.0145, 0], [0.0145, 0.004], [0.0125, 0.006], [0.0125, 0.026], [0.0145, 0.028], [0.0145, 0.036], [0.0115, 0.039], [0, 0.04]], 26), FINISH.anodisedBlue)
    .add(rod(0.006, 0, 0.02, 14), FINISH.anodisedBlue, aim([0, 0, 0.018], [-1, -0.3, 0]));
  return line(valve, [[-0.02, -0.006, 0.018], [-0.07, -0.022, 0.018], [-0.16, -0.022, 0.026], [-0.2265, 0.0165, 0.026]], 0.0052, CLOTH, 0.04).build();
}

/** From the plate down in front of the tub, through the filter, along the tunnel and up the wall in front of the engine. */
const FILTER: Spot = [1.105, 0, 0.42];
function fuelLines(): BufferGeometry {
  const [x, , z] = FILTER;
  const [feedX, feedY] = [CELL_X + ON_PLATE.feed[0], ON_PLATE.feed[1]];
  const lines = line(new Solid(), [[feedX, feedY, 0.595], [feedX, feedY, 0.638], [1.28, 0.075, 0.636], [x, 0.0, 0.62], [x, 0, z + 0.062]], 0.0068, CLOTH, 0.05);
  return line(lines, [[x, 0, z - 0.062], [x, 0, 0.325], [1.085, 0.088, 0.3], [1.045, 0.088, 0.262], [0.96, 0.088, 0.262], [-0.2, 0.088, 0.262], [-0.2, 0.088, 0.5], [-0.21, 0.15, 0.59], [-0.258, 0.192, 0.63], [-0.262, 0.2, 0.694]], 0.0068, CLOTH, 0.035).build();
}
function fuelFilter(): BufferGeometry {
  const filter = new Solid().add(turned([[0, -0.062], [0.0095, -0.062], [0.0095, -0.05], [0.019, -0.046], [0.0215, -0.042], [0.0215, 0.042], [0.019, 0.046], [0.0095, 0.05], [0.0095, 0.062], [0, 0.062]], 32), FINISH.black)
    .add(tube(0.0235, 0.0212, -0.008, 0.008, 32), FINISH.steel).add(block(0.055, 0.02, 0.002, 0.0004), FINISH.steel, aim([-0.045, 0, 0], Y))
    .add(print("10 MICRON", 0.006), INK, aim([0.0219, 0, 0.026], X)).add(print("FLOW", 0.006), INK, aim([0.0219, 0, -0.024], X));
  for (const end of HANDS) for (let i = 0; i < 4; i++) filter.add(turned([[0.0216, -0.0012], [0.0223, 0], [0.0216, 0.0012]], 28), FINISH.anodisedRed, place([0, 0, end * (0.03 + i * 0.0035)]));
  return filter.build();
}
const fuelCoupling = () => {
  const [x, y, z] = COUPLINGS.fuel;
  return new Solid().add(hose([[-0.262, y, 0.694], [-0.262, y, z], [x + 0.004, y, z]], 0.0075, 0.014, 16), FINISH.anodisedBlue)
    .add(turned([[0.0085, 0], [0.0135, 0.0008], [0.0135, 0.0085], [0.0125, 0.01], [0.0085, 0.01], [0.0085, 0.006], [0, 0.006]], 26), FINISH.anodisedRed, aim([x + 0.01, y, z], BACK)).build();
};

/** Webbing over the cell, with a ratchet on the left. */
function cellStrap(): BufferGeometry {
  const { top, bottom, depth } = FUEL;
  const [side, up] = [depth / 2 + 0.0045, top + 0.0035];
  const way = bent([[0, -side, bottom + 0.01], [0, -side, up], [0, side, up], [0, side, bottom + 0.01]], 0.012, 5);
  const strap = new Solid().add(loft(way.map((at, i) => {
    const out = (way[i + 1] ?? at).clone().sub(way[i - 1] ?? at).normalize().cross(vector(X));
    return ([[1, -1], [1, 1], [-1, 1], [-1, -1]] as const).map(([side, up]) => at.clone().addScaledVector(vector(X), side * 0.019).addScaledVector(out, up * 0.0011));
  })), plastic("#b3202a", 0.85));
  strap.add(block(0.046, 0.05, 0.006, 0.0015), FINISH.steel, aim([0, side + 0.003, 0.345], Y)).add(rod(0.0055, -0.027, 0.027, 14), FINISH.zinc, aim([0, side + 0.007, 0.35], X));
  for (const hand of HANDS) strap.add(cut(rounded(0.044, 0.02, 0.004), 0.003, [circle(0.0034, 12)], 0.0006), FINISH.steel, aim([0, hand * side, bottom + 0.012], Y));
  return strap.build();
}

export function cooling(): System {
  const parts: Part[] = [];
  const inRadiator = (at: Spot, along: Spot = Z) => RADIATOR.clone().multiply(aim(at, along, along[2] ? Y : Z));
  const both = (away: Spot, at: (hand: Hand) => Matrix4) => HANDS.map((hand) => goes(across(away, hand), at(hand)));

  const radiator = into(parts, "Radiator");
  radiator("Radiator core", "Aluminium, 22 flat tubes, 44 mm deep", "Water runs through the flat tubes, air between the folded fins. It gets rid of as much heat as 100 room heaters make.", radiatorCore, [goes([0.8, 0, 0], RADIATOR)]);
  radiator("Hot side tank", "Welded aluminium", "Spreads the water from the engine, at about 100 °C, over all the tubes.", () => endTank(1), [goes([0.8, 0.13, 0], RADIATOR)]);
  radiator("Cold side tank", "Welded aluminium", "Collects the water again. It has come down by some 8 °C on its way across the car.", () => endTank(-1), [goes([0.8, -0.13, 0], RADIATOR)]);
  radiator("Radiator rubber", "Rubber, 26 mm", "The radiator hangs in these. Bolted down hard, it would crack at its welds.", radiatorRubber,
    HANDS.flatMap((up) => HANDS.map((x) => goes([0.8, 0, up * 0.08], inRadiator([x * 0.36, up * 0.1632, 0], [0, up, 0])))));
  radiator("Drain plug", "M10 × 12, copper washer", "Sits at the lowest point. Open it, and half of the water runs out.", drainPlug, [goes([0.68, -0.13, 0], inRadiator([-TANK.x, -0.145, -0.036], [0, 0, -1]))]);
  radiator("Fan shroud", "Carbon", "Makes both fans suck through the whole radiator. Its rubber flaps open when the car is fast.", fanShroud, [goes([0.36, 0, 0], RADIATOR)]);
  radiator("Fan", "Plastic, 273 mm, nine blades", "Needed in the pit lane and on the grid. From 80 km/h on the wind does the work alone.", fan, HANDS.map((hand) => goes([0.58, 0, 0], inRadiator([hand * FAN.x, 0, -0.045]))));
  radiator("Fan motor", "12 V, 250 W", "The ECU switches it on when the water gets too hot. One is enough, two are safer.", fanMotor, HANDS.map((hand) => goes([0.2, 0, 0], inRadiator([hand * FAN.x, 0, FAN.arms - 0.0025]))));
  radiator("Motor screw", "M5 × 12", "Three hold each motor to the arms of the shroud.", () => bolt(5, 12), HANDS.flatMap((hand) => MOTOR_SCREWS.map(([x, y]) => goes([0.08, 0, 0], inRadiator([hand * FAN.x + x, y, FAN.arms - 0.0055], [0, 0, -1])))));
  radiator("Shroud screw", "M5 × 10", "Ten of them fix the shroud to the frame of the radiator.", () => bolt(5, 10), SHROUD_SCREWS.map(({ at, along }) => goes([0.36, 0, 0.1 * along[1]], inRadiator(at, along))));
  radiator("Inlet duct", "Carbon, in two halves", "Leads the air from the nose to the radiator. Without it most of the air would find a way around.", inletDuct, [goes([1.12, 0, 0], RADIATOR)]);

  const water = into(parts, "Coolant");
  for (const [hand, name] of [[1, "Upper radiator hose"], [-1, "Lower radiator hose"]] as const) {
    water(name, "Silicone, four layers of fabric, 38 mm", hand > 0 ? "Brings the hot water in at the top, so that air bubbles have no way back." : "Takes the cooled water from the bottom of the radiator back to the pump.",
      () => siliconeHose(hoseFront(hand)).build(), [goes([0.18, 0.3 * hand, 0])]);
  }
  water("Front water pipe", "Aluminium, 38 × 1.5 mm", "Passes the front suspension and dives into the tunnel under the cockpit.", pair(frontWaterPipes), [goes([0.05, 0, -0.2])]);
  water("Joining sleeve", "Silicone, 52 mm", "Lets the pipes grow when they get hot, 2 mm for every metre.",
    () => siliconeHose([[-0.026, 0, 0], [0.026, 0, 0]]).build(), both([0, 0, -0.3], (hand) => place([WATER.join, ...laneOf(hand)])));
  water("Tunnel pipe", "Aluminium, 38 × 1.5 mm, 1.1 m", "The engine sits behind the driver and the radiator in front of him, so all the water has to pass him.",
    () => waterPipe(new Solid(), [[WATER.join - 0.003, 0, 0], [0.4, 0, 0], [WATER.end, 0, 0]]).build(), both([0, 0, -0.42], (hand) => place([0, ...laneOf(hand)])));
  water("Engine water hose", "Silicone, 38 mm", "The engine moves in its rubber mounts. The hose gives way.", pair((hand) => siliconeHose(hoseRear(hand))), [goes([-0.06, 0, -0.14])]);
  water("Hose clamp", "Stainless steel, worm drive", "Twelve of them are checked before every race. One loose clamp ends it.", () => hoseClamp(WATER.radius + 0.0043),
    HANDS.flatMap((hand) => HOSE_JOINTS(hand).map(([at, along, away, turn]) => goes(away, aim(at, along).multiply(turnedBy(turn ?? (hand > 0 ? 0.4 : PI - 0.4)))))));
  water("Water coupling", "Aluminium, 38 mm", "The engine comes out without draining the car: both halves close when they are pulled apart.", pair(waterCoupling), [goes([-0.16, 0, 0.1])]);
  water("Header tank", "Welded aluminium, 1.2 litres", "Highest point of the water. Air collects here, and warm water finds room to expand.", headerTank, [goes([0.1, -0.1, 0.32])]);
  water("Pressure cap", "Opens at 1.8 bar", "Under pressure water boils at 130 °C instead of 100. Never open it when hot.", pressureCap, [goes([0.1, -0.1, 0.44], place(plus(HEADER, [0, -0.045, 0.06])))]);
  water("Header tank lines", "Braided, 12 and 9 mm", "One lets bubbles out of the radiator, the other fills up what is missing.", headerLines, [goes([0.1, -0.24, 0.2])]);

  const oil = into(parts, "Engine oil");
  oil("Oil tank", "Aluminium, 10 litres", "The engine's sump stays dry; its oil waits here. In a corner the pump would otherwise suck air.", oilTank, [goes([0, 0, 0], onOil())], { casing: true });
  oil("Swirl pot and baffles", "Aluminium", "Oil returns full of air. It circles down the ramp, the bubbles rise in the middle.", swirlPot, [goes([0, 0, 0.5], onOil())], { inside: true });
  oil("Oil tank lid", "Milled aluminium, one clamp", "Comes off without tools. The filler cap sits on it, and the pipe that lets out air.", oilTankLid, [goes([0, 0, 0.72], onOil())]);
  oil("Sight tube", "Glass-clear plastic, 300 mm", "Shows the level. It is read with a warm engine at idle, between the red rings.", sightTube, [goes([-0.14, -0.03, 0], onOil())]);
  oil("Oil tank bracket", "Steel straps on rubber", "Two straps carry 10 kilograms of oil, even at four times their weight.", oilTankBracket, [goes([0.16, 0, 0], onOil())]);
  oil("Bracket bolt", "M6 × 16", "Four of them, in inserts that are glued into the carbon wall.", () => bolt(6, 16), WALL_BOLTS.map(([y, z]) => goes([0.1, 0, 0], aim([CELL.back - 0.0076, TANK_Y + y, z], BACK))));
  oil("Breather and catch can", "Aluminium, 0.3 litres", "Lets the air out of the tank and keeps the oil mist. Rules forbid dropping it on the track.", catchCan, [goes([0.22, -0.02, 0.36])]);
  oil("Oil coupling", "Dry-break, 19 mm", "Two seals close before the halves let go, so not a drop falls when the engine comes out.", dryBreak,
    [COUPLINGS.oilToTank, COUPLINGS.oilToPump].map((at) => goes([0, 0.16, 0], aim(at, Y))));
  oil("Engine oil hoses", "Steel braid, dash 12", "From the engine to the cooler, from the cooler into the tank.", engineOilHoses, [goes([0.12, -0.2, 0])]);
  oil("Engine oil cooler", "Aluminium, 14 tubes", "At 130 °C oil gets thin and tears. Air from the side of the car keeps it below that.", oilCooler, [goes([0, -0.42, 0], ENGINE_COOLER)]);

  const gearbox = into(parts, "Gearbox oil");
  gearbox("Gearbox oil hoses", "Steel braid under black cloth, dash 8", "Run over the driveshaft and past the engine to the cooler on the left.", gearboxOilHoses, [goes([0, 0.12, 0.3])]);
  gearbox("Gearbox oil cooler", "Aluminium, 14 tubes", "Teeth rubbing under full load heat the oil. This cooler gives the heat to the air.", oilCooler, [goes([0, 0.34, 0], GEARBOX_COOLER)]);
  gearbox("Cooler mount", "M6 × 34 in rubber", "Holds the coolers softly at their corners.", coolerRubber,
    [ENGINE_COOLER, GEARBOX_COOLER].flatMap((axes, i) => COOLER_FEET.map(([x, y]) => goes([0, i ? 0.24 : -0.32, 0], axes.clone().multiply(place([x, y, 0]))))));

  const fuel = into(parts, "Fuel");
  fuel("Fuel cell container", "Carbon and Kevlar", "Takes the blows, so that the rubber bag inside does not have to.", fuelContainer, [goes([0, 0, 0])], { casing: true });
  fuel("Rubber bladder", "Rubber on Kevlar fabric, 102 litres", "Can be crushed flat without tearing. After five years it has to be replaced.", bladder, [goes([0, 0, 0.36])], { inside: true });
  fuel("Foam block", "Open-cell foam", "Fills only three percent of the space, but stops the fuel from surging, and a fire from spreading.", foamBlock,
    HANDS.flatMap((x) => HANDS.map((y) => goes([x * 0.05, y * 0.05, 0.7], place([CELL_X, 0, 0.432], [x === y ? 0 : PI, 0, x > 0 ? 0 : PI])))), { inside: true });
  fuel("Collector", "Aluminium, 2 litres", "Always full. The engine keeps running in a long corner even with the tank nearly empty.", collector, [goes([0, 0, 0.72], place([CELL_X, 0, 0]))], { inside: true });
  fuel("Lift pump", "12 V, 3 litres a minute", "Two of them pick up the fuel wherever it sloshes and fill the collector.", () => fuelPump(0.1),
    HANDS.map((hand) => goes([hand * 0.18, 0, 0.7], aim([CELL_X + hand * 0.215, 0, 0.342], [-hand, 0, 0]))), { inside: true });
  fuel("High-pressure pump", "12 V, 7 bar", "Feeds the injectors. The second one takes over if the first one fails.", () => fuelPump(0.12), HANDS.map((hand) => goes([0, 0, 0.92], place([CELL_X, hand * 0.026, 0.325], [0, 0, hand > 0 ? 0 : PI]))), { inside: true });
  fuel("Level sensor", "Capacitive, 245 mm", "Measures how deep it stands in the fuel. The engineers trust their sums more, but like to compare.", levelSensor, [goes([0, 0, 1.3], onPlate(ON_PLATE.level))]);
  fuel("Plate gasket", "Rubber, 1.5 mm", "Seals plate and bladder. Fuel vapour would find the smallest gap.",
    () => solid(cut(rounded(0.398, 0.298, 0.053), 0.0015, [rounded(0.33, 0.23, 0.036), ...PLATE_BOLTS.map((at) => circle(0.0034, 10, at))]), FINISH.rubber), [goes([0, 0, 1.08], place([CELL_X, 0, 0.5687]))]);
  fuel("Fuel cell plate", "Aluminium, 6 mm", "Everything that goes into the cell passes this one plate.", fuelPlate, [goes([0, 0, 1.16])]);
  fuel("Plate bolt", `M6 × 20, ring of ${PLATE_BOLTS.length}`, "They clamp the bladder between plate and container, tightened crosswise.", () => bolt(6, 20), PLATE_BOLTS.map(([x, y]) => goes([0, 0, 1.38], onPlate([x, y]))));
  fuel("Refuelling coupling", "Dry-break, 57 mm", "The fuel rig locks on here through the bonnet: 100 litres in half a minute, and not a drop outside.", refuelCoupling, [goes([0, 0, 1.34], onPlate(ON_PLATE.fill))]);
  fuel("Vent valve", "With a ball that closes upside down", "Lets air in as the fuel goes out. If the car rolls over, a steel ball shuts it.", ventValve, [goes([0, 0, 1.26], onPlate(ON_PLATE.vent))]);
  fuel("Cell strap", "Webbing, 38 mm", "Two straps with ratchets hold cell and frame together.", cellStrap, [-0.245, 0.245].map((x) => goes([Math.sign(x) * 0.34, 0, 0.12], place([CELL_X + x, 0, 0]))));
  fuel("Fuel filter", "10 microns, 100 mm", "An injector has holes as fine as a hair. One grain of dirt would do.", fuelFilter, [goes([-0.12, 0, 0.12], place(FILTER))]);
  fuel("Fuel lines", "PTFE in braid, dash 8", "From the lift pumps through the filter and the tunnel to the engine. The braid protects them from chafing.", fuelLines, [goes([0, 0, -0.68])]);
  fuel("Fuel coupling", "Dry-break, 15 mm", "Where the fuel system of the car ends and that of the engine begins.", fuelCoupling, [goes([-0.1, 0, 0.12])]);
  return { id: "cooling", name: "Cooling and fuel", origin: [0, 0, 0], out: [0, 0, 0], parts };
}

// Electronics

/** Lying flat, to be read from the left side of the car. */
const readable = (at: Spot) => aim(at, Z, [0, -1, 0]);
/** The left side of a box, to be read from there. */
const onLeft = (at: Spot) => aim(at, Y);

/** A round socket on z = 0: flange, threaded barrel with a coloured ring, contacts. */
function socket(r: number, colour: string, square = true): BufferGeometry {
  const sides = r > 0.008 ? 24 : 16;
  const shell = new Solid().add(cut(square ? rounded(2.5 * r, 2.5 * r, 0.4 * r) : circle(1.45 * r, 6), 0.2 * r, [], 0.03 * r), FINISH.black, place([0, 0, 0.1 * r]))
    .add(turned([[1.12 * r, 0.2 * r], [1.12 * r, 0.42 * r], [r, 0.44 * r]], sides), anodised(colour)).add(turned([[r, 0.4 * r], [r, 1.2 * r]], sides), { ...FINISH.black, pitch: 0.001 })
    .add(turned([[r, 1.2 * r], [0.86 * r, 1.2 * r], [0.86 * r, 0.5 * r], [0, 0.5 * r]], sides), FINISH.plastic);
  // Small ones have fewer contacts.
  const [rows, thick] = r > 0.01 ? [[[1, 0], [6, 0.26], [12, 0.5], [18, 0.72]], 0.045 * r] : [[[1, 0], [8, 0.5]], 0.09 * r];
  for (const [count, share] of rows) for (const [x, y] of circle(share * r, count)) {
    shell.add(turned([[thick, 0.5 * r], [thick, r], [0, 1.06 * r]], 5), FINISH.gold, place([x, y, 0]));
  }
  return shell.build();
}

/** A plug with the start of its cable; the cable runs from the plug through the given points. */
function cablePlug(axes: Matrix4, r: number, colour: string, points: readonly Spot[], cable: number, label?: string): BufferGeometry {
  const start = seen(axes, [0, 0, -1.4 * r]);
  const body = new Solid().put(plug(r, colour), axes).add(hose([start, seen(axes, [0, 0, -2.6 * r]), ...points], cable, 0.02, 12), CLOTH)
    .add(turned([[cable, -3.4 * r], [cable + 0.0012, -3.4 * r], [0.8 * r, -1.9 * r], [0.8 * r, -0.4 * r]], 16), FINISH.rubber, axes);
  // Face of the plug, with a hole for every contact.
  body.add(turned([[0.98 * r, 2.82 * r], [0, 2.82 * r]], 24), plastic("#8b8f96"), axes);
  for (const [count, share] of [[1, 0], [6, 0.26], [12, 0.5], [18, 0.72]]) for (const [x, y] of circle(share * r, count)) body.add(face(circle(0.06 * r, 6)), NIGHT, axes.clone().multiply(place([x, y, 2.835 * r])));
  // The label sits on the straight piece before the first bend.
  const tag = spotOf(vector(points[0]).addScaledVector(vector(between(start, points[0])).normalize(), -0.0355));
  if (label) body.add(tube(cable + 0.0007, cable, -0.014, 0.014, 16), INK, aim(tag, between(start, points[0]))).add(print(label, 0.0042), NIGHT, readable(plus(tag, [0, 0, cable + 0.0009])));
  return body.build();
}

// Engine control unit. Its axes: x to the front, y to the left, z = 0 is its underside.

const [UNIT_X, UNIT_Y] = ROOM.ecu.at;
const ECU = { axes: place([UNIT_X - 0.0125, UNIT_Y, 0.1475]), length: 0.165, width: 0.14, height: 0.034, plug: [0.0355, -0.0355], face: 0.0865, z: 0.0178 };
const LID_SCREWS: readonly Point[] = [...HANDS.flatMap((y) => [-0.0755, -0.0255, 0.0255, 0.0755].map((x): Point => [x, y * 0.063])), [-0.0755, 0], [0.0755, 0]];
const BOARD_SCREWS: readonly Point[] = HANDS.flatMap((y) => [-0.05, 0, 0.05].map((x): Point => [x, y * 0.0535]));
const ECU_FEET: readonly Point[] = HANDS.flatMap((x) => HANDS.map((y): Point => [x * 0.064, y * 0.079]));
const inEcu = (at: Spot, turn?: Spot) => ECU.axes.clone().multiply(place(at, turn));

function ecuHousing(): BufferGeometry {
  const { length, width, height } = ECU;
  const outline = rounded(length, width, 0.009);
  const pocket = [rounded(0.149, 0.124, 0.007)];
  const shell = new Solid().add(cut(outline, 0.0035, [], 0.0007), FINISH.milled, place([0, 0, 0.00175]));
  // Fins are milled all around the walls; they carry off what the output stages lose.
  for (let i = 0; i < 6; i++) {
    const z = 0.0035 + i * 0.005;
    shell.add(cut(rounded(length - 0.0056, width - 0.0056, 0.0065), 0.0027, pocket), FINISH.milled, place([0, 0, z + 0.00135])).add(cut(outline, 0.0023, pocket, 0.0004), FINISH.milled, place([0, 0, z + 0.00385]));
  }
  shell.add(cut(outline, height - 0.0335, pocket), FINISH.milled, place([0, 0, (height + 0.0335) / 2]))
    // A flat face for the sockets.
    .add(block(0.004, 0.122, height - 0.0005, 0.0006), FINISH.milled, place([0.0833, 0, height / 2]));
  for (const [x, y] of LID_SCREWS) shell.add(cut(circle(0.0052, 16), 0.03, [circle(0.002, 10)]), FINISH.milled, place([x * 0.945, y * 0.93, 0.0185]));
  for (const [x, y] of BOARD_SCREWS) shell.add(tube(0.004, 0.0015, 0.003, 0.0115, 14), FINISH.milled, place([x, y, 0]));
  for (const [x, y] of ECU_FEET) {
    const [side, k] = [Math.sign(y), Math.sign(x)];
    shell.add(cut(hull([...circle(0.0085, 14, [x, y]), [x - 0.014 * k, side * 0.0665], [x + 0.0085 * k, side * 0.0665]]), 0.005, [circle(0.0056, 14, [x, y])], 0.0006), FINISH.milled, place([0, 0, 0.0085]));
  }
  // Number of the housing, cut into the rear wall.
  return shell.add(block(0.0012, 0.07, 0.016, 0.0003), FINISH.milled, place([-0.0825, 0, 0.0175])).add(print("SIL-7 NR 0042", 0.0062), NIGHT, aim([-0.0832, 0, 0.0175], BACK)).build();
}

const ecuLidOutline = () => rounded(ECU.length, ECU.width, 0.009);
function ecuLid(): BufferGeometry {
  const black = { ...anodised("#202329"), rough: 0.4 };
  const lid = new Solid().add(cut(ecuLidOutline(), 0.0036, LID_SCREWS.map((at) => circle(0.0023, 12, at)), 0.0007), black, place([0, 0, 0.0018]));
  for (const y of HANDS) for (let i = 0; i < 6; i++) lid.add(cut(rounded(0.136, 0.0017, 0.0008), 0.0085, [], 0.0003), black, place([0, y * (0.0315 + i * 0.0048), 0.0076]));
  // The bright edge is milled after the black coat.
  lid.add(swept(around(rounded(ECU.length - 0.0012, ECU.width - 0.0012, 0.0085), 0.006).map(([x, y]) => new Vector3(x, y, 0.0031)), circle(0.0006, 6), true), FINISH.milled);
  lid.add(cut(rounded(0.136, 0.05, 0.004), 0.0008), { ...anodised("#2c3038"), rough: 0.3 }, place([0, 0, 0.0036]))
    .add(print("ECU", 0.0245), INK, readable([0.031, -0.0055, 0.0042])).add(print("SIL-7 ENGINE CONTROL UNIT", 0.0042), INK, readable([0.016, 0.0145, 0.0042]))
    .add(face(rounded(0.066, 0.0016, 0.0007)), RED, readable([0.031, 0.0108, 0.0042]))
    .add(print("12 V   2 X CAN", 0.0038), plastic("#aab0ba"), readable([-0.041, 0.0145, 0.0042]))
    .add(print("RUN", 0.003), plastic("#aab0ba"), readable([-0.0555, -0.0205, 0.0042])).add(print("CAN", 0.003), plastic("#aab0ba"), readable([-0.0555, -0.014, 0.0042])).add(print("ERR", 0.003), plastic("#aab0ba"), readable([-0.0555, -0.0075, 0.0042]));
  for (const [y, colour] of [[-0.0205, "#2fd35f"], [-0.014, "#39a0ff"], [-0.0075, "#5a1512"]] as const) lid.add(rod(0.0013, 0.004, 0.0048, 10), plastic(colour, 0.15), place([-0.0475, y, 0]));
  // Square code with the serial number: squares on a grid, chosen by a sum that looks random.
  const code = readable([-0.0265, -0.0065, 0.0042]);
  lid.add(face(rounded(0.0195, 0.0195, 0.0006)), INK, code);
  for (let i = 0; i < 15; i++) for (let k = 0; k < 15; k++) {
    const corner = [[0, 0], [0, 10], [10, 0]].find(([a, b]) => i >= a && i < a + 5 && k >= b && k < b + 5);
    const dark = corner ? Math.max(Math.abs(i - corner[0] - 2), Math.abs(k - corner[1] - 2)) !== 1 : (i * i * 7 + k * 13 + i * k * 5) % 11 < 5;
    if (dark) lid.add(face([[-0.0006, -0.0006], [0.0006, -0.0006], [0.0006, 0.0006], [-0.0006, 0.0006]]), NIGHT, code.clone().multiply(place([(i - 7) * 0.0012, (k - 7) * 0.0012, 0.0001])));
  }
  // Membrane that lets the box breathe but keeps water out.
  return lid.add(turned([[0.0062, 0.0036], [0.0062, 0.0062], [0.0054, 0.0068], [0.003, 0.0068], [0.003, 0.0062], [0, 0.0062]], 20), FINISH.plastic, place([-0.0605, 0.0055, 0])).build();
}

const EPOXY = plastic("#17181a", 0.5);
const TIN: Finish = { colour: "#c4c8cc", metal: 1, rough: 0.35, skin: "plain" };
/** Middle of every leg of a chip, on two sides or on all four. */
const legsOf = (width: number, depth: number, legs: number, all: boolean) =>
  [[width, depth, 0], ...(all ? [[depth, width, PI / 2]] : [])].flatMap(([length, reach, turn]) =>
    Array.from({ length: 2 * legs }, (_, i) => turnedBy(turn).multiply(place([((Math.floor(i / 2) + 0.5) / legs - 0.5) * length * 0.9, HANDS[i % 2] * (reach / 2 + 0.0007), 0]))));
/** A chip that stands on z = 0. */
function chip([width, depth, height]: Spot, legs: number, all: boolean, ...lines: readonly string[]): BufferGeometry {
  const body = new Solid().add(block(width, depth, height, 0.0004), EPOXY, place([0, 0, 0.0003 + height / 2]))
    .add(face(circle(0.0006, 8)), plastic("#6d7076"), place([-width * 0.38, -depth * 0.38, height + 0.0004]));
  for (const leg of legsOf(width, depth, legs, all)) body.add(brick(all ? 0.0004 : 0.0008, 0.0016, 0.0005), TIN, leg.multiply(place([0, 0, 0.0003])));
  const size = Math.min(0.0032, ...lines.map((text) => width / (text.length + 1)));
  lines.forEach((text, i) => body.add(print(text, size), plastic("#b9bcc2"), readable([0, (i - (lines.length - 1) / 2) * 1.7 * size, height + 0.0004])));
  return body.build();
}
const processor = () => chip([0.022, 0.022, 0.0016], 22, true, "SIL32", "CORTEX-M4F");
/** Where things stand on the board, seen from its middle. */
const ON_BOARD = { processor: [0.006, 0.004], memory: [0.006, -0.026], watchdog: [0.034, -0.022] } satisfies Record<string, Point>;
const TRANSCEIVERS: readonly Point[] = [[0.047, 0.024], [0.047, 0.012]];
const STAGES: readonly Point[] = Array.from({ length: 9 }, (_, i): Point => [-0.0555, (i - 4) * 0.0112]);
const BOARD_TOP = 0.0008;
const onBoard = ([x, y]: Point) => inEcu([x, y, 0.0123 + BOARD_TOP]);
const outputStage = () => {
  const stage = new Solid().add(block(0.0088, 0.0094, 0.0042, 0.0005), EPOXY, place([0, 0, 0.0022])).add(brick(0.004, 0.0098, 0.0013), TIN, place([-0.006, 0, 0.0007]))
    .add(print("40 A", 0.0016), plastic("#b9bcc2"), readable([0, 0, 0.0044]));
  for (const k of HANDS) stage.add(brick(0.005, 0.0011, 0.0007), TIN, place([0.0063, k * 0.0026, 0.0005]));
  return stage.build();
};
/** Between the board and the inner side of a socket. */
const boardConnector = () => {
  const row = new Solid().add(block(0.008, 0.026, 0.0085, 0.0006), EPOXY, place([0, 0, 0.0043]));
  for (let i = 0; i < 10; i++) for (const k of [0, 1]) row.add(brick(0.0045, 0.0009, 0.0009), FINISH.gold, place([-0.0057, (i - 4.5) * 0.0024, 0.0012 + k * 0.003]));
  return row.build();
};
/** A quarter of its edge, with recesses for the pillars that carry the screws of the lid. */
const BOARD_EDGE: readonly Point[] = [[0.0653, 0.0065], [0.072, 0.0065], [0.072, 0.0526], [0.0653, 0.0526], [0.0653, 0.0595], [0.0306, 0.0595], [0.0306, 0.0526], [0.0176, 0.0526], [0.0176, 0.0595]];

/** Four layers; the parts that a visitor wants to look at stand on it as parts of their own. */
function circuitBoard(): BufferGeometry {
  const [green, trace, tan]: Finish[] = [
    { colour: "#0d3a27", metal: 0.1, rough: 0.35, skin: "plain" }, { colour: "#1d6a45", metal: 0.35, rough: 0.35, skin: "plain" }, plastic("#a98b62"),
  ];
  const [top, epoxy, tin] = [BOARD_TOP, EPOXY, TIN];
  const upper = [...BOARD_EDGE, ...BOARD_EDGE.map(([x, y]): Point => [-x, y]).toReversed()];
  const outline = [...upper, ...upper.map(([x, y]): Point => [-x, -y])];
  const board = new Solid().add(cut(outline, 2 * top, BOARD_SCREWS.map((at) => circle(0.0019, 12, at))), green);
  // Pads on which the chips are soldered.
  const pads = ([x, y]: Point, width: number, depth: number, legs: number, all: boolean) => {
    const [a, b] = [all ? 0.0003 : 0.0005, 0.0012];
    for (const leg of legsOf(width, depth, legs, all)) board.add(face([[-a, -b], [a, -b], [a, b], [-a, b]]), tin, place([x, y, top + 0.00008]).multiply(leg));
  };
  pads(ON_BOARD.processor, 0.022, 0.022, 22, true);
  pads(ON_BOARD.memory, 0.014, 0.0085, 11, false);
  for (const at of [...TRANSCEIVERS, ON_BOARD.watchdog]) pads(at, 0.0052, 0.0042, 4, false);
  for (const [x, y] of STAGES) board.add(face(rounded(0.011, 0.0092, 0.0004, [x - 0.002, y])), tin, place([0, 0, top + 0.00008]));
  // The chip of its own power supply and the clock.
  board.put(chip([0.007, 0.007, 0.0012], 9, true), place([0.031, 0.008, top]));
  board.add(cut(rounded(0.0095, 0.0042, 0.0019), 0.003, [], 0.0004), tin, place([0.0065, 0.0245, top + 0.0015])).add(print("16 MHZ", 0.0016), NIGHT, readable([0.0065, 0.0245, top + 0.0031]));
  // Behind every output stage a resistor that measures its current.
  for (const [, y] of STAGES) board.add(brick(0.0046, 0.0026, 0.0021), tan, place([-0.0425, y, top + 0.0011]));
  // Capacitors that carry the box through a dip of the battery, and the coils of its own power supply.
  for (const [x, y, r] of [[-0.027, 0.042, 0.0062], [-0.0125, 0.0445, 0.005], [0.0005, 0.0445, 0.005], [-0.027, -0.043, 0.0062], [-0.0125, -0.0455, 0.005]]) {
    board.add(turned([[r, 0.001], [r, 0.0115], [r - 0.0006, 0.0122], [0, 0.0122]], 22), { ...tin, colour: "#d7dadd" }, place([x, y, top])).add(brick(2.1 * r, 2.1 * r, 0.0014), epoxy, place([x, y, top + 0.0007]))
      .add(face(arc(r - 0.0008, 60, 180, 8)), NIGHT, place([x, y, top + 0.01225])).add(print(r > 0.006 ? "470" : "100", 0.0018), NIGHT, readable([x + 0.001, y, top + 0.0123]));
  }
  for (const [x, y] of [[-0.0225, 0.024], [-0.0225, 0.0095], [-0.0225, -0.0075]]) board.add(block(0.0112, 0.0112, 0.0056, 0.0012), plastic("#3d4147", 0.7), place([x, y, top + 0.003])).add(print("4R7", 0.0024), INK, readable([x, y, top + 0.0059]));
  // Rows of resistors and small capacitors around the chips.
  for (let i = 0; i < 132; i++) {
    const [column, row] = [i % 12, Math.floor(i / 12)];
    const [x, y] = [-0.0355 + column * 0.0078 + (row % 3) * 0.0011, (row - 5) * 0.0098 + ((column * 7) % 5) * 0.0008];
    const busy = Math.hypot(x - 0.006, y - 0.004) < 0.0185 || (x < -0.0145 && Math.abs(y) < 0.052) || Math.abs(y) > 0.05 || x > 0.055 || (Math.abs(x - 0.006) < 0.011 && Math.abs(y + 0.026) < 0.009);
    if (busy) continue;
    const upright = (column + row) % 2 ? PI / 2 : 0;
    board.add(brick(0.0011, 0.0009, 0.0006), i % 3 ? epoxy : tan, place([x, y, top + 0.0003], [0, 0, upright]));
    for (const k of HANDS) board.add(brick(0.0003, 0.0009, 0.0006), tin, place([x, y, top + 0.0003], [0, 0, upright]).multiply(place([k * 0.0007, 0, 0])));
  }
  // Copper tracks under the green lacquer: straight, then at 45 degrees, then straight.
  const track = (x0: number, y0: number, x1: number, y1: number, width: number) => {
    const [dy, way] = [y1 - y0, Math.sign(x1 - x0) || 1];
    const turn = (x0 + x1) / 2 - (way * Math.abs(dy)) / 2;
    const points = [[x0, y0], [turn, y0], [turn + way * Math.abs(dy), y1], [x1, y1]];
    for (let i = 0; i < 3; i++) {
      const [[ax, ay], [bx, by]] = [points[i], points[i + 1]];
      const length = Math.hypot(bx - ax, by - ay);
      if (length > 1e-5) board.add(face([[length / 2, width / 2], [-length / 2, width / 2], [-length / 2, -width / 2], [length / 2, -width / 2]]), trace, place([(ax + bx) / 2, (ay + by) / 2, top + 0.00006], [0, 0, Math.atan2(by - ay, bx - ax)]));
    }
  };
  for (let i = 0; i < 20; i++) track(0.0185, -0.006 + i * 0.00105, 0.06, (i < 10 ? -0.046 : 0.0245) + (i % 10) * 0.0022, 0.00035);
  for (let i = 0; i < 18; i++) track(-0.0065, -0.0045 + i * 0.001, -0.0465, (i - 8.5) * 0.0053, 0.00045);
  for (let i = 0; i < 40; i++) board.add(face(circle(0.00055, 6)), FINISH.gold, place([-0.034 + ((i * 37) % 90) * 0.001, -0.05 + ((i * 53) % 100) * 0.001, top + 0.00012]));
  return board.add(print("SIL-7 REV C", 0.003), INK, readable([0.03, 0.0494, top + 0.0001])).build();
}

const ecuSeal = () => solid(swept(around(rounded(0.1555, 0.1305, 0.008), 0.004).map(([x, y]) => new Vector3(x, y, 0)), circle(0.0009, 6), true), plastic("#d0491c", 0.7));
/** Two rubber halves around the ear of the box, and the bolt through them. */
const ecuRubber = () => solid(turned([[0.0032, -0.0185], [0.0095, -0.0185], [0.0095, -0.0028], [0.0055, -0.0026], [0.0055, 0.0026], [0.0095, 0.0028], [0.0095, 0.0095], [0.0032, 0.0095]], 20), FINISH.rubber);

const unitPlug = (index: 0 | 1) => {
  const r = 0.0128;
  const y = ECU.plug[index];
  const axes = ECU.axes.clone().multiply(aim([ECU.face + 0.0028 + 2.82 * r, y, ECU.z], BACK));
  const far = seen(ECU.axes, [ECU.face + 0.135, y, ECU.z]);
  return cablePlug(axes, r, index ? "#2456a8" : "#b3202a", [far, [far[0] + 0.03, TRUNK.y - 0.012, index ? TRUNK.z : 0.1585], [far[0] + 0.08, TRUNK.y - 0.005, index ? TRUNK.z : 0.148]], 0.0062, index ? "CHASSIS" : "ENGINE");
};

// Power distribution

const POWER = place([ROOM.powerBox.at[0], ROOM.powerBox.at[1], 0.146]);
const POWER_SCREWS: readonly Point[] = HANDS.flatMap((y) => [-0.096, 0, 0.096].map((x): Point => [x, y * 0.066]));
const POWER_STUDS: readonly Point[] = [[0.082, -0.036], [0.082, 0.0]];
function powerHousing(): BufferGeometry {
  const outline = rounded(0.206, 0.144, 0.01);
  const shell = new Solid().add(cut(outline, 0.004, [], 0.0008), FINISH.milled, place([0, 0, 0.002])).add(cut(outline, 0.042, [rounded(0.194, 0.132, 0.008)]), FINISH.milled, place([0, 0, 0.0245]));
  for (const [x, y] of POWER_SCREWS) shell.add(cut(circle(0.006, 16), 0.041, [circle(0.002, 10)]), FINISH.milled, place([x * 0.955, y * 0.94, 0.0245]));
  for (const x of HANDS) for (const y of HANDS) shell.add(cut(hull([...circle(0.009, 14, [x * 0.085, y * 0.079]), [x * 0.085 - 0.016, y * 0.071], [x * 0.085 + 0.016, y * 0.071]]), 0.004, [circle(0.0033, 12, [x * 0.085, y * 0.079])], 0.0006), FINISH.milled, place([0, 0, 0.002]))
    .add(tube(0.0085, 0.0033, -0.032, 0, 14), FINISH.rubber, place([x * 0.085, y * 0.079, 0]));
  return shell.add(print("FUSES ARE HISTORY", 0.0068), NIGHT, onLeft([0, 0.0722, 0.024])).build();
}
function powerLid(): BufferGeometry {
  const lid = new Solid().add(cut(rounded(0.206, 0.144, 0.01), 0.005, POWER_SCREWS.map((at) => circle(0.0023, 12, at)), 0.001), { ...FINISH.black, rough: 0.4 }, place([0, 0, 0.0025]))
    .add(print("POWER", 0.0165), INK, readable([-0.012, -0.036, 0.0052])).add(print("32 OUTPUTS  200 A", 0.0052), plastic("#aab0ba"), readable([-0.012, -0.0195, 0.0052]));
  // One lamp for each output.
  for (let i = 0; i < 32; i++) lid.add(brick(0.0034, 0.0017, 0.0008), plastic(i === 9 ? "#e0261d" : i % 11 === 4 ? "#22301f" : "#37c65a", 0.2), place([-0.084 + (i % 16) * 0.0088, -0.004 + Math.floor(i / 16) * 0.006, 0.0053]));
  for (let i = 0; i < 4; i++) lid.put(socket(0.0088, ["#d9a514", "#2456a8", "#2f9e4f", "#8b8f96"][i]), place([-0.076 + i * 0.0375, 0.043, 0.005]));
  for (const [i, [x, y]] of POWER_STUDS.entries()) lid.add(turned([[0.0125, 0.005], [0.0125, 0.011], [0.0105, 0.0125], [0.004, 0.0125]], 24), i ? RED : FINISH.plastic, place([x, y, 0])).add(rod(0.0039, 0.012, 0.0285, 14), { ...FINISH.zinc, pitch: 0.00125 }, place([x, y, 0]));
  return lid.build();
}
function powerBoard(): BufferGeometry {
  const board = new Solid().add(cut(rounded(0.18, 0.112, 0.004), 0.0024), { colour: "#12305c", metal: 0.1, rough: 0.35, skin: "plain" });
  const busbar = (x: number, y: number, long: number, wide: number) => board.add(block(long, wide, 0.003, 0.0005), FINISH.copper, place([x, y, 0.0028]));
  busbar(-0.004, 0, 0.158, 0.012);
  busbar(0.074, -0.02, 0.012, 0.05);
  for (let i = 0; i < 16; i++) for (const k of HANDS) {
    const x = -0.078 + i * 0.0095;
    board.add(block(0.0078, 0.0098, 0.0036, 0.0004), plastic("#17181a"), place([x, k * 0.0145, 0.0031])).add(brick(0.0066, 0.0038, 0.0012), FINISH.steel, place([x, k * 0.0215, 0.0019])).add(brick(0.003, 0.012, 0.0009), FINISH.copper, place([x, k * 0.0305, 0.0017]));
  }
  for (const k of HANDS) board.add(block(0.15, 0.011, 0.012, 0.0008), plastic("#d6d8d2"), place([-0.006, k * 0.045, 0.0073]));
  board.add(block(0.016, 0.016, 0.0018, 0.0003), plastic("#17181a"), place([0.074, 0.03, 0.0022]));
  return board.build();
}

// Battery

const BATTERY = { x: ROOM.battery.at[0], y: ROOM.battery.at[1], low: 0.128, high: 0.252, length: 0.196, width: 0.166 };
const inBattery = (z = 0) => place([BATTERY.x, BATTERY.y, z]);
const batteryOutline = (grow = 0) => rounded(BATTERY.length + 2 * grow, BATTERY.width + 2 * grow, 0.012 + grow);
const CELLS: readonly Point[] = Array.from({ length: 42 }, (_, i): Point => [((i % 7) - 3) * 0.0268, (Math.floor(i / 7) - 2.5) * 0.0264]);
const TERMINALS: readonly Point[] = [[-0.054, -0.052], [-0.054, 0.052]];
/** Where the two clamps stand along the battery. */
const CLAMPS = [-0.085, 0.085];

function batteryCase(): BufferGeometry {
  const { low, high } = BATTERY;
  const grey = { ...FINISH.plastic, colour: "#23262b", rough: 0.45 };
  const shell = new Solid().add(cut(batteryOutline(), 0.004, [], 0.001), grey, place([0, 0, low + 0.002])).add(cut(batteryOutline(), high - low - 0.004, [batteryOutline(-0.003)]), grey, place([0, 0, (low + high) / 2 + 0.002]));
  for (const z of [low + 0.02, high - 0.02]) shell.add(swept(around(batteryOutline(0.0004), 0.012).map(([x, y]) => new Vector3(x, y, z)), circle(0.0016, 6), true), grey);
  const label = onLeft([0, BATTERY.width / 2 + 0.0004, (low + high) / 2]);
  shell.add(cut(rounded(0.138, 0.064, 0.005), 0.0008), plastic("#e4e6e8", 0.35), label).add(print("LITHIUM", 0.0165), RED, label.clone().multiply(place([0, 0.0135, 0.0005]))).add(print("12.8 V  60 AH  2.9 KG", 0.0068), NIGHT, label.clone().multiply(place([0, -0.0085, 0.0005])))
    .add(print("LIFEPO4  42 CELLS", 0.0052), NIGHT, label.clone().multiply(place([0, -0.0215, 0.0005])));
  return shell.build();
}
const batteryCell = () => new Solid().add(turned([[0, 0], [0.0118, 0], [0.0128, 0.001], [0.0128, 0.064], [0.0115, 0.0652], [0.0055, 0.0652]], 12), plastic("#2c6fb0", 0.3))
  .add(turned([[0.0055, 0.0652], [0.0055, 0.0668], [0, 0.0668]], 12), FINISH.steel).build();
/** Holds the cells apart and joins them in groups with strips of nickel. */
function cellPlate(): BufferGeometry {
  const plate = new Solid().add(cut(rounded(0.188, 0.16, 0.01), 0.004, CELLS.map((at) => circle(0.0078, 8, at))), plastic("#d8b21e", 0.6));
  for (let group = 0; group < 4; group++) {
    const [from, to] = [[0, 2], [2, 4], [4, 6], [6, 7]][group];
    plate.add(cut(rounded((to - from) * 0.0268 - 0.0035, 0.152, 0.004), 0.0005, CELLS.filter((_, i) => i % 7 >= from && i % 7 < to).map(([x, y]) => circle(0.0042, 4, [x - ((from + to) / 2 - 3.5) * 0.0268, y], PI / 4))), { ...FINISH.steel, colour: "#c6c2b6", rough: 0.3 }, place([((from + to) / 2 - 3.5) * 0.0268, 0, 0.0023]));
  }
  return plate.build();
}
function batteryGuard(): BufferGeometry {
  const board = new Solid().add(cut(rounded(0.11, 0.07, 0.004), 0.0016), { colour: "#0d3a27", metal: 0.1, rough: 0.35, skin: "plain" });
  for (let i = 0; i < 10; i++) board.add(block(0.0085, 0.009, 0.0032, 0.0004), plastic("#17181a"), place([-0.043 + i * 0.0095, 0.022, 0.0024])).add(brick(0.0085, 0.003, 0.001), FINISH.steel, place([-0.043 + i * 0.0095, 0.0285, 0.0013]));
  board.add(block(0.014, 0.014, 0.0018, 0.0003), plastic("#17181a"), place([0.006, -0.008, 0.0017])).add(block(0.022, 0.007, 0.007, 0.0006), plastic("#e6e6e0"), place([-0.036, -0.026, 0.0043]));
  for (let i = 0; i < 24; i++) board.add(brick(0.0018, 0.001, 0.0008), i % 2 ? plastic("#a98b62") : plastic("#17181a"), place([-0.045 + (i % 12) * 0.0082, i < 12 ? 0.008 : -0.019, 0.0012]));
  for (let i = 0; i < 5; i++) board.add(hose([[-0.044 + i * 0.004, -0.026, 0.006], [-0.044 + i * 0.004, -0.045, 0.012], [-0.07 + i * 0.03, -0.062, 0.004], [-0.07 + i * 0.03, -0.066, -0.008]], 0.0009, 0.014, 5), i % 2 ? RED : FINISH.plastic);
  return board.build();
}
function batteryLid(): BufferGeometry {
  const lid = new Solid().add(cut(batteryOutline(0.0006), 0.007, [], 0.0018), { ...FINISH.plastic, colour: "#2b2e34", rough: 0.45 }, place([0, 0, 0.0035]));
  for (const [i, [x, y]] of TERMINALS.entries()) lid.add(cut(circle(0.014, 24), 0.004, [], 0.0008), i ? RED : plastic("#2456a8"), place([x, y, 0.009])).add(rod(0.0075, 0.01, 0.0155, 20), FINISH.bronze, place([x, y, 0])).add(rod(0.0039, 0.015, 0.03, 14), { ...FINISH.steel, pitch: 0.00125 }, place([x, y, 0]));
  const triangle: Point[] = [[0, 0.02], [-0.0185, -0.012], [0.0185, -0.012]];
  const sign = readable([0.034, 0, 0.0072]);
  lid.add(cut(triangle, 0.0006), NIGHT, sign).add(face(triangle.map(([x, y]): Point => [x * 0.84, y * 0.84 - 0.0003])), plastic("#f0c419"), sign.clone().multiply(place([0, 0, 0.0004])))
    .add(face([[0.002, 0.01], [-0.005, -0.001], [0, -0.001], [-0.002, -0.009], [0.005, 0.0025], [0, 0.0025]]), NIGHT, sign.clone().multiply(place([0, 0, 0.0005])));
  // Handle and vent.
  return lid.add(hose([[-0.02, -0.03, 0.006], [-0.02, -0.03, 0.017], [-0.02, 0.03, 0.017], [-0.02, 0.03, 0.006]], 0.0035, 0.012, 10), FINISH.rubber).add(print("SIL ENERGY", 0.0068), INK, readable([0.034, 0.036, 0.0072])).build();
}
/** Two arches of aluminium over the battery, bolted to the floor. */
function batteryClamp(): BufferGeometry {
  const { width, high } = BATTERY;
  const [side, top, foot] = [width / 2 + 0.0035, high + 0.0095, 0.1175];
  const arch = bent([[0, -side - 0.022, foot], [0, -side, foot], [0, -side, top], [0, side, top], [0, side, foot], [0, side + 0.022, foot]], 0.006, 4);
  const strap = new Solid().add(swept(arch, rounded(0.0032, 0.024, 0.0012)), FINISH.milled).add(cut(rounded(0.022, 0.12, 0.003), 0.0016), FINISH.rubber, place([0, 0, top - 0.0024]));
  return strap.build();
}
const CLAMP_BOLTS = HANDS.map((y) => y * (BATTERY.width / 2 + 0.0175));

/** Turned by the driver, or by the rescuers from outside: everything is dead at once. */
const ISOLATOR: Spot = [0.452, -0.535, 0.114];
function isolator(): BufferGeometry {
  const body = new Solid().add(cut(rounded(0.075, 0.062, 0.008), 0.003, HANDS.map((x) => circle(0.0033, 12, [x * 0.03, 0.024])), 0.0005), FINISH.milled, place([0, 0, 0.0015]))
    .add(turned([[0.027, 0.003], [0.028, 0.004], [0.028, 0.034], [0.024, 0.04], [0.013, 0.04], [0.013, 0.048], [0.009, 0.048], [0.009, 0.044], [0, 0.044]], 32), plastic("#202226", 0.45));
  for (const x of HANDS) body.add(rod(0.0045, 0, 0.022, 14), { ...FINISH.copper, pitch: 0.00125 }, aim([x * 0.028, 0, 0.02], [x, 0, 0])).put(nut(8, FINISH.zinc), aim([x * 0.0335, 0, 0.02], [x, 0, 0]));
  body.add(rod(0.0075, 0.044, 0.062, 16), RED).add(cut(hull([...circle(0.008, 24, [-0.02, 0]), ...circle(0.008, 24, [0.02, 0])]), 0.012, [], 0.003), RED, place([0, 0, 0.066], [0, 0, 0.35]));
  const sign = readable([0, 0.024, 0.0032]);
  return body.add(print("ON", 0.005), NIGHT, sign.clone().multiply(place([0.014, 0, 0]))).add(print("OFF", 0.005), RED, sign.clone().multiply(place([-0.014, 0, 0]))).build();
}

function powerCables(): BufferGeometry {
  const cables = new Solid();
  const lug = (at: Spot, turn: number) => cables.add(cut(hull([...circle(0.0085, 14), ...circle(0.006, 10, [0.017, 0])]), 0.0022, [circle(0.0042, 12)], 0.0003), { ...FINISH.steel, colour: "#c6c2b6" }, place(at, [0, 0, turn]));
  const cable = (points: readonly Spot[], colour: Finish) => cables.add(hose(points, 0.0058, 0.032, 12), colour).add(hose([points[0], points[1]], 0.0068, 0.01, 12), FINISH.rubber).add(hose([points[points.length - 2], points[points.length - 1]], 0.0068, 0.01, 12), FINISH.rubber);
  const [low, high] = [seen(inBattery(BATTERY.high), [...TERMINALS[0], 0.0168]), seen(inBattery(BATTERY.high), [...TERMINALS[1], 0.0168])];
  const [minus, live] = POWER_STUDS.map((at) => seen(POWER, [...at, 0.0615]));
  const [x, y, z] = ISOLATOR;
  lug(high, PI);
  lug(low, PI);
  lug(minus, 0);
  lug(live, 0);
  // From the battery to the switch, from the switch to the power box; the other pole goes to the tub and to the box.
  cable([plus(high, [-0.012, 0, 0.001]), [0.506, high[1], high[2] + 0.001], [0.506, y, z + 0.02], [x + 0.05, y, z + 0.02], [x + 0.036, y, z + 0.02]], RED);
  cable([[x - 0.036, y, z + 0.02], [x - 0.05, y, z + 0.02], [0.33, -0.528, 0.15], [0.175, -0.528, 0.15], [0.15, live[1] - 0.01, live[2] + 0.008], [live[0] + 0.036, live[1], live[2] + 0.001], plus(live, [0.013, 0, 0.001])], RED);
  cable([plus(low, [-0.012, 0, 0.001]), [0.506, low[1] - 0.004, low[2] + 0.001], [0.506, low[1] - 0.02, 0.2], [0.5, -0.575, 0.135], [0.32, -0.558, 0.13], [0.17, -0.545, 0.14], [0.152, minus[1], minus[2] + 0.004], [minus[0] + 0.036, minus[1], minus[2] + 0.001], plus(minus, [0.013, 0, 0.001])], FINISH.plastic);
  return cables.build();
}
const terminalNut = () => new Solid().put(washer(8, FINISH.zinc)).put(nut(8, FINISH.zinc), place([0, 0, 0.0014])).build();

// ABS unit: hydraulics in the middle, pump motor in front, coils and their electronics behind.

const [ABS_X, ABS_Y, ABS_Z] = ROOM.absUnit.at;
const HYDRAULIC = { from: -0.026, to: 0.022, width: 0.088, height: 0.062 };
const inAbs = (at: Spot = [0, 0, 0], along: Spot = X) => aim(plus(ROOM.absUnit.at, at), along);
/** On top of the block: where the pipes to the wheels leave, front left, front right, rear left, rear right, and where the two circuits arrive. */
const OUTPUTS: readonly Spot[] = [0.0315, 0.0105, -0.0105, -0.0315].map((y): Spot => [ABS_X + 0.011, ABS_Y + y, ABS_Z + HYDRAULIC.height / 2]);
const INPUTS: readonly Spot[] = [0.021, -0.021].map((y): Spot => [ABS_X - 0.013, ABS_Y + y, ABS_Z + HYDRAULIC.height / 2]);
const VALVES: readonly Point[] = [0.0315, 0.0105, -0.0105, -0.0315].flatMap((y) => HANDS.map((z): Point => [y, z * 0.0135]));

function valveBlock(): BufferGeometry {
  const { from, to, width, height } = HYDRAULIC;
  const metal = new Solid().add(cut(rounded(width, height, 0.003), to - from, [], 0.0015), FINISH.milled, inAbs([(from + to) / 2, 0, 0]));
  const plugged = (at: Spot, along: Spot, r: number) => metal.add(turned([[r, 0.0001], [r * 0.9, 0.0004], [r * 0.55, 0.0002], [0, 0.0002]], 16), FINISH.steel, inAbs(at, along)).add(face(circle(r * 0.28, 8)), NIGHT, inAbs(plus(at, [0.0004 * along[0], 0.0004 * along[1], 0.0004 * along[2]]), along));
  // Drilled channels are closed with balls.
  for (const x of [-0.014, 0, 0.012]) for (const z of [-0.018, 0.004]) for (const hand of HANDS) plugged([x, (hand * width) / 2, z], [0, hand, 0], 0.0028);
  for (const y of [-0.0393, 0.0393]) for (const z of HANDS) plugged([to, y, z * 0.022], X, 0.003);
  for (const [spots, r] of [[OUTPUTS, 0.0068], [INPUTS, 0.0076]] as const) for (const [x, y, z] of spots) metal.add(turned([[r, 0.0002], [r - 0.001, 0.0002], [r - 0.001, 0.0004], [0, 0.0003]], 18), NIGHT, place([x, y, z])).add(tube(r + 0.0008, r, 0, 0.0006, 18), FINISH.turned, place([x, y, z]));
  for (const [i, [x, y, z]] of OUTPUTS.entries()) metal.add(print(["FL", "FR", "RL", "RR"][i], 0.0045), NIGHT, aim([x + 0.0112, y, z - 0.006], X));
  return metal.build();
}
function pumpMotor(): BufferGeometry {
  const motor = new Solid().add(turned([[0.0345, 0], [0.0345, 0.002], [0.0275, 0.004], [0.0275, 0.028], [0.025, 0.032], [0.011, 0.033], [0.0105, 0.036], [0, 0.036]], 40), { ...FINISH.steel, colour: "#b9b6ab", rough: 0.3 });
  return motor.add(print("ABS", 0.008), NIGHT, place([0, 0.0165, 0.0329])).add(print("PUMP 12 V", 0.004), NIGHT, place([0, -0.017, 0.0329])).add(rod(0.004, -0.012, 0, 12), FINISH.turned).build();
}
const MOTOR_BOLTS = circle(0.031, 3, [0, 0], PI / 2);
/** Coil around a valve stem; a current of 2 amperes lifts the needle off its seat. */
const solenoid = () => new Solid().add(turned([[0.0045, 0], [0.0082, 0], [0.0082, 0.0015], [0.0072, 0.0018]], 18), FINISH.steel).add(turned([[0.0074, 0.0016], [0.0074, 0.0144]], 18), { ...FINISH.copper, pitch: 0.0007 })
  .add(turned([[0.0072, 0.0142], [0.0082, 0.0145], [0.0082, 0.016], [0.0035, 0.016], [0.0035, 0.0195], [0, 0.0202]], 18), FINISH.steel).build();
function absElectronics(): BufferGeometry {
  const { width, height } = HYDRAULIC;
  const cover = new Solid().add(cut(rounded(width + 0.004, height + 0.006, 0.006), 0.0025, [], 0.0006), FINISH.plastic, inAbs([-0.0482, 0, 0]))
    .add(cut(rounded(width + 0.004, height + 0.006, 0.006), 0.0197, [rounded(width - 0.001, height + 0.001, 0.004)]), FINISH.plastic, inAbs([-0.0371, 0, 0]));
  for (let i = -3; i <= 3; i++) cover.add(block(0.0025, 0.0016, height - 0.008, 0.0004), FINISH.plastic, place([ABS_X - 0.0496, ABS_Y + i * 0.011, ABS_Z]));
  return cover.put(socket(0.0105, "#d9a514", false), aim([ABS_X - 0.038, ABS_Y - 0.018, ABS_Z - height / 2 - 0.003], [0, 0, -1])).build();
}
const ABS_BOLT = 0.046;
/** Holds the unit to the front wall of the tub. */
function absBracket(): BufferGeometry {
  const dark: Finish = { ...FINISH.black, rough: 0.5 };
  const [under, wall] = [ABS_Z - 0.0405, CELL.front + 0.013];
  const tray = new Solid().add(cut(rounded(0.066, 0.062, 0.006), 0.003, [circle(0.013, 20, [-0.018, -0.0])], 0.0005), dark, place([ABS_X + 0.0055, ABS_Y + 0.013, under]))
    .add(cut(rounded(0.112, 0.07, 0.008), 0.003, HANDS.map((y) => circle(0.0033, 12, [y * ABS_BOLT, -0.022])), 0.0005), dark, aim([wall, ABS_Y, under - 0.028], X));
  // Spacers keep it off the ribs of the wall.
  for (const y of HANDS) tray.add(tube(0.007, 0.0033, CELL.front - wall, -0.0015, 16), FINISH.steel, aim([wall, ABS_Y + y * ABS_BOLT, under - 0.05], X));
  // The web on the right leaves room for the plug.
  for (const y of [-0.0025, 0.0425]) tray.add(cut([[wall, under], [wall, under - 0.055], [ABS_X + 0.03, under]], 0.003, [], 0.0005), dark, new Matrix4().makeBasis(vector(X), vector(Z), vector([0, -1, 0])).setPosition(0, ABS_Y + y, 0));
  for (const y of [-0.01, 0.034]) tray.add(turned([[0.004, 0], [0.0085, 0], [0.0085, 0.008], [0.004, 0.008]], 16), FINISH.rubber, place([ABS_X + 0.011, ABS_Y + y, under + 0.0015]));
  return tray.build();
}

/** Ends of the brake hoses, as brakes.ts leaves them; left side. */
const BRAKE_ENDS: readonly Spot[] = [[1.602, 0.573, 0.466], [-1.063, 0.564, 0.479]];
const PIPE_STEEL: Finish = { colour: "#b9bec4", metal: 1, rough: 0.3, skin: "plain" };
const brakePipe = (points: readonly Spot[], reach = 0.018) => swept(bent(points, reach, 4), circle(0.0024, 8));
const tubeNut = () => new Solid().add(cut(circle(0.0064, 6), 0.008, [], 0.0006), FINISH.zinc, place([0, 0, 0.0045])).add(turned([[0.0052, 0.0085], [0.0052, 0.012], [0.0026, 0.013]], 14), FINISH.zinc).build();

function frontBrakePipes(): BufferGeometry {
  const pipes = new Solid();
  for (const [i, hand] of HANDS.entries()) {
    const [x, y, z] = OUTPUTS[i];
    const inner = hand * 0.2505;
    pipes.add(brakePipe([
      [x, y, z + 0.006], [x, y, z + 0.044 + 0.007 * i], [1.036, y, z + 0.044 + 0.007 * i], [1.036, inner, z + 0.044 + 0.007 * i], [1.036, inner, 0.437], [1.712, inner, 0.437], [1.712, hand * 0.45, 0.46], [1.66, hand * 0.573, 0.466], [1.606, hand * 0.573, 0.466],
    ]), PIPE_STEEL);
  }
  return pipes.build();
}
/** Down in front of the tub, through its tunnel, out behind it and along the lower tubes of the rear subframe. */
function rearBrakePipes(): BufferGeometry {
  const pipes = new Solid();
  for (const [i, hand] of HANDS.entries()) {
    const [x, y, z] = OUTPUTS[2 + i];
    const [side, up, lane] = [-0.348 + 0.008 * i, z + 0.028 + 0.007 * i, -0.08 - 0.009 * i];
    const out = (at: Spot) => across(at, hand);
    pipes.add(brakePipe([
      [x, y, z + 0.006], [x, y, up], [1.034, y, up], [1.034, side, up], [1.034, side, 0.232 + 0.008 * i], [1.034, lane, 0.232 + 0.008 * i], [1.034, lane, 0.12], [-0.2, lane, 0.12],
      out([-0.2, 0.262, 0.122]), out([-0.262, 0.262, 0.122]), out([-0.262, 0.4, 0.122]), out([-0.27, 0.425, 0.2]), out([-0.27, 0.4925, 0.2]), out([-0.27, 0.4925, 0.15]), out([-0.866, 0.4925, 0.15]), out([-0.905, 0.512, 0.24]), out([-0.985, 0.512, 0.479]),
      out([-1.03, 0.564, 0.479]), out([-1.059, 0.564, 0.479]),
    ]), PIPE_STEEL);
  }
  return pipes.build();
}
/** From the unions of the two master cylinders in the front wall of the tub. */
const UNIONS: readonly Spot[] = [[1.021, 0.18, 0.3], [1.021, 0.162, 0.3]];
function supplyPipes(): BufferGeometry {
  const pipes = new Solid();
  for (const [i, from] of UNIONS.entries()) {
    const [x, y, z] = INPUTS[i];
    const [side, up, low] = [-0.356 - 0.007 * i, z + 0.026 - 0.007 * i, 0.31 + 0.009 * i];
    pipes.add(brakePipe([from, plus(from, [0.024 + 0.007 * i, 0, 0]), [from[0] + 0.024 + 0.007 * i, from[1] - 0.03, low], [1.045 + 0.007 * i, side, low], [1.045 + 0.007 * i, side, up], [x, side, up], [x, y, up], [x, y, z + 0.006]], 0.012), PIPE_STEEL);
  }
  return pipes.build();
}

// Data, radio, sensors

const LOGGER = place([0.835, -0.475, 0.1145]);
function dataLogger(): BufferGeometry {
  const shell = new Solid().add(cut(rounded(0.126, 0.092, 0.008), 0.031, [], 0.0014), { ...anodised("#2b2e34"), rough: 0.4 }, place([0, 0, 0.0185]));
  for (let i = 0; i < 9; i++) shell.add(block(0.0022, 0.08, 0.004, 0.0004), { ...anodised("#2b2e34"), rough: 0.4 }, place([0.02 + i * 0.005, 0, 0.0355]));
  for (const x of HANDS) for (const y of HANDS) shell.add(cut(circle(0.007, 14), 0.003, [], 0.0005), FINISH.milled, place([x * 0.054, y * 0.0475, 0.0045])).put(bolt(4, 8), place([x * 0.054, y * 0.0495, 0.006]));
  return shell.add(print("LOGGER", 0.0085), INK, readable([-0.024, -0.018, 0.0342])).add(print("200 HZ  64 GB", 0.0042), plastic("#aab0ba"), readable([-0.024, -0.0035, 0.0342])).add(face(rounded(0.05, 0.0014, 0.0006)), plastic("#37c65a"), readable([-0.024, -0.0105, 0.0342]))
    .put(socket(0.0095, "#2f9e4f"), aim([-0.063, 0.024, 0.0185], BACK)).put(socket(0.0095, "#d9a514"), aim([-0.063, -0.014, 0.0185], BACK))
    .add(cut(rounded(0.02, 0.01, 0.003), 0.004, [], 0.0008), FINISH.rubber, aim([0.0635, 0, 0.0175], X)).build();
}
const RADIO: Spot = [-0.2245, -0.475, 0.405];
function telemetryRadio(): BufferGeometry {
  const axes = aim(RADIO, X);
  const on = (x: number, y: number, z: number) => axes.clone().multiply(place([x, y, z]));
  const shell = new Solid().add(cut(rounded(0.104, 0.13, 0.007), 0.026, [], 0.0014), { ...anodised("#32363d"), rough: 0.42 }, on(0, 0, 0.0145)).add(cut(rounded(0.118, 0.022, 0.005), 0.003, HANDS.map((x) => circle(0.0033, 12, [x * 0.0535, 0])), 0.0005), FINISH.milled, on(0, 0.05, 0.0015));
  for (let i = 0; i < 11; i++) shell.add(block(0.09, 0.002, 0.0055, 0.0004), { ...anodised("#32363d"), rough: 0.42 }, on(0, 0.004 - i * 0.0055, 0.0298));
  shell.add(print("TELEMETRY", 0.0085), INK, on(0, 0.044, 0.0277)).add(print("2.4 GHZ  20 KM", 0.0046), plastic("#aab0ba"), on(0, 0.029, 0.0277)).add(print("CAR 007", 0.0046), plastic("#aab0ba"), on(0, 0.0185, 0.0277));
  // Cable to the aerial on the roof, along the main hoop.
  return shell.add(cut(circle(0.0045, 6), 0.007, [], 0.0005), FINISH.gold, aim(plus(RADIO, [0.0145, 0.03, 0.0685]), Z)).add(hose([plus(RADIO, [0.0145, 0.03, 0.07]), plus(RADIO, [0.0145, 0.03, 0.11]), [-0.205, -0.49, 0.62], [-0.205, -0.52, 0.78], [-0.2, -0.45, 1.0], [-0.22, -0.2, 1.075], [-0.222, 0.0, 1.085]], 0.0022, 0.06, 7), FINISH.plastic)
    .put(plug(0.0075, "#2456a8"), aim(plus(RADIO, [0.0145, -0.025, -0.0865]), Z)).add(hose([plus(RADIO, [0.0145, -0.025, -0.092]), [-0.21, -0.5, 0.2], [-0.2, -0.515, 0.145], [-0.115, -0.505, 0.133], [-0.108, -0.444, 0.127], [-0.133, -0.444, 0.127]], 0.0035, 0.03, 8), CLOTH)
    .put(plug(JUNCTION.plug, "#2456a8"), aim([-0.1425, -0.444, 0.127], BACK)).build();
}

const JUNCTIONS: readonly Spot[] = [[0.935, -0.42, 0.1155], [-0.18, -0.43, 0.1155]];
/** Its length runs across the car: the loom arrives from the middle, the other end carries the resistor, boxes plug in at the front. */
const onJunction = (index: 0 | 1, at: Spot = [0, 0, 0]) => place(JUNCTIONS[index], [0, 0, PI / 2]).multiply(place(at));
const JUNCTION = { half: 0.028, side: 0.015, up: 0.0115, spare: [0.014, -0.014], plug: 0.0068 };
/** Four sockets on one pair of wires. */
function junction(): BufferGeometry {
  const { half, side, up, spare } = JUNCTION;
  const shell = new Solid().add(cut(rounded(2 * half, 2 * side, 0.004), 0.02, [], 0.0012), FINISH.plastic, place([0, 0, up])).add(cut(rounded(0.0125, 0.058, 0.005), 0.0025, HANDS.map((y) => circle(0.0021, 10, [0, y * 0.0235])), 0.0004), FINISH.plastic, place([0, 0, 0.00125]))
    .add(print("CAN", 0.0085), INK, place([0, 0, up + 0.0101], [0, 0, PI / 2]));
  for (const x of spare) shell.put(socket(0.0062, "#2f9e4f", false), aim([x, -side, up], [0, -1, 0]));
  for (const x of HANDS) shell.put(socket(0.0062, "#2f9e4f", false), aim([x * half, 0, up], [x, 0, 0]));
  for (const y of HANDS) shell.put(bolt(4, 6), place([0, y * 0.0235, 0.0025]));
  return shell.build();
}
/** A plug with nothing but a resistor in it. */
const terminator = () => new Solid().put(plug(JUNCTION.plug, "#b3202a")).add(turned([[0.0045, -0.011], [0.0045, 0.002]], 14), FINISH.plastic).add(turned([[0, -0.0125], [0.004, -0.0125], [0.0047, -0.011]], 14), RED).build();
/** Rubber over a socket of radius `r` that nothing is plugged into. */
const dustCap = (r: number) => solid(turned([[1.16 * r, 0.44 * r], [1.24 * r, 0.44 * r], [1.24 * r, 0.62 * r], [1.17 * r, 0.7 * r], [1.17 * r, 1.4 * r], [1.05 * r, 1.52 * r], [0.5 * r, 1.52 * r], [0.42 * r, 1.44 * r], [0, 1.44 * r]], 22), FINISH.rubber);

const MOTION = place([-0.032, 0, 0.3005]);
function motionSensor(): BufferGeometry {
  const shell = new Solid().add(cut(rounded(0.05, 0.036, 0.004), 0.017, [], 0.0012), { ...FINISH.milled }, place([0, 0, 0.012])).add(cut(rounded(0.05, 0.062, 0.006), 0.0035, HANDS.map((y) => circle(0.0028, 12, [0, y * 0.025])), 0.0005), FINISH.milled, place([0, 0, 0.00175]))
    .add(print("YAW", 0.0062), NIGHT, readable([-0.008, -0.007, 0.0207])).add(print("X Y Z", 0.004), RED, readable([-0.008, 0.006, 0.0207]));
  const arrow: Point[] = [[0.007, 0], [0.002, 0.0028], [0.002, 0.0008], [-0.006, 0.0008], [-0.006, -0.0008], [0.002, -0.0008], [0.002, -0.0028]];
  for (const turn of [0, PI / 2]) shell.add(cut(arrow, 0.0003), RED, place([0.0145, 0, 0.0207], [0, 0, turn]));
  return shell.put(plug(0.0062, "#d9a514"), aim([-0.0425, 0, 0.012], X)).add(hose([[-0.047, 0, 0.012], [-0.075, 0, 0.012], [-0.1, -0.07, 0.004], [-0.1, -0.128, 0.0], [-0.1, -0.14, -0.05], [-0.1, -0.16, -0.168], [-0.1, -0.262, -0.168], [-0.095, -0.3, -0.143], [-0.08, -0.352, -0.146], [-0.076, -0.416, -0.1735], [-0.101, -0.416, -0.1735]], 0.003, 0.03, 8), CLOTH)
    .put(plug(JUNCTION.plug, "#d9a514"), aim([-0.1105, -0.416, -0.1735], BACK)).build();
}

/** Sits in the opening that the tail leaves free, 15 red lamps in three rows. */
const LAMP = { x: tailDepth(0, 0.415) + 0.012, z: 0.415 };
function rainLight(): BufferGeometry {
  const axes = aim([LAMP.x, 0, LAMP.z], BACK);
  const on = (x: number, y: number, z: number) => axes.clone().multiply(place([x, y, z]));
  const lamp = new Solid().add(cut(rounded(0.192, 0.054, 0.012), 0.026, [], 0.002), FINISH.plastic, on(0, 0, -0.013)).add(cut(rounded(0.184, 0.046, 0.009), 0.002), plastic("#4c0a0c", 0.2), on(0, 0, 0.0006));
  for (let i = 0; i < 10; i++) for (let k = 0; k < 3; k++) lamp.add(turned([[0.0062, 0], [0.005, 0.0022], [0, 0.004]], 10), plastic("#ff2a20", 0.12), on((i - 4.5) * 0.0178, (k - 1) * 0.0142, 0.0015));
  for (let i = 0; i < 9; i++) lamp.add(block(0.0024, 0.042, 0.009, 0.0005), FINISH.milled, on((i - 4) * 0.018, 0, -0.0302));
  // It stands on the rear crash beam.
  for (const x of HANDS) lamp.add(cut(rounded(0.018, 0.03, 0.003), 0.003, [circle(0.0028, 10, [0, -0.008])], 0.0004), FINISH.steel, place([-1.985, x * 0.07, 0.3945]))
    .add(block(-1.985 - LAMP.x - 0.028, 0.018, 0.003, 0.0005).translate((LAMP.x + 0.028 - 1.985) / 2, x * 0.07, 0.3945), FINISH.steel).add(cut(rounded(0.018, 0.034, 0.003), 0.003), FINISH.steel, aim([LAMP.x + 0.0275, x * 0.07, 0.41], BACK));
  return lamp.put(plug(0.0062, "#8b8f96"), aim([LAMP.x + 0.054, 0, LAMP.z + 0.006], BACK)).build();
}

// Looms: bundles of wires in braid, with a printed sleeve wherever a branch leaves.

const TRUNK = { y: -0.309, z: 0.1385 };
const LOOM_HOLE: Spot = [CELL.front, -0.42, 0.66];
/** Where the cables of the wheel speed sensors end, left side. */
const SPEED_ENDS: readonly Spot[] = [[1.466, 0.711, 0.436], [-1.194, 0.701, 0.45]];

function loom(runs: readonly (readonly [number, readonly Spot[]])[], tags: readonly (readonly [string, Spot, Spot])[]): Solid {
  const body = new Solid();
  for (const [radius, points] of runs) {
    body.add(swept(bent(points, 0.045, 5), circle(radius, radius > 0.005 ? 10 : 7)), CLOTH);
    // Tape at both ends of a branch.
    for (const [from, to] of [[points[0], points[1]], [points[points.length - 1], points[points.length - 2]]]) body.add(tube(radius + 0.0009, radius, 0, 0.014, 12), FINISH.rubber, aim(from, between(from, to)));
  }
  for (const [text, at, along] of tags) {
    const length = 0.0056 * text.length + 0.004;
    const axes = aim(at, along);
    body.add(tube(0.0095, 0.0085, -length / 2, length / 2, 14), INK, axes).add(print(text, 0.0056), NIGHT, new Matrix4().makeBasis(vector(along).normalize(), new Vector3(0, 0, 1).cross(vector(along)).normalize(), vector(Z)).setPosition(...plus(at, [0, 0, 0.0097])));
  }
  return body;
}
/** Small plug at the end of a branch, looking along `along`. */
const ending = (body: Solid, at: Spot, along: Spot, colour = "#8b8f96", r = 0.006) => body.put(plug(r, colour), aim(spotOf(vector(at).addScaledVector(vector(along).normalize(), -2.8 * r)), along));

function cockpitLoom(): BufferGeometry {
  const { y, z } = TRUNK;
  const [, connectorY, connectorZ] = COUPLINGS.wiring;
  const body = loom([
    [0.0082, [[0.975, y, z], [0.4, y, z], [-0.17, y, z], [-0.212, y - 0.018, z + 0.02], [-0.212, y - 0.018, connectorZ - 0.005], [-0.198, connectorY - 0.03, connectorZ], [-0.194, connectorY, connectorZ], [-0.214, connectorY, connectorZ]]],
    [0.0065, [[0.93, y, z], [0.987, y, z], [0.989, y - 0.01, 0.3], [0.989, LOOM_HOLE[1], 0.6], [0.989, LOOM_HOLE[1], LOOM_HOLE[2]], [1.03, LOOM_HOLE[1], LOOM_HOLE[2]]]],
    // To the junctions, the data logger and the power box.
    [0.0034, [[0.86, y, z], [0.905, y - 0.008, z], [0.935, -0.345, 0.129], [0.935, -0.3684, 0.127]]], [0.0034, [[-0.11, y, z], [-0.15, y - 0.012, z - 0.002], [-0.18, -0.345, 0.13], [-0.18, -0.3784, 0.127]]],
    [0.0034, [[0.66, y, z], [0.72, y - 0.01, z], [0.745, -0.451, 0.133]]], [0.0034, [[0.68, y, z], [0.735, y - 0.03, z + 0.008], [0.735, -0.47, 0.133], [0.745, -0.489, 0.133]]],
    [0.0052, [[0.14, y, z], [0.09, y - 0.004, z + 0.02], [0.0565, -0.35, 0.26], [0.0565, -0.377, 0.262], [0.0565, -0.377, 0.236]]], [0.0044, [[0.08, y, z], [0.03, y - 0.002, z + 0.02], [-0.0185, -0.345, 0.256], [-0.0185, -0.377, 0.26], [-0.0185, -0.377, 0.236]]],
  ], [["ECU", [0.45, y, z], X], ["LOGGER", [0.6, y, z], X], ["POWER", [0.2, y, z], X], ["ENGINE", [-0.08, y, z], X]]);
  for (const [i, tip] of [-0.3885, -0.3985].entries()) ending(body, [JUNCTIONS[i][0], tip, 0.127], [0, -1, 0], "#2f9e4f", JUNCTION.plug);
  ending(body, [0.768, -0.451, 0.133], X, "#2f9e4f", 0.0078);
  ending(body, [0.768, -0.489, 0.133], X, "#d9a514", 0.0078);
  for (const [x, colour] of [[0.0565, "#8b8f96"], [-0.0185, "#2456a8"]] as const) ending(body, [x, -0.377, 0.21], [0, 0, -1], colour, 0.0072);
  return body.build();
}

function frontLoom(): BufferGeometry {
  const [x, y, z] = SPEED_ENDS[0];
  const inner = 0.244;
  const side = (hand: Hand): Spot[] => ([[1.24, inner, 0.655], [1.42, inner, 0.63], [1.5, inner, 0.588], [1.55, 0.3, 0.56], [1.605, 0.36, 0.54], [1.604, 0.5, 0.51], [1.555, 0.64, 0.462], [x + 0.022, y - 0.006, z + 0.004]] as Spot[]).map((spot) => across(spot, hand));
  const body = loom([
    [0.0058, [[1.034, LOOM_HOLE[1], LOOM_HOLE[2]], [1.055, LOOM_HOLE[1], 0.662], [1.075, -0.33, 0.69], [1.12, -inner, 0.684], ...side(-1)]],
    [0.0042, [[1.1, -inner, 0.682], [1.15, -inner + 0.02, 0.664], [1.152, 0, 0.6595], [1.155, inner - 0.02, 0.664], ...side(1)]],
    [0.0036, [[1.034, -0.426, 0.655], [1.046, -0.45, 0.62], [1.04, -0.476, 0.56], [1.038, -0.478, 0.44], [ABS_X - 0.038, ABS_Y - 0.018, 0.415], [ABS_X - 0.038, ABS_Y - 0.018, 0.44]]],
  ], [["WHEEL FR", [1.34, -inner, 0.6411], [1, 0, -0.139]], ["WHEEL FL", [1.34, inner, 0.6411], [1, 0, -0.139]]]);
  for (const hand of HANDS) ending(body, across([x, y, z], hand), [-0.5, 0.9 * hand, -0.1], "#8b8f96", 0.0052);
  return ending(body, [ABS_X - 0.038, ABS_Y - 0.018, 0.4615], Z, "#d9a514", 0.0086).build();
}

/** Hangs under the upper tubes of the rear subframe. */
function rearLoom(): BufferGeometry {
  const [x, y, z] = SPEED_ENDS[1];
  const toWheel = (hand: Hand): Spot[] => ([[-1.055, 0.515, 0.705], [-1.17, 0.612, 0.625], [-1.197, 0.638, 0.56], [-1.197, 0.644, 0.475], [x, y - 0.03, z + 0.006]] as Spot[]).map((spot) => across(spot, hand));
  const body = loom([
    [0.0062, [[-0.212, -0.327, 0.58], [-0.212, -0.332, 0.655], [-0.2, LOOM_HOLE[1], LOOM_HOLE[2]], [-0.285, LOOM_HOLE[1], LOOM_HOLE[2]], [-0.36, -0.47, 0.71], [-1.03, -0.4475, 0.7425], [-1.22, -0.262, 0.7425], [-1.64, -0.262, 0.7425]]],
    [0.0034, [[-0.93, -0.451, 0.738], [-1.0, -0.4515, 0.734], ...toWheel(-1)]],
    [0.0038, [[-1.2, -0.272, 0.7425], [-1.262, -0.21, 0.7425], [-1.262, 0.21, 0.7425], [-1.21, 0.266, 0.7425], [-1.07, 0.42, 0.7425], ...toWheel(1)]],
    ...HANDS.map((hand) => [0.0026, [[-1.262, hand * 0.14, 0.7425], [-1.264, hand * PROBE_END[1], 0.7425], [-1.278, hand * PROBE_END[1], 0.7425]]] as const),
    [0.0036, [[-1.62, -0.262, 0.7425], [-1.665, -0.24, 0.735], [-1.672, -0.085, 0.69], [-1.69, -0.085, 0.665], [-1.73, -0.085, 0.665], [-1.93, -0.06, 0.655], [-1.982, -0.01, 0.56], [-1.982, 0, 0.424], [LAMP.x + 0.062, 0, LAMP.z + 0.006]]],
  ], [["WHEEL RR", [-0.8, -0.4552, 0.7313], [-1, 0.0335, 0.0485]], ["RAIN LIGHT", [-1.5, -0.262, 0.7425], BACK]]);
  for (const hand of HANDS) ending(ending(body, across([x, y - 0.002, z], hand), [0, hand, -0.2], "#8b8f96", 0.0052), across(PROBE_END, hand), BACK, "#d9a514", 0.0056);
  return body.build();
}

/** From the front loom over the fuel cell to its pumps, and down between the cross plate and the radiator to both fans. */
function pumpLoom(): BufferGeometry {
  const [pumpX, pumpY] = [CELL_X + ON_PLATE.power[0], ON_PLATE.power[1]];
  const upwards: Spot = [sin(LEAN), 0, cos(LEAN)];
  const fans = HANDS.map((hand) => seen(RADIATOR.clone().multiply(aim([hand * FAN.x, 0, FAN.arms - 0.0025], Z, Y)), [0.06, -0.1326, -0.03]));
  const down = ([x, y, z]: Spot, far: number): Spot => [x - upwards[0] * far, y, z - upwards[2] * far];
  const body = loom([
    [0.0042, [[1.26, -0.244, 0.6525], [1.31, -0.243, 0.6455], [1.37, -0.2, 0.622], [1.46, -0.155, 0.612], [1.66, -0.155, 0.61], [1.81, -0.15, 0.614], [1.862, -0.125, 0.585], [1.862, -0.125, 0.24]]],
    [0.0036, [[1.44, -0.16, 0.6135], [1.5, -0.1, 0.624], [1.55, 0.02, 0.63], [pumpX, pumpY, 0.66], [pumpX, pumpY, 0.6245]]],
    [0.003, [[1.862, -0.125, 0.27], [1.866, -0.13, 0.215], [1.908, -0.162, 0.2], down(fans[1], 0.036), down(fans[1], 0.0205)]],
    [0.003, [[1.862, -0.125, 0.27], [1.864, -0.115, 0.21], [1.918, -0.09, 0.2], [1.918, 0.2, 0.2], [1.913, fans[0][1], 0.198], down(fans[0], 0.036), down(fans[0], 0.0205)]],
  ], [["PUMPS", [1.55, -0.155, 0.6111], X], ["FANS", [1.72, -0.1532, 0.6116], X]]);
  for (const tip of fans) ending(body, tip, upwards, "#8b8f96", 0.007);
  return ending(body, [pumpX, pumpY, 0.594], [0, 0, -1], "#c23a1e", 0.0105).build();
}

function engineConnector(): BufferGeometry {
  const [x, y, z] = COUPLINGS.wiring;
  const axes = aim([CELL.back - 0.0022, y, z], BACK);
  const body = new Solid().add(cut(rounded(0.05, 0.05, 0.007), 0.003, HANDS.flatMap((a) => HANDS.map((b) => circle(0.0024, 10, [a * 0.0195, b * 0.0195]))), 0.0005), FINISH.black, axes.clone().multiply(place([0, 0, 0.0015])))
    .add(turned([[0.0195, 0.003], [0.0195, 0.0065], [0.0165, 0.007], [0.0165, CELL.back - x - 0.0022], [0.0145, CELL.back - x - 0.0022], [0.0145, 0.008], [0, 0.008]], 32), anodised("#b3202a"), axes)
    .add(turned([[0.0125, -0.03], [0.0165, -0.026], [0.0165, 0]], 28), FINISH.black, axes);
  for (const [count, r] of [[1, 0], [6, 0.004], [12, 0.0076], [18, 0.0112]]) for (const [a, b] of circle(r, count)) body.add(rod(0.0007, 0.008, 0.0145, 5), FINISH.gold, axes.clone().multiply(place([a, b, 0])));
  return body.build();
}
/** Along the two trunks, about a hand apart. */
const TIES: readonly { at: Spot; along: Spot; away: Spot }[] = [
  ...[0.88, 0.76, 0.53, 0.3, 0.02, -0.17].map((x) => ({ at: [x, TRUNK.y, TRUNK.z] as Spot, along: X, away: [0, 0, -0.42] as Spot })),
  ...[-0.45, -0.58, -0.71, -0.9].map((x) => ({ at: [x, -0.47 - ((x + 0.36) * 0.0225) / 0.67, 0.71 - ((x + 0.36) * 0.0325) / 0.67] as Spot, along: [-1, 0.0336, 0.0485] as Spot, away: [-0.2, -0.1, 0.36] as Spot })),
];
const cableTie = () => new Solid().add(tube(0.0098, 0.0082, -0.0021, 0.0021, 18), plastic("#e8e6df", 0.4)).add(block(0.0065, 0.0055, 0.0058, 0.0006), plastic("#e8e6df", 0.4), place([0.0115, 0, 0])).add(block(0.0016, 0.0011, 0.0036, 0.0002), plastic("#e8e6df", 0.4), place([0.0155, 0.0006, 0])).build();

export function electronics(): System {
  const parts: Part[] = [];
  const raised = (z: number, at: Matrix4) => goes([0, 0, z], at);

  const ecu = into(parts, "Engine control unit");
  ecu("ECU housing", "Milled from one block of aluminium", "The box whose firmware the other tabs race, break and prove: ABS, traction control, gearshifts and more are decided in here.", ecuHousing, [raised(0.2, inEcu([0, 0, 0]))], { casing: true });
  ecu("Circuit board", "Four layers, coated against damp", "Carries the processor. The simulator runs the very same firmware, but gives it a computed car instead of a real one.", circuitBoard, [raised(0.3, inEcu([0, 0, 0.0123]))], { inside: true });
  const standing = (name: string, spec: string, job: string, shape: () => BufferGeometry, places: readonly Point[]) => ecu(name, spec, job, shape, places.map((at) => raised(0.33, onBoard(at))), { inside: true });
  standing("Microcontroller", "Cortex-M4F, computes with 32-bit fractions", "Runs the firmware: every 2 ms it works out speed, ABS and traction control, every 10 ms it looks for faults.", processor, [ON_BOARD.processor]);
  standing("CAN transceiver", "Two, one for each pair of wires", "Turns the voltage between two wires into messages. The firmware throws away every one whose checksum is wrong.", () => chip([0.0052, 0.0042, 0.0015], 4, false, "CAN"), TRANSCEIVERS);
  standing("Flash memory", "Firmware and calibration", "One source code in Rust is compiled twice: for this chip, and as WebAssembly for the car on the Watch tab.", () => chip([0.014, 0.0085, 0.0014], 11, false, "FLASH"), [ON_BOARD.memory]);
  standing("Watchdog", "Resets the processor", "If the firmware hangs, it starts afresh. The bench restarts it at full speed and checks that it finds its way back.", () => chip([0.0052, 0.0042, 0.0015], 4, false, "RESET"), [ON_BOARD.watchdog]);
  standing("Output stage", "Nine transistors, 40 A", "Fire the coils and open the injectors. Traction control acts here, by leaving out sparks: quicker than any throttle.", outputStage, STAGES);
  standing("Board connector", "20 gold-plated contacts", "Joins the board to a socket in the wall of the box.", boardConnector, ECU.plug.map((y): Point => [0.0665, y]));
  ecu("Board screw", "M4 × 6, locked with a drop of varnish", "Six of them press the board onto its pillars. Vibration would otherwise break the solder.", () => bolt(4, 6), BOARD_SCREWS.map(([x, y]) => raised(0.36, inEcu([x, y, 0.0131]))), { inside: true });
  ecu("ECU seal", "Silicone cord, 1.8 mm", "Keeps rain and cleaning water out.", ecuSeal, [raised(0.41, inEcu([0, 0, ECU.height]))], { inside: true });
  ecu("ECU lid", "Aluminium, black anodised, with cooling fins", "Closes the box and gives off its heat. The lamps show running firmware, messages on the bus and stored faults.", ecuLid, [raised(0.48, inEcu([0, 0, ECU.height]))]);
  ecu("ECU lid screw", "M4 × 10, stainless", "Ten of them. One carries a seal, so that the officials see whether the box was opened.", () => bolt(4, 10, "socket", FINISH.steel), LID_SCREWS.map(([x, y]) => raised(0.55, inEcu([x, y, ECU.height + 0.0036]))));
  for (const [i, colour, name, job] of [[0, "#b3202a", "ECU socket, engine side", "Speed, cam and knock sensors come in here; sparks and injection pulses go out."], [1, "#2456a8", "ECU socket, chassis side", "Power and the CAN bus: pedals, wheel speeds, acceleration and dials come in, commands for throttle and brakes go out."]] as const) {
    ecu(name, "37 gold-plated contacts", job, () => socket(0.0128, colour), [goes([0.055, 0, 0.2], ECU.axes.clone().multiply(aim([ECU.face - 0.0012, ECU.plug[i], ECU.z], X)))]);
  }
  ecu("Engine plug", "Red locking ring, 37 contacts", "A quarter of a turn locks it. The ring clicks, and no vibration opens it again.", () => unitPlug(0), [goes([0.09, 0.22, 0.2])]);
  ecu("Chassis plug", "Blue locking ring, 37 contacts", "Messages through this plug are all that the firmware ever learns about the car, in reality and in the simulator.", () => unitPlug(1), [goes([0.09, 0.22, 0.2])]);
  ecu("ECU rubber mount", "Soft rubber", "The kerbs shake the car with ten times its weight. The box feels only a third of that.", ecuRubber, ECU_FEET.map(([x, y]) => raised(0.1, inEcu([x, y, 0.0085]))));
  ecu("ECU mounting bolt", "M6 × 35", "Four of them, in inserts glued into the floor of the tub.", () => bolt(6, 35), ECU_FEET.map(([x, y]) => goes([0, Math.sign(y) * 0.05, 0.3], inEcu([x, y, 0.018]))));

  const power = into(parts, "Power");
  power("Power box housing", "Milled aluminium", "Hands out the current for pumps, fans, lamps and computers. The simulator takes it for granted that this works.", powerHousing, [raised(0.12, POWER)], { casing: true });
  power("Power board", "32 transistors, copper bars", "Switches without contacts or fuses. A short circuit is cut off within a thousandth of a second.", powerBoard, [raised(0.22, POWER.clone().multiply(place([0, 0, 0.016])))], { inside: true });
  power("Power box lid", "With a lamp for every output", "One look shows which circuit has been switched off. Here it is number ten.", powerLid, [raised(0.32, POWER.clone().multiply(place([0, 0, 0.0455])))]);
  power("Power box screw", "M4 × 10", "Holds the lid on its seal.", () => bolt(4, 10), POWER_SCREWS.map(([x, y]) => raised(0.42, POWER.clone().multiply(place([x, y, 0.0505])))));
  power("Battery case", "Carbon-filled plastic", "A lead battery of the same power would weigh 15 kilograms more.", batteryCase, [raised(0, inBattery())], { casing: true });
  power("Battery cell", "Lithium iron phosphate, 26 × 65 mm", "Of all lithium cells this kind is the hardest to set on fire.", batteryCell, CELLS.map(([x, y]) => raised(0.18, inBattery(BATTERY.low + 0.005).multiply(place([x, y, 0])))), { inside: true });
  power("Cell connector", "Nickel strips on a spacer", "Joins the cells into four groups of 3.2 volts each.", cellPlate, [raised(0.25, inBattery(BATTERY.low + 0.0745))], { inside: true });
  power("Battery guard", "Watches every group of cells", "Switches the battery off before a cell gets too full, too empty or too hot.", batteryGuard, [raised(0.31, inBattery(BATTERY.low + 0.094))], { inside: true });
  power("Battery lid", "With both terminals", "Red is plus. It is always the last one to come on and the first one to come off.", batteryLid, [raised(0.38, inBattery(BATTERY.high))]);
  power("Battery clamp", "Aluminium, 3 mm, rubber pads", "Rules ask that it holds the battery at 25 times its weight, even upside down.", batteryClamp, CLAMPS.map((x) => raised(0.5, inBattery().multiply(place([x, 0, 0])))));
  power("Clamp bolt", "M6 × 20", "Goes into the floor of the tub.", () => bolt(6, 20), CLAMPS.flatMap((x) => CLAMP_BOLTS.map((y) => raised(0.62, inBattery(0.1192).multiply(place([x, y, 0]))))));
  power("Kill switch", "Rated for 250 A", "Cuts battery and engine off at once. The driver reaches it, and so do rescuers, with a pull cable.", isolator, [goes([0, -0.16, 0.12], place(ISOLATOR))]);
  power("Kill switch screw", "M6 × 12", "Two of them, into inserts in the floor.", () => bolt(6, 12), HANDS.map((x) => goes([0, -0.16, 0.24], place(plus(ISOLATOR, [x * 0.03, 0.024, 0.003])))));
  power("Socket cap", "Rubber", "Keeps water out of the outputs that this car does not use.", () => dustCap(0.0088), [-0.076, -0.001].map((x) => raised(0.38, POWER.clone().multiply(place([x, 0.043, 0.0505])))));
  power("Power cable", "Copper, 35 mm²", "The starter draws 200 amperes through it. That is why it is as thick as a finger.", powerCables, [goes([0, -0.34, 0.16])]);
  power("Terminal nut", "M8, with washer", "Checked with a torque wrench. A loose one gets hot enough to melt the lid.", terminalNut,
    [...TERMINALS.map((at) => raised(0.44, inBattery(BATTERY.high).multiply(place([...at, 0.018])))), ...POWER_STUDS.map((at) => raised(0.38, POWER.clone().multiply(place([...at, 0.0627]))))]);

  const abs = into(parts, "ABS unit");
  const lifted = (x: number, z = 0.22): Spot => [x, 0, z];
  abs("Valve block", "Milled aluminium, two valves for each wheel", "The ECU sends a pressure limit for each wheel, 500 times a second. The valves can hold or bleed pressure, never add any.", valveBlock, [goes(lifted(0.08))]);
  abs("Pump motor", "12 V, 300 W", "Pumps the fluid that was let off back towards the master cylinder. The driver feels it in the pedal.", pumpMotor, [goes(lifted(0.2), inAbs([HYDRAULIC.to, 0, 0]))]);
  abs("Pump motor screw", "M4 × 10", "Three of them fix the motor to the block.", () => bolt(4, 10), MOTOR_BOLTS.map(([y, z]) => goes(lifted(0.3), inAbs([HYDRAULIC.to + 0.002, y, z]))));
  abs("Solenoid valve", "Opens in 3 thousandths of a second", "One lets pressure in, its neighbour lets it out. Eight of them serve four wheels.", solenoid, VALVES.map(([y, z]) => goes(lifted(0), inAbs([HYDRAULIC.from, y, z], BACK))), { inside: true });
  abs("ABS electronics", "Plastic housing with a 26-pin socket", "Reads the brake command on the CAN bus and sends current through the coils. No command means plain brakes, without ABS.", absElectronics, [goes(lifted(-0.1))]);
  abs("ABS bracket", "Sheet steel on rubber feet", "Bolted to the front wall of the tub.", absBracket, [goes([0, 0, 0.06])]);
  abs("ABS bracket bolt", "M6 × 30", "Two of them, through spacers, hold the bracket to the tub.", () => bolt(6, 30), HANDS.map((y) => goes([0.16, 0, 0.06], aim([CELL.front + 0.0145, ABS_Y + y * ABS_BOLT, ABS_Z - 0.0905], X))));
  abs("Front brake pipes", "Steel, 4.75 mm", "Bent by hand around the front subframe, up to the hoses of the front calipers.", frontBrakePipes, [goes([0.12, 0, 0.44])]);
  abs("Rear brake pipes", "Steel, 4.75 mm", "Run through the tunnel under the cockpit and along the frame to the rear calipers.", rearBrakePipes, [goes([0, 0, -0.3])]);
  abs("Supply pipes", "Steel, 4.75 mm", "Two separate circuits come from the master cylinders. If one leaks, the other still stops the car.", supplyPipes, [goes([0.1, 0, 0.32])]);
  abs("Pipe nut", "M10 × 1", "Presses the flared end of a pipe into its seat, tight at 150 bar.", tubeNut, [
    ...OUTPUTS.map((at) => goes(lifted(0.08, 0.28), place(at))), ...INPUTS.map((at) => goes(lifted(0.08, 0.28), place(at))),
    ...HANDS.map((hand) => goes([0.12, 0.05 * hand, 0.44], aim(across(BRAKE_ENDS[0], hand), X))), ...HANDS.map((hand) => goes([0, 0.05 * hand, -0.3], aim(across(BRAKE_ENDS[1], hand), X))),
    ...UNIONS.map((at) => goes([0.05, 0, 0.32], aim(at, X))),
  ]);

  const data = into(parts, "Data and sensors");
  data("Data logger", "200 readings a second, 64 GB", "Writes down everything that is said on the CAN bus. Engineers read it after the race, as you can in the telemetry of this page.", dataLogger, [raised(0.2, LOGGER)]);
  data("Telemetry radio", "2.4 GHz", "Sends the most important values to the pit wall while the car is on the track.", telemetryRadio, [goes([-0.1, 0, 0.12])]);
  data("Motion sensor", "Yaw rate and acceleration", "Speaks 200 times a second. Thanks to it the ECU still knows the speed of the car when all four wheels lock.", motionSensor, [raised(0.2, MOTION)]);
  data("Motion sensor screw", "M5 × 12", "Two, tightened evenly: a tilted sensor would feel gravity as cornering.", () => bolt(5, 12), HANDS.map((y) => raised(0.28, MOTION.clone().multiply(place([0, y * 0.025, 0.0035])))));
  data("CAN bus junction", "Four sockets", "All computers hang on the same two wires. In the Break tab you can unplug a message or damage one in five.", junction, [raised(0.1, onJunction(0)), raised(0.1, onJunction(1))]);
  data("CAN socket cap", "Rubber", "Keeps dirt out. A mechanic plugs his laptop in here to change the calibration.", () => dustCap(0.0062), JUNCTION.spare.map((x) => goes([0.05, 0, 0.1], onJunction(0, [x, -JUNCTION.side, JUNCTION.up]).multiply(aim([0, 0, 0], [0, -1, 0])))));
  data("Terminating resistor", "120 ohms", "One at each end of the bus swallows the signals. Without them echoes would garble the messages.", terminator,
    JUNCTIONS.map((at) => goes([0, -0.07, 0.1], aim(plus(at, [0, -JUNCTION.half - 0.0225, JUNCTION.up]), Y))));
  data("Rain light", "30 lamps, red", "Must be on in the rain. In the spray it is all that the driver behind can see.", rainLight, [goes([-0.24, 0, 0])]);
  data("Rain light screw", "M5 × 10", "Holds the bracket of the lamp to the crash box.", () => bolt(5, 10), HANDS.map((y) => goes([-0.24, 0, 0.08], place([-1.985, y * 0.07 - 0.008, 0.396]))));

  const wires = into(parts, "Wiring");
  wires("Cockpit loom", "Wires twisted in layers, in black braid", "The spinal cord of the car. Twisted, not parallel, so that it bends without pulling at any wire.", cockpitLoom, [goes([0, 0, -0.34])]);
  wires("Front loom", "Wheel speeds and ABS", "Two wires for each wheel. Break one in the Break tab: the firmware has to notice and carry on with the other three.", frontLoom, [goes([0.2, 0, 0.6])]);
  wires("Rear loom", "Wheel speeds and rain light", "Brings the speeds of the driven wheels. When they run faster than the front ones, traction control steps in.", rearLoom, [goes([-0.2, 0, 0.36])]);
  wires("Pump and fan loom", "Runs over the fuel cell to the radiator", "Feeds the fuel pumps and both fans, and brings back how much fuel is left.", pumpLoom, [goes([0.1, 0, 0.66])]);
  wires("Engine connector", "Red ring, 37 contacts, sealed", "All wires of the engine part here, so it comes out without cutting any.", engineConnector, [goes([-0.16, 0, 0.1])]);
  wires("Connector screw", "M4 × 8", "Holds the socket to the upper firewall.", () => bolt(4, 8), HANDS.flatMap((a) => HANDS.map((b) => goes([-0.26, 0, 0.1], aim([CELL.back - 0.0052, COUPLINGS.wiring[1] + a * 0.0195, COUPLINGS.wiring[2] + b * 0.0195], BACK)))));
  wires("Cable tie", "Nylon, 4.8 mm", "Ends are cut flush, or they would slice the hands of whoever works here next.", cableTie, TIES.map(({ at, along, away }, i) => goes(away, aim(at, along).multiply(turnedBy(0.6 + i)))));
  return { id: "electronics", name: "Electronics", origin: [0, 0, 0], out: [0, 0, 0], parts };
}
