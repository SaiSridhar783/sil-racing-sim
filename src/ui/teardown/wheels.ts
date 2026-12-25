// Four wheels with their slick tyres, laid open down to the steel cords.
// Shapes are drawn as seen from outside the car: z along the axle and away from the car, y away from the axle.

import { BufferAttribute, BufferGeometry, LatheGeometry, MathUtils, Matrix4, Vector2, Vector3 } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { MeshoptSimplifier } from "meshoptimizer/simplifier";
import { TYRES } from "../scene/wheel.ts";
import { HUB, HUBS } from "./fit.ts";
import type { Part, Place, System } from "./part.ts";
import { carve, drum, extrusion, type Field, join, meet, moved, sculpt, spun } from "./sculpt.ts";
import { circle, cut, FINISH, type Finish, lettering, pipe, place, type Point, rod, rounded, Solid, solid, type Spot, tube, turned } from "./shapes.ts";

// Corners of the car

export interface Corner {
  axle: 0 | 1;
  /** 1 = left, -1 = right. */
  side: 1 | -1;
}
export const CORNERS: readonly Corner[] = [{ axle: 0, side: 1 }, { axle: 0, side: -1 }, { axle: 1, side: 1 }, { axle: 1, side: -1 }];

/** Axes at a wheel whose y points away from the axle, `angle` degrees up from straight ahead. */
const axes = ({ side }: Corner, angle: number) =>
  new Matrix4()
    .makeBasis(new Vector3(-side, 0, 0), new Vector3(0, 0, 1), new Vector3(0, side, 0))
    .multiply(new Matrix4().makeRotationZ(side * MathUtils.degToRad(90 - angle)));

/** Places a shape `along` the way in which the angle grows, `up` from the axle and `out` from the wheel centre. Left and right mirror each other. */
export function put(corner: Corner, angle: number, [along, up, out]: Spot, [x, y, z]: Spot = [0, 0, 0]): Matrix4 {
  const hub = HUBS[corner.axle];
  const centre = new Matrix4().makeTranslation(hub.x, corner.side * hub.y, hub.z);
  return centre.multiply(axes(corner, angle)).multiply(place([corner.side * along, up, out], [x, corner.side * y, corner.side * z]));
}

export const way = (corner: Corner, angle: number, [along, up, out]: Spot) => new Vector3(corner.side * along, up, out).applyMatrix4(axes(corner, angle));

// Shapes that brakes and wheels share

function picked(shape: BufferGeometry, corners: readonly number[]): BufferGeometry {
  const result = new BufferGeometry();
  for (const [name, { itemSize, array }] of Object.entries(shape.attributes) as [string, BufferAttribute][]) {
    const values = new Float32Array(corners.length * itemSize);
    corners.forEach((from, to) => {
      for (let k = 0; k < itemSize; k++) values[to * itemSize + k] = array[from * itemSize + k];
    });
    result.setAttribute(name, new BufferAttribute(values, itemSize));
  }
  return result;
}

/** Keeps the triangles that pass. */
export function sift(shape: BufferGeometry, keep: (corners: readonly Vector3[]) => boolean): BufferGeometry {
  const spots = shape.getAttribute("position");
  const kept: number[] = [];
  for (let i = 0; i < spots.count; i += 3) if (keep([0, 1, 2].map((k) => new Vector3().fromBufferAttribute(spots, i + k)))) kept.push(i, i + 1, i + 2);
  return picked(shape, kept);
}

/** The part for the other side of the car: x turned round, and the corners of each triangle with it. */
export function otherHand(shape: BufferGeometry): BufferGeometry {
  const other = picked(shape, Array.from({ length: shape.getAttribute("position").count }, (_, i) => i + [0, 1, -1][i % 3]));
  for (const name of ["position", "normal", "tangent"]) {
    const attribute = other.getAttribute(name);
    for (let i = 0; i < attribute.count; i++) attribute.setX(i, -attribute.getX(i));
  }
  return other;
}

/** The same surface in fewer triangles: `error` is how far it may move, `care` how much a change of light counts. */
export function lighter(shape: BufferGeometry, error: number, care: number): BufferGeometry {
  const [spots, normals] = [shape.getAttribute("position"), shape.getAttribute("normal")];
  const [points, light, first]: [number[], number[], number[]] = [[], [], []];
  const known = new Map<string, number>();
  const corners = Uint32Array.from({ length: spots.count }, (_, i) => {
    const numbers = [spots, normals].flatMap((from) => [0, 1, 2].map((k) => from.getComponent(i, k)));
    const key = [...numbers.map((v, k) => Math.round(v * (k < 3 ? 1e6 : 200))), shape.hasAttribute("color") ? shape.getAttribute("color").getX(i) : 0].join();
    let point = known.get(key);
    if (point === undefined) {
      known.set(key, (point = first.length));
      first.push(i);
      points.push(...numbers.slice(0, 3));
      light.push(...numbers.slice(3));
    }
    return point;
  });
  const weights = [care, care, care];
  const [kept] = MeshoptSimplifier.simplifyWithAttributes(corners, new Float32Array(points), 3, new Float32Array(light), 3, weights, null, 0, error, ["ErrorAbsolute"]);
  return picked(shape, Array.from(kept, (point) => first[point]));
}

/** A flat-sided skin over a grid of points; from its front, rows run up and columns to the right. */
export function sheet(columns: number, rows: number, at: (column: number, row: number) => Spot): BufferGeometry {
  const corners: number[] = [];
  for (let column = 0; column < columns; column++) {
    for (let row = 0; row < rows; row++) {
      const [a, b, c, d] = [at(column, row), at(column + 1, row), at(column + 1, row + 1), at(column, row + 1)];
      corners.push(...a, ...b, ...c, ...a, ...c, ...d);
    }
  }
  const shape = new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array(corners), 3));
  shape.computeVertexNormals();
  return shape;
}

export const polar = (radius: number, angle: number, z: number): Spot => [radius * Math.cos(angle), radius * Math.sin(angle), z];

/** Like turned(), but the profile is one smooth curve. */
export const smooth = (profile: readonly Point[], segments: number) =>
  new LatheGeometry(profile.map(([radius, z]) => new Vector2(radius, z)), segments).rotateX(Math.PI / 2);

/** Only the faces of the letters: printed, not cast. */
export const printed = (text: string, height: number, proud: number) =>
  lighter(sift(lettering(text, height, proud), (corners) => corners.every(({ z }) => z > 0)), Math.max(height / 70, 0.00016), 0);

/** Letters that follow a circle, read from outside, with the middle at the top. `surface` is the height of the face they stand on. */
export function wrapped(text: string, height: number, radius: number, surface: (radius: number) => number, proud: number): BufferGeometry {
  const letters = printed(text, height, proud);
  const [at, normal] = [letters.getAttribute("position"), letters.getAttribute("normal")];
  const middle = ((5.6 * text.length - 1.6) * height) / 12;
  for (let i = 0; i < at.count; i++) {
    const [turn, reach] = [(middle - at.getX(i)) / (radius + height / 2), radius + at.getY(i)];
    at.setXYZ(i, ...polar(reach, Math.PI / 2 + turn, surface(reach) + at.getZ(i)));
    const [x, y] = [normal.getX(i), normal.getY(i)];
    normal.setXY(i, x * Math.cos(turn) - y * Math.sin(turn), x * Math.sin(turn) + y * Math.cos(turn));
  }
  return letters;
}

/** The same numbers in every run. */
export const chance = (seed: number) => {
  const wave = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return wave - Math.floor(wave);
};

export const spin = (angle: number) => new Matrix4().makeRotationZ(angle);

/** Plates are cut with flat walls. This shades the ones at these radii as if they were turned, without corners. */
export function unfaceted(shape: BufferGeometry, ...radii: readonly number[]): BufferGeometry {
  const [at, normal] = [shape.getAttribute("position"), shape.getAttribute("normal")];
  for (let i = 0; i < at.count; i++) {
    const [x, y, radius] = [at.getX(i), at.getY(i), Math.hypot(at.getX(i), at.getY(i))];
    if (Math.abs(normal.getZ(i)) > 0.1 || !radii.some((r) => Math.abs(r - radius) < 1e-5)) continue;
    const sign = Math.sign(x * normal.getX(i) + y * normal.getY(i));
    normal.setXYZ(i, (sign * x) / radius, (sign * y) / radius, 0);
  }
  return shape;
}

/** Makes a shape the first time it is asked for: left and right parts are cut from the same one. */
export function once<Key>(make: (key: Key) => BufferGeometry): (key: Key) => BufferGeometry {
  const made = new Map<Key, BufferGeometry>();
  return (key) => {
    if (!made.has(key)) made.set(key, make(key));
    return made.get(key) as BufferGeometry;
  };
}

// The rim

const PAINT: Finish = { colour: "#26282c", metal: 0.75, rough: 0.36, skin: "plain" };
const POLISHED: Finish = { colour: "#d9dcdf", metal: 1, rough: 0.12, skin: "turned" };
const BARE: Finish = { colour: "#8f9296", metal: 1, rough: 0.36, skin: "milled" };
const RUBBER: Finish = { colour: "#0f0f10", metal: 0, rough: 0.86, skin: "rubber" };

/** Radii of the rim, 18 inches across the seats of the tyre. */
const RIM = { seat: 0.2286, flange: 0.2462, barrel: 0.2255, inside: 0.2215, well: 0.2146 } as const;
/** Middle of the well, seen from the wheel centre. Further out the caliper needs the room. */
const WELL = -0.097;
/** Half the distance between the flanges. */
const seatOf = (axle: 0 | 1) => TYRES[axle].width / 2 - 0.011;
const PAIRS = 10;
/** Sides of everything as large as a tyre. */
const ROUND = 80;

function wheel(axle: 0 | 1): BufferGeometry {
  const rim = seatOf(axle);
  const deeper = rim - seatOf(0);
  const front = rim - 0.005;
  const { seat, flange, barrel, inside, well } = RIM;
  const shape = new Solid();

  // One tenth: a pair of spokes with its share of the centre and of the rim. Half of it is cast and mirrored, so that neighbours fit without a crack.
  const centre = spun([
    [0.0437, 0.045], [0.0825, 0.045], [0.0835, 0.047], [0.082, 0.062], [0.0745, 0.08], [0.0715, 0.083], [0.0612, 0.083], [0.0605, 0.0808], [0.0437, 0.064],
  ]);
  const ring = spun([[inside, 0.078], [barrel - 0.0013, 0.078], [barrel - 0.0013, front - 0.002], [inside - 0.0002, front - 0.002], [inside - 0.0008, front - 0.007]]);
  const line = (points: readonly Point[]) => points.map(([r, z]): Point => [r, z + deeper * MathUtils.clamp((r - 0.145) / 0.08, 0, 1)]);
  const face = line([[0.07, 0.0815], [0.09, 0.0855], [0.115, 0.0925], [0.145, 0.1025], [0.175, 0.1135], [0.205, 0.1245], [0.2245, 0.131]]);
  const back = line([[0.2245, 0.0965], [0.205, 0.0945], [0.175, 0.0905], [0.145, 0.0835], [0.118, 0.0755], [0.1, 0.0655], [0.086, 0.0525], [0.078, 0.047]]);
  // It stays clear of the rounded edges and of the foot of the spoke: where they meet, the metal would run out to nothing.
  const pocket = line([
    [0.124, 0.0885], [0.128, 0.0905], [0.145, 0.0963], [0.175, 0.1073], [0.196, 0.1149], [0.2005, 0.1125], [0.2005, 0.1032], [0.197, 0.1], [0.175, 0.0967], [0.145, 0.0897], [0.128, 0.0848], [0.124, 0.0862],
  ]);
  const spokes: Field[] = [];
  const pockets: Field[] = [];
  for (const side of [-1, 1]) {
    const along = new Vector3(side * 0.075, 1, 0).normalize();
    const up = new Vector3(0, 0, 1);
    const at = new Matrix4().makeBasis(along, up, along.clone().cross(up)).setPosition(side * 0.0036, 0, 0);
    spokes.push(moved(extrusion([...face, ...back], -0.0054, 0.0054, 0.0024), at));
    for (const [from, to] of [[-0.02, -0.0026], [0.0026, 0.02]]) pockets.push(moved(extrusion(pocket, from, to, 0.0005), at));
  }
  const seam = Math.PI / PAIRS;
  const slope = Math.tan(seam + 2e-4);
  const wedge = extrusion([[0, 0], [0.4 * slope, 0.4], [0, 0.4]], 0, 0.2, 0);
  const relief = [-1, 1].map((side) => {
    const [x, y] = [side * 0.0705 * Math.sin(seam), 0.0705 * Math.cos(seam)];
    return drum([x, y, 0.03], [x, y, 0.06], 0.0062);
  });
  const pin = drum([0, HUB.pins.circle, 0.03], [0, HUB.pins.circle, 0.069], HUB.pins.radius + 0.0003, 0.0003);
  const bore = spun([[0, 0], [0.0437, 0], [0.0437, 0.064], [0.0605, 0.0808], [0, 0.0808]]);
  const body = carve(0, carve(0.0026, join(0.007, centre, ring, ...spokes), ...relief), pin, bore, ...pockets);
  // Bare where it touches the bell, the pins, the hub and the nut.
  const machined = [
    spun([[0, 0.03], [0.0832, 0.03], [0.0832, 0.0452], [0.0445, 0.0452], [0.0439, 0.0643], [0.0608, 0.0812], [0, 0.0812]]),
    drum([0, HUB.pins.circle, 0.03], [0, HUB.pins.circle, 0.07], HUB.pins.radius + 0.0006, 0),
  ];
  /** Where the piece meets its neighbours, and the back of the ring, which lies against the barrel. */
  const joints = [
    ({ x }: Vector3) => Math.abs(x) < 2e-5, ({ x, y }: Vector3) => Math.abs(x - y * slope) < 2e-5, ({ x, y }: Vector3) => Math.hypot(x, y) > barrel - 0.0016,
  ];
  const half = sift(sculpt(meet(body, wedge), { finish: PAINT, machined, cut: BARE, cell: 0.0028, error: 0.0006 }), (corners) => !joints.some((on) => corners.every(on)));
  const tenth = new Solid().put(half).put(otherHand(half)).build();
  for (let i = 0; i < PAIRS; i++) shape.put(tenth, spin(2 * seam * i));

  // The barrel as the tyre sees it: flange, seat, hump, well, hump, seat, flange.
  shape.add(turned([
    [flange - 0.0015, -rim - 0.0062], [flange, -rim - 0.0045], [flange, -rim - 0.001], [flange - 0.001, -rim], [seat + 0.003, -rim], [seat + 0.0005, -rim + 0.0025],
    [seat - 0.0008, -rim + 0.022], [seat + 0.0012, -rim + 0.0255], [seat - 0.0002, -rim + 0.0285], [well, WELL - 0.0092], [well, WELL + 0.0092],
    [barrel, WELL + 0.0225], [barrel, rim - 0.031], [seat + 0.0012, rim - 0.0265], [seat - 0.0008, rim - 0.023], [seat + 0.0005, rim - 0.0025], [seat + 0.003, rim],
    [flange - 0.001, rim],
  ], ROUND), PAINT);
  shape.add(turned([
    [inside, 0.078], [inside, WELL + 0.0245], [well - 0.004, WELL + 0.011], [well - 0.004, WELL - 0.011], [inside, -rim + 0.024], [inside + 0.001, -rim + 0.004],
    [flange - 0.0015, -rim - 0.0062],
  ], ROUND), PAINT);
  // The lip is left bare and polished.
  shape.add(turned([[flange - 0.001, rim], [flange, rim + 0.001], [flange, rim + 0.0045]], ROUND), POLISHED);
  shape.add(smooth([
    [flange, rim + 0.0045], [flange - 0.0012, rim + 0.0065], [flange - 0.0035, rim + 0.0064], [0.236, rim + 0.0025], [0.2285, front + 0.0012], [inside - 0.001, front - 0.0003],
  ], ROUND), POLISHED);
  shape.add(turned([[inside - 0.001, front - 0.0003], [inside - 0.001, front - 0.002], [barrel, front - 0.002]], ROUND), POLISHED);
  shape.add(wrapped(axle === 0 ? "18X11 MG" : "18X11.5 MG", 0.0046, 0.0647, () => 0.0829, 0.0005), POLISHED, spin(-Math.PI / 2));
  return shape.build();
}

// The nut in the middle

function centreNut(finish: Finish, letter: string): BufferGeometry {
  const { radius } = HUB.thread;
  const shape = new Solid();
  // The cone centres the wheel and is left bare: paint would let the nut work loose.
  shape.add(turned([[radius, 0.0642], [0.0432, 0.0642], [0.0438, 0.0648], [0.0602, 0.0812]], 60), { ...FINISH.turned, rough: 0.3 });
  shape.add(turned([[0.0602, 0.0812], [0.0614, 0.0822], [0.0614, 0.0862], [0.0604, 0.0874], [0.05, 0.0874]], 60), finish);
  shape.add(cut(circle(0.0578, 6), 0.0185, [circle(radius + 0.0005, 48)], 0.0011), finish, place([0, 0, 0.0964]));
  const crown = Array.from({ length: 6 }, (_, i) => {
    const middle = (i * Math.PI) / 3;
    const arc = (r: number, gap: number, steps: number) => Array.from({ length: steps + 1 }, (_, k): Point => {
      const [x, y] = polar(r, middle + (Math.PI / 6 - gap / r) * ((2 * k) / steps - 1), 0);
      return [x, y];
    });
    return cut([...arc(0.0492, 0.0048, 7), ...arc(radius + 0.0014, 0.0048, 7).reverse()], 0.0058, [], 0.0008);
  });
  for (const tooth of crown) shape.add(tooth, finish, place([0, 0, 0.1084]));
  shape.add(turned([[radius, 0.1055], [radius, 0.0642]], 48), { ...FINISH.turned, pitch: 0.003 });
  for (const turn of [0, 1, 2]) shape.add(wrapped(letter, 0.0058, 0.0409, () => 0.1113, 0.0003), FINISH.ceramic, spin(((4 * turn + 1) * Math.PI) / 6));
  return shape.build();
}

/** A wire ring in the mouth of the nut. Its two ends reach out through a slot, so that hub and nut cannot part. */
function nutClip(): BufferGeometry {
  const arc = Array.from({ length: 19 }, (_, i) => polar(0.0362, Math.PI / 2 + 0.16 + (i * (2 * Math.PI - 0.32)) / 18, 0));
  const ends = (side: number): Spot[] => [[side * 0.0032, 0.054, 0.0005], [side * 0.003, 0.0478, 0]];
  return solid(pipe([...ends(-1), ...arc, ...ends(1).reverse()], 0.0011, 50, 5), FINISH.turned);
}

// Valve, pressure sensor, weights. The valve points at the axle: z = 0 on the outside of the barrel.

const valveStem = () =>
  new Solid()
    .add(turned([[0, -0.0036], [0.0066, -0.0036], [0.0072, -0.003], [0.0072, -0.0008], [0.0066, 0], [0.004, 0], [0.004, 0.0125]], 20), FINISH.turned)
    .add(turned([[0.004, 0.0125], [0.004, 0.026]], 16), { ...FINISH.turned, pitch: 0.0008 })
    .add(turned([[0.004, 0.026], [0.0036, 0.0265], [0.0027, 0.0265], [0.0027, 0.017], [0, 0.017]], 16), FINISH.turned)
    .build();

const valveNut = () =>
  new Solid()
    .add(cut(circle(0.0068, 6), 0.0045, [circle(0.004, 14)], 0.0004), FINISH.anodisedRed, place([0, 0, 0.0068]))
    .add(tube(0.0072, 0.004, 0.004, 0.0046, 18), FINISH.anodisedRed)
    .build();

const valveCore = () =>
  new Solid()
    .add(turned([[0, 0], [0.0011, 0], [0.0016, 0.0012], [0.0016, 0.006], [0.0024, 0.0068], [0.0024, 0.0135], [0.0008, 0.0135], [0.0008, 0.018], [0, 0.018]], 10), FINISH.bronze)
    .add(tube(0.0025, 0.0016, 0.0035, 0.0055, 10), RUBBER)
    .build();

const valveCap = () =>
  new Solid()
    .add(cut(Array.from({ length: 36 }, (_, i) => circle(i % 2 ? 0.0053 : 0.0058, 36)[i]), 0.0085, [circle(0.004, 14)]), FINISH.anodisedBlue, place([0, 0, 0.0043]))
    .add(turned([[0.0055, 0.0084], [0.0048, 0.0098], [0, 0.0098]], 18), FINISH.anodisedBlue)
    .build();

/** An O-ring. */
export const ringOf = (radius: number, wire: number, sides: number, segments: number) =>
  smooth([...circle(wire, sides, [radius, 0]), [radius + wire, 0]], segments);

const valveSeal = () => solid(ringOf(0.0052, 0.0009, 6, 16), RUBBER);

/** Lies on the bottom of the well; y points away from the axle. */
function pressureSensor(): BufferGeometry {
  const { well } = RIM;
  const onTop: Spot = [-Math.PI / 2, 0, 0];
  const digits = printed("433", 0.0055, 0.0003).translate(-0.0068, -0.0028, 0);
  return new Solid()
    .add(cut(rounded(0.046, 0.0125, 0.003, [0, well + 0.0075]), 0.0165, [], 0.0012), FINISH.plastic)
    .add(cut(rounded(0.03, 0.0016, 0.0007, [0, well + 0.0142]), 0.0115, [], 0.0003), { ...FINISH.plastic, colour: "#c9ccd0" })
    .add(digits, FINISH.black, place([0, well + 0.015, 0], onTop))
    .add(tube(0.0032, 0.0012, 0, 0.0009, 12), FINISH.bronze, place([0.0188, well + 0.0137, 0], onTop))
    .build();
}

function sensorStrap(): BufferGeometry {
  const height = -RIM.well - 0.005;
  return new Solid()
    .add(tube(RIM.well + 0.0009, RIM.well + 0.0002, -0.005, 0.005, 60), FINISH.steel)
    // The worm drive that pulls it tight, opposite the sensor.
    .add(cut(rounded(0.014, 0.0085, 0.002), 0.012, [], 0.0008), FINISH.steel, place([0, height, 0]))
    .add(rod(0.0036, -0.012, 0.009, 12), { ...FINISH.steel, pitch: 0.0015 }, place([0, height, 0], [0, Math.PI / 2, 0]))
    .add(cut(circle(0.0045, 6), 0.0045, [], 0.0004), FINISH.steel, place([0.0112, height, 0], [0, Math.PI / 2, 0]))
    .build();
}

/** Seven blocks on one strip of tape, stuck to the inside of the barrel. */
function balanceWeight(): BufferGeometry {
  const shape = new Solid();
  const plate = (long: number, thick: number): Point[] => [[long, 0], [long, thick], [-long, thick], [-long, 0]];
  for (let i = -3; i <= 3; i++) {
    const on = (up: number) => spin(i * 0.0725).multiply(place([0, RIM.inside - up, 0]));
    shape.add(cut(plate(0.0074, 0.0026), 0.0125, [], 0.0005), FINISH.zinc, on(0.0035));
    shape.add(cut(plate(0.0081, 0.0008), 0.0133), { ...FINISH.rubber, colour: "#3a0d0f" }, on(0.0009));
  }
  return shape.build();
}

// Tyres. Every layer is a shell around the axle.

const TREAD_DEPTH = 0.0085;

/** The stripe that tells the compound: from here to there on the way from rim to tread. */
const STRIPED = [0.612, 0.662] as const;

/** Outside of the sidewall as (radius, z), from the rim to the tread. */
function flank(axle: 0 | 1): Point[] {
  const { radius, width } = TYRES[axle];
  const [half, wide] = [seatOf(axle), width / 2];
  const up = (share: number) => RIM.flange + share * (radius - RIM.flange);
  return [
    [RIM.seat + 0.0012, half - 0.021], [RIM.seat + 0.0008, half - 0.0032], [RIM.seat + 0.0034, half - 0.0004], [RIM.flange - 0.001, half - 0.0003], [RIM.flange + 0.0012, half + 0.002],
    [up(0.04), wide - 0.0036], [up(0.1), wide - 0.001], [up(0.17), wide], [up(STRIPED[0]), wide - 0.005], [up(STRIPED[1]), wide - 0.0074],
    [up(0.8), wide - 0.0165],
  ];
}

/** Height of the sidewall at a radius. */
function flankAt(axle: 0 | 1): (radius: number) => number {
  const line = flank(axle).slice(3);
  return (radius) => {
    const i = MathUtils.clamp(line.findIndex(([r]) => r > radius), 1, line.length - 1);
    const [[r0, z0], [r1, z1]] = [line[i - 1], line[i]];
    return z0 + ((z1 - z0) * (radius - r0)) / (r1 - r0);
  };
}

const PRINT: Finish = { colour: "#e4dfcf", metal: 0, rough: 0.7, skin: "rubber" };
const STRIPE: Finish = { ...PRINT, colour: "#d6a312" };

function sidewall(axle: 0 | 1): BufferGeometry {
  const outside = flank(axle).reverse();
  const inside = flank(axle).map(([r, z], i): Point => (i < 4 ? [r + 0.0015, z - 0.005] : [r - 0.0016, z - 0.0042])).filter((_, i) => [0, 1, 3, 6, 8, 11, 12].includes(i));
  const height = flankAt(axle);
  const up = (share: number) => RIM.flange + share * (TYRES[axle].radius - RIM.flange);
  const skin = smooth(outside, ROUND).toNonIndexed();
  const stripe = (corners: readonly Vector3[]) => corners.every(({ x, y }) => Math.hypot(x, y) > up(STRIPED[0]) - 1e-5 && Math.hypot(x, y) < up(STRIPED[1]) + 1e-5);
  const shape = new Solid().add(sift(skin, (corners) => !stripe(corners)), RUBBER).add(sift(skin, stripe), STRIPE);
  shape.add(turned([outside[outside.length - 1], inside[0]], ROUND / 2), RUBBER).add(smooth(inside, ROUND / 2), RUBBER).add(turned([inside[inside.length - 1], outside[0]], ROUND / 2), RUBBER);
  // Ribs that show whether the tyre sits evenly on the rim.
  for (const share of [0.09, 0.74]) {
    const [r, z] = [up(share), height(up(share))];
    shape.add(smooth([[r + 0.0014, z - 0.0007], [r, z + 0.0011], [r - 0.0014, z - 0.0002]], ROUND), RUBBER);
  }
  const word = (text: string, size: number, share: number, turn: number) =>
    shape.add(wrapped(text, size, up(share), height, 0.0006), PRINT, spin(MathUtils.degToRad(turn)));
  word("TARVOS", 0.031, 0.2, 0);
  word("TARVOS", 0.031, 0.2, 180);
  word(axle === 0 ? "300/680-18" : "310/710-18", 0.0145, 0.3, 90);
  word("SLICK S9", 0.0145, 0.3, -90);
  // Small print is only moulded, black on black.
  const mould = (text: string, share: number, turn: number) =>
    shape.add(wrapped(text, 0.0068, up(share), height, 0.0009), { ...RUBBER, colour: "#333335", rough: 0.6 }, spin(MathUtils.degToRad(turn)));
  mould("RACING ONLY - TUBELESS", 0.13, 45);
  mould("MAX 7.5 KN  2.4 BAR", 0.13, -45);
  mould(axle === 0 ? "W26 1147 F" : "W26 1152 R", 0.13, 180);
  // Dots of the tyre maker at the lightest and at the highest place; one of them goes next to the valve.
  for (const [turn, colour] of [[108, STRIPE.colour], [72, "#b3261c"]] as const) {
    shape.add(cut(circle(0.0032, 14), 0.0008), { ...PRINT, colour }, spin(MathUtils.degToRad(turn)).multiply(place([up(0.54), 0, height(up(0.54))])));
  }
  // Rubber that escaped through the vents of the mould.
  const r = up(0.78);
  for (let i = 0; i < 30; i++) {
    const hair = turned([[0.0005, 0], [0.0003, 0.0022 + 0.0016 * chance(i)]], 4);
    shape.add(hair, RUBBER, spin((i * Math.PI) / 15 + 0.03).multiply(place([r, 0, height(r) - 0.0002], [0, 0.5, 0])));
  }
  return shape.build();
}

/** Radius of the tread at a distance from its middle. */
const crown = (axle: 0 | 1, z: number) => TYRES[axle].radius - 0.0024 * (z / (0.4 * TYRES[axle].width)) ** 4;

/** A low pyramid over an uneven outline: rubber that sticks to the tread. */
function scrap(outline: readonly Point[], height: number): BufferGeometry {
  const sides = outline.flatMap(([x, y], i) => [x, y, 0, ...outline[(i + 1) % outline.length], 0, 0, 0, height]);
  const foot = outline.slice(2).flatMap(([x, y], i) => [...outline[0], 0, x, y, 0, ...outline[i + 1], 0]);
  const spots = [...sides, ...foot];
  const shape = new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array(spots), 3));
  shape.computeVertexNormals();
  return shape;
}

function tread(axle: 0 | 1): BufferGeometry {
  const [edgeRadius, edge] = flank(axle).slice(-1)[0];
  const flat = 0.39 * TYRES[axle].width;
  const top = crown(axle, flat);
  const bend = 1.12;
  const shoulder = [0.2, 0.42, 0.64, 0.84, 1].map((share): Point => [
    top - (top - edgeRadius) * ((1 - Math.cos(share * bend)) / (1 - Math.cos(bend))), flat + ((edge - flat) * Math.sin(share * bend)) / Math.sin(bend),
  ]);
  const middle = [-1, -0.8, -0.5, 0, 0.5, 0.8, 1].map((share): Point => [crown(axle, share * flat), share * flat]);
  const outside = [...shoulder.map(([r, z]): Point => [r, -z]).reverse(), ...middle, ...shoulder];
  const base = TYRES[axle].radius - TREAD_DEPTH;
  const under: Point[] = [
    [edgeRadius - 0.0006, edge - 0.004], [base, flat - 0.004], [base, 0.004 - flat], [edgeRadius - 0.0006, 0.004 - edge],
  ];
  const shape = new Solid().add(smooth(outside, ROUND), RUBBER).add(smooth(under, 48), RUBBER);
  shape.add(turned([outside[outside.length - 1], under[0]], 48), RUBBER).add(turned([under[3], outside[0]], 48), RUBBER);
  const onTread = (angle: number, z: number) => spin(angle).multiply(place([crown(axle, z) - 0.0001, 0, z], [0, Math.PI / 2, 0]));
  // Grain: where the rubber slid sideways it has rolled up into low waves, close together along both shoulders.
  for (let i = 0; i < 160; i++) {
    const [a, b, c, d] = [0, 1, 2, 3].map((k) => chance(4 * i + k + 0.5));
    const [long, wide] = [0.003 + 0.008 * c * c, 0.0006 + 0.0005 * d];
    const z = (i % 2 ? -1 : 1) * flat * (0.93 - 0.34 * a * a);
    const wave = scrap([[-long, 0], [-0.3 * long, -wide], [long, 0.3 * wide], [0.2 * long, wide]], 0.0004);
    shape.add(wave, { ...RUBBER, colour: b > 0.5 ? "#141415" : "#111112" }, onTread(((i >> 1) * 2 * Math.PI) / 80 + 0.05 * b, z).multiply(spin(0.35 * (d - 0.5))));
  }
  // Pick-up: scraps of hot rubber from the track, rolled flat and stretched the way the wheel turns.
  for (let i = 0; i < 120; i++) {
    const [a, b, c, d] = [0, 1, 2, 3].map((k) => chance(4 * i + k));
    const z = (b < 0.5 ? -1 : 1) * flat * (1 - 0.85 * a * a);
    const outline = circle(1, 5, [0, 0], 6 * d).map(([x, y], k): Point => [x * (0.0008 + 0.0018 * d) * (0.7 + 0.6 * chance(i + 31 * k)), y * (0.0015 + 0.006 * c * c)]);
    shape.add(scrap(outline, 0.0003 + 0.0005 * d), { ...RUBBER, colour: d > 0.6 ? "#1b1b1c" : "#0c0c0d", rough: 0.7 }, onTread(i * 2.39996, z).multiply(spin(0.9 * (c - 0.5))));
  }
  // Dimples that show how much rubber is left.
  for (let i = 0; i < 6; i++) {
    for (const z of [-0.6 * flat, 0, 0.6 * flat]) {
      shape.add(turned([[0.0023, -0.0002], [0, 0.0003]], 12), { ...RUBBER, colour: "#020202" }, spin((i * Math.PI) / 3 + 9 * z).multiply(place([crown(axle, z), 0, z], [0, Math.PI / 2, 0])));
    }
  }
  return shape.build();
}

/** A band of steel cords that lie at an angle, set in rubber. */
function belt(radius: number, half: number, slant: number): BufferGeometry {
  const cords = 64;
  const shape = new Solid();
  for (let i = 0; i < 2 * cords; i++) {
    const steel = i % 2 === 0;
    const at = (column: number, row: number) => polar(radius + (steel ? 0.0003 : 0), ((i + column) * Math.PI) / cords + (slant * row) / 2, -half + half * row);
    shape.add(sheet(1, 2, at), steel ? FINISH.zinc : RUBBER);
  }
  return shape.add(turned([[radius, half], [radius - 0.0013, half], [radius - 0.0013, -half], [radius, -half]], 48), RUBBER).build();
}

/** The carcass from one bead over the crown to the other. It passes the beads on the inside. `lift` is the distance outwards from the ply. */
function carcass(axle: 0 | 1, lift: number): Point[] {
  const { radius, width } = TYRES[axle];
  const [half, wide] = [seatOf(axle), width / 2 - 0.0062 + lift];
  const top = radius - TREAD_DEPTH - 0.0064 + lift;
  const right: Point[] = [
    [top, 0.33 * width], [top - 0.006, wide - 0.022], [top - 0.02, wide - 0.0075], [top - 0.042, wide - 0.0006], [0.26, wide - 0.0028], [0.246, half - 0.0128 + lift],
    [RIM.seat + 0.0045, half - 0.0155 + lift],
  ];
  return [...right.map(([r, z]): Point => [r, -z]).reverse(), [top + 0.0002, 0], ...right];
}

function bodyPly(axle: 0 | 1): BufferGeometry {
  const line = carcass(axle, 0);
  const cord: Finish = { colour: "#8a6a3c", metal: 0, rough: 0.7, skin: "plain" };
  const bond: Finish = { ...cord, colour: "#3a2c1c" };
  const shape = new Solid();
  const cords = 72;
  for (let i = 0; i < cords; i++) {
    shape.add(sheet(1, line.length - 1, (column, row) => polar(line[row][0], ((i + column) * 2 * Math.PI) / cords, line[row][1])), i % 2 ? bond : cord);
  }
  const inside = carcass(axle, -0.0012);
  return shape.add(smooth(inside.toReversed(), 40), bond).add(closing(line, inside), bond).build();
}
/** The two narrow rings between the edges of an outer and an inner skin. */
const closing = (outside: readonly Point[], inside: readonly Point[]) =>
  mergeGeometries([turned([inside[0], outside[0]], 48), turned([outside[outside.length - 1], inside[inside.length - 1]], 48)]);

const innerLiner = (axle: 0 | 1) => {
  const finish: Finish = { colour: "#232527", metal: 0, rough: 0.42, skin: "plain" };
  const [outside, inside] = [carcass(axle, -0.0022), carcass(axle, -0.0042)];
  return new Solid().add(smooth(outside, 60), finish).add(smooth(inside.toReversed(), 36), finish).add(closing(outside, inside), finish).build();
};

/** Turns of wire side by side: every second point lies in the groove between two of them. */
const beadWire = () => {
  const bundle = Array.from({ length: 12 }, (_, i): Point => {
    const [angle, share] = [(i * Math.PI) / 6, i % 2 ? 0.72 : 1];
    return [RIM.seat + 0.0088 + 0.0026 * share * Math.cos(angle), 0.0036 * share * Math.sin(angle)];
  });
  return solid(turned([...bundle, bundle[0]], 32), FINISH.bronze);
};

const beadFiller = () => {
  const [low, high] = [RIM.seat + 0.0112, RIM.seat + 0.03];
  return solid(turned([[low, -0.0036], [high, 0.013], [high, 0.014], [low, 0.0036], [low, -0.0036]], 56), { ...RUBBER, colour: "#1f1d1a" });
};

// The list

export function wheels(): System {
  const parts: Part[] = [];
  const at = (corner: Corner, angle: number, spot: Spot, away: Spot, turn?: Spot): Place => ({
    at: put(corner, angle, spot, turn), away: way(corner, angle, away), out: way(corner, angle, [0, 0, 1.15]),
  });
  const of = (axle: 0 | 1) => CORNERS.filter((corner) => corner.axle === axle);
  const ends = ["Front", "Rear"] as const;
  const axles = [0, 1] as const;
  /** How far the wheel leaves its tyre. */
  const shift = 1.25;

  // Wheels
  for (const axle of axles) {
    parts.push({
      group: "Wheels", name: `${ends[axle]} wheel`, spec: `Forged magnesium, 18 × ${axle === 0 ? 11 : 11.5} inches`,
      job: "Ten holes for the five drive pins of the hub: at a pit stop the wheel slides on in any of ten positions.",
      shape: () => wheel(axle), places: of(axle).map((corner) => at(corner, 90, [0, 0, 0], [0, 0, shift])),
    });
  }
  const nuts = [
    { side: 1, name: "Left wheel nut", spec: "M75 × 3, anodised red", finish: FINISH.anodisedRed, letter: "L" },
    { side: -1, name: "Right wheel nut", spec: "M75 × 3, anodised blue", finish: FINISH.anodisedBlue, letter: "R" },
  ];
  for (const { side, name, spec, finish, letter } of nuts) {
    parts.push({
      group: "Wheels", name, spec, job: "One nut holds the whole wheel, at about 600 Nm. The threads of left and right run in opposite ways, hence the colours.",
      shape: () => centreNut(finish, letter), places: CORNERS.filter((corner) => corner.side === side).map((corner) => at(corner, 90, [0, 0, 0], [0, 0, shift + 0.24])),
    });
  }
  parts.push({
    group: "Wheels", name: "Wheel nut retaining clip", spec: "Spring steel wire, 2.2 mm", job: "Snaps in behind the end of the hub, so that a nut that works loose still cannot come off.",
    shape: nutClip, places: CORNERS.map((corner) => at(corner, 90, [0, 0, 0.1068], [0, 0, shift + 0.36])),
  });

  // Valve, sensor and weights
  const onValve = (radius: number, away: number) => CORNERS.map((corner) => at(corner, 72, [0, radius, 0.1035], [0, away, shift], [Math.PI / 2, 0, 0]));
  parts.push(
    { group: "Valve and sensor", name: "Tyre valve", spec: "Nickel-plated brass, 8 mm", job: "Lets the crew set the pressure to a hundredth of a bar.", shape: valveStem, places: onValve(RIM.barrel, 0.075) },
    { group: "Valve and sensor", name: "Valve seal", spec: "O-ring, 8.6 × 1.8 mm", job: "Seals the valve against the rim.", shape: valveSeal, inside: true, places: onValve(RIM.barrel + 0.0009, 0.045) },
    { group: "Valve and sensor", name: "Valve nut", spec: "Aluminium, M8 × 0.8", job: "Pulls the valve tight against the rim.", shape: valveNut, places: onValve(RIM.inside + 0.004, -0.02) },
    { group: "Valve and sensor", name: "Valve core", spec: "Brass, spring-loaded", job: "Closes by itself as soon as the air line comes off.", shape: valveCore, inside: true, places: onValve(RIM.barrel - 0.0085, -0.04) },
    { group: "Valve and sensor", name: "Valve cap", spec: "Aluminium with a seal", job: "Keeps brake dust out, and holds the air if the core leaks.", shape: valveCap, places: onValve(RIM.barrel - 0.0195, -0.055) },
    {
      group: "Valve and sensor", name: "Tyre pressure sensor", spec: "433 MHz, 28 g with its battery", job: "Sends pressure and temperature by radio, so the pit wall sees a slow puncture before the driver feels it.",
      shape: pressureSensor, inside: true, places: CORNERS.map((corner) => at(corner, 252, [0, 0.0009, WELL], [0, 0.05, shift - 0.13])),
    },
    {
      group: "Valve and sensor", name: "Sensor strap", spec: "Stainless steel band with worm drive", job: "Ties the pressure sensor into the well of the rim, out of reach of the tyre iron.",
      shape: sensorStrap, inside: true, places: CORNERS.map((corner) => at(corner, 252, [0, 0, WELL], [0, 0, shift - 0.13])),
    },
    {
      group: "Valve and sensor", name: "Balance weight", spec: "7 × 5 g, on adhesive tape", job: "At 280 km/h ten grams too few on one side of the rim pull at the wheel with about 115 N.",
      shape: balanceWeight, places: CORNERS.flatMap((corner, i) => [
        at(corner, 126 + 72 * i, [0, 0, 0.0735], [0, -0.06, shift]), at(corner, 306 + 36 * i, [0, 0, 0.02 - seatOf(corner.axle)], [0, -0.06, shift]),
      ]),
    },
  );

  // Tyres, layer by layer
  for (const axle of axles) {
    const size = axle === 0 ? "300/680-18" : "310/710-18";
    const group = `${ends[axle]} tyres`;
    const layer = (name: string, spec: string, job: string, shape: Part["shape"], away: number, inside = true) =>
      parts.push({ group, name, spec, job, shape, inside, places: of(axle).map((corner) => at(corner, 90, [0, 0, 0], [0, 0, away])) });
    /** One on each edge of the tyre, the inner one turned round. */
    const both = (name: string, spec: string, job: string, shape: Part["shape"], z: number, inner: number, outer: number, inside = true) =>
      parts.push({
        group, name, spec, job, shape, inside,
        places: of(axle).flatMap((corner) => [at(corner, 90, [0, 0, z], [0, 0, outer]), at(corner, 90, [0, 0, -z], [0, 0, inner], [0, Math.PI, 0])]),
      });
    const top = TYRES[axle].radius - TREAD_DEPTH;
    const nylon: Finish = { colour: "#b9b39f", metal: 0, rough: 0.6, skin: "plain", pitch: 0.0032 };
    const capPly = () => solid(turned([[top - 0.0016, -wide], [top - 0.0004, -wide], [top - 0.0004, wide], [top - 0.0016, wide], [top - 0.0016, -wide]], 80), nylon);
    /** Half of the belts, up to where the shoulder begins to fall away. */
    const wide = 0.39 * TYRES[axle].width - 0.0045;
    const bead = seatOf(axle) - 0.0105;
    layer("Tread", `Slick, ${size}, soft compound`, "Grips best at about 90 °C, when it is sticky enough to pick up crumbs of rubber from the track.", () => tread(axle), -0.36, false);
    both("Sidewall", `${size}, natural rubber`, "Flexes with every turn of the wheel. The stripe tells the compound.", () => sidewall(axle), 0, -0.53, 0.82, false);
    layer("Cap ply", "Nylon cord, wound edge to edge", "Keeps the belts from growing outwards at speed.", capPly, -0.09);
    layer("Outer steel belt", "Brass-coated steel cord", "Crosses the inner belt; together they keep the tread flat on the road.", () => belt(top - 0.0021, wide - 0.008, 0.28), 0.02);
    layer("Inner steel belt", "Brass-coated steel cord", "Carries the pull of the tread around the tyre.", () => belt(top - 0.0041, wide - 0.001, -0.28), 0.13);
    layer("Body ply", "Aramid cord from bead to bead", "Holds the air pressure. Its cords run straight across the tyre, which is what radial means.", () => bodyPly(axle), 0.27);
    layer("Inner liner", "Butyl rubber, 2 mm", "Keeps the air in: this tyre has no tube.", () => innerLiner(axle), 0.56);
    both("Bead filler", "Wedge of hard rubber", "Stiffens the foot of the sidewall, so that the car answers the steering at once.", beadFiller, bead, -0.42, 0.68);
    both("Bead wire", "Bundle of bronzed steel wire", "The ring that holds the tyre on the rim. Air pressure pushes it over the hump and against the flange.", beadWire, bead, -0.38, 0.75);
  }
  return { id: "wheels", name: "Wheels and tyres", origin: [0, 0, 0], out: [0, 0, 0], parts };
}
