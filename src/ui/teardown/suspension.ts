// Everything between the chassis and the four hubs, and the steering. Left parts are drawn, right ones are turned or built as the other hand.

import {
  BufferAttribute, BufferGeometry, CatmullRomCurve3, LatheGeometry, Matrix4, SphereGeometry, TubeGeometry, Vector2, Vector3,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { CALIPER, COLUMN, CORNER, DAMPERS, HUB, HUBS, JOINTS, PICKUPS, RACK, ROLL_BARS } from "./fit.ts";
import { hull } from "./loops.ts";
import { CAR, type Part, type Place, type System } from "./part.ts";
import { bar, box, carve, drum, extrusion, type Field, grown, join, moved, sculpt } from "./sculpt.ts";
import {
  bolt, circle, cut, FINISH, type Finish, gear, nut, pipe, place, type Point, rod, rounded, Solid, solid, type Spot, spring, tube,
  turned,
} from "./shapes.ts";
import { printed, sift, unfaceted } from "./wheels.ts";
const DARK: Finish = { colour: "#08080a", metal: 0, rough: 0.95, skin: "plain" };
/** Welded steel tubes, nickel-plated so that a crack shows as a line of rust. */
const NICKEL: Finish = { colour: "#aba69b", metal: 1, rough: 0.34, skin: "plain" };
const WELD: Finish = { colour: "#c9c2b6", metal: 1, rough: 0.3, skin: "heated" };
const BILLET: Finish = { ...FINISH.milled, colour: "#b4b8bd", rough: 0.34 };
const BRAID: Finish = { colour: "#9a9da1", metal: 0.95, rough: 0.36, skin: "carbon" };
const SPRING: Finish = { colour: "#e0a512", metal: 0, rough: 0.32, skin: "plain" };
const SHAFT: Finish = { ...FINISH.steel, colour: "#6f7378", rough: 0.36 };
const CHROME: Finish = { colour: "#dfe2e6", metal: 1, rough: 0.1, skin: "turned" };
const NYLON: Finish = { colour: "#c9b98c", metal: 0, rough: 0.5, skin: "plain" };
const BUMPER: Finish = { colour: "#c9812a", metal: 0, rough: 0.65, skin: "rubber" };

// Sizes that several parts share

/** Half the width of the ball in an M12 joint, and of the two lugs that hold it. Brackets on the chassis have the same lugs. */
export const LUG = { from: 0.0115, to: 0.0205 } as const;
/** Where the toe links meet the chassis, bolts along x. Left side. */
export const TOE_LINK = { x: -1.377, y: 0.27, z: 0.25 } as const;
/** Feet of the bearing blocks and of the rack: this far below their axes, with upright M10 bolts `along` in front and behind. */
export const FEET = { block: { below: 0.024, along: 0.029 }, rack: { below: 0.026, along: 0.034, y: 0.2 } } as const;

const HOUSING = 0.0185;
/** The steering arm of the front uprights and the toe arm of the rear ones, seen from the wheel centre. */
const ARM: Spot = [-0.13, -0.095, -0.125];
const BEARING = { bore: 0.0375, outer: 0.0575, half: 0.01275, pitch: 0.0475, ball: 0.0064, count: 19, out: -0.06225, in: -0.08775 };
const RETAINER = { circle: 0.0655, count: 8, from: -0.1125, to: -0.107 };
/** What brakes.ts bolts to the upright: degrees up from straight ahead, distances from the axle. The neck of its duct comes through an opening. */
const BOSS = { sensor: 100, seat: 0.092, aside: 0.0165, duct: [206.6, 326.6, 86.6], ducts: 0.0665, neck: [-0.079, 0.052], disc: 0.1228 } as const;
/** The middle of the ring of the wheel speed sensor. */
const TEETH = (HUB.ring.from + HUB.ring.to) / 2;
const CAMBER = { bolt: 0.036, face: -0.088, shims: [0.0175, 0.0185, 0.0195], shim: 0.001 };
/** Along a damper, measured down from its upper eye. */
const DAMPER = { seat: 0.032, rod: [0.026, 0.246], piston: 0.243, gland: [0.128, 0.146], body: [0.14, 0.4], perch: [0.228, 0.249], helper: 0.186, reservoir: 0.085 } as const;
const ROLL = { half: 0.51, arm: 0.53, blade: 0.1, link: 0.105, lug: 0.029 };
const RACK_END = 0.365;
/** The pinion passes in front of the rack; it leans back towards its joint. */
const PINION = { lean: (22.3 * Math.PI) / 180, gear: [-0.06, -0.034], from: -0.068 } as const;

interface Arm {
  /** Half the distance between the inner joints. */
  along: number;
  /** y and z of the joints. */
  inner: Point;
  outer: Point;
}
const ARMS = PICKUPS.map(({ along, y, lower, upper }, axle) => {
  const out = HUBS[axle].y - JOINTS[axle].inset;
  return {
    lower: { along, inner: [y, lower], outer: [out, JOINTS[axle].lower] } as Arm,
    upper: { along, inner: [y, upper], outer: [out, JOINTS[axle].upper] } as Arm,
  };
});

// Axes

const X = new Vector3(1, 0, 0);
const Y = new Vector3(0, 1, 0);
const Z = new Vector3(0, 0, 1);
const back = (axis: Vector3) => axis.clone().negate();
const basis = (x: Vector3, y: Vector3, z: Vector3) => new Matrix4().makeBasis(x, y, z);
/** For outlines of x and z, drawn towards the car; of y and z, drawn forwards. */
const FACE = basis(X, Z, back(Y));
const PROFILE = basis(Y, Z, X);

/** Stands at a point with z along a line and x as near as possible to a second direction. */
function aim(at: Spot, along: Spot, across: Spot = [0, 0, 1]): Matrix4 {
  const z = new Vector3(...along).normalize();
  const x = new Vector3(...across);
  x.addScaledVector(z, -x.dot(z)).normalize();
  return basis(x, z.clone().cross(x), z).setPosition(...at);
}
const minus = (a: Spot, b: Spot): Spot => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const plus = (a: Spot, b: Spot, share = 1): Spot => [a[0] + share * b[0], a[1] + share * b[1], a[2] + share * b[2]];
const unit = (a: Spot): Spot => {
  const length = Math.hypot(...a);
  return [a[0] / length, a[1] / length, a[2] / length];
};
const vector = (a: Spot) => new Vector3(...a);

interface Corner {
  axle: 0 | 1;
  side: 1 | -1;
  /** From a place on the left, x counted from the axle, to the car. */
  spot: (x: number, y: number, z: number) => Spot;
  way: (x: number, y: number, z: number) => Spot;
}
const corner = (axle: 0 | 1, side: 1 | -1): Corner => ({
  axle, side,
  spot: (x, y, z) => [HUBS[axle].x + x, side * y, z],
  way: (x, y, z) => [x, side * y, z],
});
const CORNERS = [corner(0, 1), corner(0, -1), corner(1, 1), corner(1, -1)];

// Shapes that come back

/** Smooth along each line of (radius, z), sharp between two of them. */
const lathe = (lines: readonly (readonly Point[])[], segments = 40) =>
  mergeGeometries(lines.map((line) => new LatheGeometry(line.map(([r, z]) => new Vector2(r, z)), segments).rotateX(Math.PI / 2)));

const arcOf = (radius: number, [r, z]: Point, from: number, to: number, steps: number): Point[] =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const angle = ((from + ((to - from) * i) / steps) * Math.PI) / 180;
    return [r + radius * Math.cos(angle), z + radius * Math.sin(angle)];
  });

/** A drawn tube with smooth walls: an outline at several heights, each with its own size. */
function loft(outline: readonly Point[], stations: readonly (readonly [z: number, wide: number, thick: number])[]): BufferGeometry {
  const points = stations.flatMap(([z, wide, thick]) => outline.flatMap(([x, y]) => [x * wide, y * thick, z]));
  const n = outline.length;
  const corners = stations.slice(1).flatMap((_, i) => outline.flatMap((_, j) => {
    const [a, b] = [i * n + j, i * n + ((j + 1) % n)];
    return [a, b, b + n, a, b + n, a + n];
  }));
  const shape = new BufferGeometry();
  shape.setAttribute("position", new BufferAttribute(new Float32Array(points), 3));
  shape.setIndex(corners);
  shape.computeVertexNormals();
  return shape;
}

/** A weld: a row of drops along a line. */
function bead(points: readonly Spot[], radius = 0.0017, closed = false): BufferGeometry {
  const curve = new CatmullRomCurve3(points.map(vector), closed);
  const steps = Math.max(4, Math.round(curve.getLength() / (2.1 * radius)));
  const sides = 3;
  const shape = new TubeGeometry(curve, steps, radius, sides, closed);
  const place = shape.getAttribute("position");
  const point = new Vector3();
  for (let i = 0; i <= steps; i++) {
    const centre = curve.getPointAt((i % steps) / steps || (i && !closed ? 1 : 0));
    for (let j = 0; j <= sides; j++) {
      point.fromBufferAttribute(place, i * (sides + 1) + j).sub(centre).multiplyScalar(i % 2 && i < steps ? 0.72 : 1.05).add(centre);
      place.setXYZ(i * (sides + 1) + j, point.x, point.y, point.z);
    }
  }
  return shape;
}
const ring = (radius: number, z = 0, from = 0, to = 2 * Math.PI, steps = 16): Spot[] =>
  Array.from({ length: steps }, (_, i) => {
    const angle = from + ((to - from) * i) / (to - from > 6.28 ? steps : steps - 1);
    return [radius * Math.cos(angle), radius * Math.sin(angle), z];
  });

/** The same part for the other side of the car: a new shape with its corners in the opposite order. */
function otherHand(shape: BufferGeometry): BufferGeometry {
  const flipped = shape.clone().applyMatrix4(new Matrix4().makeScale(1, -1, 1));
  for (const { array, itemSize, count } of Object.values(flipped.attributes) as BufferAttribute[]) {
    for (let i = 0; i < count; i += 3) {
      for (let k = 0; k < itemSize; k++) [array[i * itemSize + k], array[(i + 2) * itemSize + k]] = [array[(i + 2) * itemSize + k], array[i * itemSize + k]];
    }
  }
  return flipped;
}

/** The ball of an M12 joint, its hole along z. The collars on both sides keep it clear of the lugs when it tilts. */
const ball = () => new Solid()
  .add(lathe([arcOf(0.0115, [0, 0], -40, 40, 4)], 18), CHROME)
  .add(turned([[0.0062, -LUG.from], [0.0084, -LUG.from], [0.0088, -0.0074]], 14), FINISH.turned)
  .add(turned([[0.0088, 0.0074], [0.0084, LUG.from], [0.0062, LUG.from], [0.0062, -LUG.from]], 14), FINISH.turned)
  .build();
const ACROSS = place([0, 0, 0], [0, Math.PI / 2, 0]);

/** The eye of a rod end around the origin, its hole along x. */
const eye = (solid: Solid, finish: Finish, radius = 0.018) => solid
  .add(turned([[0.0128, -0.0068], [radius - 0.0016, -0.0068], [radius, -0.0052], [radius, 0.0052], [radius - 0.0016, 0.0068], [0.0128, 0.0068]], 24), finish, ACROSS)
  .add(turned([[0.0106, -0.0052], [0.0128, -0.0068]], 16), FINISH.bronze, ACROSS)
  .add(turned([[0.0128, 0.0068], [0.0106, 0.0052]], 16), FINISH.bronze, ACROSS)
  .put(ball(), ACROSS);

/** A cap screw that never leaves its part, in few triangles. */
const small = (size: number, length: number) => {
  const d = size / 1000;
  return new Solid()
    .add(turned([[d / 2, -length / 1000], [d / 2, 0]], 9), FINISH.black)
    .add(turned([[0.75 * d, 0], [0.75 * d, 0.9 * d], [0.66 * d, d], [0.45 * d, d]], 15), FINISH.black)
    .add(cut(circle(0.45 * d, 6), 0.0002), DARK, place([0, 0, 0.92 * d]))
    .build();
};

/** Two plates across the end of a bracket: rounded around the bolt, straight at the foot. Outline in x and y. */
const tongue = (radius: number, [x, y]: Point, foot: readonly Point[], corners = 28) => hull([...circle(radius, corners, [x, y]), ...foot]);

/** Goes up from an opening at z = 0. */
const threadedHole = (radius: number, depth: number) => turned([[0, depth], [radius, depth], [radius, 0]], 14);
const THREAD: Finish = { ...FINISH.turned, pitch: 0.0015 };

/** A small block with four corners. */
const brick = (x: number, y: number, z: number, bevel = 0) => cut([[x / 2, -y / 2], [x / 2, y / 2], [-x / 2, y / 2], [-x / 2, -y / 2]], z, [], bevel);

const knurled = (radius: number, height: number) =>
  cut(Array.from({ length: 28 }, (_, i) => circle(radius * (i % 2 ? 0.94 : 1), 28)[i]), height, [], 0.0006);

export function suspension(): System {
  return { id: "suspension", name: "Suspension and steering", origin: [0, 0, 0], out: [0, 0, 0], parts: [...hubs(), ...wishbones(), ...dampers(), ...rollBars(), ...steering()] };
}

// Where things go when the car comes apart: with their corner, and the parts in the middle downwards.

const OUT = 0.6;
const cornerOut = ({ way }: Corner) => vector(way(0, OUT, 0));
const FRONT_OUT = new Vector3(0, 0, -0.5);
/** Within the system: how far the parts on the wheel axis, the wishbones and the dampers go. */
const UPRIGHT_AWAY = 0.62;
const ARM_AWAY = { upper: 0.3, lower: -0.28 };
const TOE_AWAY: Spot = [-0.1, 0, 0];
const RACK_AWAY = 0.75;
const damperAway = ({ axle }: Corner): Spot => [axle === 0 ? 0.52 : -0.56, 0, 0.27];

const at = (c: Corner, matrix: Matrix4, away: Spot): Place => ({ at: matrix, away: vector(away), out: cornerOut(c) });

// Uprights, hubs and bearings

function hubs(): Part[] {
  const onAxis = ({ spot, side, axle }: Corner) => aim(spot(0, HUBS[axle].y, HUBS[axle].z), [0, side, 0]);
  const each = (away: number, turn = new Matrix4()): Place[] => CORNERS.map((c) => at(c, onAxis(c).multiply(turn), c.way(0, away, 0)));
  const round = (count: number, radius: number, z: number) => Array.from({ length: count }, (_, i): Spot => {
    const angle = (2 * Math.PI * i) / count;
    return [radius * Math.cos(angle), radius * Math.sin(angle), z];
  });
  const flip = place([0, 0, 0], [Math.PI, 0, 0]);
  /** Both rows of a wheel bearing: how far each goes, and which way round it sits. */
  const rows = (outer: number, inner: number) => [
    ...each(outer, place([0, 0, BEARING.out])), ...each(inner, place([0, 0, BEARING.in]).multiply(flip)),
  ];
  const seat = (c: Corner): Spot => [0, HUBS[c.axle].y - JOINTS[c.axle].inset, JOINTS[c.axle].upper];
  const camber = (c: Corner, x: number, y: number): Spot => plus(c.spot(...seat(c)), c.way(x, y, 0));
  const half = (c: Corner) => (c.side === 1 ? new Matrix4() : new Matrix4().makeRotationZ(Math.PI));
  const hands = ["front left", "front right", "rear left", "rear right"];
  const group = "Uprights";
  const bearings = "Hubs and bearings";
  return [
    ...CORNERS.map((c, i): Part => ({
      group, name: `Upright, ${hands[i]}`, spec: "Milled from a block of 7075 aluminium", job: "Holds the wheel bearings, the caliper and all the arms. Nine tenths of the block end up as chips.",
      shape: UPRIGHTS[i], places: [at(c, CAR.put([HUBS[c.axle].x, c.side * HUBS[c.axle].y, HUBS[c.axle].z]), c.way(0, UPRIGHT_AWAY, 0))],
    })),
    {
      group, name: "Camber block", spec: "Milled steel, takes the M12 joint", job: "Clamps the upper wishbone to the upright and can be moved in and out with shims.", shape: camberBlock,
      places: CORNERS.map((c) => at(c, CAR.put(camber(c, 0, 0)).multiply(half(c)), c.way(0, 0.52, 0))),
    },
    {
      group, name: "Camber shim", spec: "1 mm, open at the bottom", job: "Taking one out leans the wheel in by a sixth of a degree. The bolts only have to be loosened.", shape: camberShim,
      places: CAMBER.shims.flatMap((y, i) => CORNERS.map((c) => at(c, CAR.put(camber(c, 0, y)).multiply(half(c)), c.way(0, 0.557 + 0.014 * i, 0)))),
    },
    {
      group, name: "Bracket bolt", spec: "M10 × 40, class 12.9", job: "Holds the camber blocks, the bearing blocks of the anti-roll bars and the feet of the steering rack.", shape: () => bolt(10, 40),
      places: [
        ...CORNERS.flatMap((c) => [1, -1].map((k) => at(c, aim(camber(c, k * CAMBER.bolt, -0.003), [0, -c.side, 0]), c.way(0, 0.43, 0)))),
        ...ROLL_BARS.flatMap(({ x, y, z }, axle) => [1, -1].flatMap((side) => [1, -1].map((k): Place => ({
          at: CAR.put([x + k * FEET.block.along, side * y, z + 0.008]), away: vector(plus(rollAway(axle), [0, 0, 0.09])), out: FRONT_OUT,
        })))),
        ...[1, -1].flatMap((side) => [1, -1].map((k): Place => ({
          at: CAR.put([RACK.x + k * FEET.rack.along, side * FEET.rack.y, RACK.z - 0.012]), away: new Vector3(0, 0, RACK_AWAY + 0.12), out: FRONT_OUT,
        }))),
      ],
    },
    ...["Front", "Rear"].map((name, axle): Part => ({
      group: bearings, name: `${name} hub`, spec: axle === 0 ? "300M steel, hollow, M75 thread" : "300M steel, M75 thread, splined for the driveshaft",
      job: axle === 0 ? "Turns with the wheel. The single wheel nut goes on the big thread." : "Takes the drive from the splines in its middle to the pins. The single wheel nut goes on the big thread.",
      shape: axle === 0 ? frontHub : rearHub, places: CORNERS.filter((c) => c.axle === axle).map((c) => at(c, onAxis(c), c.way(0, UPRIGHT_AWAY + 0.17, 0))),
    })),
    {
      group: bearings, name: "Drive pin", spec: "M12 thread, 17 mm shank", job: "Five of them carry the braking and driving torque, so the wheel nut only has to clamp.", shape: drivePin,
      places: round(HUB.pins.count, HUB.pins.circle, 0).flatMap((spot) => each(UPRIGHT_AWAY + 0.3, place(spot))),
    },
    {
      group: bearings, name: "Bearing outer ring", spec: "115 mm, bearing steel",
      job: "Sits still in the upright. Its track is higher on one side, so it can take the side load of a corner.", inside: true,
      shape: outerRing, places: rows(0.532, 0.358),
    },
    {
      group: bearings, name: "Bearing balls and cage", spec: `${BEARING.count} balls of 12.7 mm`,
      job: "The balls roll between the rings; the cage keeps them from rubbing against each other.", inside: true,
      shape: ballsAndCage, places: rows(0.492, 0.398),
    },
    {
      group: bearings, name: "Bearing inner ring", spec: "75 mm, bearing steel",
      job: "Turns with the hub. The two rows lean against each other and stiffen the hub against tilting.", inside: true,
      shape: innerRing, places: rows(0.452, 0.438),
    },
    {
      group: bearings, name: "Bearing retainer", spec: "Aluminium, hard anodised",
      job: "Presses the outer rings into the upright.",
      shape: retainer, places: each(0.32),
    },
    {
      group: bearings, name: "Cap screw", spec: "M5 × 16", job: "Eight of them press the bearing retainer against the outer rings.", shape: () => bolt(5, 16),
      places: round(RETAINER.count, RETAINER.circle, RETAINER.from).flatMap((spot) => each(0.285, place(spot, [Math.PI, 0, 0]))),
    },
    {
      group: bearings, name: "Hub nut", spec: "M72 × 1.5, with locking plate",
      job: "Pulls the hub through the bearings and gives them their preload. A bent tab keeps it from turning.",
      shape: hubNut, places: each(0.25),
    },
  ];
}

const castings: Partial<Record<0 | 1, BufferGeometry>> = {};
const UPRIGHTS = CORNERS.map(({ axle, side }) => () => {
  const left = (castings[axle] ??= upright(axle));
  const text = `${axle === 0 ? "FA" : "RA"}-${side === 1 ? "31" : "32"} ${side === 1 ? "L" : "R"}`;
  // On the outside, along the arm at the back.
  const axes = side === 1 ? basis(back(X), Z, Y) : FACE;
  const [x, z] = side === 1 ? [-0.083, -0.056] : [-0.109, -0.085];
  const words = axes.clone().setPosition(x, -0.05 * side, z).multiply(place([0, 0, 0], [0, 0, side * -0.92]));
  return new Solid().put(side === 1 ? left : otherHand(left)).add(printed(text, 0.0062, 0.0003), DARK, words).build();
});

/** Drawn from the wheel centre of a left wheel: x forwards, y outwards. The disc runs just outside it, everything is bolted on from inside. */
function upright(axle: 0 | 1): BufferGeometry {
  const { upper, lower } = JOINTS[axle];
  const [top, low] = [upper - HUBS[axle].z, lower - HUBS[axle].z];
  const joint = -JOINTS[axle].inset;
  /** A plate in the plane of the wheel, a rib across it, and a plate with a pocket milled into it that leaves a rim and a floor. */
  const plate = (outline: readonly Point[], from: number, to: number, round = 0.0015) => moved(extrusion(outline, -to, -from, round), FACE);
  const rib = (x: number, thick: number, outline: readonly Point[]) => moved(extrusion(outline, x - thick / 2, x + thick / 2, 0.0012), PROFILE);
  const pocket = (outline: readonly Point[], floor: number, wall: number) => grown(plate(outline, -0.2, floor + wall, 0), -wall);

  const rise = (CALIPER.rise * Math.PI) / 180;
  const out: Point = [Math.cos(rise), Math.sin(rise)];
  const over: Point = [-out[1], out[0]];
  /** On the outside of the caliper side: distance from the axle, and up from the middle of the caliper. */
  const ear = (from: number, up: number): Point => [from * out[0] + up * over[0], from * out[1] + up * over[1]];
  const plane = CORNER.disc - CALIPER.inset;
  const stud = (k: number, from: number, to: number, radius: number, round = 0.001): Field => {
    const [a, b] = [ear(from, k * CALIPER.half), ear(to, k * CALIPER.half)];
    return drum([a[0], plane, a[1]], [b[0], plane, b[1]], radius, round);
  };
  const { half } = CALIPER;
  const ears: Point[] = [[0.01, 0.072], ear(0.112, half + 0.012), ear(0.112, half - 0.012), ear(0.092, 0.036), ear(0.092, -0.036), ear(0.112, 0.012 - half), ear(0.112, -half - 0.012), [0.03, -0.07]];
  const both = (right: readonly Point[]): Point[] => [...right, ...right.toReversed().map(([x, z]): Point => [-x, z])];
  const crown = both([[0.066, 0.035], [0.047, 0.076], [0.043, 0.1], [0.05, top - 0.018], [0.05, top + 0.017], [0.044, top + 0.0235]]);
  const foot = both([[0.03, low - LUG.to], [0.034, low - LUG.to + 0.005], [0.034, low + LUG.to + 0.01], [0.038, -0.1], [0.052, -0.068], [0.066, -0.035]]);
  const tail: Point[] = [[-0.055, -0.01], [-0.148, ARM[2] + LUG.to], [-0.148, ARM[2] - LUG.to], [-0.112, ARM[2] - LUG.to], [-0.03, -0.075]];

  const sheets = join(0.003,
    plate(crown, -0.072, -0.0465, 0.003), plate(foot, -0.08, -0.0465, 0.003), plate(ears, -0.074, -0.0465, 0.003), plate(tail, -0.09, -0.05, 0.003));
  const pockets = [
    pocket([[0.062, 0.03], [0.05, top - 0.022], [0.0025, top - 0.022], [0.0025, 0.03]], -0.05, 0.005),
    pocket([[-0.062, 0.03], [-0.0025, 0.03], [-0.0025, top - 0.022], [-0.05, top - 0.022]], -0.05, 0.005),
    pocket([ear(0.05, 0.1), ear(0.092, half - 0.014), ear(0.088, 0.02), ear(0.05, 0)], -0.0505, 0.005),
    pocket([ear(0.05, 0.004), ear(0.088, 0.016), ear(0.088, -0.03), ear(0.05, -0.05)], 0, 0.005),
    pocket([ear(0.05, -0.04), ear(0.088, -0.034), ear(0.092, 0.014 - half), ear(0.05, -0.1)], -0.0505, 0.005),
    pocket([[0.05, -0.066], [-0.05, -0.066], [-0.03, low + LUG.to + 0.012], [0.03, low + LUG.to + 0.012]], 0, 0.004),
    pocket([[0.055, -0.045], [-0.055, -0.045], [-0.034, low + LUG.to + 0.002], [0.034, low + LUG.to + 0.002]], -0.0625, 0.006),
    pocket([[-0.07, -0.035], [-0.12, ARM[2] + LUG.to + 0.012], [-0.106, ARM[2] + LUG.to - 0.008], [-0.045, -0.072]], -0.055, 0.0055),
  ];
  const clevis = ([x, y, z]: Spot, wide: number, web: number) => [1, -1].map((k) =>
    extrusion(tongue(0.017, [x, y], [[x - wide, web], [x + wide, web], [x + wide, web - 0.012], [x - wide, web - 0.012]]), Math.min(k * LUG.from, k * LUG.to) + z, Math.max(k * LUG.from, k * LUG.to) + z, 0.0012));
  const radial = (degrees: number, r: number, w: number, aside = 0): Spot => {
    const [cos, sin] = [Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180)];
    return [r * cos - aside * sin, w, r * sin + aside * cos];
  };
  const { sensor, seat, aside } = BOSS;
  const neck = (width: number, height: number, from: number, to: number) => plate(rounded(width, height, 0.42 * width, [...BOSS.neck]), from, to);

  const body = join(0.0045,
    carve(0.0025, sheets, ...pockets),
    drum([0, -0.107, 0], [0, -0.045, 0], 0.0755, 0.002),
    plate([[0.05, top + 0.0235], [-0.05, top + 0.0235], [-0.05, top - 0.0225], [0.05, top - 0.0225]], CORNER.upright[0] + 0.05, -0.045),
    ...[1, -1].map((k) => rib(k * 0.05, 0.007, [[-0.1, 0.03], [-0.1, 0.062], [-0.068, top - 0.03], [-0.05, top - 0.03], [-0.05, 0.03]])),
    ...[1, -1].map((k) => rib(k * 0.0305, 0.008, [[-0.1, -0.055], [-0.05, -0.055], [-0.05, low + LUG.from], [-0.1, low + LUG.from], [-0.103, low + LUG.to]])),
    ...clevis([0, joint, low], 0.034, -0.046), ...clevis(ARM, 0.018, -0.052),
    stud(1, 0.075, CALIPER.seat, 0.0135), stud(-1, 0.075, CALIPER.seat, 0.0135),
    neck(0.066, 0.092, -0.101, -0.045),
    bar(radial(sensor, 0.071, -0.1), radial(sensor, 0.079, TEETH), 0.0085),
    drum(radial(sensor, 0.0765, TEETH), radial(sensor, seat, TEETH), 0.0105, 0.001),
    drum(radial(sensor, 0.079, TEETH, -aside), radial(sensor, seat, TEETH, -aside), 0.0058, 0.001),
  );
  const flat = 0.03;
  const bolts = [[0, joint, low], ARM] as const;
  const bores = [
    drum([0, -0.2, 0], [0, -0.0495, 0], BEARING.outer, 0),
    drum([0, -0.2, 0], [0, 0, 0], 0.051, 0),
    drum([0, -0.12, 0], [0, -0.105, 0], 0.0595, 0),
  ];
  const holes = [
    ...bores,
    // Faces that something is bolted to, and the space the ball joints need between their lugs.
    box([0.2, 0.1, 0.2], 0, [0, -0.107 - 0.05, -0.0315]),
    drum([0, -0.12, 0], [0, -0.107, 0], 0.0713, 0),
    drum([0, -0.0449, 0], [0, 0, 0], BOSS.disc, 0),
    neck(0.056, 0.082, -0.2, 0),
    drum(radial(sensor, 0.05, TEETH), radial(sensor, 0.2, TEETH), 0.0062, 0),
    drum(radial(sensor, seat, TEETH), radial(sensor, 0.2, TEETH), 0.014, 0),
    box([0.12, flat, 0.052], 0, [0, -0.065 - flat / 2, top]),
    drum([0, joint, top - 0.05], [0, joint, top + 0.05], HOUSING + 0.003, 0),
    ...bolts.flatMap(([x, y, z]) => [
      drum([x, y, z - LUG.from], [x, y, z + LUG.from], HOUSING + 0.0028, 0),
      box([0.044, 0.05, 2 * LUG.from], 0, [x, y - 0.025, z]),
      drum([x, y, z - 0.05], [x, y, z + 0.05], 0.0061, 0),
      ...[1, -1].map((k) => drum([x, y, z + k * LUG.to], [x, y, z + k * (LUG.to + 0.022)], 0.0142, 0)),
    ]),
    ...[1, -1].map((k) => stud(k, 0.095, 0.2, 0.0054, 0)),
    ...[1, -1].map((k) => stud(k, CALIPER.seat, 0.2, 0.0155, 0)),
    ...[1, -1].map((k) => drum([k * CAMBER.bolt, -0.1, top], [k * CAMBER.bolt, 0, top], 0.0046, 0)),
    ...[1, -1].map((k) => plate([[k * 0.005, 0.082], [k * 0.034, 0.082], [k * 0.033, 0.1], [k * 0.036, top - 0.0285], [k * 0.005, top - 0.0285]], -0.2, 0.01, 0.003)),
  ];
  const casting = sculpt(carve(0, body, ...holes), { finish: BILLET, cut: { ...FINISH.milled, skin: "turned" }, machined: bores, cell: 0.003, error: 0.0008 });
  const result = new Solid().put(casting);
  const thread = (at: Matrix4, radius: number) => result.add(tube(radius, radius * 0.86, -0.018, -0.0006, 14), DARK, at);
  for (const k of [1, -1]) {
    const [x, z] = ear(CALIPER.seat, k * half);
    thread(aim([x, plane, z], [out[0], 0, out[1]], [0, 1, 0]), 0.0058);
    result.add(tube(0.0066, 0.0054, -0.012, 0.0002, 18), FINISH.bronze, aim([x, plane, z], [out[0], 0, out[1]], [0, 1, 0]));
    thread(aim([k * CAMBER.bolt, -0.065, top], [0, -1, 0]), 0.0052);
    result.add(tube(0.0062, 0.0049, -0.01, 0.0002, 18), FINISH.bronze, aim([k * CAMBER.bolt, -0.065, top], [0, -1, 0]));
  }
  result.add(rod(0.0026, 0, 0.0003, 10), DARK, aim(radial(sensor, seat, TEETH, -aside), radial(sensor, 1, 0), [0, 1, 0]));
  for (const angle of BOSS.duct) result.add(rod(0.0031, 0, 0.0003, 12), DARK, aim(radial(angle, BOSS.ducts, -0.045), [0, 1, 0]));
  // A turned step around the bore, and the lip that seals it against the hub.
  result.add(turned([[0.0548, -0.045], [0.0546, -0.0446], [0.0504, -0.0446], [0.0504, -0.0492]], 48), FINISH.turned, basis(Z, X, Y))
    .add(turned([[0.0505, -0.0478], [0.047, -0.0466], [0.0438, -0.0472], [0.0438, -0.048], [0.047, -0.0476], [0.0505, -0.0488]], 32), FINISH.rubber, basis(Z, X, Y));
  for (let i = 0; i < RETAINER.count; i++) {
    const angle = (2 * Math.PI * i) / RETAINER.count;
    result.add(rod(0.0026, 0, 0.0003, 12), DARK, aim([RETAINER.circle * Math.sin(angle), -0.107, RETAINER.circle * Math.cos(angle)], [0, -1, 0]));
  }
  return result.build();
}

function camberBlock(): BufferGeometry {
  const lugs = [1, -1].map((k) => extrusion(tongue(0.0165, [0, 0], [[-0.05, 0], [0.05, 0], [0.05, 0.017], [-0.05, 0.017]]), k > 0 ? LUG.from : -LUG.to, k > 0 ? LUG.to : -LUG.from, 0.0015));
  const cheeks = [1, -1].map((k) => box([0.027, 0.02, 2 * LUG.to], 0.0015, [k * 0.0365, 0.007, 0]));
  const body = carve(0, join(0.002, ...lugs, ...cheeks),
    drum([0, 0, -0.03], [0, 0, 0.03], 0.0061, 0),
    box([0.2, 0.02, 0.2], 0, [0, 0.027, 0]),
    drum([0, 0, -LUG.from], [0, 0, LUG.from], HOUSING + 0.0028, 0),
    ...[1, -1].flatMap((k) => [drum([k * CAMBER.bolt, -0.03, 0], [k * CAMBER.bolt, 0.03, 0], 0.0053, 0), drum([k * CAMBER.bolt, -0.03, 0], [k * CAMBER.bolt, -0.003, 0], 0.0085, 0)]));
  return sculpt(body, { finish: SHAFT, cell: 0.002, error: 0.0005 });
}

function camberShim(): BufferGeometry {
  const [wide, tall, slot] = [0.05, 0.0205, 0.0054];
  const leg = (k: number): Point[] => {
    const open = arcOf(slot, [CAMBER.bolt, 0], 180, 0, 8);
    const line: Point[] = [[0.0225, -tall], [CAMBER.bolt - slot, -tall], ...open, [CAMBER.bolt + slot, -tall], [wide, -tall], [wide, tall - 0.004], [wide - 0.004, tall]];
    return k > 0 ? line : line.toReversed().map(([x, y]): Point => [-x, y]);
  };
  const outline: Point[] = [...leg(1), ...leg(-1), [-0.0225, tall - 0.012], [0.0225, tall - 0.012]];
  return solid(cut(outline, CAMBER.shim), FINISH.zinc).applyMatrix4(FACE);
}

/** One closed skin around the metal: where pieces meet, the faces between them are left out. */
function hubShape(rear: boolean): BufferGeometry {
  const { flange, spigot, thread, spline, pins, screws } = HUB;
  const seat = BEARING.bore;
  const bore = rear ? 0.0265 : 0.0295;
  const round = 32;
  /** Behind the flange, and where the thread ends in a smooth nose that guides the wheel nut. */
  const [back, nose] = [0.0242, thread.end - 0.0095];
  const shell = new Solid()
    .add(turned([[bore, -0.13], [0.0352, -0.13], [0.036, -0.1292]], round), FINISH.turned)
    .add(turned([[0.036, -0.1292], [0.036, -0.1005]], round), { ...FINISH.turned, pitch: 0.0015 })
    .add(turned([[0.036, -0.1005], [seat, -0.0995], [seat, -0.0495], [0.0432, -0.0495], [0.0436, -0.049], [0.0436, -0.038]], round), FINISH.turned)
    // The root of the flange, where the load of every corner goes through.
    .add(lathe([[[0.0436, -0.038], [0.0438, -0.02], [0.0445, -0.004], [0.0462, 0.008], [0.0497, 0.017], [0.054, 0.0222], [0.0562, back]]], round), FINISH.turned)
    .add(turned([[spigot.radius, flange.face], [spigot.radius, spigot.end - 0.002], [spigot.radius - 0.002, spigot.end], [thread.radius - 0.001, spigot.end]], round), FINISH.turned)
    .add(turned([[thread.radius - 0.001, spigot.end], [thread.radius - 0.001, spigot.end + 0.003], [thread.radius, spigot.end + 0.004], [thread.radius, nose - 0.0012]], round), { ...FINISH.turned, pitch: 0.003 })
    .add(turned([[thread.radius, nose - 0.0012], [thread.radius - 0.0012, nose], [bore, nose]], round), FINISH.turned);
  const spots = (count: number, radius: number, shift: number) => circle(radius, count, [0, 0], (shift * 2 * Math.PI) / count);
  const bevel = 0.0008;
  const holes = [...spots(pins.count, pins.circle, 0).map((at) => circle(0.0061, 12, at)), ...spots(screws.count, screws.circle, 0.5).map((at) => circle(0.0031, 10, at))];
  const plate = cut(circle(flange.radius, 56), flange.face - back, [circle(spigot.radius - bevel, round), ...holes], bevel).translate(0, 0, (flange.face + back) / 2);
  shell.add(sift(unfaceted(plate, flange.radius), (corners) => !corners.every(({ x, y }) => Math.hypot(x, y) < spigot.radius + 1e-5)), FINISH.turned);
  for (const [x, y] of spots(screws.count, screws.circle, 0.5)) {
    shell.add(turned([[0.003, flange.face - 0.0012], [0.003, back + 0.0008]], 12), { ...FINISH.turned, pitch: 0.001 }, place([x, y, 0]));
  }
  // Six slots for the pin that locks the wheel nut.
  const slotted = Array.from({ length: 6 }, (_, i) => i * 60).flatMap((middle): Point[] => {
    const [radius, wide] = [thread.radius - 0.0013, 4.1];
    const edge = [-wide, wide].map((turn): Point => arcOf(radius - 0.0036, [0, 0], middle + turn * 1.1, middle + turn * 1.1, 1)[0]);
    return [...edge, ...arcOf(radius, [0, 0], middle + wide, middle + 60 - wide, 5)];
  });
  shell.add(unfaceted(cut(slotted, thread.end - nose, [circle(bore, round)], 0.0007), thread.radius - 0.0013, bore), FINISH.turned, place([0, 0, (thread.end + nose) / 2]));
  if (rear) {
    const teeth = 24;
    const [from, to] = [-0.045, 0.065];
    // Between the teeth of the driveshaft, which stand at the same angles.
    const splines = Array.from({ length: teeth * 4 }, (_, i): Point =>
      circle(spline + (i % 4 === 1 || i % 4 === 2 ? 0.0016 : 0), 1, [0, 0], (2 * Math.PI * (Math.floor(i / 4) + [-0.33, -0.21, 0.21, 0.33][i % 4])) / teeth)[0]);
    const sleeve = cut(circle(bore, round), to - from, [splines]).translate(0, 0, (from + to) / 2);
    shell.add(sift(sleeve, (corners) => !corners.every(({ x, y }) => Math.hypot(x, y) > bore - 1e-5)), FINISH.turned)
      .add(turned([[bore, from], [bore, -0.13]], round), FINISH.turned).add(turned([[bore, nose], [bore, to]], round), FINISH.turned);
  } else {
    shell.add(turned([[bore, nose], [bore, 0.06], [bore + 0.003, 0.055], [bore + 0.003, -0.09], [bore, -0.095], [bore, -0.13]], round), FINISH.turned);
  }
  return shell.build();
}
const frontHub = () => hubShape(false);
const rearHub = () => hubShape(true);

function drivePin(): BufferGeometry {
  const { face } = HUB.flange;
  const { radius, end } = HUB.pins;
  return new Solid()
    .add(turned([[0, face - 0.0128], [0.0052, face - 0.0128], [0.006, face - 0.012], [0.006, face]], 14), { ...FINISH.steel, pitch: 0.00175 })
    .add(turned([[0.006, face], [radius - 0.0005, face], [radius, face + 0.0005], [radius, end - 0.008]], 18), CHROME)
    .add(lathe([[[radius, end - 0.008], [radius - 0.0008, end - 0.0038], [radius - 0.0036, end]]], 18), CHROME)
    .add(cut(circle(radius - 0.0036, 18), 0.0045, [circle(0.0042, 6)]), CHROME, place([0, 0, end - 0.00225]))
    .add(turned([[0.0043, end - 0.0044], [0, end - 0.0044]], 8), DARK)
    .build();
}

// The balls touch the outer ring on one side and the inner ring on the other: that is what "angular contact" means.

const TRACK = BEARING.ball + 0.0002;
function outerRing(): BufferGeometry {
  const { outer, half, pitch } = BEARING;
  const groove = arcOf(TRACK, [pitch, 0], 42, -22, 5);
  const [first, last] = [groove[0], groove[groove.length - 1]];
  return new Solid()
    .add(turned([[last[0], -half], [outer - 0.001, -half], [outer, 0.001 - half], [outer, half - 0.001], [outer - 0.001, half], [first[0], half], first], 28), FINISH.turned)
    .add(lathe([groove], 28), CHROME)
    .add(turned([last, [last[0], -half]], 28), FINISH.turned)
    .build();
}
function innerRing(): BufferGeometry {
  const { bore, half, pitch } = BEARING;
  const groove = arcOf(TRACK, [pitch, 0], 222, 158, 5);
  const [first, last] = [groove[0], groove[groove.length - 1]];
  return new Solid()
    .add(turned([[first[0], -half], first], 28), FINISH.turned)
    .add(lathe([groove], 28), CHROME)
    .add(turned([last, [last[0], half], [bore + 0.001, half], [bore, half - 0.001], [bore, 0.001 - half], [bore + 0.001, -half], [first[0], -half]], 28), FINISH.turned)
    .build();
}
function ballsAndCage(): BufferGeometry {
  const { pitch, ball, count } = BEARING;
  const set = new Solid().add(turned([[pitch - 0.0018, -0.0088], [pitch + 0.0022, -0.0088], [pitch + 0.0022, 0.0088], [pitch - 0.0018, 0.0088], [pitch - 0.0018, -0.0088]], 32), NYLON);
  // Of each ball only the two sides that look out of the cage, in more detail on the outside.
  const side = (rows: number) => new SphereGeometry(ball, 4 + 2 * rows, rows, 0, 2 * Math.PI, 0, 1.3).rotateX(Math.PI / 2);
  for (const [shape, turn] of [[side(3), 0], [side(2), Math.PI]] as const) {
    for (let i = 0; i < count; i++) {
      const angle = (2 * Math.PI * i) / count;
      set.add(shape, CHROME, place([pitch * Math.cos(angle), pitch * Math.sin(angle), 0], [0, 0, angle + turn]).multiply(ACROSS));
    }
  }
  return set.build();
}

function retainer(): BufferGeometry {
  const { circle: bolts, count, from, to } = RETAINER;
  const holes = Array.from({ length: count }, (_, i) => {
    const angle = (2 * Math.PI * i) / count;
    return circle(0.0027, 10, [bolts * Math.cos(angle), bolts * Math.sin(angle)]);
  });
  return new Solid()
    .add(unfaceted(cut(circle(0.0708, 52), to - from, [circle(0.05, 32), ...holes]), 0.0708, 0.05), FINISH.black, place([0, 0, (from + to) / 2]))
    .add(tube(0.0573, 0.0505, to - 0.0002, -0.1006, 28), FINISH.black)
    .add(turned([[0.0502, -0.111], [0.0484, -0.109], [0.0494, -0.105], [0.0502, -0.105]], 28), FINISH.rubber)
    .build();
}

function hubNut(): BufferGeometry {
  const slots = 12;
  const outline = Array.from({ length: slots * 5 }, (_, i): Point => circle([0.0463, 0.0463, 0.0463, 0.0422, 0.0422][i % 5], slots * 5)[i]);
  const tabs = Array.from({ length: 13 * 6 }, (_, i): Point => circle([0.0463, 0.0463, 0.0463, 0.043, 0.043, 0.0463][i % 6], 13 * 6)[i]);
  return new Solid()
    .add(unfaceted(cut(outline, 0.0115, [circle(0.0362, 30)], 0.0008), 0.0463), SHAFT, place([0, 0, -0.1088]))
    .add(cut(tabs, 0.0014, [circle(0.0362, 24)]), FINISH.zinc, place([0, 0, -0.1018]))
    .add(brick(0.0016, 0.006, 0.01, 0.0003), FINISH.zinc, place([0.0428, 0, -0.1065]))
    .build();
}

// Wishbones and the joints of everything that swings

/** Axes in the plane of a wishbone: x forwards, y outwards along it, z up, from its outer joint. Drawn for the left side, without the axle. */
function planeOf({ inner, outer }: Arm) {
  const length = Math.hypot(outer[0] - inner[0], outer[1] - inner[1]);
  const [y, z] = [(outer[0] - inner[0]) / length, (outer[1] - inner[1]) / length];
  const axes = basis(X, new Vector3(0, y, z), new Vector3(0, -z, y)).setPosition(0, outer[0], outer[1]);
  const flat = (at: Point): Point => [(at[0] - outer[0]) * y + (at[1] - outer[1]) * z, (at[1] - outer[1]) * y - (at[0] - outer[0]) * z];
  return { length, axes, flat };
}
/** Where the threaded ends of the legs begin, from the inner joints; middle of a leg at a distance from the outer joint. */
const BUNG = { face: 0.0397, end: 0.088 };
function legAt(arm: Arm, y: number): number {
  const { length } = planeOf(arm);
  return 0.0165 + ((arm.along - 0.0165) * (-0.013 - y)) / (length - BUNG.end - 0.013);
}
/** Lug for the drop link of the anti-roll bar: on the lower front and on the upper rear wishbones. */
const rolled = (axle: number) => (axle === 0 ? ARMS[0].lower : ARMS[1].upper);
function dropFoot(axle: number): Spot {
  const arm = rolled(axle);
  const { axes, flat } = planeOf(arm);
  const share = (ROLL.arm - arm.inner[0]) / (arm.outer[0] - arm.inner[0]);
  const [y] = flat([ROLL.arm, arm.inner[1] + share * (arm.outer[1] - arm.inner[1])]);
  const { y: outwards, z } = new Vector3(0, y, ROLL.lug).applyMatrix4(axes);
  return [legAt(arm, y), outwards, z];
}

function wishbones(): Part[] {
  const pairs = (axle: number, arm: Arm, z: number) => CORNERS.filter((c) => c.axle === axle).map((c) =>
    at(c, CAR.put([HUBS[axle].x, 0, 0], [0, 0, c.side === 1 ? 0 : Math.PI]), [0, 0, z * Math.sign(arm.outer[1])]));
  const group = "Wishbones";
  const arms = CORNERS.flatMap((c) => [{ c, arm: ARMS[c.axle].upper, z: ARM_AWAY.upper }, { c, arm: ARMS[c.axle].lower, z: ARM_AWAY.lower }]);
  /** On the outer joints, `up` along the bolt. */
  const housing = (up: number, further: number) => arms.map(({ c, arm: { outer }, z }) => at(c, CAR.put(c.spot(0, outer[0], outer[1] + up)), [0, 0, z + further]));

  /** Everything with a rod end: where the ball is, where the shank points, the axis of the bolt, and where it goes. */
  const ends: { c: Corner; at: Spot; shank: Spot; axis: Spot; away: Spot; out?: Vector3 }[] = arms.flatMap(({ c, arm, z }) => [1, -1].map((k) => {
    const inner = c.spot(k * arm.along, arm.inner[0], arm.inner[1]);
    return { c, at: inner, shank: minus(c.spot(k * arm.along, arm.outer[0], arm.outer[1]), inner), axis: [k, 0, 0] as Spot, away: [0, 0, z] as Spot };
  }));
  for (const c of CORNERS) {
    const tip = armTip(c);
    if (c.axle === 0) {
      ends.push({ c, at: tip, shank: minus(rackEnd(c), tip), axis: [0, 0, -1], away: c.way(0, 0.24, RACK_AWAY) });
    } else {
      const inner: Spot = [TOE_LINK.x, c.side * TOE_LINK.y, TOE_LINK.z];
      ends.push({ c, at: tip, shank: minus(inner, tip), axis: [0, 0, -1], away: TOE_AWAY }, { c, at: inner, shank: minus(tip, inner), axis: [-1, 0, 0], away: TOE_AWAY });
    }
  }
  const alongShank = (further: number) => ends.map(({ c, at: spot, shank, axis, away }) => at(c, aim(spot, shank, axis), plus(away, unit(shank), -further)));

  // Every M12 joint of the car: a bolt through two lugs with a ball between them.
  const joints = [
    ...arms.map(({ c, arm: { outer }, z }) => ({ c, at: c.spot(0, outer[0], outer[1]), axis: [0, 0, Math.sign(z)] as Spot, away: [0, 0, z] as Spot, apart: 0.075 })),
    ...ends.map((end) => ({ ...end, away: plus(end.away, unit(end.shank), -0.1), apart: 0.05 })),
    ...CORNERS.flatMap((c) => (["top", "bottom"] as const).map((which) => {
      const [x, y, z] = DAMPERS[c.axle][which];
      const eyeAway = plus(damperAway(c), damperAxis(c), which === "top" ? damperStack().top : damperStack().eye);
      return { c, at: [x, c.side * y, z] as Spot, axis: [c.axle === 0 ? 1 : -1, 0, 0] as Spot, away: eyeAway, apart: 0.05 };
    })),
  ];
  const across = (axis: Spot): Spot => (axis[2] === 0 ? [0, 0, 1] : [1, 0, 0]);
  /** On the side of the head or of the nut. */
  const stack = (sign: 1 | -1, up: number, further: number) => joints.map(({ c, at: spot, axis, away, apart }) =>
    at(c, aim(plus(spot, axis, sign * up), plus([0, 0, 0], axis, sign), across(axis)), plus(away, axis, sign * (apart + further))));
  const washers = 0.16 * 0.012;
  const joint = "Joints";
  return [
    {
      group, name: "Front upper wishbone", spec: "Welded 25CrMo4 tube, aerofoil section",
      job: "Guides the top of the front upright. The same part fits left and right.",
      shape: () => wishbone(ARMS[0].upper, { wing: true }), places: pairs(0, ARMS[0].upper, ARM_AWAY.upper),
    },
    {
      group, name: "Front lower wishbone", spec: "Welded 25CrMo4 tube, aerofoil section",
      job: "Carries the weight of the car through the damper bracket, and most of the braking force.",
      shape: () => wishbone(ARMS[0].lower, { wing: true, damper: 0, drop: 0 }), places: pairs(0, ARMS[0].lower, ARM_AWAY.lower),
    },
    {
      group, name: "Rear upper wishbone", spec: "Welded 25CrMo4 tube, 25 × 1.5 mm",
      job: "Guides the top of the rear upright. Lugs on both legs let it fit left and right.",
      shape: () => wishbone(ARMS[1].upper, { drop: 1 }), places: pairs(1, ARMS[1].upper, ARM_AWAY.upper),
    },
    {
      group, name: "Rear lower wishbone", spec: "Welded 25CrMo4 tube, 25 × 1.5 mm",
      job: "Pushes the car forward when the engine pulls. The damper stands on its rear leg, clear of the driveshaft.",
      shape: () => wishbone(ARMS[1].lower, { damper: 1 }), places: pairs(1, ARMS[1].lower, ARM_AWAY.lower),
    },
    {
      group, name: "Spherical bearing", spec: "12 mm bore, PTFE-lined",
      job: "Lets the upright swing and steer without any play. Rubber would be quieter and vaguer.",
      shape: spherical, places: housing(0, 0.035),
    },
    {
      group, name: "Bearing circlip", spec: "29 mm, spring steel",
      job: "Keeps the spherical bearing in its housing.",
      shape: circlip, places: housing(0.0082, 0.06),
    },
    {
      group: "Links", name: "Toe link", spec: "Steel hexagon, left and right-hand thread",
      job: "Holds the rear wheels straight. Turning it sets the toe without taking anything off.",
      shape: () => toeLink(), places: CORNERS.filter((c) => c.axle === 1).map((c) => {
      const inner: Spot = [TOE_LINK.x, c.side * TOE_LINK.y, TOE_LINK.z];
      return at(c, aim(inner, minus(armTip(c), inner)), TOE_AWAY);
    }) },
    {
      group: joint, name: "Rod end", spec: "M14 × 1.5, 12 mm bore",
      job: "Screwing it in or out by one turn moves the wheel by a millimetre and a half.",
      shape: rodEnd, places: alongShank(0.1),
    },
    {
      group: joint, name: "Rod end lock nut", spec: "M14 × 1.5",
      job: "Jams the rod end so that the setting stays as it is.",
      shape: () => nut(14, FINISH.zinc),
      places: ends.map(({ c, at: spot, shank, axis, away }) => at(c, aim(plus(spot, unit(shank), 0.0284), shank, axis), plus(away, unit(shank), -0.035))),
    },
    {
      group: joint, name: "Joint bolt", spec: "M12 × 60, class 12.9",
      job: "Goes through a lug, the ball and a second lug, so it is sheared in two places instead of bent in one.",
      shape: () => bolt(12, 60, "hex"), places: stack(1, LUG.to + washers, 0.085),
    },
    {
      group: joint, name: "Joint washer", spec: "M12, hardened",
      job: "Lets the head and the nut turn without digging into the lug.",
      shape: jointWasher, places: [...stack(1, LUG.to, 0), ...stack(-1, LUG.to, 0)],
    },
    {
      group: joint, name: "Joint nut", spec: "M12, all-metal lock nut",
      job: "Its top is squeezed out of round, so it cannot shake loose. Used once.",
      shape: lockNut, places: stack(-1, LUG.to + washers, 0.025),
    },
  ];
}

/** The end of the arm at the back of the upright, where the tie rod or the toe link is bolted on. */
const armTip = ({ axle, spot }: Corner): Spot => spot(ARM[0], HUBS[axle].y + ARM[1], HUBS[axle].z + ARM[2]);
const rackEnd = ({ side }: Corner): Spot => [RACK.x, side * RACK_END, RACK.z];

/** Drawn in the axes of the car for the left side, x counted from the axle. Front and back are alike, so turned round it fits on the right. */
function wishbone(arm: Arm, { wing = false, damper, drop }: { wing?: boolean; damper?: 0 | 1; drop?: 0 | 1 }): BufferGeometry {
  const { length, axes, flat } = planeOf(arm);
  const result = new Solid();
  const add = (shape: BufferGeometry, finish: Finish, at = new Matrix4()) => result.add(shape, finish, axes.clone().multiply(at));
  const weld = (points: readonly Spot[], radius?: number, closed?: boolean, at?: Matrix4) => add(bead(points, radius, closed), WELD, at);
  // The housing stands upright in the car, whatever the slope of the arm.
  const upright = new Matrix4().setPosition(0, arm.outer[0], arm.outer[1]);
  result
    .add(turned([[0.0145, -0.0088], [0.0128, -0.0088], [0.0128, -0.0102], [HOUSING - 0.0008, -0.0102], [HOUSING, -0.0094], [HOUSING, 0.0094], [HOUSING - 0.0008, 0.0102], [0.0145, 0.0102], [0.0145, -0.0088]], 26), NICKEL, upright);
  const root = -(length - BUNG.end);
  const profile: Point[] = wing
    ? Array.from({ length: 24 }, (_, i): Point => {
      const angle = (2 * Math.PI * i) / 24;
      return [0.0165 * Math.cos(angle), 0.0075 * Math.sin(angle)];
    })
    : circle(0.0125, 18);
  const thick = wing ? 0.0075 : 0.0125;
  for (const k of [1, -1]) {
    const [from, to]: Spot[] = [[k * 0.0105, -0.005, 0], [k * arm.along, root, 0]];
    const run = Math.hypot(...minus(to, from));
    const leg = aim(from, minus(to, from), [1, 0, 0]);
    add(loft(profile, wing ? [[0, 0.7, 1], [0.05, 1, 1], [run - 0.05, 1, 1], [run, 0.74, 1.45]] : [[0, 0.8, 0.74], [0.035, 1, 0.9], [0.06, 1, 1], [run, 1, 1]]), NICKEL, leg);
    // Threaded end for the rod end.
    const bung = aim([k * arm.along, BUNG.face - length, 0], [0, 1, 0], [1, 0, 0]);
    const bar = BUNG.end - BUNG.face;
    add(turned([[0.0071, 0], [0.0108, 0], [0.0116, 0.0008], [0.0116, 0.018], [0.0124, 0.022], [0.0128, bar]], 18), NICKEL, bung);
    add(new SphereGeometry(0.0129, 16, 6), NICKEL, bung.clone().multiply(place([0, 0, bar])));
    add(threadedHole(0.0071, 0.0185), THREAD, bung);
    weld(ring(0.0129, bar - 0.0015), 0.0017, true, bung);
    // Around the housing, above and below.
    for (const up of [1, -1]) {
      weld(Array.from({ length: 7 }, (_, i): Spot => {
        const angle = ((-88 + 13 * i) * Math.PI) / 180;
        return [k * (HOUSING + 0.0006) * Math.cos(angle), (HOUSING + 0.0006) * Math.sin(angle), up * thick * 0.8];
      }), 0.0017);
    }
  }
  // A plate between the legs keeps them from folding under braking.
  const depth = damper === 0 ? -0.132 : -0.098;
  const edge = (y: number): Point => [legAt(arm, y) - 0.004, y];
  const [near, far] = [edge(-0.022), edge(depth)];
  const outline: Point[] = [near, [-near[0], near[1]], [-far[0], far[1]], ...arcOf(far[0] - 0.012, [0, far[1] - 0.004], 180, 0, 9).map(([x, y]): Point => [x, far[1] + (y - far[1] + 0.004) * 0.45]), far];
  const holes = damper === 0 ? [rounded(0.02, 0.014, 0.0068, [0, -0.054])] : [rounded(0.026, 0.02, 0.0095, [0, -0.057])];
  for (const h of [1, -1]) add(cut(outline, 0.002, holes), NICKEL, place([0, 0, h * 0.0052]));
  for (const h of [1, -1]) for (const k of [1, -1]) {
    const seam = [0, 1, 2, 3].map((i): Spot => {
      const y = -0.026 + ((depth + 0.032) * i) / 3;
      return [k * (legAt(arm, y) - (wing ? 0.0105 : 0.0098)), y, h * 0.0066];
    });
    weld(seam, 0.0014);
  }
  if (damper !== undefined) damperBracket(add, weld, flat, damper, thick);
  if (drop !== undefined) {
    const [y] = flat([ROLL.arm, arm.inner[1] + ((ROLL.arm - arm.inner[0]) / (arm.outer[0] - arm.inner[0])) * (arm.outer[1] - arm.inner[1])]);
    const x = legAt(arm, y);
    const lug = tongue(0.0085, [0, ROLL.lug], [[-0.0125, thick * 0.45], [0.0125, thick * 0.45]], 20);
    for (const k of [1, -1]) for (const side of [1, -1]) {
      add(cut(lug, 0.004, [circle(0.0041, 12, [0, ROLL.lug])], 0.0005), NICKEL, basis(X, Z, back(Y)).setPosition(k * x, y + side * 0.0085, 0));
      weld([[-0.0125, 0, 0], [0, 0, 0.0002], [0.0125, 0, 0]], 0.0014, false, place([k * x, y + side * 0.0112, thick * 0.94]));
    }
  }
  return result.build();
}

type Add = (shape: BufferGeometry, finish: Finish, at?: Matrix4) => unknown;
type Weld = (points: readonly Spot[], radius?: number, closed?: boolean, at?: Matrix4) => unknown;
/** Two lugs for the lower eye of the damper: in the middle of the front arm, on either leg of the rear one so that it fits both sides. */
function damperBracket(add: Add, weld: Weld, flat: (at: Point) => Point, axle: 0 | 1, thick: number): void {
  const [x, y, z] = DAMPERS[axle].bottom;
  const [along, up] = flat([y, z]);
  const middle = (LUG.from + LUG.to) / 2;
  const foot = axle === 0 ? 0.006 : thick - 0.002;
  const lug = tongue(0.0148, [along, up], [[along - 0.026, foot], [along + 0.026, foot]], 22);
  for (const k of axle === 0 ? [0] : [1, -1]) {
    const centre = k * Math.abs(x - HUBS[axle].x);
    for (const side of [1, -1]) {
      add(cut(lug, LUG.to - LUG.from, [circle(0.0061, 14, [along, up])], 0.0009), NICKEL, PROFILE.clone().setPosition(centre + side * middle, 0, 0));
      weld([[0, -0.025, 0], [0, 0, 0], [0, 0.025, 0]], 0.0017, false, place([centre + side * (LUG.to + 0.0007), along, foot + (axle === 0 ? 0.001 : 0.0048)]));
    }
    if (axle === 0) continue;
    // The saddle that carries the outer lug past the tube, and the web under it.
    add(cut(rounded(0.049, 0.056, 0.005), 0.005, [rounded(0.02, 0.04, 0.004, [k * 0.0015, 0])], 0.0008), NICKEL, place([centre - k * 0.0015, along, foot + 0.0012]));
    for (const end of [1, -1]) {
      add(cut([[0.0225, 0], [-0.012, 0], [-0.012, -0.018], [-0.006, -0.018]], 0.004, [], 0.0006), NICKEL, basis(vector([k, 0, 0]), Z, vector([0, -k, 0])).setPosition(centre, along + end * 0.017, foot - 0.001));
    }
  }
}

const spherical = () => new Solid()
  .add(turned([[0.0113, -0.0072], [0.0138, -0.0072], [0.0144, -0.0066], [0.0144, 0.0066], [0.0138, 0.0072], [0.0113, 0.0072]], 24), FINISH.steel)
  .add(turned([[0.0098, 0.0066], [0.0113, 0.0073]], 22), FINISH.bronze)
  .add(turned([[0.0113, -0.0073], [0.0098, -0.0066]], 22), FINISH.bronze)
  .put(ball())
  .build();

const circlip = () => {
  const [outer, inner] = [0.0149, 0.0129];
  const ears = [1, -1].map((k) => cut(circle(0.0021, 10, [k * 0.0028, -0.0118]), 0.0012, [circle(0.0009, 6, [k * 0.0028, -0.0118])]));
  const open: Point[] = [...arcOf(outer, [0, 0], -76, 256, 26), ...arcOf(inner, [0, 0], 256, -76, 18)];
  return new Solid().add(unfaceted(cut(open, 0.0012), outer, inner), FINISH.black).add(ears[0], FINISH.black).add(ears[1], FINISH.black).build();
};

const rodEnd = () => eye(new Solid(), FINISH.steel)
  .add(lathe([[[0.0094, 0.0135], [0.0078, 0.02], [0.007, 0.0245]]], 16), FINISH.steel)
  .add(turned([[0.007, 0.0245], [0.007, 0.0535]], 16), { ...FINISH.turned, pitch: 0.0015 })
  .add(turned([[0.007, 0.0535], [0.0056, 0.055], [0, 0.055]], 14), FINISH.turned)
  .build();

const jointWasher = () => solid(unfaceted(cut(circle(0.0126, 20), 0.00192, [circle(0.0064, 10)]), 0.0126).translate(0, 0, 0.00096), FINISH.steel);

const lockNut = () => new Solid()
  .put(nut(12, FINISH.zinc))
  .add(turned([[0.0062, 0.0094], [0.0088, 0.0094], [0.0082, 0.0118], [0.0062, 0.0118]], 12), FINISH.zinc)
  .build();

/** From the inner ball to the outer one; the tube lies between the two lock nuts. */
function toeLink(): BufferGeometry {
  const c = CORNERS[2];
  const length = Math.hypot(...minus(armTip(c), [TOE_LINK.x, TOE_LINK.y, TOE_LINK.z]));
  return link(BUNG.face, length - BUNG.face, true).build();
}
/** A turnbuckle: thick threaded ends with flats for the spanner, a thin middle. A groove marks the left-hand thread. */
function link(from: number, to: number, both: boolean): Solid {
  const collar = (at: number, sign: 1 | -1) => new Solid()
    .add(turned([[0.0071, 0], [0.0103, 0], [0.0112, 0.0009], [0.0112, 0.012]], 18), NICKEL)
    .add(cut(circle(0.0122, 6), 0.016, [], 0.0008), NICKEL, place([0, 0, 0.02]))
    .add(lathe([[[0.0112, 0.028], [0.011, 0.034], [0.0098, 0.046], [0.0092, 0.056]]], 18), NICKEL)
    .add(threadedHole(0.0071, 0.0185), THREAD)
    .build().applyMatrix4(place([0, 0, at], [sign === 1 ? 0 : Math.PI, 0, 0]));
  const result = new Solid().put(collar(to, -1)).add(turned([[0.0092, from + 0.05], [0.0092, to - 0.05]], 18), NICKEL)
    .add(tube(0.0095, 0.008, to - 0.068, to - 0.064, 18), FINISH.anodisedRed);
  return both ? result.put(collar(from, 1)) : result;
}

// Dampers. Drawn along z, which points up through the upper eye at the origin; x forwards.

const damperAxis = ({ axle, side }: Corner): Spot => {
  const { top, bottom } = DAMPERS[axle];
  return unit([0, side * (top[1] - bottom[1]), top[2] - bottom[2]]);
};
const damperLength = (axle: 0 | 1) => vector(DAMPERS[axle].top as Spot).distanceTo(vector(DAMPERS[axle].bottom as Spot));

/** Taken apart, everything stands in one line: how far each piece goes along it so that they follow each other from bottom to top. */
function damperStack() {
  const { seat, rod, gland, body, perch, helper, piston } = DAMPER;
  const pieces: [string, low: number, high: number, gap: number][] = [
    ["body", -body[1], -body[0], 0], ["perch", -perch[1], -perch[0], 0.03], ["helper", -perch[0], -helper, 0.012], ["spring", -helper, -seat, 0.012],
    ["piston", -piston - 0.009, 0.009 - piston, 0.03], ["gland", -gland[1], -gland[0], 0.02], ["rod", -rod[1], -rod[0], 0.015],
    ["bump", -0.07, -0.036, 0.005], ["top", -seat - 0.006, 0.02, 0.02],
  ];
  const result: Record<string, number> = { eye: -0.07 };
  let reached = -body[1];
  for (const [name, low, high, gap] of pieces) {
    result[name] = reached + gap - low;
    reached += gap + high - low;
  }
  return result;
}

function dampers(): Part[] {
  const stack = damperStack();
  const frame = (c: Corner) => {
    const { top } = DAMPERS[c.axle];
    return aim([top[0], c.side * top[1], top[2]], damperAxis(c), [1, 0, 0]);
  };
  const line = (along: number, aside = 0, local = new Matrix4(), corners = CORNERS): Place[] =>
    corners.map((c) => at(c, frame(c).multiply(local), plus(plus(damperAway(c), damperAxis(c), along), [aside, 0, 0])));
  const group = "Dampers";
  const ends = [0, 1].map((axle) => () => lowerEye(damperLength(axle as 0 | 1)));
  return [
    {
      group, name: "Upper eye and spring seat", spec: "7075 aluminium, hard anodised",
      job: "Bolts to the chassis, holds the rod and carries the upper end of the spring.",
      shape: upperEye, places: line(stack.top),
    },
    {
      group, name: "Main spring", spec: "110 N/mm, 60 mm inside",
      job: "Carries the car. Twice as stiff as in a road car, because the wings push as hard as the weight does.",
      shape: mainSpring,
      places: line(stack.spring),
    },
    {
      group, name: "Helper spring and coupler", spec: "Flat wire, 10 N/mm",
      job: "Only keeps the main spring in its seat when the wheel hangs in the air over a kerb.",
      shape: helperSpring, places: line(stack.helper),
    },
    {
      group, name: "Spring perch and lock ring", spec: "Aluminium, 2 mm thread",
      job: "One turn raises this corner of the car by two millimetres. The lower ring locks it.",
      shape: springPerch, places: line(stack.perch),
    },
    {
      group, name: "Damper body", spec: "45 mm tube, threaded outside",
      job: "Full of oil. The perch climbs on its thread to set the ride height.",
      shape: damperBody, places: line(stack.body),
    },
    {
      group, name: "Damper gland", spec: "With two seals and a wiper",
      job: "Guides the rod out of the body and keeps the oil in and the brake dust out.", inside: true,
      shape: gland, places: line(stack.gland),
    },
    {
      group, name: "Damper piston", spec: "Sintered steel, PTFE band",
      job: "Pushes the oil through its ports; the thin shims on both faces bend open and decide how easily.", inside: true,
      shape: damperPiston, places: line(stack.piston),
    },
    {
      group, name: "Shim stack", spec: "Six discs of 0.15 to 0.3 mm",
      job: "Engineers swap single discs to change how the damper answers to kerbs and to steering.", inside: true,
      shape: shimStack,
      places: [1, -1].flatMap((k) => line(stack.piston + 0.016 * k, 0, place([0, 0, k * 0.007 - DAMPER.piston], [k === 1 ? 0 : Math.PI, 0, 0]))),
    },
    {
      group, name: "Damper rod", spec: "14 mm, hard chromed, hollow",
      job: "Follows the wheel. A needle inside it lets oil bypass the piston when it moves slowly.",
      shape: damperRod, places: line(stack.rod),
    },
    {
      group, name: "Bump rubber", spec: "Micro-cellular foam, 34 mm",
      job: "Stops the damper softly when all its travel is used up.",
      shape: bumpRubber, places: line(stack.bump),
    },
    ...["Front", "Rear"].map((name, axle): Part => ({
      group, name: `${name} damper extension`, spec: axle === 0 ? "7075 aluminium, 12 mm eye" : "7075 aluminium, long and slim", shape: ends[axle],
      job: axle === 0 ? "Joins the damper to the lower wishbone." : "Leads past the driveshaft, which turns two fingers away from it, down to the lower wishbone.",
      places: line(stack.eye, 0, new Matrix4(), CORNERS.filter((c) => c.axle === axle)),
    })),
    {
      group, name: "Damper reservoir", spec: "Nitrogen behind a floating piston, 12 bar",
      job: "Takes the oil that the rod pushes aside. The gas pressure keeps it from foaming.",
      shape: reservoir, places: CORNERS.flatMap((c) => line(stack.body + 0.2, 0.09, towardsHanger(c), [c])),
    },
    ...["Front", "Rear"].map((name, axle): Part => ({
      group, name: `${name} reservoir bracket`, spec: "Milled aluminium, split clamp", shape: () => reservoirBracket(axle as 0 | 1),
      job: axle === 0
        ? "Hangs the reservoir from the upper tube of the front subframe, so that it does not have to move with the damper."
        : "Hangs the reservoir from the tube above it. The suspension then has less weight to move.",
      places: CORNERS.filter((c) => c.axle === axle).flatMap((c) => line(stack.body + 0.2, 0.19, towardsHanger(c), [c])),
    })),
    {
      group, name: "Reservoir hose", spec: "Dash 6, braided steel",
      job: "Lets the reservoir sit where there is cool air and a hand can reach the knobs.",
      shape: reservoirHose, places: line(stack.body, 0.09),
    },
    {
      group, name: "Adjuster knob", spec: "24 clicks", job: "The one on the reservoir sets compression, the one on the body rebound. Mechanics count clicks from fully closed.", shape: knob,
      places: [...line(stack.body + 0.25, 0.09, place([DAMPER.reservoir, 0, 0.012])), ...line(stack.body - 0.06, 0, place([PORT.x, 0, PORT.low], [Math.PI, 0, 0]))],
    },
  ];
}

/** The block at the foot of the damper body where the hose arrives. */
const PORT = { x: 0.0345, high: -0.372, low: -0.394 };

/** The reservoirs hang from tubes of the subframes: a point on each, their radius, and half the width of the hole that a slanted tube needs in the plate. */
const HANGERS = [
  { y: 0.268, z: 0.6147, radius: 0.0145, half: 0.0156 },
  { y: 0.367, z: 0.768, radius: 0.0175, half: 0.0257 },
] as const;
const CLAMPS = [-0.036, -0.1] as const;
/** The tube as the reservoir sees it: y away from its axis, z up along it. The plate lies on that side. */
const hangerAt = (axle: 0 | 1): Point => {
  const { y, z } = HANGERS[axle];
  const { top } = DAMPERS[axle];
  const [, a, b] = damperAxis(CORNERS[2 * axle]);
  return [(y - top[1]) * b - (z - top[2]) * a, (y - top[1]) * a + (z - top[2]) * b];
};
/** Turns the screws of the clamps, which look along x, to the side of the tube. */
const towardsHanger = ({ axle, side }: Corner) => place([DAMPER.reservoir, 0, 0], [0, 0, ((axle === 0 ? -1 : 1) * side * Math.PI) / 2]);

/** A milled plate between the ears of both clamps. It is split across the tube and drawn with that side along x. */
function reservoirBracket(axle: 0 | 1): BufferGeometry {
  const { radius, half } = HANGERS[axle];
  const [y, z] = hangerAt(axle);
  const across = Math.abs(y);
  const thick = 0.008;
  // The hole is an oval that lies level in the car, and the plate leans with the damper.
  const [, a, b] = damperAxis(CORNERS[2 * axle]);
  const level = Math.atan2(a, Math.sign(y) * b);
  const reachAt = (angle: number, grow: number) => {
    const [wide, high] = [half + grow, radius + 0.0009 + grow];
    return (wide * high) / Math.hypot(high * Math.cos(angle - level), wide * Math.sin(angle - level));
  };
  const ringAt = (from: number, to: number, steps: number, grow = 0.006) => arcOf(1, [0, 0], from, to, steps).map(([cos, sin]): Point => {
    const reach = reachAt(Math.atan2(sin, cos), grow);
    return [across + reach * cos, z + reach * sin];
  });
  const strip: Point[] = [[0.0285, CLAMPS[1] - 0.007], [0.041, CLAMPS[1] - 0.007]];
  const outline = axle === 0
    ? [...strip, [0.043, CLAMPS[0] - 0.012] as Point, ...ringAt(-50, 200, 20), [0.0285, 0.012] as Point]
    : [...strip, [0.043, CLAMPS[0]] as Point, ...ringAt(-45, 225, 22), [0.0285, 0.0085] as Point];
  const oval = ringAt(0, 360 - 360 / 28, 27, 0);
  const windows = axle === 0 ? [circle(0.0095, 18, [0.048, 0.002]), circle(0.0062, 16, [0.0662, 0.0195])] : [];
  const screwed = CLAMPS.map((at) => circle(0.0027, 10, [0.0345, at]));
  const bracket = new Solid().add(cut(outline, thick, [oval, ...windows, ...screwed], 0.0007), BILLET, FACE);
  // Two screws draw the cap against the plate, through ears beside the tube.
  const [cos, sin] = axle === 0 ? [Math.cos(-0.6), Math.sin(-0.6)] : [0, 1];
  for (const k of [1, -1]) {
    const reach = reachAt(Math.atan2(-cos, sin), 0) + 0.0066;
    const at: Spot = [across + k * reach * sin, 0, z - k * reach * cos];
    const up: Spot = [cos, 0, sin];
    bracket.add(brick(0.0115, thick - 0.0006, 0.013, 0.0008), BILLET, aim(at, up, [sin, 0, -cos]))
      .add(brick(0.0121, thick, 0.0007, 0), DARK, aim(at, up, [sin, 0, -cos]))
      .put(small(4, 12), aim(plus(at, up, 0.0065), up, [sin, 0, -cos]));
  }
  return bracket.build();
}

function upperEye(): BufferGeometry {
  const { seat } = DAMPER;
  const body = carve(0, join(0.003,
    drum([-0.0068, 0, 0], [0.0068, 0, 0], 0.0185, 0.001),
    drum([0, 0, -0.032], [0, 0, -0.008], 0.012, 0.002),
    moved(extrusion(rounded(0.0126, 0.03, 0.003), -0.03, -0.002), new Matrix4())),
  drum([-0.02, 0, 0], [0.02, 0, 0], 0.0128, 0), drum([0, 0, -0.05], [0, 0, -0.0255], 0.0061, 0));
  const seated = new Solid().put(sculpt(body, { finish: FINISH.black, cell: 0.0018, error: 0.0005 }))
    .add(turned([[0.0268, -seat - 0.006], [0.0268, -seat], [0.0375, -seat], [0.0375, -seat + 0.004], [0.0365, -seat + 0.005], [0.018, -seat + 0.0065], [0.0115, -seat + 0.0085]], 28), FINISH.black)
    .add(turned([[0.0072, -seat - 0.006], [0.0268, -seat - 0.006]], 28), FINISH.black)
    .add(turned([[0.0106, -0.0052], [0.0128, -0.0058], [0.0128, 0.0058], [0.0106, 0.0052]], 18), FINISH.bronze, ACROSS)
    .put(ball(), ACROSS);
  return seated.build();
}

/** The last turn at both ends lies flat, as on any wound spring. */
function mainSpring(): BufferGeometry {
  const [from, to, wire, turns] = [0.0045 - DAMPER.helper, -DAMPER.seat - 0.0045, 0.0045, 6];
  const steps = turns * 20;
  const line = Array.from({ length: steps + 1 }, (_, i): Spot => {
    const turn = (i / steps) * turns;
    const climbed = Math.min(1, Math.max(0, (turn - 0.55) / (turns - 1.1)));
    return [0.0321 * Math.cos(2 * Math.PI * turn), 0.0321 * Math.sin(2 * Math.PI * turn), from + (to - from) * climbed];
  });
  const cap = (i: number) => aim(line[i], minus(line[i], line[i === 0 ? 1 : i - 1]));
  return new Solid().add(pipe(line, wire, steps, 7), SPRING).add(turned([[wire, 0], [0, 0.0006]], 7), SPRING, cap(0)).add(turned([[wire, 0], [0, 0.0006]], 7), SPRING, cap(steps)).build();
}

function helperSpring(): BufferGeometry {
  const [low, high] = [-DAMPER.perch[0], -DAMPER.helper];
  return new Solid()
    .add(spring(0.0318, 0.0021, 4, high - low - 0.0105).translate(0, 0, low + 0.0021), { ...FINISH.steel, colour: "#c4c8cc", rough: 0.28 })
    .add(tube(0.037, 0.0265, high - 0.0045, high - 0.0002, 22), FINISH.black)
    .add(tube(0.0274, 0.0245, high - 0.013, high + 0.009, 22), FINISH.black)
    .build();
}

function springPerch(): BufferGeometry {
  const [high, low] = DAMPER.perch;
  const notched = (radius: number, height: number) =>
    unfaceted(cut(Array.from({ length: 40 }, (_, i) => circle(i % 5 < 3 ? radius : radius - 0.0028, 40, [0, 0], 0.03)[i]), height, [circle(0.0225, 20)], 0.0006), radius);
  return new Solid()
    .add(notched(0.0385, 0.009), FINISH.anodisedBlue, place([0, 0, -high - 0.0045]))
    .add(tube(0.0291, 0.0227, -high, 0.006 - high, 24), FINISH.anodisedBlue)
    .add(notched(0.0325, 0.0085), FINISH.anodisedBlue, place([0, 0, 0.00425 - low]))
    .add(bolt(4, 14), FINISH.black, place([0.031, 0.0085, -high - 0.0045], [-Math.PI / 2, 0, 0]))
    .build();
}

function damperBody(): BufferGeometry {
  const [top, bottom] = DAMPER.body;
  const outer = 0.0224;
  return new Solid()
    .add(turned([[outer, -top - 0.001], [0.0214, -top], [0.0186, -top], [0.0186, -top - 0.02]], 28), FINISH.gold)
    .add(turned([[outer, -0.31], [outer, -top - 0.001]], 28), { ...FINISH.gold, pitch: 0.002 })
    .add(turned([[outer, -bottom + 0.032], [outer, -0.326], [outer - 0.0012, -0.3255], [outer - 0.0012, -0.3105], [outer, -0.31]], 28), FINISH.gold)
    .add(turned([[outer - 0.0004, -bottom + 0.0315], [outer, -bottom + 0.032]], 28), FINISH.gold)
    .add(turned([[0, -bottom], [0.021, -bottom], [0.0228, -bottom + 0.0015], [0.0228, -bottom + 0.0315], [0.0216, -bottom + 0.0325]], 28), FINISH.black)
    .add(turned([[0.0186, -top - 0.02], [0.0186, -bottom + 0.0325]], 24), FINISH.turned)
    .add(cut([[0.012, -0.0125], [PORT.x, -0.0125], ...arcOf(0.0125, [PORT.x, 0], -80, 80, 10), [PORT.x, 0.0125], [0.012, 0.0125]], PORT.high - PORT.low, [], 0.001), FINISH.black, place([0, 0, (PORT.high + PORT.low) / 2]))
    .add(printed("4-WAY", 0.0052, 0.0004), FINISH.ceramic, basis(X, Z, back(Y)).setPosition(-0.0125, -0.0224, -bottom + 0.043))
    .build();
}

const damperRod = () => {
  const [high, low] = DAMPER.rod;
  return new Solid()
    .add(turned([[0.0036, -low], [0.0048, -low], [0.005, 0.0004 - low], [0.005, 0.016 - low]], 16), { ...FINISH.turned, pitch: 0.001 })
    .add(turned([[0.005, 0.016 - low], [0.007, 0.016 - low], [0.007, -high - 0.014]], 18), CHROME)
    .add(turned([[0.007, -high - 0.014], [0.006, -high - 0.013], [0.006, -high], [0.002, -high]], 18), { ...FINISH.turned, pitch: 0.0015 })
    .add(rod(0.0035, 0.0006 - low, 0.0012 - low, 12), DARK)
    .build();
};

const gland = () => {
  const [high, low] = [-DAMPER.gland[0], -DAMPER.gland[1]];
  return new Solid()
    .add(turned([[0.0072, low], [0.0178, low], [0.0184, low + 0.0006], [0.0184, low + 0.0032]], 24), FINISH.anodisedBlue)
    .add(turned([[0.0184, low + 0.0062], [0.0184, -DAMPER.body[0]], [0.0215, -DAMPER.body[0]], [0.0215, high - 0.001], [0.0205, high], [0.0112, high], [0.0098, high - 0.0015]], 24), FINISH.anodisedBlue)
    .add(tube(0.0187, 0.017, low + 0.0032, low + 0.0062, 24), FINISH.rubber)
    .add(turned([[0.0098, high - 0.0015], [0.009, high + 0.0012], [0.0071, high - 0.0004]], 20), FINISH.rubber)
    .add(tube(0.0074, 0.0071, low, high - 0.001, 18), FINISH.bronze)
    .build();
};

/** Three wide ports for compression, three for rebound, a band around it that slides in the body. */
const damperPiston = () => {
  const ports = Array.from({ length: 6 }, (_, i) => {
    const middle = i * 60;
    return [...arcOf(0.0145, [0, 0], middle - 17, middle + 17, 4), ...arcOf(0.0098, [0, 0], middle + 15, middle - 15, 3)];
  });
  return new Solid()
    .add(unfaceted(cut(circle(0.018, 32), 0.014, [circle(0.005, 14), ...ports], 0.0008), 0.018), FINISH.steel, place([0, 0, -DAMPER.piston]))
    .add(tube(0.0185, 0.0175, -0.0048 - DAMPER.piston, 0.0048 - DAMPER.piston, 28), NYLON)
    .build();
};

const shimStack = () => {
  const set = new Solid().add(turned([[0.0051, 0], [0.0152, 0]], 18), CHROME);
  [0.0152, 0.0152, 0.0134, 0.0116, 0.0098, 0.008].forEach((radius, i) => set.add(turned([[radius, 0.00034 * i], [radius, 0.00034 * i + 0.00026], [0.0051, 0.00034 * i + 0.00026]], 18), CHROME));
  return set.build();
};

const bumpRubber = () => new Solid()
  .add(lathe([[[0.0076, -0.07], [0.0096, -0.0695], [0.0112, -0.067], [0.0118, -0.064], [0.0112, -0.0612], [0.0104, -0.059], [0.0126, -0.0565], [0.0136, -0.053], [0.0126, -0.0497], [0.0116, -0.048], [0.0138, -0.0455], [0.0146, -0.042], [0.0146, -0.0395]]], 20), BUMPER)
  .add(turned([[0.0146, -0.0395], [0.0168, -0.0395], [0.0168, -0.0372], [0.0162, -0.036], [0.0076, -0.036], [0.0076, -0.07]], 20), FINISH.black)
  .build().translate(0, 0, -0.0021);

function lowerEye(length: number): BufferGeometry {
  const [top, end] = [-DAMPER.body[1], -length];
  const slim = length > 0.55;
  const waist = slim ? 0.0125 : 0.0118;
  return new Solid()
    .put(eye(new Solid(), FINISH.black, 0.0178).build(), place([0, 0, end]))
    .add(lathe([
      [[0.0092, end + 0.0128], [0.0104, end + 0.019], [waist, end + 0.028]], [[waist, end + 0.028], [waist, top - 0.026]],
      [[waist, top - 0.026], [0.0135, top - 0.018], [0.0172, top - 0.0112], [0.0205, top - 0.009]],
    ], 22), FINISH.black)
    .add(turned([[0.0205, top - 0.009], [0.0213, top - 0.0082], [0.0213, top - 0.0008], [0.0205, top], [0, top]], 24), FINISH.black)
    // Flats for the spanner.
    .add(cut(circle(waist * 1.19, 6), 0.012, [], 0.0008), FINISH.black, place([0, 0, end + 0.036]))
    .build();
}

/** Its own axis runs through the origin, the knob on top. */
function reservoir(): BufferGeometry {
  const [top, bottom] = [0.004, -0.136];
  const shell = new Solid()
    .add(turned([[0.0235, bottom + 0.016], [0.0245, bottom + 0.0165], [0.0245, top - 0.022], [0.0235, top - 0.0215]], 24), FINISH.gold)
    .add(turned([[0, bottom], [0.0225, bottom], [0.0245, bottom + 0.002], [0.0245, bottom + 0.0155], [0.0235, bottom + 0.016]], 24), FINISH.black)
    .add(turned([[0.0235, top - 0.0215], [0.0245, top - 0.021], [0.0245, top - 0.002], [0.0225, top], [0, top]], 24), FINISH.black)
    .add(turned([[0.0135, top], [0.0125, top + 0.003], [0, top + 0.003]], 18), FINISH.anodisedRed)
    // The valve for the gas.
    .add(rod(0.0035, 0, 0.007, 14), FINISH.bronze, place([-0.0185, 0, top]))
    .add(knurled(0.0045, 0.006), FINISH.plastic, place([-0.0185, 0, top + 0.0065]));
  for (const z of CLAMPS) {
    const ear = (side: number): Point[] => [[0.0262, side * 0.0061], [0.0395, side * 0.0061], [0.0395, side * 0.0042], [0.0243, side * 0.0042]];
    const band = [...ear(1).toReversed(), ...arcOf(0.0268, [0, 0], 16, 344, 26), ...ear(-1).slice(1), ...arcOf(0.0246, [0, 0], 350, 10, 26)];
    shell.add(unfaceted(cut(band, 0.014), 0.0268, 0.0246), FINISH.steel, place([0, 0, z]));
    shell.put(small(5, 18), place([0.0345, 0.0061, z], [-Math.PI / 2, 0, 0])).put(nut(5), place([0.0345, -0.0061, z], [Math.PI / 2, 0, 0]));
  }
  return shell.build();
}

/** Swivel fittings at both ends and a loop that follows the wheel. */
function reservoirHose(): BufferGeometry {
  const { x } = PORT;
  const [from, to]: Spot[] = [[x, 0, PORT.high], [DAMPER.reservoir, 0, -0.136]];
  const line: Spot[] = [plus(from, [0, 0, 0.026]), [x + 0.002, 0, PORT.high + 0.055], [x + 0.018, 0, PORT.high + 0.115], [DAMPER.reservoir + 0.001, 0, -0.205], plus(to, [0, 0, -0.026])];
  const result = new Solid().add(pipe(line, 0.0059, 32, 10), BRAID);
  for (const [at, up] of [[from, 1], [to, -1]] as const) {
    const axes = place(at, [up === 1 ? 0 : Math.PI, 0, 0]);
    result
      .add(cut(circle(0.0098, 6), 0.009, [], 0.0007), FINISH.anodisedBlue, axes.clone().multiply(place([0, 0, 0.0055])))
      .add(turned([[0.0076, 0.01], [0.0076, 0.0125], [0.0086, 0.013], [0.0086, 0.024], [0.0078, 0.0255], [0.0056, 0.0255]], 18), FINISH.anodisedRed, axes);
  }
  return result.build();
}

const knob = () => new Solid()
  .add(knurled(0.0098, 0.0075), FINISH.anodisedRed, place([0, 0, 0.0052]))
  .add(tube(0.0062, 0.001, 0, 0.0016, 16), FINISH.steel)
  .add(rod(0.0022, 0.0088, 0.0093, 6), DARK)
  .add(brick(0.0012, 0.006, 0.0008, 0.0002), FINISH.ceramic, place([0.0058, 0, 0.0091], [0, 0, Math.PI / 2]))
  .build();

// Anti-roll bars

const rollAway = (axle: number): Spot => [axle === 0 ? 0.8 : 0.5, 0, 0];

/** Where the tip of a blade meets the drop link: a blade away from the bar and a link away from the wishbone. */
function bladeTip(axle: number): Spot {
  const { x, z } = ROLL_BARS[axle];
  const [fx, , fz] = dropFoot(axle);
  const foot: Point = [HUBS[axle].x + fx, fz];
  const [dx, dz] = [foot[0] - x, foot[1] - z];
  const gap = Math.hypot(dx, dz);
  const along = (ROLL.blade ** 2 - ROLL.link ** 2 + gap ** 2) / (2 * gap);
  const aside = Math.sqrt(ROLL.blade ** 2 - along ** 2);
  // Of the two places it is the one behind the bar and above the line.
  const tips = [1, -1].map((k): Point => [x + (along * dx - k * aside * dz) / gap, z + (along * dz + k * aside * dx) / gap]);
  const [tx, tz] = tips[0][0] < tips[1][0] ? tips[0] : tips[1];
  return [tx, ROLL.arm, tz];
}

function rollBars(): Part[] {
  const group = "Anti-roll bars";
  const sides = CORNERS.map((c) => {
    const { x, z } = ROLL_BARS[c.axle];
    const foot = dropFoot(c.axle);
    const [tip, root]: Spot[] = [bladeTip(c.axle), [x, ROLL.arm, z]];
    const hand = ([px, py, pz]: Spot): Spot => [px, c.side * py, pz];
    return { c, root: hand(root), tip: hand(tip), foot: hand([HUBS[c.axle].x + foot[0], foot[1], foot[2]]), across: [0, c.side, 0] as Spot, away: rollAway(c.axle) };
  });
  const loose = (c: Corner, matrix: Matrix4, away: Spot): Place => ({ at: matrix, away: vector(away), out: FRONT_OUT });
  /** Forwards and backwards of the bar, in the order in which they come off. */
  const linkAway = ({ away, root, tip }: (typeof sides)[number], further: number): Spot => plus(away, unit(minus(tip, root)), further);
  const bolts = sides.flatMap((side) => [{ side, at: side.tip }, { side, at: side.foot }]);
  return [
    {
      group, name: "Anti-roll bar", spec: "25 mm spring steel tube, 1.02 m",
      job: "Twists when the car leans and passes load from the inner to the outer wheel. Nothing happens when both wheels rise.",
      shape: rollBar,
      places: ROLL_BARS.map(({ x, z }, axle) => ({ at: aim([x, 0, z], [0, 1, 0], [1, 0, 0]), away: vector(rollAway(axle)), out: FRONT_OUT })),
    },
    ...([-1, 1] as const).map((up): Part => ({
      group, name: up < 0 ? "Bearing block" : "Bearing cap", spec: "Aluminium with half a nylon bush",
      job: up < 0 ? "Carries the bar on the subframe and lets it twist freely." : "Closes the bearing from above. The same two bolts hold cap, block and bar on the car.",
      shape: () => bearingHalf(up),
      places: ROLL_BARS.flatMap(({ x, y, z }, axle) => [1, -1].map((side) => ({ at: CAR.put([x, side * y, z]), away: vector(plus(rollAway(axle), [0, 0, 0.045 * up])), out: FRONT_OUT }))),
    })),
    {
      group, name: "Blade holder", spec: "Steel, clamped on the splines of the bar",
      job: "Joins the blade to the bar. The blade can be turned in it and locked in five positions.",
      shape: bladeHolder,
      places: sides.map(({ c, root, tip, across, away }) => loose(c, aim(root, minus(tip, root), across), plus(away, c.way(0, 0.07, 0)))),
    },
    {
      group, name: "Roll bar blade", spec: "Titanium, 14 × 5 mm",
      job: "Flat it bends easily, on edge it hardly bends at all: a quick way to make one end of the car stiffer.",
      shape: blade,
      places: sides.map((side) => loose(side.c, aim(side.root, minus(side.tip, side.root), side.across), plus(linkAway(side, 0.07), side.c.way(0, 0.07, 0)))),
    },
    {
      group, name: "Drop link", spec: "M8 rod ends, 105 mm",
      job: "Carries the movement of the wishbone up to the blade.",
      shape: dropLink,
      places: sides.map((side) => loose(side.c, aim(side.foot, minus(side.tip, side.foot), side.across), plus(linkAway(side, 0.14), side.c.way(0, 0.07, 0)))),
    },
    {
      group, name: "Drop link bolt", spec: "M8 × 30, class 12.9",
      job: "Holds the drop link between two lugs, at the blade and at the wishbone.",
      shape: () => bolt(8, 30),
      places: bolts.map(({ side, at: spot }) => loose(side.c, aim(plus(spot, side.across, 0.0106), side.across, [0, 0, 1]), plus(linkAway(side, 0.14), side.c.way(0, 0.12, 0)))),
    },
    {
      group, name: "Drop link nut", spec: "M8, with nylon ring",
      job: "The nylon grips the thread, so the bolt needs no lock washer.",
      shape: () => new Solid().put(nut(8, FINISH.zinc)).add(tube(0.0056, 0.0038, 0.0063, 0.0076, 18), FINISH.anodisedBlue).build(),
      places: bolts.map(({ side, at: spot }) => loose(side.c, aim(plus(spot, side.across, -0.0106), side.c.way(0, -1, 0), [0, 0, 1]), plus(linkAway(side, 0.14), side.c.way(0, 0.03, 0)))),
    },
  ];
}

const splined = (radius: number, teeth: number, length: number, bevel = 0) =>
  cut(Array.from({ length: teeth * 4 }, (_, i) => circle(i % 4 < 2 ? radius : radius * 0.93, teeth * 4)[i]), length, [], bevel);

function rollBar(): BufferGeometry {
  const { half } = ROLL;
  const end = half + 0.0365;
  const bar = new Solid().add(turned([[0.0125, 0.014 - half], [0.0125, half - 0.014]], 22), SHAFT);
  for (const k of [1, -1]) {
    const axes = place([0, 0, 0], [k === 1 ? 0 : Math.PI, 0, 0]);
    bar.add(turned([[0.0125, half - 0.014], [0.0112, half - 0.012], [0.0112, half - 0.004]], 22), SHAFT, axes)
      .add(splined(0.0122, 30, end - half + 0.004), FINISH.turned, axes.clone().multiply(place([0, 0, (half + end) / 2 - 0.002])))
      .add(tube(0.0083, 0.0078, end - 0.0004, end + 0.0003, 18), FINISH.turned, axes).add(rod(0.0078, end - 0.0003, end + 0.0002, 24), DARK, axes);
  }
  // Collars that keep it from sliding sideways, on the inner side of the front and the rear bearing blocks.
  for (const y of [0.225, -0.225]) bar.add(cut(circle(0.0195, 24), 0.011, [], 0.001), FINISH.anodisedRed, place([0, 0, y])).put(small(4, 10), place([0.0165, 0.004, y], [-Math.PI / 2, 0, 0]));
  return bar.build();
}

/** The lower half with the foot, or the cap with its grease nipple; the joint lies in the middle of the bar. */
function bearingHalf(up: 1 | -1): BufferGeometry {
  const { below, along } = FEET.block;
  const [end, joint] = [along + 0.0125, 0.0002 * up];
  const bore = arcOf(0.0166, [0, joint], up > 0 ? 180 : 0, up > 0 ? 0 : -180, 14);
  const outline: Point[] = up > 0
    ? [[end, joint], [end, 0.008], [0.0245, 0.008], ...arcOf(0.0235, [0, 0], 20, 160, 14), [-0.0245, 0.008], [-end, 0.008], [-end, joint], ...bore]
    : [[-end, joint], [-end, -below], [end, -below], [end, joint], ...bore];
  const bush = [...arcOf(0.0166, [0, joint], up > 0 ? 0 : 180, up > 0 ? 180 : 360, 14), ...arcOf(0.0127, [0, joint], up > 0 ? 180 : 360, up > 0 ? 0 : 180, 14)];
  const half = new Solid().add(unfaceted(cut(outline, 0.024, [], 0.0008), 0.0235), BILLET, FACE).add(cut(bush, 0.0276), NYLON, FACE);
  if (up > 0) half.add(turned([[0.0035, 0], [0.0035, 0.004], [0.0022, 0.0065], [0.0016, 0.0065]], 12), FINISH.zinc, place([0, 0, 0.0232]));
  return half.build();
}

/** The blade points along z, the bar runs along x. */
function bladeHolder(): BufferGeometry {
  const body = carve(0, join(0.003,
    drum([-0.015, 0, 0], [0.015, 0, 0], 0.0195, 0.0015),
    drum([0, 0, 0.008], [0, 0, 0.041], 0.0125, 0.0015),
    box([0.03, 0.017, 0.02], 0.0015, [0, 0, -0.02]),
    box([0.013, 0.02, 0.016], 0.0015, [-0.0085, 0, 0.032])),
  drum([-0.03, 0, 0], [0.03, 0, 0], 0.0124, 0), drum([0, 0, 0], [0, 0, 0.06], 0.0076, 0),
  // Slots, so that it can be squeezed.
  box([0.05, 0.0022, 0.03], 0, [0, 0, -0.024]), box([0.03, 0.0018, 0.022], 0, [-0.012, 0, 0.036]));
  const result = new Solid().put(sculpt(body, { finish: SHAFT, cell: 0.0017, error: 0.0005 }));
  for (const x of [0.0085, -0.0085]) result.put(small(5, 18), place([x, 0.0085, -0.0235], [-Math.PI / 2, 0, 0]));
  return result.put(small(4, 18), place([-0.0105, 0.01, 0.033], [-Math.PI / 2, 0, 0])).build();
}

function blade(): BufferGeometry {
  const { blade: length } = ROLL;
  const titanium = { ...FINISH.titanium, rough: 0.3 };
  const flat = Array.from({ length: 24 }, (_, i): Point => {
    const [x, y] = rounded(2, 2, 0.5)[Math.floor(i / 6) * 5 + Math.min(4, i % 6)];
    return [x, y];
  });
  const ears = [1, -1].map((k) => cut(hull([...circle(0.0092, 24, [0, length]), [-0.0085, length - 0.016], [0.0085, length - 0.016]]), 0.004, [circle(0.0041, 14, [0, length])], 0.0005)
    .applyMatrix4(basis(Y, Z, X).setPosition(k * 0.0085, 0, 0)));
  return new Solid()
    .add(turned([[0, 0.0135], [0.0066, 0.0135], [0.0075, 0.0145], [0.0075, 0.043]], 18), titanium)
    .add(loft(flat, [[0.041, 0.0055, 0.0055], [0.048, 0.0045, 0.0072], [0.056, 0.0026, 0.0078], [0.072, 0.0025, 0.0074], [0.08, 0.005, 0.0078], [0.086, 0.0104, 0.0084]]), titanium)
    .add(brick(0.021, 0.0168, 0.004, 0.0006), titanium, place([0, 0, length - 0.0162]))
    .add(ears[0], titanium).add(ears[1], titanium)
    .build();
}

/** From the lower eye up. The eyes turn about x. */
function dropLink(): BufferGeometry {
  const { link: length } = ROLL;
  const result = new Solid();
  for (const up of [false, true]) {
    const axes = up ? place([0, 0, length], [Math.PI, 0, 0]) : new Matrix4();
    result
      .add(unfaceted(cut(circle(0.0118, 22), 0.0088, [circle(0.0072, 16)], 0.001), 0.0118), FINISH.steel, axes.clone().multiply(ACROSS))
      .add(lathe([arcOf(0.0082, [0, 0], -36, 36, 4)], 16), CHROME, axes.clone().multiply(ACROSS))
      .add(turned([[0.0041, -0.0062], [0.0062, -0.0062], [0.0066, -0.0046]], 16), FINISH.turned, axes.clone().multiply(ACROSS))
      .add(turned([[0.0066, 0.0046], [0.0062, 0.0062], [0.0041, 0.0062], [0.0041, -0.0062]], 16), FINISH.turned, axes.clone().multiply(ACROSS))
      .add(lathe([[[0.0062, 0.0094], [0.0052, 0.0125], [0.0042, 0.0155]]], 18), FINISH.steel, axes)
      .add(turned([[0.004, 0.0155], [0.004, 0.032]], 14), { ...FINISH.turned, pitch: 0.00125 }, axes)
      .put(nut(8, FINISH.zinc), axes.clone().multiply(place([0, 0, 0.021])));
  }
  return result
    .add(cut(circle(0.0076, 6), 0.012, [], 0.0006), FINISH.anodisedBlue, place([0, 0, length / 2 - 0.0118]))
    .add(turned([[0.0064, 0.046], [0.0064, length - 0.0275]], 16), FINISH.anodisedBlue)
    .add(turned([[0.0064, length - 0.0275], [0.004, length - 0.0275]], 16), FINISH.anodisedBlue)
    .build();
}

// Steering

const [WHEEL, FIREWALL, RACK_JOINT] = COLUMN;
const COLUMN_AWAY: Spot = [-0.1, 0, 0.95];

function steering(): Part[] {
  const group = "Steering";
  const one = (matrix: Matrix4, away: Spot): Place[] => [{ at: matrix, away: vector(away), out: FRONT_OUT }];
  const pinionAxis: Spot = [-Math.sin(PINION.lean), 0, Math.cos(PINION.lean)];
  const rackAway: Spot = [0, 0, RACK_AWAY];
  const [columnAxis, shaftAxis] = [unit(minus(FIREWALL, WHEEL)), unit(minus(RACK_JOINT, FIREWALL))];
  const inPlace = CAR.put([RACK.x, 0, RACK.z]);
  const front = CORNERS.filter((c) => c.axle === 0);
  const tie = (c: Corner) => aim(rackEnd(c), minus(armTip(c), rackEnd(c)));
  const tieLength = Math.hypot(...minus(armTip(front[0]), rackEnd(front[0])));

  // Each joint has two yokes. Their pins cross at right angles: one lies square to both shafts.
  const cross = (a: Spot, b: Spot): Spot => {
    const { x, y, z } = vector(a).cross(vector(b)).normalize();
    return [x, y, z];
  };
  const jointed = ([at, into, from]: readonly [Spot, Spot, Spot]) => {
    const first = cross(from, into);
    return { at, yokes: [aim(at, minus([0, 0, 0], from), first), aim(at, into, cross(into, first))], cross: aim(at, cross(first, cross(into, first)), first), ways: [minus([0, 0, 0], from), into] };
  };
  const joints = [jointed([FIREWALL, shaftAxis, columnAxis]), jointed([RACK_JOINT, minus([0, 0, 0], pinionAxis), shaftAxis])];
  return [
    {
      group, name: "Steering rack housing", spec: "Cast and milled aluminium",
      job: "Guides the rack across the car. The round bulge holds the ball nut of the electric assistance.", casing: true,
      shape: rackHousing, places: one(inPlace, rackAway),
    },
    {
      group, name: "Steering rack", spec: "22 mm bar, 9 mm per 60 degrees",
      job: "Slides to the side when the pinion turns and pulls the wheels with it.", inside: true,
      shape: rackBar, places: one(aim([RACK.x, 0, RACK.z], [0, 1, 0], [1, 0, 0]), plus(rackAway, [0, 0, -0.13])),
    },
    {
      group, name: "Pinion", spec: "9 teeth, on two needle bearings",
      job: "Turns the rotation of the steering wheel into the movement of the rack.", inside: true,
      shape: pinion, places: one(aim(RACK_JOINT, pinionAxis, [1, 0, 0]), plus(rackAway, pinionAxis, 0.12)),
    },
    {
      group, name: "Steering assist motor", spec: "Brushless, 12 V, 70 A",
      job: "Pushes the rack through a belt and a ball nut. Without it the driver would need 60 N at the rim.",
      shape: assistMotor, places: one(inPlace, plus(rackAway, [0, -0.16, 0])),
    },
    {
      group, name: "Rack boot", spec: "Thermoplastic, eight folds",
      job: "Keeps brake dust and stones off the ground surface of the rack.",
      shape: boot,
      places: front.map((c): Place => ({ at: aim([RACK.x, c.side * 0.316, RACK.z], minus(plus(rackEnd(c), unit(minus(armTip(c), rackEnd(c))), 0.05), [RACK.x, c.side * 0.316, RACK.z])), away: vector(c.way(0, 0.09, RACK_AWAY)), out: FRONT_OUT })),
    },
    {
      group, name: "Tie rod", spec: "Steel, with ball joint inside the boot",
      job: "Links the end of the rack to the steering arm of the upright.",
      shape: () => tieRod(tieLength), places: front.map((c): Place => ({ at: tie(c), away: vector(c.way(0, 0.2, RACK_AWAY)), out: FRONT_OUT })),
    },
    {
      group, name: "Steering shaft", spec: "Steel tube, splined at both ends",
      job: "Turns with the steering wheel, which clicks onto the splines at its end.",
      shape: steeringShaft, places: one(aim(WHEEL, columnAxis), COLUMN_AWAY),
    },
    {
      group, name: "Steering column", spec: "Carbon tube with aluminium ends",
      job: "Holds the shaft in two bearings and carries the sensor for the steering angle.",
      shape: columnTube, places: one(aim(WHEEL, columnAxis), plus(COLUMN_AWAY, [0, 0, 0.13])),
    },
    {
      group, name: "Intermediate shaft", spec: "Two splined halves",
      job: "Leads down past the pedals. In a crash its halves slide into each other instead of pushing the column at the driver.",
      shape: middleShaft, places: one(aim(FIREWALL, shaftAxis), jointAway(0.5)),
    },
    {
      group, name: "Universal joint yoke", spec: "Steel, with pinch bolt",
      job: "Two yokes and a cross let the steering turn around a corner.",
      shape: yoke, places: joints.flatMap(({ yokes, ways }, i) => yokes.flatMap((matrix, k) => one(matrix, plus(jointAway(i), ways[k], 0.045)))),
    },
    {
      group, name: "Universal joint cross", spec: "Needle bearings in four caps",
      job: "Its four pins carry one yoke each way.",
      shape: jointCross, places: joints.flatMap(({ cross: matrix }, i) => one(matrix, jointAway(i))),
    },
  ];
}
/** Taken apart, both joints and the shaft between them follow the column in a row. */
const jointAway = (i: number): Spot => plus(plus(COLUMN_AWAY, unit(minus(FIREWALL, WHEEL)), 0.075), unit(minus(RACK_JOINT, FIREWALL)), 0.18 * i);

function rackHousing(): BufferGeometry {
  const { below, along, y: feet } = FEET.rack;
  const [sin, cos] = [Math.sin(PINION.lean), Math.cos(PINION.lean)];
  const joint = minus(RACK_JOINT, [RACK.x, 0, RACK.z]);
  const down = (t: number): Spot => plus(joint, [-sin, 0, cos], t);
  const motor: Point = [-0.062, 0.012];
  const cased = (from: number, to: number, shrink: number) => moved(
    extrusion(hull([...circle(0.034 - shrink, 24), ...circle(0.03 - shrink, 32, motor)]), from, to, 0.003), basis(X, Z, back(Y)));
  const body = join(0.006,
    drum([0, -0.325, 0], [0, 0.325, 0], 0.0178, 0.002),
    drum([0, -0.325, 0], [0, -0.3, 0], 0.0198, 0.002), drum([0, 0.306, 0], [0, 0.325, 0], 0.0198, 0.002),
    cased(0.018, 0.06, 0),
    drum(down(-0.068), down(-0.033), 0.0178, 0.0015), drum(down(-0.0365), down(-0.031), 0.0215, 0.0015),
    // Behind the rack a spring presses it into the pinion.
    drum([-0.036, joint[1], 0], [0, joint[1], 0], 0.0165, 0.0015),
    ...[1, -1].flatMap((side) => [
      box([2 * along + 0.026, 0.026, 0.014], 0.003, [0, side * feet, 0.007 - below]),
      box([0.012, 0.007, 0.032], 0.002, [0.026, side * feet, -0.008]), box([0.012, 0.007, 0.032], 0.002, [-0.026, side * feet, -0.008]),
      bar([0, side * (feet - 0.07), 0.0175], [0, side * (feet + 0.06), 0.0175], 0.0022),
    ]));
  const milled = [
    drum([0, -0.4, 0], [0, 0.4, 0], 0.0142, 0),
    drum(down(-0.061), down(0), 0.0148, 0),
    drum([motor[0], -0.08, motor[1]], [motor[0], -0.028, motor[1]], 0.0135, 0),
    ...[1, -1].flatMap((side) => [1, -1].flatMap((k) => [
      drum([k * along, side * feet, -0.05], [k * along, side * feet, 0], 0.0053, 0),
      drum([k * along, side * feet, -0.012], [k * along, side * feet, 0.02], 0.0092, 0),
    ])),
  ];
  const casting = sculpt(carve(0, body, ...milled), { machined: milled.map((hole) => grown(hole, 0.0006)), cell: 0.0032, error: 0.0005 });
  const result = new Solid().put(casting)
    // Cover of the belt drive.
    .add(cut(hull([...circle(0.036, 30), ...circle(0.032, 32, motor)]), 0.007, [circle(0.0146, 24)], 0.0012), BILLET, basis(X, Z, back(Y)).setPosition(0, -0.0145, 0))
    .add(knurled(0.0118, 0.004), FINISH.steel, aim([-0.0372, joint[1], 0], [-1, 0, 0]))
    .add(rod(0.005, 0, 0.0004, 6), DARK, aim([-0.0392, joint[1], 0], [-1, 0, 0]))
    .add(turned([[0.0142, -0.0305], [0.0128, -0.0295], [0.0095, -0.031]], 20), FINISH.rubber, aim(joint, [-sin, 0, cos], [1, 0, 0]))
    .add(printed("EPS 02", 0.007, 0.0008), FINISH.milled, basis(vector([0, 1, 0]), back(X), Z).setPosition(0.0035, 0.06, 0.0174));
  for (const angle of [-60, -10, 40, 90]) result.put(small(4, 14), aim([0.0325 * Math.cos((angle * Math.PI) / 180), -0.011, 0.0325 * Math.sin((angle * Math.PI) / 180)], [0, 1, 0]));
  for (const angle of [120, 175, 230]) result.put(small(4, 14), aim([motor[0] + 0.0282 * Math.cos((angle * Math.PI) / 180), -0.011, motor[1] + 0.0282 * Math.sin((angle * Math.PI) / 180)], [0, 1, 0]));
  return result.build();
}

/** Along z, which runs to the left; the teeth look forwards to the pinion. */
function rackBar(): BufferGeometry {
  const y = RACK_JOINT[1];
  const [from, to] = [y - 0.062, y + 0.018];
  const pitch = 0.0062;
  const teeth: Point[] = Array.from({ length: Math.floor((to - from) / pitch) }, (_, i) => from + i * pitch)
    .flatMap((z): Point[] => [[z, 0.0055], [z + 0.0012, 0.0055], [z + 0.0026, 0.0094], [z + 0.0044, 0.0094], [z + 0.0058, 0.0055]]);
  const comb: Point[] = [[from, 0], [to, 0], [to, 0.0055], ...teeth.toReversed()];
  const end = RACK_END - 0.021;
  return new Solid()
    .add(turned([[0.0064, -end], [0.0104, -end], [0.011, 0.0006 - end], [0.011, -0.19]], 20), CHROME)
    // Under the assistance the bar is a ball screw.
    .add(turned([[0.011, -0.19], [0.011, 0.11]], 20), { ...FINISH.turned, pitch: 0.004 })
    .add(turned([[0.011, 0.11], [0.011, from]], 20), CHROME)
    .add(cut([...arcOf(0.011, [0, 0], 30, 330, 28)], to - from), CHROME, place([0, 0, (from + to) / 2]))
    .add(cut(comb, 0.0168), FINISH.steel, basis(Z, X, Y))
    .add(turned([[0.011, to], [0.011, end - 0.0006], [0.0104, end], [0.0064, end]], 20), CHROME)
    // The tie rods are screwed into its ends.
    .add(threadedHole(0.0064, 0.0145), THREAD, place([0, 0, -end])).add(threadedHole(0.0064, 0.0145), THREAD, place([0, 0, end], [Math.PI, 0, 0]))
    .build();
}

const pinion = () => {
  const [low, high] = PINION.gear;
  return new Solid()
    .add(splined(0.0078, 24, 0.0195), FINISH.turned, place([0, 0, -0.0215]))
    .add(turned([[0.0092, high + 0.0005], [0.0092, -0.031], [0.0078, -0.031]], 18), CHROME)
    .add(gear(9, 0.0092, high - low, 0.002), FINISH.steel, place([0, 0, (high + low) / 2]))
    .add(turned([[0, PINION.from], [0.0052, PINION.from], [0.006, PINION.from + 0.0008], [0.006, low]], 16), CHROME)
    .add(tube(0.0138, 0.0092, high + 0.0002, high + 0.0028, 18), FINISH.steel)
    .build();
};

/** Beside the rack, behind it. Its drawing starts from the middle of the rack. */
function assistMotor(): BufferGeometry {
  const axes = aim([-0.062, -0.06, 0.012], [0, -1, 0], [1, 0, 0]);
  const cable: Spot[] = [[-0.062, -0.155, 0.047], [-0.063, -0.158, 0.062], [-0.072, -0.14, 0.072], [-0.088, -0.09, 0.066], [-0.098, -0.05, 0.05]];
  const motor = new Solid()
    .add(turned([[0.0295, 0], [0.0295, 0.004], [0.0275, 0.0045], [0.0275, 0.062], [0.0285, 0.0625]], 24), FINISH.black, axes)
    .add(cut(rounded(0.064, 0.064, 0.012), 0.03, [], 0.0025), FINISH.cast, axes.clone().multiply(place([0, 0, 0.077])))
    .add(rod(0.0055, -0.016, 0, 16), FINISH.turned, axes)
    .add(gear(16, 0.0095, 0.012, 0.0055), FINISH.steel, axes.clone().multiply(place([0, 0, -0.0085])))
    // Cooling fins of the power stage.
    .add(brick(0.022, 0.018, 0.012, 0.0012), FINISH.plastic, CAR.put([-0.062, -0.135, 0.048]))
    .add(cut(rounded(0.026, 0.014, 0.003), 0.017, [], 0.0008), FINISH.plastic, CAR.put([-0.062, -0.146, 0.0545], [Math.PI / 2, 0, 0]))
    .add(brick(0.008, 0.006, 0.003, 0.0004), { ...FINISH.plastic, colour: "#c23a1e" }, CAR.put([-0.062, -0.144, 0.063]))
    .add(pipe(cable, 0.0042, 28, 10), FINISH.rubber);
  for (let i = -3; i <= 3; i++) motor.add(brick(0.0028, 0.05, 0.006, 0.0005), FINISH.cast, axes.clone().multiply(place([i * 0.0075, 0, 0.0945])));
  for (const x of [1, -1]) for (const y of [1, -1]) motor.put(small(4, 12), axes.clone().multiply(place([x * 0.0265, y * 0.0265, 0.092])));
  return motor.build();
}

/** Stands on the end of the housing. */
function boot(): BufferGeometry {
  const [end, folds] = [0.098, 8];
  const wave = Array.from({ length: folds * 3 + 1 }, (_, i): Point => {
    const share = i / (folds * 3);
    // Wide over the ball joint, narrow on the rod.
    const radius = 0.0212 - 0.0085 * Math.max(0, (share - 0.5) / 0.5);
    return [radius - 0.0016 + 0.0024 * Math.cos(2 * Math.PI * folds * share), 0.0135 + share * (end - 0.028)];
  });
  const clamp = (z: number, radius: number) => new Solid()
    .add(tube(radius, radius - 0.0008, z - 0.003, z + 0.003, 22), FINISH.steel)
    .add(brick(0.004, 0.0075, 0.005, 0.0006), FINISH.steel, place([radius + 0.0008, 0, z])).build();
  return new Solid()
    .add(turned([[0.0199, 0], [0.0212, 0], [0.0212, 0.0125], [wave[0][0], 0.0135]], 22), FINISH.rubber)
    .add(lathe([wave], 22), FINISH.rubber)
    .add(turned([
      wave[wave.length - 1], [0.0112, end - 0.0135], [0.0112, end], [0.0093, end], [0.0085, end - 0.0145], [0.0168, 0.049], [0.0168, 0.0145], [0.0199, 0.0125], [0.0199, 0],
    ], 20), FINISH.rubber)
    .put(clamp(0.0065, 0.0218)).put(clamp(end - 0.0065, 0.0118))
    .build();
}

/** From the ball in the rack end outwards. The ball sits in a cup that is screwed into the rack. */
function tieRod(length: number): BufferGeometry {
  return link(0.03, length - BUNG.face, false)
    .add(turned([[0.0062, -0.034], [0.0062, -0.021]], 18), { ...FINISH.steel, pitch: 0.0015 })
    .add(cut(circle(0.0138, 6), 0.009, [], 0.0008), FINISH.steel, place([0, 0, -0.0162]))
    .add(turned([[0.0134, -0.012], [0.0142, -0.011], [0.0142, 0.007], [0.0132, 0.009], [0.0098, 0.0095]], 20), FINISH.steel)
    .add(new SphereGeometry(0.0105, 22, 14), CHROME)
    .add(turned([[0.0055, 0.006], [0.0055, 0.03], [0.007, 0.036], [0.007, 0.05], [0.0092, 0.058], [0.0092, 0.0805]], 18), NICKEL)
    .build();
}

/** From the hub of the steering wheel forwards. */
function steeringShaft(): BufferGeometry {
  const length = Math.hypot(...minus(FIREWALL, WHEEL));
  return new Solid()
    // The quick release: the wheel is pushed onto the splines, two balls snap into the groove.
    .add(splined(0.0128, 28, 0.024, 0.0006), FINISH.turned, place([0, 0, 0.012]))
    .add(turned([[0.0106, 0.024], [0.0106, 0.029], [0.0165, 0.029], [0.0232, 0.031], [0.0232, 0.037], [0.0222, 0.038], [0.0135, 0.041], [0.0115, 0.046]], 24), FINISH.anodisedRed)
    .add(tube(0.0062, 0.006, -0.0003, 0.0002, 18), FINISH.turned).add(rod(0.006, -0.0002, 0.0001, 18), DARK)
    .add(turned([[0.0115, 0.046], [0.0115, length - 0.058], [0.0092, length - 0.054], [0.0092, length - 0.032]], 20), SHAFT)
    .add(splined(0.0088, 26, 0.0225), FINISH.turned, place([0, 0, length - 0.0225]))
    .build();
}

function columnTube(): BufferGeometry {
  const [from, to] = [0.085, 0.585];
  const column = new Solid().add(tube(0.0195, 0.0178, from + 0.02, to - 0.02, 24), FINISH.carbon);
  for (const [z, turn] of [[from, 0], [to, Math.PI]] as const) {
    column.add(turned([[0.0162, 0.004], [0.0225, 0.0005], [0.0238, 0], [0.0238, 0.013], [0.0215, 0.016], [0.0204, 0.028], [0.0162, 0.0285], [0.0162, 0.004]], 24), FINISH.black, place([0, 0, z], [turn, 0, 0]))
      .add(tube(0.0165, 0.0118, 0.002, 0.009, 22), FINISH.turned, place([0, 0, z], [turn, 0, 0]))
      .add(turned([[0.0126, 0.0015], [0.0152, 0.0015]], 22), FINISH.rubber, place([0, 0, z], [turn, 0, 0]));
  }
  // Saddles that hang it from the dashboard tube, and the steering angle sensor.
  for (const z of [0.18, 0.47]) {
    const outline: Point[] = [[0.0235, 0.03], ...arcOf(0.0255, [0, 0], 20, -200, 20), [-0.0235, 0.03], [-0.036, 0.03], [-0.036, 0.038], [0.036, 0.038], [0.036, 0.03]];
    column.add(unfaceted(cut(outline, 0.022, [circle(0.0196, 24)], 0.001), 0.0255, 0.0196), BILLET, place([0, 0, z], [0, 0, -Math.PI / 2]));
    for (const side of [1, -1]) column.put(bolt(5, 16), place([0.03, side * 0.0315, z], [0, -Math.PI / 2, 0]));
  }
  const cable: Spot[] = [[0.03, 0, 0.541], [0.042, 0, 0.536], [0.048, 0, 0.5], [0.04, 0, 0.44], [0.027, 0, 0.4], [0.0225, 0, 0.33], [0.0225, 0, 0.24]];
  column.add(cut(rounded(0.058, 0.056, 0.02), 0.014, [circle(0.0196, 24)], 0.0015), FINISH.plastic, place([0.003, 0, 0.541]))
    .add(pipe(cable, 0.0023, 36, 8), FINISH.rubber);
  for (const z of [0.38, 0.27]) column.add(tube(0.0212, 0.0196, z - 0.002, z + 0.002, 18), FINISH.plastic);
  return column.build();
}

function middleShaft(): BufferGeometry {
  const length = Math.hypot(...minus(RACK_JOINT, FIREWALL));
  const middle = length * 0.55;
  return new Solid()
    .add(splined(0.0088, 26, 0.0215), FINISH.turned, place([0, 0, 0.0225]))
    .add(turned([[0.0092, 0.033], [0.0125, 0.04], [0.0125, middle], [0.0136, middle + 0.002], [0.0136, middle + 0.017], [0.0126, middle + 0.018], [0.0094, middle + 0.018]], 20), SHAFT)
    .add(splined(0.0095, 26, length - 0.034 - middle - 0.016), FINISH.turned, place([0, 0, (length - 0.034 + middle + 0.016) / 2]))
    .add(splined(0.0088, 26, 0.0215), FINISH.turned, place([0, 0, length - 0.0225]))
    .build();
}

/** The cross is at the origin with one pin along x; the shaft goes in along z. */
function yoke(): BufferGeometry {
  const body = carve(0, join(0.002,
    ...[1, -1].flatMap((k) => [drum([k * 0.0095, 0, 0], [k * 0.0148, 0, 0], 0.0082, 0.001), moved(extrusion([[-0.0078, 0], [0.0078, 0], [0.0095, 0.018], [-0.0095, 0.018]], Math.min(k * 0.0095, k * 0.0142), Math.max(k * 0.0095, k * 0.0142), 0.001), PROFILE)]),
    drum([0, 0, 0.0145], [0, 0, 0.0288], 0.0135, 0.0015), box([0.016, 0.017, 0.0135], 0.0015, [0.0125, 0, 0.0215])),
  drum([0, 0, 0], [0, 0, 0.05], 0.0089, 0), drum([-0.03, 0, 0], [0.03, 0, 0], 0.0056, 0), box([0.03, 0.0017, 0.03], 0, [0.018, 0, 0.0285]));
  return new Solid().put(sculpt(body, { finish: FINISH.steel, cell: 0.0016, error: 0.0005 }))
    .put(small(5, 16), place([0.0158, 0.0085, 0.0218], [-Math.PI / 2, 0, 0]))
    .build();
}

const jointCross = () => {
  const result = new Solid().add(new SphereGeometry(0.0062, 14, 10), FINISH.steel);
  for (const turn of [0, 1, 2, 3]) {
    const axes = place([0, 0, 0], [0, Math.PI / 2, (turn * Math.PI) / 2]);
    result.add(turned([[0.0042, 0], [0.0042, 0.009]], 14), CHROME, axes)
      .add(turned([[0.0042, 0.009], [0.0055, 0.009], [0.0055, 0.0146], [0.005, 0.0152], [0, 0.0152]], 18), FINISH.turned, axes);
  }
  return result.build();
};
