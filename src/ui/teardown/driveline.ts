// The transaxle: bell housing, six straight-cut pairs of gears, the plate differential, and the driveshafts out to the rear hubs.
//
// How the drive runs: crankshaft, clutch, input shaft, a pair of gears down to the layshaft, which leads past the differential into the gear
// case; one of six pairs across to the main shaft; forward again through the bevel pinion to the crown wheel. The gearbox stands in neutral,
// so the layshaft and all six gears on the main shaft turn with the engine, while the main shaft and the wheels stand still.

import { BufferAttribute, BufferGeometry, LatheGeometry, MathUtils, Matrix4, Quaternion, SphereGeometry, Vector2, Vector3 } from "three";
import { BELL } from "./bottom-end.ts";
import { CRANK, DIFFERENTIAL, GEARBOX_END, GEARBOX_MOUNTS, HUB, HUBS } from "./fit.ts";
import { around, hull } from "./loops.ts";
import { Frame, type Part, type Place, SECTION, type System } from "./part.ts";
import { bar, box, carve, drum, extrusion, type Field, grown, join, meet, moved, sculpt, spun } from "./sculpt.ts";
import { block, bolt, circle, cut, FINISH, type Finish, lettering, pipe, place, type Point, rod, rounded, Solid, solid, type Spot, tube, turned } from "./shapes.ts";
import { arc } from "./sizes.ts";

const DEGREE = Math.PI / 180;
const sides = [1, -1] as const;
const [X, Y, Z] = [new Vector3(1, 0, 0), new Vector3(0, 1, 0), new Vector3(0, 0, 1)];
const back = (axis: Vector3) => axis.clone().negate();
const polarAt = ([y, z]: Point, radius: number, degrees: number): Point => [y + radius * Math.cos(degrees * DEGREE), z + radius * Math.sin(degrees * DEGREE)];

/** Magnesium after its bath in dichromate, which keeps it from corroding. */
const MAGNESIUM: Finish = { ...FINISH.cast, colour: "#8c8981", rough: 0.62 };
const GROUND: Finish = { ...FINISH.steel, colour: "#a3a6aa", rough: 0.24 };
const FACED: Finish = { ...FINISH.turned, colour: "#8f9296", rough: 0.3 };
const HARD: Finish = { ...FINISH.turned, colour: "#7d8085", rough: 0.3 };
const FORGED: Finish = { ...FINISH.steel, colour: "#74777b", rough: 0.42 };
const CHROME: Finish = { ...FINISH.turned, colour: "#e2e4e7", rough: 0.1, skin: "plain" };
const DARK: Finish = { ...FINISH.black, colour: "#0c0c0e", metal: 0.2, rough: 0.8 };
const HOSE: Finish = { ...FINISH.carbon, colour: "#2e3034", rough: 0.55 };
const SEAL: Finish = { ...FINISH.rubber, colour: "#5a2618" };

// Where the shafts lie, seen from the front of the car: y, z

const AXLE = DIFFERENTIAL.x;
/** The shaft that carries the bevel pinion. Its axis meets that of the differential. */
const MAIN: Point = [0, DIFFERENTIAL.z];
const INPUT: Point = [0, CRANK.z];
/** Low enough to pass under the differential. */
const LAY: Point = [0.056, 0.236];
const between = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const heading = (a: Point, b: Point) => Math.atan2(b[1] - a[1], b[0] - a[0]);
const CENTRES = between(MAIN, LAY);
const BARREL = polarAt(MAIN, 0.095, 155);
const RAILS = [polarAt(MAIN, 0.0855, 125), polarAt(MAIN, 0.0855, 185)] as const;

/** Where the parts of the casing begin and end along the car. */
const AT = { front: CRANK.back, bell: -1.107, flange: -1.115, transfer: -1.103, bulkhead: [-1.283, -1.3225], case: -1.556, carrier: -1.57 } as const;
/** What the clutch finds in the bell housing: the face that presses its springs, the radius of that ring, and the splines of the input shaft. */
export const CLUTCH_SIDE = { face: -1.058, radius: 0.036, spline: { radius: 0.0125, teeth: 20, from: -0.994, to: -1.06 }, room: 0.13 };
/** Ends of the hoses to the gearbox oil cooler, both opening to the front: out of the pump, back into the casing. */
export const GEARBOX_OIL = { out: [-1.6, 0.205, 0.335], back: [-1.52, 0.205, 0.365] } as const;
/** Where the hydraulic line of the clutch pedal ends. */
export const CLUTCH_LINE = [-1.06, -0.15, 0.4] as const;

/** Teeth on the layshaft and on the main shaft, and how wide they are. */
const GEARS = [
  { teeth: [15, 48], width: 0.022, name: "First", job: "For the start and the slowest hairpins. The largest wheel in the box, because it multiplies the torque by more than three." },
  { teeth: [20, 44], width: 0.02, name: "Second", job: "Its dogs face the same ring as those of first gear, so one fork serves both." },
  { teeth: [27, 46], width: 0.019, name: "Third", job: "The gear for most slow corners. From here on the steps between the gears get smaller." },
  { teeth: [29, 40], width: 0.018, name: "Fourth", job: "Turns freely on its needles until the dog ring locks it to the shaft." },
  { teeth: [31, 36], width: 0.017, name: "Fifth", job: "The higher the gear, the more alike the two wheels of a pair become." },
  { teeth: [34, 34], width: 0.017, name: "Sixth", job: "For the longest straight. Both of its wheels have 34 teeth." },
] as const;
const LAY_JOBS = [
  "Splined to the layshaft, so it always turns with it. Another ratio means another pair of wheels.",
  "Its teeth are cut straight: louder than slanted ones, but they do not push the shafts sideways.",
  "Polished until it shines, because a smooth tooth runs cooler and lasts longer.",
  "Turns as fast as its mate, so sixth gear passes the drive on unchanged.",
];
type Teeth = (typeof GEARS)[number]["teeth"];
/** Between two gears that share a dog ring, and between two pairs. */
const [RING_ROOM, PAIR_ROOM] = [0.03, 0.006];
/** Middle of each gear along the car. */
const GEAR_X = GEARS.map(({ width }, i) =>
  GEARS.slice(0, i).reduce((x, gear, k) => x - gear.width - (k % 2 ? PAIR_ROOM : RING_ROOM), -1.328) - width / 2);
const RING_X = [0, 2, 4].map((i) => GEAR_X[i] - GEARS[i].width / 2 - RING_ROOM / 2);
const layRadius = ([small, large]: Teeth) => (CENTRES * small) / (small + large);
const mainRadius = ([small, large]: Teeth) => (CENTRES * large) / (small + large);
/** Radius of the main shaft and of the layshaft where the gears sit. */
const [MAIN_SHAFT, LAY_SHAFT] = [0.0185, 0.0145];

/** Bevel gears of the final drive. The crown wheel is on the right, or the car would drive backwards. */
const FINAL = { pinion: 11, crown: 45, radius: 0.078, face: 0.022, back: 0.044, spiral: 0.24 };
const CROWN_SIDE = -1;

/** Driveshaft: middle of the inner and of the outer joint, from the middle of the car. */
const INNER_JOINT = 0.172;
const OUTER_JOINT = HUBS[1].y - 0.175;
const [RUN, RISE] = [OUTER_JOINT - INNER_JOINT, HUBS[1].z - DIFFERENTIAL.z];
const SHAFT_LENGTH = Math.hypot(RUN, RISE);
const TILT = Math.atan2(RISE, RUN);

// Axes

/** Parts drawn around an axis that runs along the car: the third number points to the front. */
const along = ([y, z]: Point, x: number, turn = 0) => SECTION.put([y, z, x], [0, 0, turn]);
/** Turns with the engine; `turn` is where it stands at crank angle 0. */
const spinning = (axis: Point, x: number, turn: number, ratio: number) => (crank: number) => along(axis, x, turn - crank * ratio * DEGREE);
/** Something with its own axis along z, pointed the given way. */
const aimed = (at: Spot, way: Vector3) => new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(Z, way.clone().normalize())).setPosition(...at);
/** The axis of the differential: the third number points outwards on that side of the car, the first one up. */
const across = (side: number, y = 0) =>
  new Frame(new Matrix4().makeBasis(Z, X.clone().multiplyScalar(side), Y.clone().multiplyScalar(side)).setPosition(AXLE, side * y, DIFFERENTIAL.z));
/** The outer joint: the third number points back to the middle of the car. */
const atHub = (side: number) =>
  new Frame(new Matrix4().makeBasis(back(Z), X.clone().multiplyScalar(side), Y.clone().multiplyScalar(-side)).setPosition(AXLE, side * OUTER_JOINT, HUBS[1].z));
/** A move given in the directions of a frame. */
const shift = (frame: Frame, x: number, y: number, z: number) => frame.way(x, y, z).sub(frame.way(0, 0, 0));

// Shapes that this file needs often

const lathe = (outline: readonly Point[], segments = 36) => new LatheGeometry(outline.map(([r, z]) => new Vector2(r, z)), segments).rotateX(Math.PI / 2);
const ball = (radius: number, segments = 12) => new SphereGeometry(radius, segments, Math.round(segments * 0.7));
const ringOf = (count: number, radius: number, start = 0): Point[] => circle(radius, count, [0, 0], start);
/** Moves a convex outline outwards. */
const offset = (outline: readonly Point[], by: number) => hull(outline.flatMap((point) => circle(by, 20, point)));

/** The same screw with fewer corners, for places where dozens of them sit. */
export const plain = (size: number, length: number) => () => {
  const d = size / 1000;
  return new Solid().add(cut(circle(0.75 * d, 15), d, [circle(0.46 * d, 6)]), FINISH.black, place([0, 0, 0.5 * d])).add(turned([[0.5 * d, 0.4 * d], [0, 0.4 * d]], 6), FINISH.black)
    .add(turned([[0, -length / 1000], [0.5 * d, -length / 1000], [0.5 * d, 0]], 10), { ...FINISH.black, pitch: (0.25 + 0.125 * size) / 1000 }).build();
};

/** Teeth of a splined shaft, or of the hole it goes into. */
const splines = (radius: number, teeth: number, depth: number): Point[] =>
  Array.from({ length: teeth * 4 }, (_, i) => {
    const angle = (2 * Math.PI * (Math.floor(i / 4) + [-0.3, -0.18, 0.18, 0.3][i % 4])) / teeth;
    const r = radius + (i % 4 === 1 || i % 4 === 2 ? depth : 0);
    return [r * Math.cos(angle), r * Math.sin(angle)];
  });

/** Outline of a straight-cut gear with involute flanks, one tooth at angle 0. */
function teethOf(teeth: number, radius: number): Point[] {
  const size = (2 * radius) / teeth;
  const base = radius * Math.cos(20 * DEGREE);
  const involute = (r: number) => {
    const angle = Math.acos(Math.min(1, base / r));
    return Math.tan(angle) - angle;
  };
  const half = (height: number) => (0.485 * Math.PI) / teeth + involute(radius) - involute(Math.max(base, radius + height * size));
  const flank = [[-1.2, 0.6], [0, 0], [1, 0]].map(([height, foot]) => [radius + height * size, half(height) + foot / teeth] as const);
  return Array.from({ length: teeth }, (_, tooth) => {
    const middle = (2 * Math.PI * tooth) / teeth;
    const point = (r: number, angle: number): Point => [r * Math.cos(middle + angle), r * Math.sin(middle + angle)];
    return [...flank.map(([r, angle]) => point(r, -angle)), ...flank.toReversed().map(([r, angle]) => point(r, angle))];
  }).flat();
}

/** A circle that bulges around each of `count` smaller ones. */
const lobes = (count: number, middle: number, reach: number, core: number, points = 72): Point[] =>
  Array.from({ length: points }, (_, i) => {
    const angle = (2 * Math.PI * i) / points;
    const off = angle - (Math.round((angle * count) / (2 * Math.PI)) * 2 * Math.PI) / count;
    const aside = middle * Math.sin(off);
    const bulge = Math.abs(aside) < reach ? middle * Math.cos(off) + Math.sqrt(reach * reach - aside * aside) : 0;
    const r = Math.max(core, bulge);
    return [r * Math.cos(angle), r * Math.sin(angle)];
  });

const triangles = (corners: readonly number[]) => {
  const geometry = new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array(corners), 3));
  geometry.computeVertexNormals();
  return geometry;
};

/** Teeth of a bevel gear. The tip of the pitch cone is the origin and the gear lies up the z axis; tooth 0 passes angle 0 half way along its face. */
function bevelTeeth(teeth: number, mate: number, radius: number, face: number, twist = 0, steps = 1): BufferGeometry {
  const cone = Math.atan2(teeth, mate);
  const heel = radius / Math.sin(cone);
  const size = (2 * radius) / teeth;
  const form = [[-0.36, -1.15], [-0.255, 0], [-0.13, 0.95], [0.13, 0.95], [0.255, 0], [0.36, -1.15]] as const;
  const spot = (step: number, i: number): Spot => {
    const share = 1 - (face * step) / steps / heel;
    const [aside, height] = form[i % form.length];
    const angle = ((Math.floor(i / form.length) + aside) * 2 * Math.PI) / teeth + twist * (step / steps - 0.5);
    const [r, z] = [share * (radius + height * size * Math.cos(cone)), share * (heel * Math.cos(cone) - height * size * Math.sin(cone))];
    return [r * Math.cos(angle), r * Math.sin(angle), z];
  };
  const corners: number[] = [];
  const triangle = (...spots: Spot[]) => corners.push(...spots.flat());
  const count = teeth * form.length;
  for (let step = 0; step < steps; step++) {
    for (let i = 0; i < count; i++) {
      const [a, b, c, d] = [spot(step, i), spot(step, i + 1), spot(step + 1, i), spot(step + 1, i + 1)];
      triangle(a, c, b);
      triangle(b, c, d);
    }
  }
  for (let tooth = 0; tooth < teeth; tooth++) {
    const first = tooth * form.length;
    for (let i = first + 1; i < first + form.length - 1; i++) {
      triangle(spot(0, first), spot(0, i), spot(0, i + 1));
      triangle(spot(steps, first), spot(steps, i + 1), spot(steps, i));
    }
  }
  return triangles(corners);
}
/** Radius and height of the root of such teeth, at the wide end and at the narrow end. */
function bevelRoot(teeth: number, mate: number, radius: number, face: number): [Point, Point] {
  const cone = Math.atan2(teeth, mate);
  const heel = radius / Math.sin(cone);
  const depth = (1.15 * 2 * radius) / teeth;
  const at = (share: number): Point => [share * (radius - depth * Math.cos(cone)), share * (heel * Math.cos(cone) + depth * Math.sin(cone))];
  return [at(1), at(1 - face / heel)];
}

/** A skin over rings whose radius and height may change around them, from the lowest to the highest. */
function wound(rings: readonly ((angle: number) => Point)[], segments: number): BufferGeometry {
  const corners: number[] = [];
  const spot = (ring: number, i: number): Spot => {
    const angle = (2 * Math.PI * i) / segments;
    const [r, z] = rings[ring](angle);
    return [r * Math.cos(angle), r * Math.sin(angle), z];
  };
  for (let ring = 0; ring < rings.length - 1; ring++) {
    for (let i = 0; i < segments; i++) {
      const [a, b, c, d] = [spot(ring, i), spot(ring, i + 1), spot(ring + 1, i), spot(ring + 1, i + 1)];
      corners.push(...a, ...b, ...c, ...b, ...d, ...c);
    }
  }
  return triangles(corners);
}

interface Bearing {
  inner: number;
  outer: number;
  width: number;
  /** Balls or rollers in a row. */
  count: number;
  rows?: number;
  rollers?: boolean;
}

/** A bearing with everything in it, its middle at z = 0. */
function bearing({ inner, outer, width, count, rows = 1, rollers = false }: Bearing): BufferGeometry {
  const [middle, gap, half, row] = [(inner + outer) / 2, outer - inner, width / 2, width / rows];
  const size = rollers ? gap * 0.2 : Math.min(gap * 0.27, row * 0.42);
  const race = size * 0.62;
  const body = new Solid();
  const middles = Array.from({ length: rows }, (_, i) => (i - (rows - 1) / 2) * row);
  const form: Point[] = rollers ? [[race, -0.34 * row], [size, -0.34 * row], [size, 0.34 * row], [race, 0.34 * row]] : [-0.78, -0.4, 0, 0.4, 0.78].map((share) => [size * Math.sqrt(1 - share * share), size * share]);
  const groove = (sign: number) => middles.flatMap((at) => form.map(([r, z]): Point => [middle + sign * r, at + z]));
  body.add(turned([[middle + race, -half], [outer - 0.0006, -half], [outer, 0.0006 - half], [outer, half - 0.0006], [outer - 0.0006, half], [middle + race, half], ...groove(1).toReversed(), [middle + race, -half]], 28), FINISH.turned);
  body.add(turned([[inner, half], [inner, -half], [middle - race, -half], ...groove(-1), [middle - race, half], [inner, half]], 28), FINISH.turned);
  const piece = rollers ? rod(size, -row * 0.33, row * 0.33, 8) : ball(size, 8);
  for (const at of middles) {
    for (const side of sides) body.add(tube(middle + size * 0.42, middle - size * 0.42, at + side * row * 0.4 - row * 0.05, at + side * row * 0.4 + row * 0.05, 26), FINISH.bronze);
    for (const [x, y] of ringOf(count, middle)) body.add(piece, CHROME, place([x, y, at]));
  }
  return body.build();
}

/** The end of a hose: a nut on a sleeve, standing on z = 0. */
const coupling = (size: number, colour: Finish = FINISH.anodisedBlue) => new Solid()
  .add(turned([[size * 0.8, -0.001], [size * 0.8, size * 0.5]], 14), FINISH.anodisedRed)
  .add(cut(circle(size * 1.25, 6), size * 1.1, [], 0.0006), colour, place([0, 0, size * 1.05]))
  .add(turned([[size * 1.05, size * 1.6], [size * 1.12, size * 1.75], [size * 1.12, size * 3], [size, size * 3.2], [0, size * 3.2]], 16), FINISH.anodisedRed)
  .build();

// Outlines of the casing, seen from the front: y, z

/** Around both shafts, the barrel and the rails, with an upright face on the left for the cover. */
const GEAR_CASE = hull([
  ...circle(0.089, 36, MAIN), ...circle(0.06, 24, LAY), ...circle(0.031, 18, BARREL), ...circle(0.02, 12, RAILS[0]), ...circle(0.024, 12, RAILS[1]), [0.121, 0.2], [0.121, 0.338],
]);
/** On top of the gear case: middle of the air compressor, its plate and the four screws of that. */
const AIR = { x: -1.45, y: -0.032, z: 0.4365, plate: 0.4075, rear: -0.062 };
const AIR_FEET = sides.flatMap((k) => sides.map((side): Point => [AIR.x + k * 0.058, AIR.y + side * 0.028]));
/** Catches the oil mist of the breather, on the right of the gear case. */
const TANK = { x: -1.42, y: -0.16, z: 0.33, wall: -0.132 };
const TANK_FEET = sides.map((k) => TANK.x + k * 0.034);
const DIFF_CASE = hull([...circle(0.054, 24, LAY), ...circle(0.0985, 40, MAIN)]);
const EDGE = offset(GEAR_CASE, 0.0135);
const COVER = { x: -1.439, z: 0.269, width: 0.236, height: 0.138, face: 0.1235 };
/** Faces of the covers on the axle, their radii, and where the front of the right one is cut off to clear the bell housing. */
const SIDE_COVER = { face: 0.098, right: 0.1, left: 0.07, front: 0.0812 };
const BUSH = { outer: 0.017, inner: 0.0062, half: 0.017 };

const ACROSS_X = SECTION.put([0, 0, 0]);
const slab = (outline: readonly Point[], from: number, to: number, round = 0.002): Field => moved(extrusion(outline, Math.min(from, to), Math.max(from, to), round), ACROSS_X);
const drumX = ([y, z]: Point, from: number, to: number, radius: number, round = 0): Field => drum([from, y, z], [to, y, z], radius, round);
const drumY = (from: number, to: number, radius: number, round = 0): Field => drum([AXLE, from, DIFFERENTIAL.z], [AXLE, to, DIFFERENTIAL.z], radius, round);
/** Everything between two stations, to mill a face flat. */
const chips = (from: number, to: number) => box([Math.abs(to - from), 1, 1], 0, [(from + to) / 2, 0, 0.27]);

/** Between those of the bell housing, whose heads need the room. */
const FRONT = [0, 28, 62, 118, 152, 180, 205, 250, 290, 335];
const frontBolts = FRONT.map((degrees) => polarAt(INPUT, 0.1425, degrees));
const rearBolts = around(offset(GEAR_CASE, 0.0048), 0.057);
const coverBolts = around(rounded(COVER.width - 0.014, COVER.height - 0.014, 0.012), 0.052);
/** In the axes of their side. */
const diffBolts = (side: number) => (side === CROWN_SIDE ? arc(0.0935, 42, 318, 9) : arc(0.0625, 0, 315, 7)).map(([x, y]): Point => [y, side * x]);
const threads = tube(0.0031, 0.0029, -0.012, 0.0002, 14);

export function driveline(): System {
  return {
    id: "driveline", name: "Gearbox and driveshafts", origin: [0, 0, 0], out: [-0.35, 0, 1.05],
    parts: [...casing(), ...inputSide(), ...gearCluster(), ...gearChange(), ...differential(), ...driveshafts()],
  };
}

const one = (at: Place["at"], x: number, y = 0, z = 0): Place[] => [{ at, away: new Vector3(x, y, z) }];
const HERE = new Matrix4();
const inside = true;

/** Leaves the casing through an opening: straight on by `first`, then aside to `last`. The length of `turn` says when it is due. */
function winding(at: Place["at"], first: Vector3, last: Vector3, turn = last): Place {
  return {
    away: turn,
    at: (crank, apart) => {
      const way = first.clone().multiplyScalar(MathUtils.smoothstep(apart, 0, 0.55))
        .addScaledVector(last.clone().sub(first), MathUtils.smoothstep(apart, 0.45, 1))
        // The view adds this by itself.
        .addScaledVector(turn, -apart);
      return new Matrix4().makeTranslation(way).multiply(typeof at === "function" ? at(crank, apart) : at);
    },
  };
}
/** Out at the rear end, then aside. */
const behind = (at: Place["at"], x: number, y: number, z: number) => winding(at, new Vector3(x, 0, 0), new Vector3(x, y, z));

// Casing

/** How far the lids of the gear case go to the rear. */
const REAR = { cover: -1.09, carrier: -1 };

function casing(): Part[] {
  const group = "Casing";
  const lid = (side: number) => one(across(side).put([0, 0, 0]), 0, side * 0.22);
  return [
    {
      group, name: "Bell housing", spec: "Cast magnesium, ribbed", casing: true, job: "Joins the gearbox to the engine and covers the clutch. The rear of the car hangs on its bolts.",
      shape: bellHousing, places: one(HERE, 0.36),
    },
    {
      group, name: "Bell housing bolt", spec: "M10 × 35, twelve-point", job: "Eight of them carry the gearbox and hold it against all the torque of the engine.",
      shape: () => bolt(10, 35, "twelve"), places: BELL.bolts.map((angle) => ({ at: aimed([AT.front - 0.0135, ...polarAt(INPUT, BELL.radius, angle)], back(X)), away: new Vector3(0.273, 0, 0) })),
    },
    {
      group, name: "Gearbox casing", spec: "Cast magnesium, 6 mm walls", casing: true, job: "Holds every shaft in line within hundredths of a millimetre while the gears try to push them apart.",
      shape: gearCasing, places: one(HERE, 0),
    },
    {
      group, name: "Casing bolt", spec: "M8 × 25", job: "Bolts the casing to the bell housing. The clutch can be changed without opening the gears.",
      shape: plain(8, 25), places: frontBolts.map(([y, z]) => ({ at: aimed([AT.flange, y, z], back(X)), away: new Vector3(-0.07, 0, 0) })),
    },
    {
      group, name: "Ratio cover", spec: "Magnesium, milled from solid", casing: true, job: "Behind it lie the gears, so ratios can be checked with the gearbox still in the car.",
      shape: ratioCover, places: one(HERE, 0, 0.2),
    },
    {
      group, name: "End cover", spec: "Cast magnesium", casing: true, job: "Closes the gear case. Oil pump, gear actuator and position sensor are bolted to it.",
      shape: endCover, places: one(HERE, REAR.cover),
    },
    {
      group, name: "End cover bolt", spec: "M8 × 45", job: "Goes through the end cover and the bearing carrier into the casing.",
      shape: plain(8, 45), places: rearBolts.map(([y, z]) => ({ at: aimed([AT.carrier - 0.012, y, z], back(X)), away: new Vector3(REAR.cover - 0.1, 0, 0) })),
    },
    {
      group, name: "Right differential cover", spec: "Magnesium, ribbed, with oil seal", casing: true, job: "Carries one bearing of the differential. The crown wheel comes out through this opening.",
      shape: () => sideCover(CROWN_SIDE), places: lid(CROWN_SIDE),
    },
    {
      group, name: "Left differential cover", spec: "Magnesium, ribbed, with oil seal", casing: true, job: "Carries the other bearing. Shims under it set how deep the crown wheel meshes with the pinion.",
      shape: () => sideCover(-CROWN_SIDE), places: lid(-CROWN_SIDE),
    },
    {
      group, name: "Cover bolt", spec: "M6 × 16", job: "Holds the covers at the sides. All of them take the same key.",
      shape: plain(6, 16),
      places: [
        ...coverBolts.map(([x, z]) => ({ at: aimed([COVER.x + x, COVER.face + 0.007, COVER.z + z], Y), away: new Vector3(0, 0.29, 0) })),
        ...sides.flatMap((side) => diffBolts(side).map(([x, y]) => ({ at: across(side).put([x, y, SIDE_COVER.face + 0.007]), away: new Vector3(0, side * 0.26, 0) }))),
      ],
    },
    {
      group, name: "Mounting bush", spec: "Rubber between steel sleeves, 12 mm bore", job: "Lets the gearbox shake without shaking the car.",
      shape: mountingBush, places: sides.map((side) => ({ at: place([GEARBOX_MOUNTS.x, side * GEARBOX_MOUNTS.y, GEARBOX_MOUNTS.z]), away: new Vector3(0, 0, -0.12) })),
    },
    {
      group, name: "Breather", spec: "M12, baffled", job: "Lets warm air out and keeps the oil in when the car brakes and corners.",
      shape: breather, places: one(place([-1.35, 0, 0.3985]), 0, 0, 0.09),
    },
    {
      group, name: "Breather tank", spec: "Aluminium, 0.15 litres, with sight tube", job: "Catches the oil that comes along with the air. The mechanics empty it after every session.",
      shape: breatherTank, places: one(place([TANK.x, TANK.y, TANK.z]), 0, -0.14),
    },
    {
      group, name: "Tank bolt", spec: "M6 × 12", job: "Two of them hold the plate of the breather tank.",
      shape: () => bolt(6, 12), places: TANK_FEET.map((x) => ({ at: aimed([x, TANK.wall - 0.003, TANK.z], back(Y)), away: new Vector3(0, -0.21, 0) })),
    },
    {
      group, name: "Oil plug", spec: "M18 with copper washer", job: "Two of them: one to fill in 2.5 litres of oil, one lower down that shows when it is full.",
      shape: oilPlug, places: [{ at: aimed([-1.29, 0.1225, 0.25], Y), away: new Vector3(0, 0.09, 0) }, { at: place([-1.2, 0.02, 0.4105]), away: new Vector3(0, 0, 0.09) }],
    },
    {
      group, name: "Magnetic drain plug", spec: "M18, lockwired", job: "Its magnet catches steel dust. After every session the mechanics look how much there is.",
      shape: drainPlug, places: one(aimed([-1.44, 0.05, 0.1748], back(Z)), 0, 0, -0.12),
    },
  ];
}

/** Pinions of the starters reach in here: that of the flat-six above, all others low on the left. */
const STARTERS = [62, -20].map((degrees) => polarAt(INPUT, 0.1333, degrees));
/** Ears of the release cylinder, seen from the front. */
const RELEASE_EARS = [80, 200, 320].map((degrees) => polarAt(INPUT, 0.047, degrees));

function bellHousing(): BufferGeometry {
  const { front, bell: rear } = AT;
  const onInput = along(INPUT, 0);
  const shell = moved(spun([
    [0, rear], [0.151, rear], [0.153, rear + 0.002], [0.153, rear + 0.008], [0.1405, rear + 0.016], [0.1405, front - 0.03], [0.148, front - 0.012], [0.167, front - 0.01], [0.167, front], [0, front],
  ]), onInput);
  const low = hull([...arc(BELL.edge, -17, 197, 40, INPUT), ...arc(0.153, 200, 340, 20, INPUT)]);
  const seats = BELL.bolts.map((degrees) => polarAt(INPUT, BELL.radius, degrees));
  const ribs = FRONT.map((degrees) => bar([front - 0.012, ...polarAt(INPUT, 0.1465, degrees)], [rear + 0.008, ...polarAt(INPUT, 0.1425, degrees)], 0.0042));
  // In the middle the wall steps forward, over the pair of gears that leads from the input shaft down to the layshaft.
  const step = (radius: number, from: number, to: number) => slab(hull([...circle(radius, 28, INPUT), ...circle(radius, 28, LAY)]), from, to);
  const room = carve(0, moved(spun([[0, rear + 0.007], [0.126, rear + 0.007], [CLUTCH_SIDE.room, rear + 0.011], [CLUTCH_SIDE.room, front + 0.01], [0, front + 0.01]]), onInput),
    step(0.0435, rear, -1.0855), drumX(INPUT, rear, -1.071, 0.0285, 0.0015), ...RELEASE_EARS.map((at) => drumX(at, rear, -1.0855, 0.009, 0.001)));
  const outwards = (radius: number): Spot => [-1.045, ...polarAt(INPUT, radius, 228)];
  const body = join(0.006,
    meet(shell, slab(low, rear - 0.01, front + 0.01, 0)), ...ribs, ...seats.map((at) => drumX(at, front, front - 0.0135, 0.0125, 0.002)),
    ...frontBolts.map((at) => drumX(at, rear, rear + 0.024, 0.0095, 0.002)), ...STARTERS.map((at) => drumX(at, front, front - 0.032, 0.02, 0.003)), drum(outwards(0.13), outwards(0.147), 0.02, 0.002));
  const holes = [
    room, step(0.038, rear - 0.01, -1.0925), drumX(INPUT, rear, -1.079, 0.0236), drumX(INPUT, rear, front, 0.0175),
    drum(outwards(0.1), outwards(0.2), 0.0142, 0), drum(outwards(0.147), outwards(0.2), 0.024, 0),
    drum([-1.0795, ...polarAt(INPUT, 0.1, 140)], [-1.0795, ...polarAt(INPUT, 0.2, 140)], 0.0065, 0),
    chips(front, front + 0.05), chips(rear, rear - 0.05),
    // Its nose turns in a small bore at the bottom.
    ...STARTERS.flatMap((at) => [drumX(at, front + 0.01, front - 0.0085, 0.0168), drumX(at, front, front - 0.0215, 0.0142), drumX(at, front, front - 0.0275, 0.005)]),
    ...seats.flatMap((at) => [drumX(at, rear + 0.04, front - 0.0135, 0.0112), drumX(at, front + 0.01, front - 0.05, 0.0053)]),
    ...BELL.dowels.map((degrees) => drumX(polarAt(INPUT, BELL.radius, degrees), front + 0.01, front - 0.01, 0.0071)),
    ...frontBolts.map((at) => drumX(at, rear - 0.01, rear + 0.02, 0.0041)),
  ];
  const machined = [
    chips(front - 0.0012, front + 0.01), chips(rear - 0.01, rear + 0.0012), drumX(INPUT, rear, -1.0695, 0.025),
    ...seats.map((at) => drumX(at, front - 0.02, front - 0.0123, 0.0118)), drum(outwards(0.146), outwards(0.2), 0.024, 0),
  ];
  return new Solid()
    .put(sculpt(carve(0, body, ...holes), { finish: MAGNESIUM, machined, cell: 0.0035, error: 0.0006 }))
    .add(turned([[0.0155, 0], [0.0155, 0.0025], [0.0145, 0.0035], [0, 0.0035]], 24), FINISH.rubber, aimed(outwards(0.147), new Vector3(0, Math.cos(228 * DEGREE), Math.sin(228 * DEGREE))))
    .add(lettering("HX6", 0.014, 0.0016), FINISH.milled, new Matrix4().makeBasis(back(Y), X, Z).setPosition(-1.052, 0.0185, 0.4096))
    .build();
}

function gearCasing(): BufferGeometry {
  const { bell, flange, bulkhead, case: end } = AT;
  const { x: hx, y: hy, z: hz } = GEARBOX_MOUNTS;
  const rib = (x: number) => slab(offset(GEAR_CASE, 0.006), x - 0.0025, x + 0.0025);
  const lugs = sides.flatMap((side) => {
    const [wall, high] = side > 0 ? [0.1, hz + 0.03] : [-0.03, hz + 0.075];
    const arm = hull([...circle(0.0165, 20, [hx + 0.004, side * 0.158]), [-1.46, wall], [-1.544, wall]]);
    return [
      drum([hx, side * hy, hz - 0.0165], [hx, side * hy, hz + 0.0165], 0.0245, 0.002), extrusion(arm, hz - 0.013, hz - 0.003, 0.002),
      ...[-1.537, -1.475].map((x) => bar([hx + 0.004, side * 0.146, hz + 0.002], [x, side * 0.094, high], 0.0055, 0.007)),
    ];
  });
  const fan = [43, 74, 106, 137, 215, 325].map((degrees) => {
    return bar([flange, ...polarAt(INPUT, 0.137, degrees)], [-1.19, ...polarAt(MAIN, 0.096, degrees)], 0.0046);
  });
  const lengthwise = [[0.05, 0.385], [0.01, 0.184], [-0.045, 0.231], [-0.112, 0.331]].map(([y, z]) => bar([bulkhead[0] + 0.02, y, z], [end + 0.006, y, z], 0.0042));
  const body = join(0.007,
    slab(DIFF_CASE, bell, bulkhead[1], 0.008), slab(GEAR_CASE, bulkhead[0] - 0.005, end, 0.004), drumX(INPUT, bell, flange, 0.153, 0.002),
    drumY(-SIDE_COVER.face - 0.001, -0.045, SIDE_COVER.right + 0.002, 0.003), drumY(0.05, SIDE_COVER.face + 0.001, SIDE_COVER.left + 0.002, 0.003),
    slab(EDGE, end + 0.013, end, 0.001), ...[-1.375, -1.45, -1.51].map(rib), box([COVER.width, 0.02, COVER.height], 0.004, [COVER.x, COVER.face - 0.01, COVER.z]),
    ...lugs, ...fan, ...lengthwise, ...frontBolts.map((at) => drumX(at, bell, flange, 0.0105, 0.001)),
    ...AIR_FEET.map(([x, y]) => drum([x, y, 0.38], [x, y, AIR.plate], 0.0078, 0.001)), ...TANK_FEET.map((x) => drum([x, -0.1, TANK.z], [x, TANK.wall, TANK.z], 0.0095, 0.001)),
    drum([-1.35, 0, 0.38], [-1.35, 0, 0.4], 0.0125, 0.002), drum([-1.2, 0.02, 0.39], [-1.2, 0.02, 0.412], 0.0155, 0.002),
    drum([-1.29, 0.1, 0.25], [-1.29, 0.1235, 0.25], 0.0155, 0.002), drum([-1.44, 0.05, 0.19], [-1.44, 0.05, 0.1735], 0.0165, 0.002),
  );
  const holes = [
    // The room of the differential, but for a wall that holds the front bearing of the layshaft.
    carve(0, grown(slab(DIFF_CASE, bell + 0.05, bulkhead[0] - 0.007, 0), -0.007), box([0.02, 0.08, 0.075], 0, [-1.1235, 0.07, 0.232])),
    grown(slab(GEAR_CASE, bulkhead[1] + 0.0062, end - 0.05, 0), -0.0062),
    drumY(-0.2, -0.008, 0.0805), drumY(-0.02, 0.05, 0.0605), drumY(0.045, 0.2, 0.0522),
    slab(hull([...circle(0.038, 28, INPUT), ...circle(0.038, 28, LAY)]), bell + 0.01, -1.1135, 0),
    drumX(LAY, bell, -1.1295, 0.0261), drumX(LAY, -1.12, bulkhead[1], 0.0175), drumX(LAY, -1.298, bulkhead[1] - 0.01, 0.0261),
    drumX(MAIN, bulkhead[0] + 0.01, -1.3145, 0.0361), drumX(MAIN, -1.3, bulkhead[1] - 0.01, 0.026), drumX(BARREL, -1.312, -1.34, 0.0088), ...RAILS.map((rail) => drumX(rail, -1.316, -1.34, 0.0071)),
    box([0.205, 0.1, 0.108], 0.012, [COVER.x, 0.15, COVER.z]),
    chips(bell, bell + 0.05), chips(end, end - 0.05), box([COVER.width + 0.01, 0.04, COVER.height + 0.008], 0, [COVER.x, COVER.face + 0.02, COVER.z]),
    meet(drumY(-SIDE_COVER.face, -0.2, SIDE_COVER.right + 0.003), chips(flange - 0.0004, -2)), drumY(SIDE_COVER.face, 0.2, SIDE_COVER.left + 0.004),
    ...AIR_FEET.map(([x, y]) => drum([x, y, 0.392], [x, y, 0.42], 0.0025, 0)), ...TANK_FEET.map((x) => drum([x, -0.12, TANK.z], [x, -0.2, TANK.z], 0.003, 0)),
    // Seats and threads of the plugs and of the breather.
    drum([-1.29, 0.1225, 0.25], [-1.29, 0.2, 0.25], 0.017, 0), drum([-1.44, 0.05, 0.1748], [-1.44, 0.05, 0.1], 0.018, 0), drum([-1.2, 0.02, 0.4105], [-1.2, 0.02, 0.5], 0.017, 0),
    drum([-1.35, 0, 0.3985], [-1.35, 0, 0.5], 0.0135, 0), drum([-1.29, 0.1, 0.25], [-1.29, 0.2, 0.25], 0.0092, 0), drum([-1.44, 0.05, 0.2], [-1.44, 0.05, 0.1], 0.0092, 0),
    drum([-1.2, 0.02, 0.39], [-1.2, 0.02, 0.5], 0.0092, 0), drum([-1.35, 0, 0.38], [-1.35, 0, 0.5], 0.006, 0),
    ...sides.flatMap((side) => {
      const at = (z: number): Spot => [hx, side * hy, z];
      return [drum(at(0), at(1), BUSH.outer + 0.0002, 0), drum(at(hz + 0.015), at(hz + 0.1), 0.026, 0), drum(at(hz - 0.1), at(hz - 0.015), 0.026, 0)];
    }),
    ...frontBolts.flatMap((at) => [drumX(at, bell + 0.01, -1.15, 0.0045), drumX(at, flange, -1.14, 0.0085)]),
    ...rearBolts.map((at) => drumX(at, end - 0.01, end + 0.034, 0.0041)),
  ];
  const machined = [
    chips(bell - 0.0012, bell + 0.01), chips(end + 0.0012, end - 0.01), box([COVER.width + 0.01, 0.0026, COVER.height + 0.008], 0, [COVER.x, COVER.face, COVER.z]),
    meet(drumY(-SIDE_COVER.face + 0.0012, -0.2, 0.105), chips(flange - 0.001, -2)), drumY(SIDE_COVER.face - 0.0012, 0.2, 0.076),
    drumX(MAIN, bulkhead[0] + 0.001, bulkhead[1] - 0.001, 0.0372), drumX(LAY, bulkhead[0] + 0.001, bulkhead[1] - 0.001, 0.0272),
    ...frontBolts.map((at) => drumX(at, flange + 0.0012, -1.13, 0.0088)), ...AIR_FEET.map(([x, y]) => drum([x, y, AIR.plate - 0.001], [x, y, 0.42], 0.0085, 0)),
    ...TANK_FEET.map((x) => drum([x, TANK.wall + 0.001, TANK.z], [x, -0.2, TANK.z], 0.011, 0)),
    ...sides.flatMap((side) => [[0, hz - 0.0138], [hz + 0.0138, 1]].map(([from, to]) => drum([hx, side * hy, from], [hx, side * hy, to], 0.025, 0))),
  ];
  const casting = new Solid().put(sculpt(carve(0, body, ...holes), { finish: MAGNESIUM, machined, cell: 0.0045, error: 0.0006 }));
  for (const [x, z] of coverBolts) casting.add(threads, DARK, aimed([COVER.x + x, COVER.face, COVER.z + z], Y));
  for (const side of sides) for (const [x, y] of diffBolts(side)) casting.add(threads, DARK, across(side).put([x, y, SIDE_COVER.face]));
  return casting.build();
}

/** Triangles are milled out of its front, so that the ribs between them keep it stiff; the middle stays full for the name. */
function ratioCover(): BufferGeometry {
  const { x, z, width, height, face } = COVER;
  const on = new Matrix4().makeBasis(back(X), Z, Y).setPosition(x, face, z);
  const milled: Finish = { ...MAGNESIUM, colour: "#a5a29a", skin: "milled", rough: 0.4 };
  const pockets = sides.flatMap((up) => [-2, -1, 0, 1, 2].flatMap((column) => {
    const [half, low, high] = [0.0158, up * 0.0175, up * 0.0435];
    const corner = (across: number, z: number): Point => [column * 0.038 + across * half, z];
    const lean = (column + 3) % 2 ? 1 : -1;
    // Two triangles, a rib from corner to corner between them.
    const pairs = [[corner(-lean, low), corner(-lean, high), corner(0.66 * lean, high)], [corner(lean, low), corner(lean, high), corner(-0.66 * lean, low)]];
    return pairs.map((corners) => hull(corners.flatMap((point) => circle(0.0024, 7, point))));
  }));
  return new Solid()
    .add(cut(rounded(width, height, 0.012), 0.007, coverBolts.map((at) => circle(0.0033, 12, at)), 0.0009), milled, on.clone().multiply(place([0, 0, 0.0035])))
    .add(cut(rounded(0.202, 0.102, 0.009), 0.0045, pockets, 0.0007), milled, on.clone().multiply(place([0, 0, 0.0092])))
    .add(cut(rounded(0.215, 0.119, 0.014), 0.0012, [rounded(0.21, 0.114, 0.0115)]), FINISH.rubber, on)
    .add(lettering("SIX SPEED", 0.013, 0.0008), FINISH.milled, on.clone().multiply(place([-0.052, -0.0065, 0.0114])))
    .build();
}

const ACTUATOR = { x: -1.6475, z: 0.402 };
/** Under the block with the air valves, on top of the end cover. */
const VALVES = { y: 0.004, z: 0.408 };
const ACTUATOR_FEET: readonly Point[] = [[0.045, 0.372], [-0.02, 0.376]];

function endCover(): BufferGeometry {
  const from = AT.carrier;
  const spokes = [20, 60, 215, 250].map((degrees) => bar([from - 0.032, ...polarAt(MAIN, 0.03, degrees)], [from - 0.01, ...polarAt(MAIN, 0.09, degrees)], 0.0045));
  const body = join(0.007,
    slab(EDGE, from, from - 0.012, 0.0015), slab(GEAR_CASE, from, from - 0.034, 0.012), drumX(LAY, from, -1.655, 0.041, 0.003), drumX(BARREL, from, -1.633, 0.024, 0.003),
    drumX(MAIN, from, -1.62, 0.038, 0.004), ...spokes, ...ACTUATOR_FEET.map(([y, z]) => box([0.03, 0.026, 0.022], 0.003, [-1.601, y, z])), drum([-1.59, 0.075, 0.349], [-1.59, 0.0945, 0.356], 0.011, 0.002),
    box([0.026, 0.05, 0.03], 0.003, [-1.593, VALVES.y, VALVES.z - 0.013]));
  const holes = [
    grown(slab(GEAR_CASE, from + 0.05, from - 0.034, 0), -0.007), drumX(LAY, from + 0.01, -1.647, 0.033), drumX(LAY, from, -1.7, 0.012),
    drumX(BARREL, from + 0.01, -1.624, 0.0185), drumX(BARREL, from, -1.7, 0.0075), drumX(MAIN, from + 0.01, -1.612, 0.031),
    chips(from, from + 0.05), chips(-1.655, -1.75), box([0.03, 0.06, 0.05], 0, [-1.5975, VALVES.y, VALVES.z + 0.025]), slab(circle(0.03, 24, BARREL), -1.632, -1.7, 0), ...ACTUATOR_FEET.map(([y, z]) => box([0.05, 0.026, 0.022], 0, [-1.6405, y, z])),
    ...rearBolts.flatMap((at) => [drumX(at, 0, -2, 0.0045), drumX(at, from - 0.012, -2, 0.0085)]),
  ];
  const machined = [
    chips(from - 0.0012, from + 0.01), chips(-1.6542, -1.75), slab(circle(0.026, 24, BARREL), -1.6312, -1.7, 0), ...ACTUATOR_FEET.map(([y, z]) => box([0.05, 0.027, 0.023], 0, [-1.6395, y, z])),
    ...rearBolts.map((at) => drumX(at, from - 0.0112, -2, 0.0088)),
  ];
  return new Solid()
    .put(sculpt(carve(0, body, ...holes), { finish: MAGNESIUM, machined, cell: 0.0035, error: 0.0006 }))
    .add(lettering("EC-02", 0.011, 0.001), MAGNESIUM, new Matrix4().makeBasis(back(Y), Z, back(X)).setPosition(-1.62, 0.024, 0.305))
    .build();
}

/** In the axes of its side: the third number points outwards. */
function sideCover(side: number): BufferGeometry {
  const { face, right, left, front } = SIDE_COVER;
  const large = side === CROWN_SIDE;
  const [edge, spigot, core] = large ? [right, 0.0802, 0.05] : [left, 0.0518, 0.034];
  const disc = (from: number, to: number, radius: number, round = 0) => drum([0, 0, from], [0, 0, to], radius, round);
  const bolts = diffBolts(side);
  const count = large ? 12 : 8;
  const ribs = ringOf(count, 1, Math.PI / count).map(([x, y]) => bar([0.03 * x, 0.03 * y, face + 0.008], [(edge - 0.012) * x, (edge - 0.012) * y, face + 0.0045], 0.0032));
  const body = join(0.0035, disc(face, face + 0.007, edge, 0.0015), disc(large ? face - 0.012 : 0.05, face + 0.002, spigot, 0.001), disc(0.05, face + 0.0115, core, 0.002), ...ribs);
  const holes = [
    disc(0, 0.0692, 0.0426), disc(0.06, 0.09, 0.036), disc(0, 0.2, 0.0215), disc(0.1005, 0.2, 0.0295),
    ...(large ? [carve(0, disc(0, face - 0.002, 0.0755), disc(0, 0.2, 0.0495)), box([0.4, 0.1, 0.4], 0, [0, side * (front + 0.05), 0.1])] : []),
    ...bolts.flatMap(([x, y]) => [drum([x, y, 0], [x, y, 0.2], 0.0033, 0), drum([x, y, face + 0.007], [x, y, 0.2], 0.0064, 0)]),
  ];
  const machined = [
    disc(0.04, 0.0705, 0.0445), disc(face + 0.0107, 0.2, 0.05), ...bolts.map(([x, y]) => drum([x, y, face + 0.0062], [x, y, 0.2], 0.0068, 0)), carve(0, disc(0, face + 0.0008, 0.2), disc(0, 0.2, spigot - 0.003)),
  ];
  return new Solid()
    .put(sculpt(carve(0, body, ...holes), { finish: MAGNESIUM, machined, cell: 0.0026, error: 0.0005 }))
    .add(tube(0.0294, 0.026, 0.1015, 0.1085, 36), FINISH.steel).add(tube(0.026, 0.0212, 0.1025, 0.1075, 36), SEAL)
    .build();
}

const mountingBush = () => new Solid()
  .add(tube(BUSH.outer, BUSH.outer - 0.0015, -0.0155, 0.0155, 28), FINISH.zinc)
  .add(turned([[BUSH.inner + 0.002, -0.0135], [BUSH.outer - 0.002, -0.015], [BUSH.outer - 0.0012, -0.0145]], 28), FINISH.rubber)
  .add(turned([[BUSH.outer - 0.0012, 0.0145], [BUSH.outer - 0.002, 0.015], [BUSH.inner + 0.002, 0.0135]], 28), FINISH.rubber)
  .add(tube(BUSH.inner + 0.003, BUSH.inner, -BUSH.half, BUSH.half, 24), FINISH.zinc)
  .build();

const breather = () => new Solid()
  .add(rod(0.0058, -0.012, 0, 14), { ...FINISH.zinc, pitch: 0.0015 })
  .add(cut(circle(0.0105, 6), 0.006, [], 0.0006), FINISH.anodisedBlue, place([0, 0, 0.003]))
  .add(turned([[0.0085, 0.006], [0.0095, 0.007], [0.0095, 0.016], [0.0075, 0.0185], [0, 0.0185]], 24), FINISH.anodisedBlue)
  .add(pipe([[0, 0, 0.012], [0, -0.014, 0.012], [-0.001, -0.05, 0.014], [-0.004, -0.1, 0.0115], [-0.022, -0.147, 0.012], [-0.056, -0.1605, 0.006], [-0.07, -0.16, -0.0145]], 0.0042, 44, 10), FINISH.rubber)
  .add(tube(0.0049, 0.004, -0.0025, 0.0025, 14), FINISH.steel, aimed([0, -0.0165, 0.012], Y)).add(tube(0.0049, 0.004, -0.0025, 0.0025, 14), FINISH.steel, place([-0.07, -0.16, -0.01]))
  .build();

/** Around its own middle; the plate by which it is bolted on faces to the left. */
function breatherTank(): BufferGeometry {
  const [radius, half, wall] = [0.024, 0.042, TANK.wall - TANK.y];
  const body = new Solid()
    .add(turned([[0, -half - 0.002], [0.019, -half], [0.0225, 0.0035 - half], [radius, 0.008 - half], [radius, half - 0.003], [radius - 0.001, half - 0.002]], 32), FINISH.milled)
    .add(turned([[radius - 0.001, half - 0.004], [radius + 0.001, half - 0.004], [radius + 0.001, half + 0.003], [radius, half + 0.004], [0, half + 0.004]], 32), FINISH.anodisedBlue)
    // The hose slides onto the neck; a filter lets the air out.
    .add(turned([[0.0062, half + 0.004], [0.0062, half + 0.0065], [0.0034, half + 0.0065], [0.0034, half + 0.012]], 14), FINISH.milled)
    .add(turned([[0.0052, half + 0.004], [0.0052, half + 0.0125], [0.0042, half + 0.014], [0, half + 0.014]], 12), { ...FINISH.bronze, rough: 0.7, skin: "cast" }, place([-0.0135, -0.004, 0]))
    .add(cut(circle(0.0058, 6), 0.006, [], 0.0005), FINISH.anodisedRed, place([0, 0, -half - 0.0045]))
    .add(cut(rounded(0.086, 0.034, 0.008), 0.003, sides.map((k) => circle(0.0033, 12, [k * 0.034, 0])), 0.0005), FINISH.milled, aimed([0, wall - 0.0015, 0], Y).multiply(place([0, 0, 0], [0, 0, Math.PI / 2])));
  for (const z of [-0.026, 0.026]) {
    body.add(tube(radius + 0.0012, radius - 0.0002, z - 0.005, z + 0.005, 32), FINISH.steel).add(block(0.012, 0.012, 0.01, 0.0008), FINISH.steel, place([0, (radius + wall) / 2 - 0.0005, z]))
      .add(rod(0.0032, -0.009, 0, 12), FINISH.milled, aimed([0.013, -0.022, 0.85 * z], new Vector3(0.5, -0.86, 0)));
  }
  return body.add(rod(0.0026, -0.026, 0.026, 12), { ...FINISH.ceramic, colour: "#d9cfa6", rough: 0.2 }, place([0.0135, -0.0229, 0])).build();
}

const oilPlug = () => new Solid()
  .add(tube(0.0135, 0.0088, 0, 0.0015, 24), FINISH.copper)
  .add(rod(0.0089, -0.012, 0, 18), { ...FINISH.zinc, pitch: 0.0015 })
  .add(turned([[0, 0.0015], [0.0125, 0.0015], [0.0125, 0.0045], [0.0118, 0.005], [0.0056, 0.005]], 26), FINISH.anodisedRed)
  .add(cut(circle(0.0058, 24), 0.001, [circle(0.0046, 6)]), FINISH.anodisedRed, place([0, 0, 0.0046])).add(rod(0.0046, 0.002, 0.0026, 6), DARK)
  .build();

function drainPlug(): BufferGeometry {
  const wire = pipe([[0.0085, 0, 0.0072], [0.0145, 0.004, 0.007], [0.018, 0.012, 0.004], [0.0185, 0.0165, 0.0012]], 0.0005, 16, 5);
  return new Solid()
    .add(tube(0.0145, 0.0088, 0, 0.0015, 24), FINISH.copper)
    .add(rod(0.0089, -0.013, 0, 18), { ...FINISH.steel, pitch: 0.0015 }).add(rod(0.0055, -0.021, -0.013, 16), DARK)
    .add(turned([[0, 0.0015], [0.0135, 0.0015], [0.0135, 0.004], [0.0125, 0.0045], [0, 0.0045]], 26), FINISH.steel)
    .add(cut(circle(0.0095, 6), 0.006, [], 0.0007), FINISH.steel, place([0, 0, 0.0075]))
    .add(wire, FINISH.steel).add(wire, FINISH.steel, place([0.0004, 0.0006, 0.0008]))
    .build();
}

// From the clutch to the layshaft

const TRANSFER = { teeth: 26, radius: between(INPUT, LAY) / 2, width: 0.0165 };

function inputSide(): Part[] {
  const group = "Input shaft";
  return [
    {
      group, name: "Release bearing", spec: "64 × 88 × 12 mm, sealed", inside, job: "Presses the springs of the clutch while they turn with the engine, to part engine and gearbox.",
      shape: releaseBearing, places: one(along(INPUT, CLUTCH_SIDE.face), 0.56),
    },
    {
      group, name: "Clutch release cylinder", spec: "Aluminium, ring-shaped piston", inside, job: "Oil from the clutch pedal pushes its piston forward. It sits around the input shaft, so no lever can bend.",
      shape: releaseCylinder, places: one(HERE, 0.5),
    },
    {
      group, name: "Release cylinder bolt", spec: "M5 × 14", inside, job: "Three of them bolt the cylinder to the wall of the bell housing.",
      shape: () => bolt(5, 14), places: RELEASE_EARS.map((at) => ({ at: aimed([-1.0805, ...at], X), away: new Vector3(0.61, 0, 0) })),
    },
    {
      group, name: "Input shaft bearing", spec: "28 × 47 × 11 mm, with oil seal", inside, job: "Carries the rear of the input shaft. The front end runs in a small bearing in the crankshaft.",
      shape: () => new Solid().put(bearing({ inner: 0.014, outer: 0.0235, width: 0.011, count: 11 }), place([0, 0, -0.0055]))
        .add(tube(0.0172, 0.0162, 0.001, 0.007, 28), FINISH.steel).add(tube(0.0162, 0.0138, 0.002, 0.006, 28), SEAL).build(),
      places: one(along(INPUT, -1.0795), 0.3),
    },
    {
      group, name: "Input shaft", spec: `Gear steel, ${TRANSFER.teeth} teeth, ${CLUTCH_SIDE.spline.teeth} splines`, inside, job: "Slides into the splines of the clutch plates and brings the whole power of the engine into the gearbox.",
      shape: inputShaft, places: one(spinning(INPUT, 0, heading(INPUT, LAY), 1), 0.165),
    },
    {
      group, name: "Transfer gear", spec: `${TRANSFER.teeth} teeth, 1 : 1`, inside, job: "Brings the drive down to the layshaft, which passes under the differential.",
      shape: transferGear, places: one(spinning(LAY, AT.transfer, heading(LAY, INPUT) + Math.PI / TRANSFER.teeth, -1), 0.056),
    },
  ];
}

const releaseBearing = () => new Solid()
  .add(lathe([[0.0405, -0.0025], [0.0395, -0.0005], [0.036, 0], [0.033, -0.0008], [0.0318, -0.003]], 40), FINISH.turned)
  .add(turned([[0.0318, -0.003], [0.0318, -0.0115], [0.0345, -0.0115], [0.0345, -0.0085], [0.0435, -0.0085], [0.044, -0.008], [0.044, -0.0035], [0.0405, -0.0025]], 40), HARD)
  .add(tube(0.0434, 0.0345, -0.0098, -0.0084, 36), FINISH.rubber)
  .build();

function releaseCylinder(): BufferGeometry {
  const seat = -1.0795;
  const at = (degrees: number, radius: number): Spot => [seat, ...polarAt(INPUT, radius, degrees)];
  const way = (degrees: number) => new Vector3(0, Math.cos(degrees * DEGREE), Math.sin(degrees * DEGREE));
  const body = join(0.003,
    drumX(INPUT, -1.0855, -1.0735, 0.0425, 0.001), ...RELEASE_EARS.map((ear) => drumX(ear, -1.0855, -1.0805, 0.0075, 0.001)),
    drum(at(140, 0.035), at(140, 0.054), 0.006, 0.001), drum(at(165, 0.035), at(165, 0.05), 0.0055, 0.001));
  const casting = sculpt(carve(0, body, drumX(INPUT, -1.09, -1.06, 0.0292), ...RELEASE_EARS.map((ear) => drumX(ear, -1.09, -1.07, 0.0027))), {
    finish: { ...FINISH.gold, colour: "#5b5347" }, machined: [drumX(INPUT, -1.0742, -1.06, 0.05)], cell: 0.0015, error: 0.0002,
  });
  return new Solid().put(casting)
    .add(tube(0.0395, 0.0322, -1.0745, -1.0695, 40), FINISH.turned, along(INPUT, 0)).add(tube(0.0412, 0.0395, -1.0745, -1.0725, 40), FINISH.rubber, along(INPUT, 0))
    .put(coupling(0.0048), aimed(at(140, 0.054), way(140)))
    .add(pipe([at(140, 0.066), at(140, 0.1), at(140, 0.15), at(140, 0.168), [-1.0765, ...polarAt(INPUT, 0.186, 140)], [CLUTCH_LINE[0] - 0.012, CLUTCH_LINE[1] - 0.001, CLUTCH_LINE[2]]], 0.0036, 34, 10), HOSE)
    .put(coupling(0.0048, FINISH.zinc), aimed([CLUTCH_LINE[0] + 0.003, CLUTCH_LINE[1], CLUTCH_LINE[2]], back(X)))
    .add(rod(0.0028, 0, 0.012, 12), FINISH.zinc, aimed(at(165, 0.05), way(165)))
    .build();
}

/** Lies along the car; the third number is x. One tooth of its gear points along the first axis. */
function inputShaft(): BufferGeometry {
  const { teeth, radius, width } = TRANSFER;
  const { spline } = CLUTCH_SIDE;
  const [rear, front] = [AT.transfer - width / 2, AT.transfer + width / 2];
  return new Solid()
    .add(turned([[0, -1.1135], [0.0125, -1.1135], [0.0135, rear], [0.0135, rear + 0.002], [0.0235, rear + 0.002]], 30), FACED)
    .add(cut(teethOf(teeth, radius), width, [circle(0.0225, 30)], 0.0007), GROUND, place([0, 0, AT.transfer]))
    .add(turned([[0.0235, front - 0.002], [0.016, front - 0.002], [0.016, -1.0905], [0.014, -1.0905], [0.014, -1.064], [0.0125, spline.to]], 30), FACED)
    .add(cut(splines(spline.radius - 0.0013, spline.teeth, 0.0013), spline.from - spline.to, [], 0.0006), GROUND, place([0, 0, (spline.from + spline.to) / 2]))
    .add(turned([[0.0108, spline.from], [0.0076, spline.from + 0.0012], [0.0074, spline.from + 0.0016], [0.0074, -0.9832], [0.0066, -0.9824], [0.003, -0.9824], [0.003, -0.99]], 24), FINISH.turned)
    .build();
}

const transferGear = () => new Solid()
  .add(cut(teethOf(TRANSFER.teeth, TRANSFER.radius), TRANSFER.width, [circle(0.0252, 36)], 0.0007), GROUND)
  .add(cut(circle(0.0255, 36), TRANSFER.width - 0.006, [splines(0.0118, 22, 0.0013), ...ringOf(6, 0.0195).map((at) => circle(0.0032, 14, at))]), FACED)
  .build();

// Gears and shafts

const SMALL_BEARING: Bearing = { inner: 0.0135, outer: 0.026, width: 0.014, count: 11, rollers: true };
const PINION_BEARING: Bearing = { inner: 0.0185, outer: 0.036, width: 0.032, count: 13, rows: 2 };
/** In the picture of the parts each gear lies behind the one that leaves the shaft after it: gear, needles, hub, ring, needles, gear. */
const rowX = (gear: number) => -1.96 - Math.floor(gear / 2) * 0.178 - (gear % 2) * 0.142;
const LAY_ROW = [0.17, -0.1] as const;
/** The layshaft has to clear the casing before it can move aside, so all that sits on it goes further to the rear. */
const LAY_BACK = -0.12;

function gearCluster(): Part[] {
  const group = "Gears";
  const toMain = heading(LAY, MAIN);
  const end = rowX(5);
  return [
    {
      group, name: "Layshaft", spec: "Case-hardened steel, first and second cut into it", inside, job: "Turns whenever the clutch is closed and drives all six gears of the main shaft at once.",
      shape: layshaft, places: [behind(spinning(LAY, 0, toMain, -1), -0.475, ...LAY_ROW)],
    },
    {
      group, name: "Main shaft", spec: "Case-hardened steel, bevel pinion in one piece with it", inside, job: "Takes the drive from the gear that is locked to it and hands it to the crown wheel.",
      shape: mainShaft, places: one(along(MAIN, 0), -0.3),
    },
    ...GEARS.flatMap(({ teeth, width, name, job }, i): Part[] => {
      const [small, large] = teeth;
      const away = rowX(i) - GEAR_X[i];
      const start = toMain + Math.PI + Math.PI / large;
      // The dogs look towards the ring: to the rear on first, third and fifth.
      const facing = place([0, 0, 0], [i % 2 ? 0 : Math.PI, 0, 0]);
      const free: Part = {
        group, name: `${name} gear`, spec: `${large} teeth, ${(large / small).toFixed(2)} : 1`, inside, job, shape: () => freeGear(large, mainRadius(teeth), width),
        places: one((crank) => along(MAIN, GEAR_X[i], start + (crank * DEGREE * -small) / large).multiply(facing), away),
      };
      if (i < 2) return [free];
      return [free, {
        group, name: `${name} gear, layshaft`, spec: `${small} teeth, splined`, inside, job: LAY_JOBS[i - 2],
        shape: () => layGear(small, layRadius(teeth), width), places: [behind(spinning(LAY, GEAR_X[i], toMain, -1), away + LAY_BACK, ...LAY_ROW)],
      }];
    }),
    {
      group, name: "Gear needle bearing", spec: "37 × 42 mm, caged", inside, job: "A gear that is not in use turns freely on the main shaft on these needles.",
      shape: needles, places: GEARS.map((_, i) => ({ at: along(MAIN, GEAR_X[i]), away: new Vector3(rowX(i) + (i % 2 ? 0.03 : -0.03) - GEAR_X[i], 0, 0) })),
    },
    {
      group, name: "Dog hub", spec: "Splined inside and out", inside, job: "Sits fast on the main shaft and carries the dog ring.",
      shape: dogHub, places: RING_X.map((x, i) => ({ at: along(MAIN, x), away: new Vector3(rowX(2 * i) - 0.058 - x, 0, 0) })),
    },
    {
      group, name: "Dog ring", spec: "Six dogs on each side", inside, job: "Slides sideways and locks its dogs into a gear. A change takes 45 ms and needs no clutch.",
      shape: dogRing, places: RING_X.map((x, i) => ({ at: along(MAIN, x), away: new Vector3(rowX(2 * i) - 0.086 - x, 0, 0) })),
    },
    {
      group, name: "Pinion bearing", spec: "37 × 72 × 32 mm, two rows of balls", inside, job: "Holds the pinion against the push of the crown wheel, which wants to drive it back into the gears.",
      shape: () => bearing(PINION_BEARING), places: one(along(MAIN, -1.298), -0.614),
    },
    {
      group, name: "Shaft bearing", spec: "27 × 52 × 14 mm, rollers", inside, job: "Carries the ends of the shafts. Rollers stand the push of the gears better than balls.",
      shape: () => bearing(SMALL_BEARING),
      places: [
        { at: along(LAY, -1.1222), away: new Vector3(0.034, 0, 0) }, behind(along(LAY, -1.305), -0.735 + LAY_BACK, ...LAY_ROW),
        behind(along(LAY, -1.563), end - 0.035 + 1.563 + LAY_BACK, ...LAY_ROW), { at: along(MAIN, -1.563), away: new Vector3(end - 0.035 + 1.563, 0, 0) },
      ],
    },
    {
      group, name: "Bearing carrier", spec: "Milled from solid aluminium", inside, job: "Holds the rear ends of both shafts. With it the whole gear cluster slides out of the casing.",
      shape: bearingCarrier, places: one(HERE, REAR.carrier),
    },
    {
      group, name: "Shaft nut", spec: "M26 × 1.5, staked", inside, job: "Clamps everything on its shaft together. Its collar is hammered into a groove, so it cannot come loose.",
      shape: shaftNut, places: [...one(along(MAIN, -1.571), end - 0.06 + 1.563), behind(along(LAY, -1.571), end - 0.06 + 1.563 + LAY_BACK, ...LAY_ROW)],
    },
  ];
}

/** A rim with teeth and a thinner disc with holes; the hub is added by its user. */
function wheel(teeth: number, radius: number, width: number, hub: number): Solid {
  const rim = radius - (2.4 * radius) / teeth - 0.0032;
  const body = new Solid().add(cut(teethOf(teeth, radius), width, [circle(rim, 40)], 0.0007), GROUND);
  const hole = Math.min(0.0062, (rim - hub) * 0.3);
  const holes = hole > 0.0028 ? ringOf(8, (rim + hub) / 2).map((at) => circle(hole, 12, at)) : [];
  return body.add(cut(circle(rim + 0.0004, 40), width - (rim < hub + 0.004 ? 0.003 : 0.008), [circle(hub - 0.0004, 30), ...holes]), FACED);
}

const DOG = { inner: 0.0262, outer: 0.0372, height: 0.0055, count: 6 };
const dog = (share: number) => {
  const half = (share * 180) / DOG.count;
  return cut([...arc(DOG.outer, -half, half, 5), ...arc(DOG.inner, half * 0.92, -half * 0.92, 4)], DOG.height + 0.001, [], 0.0006);
};

/** Its dogs stand on the face that looks up the z axis. */
function freeGear(teeth: number, radius: number, width: number): BufferGeometry {
  const { outer, height, count } = DOG;
  const [bore, half] = [0.0211, width / 2];
  const body = wheel(teeth, radius, width, outer);
  body.add(turned([
    [bore, -half - 0.001], [outer - 0.003, -half - 0.001], [outer - 0.002, -half], [outer, 0.001 - half], [outer, half - 0.001], [outer - 0.0006, half], [bore + 0.0008, half], [bore, half - 0.0008], [bore, -half - 0.001],
  ], 48), FACED);
  for (let i = 0; i < count; i++) body.add(dog(0.42), HARD, place([0, 0, half + height / 2 - 0.0005], [0, 0, (2 * Math.PI * i) / count]));
  // Oil reaches the needles through these.
  for (const [x, y] of ringOf(3, 0.0238, 0.3)) body.add(turned([[0.0011, 0.0001], [0, 0.0001]], 10), DARK, place([x, y, half]));
  return body.build();
}

function layGear(teeth: number, radius: number, width: number): BufferGeometry {
  const hub = LAY_SHAFT + 0.0062;
  return wheel(teeth, radius, width, hub).add(cut(circle(hub, 32), width + 0.0015, [splines(LAY_SHAFT, 24, 0.0014)]), FACED).build();
}

/** Lies along the car; the third number is x. */
function layshaft(): BufferGeometry {
  const thick = LAY_SHAFT + 0.004;
  const [first, second] = [0, 1].map((i) => ({ from: GEAR_X[i] - GEARS[i].width / 2, to: GEAR_X[i] + GEARS[i].width / 2 }));
  const [low, high] = [-1.5505, second.from - 0.002];
  const body = new Solid()
    .add(turned([[0.0092, -1.0945], [0.0085, -1.093], [0, -1.093]], 24), FINISH.turned).add(cut(splines(0.0115, 22, 0.0013), 0.0175, [], 0.0005), GROUND, place([0, 0, -1.1033]))
    .add(turned([[0.0135, -1.298], [0.0125, -1.296], [0.0125, -1.136], [0.0165, -1.134], [0.0165, -1.1294], [0.0135, -1.1294], [0.0135, -1.1125], [0.0115, -1.112]], 28), HARD)
    .add(turned([[thick, first.to], [thick, -1.314], [0.0165, -1.313], [0.0165, -1.3122], [0.0135, -1.3122], [0.0135, -1.298]], 28), HARD)
    .add(turned([[thick, second.to], [thick, first.from]], 28), HARD)
    .add(turned([[LAY_SHAFT, high], [LAY_SHAFT + 0.003, high], [LAY_SHAFT + 0.003, second.from]], 28), FACED)
    .add(cut(splines(LAY_SHAFT - 0.0002, 24, 0.0014), high - low), GROUND, place([0, 0, (low + high) / 2]))
    .add(turned([[0.0128, -1.571], [0.0135, -1.57], [0.0135, low]], 26), FINISH.turned)
    .add(turned([[0.0122, -1.585], [0.0128, -1.584], [0.0128, -1.571]], 24), { ...HARD, pitch: 0.0015 })
    // The tongue that drives the oil pump.
    .add(turned([[0, -1.644], [0.0085, -1.644], [0.009, -1.643], [0.009, -1.586], [0.0122, -1.585]], 22), FINISH.turned).add(block(0.0052, 0.014, 0.016, 0.0006), HARD, place([0, 0, -1.651]));
  GEARS.slice(0, 2).forEach(({ teeth, width }, i) => body.add(cut(teethOf(teeth[0], layRadius(teeth)), width, [], 0.0007), GROUND, place([0, 0, GEAR_X[i]])));
  return body.build();
}

function mainShaft(): BufferGeometry {
  const { pinion, crown, radius, face, spiral } = FINAL;
  const size = (radius * pinion) / crown;
  const [heel, toe] = bevelRoot(pinion, crown, size, face);
  // Seen from the differential the pinion lies to the rear, and its teeth meet those of the crown wheel on the right.
  const toRear = ACROSS_X.clone().invert().multiply(new Matrix4().makeBasis(back(Y), Z, back(X)).setPosition(AXLE, 0, 0));
  const from = AXLE - heel[1];
  const [seat, rear] = [-1.298 + PINION_BEARING.width / 2, -1.5545];
  const body = new Solid()
    .add(bevelTeeth(pinion, crown, size, face, (-spiral * crown) / pinion, 9), GROUND, toRear.clone().multiply(place([0, 0, 0], [0, 0, Math.PI / pinion])))
    .add(turned([[0, toe[1]], toe], 24), FACED, toRear)
    .add(turned([[MAIN_SHAFT, -1.3145], [MAIN_SHAFT, seat], [0.0235, seat], [0.0235, seat + 0.0016], [heel[0] + 0.001, from - 0.0004], [heel[0], from]], 32), HARD)
    .add(turned([[0.0128, -1.571], [0.0135, -1.57], [0.0135, rear], [MAIN_SHAFT, rear]], 28), FINISH.turned)
    .add(turned([[0.0122, -1.585], [0.0128, -1.584], [0.0128, -1.571]], 24), { ...HARD, pitch: 0.0015 })
    .add(turned([[0.0045, -1.576], [0.0045, -1.586], [0.0105, -1.586], [0.0122, -1.585]], 20), FINISH.turned).add(turned([[0, -1.5765], [0.0046, -1.5765]], 16), DARK);
  for (const x of RING_X) body.add(cut(splines(MAIN_SHAFT - 0.0004, 26, 0.0014), 0.022), GROUND, place([0, 0, x]));
  // Between the splines the needles run on the shaft itself.
  const stops = [-1.3145, ...RING_X.flatMap((x) => [x + 0.011, x - 0.011]), rear];
  for (let i = 0; i < stops.length; i += 2) body.add(turned([[MAIN_SHAFT, stops[i + 1]], [MAIN_SHAFT, stops[i]]], 32), CHROME);
  for (const x of GEAR_X) for (const [y, z] of ringOf(3, MAIN_SHAFT + 0.0001)) body.add(turned([[0.0015, 0], [0, 0]], 10), DARK, aimed([y, z, x], new Vector3(y, z, 0)));
  return body.build();
}

function needles(): BufferGeometry {
  const body = new Solid();
  // The cage hides their ends.
  const needle = turned([[0.00115, -0.0068], [0.00115, 0.0068]], 6);
  for (const [x, y] of ringOf(26, 0.0198)) body.add(needle, CHROME, place([x, y, 0]));
  for (const side of sides) body.add(tube(0.0208, 0.0188, side * 0.0076 - 0.001, side * 0.0076 + 0.001, 26), FINISH.bronze);
  return body.build();
}

const dogHub = () => solid(cut(splines(0.0243, 24, 0.0016), 0.019, [splines(MAIN_SHAFT, 26, 0.0014)]), FACED);

function dogRing(): BufferGeometry {
  const { outer, count } = DOG;
  const [half, lip, floor] = [0.0045, 0.0463, 0.0411];
  const body = new Solid()
    .add(cut(circle(outer + 0.003, 40), 2 * half, [splines(0.0246, 24, 0.0016)]), FACED)
    .add(turned([
      [outer + 0.002, -half], [lip - 0.0006, -half], [lip, 0.0006 - half], [lip, -0.0026], [floor, -0.0025], [floor, 0.0025], [lip, 0.0026], [lip, half - 0.0006], [lip - 0.0006, half], [outer + 0.002, half],
    ], 36), FACED);
  for (const side of sides) for (let i = 0; i < count; i++) body.add(dog(0.4), HARD, place([0, 0, side * (half + 0.0016)], [0, 0, ((2 * i + 1) * Math.PI) / count]));
  return body.build();
}

function bearingCarrier(): BufferGeometry {
  const { case: front, carrier: end } = AT;
  const pockets = [[-0.052, 0.255, 0.014], [0.07, 0.335, 0.016], [0.035, 0.375, 0.009], [-0.02, 0.215, 0.012], [0.105, 0.29, 0.009], [-0.047, 0.325, 0.009]] as const;
  const body = join(0, slab(EDGE, front, end, 0.001), ...[MAIN, LAY].map((axis) => drumX(axis, front + 0.0035, end, 0.0335, 0.0015)));
  const holes = [
    ...[MAIN, LAY].flatMap((axis) => [drumX(axis, front, end - 0.01, 0.0261), drumX(axis, 0, -2, 0.0225)]), ...pockets.map(([y, z, r]) => drumX([y, z], 0, -2, r)),
    drumX(BARREL, 0, -2, 0.0105), ...RAILS.map((rail) => drumX(rail, front + 0.02, end + 0.005, 0.0071)), ...rearBolts.map((at) => drumX(at, 0, -2, 0.0045)),
  ];
  return sculpt(carve(0, body, ...holes), { finish: FINISH.milled, cell: 0.0032, error: 0.0005 });
}

const shaftNut = () => new Solid()
  .add(cut(circle(0.0205, 12), 0.009, [circle(0.0126, 28)], 0.0008), FINISH.steel, place([0, 0, -0.0055]))
  .add(tube(0.0158, 0.0126, -0.013, -0.01, 28), FINISH.steel).add(block(0.004, 0.003, 0.0032, 0.0005), DARK, place([0.0143, 0, -0.0115]))
  .build();

// Gear change

const FORK_SIDE = -0.21;

function gearChange(): Part[] {
  const [group, oil] = ["Gear change", "Oil system"];
  const forkX = (i: number) => rowX(2 * i) - 0.086 - RING_X[i];
  const middle = rowX(2) - 0.086;
  return [
    {
      group, name: "Selector barrel", spec: "Hollow steel, three cam tracks", inside, job: "Each pull at the paddle turns it by one step. Its tracks push the forks, so no gear can be skipped.",
      shape: selectorBarrel, places: [behind(along(BARREL, 0), middle + 1.46, FORK_SIDE - 0.13, 0.05)],
    },
    {
      group, name: "Selector fork, outer pairs", spec: "Steel, bronze pads", inside, job: "One for first and second, one for fifth and sixth. A pin on its back runs in a track of the barrel.",
      shape: () => selectorFork(0), places: [0, 2].map((i) => behind(along(MAIN, RING_X[i]), forkX(i), FORK_SIDE, 0.02)),
    },
    {
      group, name: "Selector fork, middle pair", spec: "Steel, bronze pads", inside, job: "Moves the dog ring between third and fourth. It hangs on the lower rail so that the three do not meet.",
      shape: () => selectorFork(1), places: [behind(along(MAIN, RING_X[1]), forkX(1), FORK_SIDE, 0.02)],
    },
    {
      group, name: "Selector rail", spec: "14 mm, ground and hardened", inside, job: "The forks slide on it, five and a half millimetres each way.",
      shape: () => solid(turned([[0, -0.1185], [0.006, -0.1185], [0.007, -0.1175], [0.007, 0.1175], [0.006, 0.1185], [0, 0.1185]], 22), CHROME),
      places: RAILS.map((rail, i) => behind(along(rail, -1.4395), middle + 1.4395, FORK_SIDE - 0.07 - 0.02 * i, i ? -0.07 : 0.12)),
    },
    {
      group, name: "Gear actuator", spec: "Pneumatic, 7 bar", job: "The paddles open two valves, and compressed air pushes the lever one way or the other.",
      shape: gearActuator, places: one(HERE, REAR.cover - 0.07, 0, 0.13),
    },
    {
      group, name: "Actuator bolt", spec: "M6 × 20", job: "Holds the actuator to the end cover.",
      shape: () => bolt(6, 20), places: ACTUATOR_FEET.map((at) => ({ at: aimed([-1.6225, ...at], back(X)), away: new Vector3(REAR.cover - 0.13, 0, 0.13) })),
    },
    {
      group, name: "Shift air compressor", spec: "Electric, with a tank of 0.1 litres", job: "Runs for a second now and then, so that there are always 7 bar ready for the next change of gear.",
      shape: compressor, places: one(aimed([AIR.x, AIR.y, AIR.z], X), 0, 0, 0.24),
    },
    {
      group, name: "Compressor plate", spec: "Aluminium, 3 mm", job: "Carries the compressor and the plug where the wires of the gearbox end.",
      shape: compressorPlate, places: one(HERE, 0, 0, 0.12),
    },
    {
      group, name: "Compressor bolt", spec: "M5 × 12", job: "Four of them hold the plate on the casing.",
      shape: () => bolt(5, 12), places: AIR_FEET.map(([x, y]) => ({ at: place([x, y, AIR.plate + 0.003]), away: new Vector3(0, 0, 0.17) })),
    },
    {
      group, name: "Gearbox loom", spec: "Screened wires, sealed plug with 12 pins", job: "One plug for the sensor and the compressor. It is pulled before the gearbox comes out.",
      shape: gearboxLoom, places: one(HERE, 0, -0.1, 0.16),
    },
    {
      group, name: "Gear position sensor", spec: "Contactless, 0.5 to 4.5 V", job: "Tells the control unit which gear is in, so that the ignition can come back as soon as the dogs have met.",
      shape: positionSensor, places: one(along(BARREL, -1.632), REAR.cover - 0.09, -0.06),
    },
    {
      group: oil, name: "Oil pump", spec: "Gerotor, 12 litres a minute", job: "Driven by the layshaft. It sprays oil on the teeth where they meet, so the gears need not splash through a bath.",
      shape: oilPump, places: one(HERE, REAR.cover - 0.07),
    },
    {
      group: oil, name: "Oil pump bolt", spec: "M6 × 25", job: "Clamps the pump and its lid to the end cover.",
      shape: plain(6, 25), places: ringOf(6, 0.0295, 0.3).map(([y, z]) => ({ at: aimed([-1.673, LAY[0] + y, LAY[1] + z], back(X)), away: new Vector3(REAR.cover - 0.12, 0, 0) })),
    },
    {
      group: oil, name: "Oil cooler hose", spec: "Steel braid under black cloth, dash 8", job: "Takes the oil to a cooler in the air stream and back. Without it the oil would boil away its strength.",
      shape: oilHose, places: one(HERE, REAR.cover - 0.07, 0.08, 0.02),
    },
  ];
}

/** Neutral is at angle 0; every gear takes another step. How far the barrel then holds a fork to the front. */
function track(ring: number, angle: number): number {
  const step = 50 * DEGREE;
  const share = (gear: number) => {
    const off = Math.abs(Math.atan2(Math.sin(angle - gear * step), Math.cos(angle - gear * step))) / step;
    return off < 0.3 ? 1 : off > 0.75 ? 0 : 0.5 + 0.5 * Math.cos((Math.PI * (off - 0.3)) / 0.45);
  };
  return 0.0055 * (share(2 * ring + 1) - share(2 * ring + 2));
}

function selectorBarrel(): BufferGeometry {
  const [radius, floor, half] = [0.017, 0.012, 0.0045];
  const flat = (r: number, z: number) => (): Point => [r, z];
  const rings: ((angle: number) => Point)[] = [flat(0.0085, -1.5455), flat(0.0165, -1.5455), flat(radius, -1.545)];
  for (const ring of [2, 1, 0]) {
    const pin = heading(BARREL, RAILS[ring % 2]);
    const wall: Point[] = [[radius, -half], [floor, 0.0006 - half], [floor, half - 0.0006], [radius, half]];
    for (const [r, dz] of wall) rings.push((angle) => [r, RING_X[ring] + track(ring, angle - pin) + dz]);
  }
  rings.push(flat(radius, -1.3305), flat(0.0165, -1.33), flat(0.0085, -1.33));
  // The star wheel: a spring-loaded roller falls into its notches and holds the gear.
  const star = Array.from({ length: 42 }, (_, i): Point => {
    const angle = (2 * Math.PI * i) / 42;
    const r = 0.0155 - 0.0026 * Math.max(0, Math.cos(7 * angle)) ** 2;
    return [r * Math.cos(angle), r * Math.sin(angle)];
  });
  return new Solid()
    .add(wound(rings, 72), { ...FACED, colour: "#a9acb0" })
    .add(turned([[0.0085, -1.33], [0.0085, -1.3225], [0.0075, -1.3215], [0, -1.3215]], 22), FINISH.turned).add(turned([[0.0098, -1.579], [0.0098, -1.5455]], 24), FINISH.turned)
    .add(cut(star, 0.009, [], 0.0006), HARD, place([0, 0, -1.5835]))
    .add(turned([[0.0045, -1.646], [0.005, -1.6455], [0.005, -1.633], [0.0072, -1.632], [0.0072, -1.588]], 20), FINISH.turned)
    .add(cut(circle(0.005, 20).map(([x, y]): Point => [Math.min(x, 0.0035), y]), 0.014, [], 0.0004), FINISH.turned, place([0, 0, -1.64]))
    .build();
}

/** Around the axis of the main shaft; the first two numbers are y and z. */
function selectorFork(rail: 0 | 1): BufferGeometry {
  const middle = [125, 185][rail];
  const [hub, barrel] = [RAILS[rail], BARREL].map(([y, z]): Point => [y - MAIN[0], z - MAIN[1]]);
  const span = 96;
  const sector = (inner: number, outer: number, from: number, to: number) => [...arc(outer, from, to, 24), ...arc(inner, to, from, 24)];
  const gap = between(hub, barrel);
  const way = new Vector3((barrel[0] - hub[0]) / gap, (barrel[1] - hub[1]) / gap, 0);
  const reach = (distance: number): Spot => [hub[0] + way.x * distance, hub[1] + way.y * distance, 0];
  const bore = (radius: number) => drum([...hub, -0.02], [...hub, 0.02], radius, 0);
  const body = join(0.0025,
    extrusion(sector(0.0478, 0.0575, middle - span, middle + span), -0.0045, 0.0045, 0.0012), drum([...hub, -0.013], [...hub, 0.013], 0.0122, 0.001),
    extrusion(hull([...circle(0.009, 14, hub), ...arc(0.052, middle - 42, middle + 42, 10)]), -0.0028, 0.0028, 0.001), bar([...hub, 0], reach(gap - 0.0225), 0.0072, 0.006));
  const casting = sculpt(carve(0, body, bore(0.0071), drum([0, 0, -0.02], [0, 0, 0.02], 0.0476, 0), extrusion(circle(0.0052, 16, polarAt([0, 0], 0.0655, middle)), -0.01, 0.01, 0)), {
    finish: { ...FORGED, colour: "#8d9095" }, machined: [bore(0.0085)], cut: FINISH.turned, cell: 0.0015, error: 0.0004,
  });
  const fork = new Solid().put(casting).add(rod(0.0038, 0, 0.012, 16), CHROME, aimed(reach(gap - 0.0132), way.clone().negate()));
  for (const at of [middle - span + 16, middle, middle + span - 16]) fork.add(cut(sector(0.0416, 0.0485, at - 15, at + 15), 0.0044, [], 0.0005), FINISH.bronze);
  return fork.build();
}

function gearActuator(): BufferGeometry {
  const { x, z } = ACTUATOR;
  const at = (y: number, dx = 0, dz = 0): Spot => [x + dx, y, z + dz];
  const [left, right] = [0.062, -0.034];
  const body = new Solid()
    .add(turned([
      [0, right], [0.0145, right], [0.0155, right + 0.001], [0.0155, right + 0.013], [0.0142, right + 0.014], [0.0142, left - 0.014], [0.0155, left - 0.013], [0.0155, left - 0.001], [0.0145, left], [0, left],
    ], 32), { ...FINISH.anodisedBlue, colour: "#22252b" }, aimed([x, 0, z], Y));
  for (const [y, height] of ACTUATOR_FEET) {
    body.add(cut(rounded(0.024, 0.02, 0.004), 0.007, [circle(0.0032, 14)], 0.0006), FINISH.milled, aimed([-1.619, y, height], X))
      .add(block(0.02, 0.012, 0.0125, 0.001), FINISH.milled, aimed([-1.6315, y + 0.0, z - 0.008], X));
    for (const side of sides) body.add(rod(0.0022, 0, 0.0025, 10), FINISH.black, aimed(at(y, side * 0.006, 0.0125), Z));
  }
  // Two valves on the end cover let the air in at one end or the other.
  const air = { ...FINISH.plastic, colour: "#1d4fa0" };
  const [valveX, valveZ] = [-1.592, VALVES.z + 0.009];
  for (const [y, port] of [[right + 0.0065, VALVES.y - 0.011], [left - 0.0065, VALVES.y + 0.011]]) {
    const front = -1.6035 - x;
    body.put(coupling(0.0032, FINISH.black), aimed(at(y, 0, 0.0145), Z)).put(coupling(0.0028, FINISH.black), aimed([-1.6025, port, valveZ + 0.002], back(X)))
      .add(pipe([at(y, 0, 0.024), at(y, 0.003, 0.032), at((y + port) / 2, 0.013, 0.036), at(port, 0.023, valveZ + 0.007 - z), at(port, front - 0.007, valveZ + 0.002 - z)], 0.0022, 26, 8), air);
    body.add(turned([[0.0085, 0], [0.0085, 0.014], [0.0075, 0.0148], [0, 0.0148]], 22), FINISH.plastic, aimed([valveX, port, valveZ + 0.0085], Z));
  }
  body.add(block(0.022, 0.048, 0.018, 0.001), { ...FINISH.anodisedBlue, colour: "#22252b" }, place([valveX, VALVES.y, valveZ]))
    .put(coupling(0.0034, FINISH.black), aimed([valveX + 0.011, VALVES.y, valveZ], X)).add(pipe([[valveX + 0.021, VALVES.y, valveZ], [valveX + 0.031, VALVES.y, valveZ], [AIR.x + AIR.rear - 0.022, AIR.y, AIR.z], [AIR.x + AIR.rear - 0.01, AIR.y, AIR.z]], 0.0026, 24, 8), air)
    .put(coupling(0.0034, FINISH.black), aimed([AIR.x + AIR.rear, AIR.y, AIR.z], back(X)));
  // Rod, eye and the lever on the barrel.
  const eye: Point = [BARREL[0], z];
  return body
    .add(rod(0.0045, 0, right - eye[0] - 0.008, 18), CHROME, aimed(at(eye[0] + 0.008), Y)).add(cut(circle(0.0066, 6), 0.005, [], 0.0005), FINISH.zinc, aimed(at(eye[0] + 0.0155), Y))
    .add(turned([[0, -0.004], [0.0075, -0.004], [0.0082, -0.002], [0.0082, 0.002], [0.0075, 0.004], [0, 0.004]], 22), FINISH.zinc, aimed(at(eye[0]), X))
    .add(cut(hull([...circle(0.0115, 24, BARREL), ...circle(0.007, 18, eye)]), 0.0065, [circle(0.0048, 18, BARREL)], 0.0008), FINISH.milled, along([0, 0], -1.6385))
    .add(rod(0.0035, -0.006, 0.013, 14), FINISH.black, along(eye, x)).add(cut(circle(0.006, 6), 0.0035, [], 0.0004), FINISH.steel, along(eye, x - 0.0065))
    .add(rod(0.0022, -0.013, 0.013, 12), FINISH.black, aimed([-1.6385, BARREL[0], BARREL[1] - 0.0085], Y))
    .build();
}

/** The third number points to the front. It stands on two long spacers over the lever. */
function positionSensor(): BufferGeometry {
  const feet: Point[] = [[-0.0185, 0.004], [0.012, -0.0165]];
  const body = new Solid()
    .add(cut(hull([...circle(0.0145, 24), ...feet.flatMap((at) => circle(0.0062, 14, at))]), 0.004, [], 0.0007), FINISH.plastic, place([0, 0, -0.0185]))
    .add(turned([[0, -0.0305], [0.0118, -0.0305], [0.013, -0.029], [0.013, -0.02]], 28), FINISH.plastic).add(rod(0.006, -0.0308, -0.0304, 20), FINISH.zinc)
    .add(block(0.012, 0.016, 0.009, 0.0012), FINISH.plastic, place([-0.013, -0.009, -0.0245], [0, 0, 0.6]))
    .add(block(0.0085, 0.009, 0.0065, 0.0008), { ...FINISH.plastic, colour: "#c8551a" }, place([-0.0185, -0.013, -0.0245], [0, 0, 0.6]));
  for (const [x, y] of feet) body.add(rod(0.0036, -0.0165, 0, 14), FINISH.zinc, place([x, y, 0])).put(bolt(4, 12), place([x, y, -0.0205], [Math.PI, 0, 0]));
  return body.build();
}

/** Its axis is the third number, the motor in front; the first one points down. */
function compressor(): BufferGeometry {
  const { rear } = AIR;
  const [tank, motor] = [0.021, 0.0165];
  const dark = { ...FINISH.black, rough: 0.34 };
  const body = new Solid()
    .add(lathe([[0, rear], [0.009, rear + 0.0006], [0.0155, rear + 0.003], [0.0195, rear + 0.0075], [tank, rear + 0.013]], 32), FINISH.milled)
    .add(turned([[tank, rear + 0.013], [tank, -0.004], [0.019, -0.001], [0, -0.001]], 32), FINISH.milled)
    .add(block(0.034, 0.034, 0.02, 0.0012), FINISH.milled, place([0, 0, 0.009]))
    .add(turned([[motor, 0.018], [motor, 0.057], [motor - 0.0015, 0.0585], [0.008, 0.0585], [0.0072, 0.0605], [0, 0.0605]], 28), dark)
    .add(turned([[motor + 0.0008, 0.024], [motor + 0.0008, 0.034]], 28), { ...FINISH.ceramic, colour: "#c9ccd1" })
    // Valve and gauge on top of the tank.
    .add(rod(0.004, 0.018, 0.026, 12), FINISH.anodisedRed, aimed([0, 0, -0.018], back(X)))
    .add(turned([[0.0045, tank - 0.001], [0.0045, 0.025], [0.0085, 0.0255], [0.0085, 0.031], [0, 0.031]], 20), FINISH.steel, aimed([0, 0, -0.04], back(X))).add(rod(0.007, 0.031, 0.0312, 18), FINISH.ceramic, aimed([0, 0, -0.04], back(X)));
  // Cooling fins all around the head.
  for (const z of [0.003, 0.0075, 0.012, 0.0165]) body.add(cut(rounded(0.041, 0.041, 0.005), 0.0018), FINISH.milled, place([0, 0, z]));
  for (const [z, radius] of [[-0.044, tank], [-0.012, tank], [0.046, motor]]) {
    const foot = AIR.z - AIR.plate - 0.003;
    body.add(tube(radius + 0.0012, radius - 0.0002, z - 0.004, z + 0.004, 28), FINISH.steel).add(block(foot - radius + 0.002, 0.018, 0.008, 0.0008), FINISH.milled, place([(foot + radius) / 2 - 0.001, 0, z]));
  }
  return body.build();
}

/** Where the plug stands on its lug. */
const PLUG: Spot = [AIR.x + 0.066, AIR.y - 0.034, AIR.plate + 0.024];
function compressorPlate(): BufferGeometry {
  const [length, width] = [0.136, 0.074];
  return new Solid()
    .add(cut(rounded(length, width, 0.007), 0.003, [...AIR_FEET.map(([x, y]) => circle(0.0028, 12, [x - AIR.x, y - AIR.y])), rounded(0.044, 0.016, 0.006, [0.004, 0])], 0.0005), FINISH.milled, place([AIR.x, AIR.y, AIR.plate + 0.0015]))
    .add(cut(rounded(0.024, 0.036, 0.005), 0.003, [circle(0.0085, 20, [0, 0.006])], 0.0005), FINISH.milled, SECTION.put([PLUG[1], AIR.plate + 0.018, PLUG[0]]))
    .build();
}

function gearboxLoom(): BufferGeometry {
  const [x, y, z] = PLUG;
  const plug = aimed(PLUG, X);
  const body = new Solid()
    .add(turned([[0.0072, -0.02], [0.0082, -0.018], [0.0082, 0.0015], [0.0115, 0.0015], [0.0115, 0.004], [0.0088, 0.0045], [0.0088, 0.016], [0.0076, 0.016], [0.0076, 0.006], [0, 0.006]], 24), FINISH.black, plug)
    .add(turned([[0.0089, 0.007], [0.0098, 0.0075], [0.0098, 0.0125], [0.0089, 0.013]], 24), { ...FINISH.anodisedRed, colour: "#d8b02a" }, plug)
    .add(turned([[0.0045, -0.034], [0.0072, -0.027], [0.0072, -0.019]], 16), FINISH.rubber, plug);
  for (const at of [...ringOf(9, 0.0052), ...ringOf(3, 0.002)]) body.add(rod(0.0006, 0.006, 0.0125, 5), FINISH.gold, plug.clone().multiply(place([...at, 0])));
  const bundle = [[x - 0.03, y, z], [x - 0.046, y - 0.002, z - 0.004], [x - 0.066, y - 0.011, 0.4115], [-1.49, -0.079, 0.409]] as const satisfies readonly Spot[];
  return body
    // From the sensor over the shoulder of the end cover, and from the motor.
    .add(pipe([[-1.6565, BARREL[0] - 0.021, BARREL[1] - 0.015], [-1.658, -0.122, 0.334], [-1.642, -0.1385, 0.344], [-1.605, -0.142, 0.361], [-1.57, -0.133, 0.38], [-1.53, -0.104, 0.3995], bundle[3], bundle[2]], 0.0026, 60, 8), FINISH.rubber)
    .add(pipe([bundle[0], bundle[1], bundle[2], bundle[3]], 0.0042, 24, 10), FINISH.rubber)
    .add(pipe([[AIR.x + 0.054, AIR.y - 0.0155, AIR.z], [AIR.x + 0.05, AIR.y - 0.024, AIR.z - 0.001], [x - 0.034, y + 0.004, z + 0.001], [x - 0.03, y, z]], 0.0022, 14, 8), FINISH.rubber)
    // Clips on two screws of the end cover and on the edge of the plate.
    .add(tube(0.0052, 0.0042, -0.004, 0.004, 14), FINISH.plastic, aimed([-1.49, -0.079, 0.409], new Vector3(1, 0, 0.04)))
    .build();
}

/** Where the pump gives its oil to the cooler. */
const PORT = { at: [-1.6635, LAY[0] + 0.044, LAY[1] + 0.019] as Spot, way: new Vector3(0, 1, 0.25).normalize() };

function oilPump(): BufferGeometry {
  const axis = along(LAY, 0);
  const at = (z: number) => along(LAY, z);
  const holes = ringOf(6, 0.0295, 0.3).map((spot) => circle(0.0033, 14, spot));
  const gold = { ...FINISH.gold, colour: "#c79a3c" };
  return new Solid()
    .add(cut(hull([...circle(0.0365, 36), ...circle(0.012, 14, [0.036, 0.016])]), 0.0118, holes, 0.0008), { ...FINISH.milled, colour: "#b9bcc0" }, at(-1.661))
    .add(cut(circle(0.0365, 36), 0.006, holes, 0.0008), gold, at(-1.67)).add(turned([[0, GEARBOX_END + 0.001], [0.014, GEARBOX_END + 0.001], [0.0155, -1.6775], [0.0155, -1.672]], 28), gold, axis)
    .add(lettering("PUMP", 0.006, 0.0004), FINISH.milled, new Matrix4().makeBasis(back(Y), Z, back(X)).setPosition(GEARBOX_END + 0.001, LAY[0] + 0.0107, LAY[1] - 0.003))
    .add(rod(0.0085, -0.006, 0, 18), FINISH.milled, aimed(PORT.at, PORT.way))
    .build();
}

function oilHose(): BufferGeometry {
  const near = (by: number): Spot => {
    const { x, y, z } = new Vector3(...PORT.at).addScaledVector(PORT.way, by);
    return [x, y, z];
  };
  const { out, back: home } = GEARBOX_OIL;
  return new Solid()
    .put(coupling(0.0085), aimed(PORT.at, PORT.way))
    .add(pipe([near(0.02), near(0.045), near(0.075), [-1.655, 0.196, 0.297], [-1.632, 0.205, 0.32], [out[0] - 0.014, out[1], out[2]]], 0.0088, 40, 14), HOSE)
    .put(coupling(0.0085), aimed([out[0] + 0.012, out[1], out[2]], back(X)))
    .put(coupling(0.0075), aimed([-1.59, 0.0945, 0.356], new Vector3(0, 1, 0.35)))
    .add(pipe([[-1.59, 0.111, 0.362], [-1.592, 0.133, 0.3695], [-1.6, 0.165, 0.376], [-1.585, 0.19, 0.372], [-1.562, 0.203, 0.3665], [home[0] - 0.014, home[1], home[2]]], 0.0076, 40, 14), HOSE)
    .put(coupling(0.0075), aimed([home[0] + 0.012, home[1], home[2]], back(X)))
    .build();
}

// Differential

const HOUSING = { radius: 0.051, inner: 0.0476, thick: 0.0558, journal: 0.0275, end: 0.0345, boltRadius: 0.0535, bolts: 8 };
const CROWN_BOLTS = { circle: 0.0665, count: 12 };
const PLATES = { first: 0.0192, pitch: 0.0017, count: 4 };
const PLANET = { side: 16, planet: 10, radius: 0.0254, face: 0.0105 };
const CARRIER: Bearing = { inner: 0.0275, outer: 0.0425, width: 0.017, count: 16, rollers: true };

function differential(): Part[] {
  const group = "Differential";
  const [left, right] = [across(1), across(-1)];
  // All of it goes out on the right in one piece, after the cover, and comes apart above the casing.
  const [out, turn] = [0.18, 0.05].map((y) => new Vector3(0, CROWN_SIDE * y, 0));
  const lifted = (at: Matrix4, y: number, aside = new Vector3()) => winding(at, out, aside.clone().add(new Vector3(0, y, 0.42)), turn);
  const single = (frame: Frame, y: number): Place[] => [lifted(frame.put([0, 0, 0]), y)];
  const both = (reach: number, z = 0): Place[] => sides.map((side) => lifted(across(side).put([0, 0, z]), side * reach));
  const stack = (first: number): Place[] =>
    sides.flatMap((side) => Array.from({ length: PLATES.count }, (_, i) => lifted(across(side).put([0, 0, PLATES.first + (2 * i + first) * PLATES.pitch]), side * (0.1 + 0.012 * (2 * i + first)))));
  return [
    {
      group, name: "Crown wheel", spec: "Spiral bevel, 156 mm", inside, job: "Turns the drive towards the wheels. Crown wheel and pinion are finished as a pair, and another engine gets another pair.",
      shape: crownWheel, places: single(right, -0.235),
    },
    {
      group, name: "Crown wheel bolt", spec: "M8 × 22, glued", inside, job: "Twelve of them drive the differential. They are used once and then thrown away.",
      shape: () => bolt(8, 22, "twelve"), places: ringOf(CROWN_BOLTS.count, CROWN_BOLTS.circle).map(([x, y]) => lifted(right.put([x, y, FINAL.back + 0.008]), -0.372)),
    },
    {
      group, name: "Differential housing", spec: "Forged steel, slotted", inside, job: "Turns with the crown wheel and drives the ramp rings through its slots.",
      shape: diffHousing, places: single(right, -0.335),
    },
    {
      group, name: "Differential housing lid", spec: "Forged steel", inside, job: "Closes the housing and squeezes the plate stack.",
      shape: diffLid, places: single(left, 0.225),
    },
    {
      group, name: "Differential lid bolt", spec: "M6 × 16, twelve-point", inside, job: "Holds the lid. With the lid off, the ramp rings can be swapped to tune the car to the track.",
      shape: () => bolt(6, 16, "twelve"), places: ringOf(HOUSING.bolts, HOUSING.boltRadius).map(([x, y]) => lifted(left.put([x, y, HOUSING.end + 0.0065]), 0.262)),
    },
    {
      group, name: "Differential bearing", spec: "55 × 85 × 17 mm, rollers", inside, job: "Two of them carry the differential between the side covers.",
      shape: () => bearing(CARRIER), places: [0.29, 0.36].flatMap((reach, i) => both(reach, 0.0605).slice(i, i + 1)),
    },
    {
      group, name: "Cross shaft", spec: "Hardened steel, 13 mm", inside, job: "Pushed round by the ramps. Under power it wedges them apart, and that presses the plates together.",
      shape: crossShaft, places: single(left, 0),
    },
    {
      group, name: "Planet gear", spec: `${PLANET.planet} teeth, bevel`, inside, job: "Four of them let one wheel turn faster than the other in a corner.",
      shape: planetGear, places: [0, 90, 180, 270].map((degrees) =>
        lifted(left.put([0, 0, 0], [0, 0, degrees * DEGREE]).multiply(place([0, 0, 0], [0, Math.PI / 2, 0])), 0, shift(left, ...polarAt([0, 0], 0.045, degrees), 0))),
    },
    {
      group, name: "Side gear", spec: `${PLANET.side} teeth, splined inside and out`, inside, job: "One per wheel. Its long hub carries the friction plates.",
      shape: sideGear, places: both(0.05),
    },
    {
      group, name: "Ramp ring", spec: "45 degrees for power, 60 for braking", inside, job: "The slope of its notches decides how hard the differential locks. Engineers swap it to tune the handling.",
      shape: rampRing, places: both(0.085),
    },
    {
      group, name: "Friction plate", spec: "Steel with sintered bronze", inside, job: "Turns with the wheel. Pressed against its neighbours it carries drive to the wheel that has grip.",
      shape: () => plate(true), places: stack(0),
    },
    {
      group, name: "Steel plate", spec: "1.6 mm, ground", inside, job: "Turns with the housing, held by its ears in the slots.",
      shape: () => plate(false), places: stack(1),
    },
    {
      group, name: "Preload spring", spec: "Disc spring, 60 N m", inside, job: "Keeps the plates pressed even when a wheel is in the air and no torque spreads the ramps.",
      shape: () => solid(turned([[0.031, 0], [0.0465, -0.0008], [0.0465, 0.0004], [0.031, 0.0012], [0.031, 0]], 40), FINISH.black), places: both(0.2, 0.0331),
    },
    {
      group, name: "Output flange", spec: "Steel, 24 splines, six M10 threads", job: "Reaches into the side gear. The driveshaft is bolted to it.",
      shape: outputFlange, places: sides.map((side) => ({ at: across(side).put([0, 0, 0]), away: new Vector3(0, side * 0.33, 0) })),
    },
  ];
}

/** In the axes of the right side; the pinion lies where the second number is greatest. */
function crownWheel(): BufferGeometry {
  const { pinion, crown, radius, face, back: rear, spiral } = FINAL;
  const [heel, toe] = bevelRoot(crown, pinion, radius, face);
  const body = new Solid()
    .add(bevelTeeth(crown, pinion, radius, face, spiral, 5), GROUND, place([0, 0, 0], [0, 0, Math.PI / 2]))
    .add(turned([
      toe, heel, [heel[0] + 0.0012, heel[1] + 0.003], [radius, rear - 0.0015], [radius - 0.0015, rear], [0.053, rear], [0.0516, rear - 0.0014], [0.0516, toe[1] + 0.0014], [0.053, toe[1]], toe,
    ], 60), FACED);
  for (const [x, y] of ringOf(CROWN_BOLTS.count, CROWN_BOLTS.circle)) body.add(turned([[0.0041, 0.0002], [0, 0.0002]], 14), DARK, place([x, y, rear]));
  return body.build();
}

const disc = (from: number, to: number, radius: number, round = 0): Field => drum([0, 0, from], [0, 0, to], radius, round);

/** Outline with an ear around every bolt of the lid. */
const EARS = lobes(HOUSING.bolts, HOUSING.boltRadius, 0.0058, HOUSING.thick, 128);
const JOURNAL: Point[] = [[HOUSING.journal, 0.0525], [HOUSING.journal, 0.0687], [HOUSING.journal - 0.0008, 0.0695], [0.0174, 0.0695], [0.0166, 0.0687], [0.0166, 0.03]];

/** In the axes of the right side. Its open end reaches past the middle to the left. */
function diffHousing(): BufferGeometry {
  const { radius, inner, end, boltRadius, bolts } = HOUSING;
  const rear = FINAL.back;
  const eighth = Array.from({ length: 8 }, (_, i) => i * 45);
  const windows = eighth.map((degrees) => drum([...polarAt([0, 0], 0.02, degrees + 22.5), -0.006], [...polarAt([0, 0], 0.1, degrees + 22.5), -0.006], 0.0085, 0));
  const slots = eighth.map((degrees) => moved(box([0.0045, 0.0075, 0.069], 0.0004, [inner - 0.0001, 0, -0.0005]), place([0, 0, 0], [0, 0, degrees * DEGREE])));
  const shell = carve(0, disc(0.0115 - end, rear + 0.001, radius), disc(-0.1, end, inner), disc(0, 0.1, 0.02), ...windows, ...slots);
  const slotted = eighth.flatMap((degrees) => [...[-4, 4].map((off) => polarAt([0, 0], inner + 0.0022, degrees + off)), ...[4.5, 13.5, 22.5, 31.5, 40.5].map((off) => polarAt([0, 0], inner, degrees + off))]);
  return new Solid()
    .put(sculpt(shell, { finish: FORGED, machined: [disc(-0.1, end + 0.0007, inner + 0.0006)], cut: FINISH.turned, cell: 0.0019, error: 0.0005 }))
    .add(cut(EARS, 0.013, [slotted, ...ringOf(bolts, boltRadius).map((at) => circle(0.0031, 12, at))], 0.0006), FACED, place([0, 0, 0.0065 - end]))
    .add(cut(circle(0.0745, 64), 0.008, [circle(0.03, 32), ...ringOf(CROWN_BOLTS.count, CROWN_BOLTS.circle).map((at) => circle(0.0042, 10, at)), ...ringOf(6, 0.041, 0.26).map((at) => circle(0.0036, 10, at))], 0.0007), FACED, place([0, 0, rear + 0.004]))
    .add(turned([[0.035, rear + 0.0079], [0.0335, rear + 0.0085], [0.0325, 0.0525], ...JOURNAL], 48), FINISH.turned)
    .build();
}

function diffLid(): BufferGeometry {
  const { end, boltRadius, bolts } = HOUSING;
  return new Solid()
    .add(cut(EARS, 0.0065, [circle(0.03, 36), ...ringOf(bolts, boltRadius).map((at) => circle(0.0032, 14, at)), ...ringOf(6, 0.0405, 0.26).map((at) => circle(0.0036, 14, at))], 0.0006), FACED, place([0, 0, end + 0.00325]))
    .add(turned([[0.0166, 0.0687], [0.0166, end], [0.0305, end]], 40), FINISH.turned)
    .add(turned([[0.036, end + 0.0064], [0.0335, end + 0.0085], [0.0325, 0.0525], ...JOURNAL.slice(0, 5)], 48), FINISH.turned)
    .build();
}

function crossShaft(): BufferGeometry {
  const arm = turned([[0, -0.0462], [0.0055, -0.0462], [0.0065, -0.0452], [0.0065, 0.0452], [0.0055, 0.0462], [0, 0.0462]], 20);
  return new Solid().add(arm, CHROME, place([0, 0, 0], [Math.PI / 2, 0, 0])).add(arm, CHROME, place([0, 0, 0], [0, Math.PI / 2, 0])).add(block(0.017, 0.017, 0.0148, 0.0015), FACED).build();
}

/** The third number points away from the middle. */
function planetGear(): BufferGeometry {
  const { side, planet, radius, face } = PLANET;
  const size = (radius * planet) / side;
  const [heel, toe] = bevelRoot(planet, side, size, face);
  const [bore, top] = [0.0067, heel[1] + 0.0048];
  return new Solid()
    .add(bevelTeeth(planet, side, size, face), GROUND).add(turned([[bore, toe[1]], toe], 24), FACED)
    .add(lathe([heel, [heel[0] * 0.9, heel[1] + 0.0022], [heel[0] * 0.72, heel[1] + 0.0038], [bore + 0.001, top + 0.0004], [bore, top]], 28), FACED)
    .add(turned([[bore, top], [bore, toe[1]]], 20), FINISH.turned)
    .build();
}

function sideGear(): BufferGeometry {
  const { side, planet, radius, face } = PLANET;
  const [heel, toe] = bevelRoot(side, planet, radius, face);
  const hub = 0.0262;
  return new Solid()
    .add(bevelTeeth(side, planet, radius, face), GROUND, place([0, 0, 0], [0, 0, Math.PI / side]))
    .add(turned([[0.0166, 0.0184], [0.0166, toe[1]], toe], 28), FACED).add(turned([heel, [radius + 0.0014, heel[1] + 0.0004], [radius + 0.0014, 0.0182], [hub, 0.0184]], 36), FACED)
    .add(cut(splines(hub, 20, 0.0016), 0.0158, [splines(0.0147, 24, 0.0012)]), FACED, place([0, 0, 0.0263]))
    .build();
}

function rampRing(): BufferGeometry {
  const { inner } = HOUSING;
  const ears = Array.from({ length: 8 }, (_, i) => moved(box([0.006, 0.0068, 0.016], 0.0005, [inner - 0.0009, 0, 0.0095]), place([0, 0, 0], [0, 0, (i * Math.PI) / 4])));
  // Four notches, open towards the middle, one slope steeper than the other.
  const notch = moved(extrusion([[-0.0088, 0.0002], [-0.0044, 0.0078], [0.0024, 0.0078], [0.0102, 0.0002], [0.0102, -0.01], [-0.0088, -0.01]], 0.02, 0.06, 0), new Matrix4().makeBasis(Y, Z, X));
  const notches = [0, 1, 2, 3].map((i) => moved(notch, place([0, 0, 0], [0, 0, (i * Math.PI) / 2])));
  const body = carve(0, join(0, disc(0.0012, 0.0178, inner - 0.0004, 0.0008), ...ears), disc(-0.01, 0.0152, 0.0338), disc(0, 0.03, 0.0288), ...notches);
  const finish = { ...FINISH.steel, colour: "#8b8e92", rough: 0.32 };
  return sculpt(body, { finish, machined: [disc(0.0172, 0.1, 0.1), ...notches.map((shape) => grown(shape, 0.0005))], cut: FINISH.turned, cell: 0.0014, error: 0.0004 });
}

function plate(friction: boolean): BufferGeometry {
  if (friction) {
    return new Solid()
      .add(cut(circle(0.0462, 40), 0.0009, [splines(0.0265, 20, 0.0016)]), FINISH.steel)
      .add(cut(circle(0.046, 40), PLATES.pitch - 0.0002, [circle(0.0305, 32)]), { ...FINISH.bronze, rough: 0.5 }).build();
  }
  const outline = Array.from({ length: 8 }, (_, i) => i * 45).flatMap((degrees) => [...arc(0.0494, degrees - 3.8, degrees + 3.8, 2), ...arc(0.0466, degrees + 5, degrees + 40, 4)]);
  return solid(cut(outline, PLATES.pitch - 0.0003, [circle(0.0292, 36)]), { ...FINISH.turned, colour: "#8a8d92" });
}

/** Two by two between the tracks of the joint. */
const FLANGE_BOLTS = [45, 75, 165, 195, 285, 315].map((degrees) => polarAt([0, 0], 0.0425, degrees));

function outputFlange(): BufferGeometry {
  const face = DIFFERENTIAL.y;
  return new Solid()
    .add(cut(splines(0.0133, 24, 0.0012), 0.028), GROUND, place([0, 0, 0.0265]))
    .add(turned([[0.0132, 0.0405], [0.0158, 0.042], [0.0158, 0.088], [0.0205, 0.0905], [0.021, 0.0915], [0.021, 0.1085], [0.0245, 0.1112]], 32), FINISH.turned)
    .add(cut(circle(0.0515, 48), 0.009, [circle(0.024, 28), ...FLANGE_BOLTS.map((at) => circle(0.0051, 11, at))], 0.0008), FACED, place([0, 0, face - 0.0045]))
    .add(turned([[0.0242, face - 0.0025], [0, face - 0.0025]], 28), FACED).add(turned([[0.003, face - 0.0024], [0, face - 0.0024]], 12), DARK)
    .build();
}

// Driveshafts

const JOINT = { ball: 0.0085, circle: 0.0305, race: 0.0268, cage: 0.0338, bell: 0.0365, outer: 0.0462 };
const ROLLER = { circle: 0.0258, radius: 0.0138, half: 0.0066 };
const BOOT = { from: 0.0125, to: 0.106, neck: 0.0152 };

function driveshafts(): Part[] {
  const group = "Driveshafts";
  // Both ends of the shaft look alike from here: the third number runs from the joint along the shaft, which leans the same way in both.
  const inner = (side: number) => across(side, INNER_JOINT).put([0, 0, 0]);
  const outer = (side: number) => atHub(side).put([0, 0, 0]);
  const leaning = (at: Matrix4, z = 0, lean = TILT) => at.multiply(place([0, 0, 0], [0, lean, 0])).multiply(place([0, 0, z]));
  // How far things go outwards: the shaft comes out of both joints, boots and clamps slide along it. The differential passes further in.
  const go = { housing: 0.37, bolts: 0.47, tripod: 0.48, shaft: 0.54, race: 0.605, cage: 0.675, bell: 0.77, nut: 0.835 };
  const both = (reach: number, at: (side: number) => Matrix4): Place[] => sides.map((side) => ({ at: at(side), away: new Vector3(0, side * reach, 0) }));
  const ends = (reach: number, slide: number, at: (end: Matrix4) => Matrix4): Place[] => [...both(reach + slide, (side) => at(inner(side))), ...both(reach - slide, (side) => at(outer(side)))];
  return [
    {
      group, name: "Tripod housing", spec: "300M steel, three tracks", job: "The rollers slide in its tracks, so the shaft can grow longer and shorter while the wheel goes up and down.",
      shape: tripodHousing, places: both(go.housing, inner),
    },
    {
      group, name: "Driveshaft bolt", spec: "M10 × 18", job: "Six on each side. Without them the shaft drops out, and this is how a broken joint is changed in the pits.",
      shape: () => bolt(10, 18), places: sides.flatMap((side) => FLANGE_BOLTS.map(([x, y]) => ({ at: across(side).put([x, y, DIFFERENTIAL.y + 0.0085]), away: new Vector3(0, side * go.bolts, 0) }))),
    },
    {
      group, name: "Tripod", spec: "Splined, three arms", inside, job: "Its three arms on the end of the shaft carry the rollers.",
      shape: tripod, places: both(go.tripod, (side) => leaning(inner(side))),
    },
    {
      group, name: "Tripod roller", spec: "On needles", inside, job: "Rolls along its track, so the joint slides without rubbing.",
      shape: tripodRoller, places: sides.flatMap((side) => [0, 120, 240].map((degrees) => ({
        at: leaning(inner(side)).multiply(place([0, 0, 0], [0, 0, degrees * DEGREE])).multiply(place([ROLLER.circle, 0, 0], [0, Math.PI / 2, 0])),
        away: shift(across(side), ...polarAt([0, 0], 0.03, degrees), go.tripod),
      }))),
    },
    {
      group, name: "Shaft circlip", spec: "26 mm, spring steel", inside, job: "Sits in a groove of the shaft and keeps the joint on its splines.",
      shape: () => solid(cut([...arc(0.0148, 24, 336, 20), ...arc(0.0121, 336, 24, 20)], 0.0016), FINISH.black),
      places: [...both(go.tripod - 0.035, (side) => leaning(inner(side), -0.0122)), ...both(go.race + 0.028, (side) => leaning(outer(side), -0.0122))],
    },
    {
      group, name: "Driveshaft", spec: `300M steel, 27 mm, ${Math.round((SHAFT_LENGTH + 0.027) * 1000)} mm long`, job: "Carries the drive to its wheel. Under a hard start it twists by several degrees, like a spring.",
      shape: driveshaft, places: both(go.shaft, (side) => leaning(inner(side))),
    },
    {
      group, name: "Joint boot", spec: "Thermoplastic rubber", job: "Keeps the grease in and the dirt out while the joint bends.",
      shape: boot, places: ends(go.shaft, 0.05, (end) => end),
    },
    {
      group, name: "Large boot clamp", spec: "Stainless steel, 98 mm", job: "Pulled tight with special pliers, which squeeze its ear.",
      shape: () => bootClamp(0.0487), places: ends(go.shaft, 0, (end) => end.multiply(place([0, 0, BOOT.from + 0.0055]))),
    },
    {
      group, name: "Small boot clamp", spec: "Stainless steel, 32 mm", job: "Holds the narrow end of the boot in a groove of the shaft.",
      shape: () => bootClamp(0.0161), places: ends(go.shaft, 0.065, (end) => leaning(end, BOOT.to + 0.005)),
    },
    {
      group, name: "Joint inner race", spec: "Six grooves, ground", inside, job: "Splined to the shaft. The balls run in its curved grooves.",
      shape: innerRace, places: both(go.race, (side) => leaning(outer(side))),
    },
    {
      group, name: "Joint ball", spec: "17 mm, bearing steel", inside, job: "Six balls carry all the torque, whichever way the joint is bent.",
      shape: () => solid(ball(JOINT.ball, 15), CHROME),
      places: sides.flatMap((side) => ringOf(6, JOINT.circle).map(([x, y]) => ({ at: atHub(side).put([x, y, 0]), away: shift(atHub(side), 0.5 * x, 0.5 * y, -go.cage) }))),
    },
    {
      group, name: "Ball cage", spec: "Case-hardened, six windows", inside, job: "Keeps the balls in one plane, halfway between the two shafts. That is why this joint turns evenly.",
      shape: ballCage, places: both(go.cage, (side) => leaning(outer(side), 0, TILT / 2)),
    },
    {
      group, name: "Outer joint", spec: `300M steel, ${STUB_TEETH} splines`, job: "Bends with the wheel. Its stub goes through the hub and drives it.",
      shape: outerJoint, places: both(go.bell, outer),
    },
    {
      group, name: "Driveshaft nut", spec: "M22 × 1.5, twelve-point", job: "Pulls the joint tight into the hub. The wheel nut covers it.",
      shape: stubNut, places: both(go.nut, (side) => outer(side).multiply(place([0, 0, -0.241]))),
    },
  ];
}

/** Around the middle of the joint; the bolted face lies towards the gearbox. */
function tripodHousing(): BufferGeometry {
  const [face, end] = [DIFFERENTIAL.y - INNER_JOINT, 0.024];
  const room = lobes(3, ROLLER.circle, ROLLER.radius + 0.0003, 0.0215, 60);
  return new Solid()
    .add(cut(circle(0.0515, 48), 0.0085, [circle(0.015, 24), ...FLANGE_BOLTS.map((at) => circle(0.0052, 11, at))], 0.0008), FACED, place([0, 0, face + 0.00425]))
    .add(cut(lobes(3, ROLLER.circle, ROLLER.radius + 0.0045, 0.0265, 60), end - face - 0.007, [room], 0.0008), { ...FACED, colour: "#84878b" }, place([0, 0, (end + face + 0.007) / 2]))
    .add(cut(circle(0.047, 56), 0.012, [room], 0.0008), FACED, place([0, 0, end - 0.006]))
    .add(turned([[0.045, face + 0.0088], [0, face + 0.0088]], 36), HARD).add(turned([[0, face + 0.0002], [0.0155, face + 0.0002]], 24), FINISH.black)
    .build();
}

function tripod(): BufferGeometry {
  const body = new Solid().add(cut(circle(0.0185, 36), 0.021, [splines(0.0118, 24, 0.0011)]), FACED);
  const arm = turned([[0.0088, 0.012], [0.0088, 0.0165], [0.0079, 0.0175], [0.0079, 0.0338], [0.0068, 0.0348], [0, 0.0348]], 20);
  for (const degrees of [0, 120, 240]) body.add(arm, CHROME, place([0, 0, 0], [0, 0, degrees * DEGREE]).multiply(place([0, 0, 0], [0, Math.PI / 2, 0])));
  return body.build();
}

function tripodRoller(): BufferGeometry {
  const { radius, half } = ROLLER;
  const crowned = [-1, -0.6, -0.2, 0.2, 0.6, 1].map((share): Point => [Math.sqrt(radius * radius - (share * half) ** 2), share * half]);
  const body = new Solid()
    .add(lathe(crowned, 30), CHROME).add(turned([crowned[5], [0.0104, half], [0.0104, -half], crowned[0]], 26), FACED)
    .add(tube(0.0104, 0.0081, half - 0.0016, half - 0.0006, 24), FINISH.black);
  const needle = turned([[0.0011, 0.0008 - half], [0.0011, half - 0.0008]], 6);
  for (const [x, y] of ringOf(20, 0.0092)) body.add(needle, CHROME, place([x, y, 0]));
  return body.build();
}

/** Runs up its axis from the middle of the inner joint to that of the outer one. */
function driveshaft(): BufferGeometry {
  const thick = 0.0135;
  const half: Point[] = [
    [0.0128, 0.0125], [thick, 0.0165], [thick, BOOT.to - 0.002], [thick + 0.0014, BOOT.to - 0.001], [thick + 0.0014, BOOT.to], [thick + 0.0005, BOOT.to + 0.001], [thick + 0.0005, BOOT.to + 0.009],
    [thick + 0.0014, BOOT.to + 0.01], [thick + 0.0014, BOOT.to + 0.0115], [0.0127, BOOT.to + 0.02],
  ];
  const body = new Solid().add(turned([[0.0127, BOOT.to + 0.02], [0.0127, SHAFT_LENGTH - BOOT.to - 0.02]], 32), HARD);
  for (const end of [place([0, 0, 0]), place([0, 0, SHAFT_LENGTH], [Math.PI, 0, 0])]) {
    body.add(cut(splines(0.0117, 24, 0.0011), 0.0265), GROUND, end.clone().multiply(place([0, 0, -0.0003]))).add(turned(half, 32), HARD, end);
  }
  // Two rings of paint show whether the shaft has been twisted for good.
  for (const share of [0.44, 0.56]) body.add(turned([[0.0128, share * SHAFT_LENGTH - 0.003], [0.0128, share * SHAFT_LENGTH + 0.003]], 32), { ...FINISH.plastic, colour: "#d8b02a" });
  return body.build();
}

/** Bellows that follow the bend of the joint: straight on the housing, in line with the shaft at the narrow end. */
function boot(): BufferGeometry {
  const { from, to, neck } = BOOT;
  const outline: Point[] = [[0.0474, from], [0.0486, from + 0.0004], [0.0486, from + 0.0106], [0.0474, from + 0.0125]];
  const [start, stop, folds] = [from + 0.015, to - 0.003, 5];
  for (let i = 0; i <= folds * 4; i++) {
    const share = i / (folds * 4);
    outline.push([0.0425 - 0.023 * share ** 0.9 + 0.0052 * (1 - 0.45 * share) * Math.cos(2 * Math.PI * folds * share), start + (stop - start) * share]);
  }
  outline.push([neck + 0.0008, to], [neck + 0.0008, to + 0.0098], [neck - 0.0008, to + 0.0102]);
  const geometry = lathe(outline, 26);
  const [spots, normals] = [geometry.getAttribute("position"), geometry.getAttribute("normal")];
  const vector = new Vector3();
  for (let i = 0; i < spots.count; i++) {
    const share = Math.min(1, Math.max(0, (spots.getZ(i) - start) / (stop - start)));
    const lean = TILT * share * share * (3 - 2 * share);
    for (const values of [spots, normals]) {
      const { x, y, z } = vector.set(values.getX(i), values.getY(i), values.getZ(i)).applyAxisAngle(Y, lean);
      values.setXYZ(i, x, y, z);
    }
  }
  return solid(geometry, { ...FINISH.rubber, rough: 0.75 });
}

function bootClamp(radius: number): BufferGeometry {
  const [outer, ear] = [radius + 0.0009, Math.min(0.0045, radius * 0.16)];
  return new Solid()
    .add(tube(outer, radius, -0.0035, 0.0035, 40), FINISH.steel).add(cut([...arc(outer + 0.0006, 20, 62, 8), ...arc(radius, 62, 20, 8)], 0.0068), FINISH.steel)
    .add(cut([[ear, radius], [ear * 0.75, radius + ear * 1.1], [-ear * 0.75, radius + ear * 1.1], [-ear, radius]], 0.0068, [], 0.0004), FINISH.steel)
    .build();
}

const sphere = (radius: number) => bar([0, 0, -0.00001], [0, 0, 0.00001], radius);
/** Curved grooves for the balls of a joint. */
const grooves = (grow = 0) =>
  ringOf(6, 1).flatMap(([x, y]) => {
    const spots = [-40, -24, -8, 8, 24, 40].map((degrees): Spot => {
      const [r, z] = polarAt([0, 0], JOINT.circle, degrees);
      return [r * x, r * y, z];
    });
    return spots.slice(1).map((end, i) => bar(spots[i], end, JOINT.ball + 0.0002 + grow));
  });

function innerRace(): BufferGeometry {
  const body = carve(0, meet(sphere(JOINT.race + 0.0018), disc(-0.0115, 0.0115, 0.05)), disc(-0.1, 0.1, 0.0136), ...grooves());
  return new Solid()
    .put(sculpt(body, { finish: FACED, machined: grooves(0.0004), cut: CHROME, cell: 0.0014, error: 0.0004 })).add(cut(circle(0.0138, 28), 0.0224, [splines(0.0119, 24, 0.0011)]), FACED)
    .build();
}

function ballCage(): BufferGeometry {
  const { ball: size, cage, race } = JOINT;
  const windows = Array.from({ length: 6 }, (_, i) => moved(box([0.03, 2 * size + 0.0035, 2 * size], 0.0035, [0.032, 0, 0]), place([0, 0, 0], [0, 0, (i * Math.PI) / 3])));
  return sculpt(carve(0, meet(sphere(cage + 0.0014), disc(-0.0145, 0.0145, 0.05)), sphere(race + 0.0022), ...windows), {
    finish: { ...FINISH.steel, colour: "#6f7277" }, machined: windows.map((window) => grown(window, 0.0004)), cut: FINISH.turned, cell: 0.0014, error: 0.0004,
  });
}

const STUB_TEETH = 24;

/** The third number points along the driveshaft to the middle of the car, the stub the other way. */
function outerJoint(): BufferGeometry {
  const { bell, outer, circle: middle, ball: size } = JOINT;
  const shell = carve(0,
    spun([[0, -0.0445], [0.0335, -0.0445], [0.0342, -0.0438], [0.0355, -0.038], [0.044, -0.029], [outer, -0.024], [outer, 0.0105], [0.047, 0.0115], [0.047, 0.0235], [0.0462, 0.0243], [0, 0.0243]]),
    sphere(bell), disc(0, 0.1, bell), ...grooves(), ...ringOf(6, middle).map(([x, y]) => bar([x, y, 0], [x, y, 0.06], size + 0.0002)));
  // The splines of the hub reach from 45 mm inside the middle of the wheel to 65 mm outside it.
  const [low, high] = [-0.2395, -0.13];
  return new Solid()
    .put(sculpt(shell, { finish: { ...FACED, colour: "#84878b" }, machined: [sphere(bell + 0.0006), ...grooves(0.0005)], cut: CHROME, cell: 0.0016, error: 0.0004 }))
    // The outside is turned: crisper than the casting under it.
    .add(turned([[0.0275, -0.0447], [0.0335, -0.0447], [0.0344, -0.0439], [0.0357, -0.038], [0.0442, -0.029], [outer + 0.0002, -0.024], [outer + 0.0002, 0.0105], [0.0472, 0.0115], [0.0472, 0.0235], [0.0464, 0.0245]], 56), { ...FACED, colour: "#84878b" })
    .add(turned([[0.0168, high], [0.018, high + 0.003], [0.0185, -0.12], [0.0255, -0.075], [0.0262, -0.073], [0.0262, -0.047], [0.0275, -0.0445]], 32), FINISH.turned)
    .add(cut(splines(HUB.spline - 0.0002, STUB_TEETH, 0.0014), high - low), GROUND, place([0, 0, (low + high) / 2]))
    .add(turned([[0.0105, -0.262], [0.0112, -0.2612], [0.0112, low]], 24), { ...FINISH.turned, pitch: 0.0015 })
    .add(turned([[0.004, -0.257], [0.004, -0.262], [0.0105, -0.262]], 20), FINISH.turned).add(turned([[0, -0.257], [0.0041, -0.257]], 14), DARK)
    .build();
}

const stubNut = () => new Solid()
  .add(turned([[0.0112, -0.0018], [0.0235, -0.0018], [0.024, -0.0012], [0.024, 0], [0.0112, 0]], 32), FINISH.steel)
  .add(cut(Array.from({ length: 24 }, (_, i): Point => polarAt([0, 0], i % 2 ? 0.0185 : 0.0205, i * 15)), 0.0115, [circle(0.0112, 24)], 0.0007), FINISH.black, place([0, 0, -0.0072]))
  .add(tube(0.0145, 0.0112, -0.0155, -0.0125, 24), FINISH.black)
  .build();
