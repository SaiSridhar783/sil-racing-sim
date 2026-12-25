// Everything bolted around the engine: damper and belts, water pump, alternator, dry sump pump, oil cooler and filter, clutch, starter, mounts,
// hoses and wiring. Pumps, alternator and oil cooler are drawn in axes of their own: z along their shaft to the front of the car, x towards the
// wall of the engine that carries them.

import { BufferAttribute, BufferGeometry, CatmullRomCurve3, Matrix4, Quaternion, SphereGeometry, TorusGeometry, TubeGeometry, Vector3 } from "three";
import { bottomEnd, CRANK_ENDS, crankSensorSeat, KNOCK_LEAD, stamped, starterSeat, sumpOf, thread } from "./bottom-end.ts";
import { breathing, fuelCouplings } from "./breathing.ts";
import { COUPLINGS, ENGINE_MOUNTS, fromEngine } from "./fit.ts";
import { type Disc, hull, Loop } from "./loops.ts";
import { CAR, type Part, type Place, SECTION } from "./part.ts";
import { bar, box, carve, drum, extrusion, hose, join, moved, sculpt, spun } from "./sculpt.ts";
import { block, bolt, circle, cut, FINISH, type Finish, gear, nut, pipe, place, type Point, rod, rounded, Solid, solid, type Spot, spring, tube, turned, washer } from "./shapes.ts";
import { arc, type Bank, type Sizes } from "./sizes.ts";
import { topEnd } from "./top-end.ts";

const DEGREE = Math.PI / 180;
const sides = [1, -1] as const;

const DARK: Finish = { colour: "#08080a", metal: 0, rough: 0.95, skin: "plain" };
/** Woven steel over an oil hose, woven nylon over wires. */
const BRAID: Finish = { colour: "#b2b6bb", metal: 0.95, rough: 0.36, skin: "carbon" };
const SLEEVE: Finish = { colour: "#17181b", metal: 0, rough: 0.8, skin: "carbon" };
const SILICONE: Finish = { colour: "#1c3f8c", metal: 0, rough: 0.5, skin: "rubber" };
const BILLET: Finish = { colour: "#c4c7cc", metal: 1, rough: 0.28, skin: "plain" };
const HARD_BLACK: Finish = { colour: "#26282c", metal: 0.8, rough: 0.38, skin: "plain" };
const LINING: Finish = { colour: "#6b5a48", metal: 0.6, rough: 0.7, skin: "cast" };
const PAINTED: Finish = { colour: "#e9e6da", metal: 0, rough: 0.5, skin: "plain" };
const LATCH: Finish = { ...FINISH.plastic, colour: "#c23a1e" };

/** Distances in front of the front face of the block: the ribbed belt runs in one plane, the toothed belt of the oil pump in the other. */
const RIBS = 0.07;
const TEETH = 0.0955;
const DAMPER = 0.068;
/** Teeth of the toothed belt are 8 mm apart. */
const TOOTH = 0.008;
const toothed = (teeth: number) => (teeth * TOOTH) / (2 * Math.PI);
const DRIVE = { crank: 24, pump: 36 };
const PULLEY = { water: 0.042, alternator: 0.028, roller: 0.021 };

const spot = ({ x, y, z }: Vector3): Spot => [x, y, z];
const way = (x: number, y: number, z: number) => new Vector3(x, y, z);
const polar = (radius: number, angle: number): Point => [radius * Math.cos(angle * DEGREE), radius * Math.sin(angle * DEGREE)];
/** Axes whose z points along `to`. */
const aim = (at: Spot, to: Spot) =>
  new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), new Vector3(...to).normalize())).setPosition(...at);
const after = (axes: Matrix4, at: Spot, turn?: Spot) => axes.clone().multiply(place(at, turn));
const pointIn = (axes: Matrix4, local: Spot) => spot(new Vector3(...local).applyMatrix4(axes));
/** Turns a bolt so that it points into the wall, or to the front of the car. */
const TO_WALL: Spot = [0, -Math.PI / 2, 0];
const REARWARD: Spot = [0, Math.PI, 0];

interface Mount {
  /** The shaft, as (y, z). */
  at: Point;
  /** Distance from the shaft to the wall that carries the part, and where it lies: 0 = to the left of the car, 180 = to the right, -90 = below. */
  wall: number;
  turn: number;
}
/** Where the engine has room for its accessories. */
interface Plan {
  water: Mount;
  alternator: Mount;
  pump: Mount;
  /** Oil cooler and filter: the middle of their common head along the crank, and how far beside its axis it is bolted to the wall. */
  cooler: Mount & { x: number; pad: number };
  /** Where the sensors for oil pressure and temperature sit around the head, in degrees. */
  senders: readonly [number, number];
  /** Tensioner of the ribbed belt. */
  roller: Point;
  pivot: Point;
  /** Hot water leaves here, to the left of the car or turned by `neck` degrees. */
  thermostat: Point;
  neck?: number;
}

function planOf({ spec }: Sizes): Plan {
  const above = (y: number, z: number, floor: number): Mount => ({ at: [y, z], wall: z - floor, turn: -90 });
  const right = (z: number, wall: number, off: number): Mount => ({ at: [-wall - off, z], wall: off, turn: 0 });
  /** Both pumps low beside the crankcase, the oil cooler behind the oil pump. */
  const low = (wall: number, x: number) => ({
    pump: right(-0.03, wall, 0.068), water: { at: [wall + 0.069, -0.035] as Point, wall: 0.071, turn: 180 }, cooler: { ...right(-0.103, wall, 0.205 - wall), x, pad: 0.077 }, senders: [150, 208] as const,
  });
  const inline = { alternator: right(0.107, 0.088, 0.09), roller: [0.005, 0.088] as Point, pivot: [0.045, 0.092] as Point, thermostat: [0, 0.2] as Point };
  const valley = { roller: [-0.062, 0.118] as Point, pivot: [-0.03, 0.095] as Point };
  switch (spec.id) {
    case "flat-6": return {
      pump: above(-0.145, 0.155, 0.08), water: above(0.135, 0.163, 0.08), alternator: above(-0.012, 0.183, 0.084), cooler: { ...above(-0.125, 0.142, 0.077), x: -0.02, pad: 0 }, senders: [150, 215],
      roller: [-0.054, 0.085], pivot: [-0.018, 0.095], thermostat: [0.165, 0.058],
    };
    // The banks lie so flat that the pumps have to sit lower.
    case "v6": return {
      ...low(0.12, -0.04), pump: right(-0.068, 0.12, 0.068), water: { at: [0.188, -0.056], wall: 0.071, turn: 180 }, cooler: { ...right(-0.088, 0.12, 0.085), x: -0.04, pad: 0.062 }, senders: [226, 256],
      alternator: above(0, 0.19, 0.106), roller: [-0.06, 0.09], pivot: [-0.025, 0.09], thermostat: [0.228, 0.155], neck: 100,
    };
    case "v8": return { ...low(0.128, -0.06), ...valley, alternator: above(0, 0.245, 0.154), thermostat: [0.17, 0.172] };
    case "v10": return { ...low(0.12, -0.09), ...valley, alternator: above(0, 0.24, 0.139), thermostat: [0.166, 0.168] };
    // The vee is too narrow for the alternator, so it sits over the water pump.
    case "v12": return {
      ...low(0.113, -0.12), water: { at: [0.182, -0.046], wall: 0.071, turn: 180 }, alternator: { at: [0.222, 0.062], wall: 0.1, turn: 180 }, roller: [0.09, 0.098], pivot: [0.05, 0.1], thermostat: [0.118, 0.205], neck: 25,
    };
    case "i6": return { ...low(0.123, -0.1), ...inline };
    default: return { ...low(0.123, -0.035), ...inline };
  }
}

/** How far pumps, oil cooler and starter move away from the engine, so that nothing else that came off lies in their place. */
interface Clear {
  water: number;
  pump: number;
  cooler: Point;
  starter: Point;
}
const CLEAR: Readonly<Record<string, Clear>> = {
  "flat-6": { water: 0.36, pump: 0.4, cooler: [0.17, 0], starter: [0.05, 0.42] },
  v6: { water: 0.3, pump: 0.25, cooler: [0.68, 0], starter: [0.2, -0.42] },
  v12: { water: 0.1, pump: 0.19, cooler: [0.72, 0], starter: [0.25, -0.38] },
};
const clearOf = ({ spec }: Sizes): Clear => CLEAR[spec.id] ?? { water: 0.3, pump: 0.36, cooler: [0.5, -0.12], starter: [0.42, -0.12] };

export function accessories(sizes: Sizes): Part[] {
  const plan = planOf(sizes);
  return [
    ...belts(sizes, plan),
    ...waterPump(sizes, plan),
    ...thermostat(sizes, plan),
    ...alternator(sizes, plan),
    ...oilPump(sizes, plan),
    ...oilCooler(sizes, plan),
    ...hoses(sizes, plan),
    ...clutch(sizes),
    ...starter(sizes),
    ...mounts(sizes),
    ...wiring(sizes, plan),
  ];
}

/** Axes of a shaft along the crank; `x` is its zero, measured from the middle of the engine. */
const axesOf = ({ at: [y, z], turn }: Mount, x: number) => SECTION.put([y, z, x], [0, 0, turn * DEGREE]);
/** Away from the wall, and along the crank. */
const off = ({ turn }: Mount, away: number, x = 0) => way(x, -away * Math.cos(turn * DEGREE), -away * Math.sin(turn * DEGREE));
/** Turns with the crank, for axes whose z points to the front. */
const spinning = (at: Matrix4, ratio = 1, phase = 0) => (crank: number) => at.clone().multiply(new Matrix4().makeRotationZ(phase - crank * ratio * DEGREE));
const one = (at: Place["at"], away: Vector3): Place[] => [{ at, away }];

// Shapes that several parts share

/** A small box with broken corners, for things that come in dozens. */
function brick(x: number, y: number, z: number): BufferGeometry {
  const c = 0.16 * Math.min(x, y);
  return cut([[x / 2, y / 2 - c], [x / 2 - c, y / 2], [c - x / 2, y / 2], [-x / 2, y / 2 - c], [-x / 2, c - y / 2], [c - x / 2, -y / 2], [x / 2 - c, -y / 2], [x / 2, c - y / 2]], z);
}
const splined = (radius: number, teeth: number, depth: number): Point[] =>
  Array.from({ length: teeth }, (_, tooth) => [0.05, 0.42, 0.55, 0.92].map((share, i) => polar(radius + (i < 2 ? depth : 0), ((tooth + share) * 360) / teeth))).flat();

/** The running surface of a pulley for a ribbed belt: six ribs between two low walls. */
function ribbed(radius: number, half = 0.0095): Point[] {
  const grooves = Array.from({ length: 6 }, (_, i): Point[] => [[radius, (i - 3) * 0.0026 + 0.0004], [radius - 0.0019, (i - 2.5) * 0.0026], [radius, (i - 2) * 0.0026 - 0.0004]]);
  return [[radius + 0.0012, -half], [radius + 0.0012, -0.0082], ...grooves.flat(), [radius + 0.0012, 0.0082], [radius + 0.0012, half]];
}

/** A belt with this profile of (outwards, along the crank), given clockwise, runs around the discs. */
function swept(discs: readonly Disc[], profile: readonly Point[], steps: number): BufferGeometry {
  const loop = new Loop(discs);
  const rings = Array.from({ length: steps + 1 }, (_, i) => {
    const { point, heading } = loop.at((i * loop.length) / steps);
    return { point, out: [Math.sin(heading), -Math.cos(heading)] as const };
  });
  const [points, normals]: number[][] = [[], []];
  profile.forEach(([a, za], i) => {
    const [b, zb] = profile[(i + 1) % profile.length];
    const long = Math.hypot(b - a, zb - za);
    const [facing, along] = [-(zb - za) / long, (b - a) / long];
    for (let k = 0; k < steps; k++) {
      const [p, q] = [rings[k], rings[k + 1]];
      for (const [ring, distance, z] of [[p, a, za], [p, b, zb], [q, b, zb], [p, a, za], [q, b, zb], [q, a, za]] as const) {
        points.push(ring.point[0] + ring.out[0] * distance, ring.point[1] + ring.out[1] * distance, z);
        normals.push(ring.out[0] * facing, ring.out[1] * facing, along);
      }
    }
  });
  const belt = new BufferGeometry();
  belt.setAttribute("position", new BufferAttribute(new Float32Array(points), 3));
  belt.setAttribute("normal", new BufferAttribute(new Float32Array(normals), 3));
  return belt;
}

function toothedPulley(teeth: number, hole: number, finish: Finish, windows: readonly (readonly Point[])[] = []): BufferGeometry {
  const radius = toothed(teeth) - 0.0007;
  const outline = Array.from({ length: teeth }, (_, tooth) =>
    ([[0.14, 0], [0.26, -0.0026], [0.5, -0.0034], [0.74, -0.0026], [0.86, 0]] as const).map(([share, depth]) => polar(radius + depth, ((tooth + share) * 360) / teeth))).flat();
  const body = new Solid().add(cut(outline, 0.0182, [circle(hole, 28), ...windows]), finish);
  for (const end of sides) body.add(cut(circle(radius + 0.0022, 48), 0.0014, [circle(hole, 28), ...windows]), HARD_BLACK, place([0, 0, end * 0.0093]));
  return body.build();
}

/** A ball bearing around z, closed by its seals. */
function bearing(outer: number, inner: number, wide: number): BufferGeometry {
  const [race, half] = [outer * 0.86, wide / 2];
  return new Solid()
    .add(turned([[race, -half], [outer - 0.0005, -half], [outer, 0.0005 - half], [outer, half - 0.0005], [outer - 0.0005, half], [race, half], [race, -half]], 28), FINISH.turned)
    .add(tube(inner + 0.003, inner, -half, half, 24), FINISH.turned)
    .add(tube(race, inner + 0.003, 0.0005 - half, half - 0.0005, 24), { ...FINISH.rubber, colour: "#3a1c14" })
    .build();
}

/** The male half of a hose joint, screwed into a port: it stands on z = 0, the hose meets it at UNION. */
const UNION = 0.0125;
const union = () => new Solid()
  .add(turned([[0.0128, 0], [0.0136, 0.0004], [0.0136, 0.0016], [0.0128, 0.002]], 20), FINISH.rubber)
  .add(cut(circle(0.0148, 6), 0.0068, [], 0.0007), FINISH.anodisedBlue, place([0, 0, 0.0054]))
  .add(turned([[0.0112, 0.0088], [0.0112, 0.0115], [0.0122, 0.0122], [0.0122, 0.022], [0.007, 0.0275], [0.005, 0.0275], [0.005, 0.02], [0, 0.02]], 16), { ...FINISH.anodisedBlue, pitch: 0.0016 })
  .build();

const curveOf = (points: readonly Spot[]) => new CatmullRomCurve3(points.map((point) => new Vector3(...point)));
const between = ([ax, ay, az]: Spot, [bx, by, bz]: Spot): Spot => [bx - ax, by - ay, bz - az];
const further = (from: Spot, to: Spot, distance: number): Spot => {
  const step = new Vector3(...between(from, to)).setLength(distance);
  return [from[0] + step.x, from[1] + step.y, from[2] + step.z];
};
const run = (points: readonly Spot[], radius: number, around = radius < 0.008 ? 7 : 10, spacing = 0.015) => {
  const curve = curveOf(points);
  return new TubeGeometry(curve, Math.max(3, Math.round(curve.getLength() / spacing)), radius, around);
};
/** A straight round bar between two points. */
const strut = (from: Spot, to: Spot, radius: number) => rod(radius, 0, Math.hypot(...between(from, to)), 14).applyMatrix4(aim(from, between(from, to)));

/** Where a braided hose is screwed on, and the direction away from the port. With `turn` its fitting is an elbow. */
interface End {
  at: Spot;
  out: Spot;
  turn?: Spot;
}
const step = (at: Spot, out: Spot, far: number): Spot => {
  const { x, y, z } = new Vector3(...out).normalize();
  return [at[0] + x * far, at[1] + y * far, at[2] + z * far];
};
/** Where the hose leaves the fitting. */
const leaves = ({ at, out, turn }: End, more = 0) => (turn ? step(step(at, out, 0.021), turn, 0.033 + more) : step(at, out, 0.03 + more));
function hoseEnd({ at, out, turn }: End, r: number): BufferGeometry {
  const body = new Solid()
    .add(cut(circle(1.62 * r, 6), 0.013, [circle(1.24 * r, 14)], 0.0008), FINISH.anodisedBlue, aim(at, out).multiply(place([0, 0, 0.0065])));
  const corner = step(at, out, 0.021);
  if (turn) body.add(run([step(at, out, 0.009), step(at, out, 0.0145), step(step(at, out, 0.019), turn, 0.002), step(corner, turn, 0.0065), step(corner, turn, 0.014)], 1.02 * r, 14, 0.004), FINISH.anodisedBlue);
  return body.add(turned([[0.9 * r, 0], [1.42 * r, 0.0005], [1.42 * r, 0.004], [1.32 * r, 0.005], [1.32 * r, 0.008], [1.42 * r, 0.009], [1.42 * r, 0.0165], [1.3 * r, 0.0195], [r, 0.0195]], 18), FINISH.anodisedRed, turn ? aim(step(corner, turn, 0.0135), turn) : aim(step(at, out, 0.013), out)).build();
}
/** A braided hose from one port through the given points to another, or to where the last point lies. */
function braided(from: End, points: readonly Spot[], to: End | null, radius: number): BufferGeometry {
  const line = [leaves(from, -0.005), leaves(from, 0.01), ...points, ...(to ? [leaves(to, 0.01), leaves(to, -0.005)] : [])];
  const body = new Solid().add(run(line, radius), BRAID).put(hoseEnd(from, radius));
  return (to ? body.put(hoseEnd(to, radius)) : body).build();
}

/** One half of a coupling that closes by itself when it is pulled apart. The hose arrives at z = -length, the car takes over at z = 0. */
const COUPLER = { water: 0.046, oil: 0.036, fuel: 0.03 };
const coupler = (r: number, length: number, colour: Finish) => new Solid()
  .add(turned([[0.8 * r, -length], [1.12 * r, -length + 0.001], [1.12 * r, -0.72 * length], [1.02 * r, -0.7 * length]], 28), FINISH.anodisedBlue)
  .add(cut(circle(1.3 * r, 6), 0.16 * length, [], 0.0008), FINISH.anodisedBlue, place([0, 0, -0.62 * length]))
  .add(turned([[1.05 * r, -0.54 * length], [1.35 * r, -0.52 * length], [1.35 * r, -0.4 * length], [1.27 * r, -0.38 * length], [1.27 * r, -0.3 * length], [1.35 * r, -0.28 * length],
    [1.35 * r, -0.12 * length], [1.25 * r, -0.08 * length], [1.1 * r, -0.08 * length]], 32), colour)
  .add(turned([[1.1 * r, -0.12 * length], [1.1 * r, -0.001], [1.04 * r, 0], [0.85 * r, 0], [0.85 * r, -0.2 * length], [0, -0.2 * length]], 28), FINISH.milled)
  .build();

/** A worm-drive clamp around a rubber hose. */
const hoseClamp = (radius: number) => new Solid()
  .add(tube(radius + 0.0009, radius - 0.0002, -0.0045, 0.0045, 28), FINISH.steel)
  .add(block(0.013, 0.008, 0.0105, 0.001), FINISH.steel, place([0, radius + 0.0038, 0]))
  .add(rod(0.0032, -0.011, 0.009, 12), { ...FINISH.steel, pitch: 0.0014 }, place([0, radius + 0.005, 0], [0, Math.PI / 2, 0]))
  .add(cut(circle(0.004, 6), 0.004), FINISH.zinc, place([-0.012, radius + 0.005, 0], [0, Math.PI / 2, 0]))
  .build();

// Damper and belts

const PUMP = { apart: 0.018, half: [0.049, 0.031], front: -0.015, plate: 0.012, stage: 0.03 } as const;
/** The pump is driven through the gear further from the wall. */
const pumpShaftAt = ({ pump: { at: [y, z], turn } }: Plan): Point => [y - PUMP.apart * Math.cos(turn * DEGREE), z - PUMP.apart * Math.sin(turn * DEGREE)];

function belts({ front }: Sizes, plan: Plan): Part[] {
  const group = "Damper and belts";
  const at = (x: number) => SECTION.put([0, 0, front + x]);
  const forward = (x: number) => way(x, 0, 0);
  const ribs: Disc[] = [
    { at: [0, 0], radius: DAMPER }, { at: plan.water.at, radius: PULLEY.water }, { at: plan.alternator.at, radius: PULLEY.alternator }, { at: plan.roller, radius: PULLEY.roller },
  ];
  const teeth: Disc[] = [{ at: [0, 0], radius: toothed(DRIVE.crank) }, { at: pumpShaftAt(plan), radius: toothed(DRIVE.pump) }];
  return [
    { group, name: "Damper hub", spec: "Forged steel, keyed to the crank", job: "Carries the damper and the pulley for the oil pump on the nose of the crankshaft.", shape: damperHub, places: one(spinning(at(0)), forward(0.63)) },
    { group, name: "Damper rubber", spec: "Vulcanised ring, 4 mm", job: "Lets the outer ring lag behind, and so swallows the twisting that could break a long crankshaft.", shape: damperRubber, places: one(spinning(at(0.0715)), forward(0.7)) },
    { group, name: "Damper ring", spec: "Cast iron, six ribs, timing marks", job: "Its weight works against the rubber. The marks let a mechanic set cams and spark to the degree.", shape: damperRing, places: one(spinning(at(RIBS)), forward(0.77)) },
    { group, name: "Ribbed belt", spec: "Six ribs, aramid cords", job: "Turns water pump and alternator. Its ribs grip like six narrow belts side by side.", shape: () => ribbedBelt(ribs), places: one(at(RIBS), forward(0.87)) },
    { group, name: "Oil pump drive pulley", spec: `${DRIVE.crank} teeth, hard anodised`, job: "Drives the oil pump at two thirds of engine speed. Teeth cannot slip.", shape: crankPulley, places: one(spinning(at(TEETH)), forward(0.94)) },
    { group, name: "Toothed belt", spec: "8 mm teeth, glass fibre cords", job: "If it comes off, oil pressure is gone within a second, so it is replaced long before it looks worn.", shape: () => toothedBelt(teeth), places: one(at(TEETH), forward(1.02)) },
    { group, name: "Crank bolt", spec: "M14 × 52, washer head", job: "Clamps hub and pulley on the nose of the crankshaft with the force of ten tonnes.", shape: crankBolt, places: one(spinning(at(0.1058)), forward(1.13)) },
    { group, name: "Belt tensioner", spec: "Aluminium arm, coil spring", job: "Presses the roller against the belt, so it stays tight while it stretches with heat and age.", shape: () => tensioner(plan), places: one(at(0.0425), forward(0.62)) },
    { group, name: "Tensioner pivot bolt", spec: "M10 × 35", job: "The arm swings around it.", shape: () => bolt(10, 35, "hex", FINISH.zinc), places: one(SECTION.put([...plan.pivot, front + 0.0595]), forward(0.72)) },
    { group, name: "Tensioner roller", spec: "42 mm, sealed ball bearing", job: "Rolls along the belt at three times the speed of the engine.", shape: tensionRoller, places: one(spinning(SECTION.put([...plan.roller, front + RIBS]), DAMPER / PULLEY.roller), forward(0.7)) },
    { group, name: "Roller bolt", spec: "M8 × 30", job: "Clamps the inner ring of the bearing to the arm.", shape: () => bolt(8, 30, "hex", FINISH.zinc), places: one(SECTION.put([...plan.roller, front + 0.079]), forward(0.8)) },
  ];
}

function damperHub(): BufferGeometry {
  const { radius } = CRANK_ENDS.nose;
  const hub = new Solid().add(turned([
    [radius, 0.046], [0.0265, 0.046], [0.0275, 0.047], [0.0275, 0.0585], [0.0285, 0.0605], [0.047, 0.0605], [0.0485, 0.0595], [0.0515, 0.0595], [0.0522, 0.0603],
    [0.0522, 0.0828], [0.0515, 0.0835], [0.0475, 0.0835], [0.046, 0.0825], [0.046, 0.0725], [0.044, 0.0705], [0.031, 0.0705], [0.029, 0.0725], [0.029, 0.0851], [0.028, 0.0861], [radius, 0.0861], [radius, 0.046],
  ], 48), FINISH.turned);
  for (let i = 0; i < 6; i++) {
    // Threads for the puller that takes the hub off again.
    const at = polar(0.0375, 60 * i);
    hub.add(turned([[0.0052, 0.0708], [0.0042, 0.0704]], 14), FINISH.milled, place([...at, 0])).add(thread(8.4, 14), DARK, place([...at, 0.0703]));
  }
  return hub.build();
}

const damperRubber = () => solid(turned([
  [0.0523, -0.0112], [0.0555, -0.0118], [0.0558, -0.0112], [0.0558, 0.0112], [0.0555, 0.0118], [0.0523, 0.0112], [0.0523, -0.0112],
], 48), { ...FINISH.rubber, colour: "#1c1a18" });

function damperRing(): BufferGeometry {
  const [inner, outer] = [0.056, DAMPER];
  const ring = new Solid().add(turned([
    [inner, -0.0105], [inner + 0.0008, -0.0112], [outer - 0.0002, -0.0112], ...ribbed(outer).slice(1, -1), [outer + 0.0016, 0.0082], [outer + 0.0016, 0.0138], [outer + 0.0008, 0.0146], [inner + 0.0008, 0.0146], [inner, 0.0138], [inner, -0.0105],
  ], 54), { ...FINISH.steel, colour: "#4b4e54" });
  for (let i = -6; i <= 6; i++) {
    const long = i % 3 === 0;
    ring.add(block(0.0005, long ? 0.0054 : 0.0032, 0.0003, 0), PAINTED, place([0, 0, 0], [0, 0, 5 * i * DEGREE]).multiply(place([0, outer + 0.0017, long ? 0.011 : 0.0099], [-Math.PI / 2, 0, 0])));
  }
  for (const [text, angle] of [["0", 91], ["15", 78], ["30", 63], ["15", 108], ["30", 123]] as const) {
    ring.add(stamped(text, 0.0052), PAINTED, place([...polar(0.0588, angle), 0.0147], [0, 0, (angle - 90) * DEGREE]));
  }
  // Drilled to balance it.
  for (const angle of [205, 217, 322]) ring.add(thread(5.5), DARK, place([...polar(0.0622, angle), 0.0144]));
  return ring.build();
}

function ribbedBelt(discs: readonly Disc[]): BufferGeometry {
  const ribs = Array.from({ length: 6 }, (_, i): Point[] => [[0.0003, (i - 3) * 0.0026 + 0.0003], [-0.0015, (i - 2.5) * 0.0026], [0.0003, (i - 2) * 0.0026 - 0.0003]]).flat();
  return solid(swept(discs, [[0.0028, 0.0078], [0.0028, -0.0078], ...ribs], 110), { ...FINISH.rubber, rough: 0.75 });
}

function toothedBelt(discs: readonly Disc[]): BufferGeometry {
  const loop = new Loop(discs);
  const teeth = Math.round(loop.length / TOOTH);
  const line = (share: number, out: number): Point => {
    const { point: [x, y], heading } = loop.at((share * loop.length) / teeth);
    return [x + out * Math.sin(heading), y - out * Math.cos(heading)];
  };
  const inner = Array.from({ length: teeth }, (_, tooth) => ([[0.12, -0.0006], [0.28, -0.0031], [0.5, -0.0038], [0.72, -0.0031], [0.88, -0.0006]] as const).map(([share, out]) => line(tooth + share - 0.5, out))).flat();
  const outer = Array.from({ length: 2 * teeth }, (_, i) => line(i / 2, 0.0018));
  const { heading } = loop.at(0.03);
  const print = new Matrix4().makeBasis(way(Math.cos(heading), Math.sin(heading), 0), way(0, 0, 1), way(Math.sin(heading), -Math.cos(heading), 0));
  const [x, y] = line(0.03 / TOOTH, 0.0019);
  return new Solid().add(cut(outer, 0.0165, [inner]), { ...FINISH.rubber, colour: "#1a1b1d", rough: 0.7 }).add(stamped("HTD 8M", 0.0062), PAINTED, print.setPosition(x, y, -0.003)).build();
}

const crankPulley = () => new Solid().put(toothedPulley(DRIVE.crank, 0.0075, HARD_BLACK)).add(tube(0.0215, 0.0075, 0.0098, 0.0103, 32), FINISH.milled).build();

const crankBolt = () => new Solid().put(bolt(14, 52, "hex")).add(turned([[0.007, 0], [0.0185, 0], [0.0185, 0.0018], [0.0172, 0.003], [0.01, 0.003]], 28), FINISH.black).build();

function tensioner({ pivot: [py, pz], roller: [ry, rz] }: Plan): BufferGeometry {
  const long = Math.hypot(ry - py, rz - pz);
  const arm = carve(0, join(0.004, extrusion(hull([...circle(0.0165, 20), ...circle(0.0105, 16, [long, 0])]), 0.0095, 0.0155, 0.0012), drum([0, 0, 0.0095], [0, 0, 0.0168], 0.0165), drum([long, 0, 0.0095], [long, 0, 0.0195], 0.0085)),
    drum([0, 0, 0], [0, 0, 0.03], 0.0052, 0), drum([long, 0, 0], [long, 0, 0.03], 0.0042, 0), drum([0, 0, 0.0168], [0, 0, 0.04], 0.02, 0));
  return new Solid()
    .add(turned([[0.0052, 0], [0.019, 0], [0.019, 0.0035], [0.0182, 0.0042], [0.0052, 0.0042]], 32), FINISH.cast)
    .add(spring(0.0165, 0.0011, 3.2, 0.0055), FINISH.steel, place([0, 0, 0.0045]))
    .add(tube(0.0095, 0.0052, 0.004, 0.0098, 20), FINISH.steel)
    .add(block(0.006, 0.008, 0.012, 0.001), FINISH.cast, place([-0.0195, 0, 0.0062]))
    .put(sculpt(arm, { error: 0.0003, cell: 0.0013, machined: [drum([0, 0, 0.0165], [0, 0, 0.02], 0.02, 0), drum([long, 0, 0.0165], [long, 0, 0.022], 0.012, 0)] }))
    .build().applyMatrix4(place([py, pz, 0], [0, 0, Math.atan2(rz - pz, ry - py)]));
}

const tensionRoller = () => new Solid()
  .add(turned([[0.0155, -0.0085], [0.0202, -0.009], [0.021, -0.0082], [0.021, 0.0082], [0.0202, 0.009], [0.0155, 0.0085], [0.0155, -0.0085]], 40), FINISH.plastic)
  .put(bearing(0.0156, 0.0041, 0.0165)).build();

// Water pump. z = 0 is the middle of the pulley.

/** The channel around the impeller, the joint of the cover behind it, and the screws of that cover. */
const SNAIL = { z: -0.088, cover: -0.1035, screws: [12, 72, 132, 192, 252, 322].map((angle) => polar(0.0545, angle)) };
const WATER_FOOT = [[-0.052, -0.125], [-0.052, -0.083], [0.022, -0.125], [0.022, -0.083]] as const;

function waterPump(sizes: Sizes, { water }: Plan): Part[] {
  const group = "Water pump";
  const at = axesOf(water, sizes.front + RIBS);
  const spin = spinning(at, DAMPER / PULLEY.water);
  const move = (along: number, more = 0) => off(water, clearOf(sizes).water + more, along);
  const inside = true;
  return [
    { group, name: "Water pump housing", spec: "Cast aluminium", casing: true, job: "The channel grows like the shell of a snail, which turns the speed of the water into pressure.", shape: () => pumpHousing(water.wall), places: one(at, move(0)) },
    { group, name: "Housing bolt", spec: "M8 × 25", job: "Four bolts and an O-ring: the water goes straight through the foot into the block.", shape: () => bolt(8, 25, "hex", FINISH.zinc), places: WATER_FOOT.map(([y, z]) => ({ at: after(at, [water.wall - 0.012, y, z], TO_WALL), away: move(0, 0.13) })) },
    { group, name: "Pump shaft", spec: "Turns in a sealed cartridge", inside, job: "Shaft and bearing are one piece. The flange in front carries the pulley.", shape: waterShaft, places: one(spin, move(0.12)) },
    { group, name: "Water pump seal", spec: "Carbon face on ceramic", inside, job: "Two rings as flat as mirrors slide on each other. A drop now and then through the small hole is normal.", shape: waterSeal, places: one(at, move(-0.09)) },
    { group, name: "Impeller", spec: "72 mm, seven curved vanes", inside, job: "Throws the water outwards: over 400 litres every minute at full speed.", shape: impeller, places: one(spin, move(-0.15)) },
    { group, name: "Cover seal", spec: "Rubber cord, 2 mm", inside, job: "Seals the cover. A new one goes in whenever the pump has been open.", shape: () => solid(new TorusGeometry(0.0445, 0.001, 6, 44), FINISH.rubber), places: one(after(at, [0, 0, SNAIL.cover]), move(-0.2)) },
    { group, name: "Suction cover", spec: "Cast aluminium", job: "Cooled water from the radiator arrives here and meets the middle of the impeller.", shape: () => suctionCover(neckAngle(water)), places: one(at, move(-0.26)) },
    { group, name: "Cover screw", spec: "M6 × 16", job: "Six of them press the cover on its seal.", shape: () => bolt(6, 16), places: SNAIL.screws.map(([x, y]) => ({ at: after(at, [x, y, SNAIL.cover - 0.0075], REARWARD), away: move(-0.38) })) },
    { group, name: "Water pump pulley", spec: "84 mm, pressed steel", job: "Smaller than the damper, so the pump turns 1.6 times as fast as the engine.", shape: waterPulley, places: one(spin, move(0.21)) },
    { group, name: "Pulley screw", spec: "M6 × 12", job: "Loosened before the belt comes off, while the belt still holds the pulley.", shape: () => bolt(6, 12, "hex", FINISH.zinc), places: [45, 135, 225, 315].map((angle) => ({ at: (crank: number) => spin(crank).multiply(place([...polar(0.0145, angle), 0.0022])), away: move(0.28) })) },
  ];
}
/** The suction pipe hangs down from a low pump and stands up from one on top of the engine. */
const neckAngle = ({ turn }: Mount) => (turn === -90 ? 180 : 90);

function pumpHousing(wall: number): BufferGeometry {
  // The channel opens towards the foot.
  const spiral = Array.from({ length: 23 }, (_, i): Spot => [...polar(0.036 + 0.0085 * (i / 22), -90 - 330 + 15 * i), SNAIL.z]);
  const ears = SNAIL.screws.map((at) => drum([...at, SNAIL.cover], [...at, SNAIL.cover + 0.017], 0.0068));
  const exit: Spot[] = [[0, -0.0445, SNAIL.z], [0.03, -0.041, SNAIL.z - 0.004], [wall - 0.004, -0.03, -0.104]];
  const body = join(0.006, hose(spiral, 0.0075, 0.0148, 26), hose(exit, 0.0148, 0.02), drum([0, 0, SNAIL.cover], [0, 0, -0.076], 0.0495), box([0.014, 0.096, 0.066], 0.004, [wall - 0.006, -0.015, -0.104]),
    spun([[0, -0.08], [0.032, -0.08], [0.0225, -0.062], [0.0215, -0.0205], [0.0205, -0.0195], [0, -0.0195]]), ...ears,
    // Webs from the bearing to the foot.
    extrusion([[0, 0.0165], [wall - 0.008, 0.02], [wall - 0.008, 0.012], [0, 0.0085]], -0.12, -0.04), extrusion([[0, 0.003], [wall - 0.006, 0.003], [wall - 0.006, -0.004], [0, -0.004]], -0.085, -0.03));
  const flats = [drum([0, 0, SNAIL.cover - 0.03], [0, 0, SNAIL.cover], 0.063, 0), box([0.05, 0.3, 0.3], 0, [wall + 0.025, 0, -0.1])];
  const seats = WATER_FOOT.map(([y, z]) => drum([wall - 0.05, y, z], [wall - 0.012, y, z], 0.0092, 0));
  const cavity = [drum([0, 0, -0.2], [0, 0, -0.0935], 0.0385, 0), drum([0, 0, -0.2], [0, 0, 0], 0.0155, 0), hose(spiral.slice(6), 0.0075, 0.0112, 20)];
  return sculpt(carve(0, body, ...cavity, ...flats, ...seats), { error: 0.0003, cell: 0.0021, machined: [...flats, drum([0, 0, -0.0205], [0, 0, 0], 0.03, 0), ...seats] });
}

const waterShaft = () => new Solid()
  .add(rod(0.0063, -0.104, -0.022, 20), FINISH.turned)
  .add(turned([[0.0063, -0.0625], [0.0148, -0.0625], [0.0153, -0.062], [0.0153, -0.0215], [0.0148, -0.021], [0.0063, -0.021]], 32), FINISH.turned)
  .add(turned([[0.0063, -0.021], [0.0095, -0.02], [0.0095, -0.007], [0.0205, -0.006], [0.0205, -0.0025], [0.0195, -0.0015], [0.0078, -0.0015], [0.0078, 0.0035], [0, 0.0035]], 32), FINISH.turned).build();

const waterSeal = () => new Solid()
  .add(turned([[0.0068, -0.078], [0.0125, -0.078], [0.0125, -0.0705], [0.0154, -0.07], [0.0152, -0.064], [0.0068, -0.064]], 28), FINISH.bronze)
  .add(spring(0.0112, 0.0009, 4, 0.0075), FINISH.steel, place([0, 0, -0.086]))
  .add(tube(0.0108, 0.0067, -0.089, -0.0862, 24), FINISH.ceramic).build();

function impeller(): BufferGeometry {
  const wheel = new Solid().add(turned([[0.0063, -0.1045], [0.0115, -0.1045], [0.0125, -0.0985], [0.036, -0.0965], [0.036, -0.0948], [0.0063, -0.0948], [0.0063, -0.1045]], 40), FINISH.milled);
  const bend = (radius: number) => 95 * Math.sqrt((0.036 - radius) / 0.024);
  const steps = Array.from({ length: 7 }, (_, i) => 0.0135 + (i * 0.0222) / 6);
  const vane = [...steps.map((r) => polar(r, bend(r) - 0.05 / r)), ...steps.toReversed().map((r) => polar(r, bend(r) + 0.05 / r))];
  for (let i = 0; i < 7; i++) wheel.add(cut(vane, 0.0076, [], 0.0002), FINISH.milled, place([0, 0, -0.1012], [0, 0, (i * 360 * DEGREE) / 7]));
  return wheel.build();
}

/** Where the hose is pushed on the suction pipe, and the way it leaves: away from the shaft and along it. */
const NECK: { end: Point; out: Point } = { end: [0.072, -0.103], out: [0.72, 0.69] };
function suctionCover(angle: number): BufferGeometry {
  const [r, z] = NECK.end;
  const screws = SNAIL.screws.map(([x, y]): Point => [x * Math.cos(angle * DEGREE) + y * Math.sin(angle * DEGREE), y * Math.cos(angle * DEGREE) - x * Math.sin(angle * DEGREE)]);
  const bend: Spot[] = [[0, 0, -0.1245], [0.022, 0, -0.127], [0.046, 0, -0.123], [r - 0.012, 0, z - 0.0115], [r, 0, z]];
  const flat = box([0.3, 0.3, 0.02], 0, [0, 0, SNAIL.cover + 0.01]);
  const seats = screws.map((at) => drum([...at, -0.14], [...at, SNAIL.cover - 0.0075], 0.0064, 0));
  const body = join(0.005, extrusion(hull(screws.flatMap((at) => circle(0.0068, 12, at))), SNAIL.cover - 0.0075, SNAIL.cover + 0.001), drum([0, 0, -0.133], [0, 0, -0.106], 0.026, 0.006), hose(bend, 0.0182, 0.0178));
  const inside = [hose([...bend.slice(0, 4), [r + 0.006, 0, z + 0.006]], 0.0145), drum([0, 0, -0.1245], [0, 0, -0.09], 0.0145, 0)];
  const mouth = aim([r, 0, z], [NECK.out[0], 0, NECK.out[1]]);
  return new Solid().put(sculpt(carve(0, body, ...inside, flat, ...seats), { error: 0.0003, cell: 0.0021, machined: [flat, ...seats] }))
    .add(turned([[0.0178, -0.004], [0.0178, 0.003], [0.0187, 0.0055], [0.0172, 0.008], [0.0148, 0.008], [0.0148, -0.002]], 28), FINISH.milled, mouth)
    .build().applyMatrix4(place([0, 0, 0], [0, 0, angle * DEGREE]));
}

function waterPulley(): BufferGeometry {
  const r = PULLEY.water;
  const windows = [0, 90, 180, 270].map((turn) => circle(0.0058, 16, polar(0.0275, turn)));
  return new Solid()
    .add(turned([[r - 0.0035, -0.0095], ...ribbed(r), [r - 0.0035, 0.0095], [r - 0.0035, -0.0095]], 48), HARD_BLACK)
    .add(cut(circle(r - 0.0033, 48), 0.0032, [circle(0.008, 20), ...windows], 0.0004), HARD_BLACK, place([0, 0, 0.0006])).build();
}

// Thermostat housing, on the front cover. z = 0 is the face of the cover.

const THERMO = { neck: [0.044, 0.026], screws: [[0.0165, 0.0245], [-0.0165, -0.0245]], sender: [-0.021, 0, 0.0185] } as const;
const thermostatAxes = ({ front }: Sizes, { thermostat: at, neck = 0 }: Plan) => SECTION.put([...at, front + 0.0425], [0, 0, neck * DEGREE]);

function thermostat(sizes: Sizes, plan: Plan): Part[] {
  const group = "Water pump";
  const at = thermostatAxes(sizes, plan);
  const away = (x: number) => way(x, sizes.spec.id === "v6" ? 0 : 0.08, 0);
  return [
    { group, name: "Thermostat housing", spec: "Cast aluminium", job: "The hot water of the whole engine leaves here.", shape: thermostatHousing, places: one(at, away(0.68)) },
    { group, name: "Thermostat", spec: "Opens at 82 °C", inside: true, job: "Wax melts, expands and pushes the valve open. Until then the water stays in the engine and warms it up.", shape: thermostatValve, places: one(at, away(0.63)) },
    { group, name: "Thermostat screw", spec: "M6 × 20", job: "Two are enough: the water is under little more than 1 bar.", shape: () => bolt(6, 20), places: THERMO.screws.map(([a, b]) => ({ at: after(at, [a, b, 0.0088]), away: away(0.76) })) },
  ];
}
function thermostatHousing(): BufferGeometry {
  const [nx, nz] = THERMO.neck;
  const plate = extrusion(hull([...circle(0.023, 24), ...THERMO.screws.flatMap((at) => circle(0.0078, 12, at))]), 0, 0.0088);
  const seats = THERMO.screws.map((at) => drum([...at, 0.0086], [...at, 0.05], 0.0064, 0));
  const body = join(0.004, plate, spun([[0, 0], [0.0225, 0], [0.0225, 0.022], [0.019, 0.029], [0.01, 0.033], [0, 0.0335]]), hose([[0, 0, 0.018], [0.018, 0, 0.0235], [nx, 0, nz + 0.0025]], 0.0195, 0.018), drum([-0.014, 0, 0.0185], [-0.0215, 0, 0.0185], 0.0098));
  const holes = [hose([[0, 0, 0.018], [0.018, 0, 0.0235], [nx + 0.02, 0, nz + 0.006]], 0.0152), drum([0, 0, -0.01], [0, 0, 0.018], 0.0165, 0)];
  const base = box([0.2, 0.2, 0.02], 0, [0, 0, -0.01]);
  return sculpt(carve(0, body, ...holes, base, ...seats), { error: 0.0003, cell: 0.0017, machined: [base, ...seats] });
}
const thermostatValve = () => new Solid()
  .add(tube(0.0162, 0.0125, 0.0005, 0.0025, 28), FINISH.bronze)
  .add(turned([[0.0126, 0.001], [0.0126, 0.0022], [0.004, 0.0052], [0, 0.0052]], 24), FINISH.steel)
  .add(rod(0.0042, -0.0125, 0.004, 16), FINISH.copper)
  .add(spring(0.0075, 0.0007, 5, 0.0135), FINISH.steel, place([0, 0, -0.0135])).build();

// Alternator. z = 0 is the middle of the pulley.

const LUGS: readonly Point[] = [[0.049, 0.043], [0.049, -0.043]];
const TIES = [100, 180, 260];
/** Far enough back to stand on the block; the timing case reaches back beside the bank that stands behind the other. */
const ALTERNATOR_FEET = [[0.052, -0.1], [0.052, -0.145], [-0.052, -0.1], [-0.052, -0.145]] as const;

function alternator({ front, spec }: Sizes, { alternator: mount }: Plan): Part[] {
  const group = "Alternator";
  const at = axesOf(mount, front + RIBS);
  const spin = spinning(at, DAMPER / PULLEY.alternator);
  const aside = mount.turn === 0 ? 0.52 : ({ "flat-6": 0.42, v6: 0.15 }[spec.id] ?? 0.34);
  const move = (along: number) => off(mount, aside, along);
  const near = (more: number, along = 0) => off(mount, 0.45 * aside + more, along);
  const inside = true;
  return [
    { group, name: "Alternator front housing", spec: "Die-cast aluminium", casing: true, job: "Holds the front bearing. A fan blows air through its slots, because hot copper makes less current.", shape: alternatorFront, places: one(at, move(0.1)) },
    { group, name: "Stator", spec: "36 slots, copper wire", job: "The current is made here: 150 amperes for ignition, pumps and the engine computer.", shape: stator, places: one(at, move(-0.09)) },
    { group, name: "Rotor", spec: "Twelve claw poles, two fans", inside, job: "A magnet that can be adjusted: the regulator sends a few amperes through its winding.", shape: rotor, places: one(spin, move(0)) },
    { group, name: "Alternator bearing", spec: "17 × 38 × 11 mm, sealed", inside, job: "Turns more than twice as fast as the crankshaft.", shape: () => bearing(0.0188, 0.0085, 0.011), places: one(after(at, [0, 0, -0.0245]), move(0.05)) },
    { group, name: "Alternator rear housing", spec: "Die-cast aluminium", casing: true, job: "Carries the rear bearing and the diodes that turn alternating into direct current.", shape: alternatorRear, places: one(at, move(-0.17)) },
    { group, name: "Voltage regulator", spec: "14.2 volts, with brushes", job: "Two carbon brushes lead current to the rotor. More current, more voltage.", shape: voltageRegulator, places: one(at, move(-0.25)) },
    { group, name: "Housing through-bolt", spec: "M5 × 65", job: "Three of them pull front and rear housing together over the stator.", shape: () => bolt(5, 65, "socket", FINISH.zinc), places: TIES.map((angle) => ({ at: after(at, [...polar(0.0475, angle), -0.0195]), away: move(0.22) })) },
    { group, name: "Alternator pulley", spec: "56 mm, six ribs", job: "Small, so that the battery is charged even when the engine idles.", shape: alternatorPulley, places: one(spin, move(0.29)) },
    { group, name: "Alternator pulley nut", spec: "M16", job: "Holds the pulley by friction alone, so it is tightened hard.", shape: () => nut(16, FINISH.zinc), places: one((crank) => spin(crank).multiply(place([0, 0, 0.0093])), move(0.35)) },
    { group, name: "Alternator bracket", spec: "Cast aluminium", job: "Heavy for its size: a thin bracket would hum, crack and drop the alternator into the belt.", shape: () => alternatorBracket(mount.wall), places: one(at, near(0)) },
    { group, name: "Alternator bolt", spec: "M8 × 75", job: "Two long bolts clamp both housings to the bracket.", shape: () => bolt(8, 75, "hex", FINISH.zinc), places: LUGS.map(([x, y]) => ({ at: after(at, [x, y, -0.0275]), away: near(0, 0.2) })) },
    { group, name: "Alternator bracket bolt", spec: "M8 × 25", job: "Bolts the bracket of the alternator to the engine.", shape: () => bolt(8, 25), places: ALTERNATOR_FEET.map(([y, z]) => ({ at: after(at, [mount.wall - 0.009, y, z], TO_WALL), away: near(0.06) })) },
  ];
}

/** Half of the case, from its closed face to its open rim, with a lug between two heights. Slots let the air through its face and its rim. */
function alternatorShell(face: number, open: number, lug: Point): BufferGeometry {
  const up = Math.sign(face - open);
  const middle = (lug[0] + lug[1]) / 2;
  const ties = TIES.map((angle) => polar(0.0475, angle));
  const shell = spun([[0, open], [0.0535, open], [0.0535, face - up * 0.011], [0.051, face - up * 0.005], [0.045, face - up * 0.0012], [0.024, face], [0.0215, face + up * 0.003], [0, face + up * 0.003]]);
  const body = join(0.003, shell, ...LUGS.flatMap(([x, y]) => [drum([x, y, lug[0]], [x, y, lug[1]], 0.0105), bar([x, y, middle], [0.62 * x, 0.62 * y, middle], 0.007)]),
    ...ties.map((at) => drum([...at, open], [...at, face - up * 0.0015], 0.0062)));
  const busy = [...TIES, 41, 319];
  const slots = Array.from({ length: 15 }, (_, i) => 24 * i + 12).filter((angle) => busy.every((at) => Math.abs(at - angle) > 11)).flatMap((angle) => {
    const turn = new Matrix4().makeRotationZ(angle * DEGREE);
    return [moved(box([0.014, 0.0056, 0.02], 0.002, [0.0335, 0, face]), turn), moved(box([0.02, 0.0066, 0.013], 0.002, [0.055, 0, open + up * 0.0145]), turn)];
  });
  const room = spun([[0, open - up * 0.01], [0.0495, open - up * 0.01], [0.0495, face - up * 0.009], [0.045, face - up * 0.0045], [0, face - up * 0.0045]]);
  const through = (at: Point, radius: number) => drum([...at, -0.2], [...at, 0], radius, 0);
  const holes = [...LUGS.map((at) => through(at, 0.0042)), ...ties.map((at) => through(at, 0.0026)), drum([0, 0, face - up * 0.013], [0, 0, face - up * 0.0015], 0.0189, 0), through([0, 0], 0.0095)];
  const bright = [drum([0, 0, face + up * 0.0024], [0, 0, face + up * 0.01], 0.023, 0), ...LUGS.flatMap(([x, y]) => lug.map((z) => drum([x, y, z - 0.0004], [x, y, z + 0.0004], 0.011, 0)))];
  const seat = drum([0, 0, face - up * 0.012], [0, 0, face - up * 0.002], 0.0225);
  return sculpt(carve(0, join(0, carve(0, body, room, ...slots), seat), ...holes), { error: 0.0003, cell: 0.0019, machined: bright });
}
const alternatorFront = () => alternatorShell(-0.0195, -0.052, [-0.047, -0.0275]);
const alternatorRear = () => alternatorShell(-0.112, -0.0785, [-0.1015, -0.087]);

function stator(): BufferGeometry {
  const [outer, inner, from, to] = [0.0525, 0.0375, -0.078, -0.0525];
  const sheets = Array.from({ length: 9 }, (_, i) => from + ((to - from) * i) / 9).flatMap((z): Point[] => [[outer, z + 0.0002], [outer, z + 0.0022], [outer - 0.0005, z + 0.0025]]);
  const body = new Solid().add(turned([[inner, from], [outer - 0.0004, from], ...sheets, [outer - 0.0004, to], [inner, to], [inner, from]], 40), { ...FINISH.steel, colour: "#7d8187" });
  const wire: Finish = { ...FINISH.copper, colour: "#a8522c", rough: 0.28 };
  // The coils bulge out of the iron at both ends, each over the next one.
  for (let i = 0; i < 24; i++) for (const [z, up] of [[to, 1], [from, -1]] as const) {
    const at = (angle: number, radius: number, height: number): Spot => [...polar(radius, 15 * i + angle), z + up * height];
    body.add(pipe([at(0, 0.0405, -0.001), at(3, 0.0408, 0.0055), at(12, 0.0428, 0.0088), at(21, 0.0448, 0.0055), at(24, 0.0452, -0.001)], 0.0021, 6, 5), wire);
  }
  return body.build();
}

function rotor(): BufferGeometry {
  const body = new Solid()
    .add(turned([[0, -0.1235], [0.0065, -0.1235], [0.0072, -0.1228], [0.0072, -0.112], [0.0083, -0.111], [0.0083, 0.0095]], 24), FINISH.turned)
    .add(turned([[0.0078, 0.0092], [0.0078, 0.0245], [0.007, 0.0255], [0, 0.0255]], 20), { ...FINISH.turned, pitch: 0.0015 })
    .add(turned([[0.0245, -0.077], [0.0285, -0.0765], [0.0285, -0.0545], [0.0245, -0.054]], 32), { ...FINISH.copper, colour: "#9a4a28", pitch: 0.0012 });
  for (const z of [-0.1195, -0.1145]) body.add(tube(0.0078, 0.007, z - 0.0017, z + 0.0017, 20), FINISH.copper);
  const star = Array.from({ length: 6 }, (_, i) => [polar(0.0225, 60 * i - 30), polar(0.0355, 60 * i - 17), polar(0.0355, 60 * i), polar(0.0355, 60 * i + 17)]).flat();
  /** A finger of a claw pole, pointing along z and getting narrower. */
  const claw = cut([[-0.003, -0.0095], [0.026, -0.0042], [0.026, 0.0042], [-0.003, 0.0095]], 0.006, [], 0.0007)
    .applyMatrix4(new Matrix4().makeBasis(way(0, 0, 1), way(0, 1, 0), way(-1, 0, 0)).setPosition(0.0325, 0, 0));
  for (const [z, over, turn] of [[-0.0505, Math.PI, 0], [-0.0805, 0, 30]] as const) {
    body.add(cut(star, 0.0075, [circle(0.0083, 16)], 0.0006), FINISH.steel, place([0, 0, z], [0, 0, turn * DEGREE]));
    for (let i = 0; i < 6; i++) body.add(claw, FINISH.steel, place([0, 0, z], [0, 0, (turn + 60 * i) * DEGREE]).multiply(place([0, 0, 0], [over, 0, 0])));
  }
  for (const [z, up] of [[-0.0445, 1], [-0.0872, -1]] as const) {
    body.add(cut(circle(0.0325, 28), 0.0012, [circle(0.0085, 14)]), FINISH.steel, place([0, 0, z]));
    // Blades stand at uneven distances, so the fan does not whistle.
    for (let i = 0; i < 11; i++) body.add(brick(0.013, 0.0012, 0.006), FINISH.steel, place([0, 0, 0], [0, 0, ((i * 360) / 11 + (i % 3) * 4) * DEGREE]).multiply(place([0.0262, 0, z + up * 0.0032], [0, 0, 0.5])));
  }
  return body.build();
}

const voltageRegulator = () => new Solid()
  .add(cut(hull([...arc(0.043, 95, 265, 18), ...arc(0.012, -60, 60, 6)]), 0.013, [circle(0.0088, 18)], 0.0012), FINISH.plastic, place([0, 0, -0.1222]))
  .add(cut([...arc(0.036, 120, 170, 8), ...arc(0.022, 170, 120, 6)], 0.0025, [], 0.0004), FINISH.milled, place([0, 0, -0.1294]))
  .add(rod(0.0036, -0.146, -0.115, 14), { ...FINISH.copper, pitch: 0.00125 }, place([-0.022, -0.022, 0]))
  .add(cut(circle(0.0072, 6), 0.006, [circle(0.0034, 12)], 0.0005), FINISH.zinc, place([-0.022, -0.022, -0.1335]))
  .add(tube(0.0095, 0.0075, -0.142, -0.128, 18), LATCH, place([-0.022, -0.022, 0]))
  .put(solid(stamped("BAT", 0.005), PAINTED), place([-0.0265, -0.0085, -0.1287], REARWARD))
  .build();

const alternatorPulley = () => {
  const r = PULLEY.alternator;
  return solid(turned([
    [0.0083, -0.0145], [0.0135, -0.0145], [0.0145, -0.0105], [r - 0.002, -0.0095], ...ribbed(r), [r - 0.004, 0.0095], [r - 0.006, 0.007], [0.0155, 0.007], [0.0145, 0.0092], [0.0083, 0.0092], [0.0083, -0.0145],
  ], 44), FINISH.turned);
};

/** For webs drawn along the shaft and away from the wall. */
const LYING = new Matrix4().makeBasis(way(0, 0, 1), way(-1, 0, 0), way(0, -1, 0));

function alternatorBracket(wall: number): BufferGeometry {
  const [near, far] = [-0.0865, -0.0485];
  const arms = LUGS.flatMap(([x, y]) => [
    drum([x, y, near], [x, y, far], 0.0112),
    moved(extrusion([[near, -x], [far, -x], [-0.094, 0.004 - wall], [-0.15, 0.004 - wall]], y - 0.006, y + 0.006), LYING),
  ]);
  const body = join(0.004, box([0.012, 0.124, 0.064], 0.004, [wall - 0.005, 0, -0.1225]), ...arms, moved(extrusion([[-0.0865, -0.06], [-0.0785, -0.06], [-0.0925, 0.002 - wall], [-0.1005, 0.002 - wall]], -0.043, 0.043), LYING));
  // A window where the bracket is high enough for one.
  const window = wall > 0.09 ? [extrusion(rounded(wall - 0.086, 0.05, 0.004, [(wall + 0.066) / 2, 0]), -0.12, 0)] : [];
  const base = box([0.05, 0.4, 0.4], 0, [wall + 0.025, 0, 0]);
  const seats = ALTERNATOR_FEET.map(([y, z]) => drum([wall - 0.03, y, z], [wall - 0.009, y, z], 0.0085, 0));
  const ends = LUGS.flatMap(([x, y]) => [drum([x, y, far], [x, y, far + 0.01], 0.0135, 0), drum([x, y, near - 0.01], [x, y, near], 0.0135, 0)]);
  return sculpt(carve(0, body, ...window, base, ...seats, ...ends, ...LUGS.map((at) => drum([...at, -0.2], [...at, 0], 0.0042, 0))), { error: 0.0003, cell: 0.0021, machined: [base, ...seats, ...ends] });
}

// Dry sump pump. z = 0 is the middle of its pulley.

const GEAR = { teeth: 10, wide: 0.0255 };
/** Middle of a stage along the shaft: 0 = the pressure stage, 1 to 3 = the scavenge stages. */
const stageAt = (stage: number) => PUMP.front - PUMP.plate - PUMP.stage * (stage + 0.5);
const PUMP_END = stageAt(3.5);
/** Oil comes in on one side of the gears and leaves on the other; the ports of both outlets lie side by side, so that their hoses can pass. */
const PORTS: readonly (readonly [stage: number, side: 1 | -1])[] = [[0, -1], [1, -1], [2, -1], [3, -1], [0, 1], [3, 1]];
const portAt = (stage: number, side: 1 | -1, out = 0): Spot => [side < 0 ? 0 : stage ? -0.016 : 0.014, side * (PUMP.half[1] + out), stageAt(stage)];
const PUMP_BOLTS = sides.flatMap((x) => sides.map((y): Point => [0.0415 * x, 0.0238 * y]));
const PUMP_FEET = sides.flatMap((y) => [-0.098, -0.174].map((z): Point => [0.042 * y, z]));
const pumpOutline = () => rounded(2 * PUMP.half[0], 2 * PUMP.half[1], 0.0085);
const pumpAxes = ({ front }: Sizes, { pump }: Plan) => axesOf(pump, front + TEETH);

function oilPump(sizes: Sizes, plan: Plan): Part[] {
  const { pump } = plan;
  const group = "Dry sump pump";
  const at = pumpAxes(sizes, plan);
  const ratio = DRIVE.crank / DRIVE.pump;
  const [driver, idler] = [-PUMP.apart, PUMP.apart];
  const aside = clearOf(sizes).pump;
  const move = (along: number) => off(pump, aside, along);
  const slot = (stage: number) => -0.02 - 0.12 * stage;
  const stages = [0, 1, 2, 3];
  const inside = true;
  return [
    { group, name: "Pump front plate", spec: "Billet aluminium", job: "Carries the front bearings and the shaft seal.", shape: pumpFront, places: one(at, move(0.1)) },
    { group, name: "Pressure stage", spec: "Billet aluminium, 60 litres a minute", casing: true, job: "Takes oil from the tank and presses it at 6 bar through cooler and filter to the bearings.", shape: () => pumpStage("P"), places: one(after(at, [0, 0, stageAt(0)]), move(slot(0))) },
    { group, name: "Scavenge stage", spec: "Billet aluminium, three in a row", casing: true, job: "Sucks one corner of the sump dry. Together they could move far more than the engine gets, so half is air.", shape: () => pumpStage("S"), places: [1, 2, 3].map((stage) => ({ at: after(at, [0, 0, stageAt(stage)]), away: move(slot(stage)) })) },
    {
      group, name: "Pump gear", spec: `${GEAR.teeth} teeth, hardened steel`, inside, job: "Oil travels around the outside, in the gaps between teeth and housing. Between the gears nothing gets back.", shape: pumpGear,
      places: stages.flatMap((stage) => [
        { at: spinning(after(at, [driver, 0, stageAt(stage) + 0.002]), ratio), away: move(slot(stage) + 0.055) },
        { at: spinning(after(at, [idler, 0, stageAt(stage) + 0.002]), -ratio, Math.PI / GEAR.teeth), away: move(slot(stage) + 0.055) },
      ]),
    },
    { group, name: "Pump drive shaft", spec: "12 mm, ground steel, keyed", inside, job: "One shaft turns all four stages.", shape: () => pumpShaft(0.0245), places: one(spinning(after(at, [driver, 0, 0]), ratio), off(pump, aside + 0.12)) },
    { group, name: "Idler shaft", spec: "12 mm, ground steel", inside, job: "The second gear of every stage turns with it.", shape: () => pumpShaft(-0.0165), places: one(spinning(after(at, [idler, 0, 0]), -ratio), off(pump, aside + 0.2)) },
    { group, name: "Section seal", spec: "Rubber cord, 1.8 mm", inside, job: "Lies in a groove between two sections, so that a scavenge stage sucks oil and not air.", shape: sectionSeal, places: stages.map((stage) => ({ at: after(at, [0, 0, stageAt(stage - 0.5)]), away: move(slot(stage) + 0.03) })) },
    { group, name: "Pump end plate", spec: "Billet aluminium", job: "Closes the pump and carries the rear bearings.", shape: pumpBack, places: one(after(at, [0, 0, PUMP_END - 0.006]), move(slot(4) + 0.03)) },
    { group, name: "Pump through-bolt", spec: "M6 × 150", job: "Four of them hold the whole pump together.", shape: () => bolt(6, 150), places: PUMP_BOLTS.map((spread) => ({ at: after(at, [...spread, PUMP.front]), away: move(0.42) })) },
    {
      group, name: "Pump port union", spec: "Dash 12, anodised", job: "Oil hoses are screwed on here. The cone seals metal on metal.", shape: union,
      places: PORTS.map(([stage, side]) => ({ at: after(at, portAt(stage, side), [(-side * Math.PI) / 2, 0, 0]), away: move(slot(stage)).addScaledVector(way(0, 0, 0).setFromMatrixColumn(at, 1), 0.05 * side) }))
        // Under braking all the oil runs to the front of a short sump, so there the first stage draws from its front wall.
        .concat(sizes.layout.throws.length > 4 ? [] : [{ at: CAR.put(sumpNose(sizes), [0, Math.PI / 2, 0]), away: way(0.12, 0, -0.8) }]),
    },
    { group, name: "Oil pump pulley", spec: `${DRIVE.pump} teeth, hard anodised`, job: "Slows the pump down to two thirds of engine speed, or the oil would foam between the gears.", shape: pumpPulley, places: one(spinning(after(at, [driver, 0, 0]), ratio), move(0.21)) },
    { group, name: "Oil pump pulley nut", spec: "M12", job: "Holds the pulley on its key.", shape: () => new Solid().put(washer(12)).put(nut(12, FINISH.zinc), place([0, 0, 0.0019])).build(), places: one(spinning(after(at, [driver, 0, 0.0101]), ratio), move(0.28)) },
    { group, name: "Pump bracket", spec: "Billet aluminium", job: "Holds the pump on the side of the engine and keeps its belt tight.", shape: () => pumpBracket(pump.wall), places: one(at, off(pump, 0.5 * aside)) },
    { group, name: "Pump bracket bolt", spec: "M8 × 25", job: "Thin plates under the bracket let the mechanic set the tension of the belt.", shape: () => bolt(8, 25), places: PUMP_FEET.map(([y, z]) => ({ at: after(at, [pump.wall - 0.0088, y, z], TO_WALL), away: off(pump, 0.5 * aside + 0.07) })) },
  ];
}

const sumpNose = ({ length, rail }: Sizes): Spot => [length / 2 - 0.005, -0.052, rail.z - 0.047];

/** Where the two gears run. */
const chamber = (grow = 0) => hull(sides.flatMap((side) => circle(0.0222 + grow, 26, [side * PUMP.apart, 0])));
const pumpHoles = () => PUMP_BOLTS.map((at) => circle(0.0032, 8, at));

/** One slice of the pump, open to the front, with a floor in the back. */
function pumpStage(mark: string): BufferGeometry {
  const [half, floor] = [PUMP.stage / 2, 0.004];
  const [wide, high] = PUMP.half;
  const body = new Solid()
    .add(cut(pumpOutline(), PUMP.stage - floor, [chamber(), ...pumpHoles()], 0.0006), BILLET, place([0, 0, floor / 2]))
    .add(cut(pumpOutline(), floor, [...sides.map((side) => circle(0.0062, 16, [side * PUMP.apart, 0])), ...pumpHoles()], 0.0004), BILLET, place([0, 0, floor / 2 - half]));
  const port = place([0, 0.001 - high, 0], [Math.PI / 2, 0, 0]);
  return body.add(turned([[0.0145, -0.001], [0.0145, 0.0008], [0.0138, 0.0014], [0.0092, 0.0014], [0.0092, -0.004]], 24), FINISH.turned, port).add(thread(18.4, 20), DARK, port).put(solid(stamped(mark, 0.011), HARD_BLACK), place([-wide, -0.0055, -0.0045], TO_WALL)).build();
}

const pumpFront = () => new Solid()
  .add(cut(pumpOutline(), PUMP.plate, [circle(0.0062, 18, [-PUMP.apart, 0]), ...pumpHoles()], 0.0012), BILLET, place([0, 0, PUMP.front - PUMP.plate / 2]))
  .add(tube(0.0165, 0.0112, PUMP.front, PUMP.front + 0.002, 28), FINISH.turned, place([-PUMP.apart, 0, 0]))
  .add(tube(0.0112, 0.0063, PUMP.front - 0.002, PUMP.front + 0.0014, 24), { ...FINISH.rubber, colour: "#5a2f1c" }, place([-PUMP.apart, 0, 0]))
  .add(turned([[0.0125, PUMP.front], [0.012, PUMP.front + 0.0012], [0, PUMP.front + 0.0012]], 28), FINISH.turned, place([PUMP.apart, 0, 0]))
  .build();
const pumpBack = () => new Solid()
  .add(cut(pumpOutline(), 0.012, pumpHoles(), 0.0012), BILLET)
  .add(cut(chamber(-0.0075), 0.0014, [], 0.0005), FINISH.turned, place([0, 0, -0.0064]))
  .put(solid(stamped("DS4", 0.008), HARD_BLACK), place([0.012, -0.004, -0.0071], REARWARD)).build();
const pumpGear = () => new Solid().add(gear(GEAR.teeth, PUMP.apart, GEAR.wide, 0.006), { ...FINISH.steel, colour: "#8b8f95" })
  .add(turned([[0.0118, GEAR.wide / 2 + 0.0002], [0.006, GEAR.wide / 2 + 0.0002]], 20), FINISH.turned).build();
function pumpShaft(end: number): BufferGeometry {
  const plain = Math.min(end, 0.009);
  const shaft = new Solid().add(turned([[0, PUMP_END - 0.008], [0.0052, PUMP_END - 0.008], [0.0059, PUMP_END - 0.007], [0.0059, plain], [0.0054, plain + 0.0005], [0, plain + 0.0005]], 20), FINISH.turned);
  if (end > 0) shaft.add(turned([[0.0058, 0.0095], [0.0058, end - 0.001], [0.005, end], [0, end]], 18), { ...FINISH.turned, pitch: 0.00175 });
  // Keys drive the gears.
  for (const stage of [0, 1, 2, 3]) shaft.add(block(0.0025, 0.003, 0.017, 0.0004), FINISH.steel, place([0.0055, 0, stageAt(stage) + 0.002]));
  return shaft.build();
}
const sectionSeal = () => solid(new TubeGeometry(new CatmullRomCurve3(chamber(0.0028).map(([x, y]) => way(x, y, 0)), true), 44, 0.0009, 4, true), FINISH.rubber);
const pumpPulley = () => new Solid()
  .put(toothedPulley(DRIVE.pump, 0.006, HARD_BLACK, [0, 60, 120, 180, 240, 300].map((turn) => circle(0.0085, 14, polar(0.0275, turn)))))
  .add(tube(0.0145, 0.006, -0.0118, 0.0101, 28), HARD_BLACK).build();

function pumpBracket(wall: number): BufferGeometry {
  const inner = PUMP.half[0] + 0.0002;
  const middle = (wall + inner) / 2;
  const base = box([0.05, 0.4, 0.4], 0, [wall + 0.025, 0, 0]);
  const body = join(0.003, moved(extrusion(rounded(0.096, 0.104, 0.012), 0, 0.009), place([wall, 0, -0.136], TO_WALL)), box([wall - inner, 0.044, 0.104], 0.0015, [middle, 0, -0.105]));
  const holes = [-0.079, -0.105, -0.131].map((z) => drum([middle - 0.004, -0.1, z], [middle - 0.004, 0.1, z], Math.min(0.0085, (wall - inner) / 2 - 0.0045), 0));
  return sculpt(carve(0, body, ...holes, base, box([0.05, 0.4, 0.4], 0, [inner - 0.025, 0, 0])), { finish: BILLET, error: 0.0003, cell: 0.0021 });
}

// Oil cooler and filter share one head. z = 0 is its middle; the cooler sits in front, the filter behind.

/** Port for the oil that comes from the pump, and the seats of both senders. */
const INLET: Spot = [-0.008, 0.0325, 0];
/** Where water runs in and out, on the front plate of the heat exchanger. */
const WATER_TAILS = [[-0.0195, -0.021], [0.0195, -0.021]] as const;
const TAIL_END = 0.128;
function coolerMove(sizes: Sizes, { cooler }: Plan, along: number, more = 0): Vector3 {
  const [aside, up] = clearOf(sizes).cooler;
  return off(cooler, aside + more, along).add(way(0, 0, up));
}

function oilCooler(sizes: Sizes, plan: Plan): Part[] {
  const { cooler } = plan;
  const group = "Oil cooler and filter";
  const at = axesOf(cooler, cooler.x);
  const move = (along: number, more = 0) => coolerMove(sizes, plan, along, more);
  const bolts = sides.flatMap((y) => sides.map((z): Point => [cooler.pad + 0.026 * y, 0.027 * z]));
  return [
    { group, name: "Filter head", spec: "Cast aluminium", job: "Leads the oil from the pump through the cooler, then the filter, then through its foot into the block.", shape: () => filterHead(plan), places: one(at, move(0)) },
    { group, name: "Filter head bolt", spec: "M8 × 30", job: "Four bolts and an O-ring under the foot hold back 6 bar.", shape: () => bolt(8, 30, "hex", FINISH.zinc), places: bolts.map((spread) => ({ at: after(at, [cooler.wall - 0.0115, ...spread], TO_WALL), away: move(0, 0.1) })) },
    { group, name: "Oil filter", spec: "Spin-on, 10 micrometres", job: "Holds back particles thinner than a hair. After the race it is cut open and searched for metal.", shape: oilFilter, places: one(at, move(-0.2)) },
    { group, name: "Filter stud", spec: "3/4-16, hollow", inside: true, job: "The filter is screwed on it, and the clean oil comes back through its middle.", shape: () => solid(tube(0.0094, 0.0058, -0.042, 0.004, 24), { ...FINISH.steel, pitch: 0.0016 }), places: one(at, move(-0.075)) },
    { group, name: "Filter seal", spec: "Square rubber ring", inside: true, job: "Rubbed with oil before the filter goes on by hand.", shape: () => solid(cut(circle(0.0335, 40), 0.0045, [circle(0.0285, 40)], 0.0006), FINISH.rubber), places: one(after(at, [0, 0, -0.0215]), move(-0.12)) },
    { group, name: "Heat exchanger", spec: "Aluminium, 13 plates, brazed", job: "Oil and water flow between thin plates, one over the other. The water warms the oil at first and cools it later.", shape: heatExchanger, places: one(at, move(0.09)) },
    { group, name: "Heat exchanger bolt", spec: "M10 × 110, hollow", job: "Clamps the stack on the head and leads the oil back through its middle.", shape: () => new Solid().put(bolt(10, 110, "hex", FINISH.zinc)).put(washer(10), place([0, 0, -0.0016])).build(), places: one(after(at, [0, 0, 0.1016]), move(0.24)) },
  ];
}

function filterHead({ cooler: { wall, pad }, senders }: Plan): BufferGeometry {
  const web = extrusion(hull([...circle(0.026, 24), ...sides.flatMap((side) => circle(0.012, 12, [wall - 0.012, pad + 0.018 * side]))]), -0.0125, 0.0125, 0.002);
  const body = join(0.004, drum([0, 0, -0.022], [0, 0, 0.0215], 0.036, 0.0015), web, box([0.014, 0.078, 0.076], 0.004, [wall - 0.006, pad, 0]), drum([INLET[0], 0, 0], INLET, 0.0165),
    ...senders.map((angle) => drum([...polar(0.02, angle), 0], [...polar(SENDER.seat, angle), 0], 0.0105)));
  const faces = [drum([0, 0, 0.0188], [0, 0, 0.04], 0.042, 0), drum([0, 0, -0.04], [0, 0, -0.0193], 0.042, 0)];
  const base = box([0.05, 0.4, 0.4], 0, [wall + 0.025, 0, 0]);
  const seats = sides.flatMap((y) => sides.map((z) => drum([wall - 0.03, pad + 0.026 * y, 0.027 * z], [wall - 0.0115, pad + 0.026 * y, 0.027 * z], 0.0092, 0)));
  const pocket = hull([...circle(0.0055, 12, [0.036, pad * 0.5]), ...circle(0.0055, 12, [wall - 0.024, pad * 0.93])]);
  const pockets = wall > 0.07 ? [extrusion(pocket, 0.0075, 0.02), extrusion(pocket, -0.02, -0.0075)] : [];
  return new Solid().put(sculpt(carve(0, body, ...faces, base, ...seats, ...pockets, drum([0, 0, -0.03], [0, 0, 0.03], 0.0098, 0)), { error: 0.0003, cell: 0.0022, machined: [...faces, base, ...seats] }))
    .put(union(), place(INLET, [-Math.PI / 2, 0, 0])).build();
}

function oilFilter(): BufferGeometry {
  const can: Finish = { ...FINISH.plastic, colour: "#d7dade", rough: 0.32 };
  const flutes = Array.from({ length: 48 }, (_, i) => polar(i % 4 < 2 ? 0.0362 : 0.0345, 7.5 * i));
  return new Solid()
    .add(turned([[0.037, -0.0285], [0.0382, -0.0275], [0.0382, -0.0235], [0.0375, -0.0222], [0.0342, -0.0215], [0.0282, -0.0215], [0.0275, -0.0205], [0.0268, -0.0215], [0.0105, -0.0222]], 44), FINISH.zinc)
    .add(turned([[0, -0.1185], [0.022, -0.1185], [0.0305, -0.1165], [0.0345, -0.112], [0.036, -0.1075], [0.037, -0.099], [0.037, -0.0285]], 44), can)
    .add(cut(flutes, 0.013, [], 0.0012), can, place([0, 0, -0.1095]))
    .add(turned([[0.03725, -0.092], [0.03725, -0.083]], 44), FINISH.anodisedRed)
    .add(turned([[0.03725, -0.08], [0.03725, -0.0785]], 44), FINISH.anodisedBlue)
    .add(wrapped("OIL 10 MICRON", 0.0088, 0.0372), HARD_BLACK, place([0, 0, -0.066]))
    .add(cut(circle(0.0125, 6), 0.007, [], 0.0008), FINISH.zinc, place([0, 0, -0.1215]))
    .build();
}
/** Letters printed around a drum, on the side that looks away from the wall. */
function wrapped(text: string, height: number, radius: number): BufferGeometry {
  const letters = stamped(text, height);
  const [points, normals] = [letters.getAttribute("position"), letters.getAttribute("normal")];
  const half = (text.length * 5.6 * height) / 12;
  for (let i = 0; i < points.count; i++) {
    const angle = Math.PI + (points.getX(i) - half) / radius;
    const [cos, sin, out] = [Math.cos(angle), Math.sin(angle), radius + points.getZ(i)];
    points.setXYZ(i, out * cos, out * sin, points.getY(i));
    normals.setXYZ(i, cos, sin, 0);
  }
  return letters;
}

function heatExchanger(): BufferGeometry {
  const body = new Solid();
  const plate = cut(rounded(0.068, 0.074, 0.014), 0.0026);
  const gap = cut(rounded(0.063, 0.069, 0.012), 0.0034);
  for (let i = 0; i < 13; i++) body.add(plate, FINISH.milled, place([0, 0, 0.0205 + 0.006 * i])).add(gap, { ...FINISH.cast, colour: "#7f8388" }, place([0, 0, 0.0235 + 0.006 * i]));
  body.add(plate, FINISH.milled, place([0, 0, 0.0958])).add(turned([[0.018, 0.097], [0.017, 0.1], [0.0055, 0.1]], 32), FINISH.milled);
  for (const at of WATER_TAILS) {
    body.add(turned([[0.0118, 0.097], [0.0115, 0.0985], [0.0092, 0.0995], [0.0092, 0.121], [0.0101, 0.1235], [0.009, 0.1275], [0.0078, 0.128], [0.0072, 0.1275], [0.0072, 0.11], [0, 0.11]], 24), FINISH.milled, place([...at, 0]));
  }
  return body.put(solid(stamped("OIL H2O", 0.0048), DARK), place([0.0315, -0.015, 0.0971], [0, 0, Math.PI / 2])).build();
}

// Hoses

function hoses(sizes: Sizes, plan: Plan): Part[] {
  const { front, rail, length, spec, layout } = sizes;
  const group = "Hoses";
  const flat = spec.id === "flat-6";
  const goal = (name: keyof typeof COUPLINGS) => fromEngine(sizes, COUPLINGS[name]);
  /** Measured from the front face of the block. */
  const F = (x: number, y: number, z: number): Spot => [front + x, y, z];
  const still = new Matrix4();
  const [ahead, astern, outside]: Spot[] = [[1, 0, 0], [-1, 0, 0], [0, -1, 0]];

  // Oil
  const pump = pumpAxes(sizes, plan);
  const cooler = axesOf(plan.cooler, plan.cooler.x);
  const port = (stage: number, side: 1 | -1, turn?: Spot): End => {
    const at = (far: number) => pointIn(pump, portAt(stage, side, UNION + far));
    return { at: at(0), out: between(at(0), at(1)), turn };
  };
  const wells = layout.throws.length > 4 ? 3 : 2;
  const unions = Array.from({ length: wells }, (_, i): End => ({ at: [((wells - 1) / 2 - i) * ((length - 0.036) / wells), -(rail.y + 0.0085 + UNION), rail.z + sumpOf(sizes).tube - 0.001], out: outside, turn: ahead }));
  /** With two wells, the first stage draws from the front wall of the sump. */
  const nose = sumpNose(sizes);
  const intoNose: End = { at: step(nose, ahead, UNION), out: ahead, turn: outside };
  const scavenge = [1, 2, 3].map((stage, i) => () => {
    // The rear stage takes the nearest well, so the hoses do not cross.
    const well = unions[flat ? i : 2 - i] ?? intoNose;
    const [x, , z] = leaves(well);
    if (flat) {
      // Down over the front cover, because the exhaust fills the room below the cylinders. The hose to the rear well passes under it.
      const aisle = -0.215 - 0.024 * (i + 1);
      const below: Spot[][] = [[F(-0.005, -0.175, z - 0.003)], [F(0, -0.205, z - 0.007), [0.11, -0.158, z - 0.007], [0.075, -0.15, z - 0.003]],
        [F(0, -0.235, z - 0.012), [0.115, -0.2, z - 0.026], [0.05, -0.2, z - 0.034], [-0.035, -0.185, z - 0.034]]];
      return braided(port(stage, -1), [F(0.012 - 0.02 * i, aisle + 0.004, 0.146), F(0.05, aisle, 0.122), F(0.0635, aisle, 0.075), F(0.0635, aisle, -0.07), F(0.052, aisle + 0.012, -0.11), ...below[i]],
        i === 2 ? { ...well, turn: [0.6, 0, -0.8] } : well, 0.0098);
    }
    const start = port(stage, -1, stage === 3 && !v6 ? astern : [0, 1, 0]);
    if (well === intoNose) return braided(start, [], well, 0.0098);
    // The longest one runs close to the wall of the sump.
    const [far, lane, height] = stage === 3 ? [0.03, rail.y + 0.054, z - 0.01] : well === unions[wells - 1] ? [0.05, rail.y + 0.034, z - 0.027] : [0.05, rail.y + 0.058, z - 0.025];
    const from = leaves(start)[0];
    return braided(start, [[from - far, -lane, height], ...(from - x > 0.2 ? [[x + 0.09, -lane, height] as Spot] : [])], well, 0.0098);
  });
  const [tankAt, feedAt] = [goal("oilToTank"), goal("oilToPump")];
  const beside = ([x, y, z]: Spot, far: number): Spot => [x, y + far, z];
  const inlet: End = { at: pointIn(cooler, [INLET[0], INLET[1] + UNION, 0]), out: flat ? [0, 1, 0] : [0, 0, 1], turn: ahead };
  const [px, py, pz] = port(0, 1).at;
  const pressure = () => braided(port(0, 1, astern), flat ? [] : v6 ? [[px - 0.09, py + 0.003, pz + 0.02]] : [[px - 0.075, py + 0.012, pz + 0.032], [px - 0.13, py + 0.008, pz + 0.018]], inlet, 0.0098);
  const v6 = spec.id === "v6";
  const [tx, ty, tz] = port(3, 1).at;
  const toTank = () => (flat ? braided(port(3, 1, [0, 0, 1]), [F(0.02, -0.13, 0.225), F(0.06, -0.235, 0.205), F(0.09, -0.33, 0.13), beside(tankAt, 0.08), beside(tankAt, COUPLER.oil)], null, 0.0098)
    : v6 ? braided(port(3, 1, ahead), [[front + 0.09, ty - 0.006, tz + 0.024], [front + 0.182, -0.28, 0.056], beside(tankAt, 0.09), beside(tankAt, COUPLER.oil)], null, 0.0098)
      : braided(port(3, 1, outside), [[(tx + tankAt[0]) / 2, (ty + tankAt[1]) / 2 - 0.02, tz + 0.034], beside(tankAt, 0.085), beside(tankAt, COUPLER.oil)], null, 0.0098));
  const fz = port(0, -1).at[2] - 0.021;
  const [mount] = fromEngine(sizes, [ENGINE_MOUNTS.x, ENGINE_MOUNTS.y, ENGINE_MOUNTS.z]);
  const fromTank = () => (flat ? braided(port(0, -1, ahead), [F(0.12, -0.235, 0.13), F(0.115, -0.33, 0.03), beside(feedAt, 0.085), beside(feedAt, COUPLER.oil)], null, 0.0098)
    : v6 ? braided(port(0, -1, ahead), [[front + 0.13, -0.27, fz], [front + 0.185, -0.38, fz + 0.035], beside(feedAt, 0.085), beside(feedAt, COUPLER.oil)], null, 0.0098)
      // In front of the engine mount the pump sits too far ahead for the straight way, so the hose passes under the arm first.
      : braided(port(0, -1, outside), [...(px > mount + 0.02 ? [[px - 0.045, -0.265, fz + 0.006], [mount - 0.052, -0.305, fz + 0.004]] : [[(px + feedAt[0]) / 2, -0.345, fz - 0.002]]) as Spot[], beside(feedAt, 0.075), beside(feedAt, COUPLER.oil)], null, 0.0098));

  // Water
  const suction = after(axesOf(plan.water, front + RIBS), [0, 0, 0], [0, 0, neckAngle(plan.water) * DEGREE]);
  const neck = (far: number) => pointIn(suction, [NECK.end[0] + NECK.out[0] * far, 0, NECK.end[1] + NECK.out[1] * far]);
  const [hot, cold] = [goal("waterOut"), goal("waterBack")];
  const behind = ([x, y, z]: Spot, more = -0.012): Spot => [x - COUPLER.water - more, y, z];
  /** Behind the couplings of the longest engines lies the front cover, so their hoses come from below. The V12 fills the niche in the wall of the
   *  cockpit: one of its hoses climbs between belt and mount, the other passes over the coupling. */
  const roomy = hot[0] - front > 0.12;
  const longest = spec.id === "v12";
  /** The hoses of the V6 pass in front of its charge pipes. */
  const cool: Spot[] = flat
    ? [neck(-0.008), neck(0.02), F(0.03, 0.12, 0.292), F(0.09, 0.02, 0.3), F(0.13, -0.12, 0.27), F(0.165, -0.24, 0.212), behind(cold, 0.02), behind(cold)]
    : longest ? [neck(-0.008), neck(0.02), F(0.018, 0.12, -0.131), F(0.018, 0, -0.131), F(0.018, -0.16, -0.131), F(0.028, -0.25, -0.128), F(0.043, -0.3, -0.085), F(0.041, -0.305, 0.01),
      [cold[0] - 0.045, -0.31, 0.075], [cold[0] - 0.1, -0.312, 0.135], [cold[0] - 0.095, -0.303, 0.183], behind(cold)]
    : [neck(-0.008), neck(0.02), F(0.045, plan.water.at[0] - 0.03, -0.136), F(0.085, 0.09, -0.132), F(0.098, -0.05, -0.127),
      ...(v6 ? [F(0.155, -0.18, -0.128), F(0.225, -0.255, -0.08), F(0.243, -0.262, 0.03), F(0.238, -0.288, 0.13), behind(cold, 0.03)]
        : [F(roomy ? 0.11 : 0.1, -0.19, -0.127), F(roomy ? 0.11 : 0.1, -0.263, -0.108),         // In the shortest engine the arm of the mount leaves no room beside the belt, only in front of it.
        ...(spec.id === "i4" ? [F(0.131, -0.262, -0.05), F(0.125, -0.262, 0.05)] : [F(roomy ? 0.108 : 0.1, -0.287, -0.05), F(0.1, -0.285, 0.05)])]),
      ...(v6 ? [] : roomy ? [F(0.095, -0.302, 0.14), behind(cold, 0.018)] : [[cold[0] - 0.07, -0.312, 0.12], [cold[0] - 0.075, -0.303, 0.18]] as Spot[]), behind(cold)];
  const [hy, hz] = plan.thermostat;
  const outlet = (far: number) => pointIn(thermostatAxes(sizes, plan), [THERMO.neck[0] + 0.97 * far, 0, THERMO.neck[1] + 0.0025 + 0.25 * far]);
  const warm: Spot[] = [outlet(-0.012), outlet(0.02), ...(v6 ? [F(0.13, 0.226, 0.232), [hot[0] - COUPLER.water - 0.05, 0.285, hot[2] + 0.012]] as Spot[] : roomy
    ? [[front + 0.105, Math.max(hy + 0.08, 0.24), (hz + hot[2]) / 2], [hot[0] - COUPLER.water - 0.03, 0.292, hot[2] - 0.004]] as Spot[]
    : longest ? [F(0.076, 0.235, 0.247), [hot[0] - 0.005, 0.29, 0.262], [hot[0] - 0.066, 0.311, 0.258], [hot[0] - 0.105, 0.314, 0.226], [hot[0] - 0.09, 0.305, 0.194], behind(hot)] as Spot[]
    : [F(0.058, 0.25, 0.14), F(0.05, 0.32, 0.1), F(-0.03, 0.345, 0.11), [hot[0] - 0.088, 0.325, 0.16], behind(hot, 0.014)] as Spot[]), behind(hot)];
  const bore = 0.0215;
  const coolAway = way(0.77, 0, flat ? 0.25 : -0.12);
  const warmAway = way(0.75, 0.16, 0.05);
  const clamps = [cool, warm].flatMap((line, i) => [line.slice(0, 2), line.slice(-2).toReversed()].map(([from, to], end): Place => ({
    at: aim(further(from, to, 0.012), between(from, to)), away: (i ? warmAway : coolAway).clone().add(way(end ? 0.06 : -0.08, 0, 0)),
  })));
  // A side stream of the cool water flows through the heat exchanger.
  const path = curveOf(cool).getSpacedPoints(80);
  const streams = WATER_TAILS.map(([x, y], i): Spot[] => {
    const tail = pointIn(cooler, [x, y, TAIL_END - 0.016]);
    if (flat) return [tail, [tail[0] + 0.02, tail[1], tail[2]], [tail[0] + 0.038, tail[1] + 0.03, 0.205 - 0.02 * i], [tail[0] + 0.05, -0.072 - 0.014 * i, 0.252], F(-0.01, -0.05 - 0.01 * i, 0.27), further(spot(path[22 + 8 * i]), F(-0.01, -0.05 - 0.01 * i, 0.27), 0.016)];
    const tee = path.slice(20, 64).reduce((best, at) => (Math.abs(at.y - tail[1]) < Math.abs(best.y - tail[1]) ? at : best));
    const height = v6 && i ? -0.158 : -0.134;
    return [tail, [tail[0] + 0.02, tail[1], tail[2] - 0.002], [tail[0] + (v6 ? 0.095 : 0.06), tail[1], height], [tee.x - 0.08, tail[1], height], [tee.x - 0.04, tail[1], height + 0.003], further(spot(tee), [tee.x - 0.04, tail[1], height + 0.003], 0.016)];
  });

  // Fuel
  const { feeds, back: spill } = fuelCouplings(sizes);
  const fuel = goal("fuel");
  const start = (at: Matrix4, far: number) => pointIn(at, [0, 0, far]);
  const fork: Spot = [fuel[0] - 0.075, fuel[1], fuel[2]];
  const supply = feeds.map((at, i): Spot[] => {
    const from = start(at, 0);
    const middle: Spot = v6 ? F(0.205, from[1] * 0.96, 0.12) : [Math.min(Math.max(from[0] + 0.05, fork[0] - 0.05), fuel[0] + 0.003), i ? 0.02 : (from[1] + fork[1]) / 2, (from[2] + 2 * fork[2]) / 3];
    return [from, start(at, 0.03), middle, ...(i === 0 ? [[fork[0] - 0.03, fork[1], fork[2] - 0.004], fork] : [[fork[0] - 0.02, fork[1] - 0.04, fork[2] - 0.014], [fork[0] + 0.004, fork[1] - 0.008, fork[2] - 0.003]]) as Spot[]];
  });
  const from = start(spill, 0);
  const inline = plan.thermostat[0] === 0;
  const [lane, height] = v6 ? [0.415, 0.02] : flat ? [0.335, 0.235] : inline ? [-0.128, from[2] + 0.09] : spec.id === "v12" ? [0.122, from[2] + 0.022] : [from[1] + 0.07, from[2] + 0.012];
  const spillEnd: Spot = [fuel[0], fuel[1], fuel[2] - 0.034];
  // Behind a straight engine lies the anti-roll bar.
  const spillLine: Spot[] = [from, start(spill, inline ? 0.018 : 0.03), [from[0] + (inline ? 0.008 : -0.012), (from[1] + 2 * lane) / 3, height], [from[0] + 0.05, lane, height], [0, lane, height],
    // Across a straight engine it runs over the valve cover.
    ...(inline ? [F(-0.1, lane, height), F(-0.065, -0.05, 0.45), F(-0.05, 0.08, 0.455)] : [F(-0.03, lane, height)]),
    ...(v6 ? [F(0.13, 0.4, 0.05), F(0.17, 0.37, 0.25)] : []), [spillEnd[0] - 0.09, spillEnd[1], spillEnd[2] - 0.004], [spillEnd[0] - COUPLER.fuel, spillEnd[1], spillEnd[2]]];
  const joint = (line: readonly Spot[]) => aim(line[0], between(line[1], line[0]));
  const hoseOf = (line: readonly Spot[], radius: number) => solid(run(line, radius), BRAID);

  const low = way(0.04, -0.25, -0.42);
  return [
    ...scavenge.map((shape, i): Part => ({
      group, name: `Scavenge hose ${i + 1}`, spec: "Dash 12, braided steel", job: i === 0 && wells === 2 ? "Sucks oil and foam from the front of the sump, where it collects under braking." : "Sucks oil and foam from its own well of the sump, so the crankshaft never swims in oil.",
      shape, places: one(still, low.clone().add(way(0.02 * i, -0.09 * i, 0))),
    })),
    { group, name: "Pressure hose", spec: "Dash 12, braided steel, 6 bar", job: "From the pressure stage of the pump to the cooler and the filter.", shape: pressure, places: one(still, flat ? way(-0.05, 0.02, 0.72) : way(-0.05, -0.62, 0.12)) },
    { group, name: "Tank return hose", spec: "Dash 12, braided steel", job: "Carries the foam of all three scavenge stages to the tank, where the air can rise out of it.", shape: () => new Solid().put(toTank()).put(coupler(0.0125, COUPLER.oil, FINISH.anodisedRed), aim(tankAt, [0, -1, 0])).build(), places: one(still, way(0.1, -0.55, 0.32)) },
    { group, name: "Tank feed hose", spec: "Dash 12, braided steel", job: "Brings calm oil without bubbles from the bottom of the tank to the pressure stage.", shape: () => new Solid().put(fromTank()).put(coupler(0.0125, COUPLER.oil, FINISH.anodisedBlue), aim(feedAt, [0, -1, 0])).build(), places: one(still, way(0.1, -0.55, flat ? 0.1 : -0.12)) },
    { group, name: "Water return hose", spec: "Silicone, 36 mm", job: "Cooled water from the radiator, on its way to the pump.", shape: () => new Solid().add(run(cool, bore, 18), SILICONE).put(coupler(0.0225, COUPLER.water, FINISH.anodisedBlue), aim(cold, [1, 0, 0])).build(), places: one(still, coolAway) },
    { group, name: "Water outlet hose", spec: "Silicone, 36 mm", job: "Hot water leaves for the radiator in the nose of the car.", shape: () => new Solid().add(run(warm, bore, 18), SILICONE).put(coupler(0.0225, COUPLER.water, FINISH.anodisedRed), aim(hot, [1, 0, 0])).build(), places: one(still, warmAway) },
    { group, name: "Water hose clamp", spec: "Stainless steel, worm drive", job: "Turned with a small socket until the rubber just begins to bulge.", shape: () => hoseClamp(bore), places: clamps },
    { group, name: "Oil cooler water hoses", spec: "Silicone, 18 mm, two pieces", job: "A small part of the cool water takes the way through the heat exchanger.", shape: () => streams.reduce((body, line) => body.add(run(line, 0.0115), SILICONE).put(hoseClamp(0.0115), aim(further(line[0], line[1], 0.008), between(line[0], line[1]))), new Solid()).build(), places: one(still, flat ? way(0.3, -0.1, 0.62) : way(0.3, -0.3, -0.35)) },
    {
      group, name: "Fuel feed hose", spec: "Dash 6, braided steel, 4 bar", job: "Fuel from the tank in the nose. The coupling closes itself when the engine comes out.", places: one(still, way(0.5, 0, 0.3)),
      shape: () => {
        const body = new Solid().put(coupler(0.0095, COUPLER.fuel, FINISH.anodisedRed), aim(fuel, [1, 0, 0])).add(strut([fork[0] - 0.004, fork[1], fork[2]], [fuel[0] - COUPLER.fuel + 0.002, fuel[1], fuel[2]], 0.0088), FINISH.anodisedBlue);
        for (const line of supply) body.put(hoseOf(line, 0.0062)).put(coupler(0.0085, 0.022, FINISH.anodisedBlue), joint(line));
        return body.build();
      },
    },
    {
      group, name: "Fuel return hose", spec: "Dash 6, braided steel", job: "What the injectors do not need runs back to the tank and carries heat away.", places: one(still, way(0.95, 0.1, 0.2)),
      shape: () => new Solid().put(hoseOf(spillLine, 0.0062)).put(coupler(0.0085, 0.022, FINISH.anodisedBlue), joint(spillLine)).put(coupler(0.0095, COUPLER.fuel, FINISH.anodisedBlue), aim(spillEnd, [1, 0, 0])).build(),
    },
    ...breatherHose(sizes, tankAt),
  ];
}

/** Gas from the valve cover goes to the oil tank. The union on the cover of a vee ends in a short piece of hose. */
function breatherHose(sizes: Sizes, [x, y, z]: Spot): Part[] {
  const axes = topEnd(sizes).find(({ name }) => name === "Breather union")?.places[0].at as Matrix4 | undefined;
  if (!axes) return [];
  const start = pointIn(axes, [-0.08, 0.012, 0.036]);
  const end: Spot = [x - 0.05, y, z + 0.09];
  // Beside the flat engine there is just enough room for it between the valve cover and the braces of the frame.
  const line: Spot[] = sizes.spec.id === "flat-6" ? [start, pointIn(axes, [-0.093, 0.022, 0.032]), [start[0] - 0.028, start[1] - 0.006, start[2] + 0.036], [start[0] + 0.012, -0.437, start[2] + 0.068],
    [(start[0] + end[0]) / 2, -0.437, end[2] - 0.012], [end[0] - 0.045, y + 0.055, end[2]], [end[0], y + COUPLER.oil - 0.008, end[2]]] : [start, pointIn(axes, [-0.093, 0.022, 0.032]), [start[0] - 0.035, start[1] - 0.045, start[2] - 0.03], [start[0] - 0.012, Math.min(-0.365, start[1] - 0.075), start[2] - 0.07],
    [(start[0] + end[0]) / 2, -0.42, (start[2] + end[2]) / 2 + 0.02], [end[0] - 0.02, y + 0.075, end[2]], [end[0], y + COUPLER.oil - 0.008, end[2]]];
  return [{
    group: "Hoses", name: "Breather hose", spec: "Rubber, 20 mm", job: "Leads gas and oil mist from the valve covers to the tank, where the oil settles.", places: one(new Matrix4(), way(0, -1.5, 0.3)),
    shape: () => new Solid().add(run(line, 0.0102), FINISH.rubber).put(coupler(0.0105, COUPLER.oil, FINISH.anodisedBlue), aim(end, [0, -1, 0])).put(hoseClamp(0.0102), aim(line[0], between(line[0], line[1]))).build(),
  }];
}

// Clutch. Drawn from the rear face of the block backwards: z points to the rear of the car.

const CLUTCH = { face: 0.028, plate: 0.0032, floater: 0.006, radius: 0.07, bolt: 0.0855, ring: 0.1125 };
/** Front face of the pressure plate, behind three friction plates and two floaters. */
const PRESS = CLUTCH.face + 3 * CLUTCH.plate + 2 * CLUTCH.floater;

function clutch({ back }: Sizes): Part[] {
  const group = "Clutch";
  const spin = (z: number, beside: Point = [0, 0]) => (crank: number) => SECTION.put([0, 0, back - z], REARWARD).multiply(new Matrix4().makeRotationZ(crank * DEGREE)).multiply(place([...beside, 0]));
  const rear = (x: number) => way(-x, 0, 0);
  const inside = true;
  const { flange } = CRANK_ENDS;
  const { face, plate, floater } = CLUTCH;
  const step = plate + floater;
  return [
    { group, name: "Starter ring gear", spec: "120 teeth, shrunk on hot", inside, job: "The starter grips here. The crank sensor counts its teeth to know where the pistons are.", shape: ringGear, places: one(spin(0.0165), rear(0.215)) },
    { group, name: "Flywheel", spec: "Billet steel, 225 mm", inside, job: "As light as possible: the less it weighs, the faster the engine picks up revs.", shape: flywheel, places: one(spin(0), rear(0.26)) },
    { group, name: "Flywheel bolt", spec: "M10 × 22, twelve-point", inside, job: "Eight bolts carry the whole torque. They stretch when tightened and are used once.", shape: () => bolt(10, 22, "twelve"), places: Array.from({ length: flange.bolts }, (_, i) => ({ at: spin(0.0175, polar(flange.circle, (360 * i) / flange.bolts)), away: rear(0.32) })) },
    { group, name: "Pilot bearing", spec: "25 mm, sealed", inside, job: "Guides the tip of the gearbox input shaft in the end of the crankshaft.", shape: () => bearing(0.0124, 0.0075, 0.008), places: one(spin(0.0075), rear(0.35)) },
    { group, name: "Friction plate", spec: "Sintered metal, 140 mm", inside, job: "Splined to the gearbox shaft. Six faces share the work, so a clutch as small as a saucer takes 700 Nm.", shape: frictionPlate, places: [0, 1, 2].map((i) => ({ at: spin(face + plate / 2 + i * step), away: rear(0.39 + 0.12 * i) })) },
    { group, name: "Floater plate", spec: "Steel, 6 mm, six lugs", inside, job: "Turns with the flywheel and slides between the friction plates. After a bad start it is blue from heat.", shape: floaterPlate, places: [0, 1].map((i) => ({ at: spin(face + plate + floater / 2 + i * step), away: rear(0.45 + 0.12 * i) })) },
    { group, name: "Pressure plate", spec: "Cast iron", inside, job: "The spring presses it, and it presses all plates together.", shape: pressurePlate, places: one(spin(PRESS), rear(0.7)) },
    { group, name: "Diaphragm spring", spec: "Spring steel, 18 fingers", inside, job: "A dished disc that pushes with 9,000 newtons. When the pedal bends its fingers forward, it lets go.", shape: diaphragm, places: one(spin(PRESS + 0.0138), rear(0.77)) },
    { group, name: "Clutch cover", spec: "Aluminium, hard anodised", inside, job: "Holds the spring down. Its six windows guide the lugs of the floaters and let the dust out.", shape: clutchCover, places: one(spin(0), rear(0.86)) },
    { group, name: "Clutch cover bolt", spec: "M8 × 40", inside, job: "Loosened crosswise, a turn at a time, because the spring pushes behind them.", shape: () => bolt(8, 40), places: Array.from({ length: 6 }, (_, i) => ({ at: spin(PRESS + 0.0077, polar(CLUTCH.bolt, 60 * i)), away: rear(0.97) })) },
  ];
}

function ringGear(): BufferGeometry {
  const [teeth, radius] = [120, 0.1222];
  const outline = Array.from({ length: teeth }, (_, tooth) => ([[0.18, -0.0022], [0.38, 0.0019], [0.62, 0.0019], [0.82, -0.0022]] as const).map(([share, out]) => polar(radius + out, ((tooth + share) * 360) / teeth))).flat();
  return solid(cut(outline, 0.0095, [circle(CLUTCH.ring, 72)]), { ...FINISH.steel, colour: "#83878d" });
}

function flywheel(): BufferGeometry {
  const { circle: ring, bolts, pilot } = CRANK_ENDS.flange;
  const { face, bolt: on, ring: outer } = CLUTCH;
  const body = new Solid()
    .add(turned([[0.0265, 0.0122], [0.0455, 0.0122], [0.046, 0.0117], [0.082, 0.0117], [0.084, 0.0132], [0.104, 0.0132], [0.105, 0.0112], [outer - 0.0005, 0.0112], [outer, 0.0117], [outer, 0.0212], [outer + 0.0035, 0.0214], [outer + 0.0035, 0.0238], [outer - 0.0005, 0.0245],
      [0.097, 0.0245], [0.095, 0.0262], [0.0935, face - 0.0005], [0.093, face]], 60), FINISH.turned)
    .add(turned([[0.093, face], [0.0725, face]], 64), { ...FINISH.turned, colour: "#b9bcc1" })
    .add(turned([[0.0725, face], [0.0428, face], [0.0422, face - 0.0006], [0.0422, 0.0188], [0.0412, 0.0175], [0.0275, 0.0175], [0.0265, 0.0165], [0.0265, 0.0128], [pilot + 0.001, 0.0128]], 64), { ...FINISH.turned, rough: 0.3 });
  for (let i = 0; i < bolts; i++) body.add(turned([[0.0111, 0.0002], [0.0053, 0.0002]], 18), FINISH.milled, place([...polar(ring, (360 * i) / bolts), 0.0175]));
  body.add(rod(0.0028, 0.01, 0.0182, 12), FINISH.steel, place([...polar(ring, 22.5), 0]));
  for (let i = 0; i < 6; i++) {
    body.add(thread(8), DARK, place([...polar(on, 60 * i), face])).add(rod(0.0025, face - 0.004, face + 0.004, 12), FINISH.steel, place([...polar(on, 60 * i + 9.5), 0]));
    // Drilled where the rim carries nothing, to save weight.
    for (const side of [20, 30, 40]) body.add(thread(8.5, 16), DARK, place([...polar(0.1042, 60 * i + side), 0.0244]));
  }
  return body.put(solid(stamped("BALANCED", 0.0042), DARK), place([-0.0155, -0.0838, face])).build();
}

function frictionPlate(): BufferGeometry {
  const { radius, plate } = CLUTCH;
  const windows = Array.from({ length: 8 }, (_, i) => [...arc(0.043, 45 * i + 9, 45 * i + 36, 4), ...arc(0.0265, 45 * i + 34, 45 * i + 11, 3)]);
  const body = new Solid()
    .add(cut(circle(radius - 0.001, 72), 0.0012, [circle(0.0205, 30), ...windows]), FINISH.steel)
    .add(cut(circle(0.0212, 40), 0.0062, [splined(0.0127, 20, 0.0014)], 0.0004), { ...FINISH.steel, colour: "#777b81" });
  // The lining comes in segments; the gaps between them sweep the dust out.
  for (let i = 0; i < 12; i++) for (const side of sides) {
    const pad = [...arc(radius, 30 * i + 1.4, 30 * i + 28.6, 4), ...arc(0.047, 30 * i + 27.6, 30 * i + 2.4, 3)];
    body.add(cut(pad, (plate - 0.0012) / 2), LINING, place([0, 0, (side * (plate + 0.0012)) / 4]));
  }
  for (let i = 0; i < 8; i++) body.add(rod(0.0019, -0.0014, 0.0014, 10), FINISH.bronze, place([...polar(0.0235, 45 * i), 0]));
  return body.build();
}

/** Six lugs reach into the windows of the cover. */
const lugged = () => Array.from({ length: 6 }, (_, i) => [...arc(0.0745, 60 * i - 16, 60 * i + 16, 6), ...arc(0.0855, 60 * i + 18, 60 * i + 42, 5)]).flat();
function floaterPlate(): BufferGeometry {
  const half = CLUTCH.floater / 2 + 0.0001;
  const rubbed: Finish = { ...FINISH.turned, colour: "#8f8379" };
  return new Solid().add(cut(lugged(), CLUTCH.floater, [circle(0.0455, 56)], 0.0006), { ...FINISH.steel, colour: "#8e8a86" })
    .add(turned([[0.07, half], [0.047, half]], 56), rubbed).add(turned([[0.047, -half], [0.07, -half]], 56), rubbed).build();
}

function pressurePlate(): BufferGeometry {
  const body = new Solid().add(cut(lugged(), 0.0088, [circle(0.0455, 56)], 0.0008), FINISH.iron, place([0, 0, 0.0044]))
    .add(turned([[0.0455, -0.0001], [0.0735, -0.0001]], 56), FINISH.turned)
    .add(turned([[0.0665, 0.0085], [0.0665, 0.0116], [0.0655, 0.0124], [0.0635, 0.0124], [0.0625, 0.0116], [0.0625, 0.0085]], 56), FINISH.turned);
  // Ribs that throw air through the clutch.
  for (let i = 0; i < 24; i++) body.add(brick(0.0105, 0.0026, 0.003), FINISH.iron, place([0, 0, 0], [0, 0, 15 * i * DEGREE]).multiply(place([0.054, 0, 0.0098])));
  return body.build();
}

function diaphragm(): BufferGeometry {
  const step = 20;
  const [outer, root, tip] = [0.0685, 0.056, 0.0325];
  // The inner edge: along the end of a finger, then around the round hole at the root of the slot beside it.
  const inner = Array.from({ length: 360 / step }, (_, i) => ([
    [tip, -0.37], [tip, 0], [tip, 0.37], [root - 0.004, 0.44], [root - 0.0025, 0.4], [root, 0.4], [root + 0.0012, 0.5], [root, 0.6], [root - 0.0025, 0.6], [root - 0.004, 0.56],
  ] as const).map(([radius, share]) => polar(radius, (i + share) * step))).flat();
  const sheet = cut(circle(outer, 72), 0.0026, [inner]).toNonIndexed();
  const points = sheet.getAttribute("position");
  for (let i = 0; i < points.count; i++) points.setZ(i, points.getZ(i) + (outer - Math.hypot(points.getX(i), points.getY(i))) * 0.37);
  sheet.computeVertexNormals();
  return solid(sheet, { ...FINISH.steel, colour: "#6f747c", rough: 0.32 });
}

function clutchCover(): BufferGeometry {
  const { face, bolt: on } = CLUTCH;
  const [seat, top] = [PRESS + 0.0075, PRESS + 0.0225];
  const finish: Finish = { ...HARD_BLACK, colour: "#3a3d43", skin: "turned" };
  const body = new Solid();
  // Six posts stand on the flywheel between the windows; the ring over them holds the spring.
  for (let i = 0; i < 6; i++) {
    const middle = 60 * i;
    const post = [...arc(0.0925, middle - 13.5, middle + 13.5, 4), ...arc(0.0765, middle + 11.5, middle - 11.5, 3)];
    body.add(cut(post, seat - face, [circle(0.0042, 14, polar(on, middle))], 0.0006), finish, place([0, 0, (seat + face) / 2])).add(tube(0.0072, 0.0041, seat - 0.0003, seat + 0.0002, 20), FINISH.milled, place([...polar(on, middle), 0]));
    // Between the bolts the ring comes out to the full size of the posts.
    const crown = [...arc(0.0925, middle + 12, middle + 48, 6), ...arc(0.0765, middle + 48, middle + 12, 5)];
    body.add(cut(crown, top - seat, [], 0.0008), finish, place([0, 0, (seat + top) / 2]));
  }
  const holes = Array.from({ length: 12 }, (_, i) => circle(0.0036, 10, polar(0.0705, 30 * i + 15)));
  body.add(cut(circle(0.0775, 60), 0.0062, [circle(0.0585, 48), ...holes], 0.0009), finish, place([0, 0, top - 0.0031]));
  for (let i = 0; i < 12; i++) body.add(turned([[0.0034, top - 0.001], [0.0034, top + 0.0006], [0.002, top + 0.0016], [0, top + 0.0016]], 12), FINISH.steel, place([...polar(0.0637, 30 * i), 0]));
  return body.put(solid(stamped("RACE 140", 0.0052), FINISH.milled), place([0, 0, top], [0, 0, 30 * DEGREE]).multiply(place([-0.0175, 0.0815, 0]))).build();
}

// Starter. z = 0 is the front side of the flange that carries the bell housing, the pinion behind it.

/** Its shaft beside the ring gear, and from there the motor and the solenoid. */
function starterOf(sizes: Sizes) {
  const { at: [y, z], out, ears } = starterSeat(sizes);
  const [lean, coil] = sizes.spec.id === "flat-6" ? [62, 172] : [-50, -80];
  const motor = polar(0.052, lean);
  const beside = polar(0.0545, coil);
  return { at: SECTION.put([y, z, sizes.back + out]), motor, solenoid: [motor[0] + beside[0], motor[1] + beside[1]] as Point, ears: ears.map(([a, b]): Point => [a - y, b - z]) };
}
function starter(sizes: Sizes): Part[] {
  const { at, motor, solenoid: coil, ears } = starterOf(sizes);
  const group = "Starter";
  const move = (x: number) => way(x, ...clearOf(sizes).starter);
  return [
    { group, name: "Starter housing", spec: "Cast aluminium", job: "Bolted to the flange of the block. Gears inside make the motor four times stronger.", shape: () => starterHousing(motor, coil, ears), places: one(at, move(0)) },
    { group, name: "Starter motor", spec: "1.4 kW, permanent magnets", job: "Turns the engine at 250 rev/min for the second it needs to fire.", shape: starterMotor, places: one(after(at, [...motor, 0]), move(0.09)) },
    { group, name: "Starter solenoid", spec: "12 volts, copper contacts", job: "Pushes the pinion into the ring gear and then closes the contact for 300 amperes.", shape: starterSolenoid, places: one(after(at, [...coil, 0]), move(0.15)) },
    { group, name: "Starter pinion", spec: "11 teeth, one-way clutch", job: "Springs out, turns the flywheel, and runs free as soon as the engine is faster.", shape: starterPinion, places: one(at, move(-0.09)) },
    { group, name: "Starter bolt", spec: "M10 × 35", job: "Two bolts in the flange of the block. Hard to reach on every car ever built.", shape: () => bolt(10, 35, "hex", FINISH.zinc), places: ears.map((ear) => ({ at: after(at, [...ear, 0.0125]), away: move(0.23) })) },
  ];
}
function starterHousing(motor: Point, coil: Point, ears: readonly Point[]): BufferGeometry {
  const body = join(0.005, extrusion(hull([...circle(0.0185, 24), ...ears.flatMap((at) => circle(0.0115, 14, at))]), -0.0005, 0.0125, 0.0015), spun([[0, 0], [0.018, 0], [0.0185, 0.03], [0.0155, 0.04], [0, 0.043]]),
    extrusion(hull([...circle(0.0185, 20), ...circle(0.0325, 28, motor)]), 0.012, 0.0375, 0.003), drum([...coil, 0.016], [...coil, 0.044], 0.0205, 0.002), extrusion(hull([...circle(0.015, 16, coil), ...circle(0.02, 16, motor)]), 0.016, 0.034, 0.002));
  const faces = [box([0.4, 0.4, 0.02], 0, [0, 0, -0.01]), ...ears.map((at) => drum([...at, 0.0125], [...at, 0.06], 0.0098, 0)), drum([...motor, 0.0365], [...motor, 0.08], 0.0335, 0), drum([...coil, 0.043], [...coil, 0.08], 0.0215, 0)];
  return sculpt(carve(0, body, ...faces, drum([0, 0, -0.01], [0, 0, 0.02], 0.0165, 0)), { error: 0.0003, cell: 0.0023, machined: faces });
}
function starterMotor(): BufferGeometry {
  // On the side that looks away from the engine, along the shaft.
  const label = place([0, 0, 0], [0, 0, 10 * DEGREE]).multiply(new Matrix4().makeBasis(way(0, 0, -1), way(0, 1, 0), way(1, 0, 0)).setPosition(0.0316, -0.0031, 0.1));
  const body = new Solid()
    .add(turned([[0.0305, 0.0365], [0.0315, 0.0375], [0.0315, 0.112], [0.0308, 0.1128]], 40), HARD_BLACK)
    .add(turned([[0.0322, 0.1122], [0.0326, 0.113], [0.0326, 0.124], [0.0285, 0.13], [0.013, 0.1318], [0.0125, 0.137], [0, 0.137]], 40), FINISH.cast)
    .add(tube(0.0321, 0.031, 0.0375, 0.0405, 40), FINISH.zinc)
    .add(stamped("12V 1.4KW", 0.0062), PAINTED, label);
  for (const angle of [40, 220]) body.put(bolt(5, 12, "hex", FINISH.zinc), place([...polar(0.0235, angle), 0.1308]));
  return body.build();
}
function starterSolenoid(): BufferGeometry {
  const body = new Solid()
    .add(turned([[0.0195, 0.043], [0.0195, 0.089], [0.0188, 0.09]], 32), FINISH.zinc)
    .add(turned([[0.019, 0.0895], [0.019, 0.099], [0.0165, 0.104], [0, 0.104]], 32), FINISH.plastic);
  for (const x of sides) body.add(rod(0.0038, 0.1, 0.12, 14), { ...FINISH.copper, pitch: 0.00125 }, place([0.0095 * x, 0, 0])).add(cut(circle(0.0072, 6), 0.0055, [], 0.0005), FINISH.zinc, place([0.0095 * x, 0, 0.1085]));
  return body.add(block(0.0062, 0.0008, 0.014, 0.0002), FINISH.zinc, place([0, 0.013, 0.109])).build();
}
const starterPinion = () => new Solid()
  .add(gear(11, 0.0112, 0.0125, 0.0045).translate(0, 0, -0.0385), FINISH.steel)
  .add(turned([[0.0045, -0.0325], [0.0098, -0.032], [0.0098, -0.028], [0.0155, -0.0272], [0.0155, -0.0085], [0.014, -0.0075], [0.0062, -0.007], [0.0062, 0.014], [0, 0.014]], 28), FINISH.turned)
  .add(turned([[0, -0.0485], [0.0038, -0.0485], [0.0044, -0.0478], [0.0044, -0.032]], 16), FINISH.turned).build();

// Engine mounts

const BUSH = { sleeve: 0.0255, half: 0.02, bore: 0.0062 };
/** Where the arms are bolted on: to three bosses in the side of the block, or through the front cover where the engine is short. */
interface Seats {
  through: boolean;
  /** Along the crank, or across the car if they go through the cover, and up. */
  holes: readonly Point[];
  /** How far from the middle of the engine the arm is bolted on. */
  face: number;
}
function seatsOf({ spec, rail, layout, front }: Sizes): Seats {
  if (spec.id === "flat-6") return { through: true, face: front + 0.0425, holes: [[0.118, 0.012], [0.118, -0.048], [0.178, -0.018]] };
  if (spec.id === "v6") return { through: true, face: front + 0.0425, holes: [[0.195, 0.112], [0.196, 0.061], [0.239, 0.086]] };
  const middle = layout.throws.reduce((best, { x }) => (Math.abs(x) < Math.abs(best) - 1e-9 ? x : best), Infinity);
  return { through: false, face: rail.y + 0.012, holes: [[middle + 0.028, -0.031], [middle - 0.028, -0.031], [middle, 0.005]] };
}
const onSeat = ({ through, face }: Seats, side: number, [a, b]: Point, out: number): Spot => (through ? [face + out, side * a, b] : [a, side * (face + out), b]);

function mounts(sizes: Sizes): Part[] {
  const group = "Engine mounts";
  const bushes = sides.map((side) => fromEngine(sizes, [ENGINE_MOUNTS.x, side * ENGINE_MOUNTS.y, ENGINE_MOUNTS.z]));
  const seats = seatsOf(sizes);
  const { through } = seats;
  const away = (side: number, x = 0, more = 0, up = 0) => (through ? way(0.62 + x, side * (0.3 + more), up) : way(0.05 + x, side * (0.34 + more), up - 0.27));
  return [
    ...sides.map((side, i): Part => ({
      group, name: `${side > 0 ? "Left" : "Right"} engine arm`, spec: "Welded chrome-molybdenum tube", job: "Carries a quarter of the engine. The tubes are thin, but the triangles they form do not bend.",
      shape: () => arm(sizes, seats, side, bushes[i]), places: one(new Matrix4(), away(side)),
    })),
    {
      group, name: "Arm bolt", spec: `M10 × ${through ? 75 : 30}`, job: through ? "Three per side go through the front cover into the block." : "Three per side go into bosses on the side of the block.", shape: () => bolt(10, through ? 75 : 30, "hex", FINISH.zinc),
      places: sides.flatMap((side) => seats.holes.map((hole) => {
        const [x, y, z] = onSeat(seats, side, hole, 0.008);
        return { at: through ? SECTION.put([y, z, x]) : CAR.put([x, y, z], [(-side * Math.PI) / 2, 0, 0]), away: through ? away(side, 0.12) : away(side, 0, 0.12) };
      })),
    },
    { group, name: "Mount bush", spec: "Rubber and aluminium, 51 mm", job: "Hard enough to hold the engine in its place, soft enough to keep its hum out of the chassis.", shape: mountBush, places: bushes.map((at, i) => ({ at: CAR.put(at), away: away(sides[i], 0.02, 0.05, -0.12) })) },
    { group, name: "Mount bolt", spec: "M12 × 80", job: "Goes down through the bush into the bracket on the chassis. Two here, two at the gearbox, and the engine comes out.", shape: () => new Solid().put(bolt(12, 80, "hex", FINISH.zinc), place([0, 0, 0.0032])).add(tube(0.021, 0.0062, 0, 0.0032, 32), FINISH.zinc).build(), places: bushes.map(([x, y, z], i) => ({ at: CAR.put([x, y, z + BUSH.half + 0.002]), away: away(sides[i], 0.02, 0.05, 0.12) })) },
  ];
}

function arm({ front, spec }: Sizes, seats: Seats, side: 1 | -1, to: Spot): BufferGeometry {
  const { holes, through, face } = seats;
  const paint: Finish = { colour: "#24262a", metal: 0.35, rough: 0.42, skin: "plain" };
  const weld: Finish = { colour: "#6d6a66", metal: 1, rough: 0.4, skin: "heated" };
  const body = new Solid();
  // The plate, in axes where the holes are (across, up).
  const plate = through ? SECTION.put([0, 0, face + 0.004]) : new Matrix4().makeBasis(way(1, 0, 0), way(0, 0, side), way(0, -side, 0)).setPosition(0, side * (face + 0.004), 0);
  const drawn = holes.map(([a, b]): Point => (through ? [side * a, b] : [a, side * b]));
  const middle = (points: readonly Point[]): Point => [points.reduce((sum, [a]) => sum + a, 0) / 3, points.reduce((sum, [, b]) => sum + b, 0) / 3];
  body.add(cut(hull(drawn.flatMap((at) => circle(0.0135, 18, at))), 0.008, drawn.map((at) => circle(0.0054, 14, at)), 0.0009), paint, plate);

  /** A place on the plate, some way from its middle towards a hole. */
  const start = (share: number, hole: number): Spot => {
    const [a, b] = middle(holes);
    return onSeat(seats, side, [a + (holes[hole][0] - a) * share, b + (holes[hole][1] - b) * share], 0.007);
  };
  const [x, y, z] = to;
  const end = (dx: number, dy: number, dz: number): Spot => [x + dx, y - side * dy, z + dz];
  const reach = x - holes[0][0];
  const upper: Spot[] = spec.id === "v6" ? [start(0.35, 0), [front + 0.13, side * 0.222, 0.075], [front + 0.2, side * 0.27, 0], end(-0.02, 0.018, 0.006)]
    : through ? [start(0.45, 0), [front + 0.1, side * 0.2, -0.012], end(-0.02, 0.018, 0.008)]
      : [start(0.6, 0), [holes[0][0] + 0.05, side * 0.24, -0.042], [holes[0][0] + Math.min(0.15, 0.55 * reach), side * 0.3, -0.05], end(-0.022, 0.012, 0)];
  const lower: Spot[] = spec.id === "v6" ? [start(0.45, 1), [front + 0.12, side * 0.2, 0.046], end(-0.018, 0.02, -0.006)]
    : through ? [start(0.45, 1), [front + 0.1, side * 0.2, -0.05], end(-0.018, 0.02, -0.006)]
      : [start(0.55, 1), [holes[1][0] + 0.075, side * 0.225, -0.062], [holes[0][0] + Math.min(0.13, 0.47 * reach), side * 0.287, -0.066], end(-0.022, 0.016, -0.006)];
  const bead = (at: Spot, along: Spot, radius: number) => body.add(new TorusGeometry(radius, 0.0016, 4, 14), weld, aim(at, along));
  // Straight tubes, mitred and welded where they meet.
  for (const [line, radius] of [[upper, 0.0125], [lower, 0.0085]] as const) line.slice(1).forEach((next, i) => {
    const from = line[i];
    body.add(strut(from, next, radius), paint);
    bead(further(from, next, 0.002), between(from, next), radius);
    if (i < line.length - 2) body.add(new SphereGeometry(radius * 1.02, 12, 6), paint, CAR.put(next));
    else bead(further(next, from, 0.003), between(from, next), radius);
  });
  // Short struts between the two make triangles of them.
  const along = (line: readonly Spot[], share: number): Spot => {
    const at = share * (line.length - 1);
    const i = Math.min(line.length - 2, Math.floor(at));
    return further(line[i], line[i + 1], (at - i) * Math.hypot(...between(line[i], line[i + 1])) + 1e-6);
  };
  for (const share of [0.3, 0.5, 0.7]) for (const lean of [-0.09, 0.09]) {
    const [a, b] = [along(upper, share), along(lower, share + lean)];
    body.add(strut(a, b, 0.005), paint);
  }
  const { sleeve, half } = BUSH;
  return body.add(tube(sleeve + 0.0035, sleeve + 0.0001, 0.003 - half, half - 0.003, 36), paint, CAR.put(to)).build();
}

function mountBush(): BufferGeometry {
  const { sleeve, half, bore } = BUSH;
  const rubber: Point[] = [[0.0115, 0.003 - half], [0.015, 0.0065 - half], [sleeve - 0.0022, 0.004 - half]];
  return new Solid()
    .add(tube(sleeve, sleeve - 0.0022, 0.002 - half, half - 0.002, 36), FINISH.anodisedBlue)
    .add(turned(rubber, 32), FINISH.rubber).add(turned(rubber.map(([r, z]): Point => [r, -z]).toReversed(), 32), FINISH.rubber)
    .add(tube(0.0118, bore, -half - 0.002, half + 0.002, 28), FINISH.milled).build();
}

// Sensors, lifting eyes and the wiring loom

/** A connector with its locking tab. The wires enter at z = 0 and it looks along z. */
const plug = () => new Solid()
  .add(brick(0.0125, 0.0095, 0.006), FINISH.rubber, place([0, 0, 0.002]))
  .add(brick(0.0165, 0.0128, 0.0155), FINISH.plastic, place([0, 0, 0.0128])).add(brick(0.0178, 0.0141, 0.003), FINISH.plastic, place([0, 0, 0.019]))
  .add(brick(0.0072, 0.0026, 0.014), LATCH, place([0, 0.0075, 0.0125])).build();

/** A sensor screwed into a wall at z = 0. The wires leave its plug at SENDER. */
const SENDER = { pressure: 0.055, heat: 0.039, crank: 0.039, seat: 0.0385 };
function sender(kind: "pressure" | "heat"): BufferGeometry {
  const body = new Solid()
    .add(turned([[0, -0.012], [0.0045, -0.012], [0.0058, -0.011], [0.0058, 0]], 16), { ...FINISH.bronze, pitch: 0.0015 })
    .add(tube(0.0088, 0.0058, 0, 0.0014, 20), FINISH.copper)
    .add(cut(circle(0.0098, 6), 0.0075, [], 0.0007), kind === "heat" ? FINISH.bronze : FINISH.steel, place([0, 0, 0.0052]));
  if (kind === "pressure") body.add(turned([[0.0082, 0.009], [0.0105, 0.0098], [0.0105, 0.024], [0.0095, 0.0252], [0, 0.0252]], 24), FINISH.steel);
  const top = SENDER[kind] - 0.03;
  return body.add(turned([[0.0068, top], [0.0068, top + 0.012], [0, top + 0.012]], 18), FINISH.plastic).put(plug(), place([0, 0, SENDER[kind]], REARWARD)).build();
}
const crankSensor = () => new Solid()
  .add(turned([[0, -0.0332], [0.0072, -0.0332], [0.0076, -0.0325], [0.0076, 0]], 20), FINISH.plastic)
  .add(cut(hull([...circle(0.0105, 16), ...circle(0.0072, 14, [0.0195, 0])]), 0.0045, [circle(0.0032, 12, [0.0195, 0])], 0.0006), FINISH.plastic, place([0, 0, 0.0023]))
  .add(turned([[0.0092, 0.004], [0.0092, 0.016], [0.0082, 0.017], [0, 0.017]], 20), FINISH.plastic)
  .put(plug(), place([0, 0, SENDER.crank], REARWARD)).build();

function wiring(sizes: Sizes, plan: Plan): Part[] {
  const group = "Sensors and wiring";
  const flat = sizes.spec.id === "flat-6";
  const cooler = axesOf(plan.cooler, plan.cooler.x);
  const { radius, angle, screw } = crankSensorSeat(sizes);
  const crank = SECTION.put([...polar(radius, angle), sizes.back + starterSeat(sizes).out], [0, 0, angle * DEGREE]);
  const [pressure, heat] = plan.senders.map((angle) => cooler.clone().multiply(aim([...polar(SENDER.seat, angle), 0], [...polar(1, angle), 0])));
  const water = after(thermostatAxes(sizes, plan), THERMO.sender, TO_WALL);
  const outward = (x: number) => (flat ? way(x, -0.02, 0.2) : way(x, -0.2, 0));
  const eyes = liftingEyes(sizes);
  return [
    { group, name: "Crank sensor", spec: "Reads 120 teeth, 1 mm away", job: "The most important sensor: without it the engine computer does not know when to fire, and the engine stops.", shape: crankSensor, places: one(crank, outward(0.12)) },
    { group, name: "Crank sensor screw", spec: "M6 × 16", job: "Holds the sensor exactly one millimetre from the teeth.", shape: () => bolt(6, 16), places: one(after(crank, [screw, 0, 0.0046]), outward(0.2)) },
    { group, name: "Oil pressure sensor", spec: "0 to 10 bar", job: "If the pressure drops in a long corner, the engine computer cuts the power before the bearings melt.", shape: () => sender("pressure"), places: one(pressure, coolerMove(sizes, plan, 0, 0.07)) },
    { group, name: "Oil temperature sensor", spec: "M12 × 1.5", job: "Below 80 °C the driver is not allowed to use full revs.", shape: () => sender("heat"), places: one(heat, coolerMove(sizes, plan, 0, 0.05)) },
    { group, name: "Coolant temperature sensor", spec: "M12 × 1.5", job: "Tells the engine computer when to take power away to save the engine.", shape: () => sender("heat"), places: one(water, way(0.68, 0, 0)) },
    { group, name: "Engine wiring loom", spec: "Nylon braid, 60-pin connector", job: "Every sensor, coil and injector is wired to one plug at the bulkhead, so the engine comes out in minutes.", shape: () => loom(sizes, [[crank, SENDER.crank], [pressure, SENDER.pressure], [heat, SENDER.heat], [water, SENDER.heat]]), places: one(new Matrix4(), way(0.95, 0, 0.75)) },
    { group: "Lifting eyes", name: "Lifting eye", spec: "Steel, 6 mm", job: "The crane hooks in here. Two at opposite corners keep the engine level.", shape: liftingEye, places: eyes },
    { group: "Lifting eyes", name: "Lifting eye bolt", spec: "M8 × 22", job: "Two per eye, into the ends of the cylinder heads.", shape: () => bolt(8, 22, "hex", FINISH.zinc), places: eyes.flatMap(({ at, away }) => [0.013, -0.013].map((x) => ({ at: after(at, [x, 0, 0.006]), away: away.clone().add(way(Math.sign(away.x) * 0.06, 0, 0)) }))) },
  ];
}

/** Two eyes at opposite corners of the engine. */
function liftingEyes({ banks, front, length, deck }: Sizes): { at: Matrix4; away: Vector3 }[] {
  const at = ({ frame, side, centre }: Bank, end: 1 | -1) => {
    const flat = Math.abs(frame.way(0, 0, 1).z) < 0.1;
    const { y, z } = flat ? frame.way(0, 0.052, deck + 0.06) : frame.way(0, 0.05, deck + 0.06);
    const out = frame.way(0, 0.12, 0.72);
    return end > 0 ? { at: SECTION.put([y, z, front + 0.0425]), away: way(0.72, 0, 0.1) } : { at: SECTION.put([y, z, side * centre - length / 2 + 0.0115], REARWARD), away: way(-0.2, out.y, out.z) };
  };
  return [at(banks[banks.length - 1], 1), at(banks[0], -1)];
}
const liftingEye = () => solid(cut(hull([...circle(0.0105, 14, [0.0135, 0]), ...circle(0.0105, 14, [-0.0135, 0]), ...circle(0.0185, 24, [0, 0.062])]), 0.006,
  [circle(0.0044, 14, [0.013, 0]), circle(0.0044, 14, [-0.013, 0]), circle(0.0105, 24, [0, 0.064])], 0.0009).translate(0, 0, 0.003), FINISH.zinc);

/** Trunks along the injectors, a branch to every connector, and all of it together to the plug where the car takes over. */
function loom(sizes: Sizes, own: readonly (readonly [Matrix4, number])[]): BufferGeometry {
  const { banks, front, back, length, spec } = sizes;
  const parts = [...topEnd(sizes), ...breathing(sizes), ...bottomEnd(sizes)];
  const placesOf = (name: string) => parts.filter((part) => part.name.startsWith(name)).flatMap(({ places }) => places.map(({ at }) => at as Matrix4));
  const goal = fromEngine(sizes, COUPLINGS.wiring);
  const injectors = placesOf("Injector plug");
  const body = new Solid();

  // One trunk per row of injectors, tied to the back of the fuel rail.
  const onRail = (at: Matrix4): Spot => {
    const up = way(0, 0, 0).setFromMatrixColumn(at, 0).setX(0).normalize();
    const aside = way(0, 0, 0).setFromMatrixColumn(at, 1);
    const [above, beside] = spec.id === "v12" ? [0.05, 0.02] : [0.061, 0.008];
    return [at.elements[12], at.elements[13] + above * up.y - beside * aside.y, at.elements[14] + above * up.z - beside * aside.z];
  };
  const rows = sides.map((side) => injectors.filter((at) => Math.sign(at.elements[13]) === side).map(onRail).sort((a, b) => b[0] - a[0])).filter((row) => row.length > 0);
  const meeting: Spot = [goal[0] - 0.1, goal[1] - 0.004, goal[2] - 0.006];
  const trunks = rows.map((row): Spot[] => {
    const [[x, y, z], last] = [row[0], row[row.length - 1]];
    const lead: Spot[] = spec.id === "v6" ? [[front + 0.19, y * 0.8, 0.32], [front + 0.15, y * 0.86, 0.14]] : [[(x + meeting[0]) / 2 + 0.035, y * 0.75 + meeting[1] * 0.25, z * 0.6 + meeting[2] * 0.4 - 0.02]];
    return [meeting, ...lead, [x + 0.045, y, z + 0.004], ...row, [last[0] - 0.05, last[1], last[2] - 0.006],
      // Behind the heads, where the looms of the coils end.
      ...(last[0] - 0.08 > back ? [[back - 0.016, last[1], last[2] - 0.012] as Spot] : [])];
  });
  const lower = lowerTrunk(sizes, meeting, trunks[trunks.length - 1].at(-1)!);
  for (const line of trunks) body.add(run(line, 0.0058, 9), SLEEVE);
  body.add(run(lower, 0.0046, 8), SLEEVE);
  body.add(run([meeting, [goal[0] - 0.06, goal[1], goal[2]], [goal[0] - 0.036, goal[1], goal[2]]], 0.0085, 14), SLEEVE).put(loomPlug(), aim(goal, [1, 0, 0]))
    .add(run([further(meeting, trunks[0][1], 0.02), meeting, [goal[0] - 0.075, goal[1], goal[2]]], 0.0098, 14), FINISH.rubber);

  const samples = [...trunks.map((line) => curveOf(line).getSpacedPoints(70).slice(8)), curveOf(lower).getSpacedPoints(60).slice(6)].flat();
  const nearest = (to: Spot) => {
    const goal = new Vector3(...to);
    return spot(samples.reduce((best, point) => (point.distanceToSquared(goal) < best.distanceToSquared(goal) ? point : best)));
  };
  for (const at of injectors) {
    // Around the rail.
    const end = pointIn(at, [0.012, 0.0025, 0.051]);
    body.add(run([end, pointIn(at, [0.03, -0.017, 0.056]), pointIn(at, [0.055, -0.012, 0.052]), nearest(pointIn(at, [0.07, 0, 0.05]))], 0.0022, 5, 0.007), FINISH.rubber);
  }
  /** `end` is where the wires leave, along its z. */
  const branch = (end: Matrix4, thick: number, connected = false, bow = connected ? 0.045 : 0.026, start?: Spot) => {
    const [at, ahead] = [pointIn(end, [0, 0, 0]), pointIn(end, [0, 0, bow])];
    // Wires that point sideways bend to the rear, around their own sensor.
    const from = start ?? nearest(connected || Math.abs(ahead[0] - at[0]) > 0.5 * bow ? ahead : [ahead[0] - 0.055, ahead[1], ahead[2]]);
    const far = Math.hypot(...between(from, at));
    const share = (part: number): Spot => [from[0] + (ahead[0] - from[0]) * part, from[1] + (ahead[1] - from[1]) * part, from[2] + (ahead[2] - from[2]) * part - 0.011];
    const line: Spot[] = [from, ...(start ? [0.3, 0.7].map((part): Spot => [ahead[0], ...share(part).slice(1)] as unknown as Spot) : far > 0.14 ? [share(0.33), share(0.67)] : []), pointIn(end, [0, 0, Math.min(bow, 0.45 * far)]), at];
    body.add(run(line, thick, 6, 0.01), SLEEVE);
    // Shrink tube where the branch leaves, and a marked sleeve near the plug.
    body.add(strut(from, further(from, line[1], 0.022), thick + 0.0013), FINISH.rubber).add(tube(thick + 0.0008, thick * 0.9, 0.018, 0.028, 10), PAINTED, aim(at, between(at, line[line.length - 2])));
    if (connected) body.put(plug(), aim(at, between(ahead, at)));
  };
  const meet = (name: string, local: Spot, to: Spot, thick: number, bow?: number, start?: Spot) => {
    for (const at of placesOf(name)) branch(at.clone().multiply(aim(local, to)), thick, true, bow, start);
  };
  meet("Camshaft sensor", [0.007, 0.0645, -0.062], [0, 0, -1], 0.0026);
  meet("Throttle actuator", [0.064, -0.026, 0.012], [1, 0, 0], 0.0036);
  meet("Manifold pressure sensor", [-0.052, 0, 0.0105], [-1, 0, 0], 0.0026);
  meet("Airbox pressure sensor", [-0.052, 0, 0.0105], [-1, 0, 0], 0.0026);
  meet("Lambda sensor", [0.004, 0.127, 0.07], [0, 1, 0], 0.003);
  // Down behind the heads. Trunks are sorted from left to right, banks may not be.
  banks.forEach(({ side, frame }, i) => {
    const left = frame.way(0, 0, 1).y > 0;
    meet(placesNamed(parts, "Coil loom")[i], [-side * (length / 2 + 0.0145), 0.0141, 0.112], [0, 0, -1], 0.0038, 0.03, trunks[left ? 0 : trunks.length - 1].at(-1));
  });
  placesNamed(parts, "Knock sensor lead").forEach((name, i) => {
    const { side, centre } = banks[banks.length === 1 ? 0 : i];
    const reach = length / 2 + side * (side * placesOf(name)[0].elements[12] - centre) - KNOCK_LEAD;
    meet(name, [-side * (reach + 0.035), banks.length === 1 && i === 0 ? 0.024 : 0, 0.0052], [-side, 0, 0], 0.0026, 0.018);
  });
  // The sensors of the V6 look down to the floor.
  for (const [at, out] of own) branch(after(at, [0, 0, out]), 0.0028, false, spec.id === "v6" ? 0.012 : undefined);
  return body.build();
}
/** The branch to the sensors low on the right-hand side of the engine: crankshaft, oil and one knock sensor. */
function lowerTrunk({ spec, front, back }: Sizes, meeting: Spot, rear: Spot): Spot[] {
  if (spec.id === "flat-6") return [meeting, [front + 0.09, -0.1, 0.36], [front - 0.02, -0.075, 0.27], [0.03, -0.06, 0.25], [back + 0.07, -0.062, 0.2]];
  if (spec.id === "v6") return [rear, [back - 0.03, rear[1] + 0.01, rear[2] - 0.03], [back - 0.005, -0.27, -0.02], [back + 0.035, -0.2, -0.05], [-0.06, -0.178, -0.052], [0.02, -0.176, -0.05]];
  const down: Spot[] = spec.id[0] === "i" ? [[front + 0.075, -0.205, 0.38], [front + 0.05, -0.235, 0.28], [front + 0.04, -0.252, 0.13]] : [[front + 0.075, -0.3, 0.33], [front + 0.06, -0.34, 0.2], [front + 0.02, -0.275, 0.06]];
  return [meeting, ...down, [front - 0.09, -0.25, 0.012], [(front + back) / 2, -0.252, -0.056], [back + 0.1, -0.235, -0.066], [back + 0.05, -0.17, -0.058]];
}
const placesNamed = (parts: readonly Part[], start: string) => parts.map(({ name }) => name).filter((name) => name.startsWith(start));

/** A round connector as in aircraft: a quarter turn of its ring locks 60 pins. */
function loomPlug(): BufferGeometry {
  const body = new Solid()
    .add(turned([[0.0085, -0.05], [0.0105, -0.049], [0.0125, -0.034], [0.0125, -0.03]], 24), FINISH.rubber)
    .add(turned([[0.0125, -0.031], [0.0155, -0.03], [0.0155, -0.022], [0.0145, -0.021]], 28), HARD_BLACK)
    .add(turned([[0.0145, -0.0215], [0.0185, -0.0208], [0.0185, -0.0045], [0.0175, -0.0035], [0.0155, -0.0035]], 32), HARD_BLACK)
    .add(turned([[0.0155, -0.004], [0.0155, 0], [0.0138, 0], [0.0138, -0.006], [0, -0.006]], 28), { ...FINISH.steel, colour: "#a5a08c" })
    .add(tube(0.0187, 0.018, -0.0135, -0.0115, 32), { ...FINISH.plastic, colour: "#e0b020" });
  for (let i = 0; i < 20; i++) body.add(brick(0.0014, 0.0022, 0.011), HARD_BLACK, place([0, 0, 0], [0, 0, 18 * i * DEGREE]).multiply(place([0.0186, 0, -0.0125], [0, 0, Math.PI / 2])));
  for (const [radius, count] of [[0.0035, 6], [0.0075, 12], [0.0112, 18]] as const) for (let i = 0; i < count; i++) body.add(rod(0.0005, -0.006, -0.002, 5), FINISH.gold, place([...polar(radius, (360 * i) / count), 0]));
  return body.build();
}
