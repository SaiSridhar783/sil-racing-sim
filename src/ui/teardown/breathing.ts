// How an engine breathes: intake, fuel, exhaust manifolds and turbochargers.
// Two families share most parts. Without turbos every cylinder has its own throttle body under a carbon airbox; with turbos the
// air goes through a compressor, a charge pipe and one throttle into a plenum.

import { BufferGeometry, CatmullRomCurve3, CubicBezierCurve3, Matrix4, Quaternion, TorusGeometry, TubeGeometry, Vector3 } from "three";
import { toCreasedNormals } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { around, hull } from "./loops.ts";
import { CAR, type Part, type Place, SECTION } from "./part.ts";
import { bar, box, carve, drum, extrusion, type Field, grown, hose, join, moved, sculpt, spun } from "./sculpt.ts";
import { bolt, circle, cut, FINISH, type Finish, lettering, nut, pipe, place, type Point, rod, rounded, Solid, solid, type Spot, tube, turned } from "./shapes.ts";
import { type Bank, HEAD, type Sizes } from "./sizes.ts";

const DEGREE = Math.PI / 180;
const FORWARD = new Vector3(1, 0, 0);
const REARWARD = new Vector3(-1, 0, 0);
const sides = [1, -1] as const;

const DARK: Finish = { colour: "#08080a", metal: 0, rough: 0.95, skin: "plain" };
const WELD: Finish = { colour: "#c9c2b6", metal: 1, rough: 0.3, skin: "heated" };
const SHEET: Finish = { colour: "#c8b083", metal: 1, rough: 0.42, skin: "plain" };
const LATCH: Finish = { colour: "#c23a1e", metal: 0, rough: 0.5, skin: "plain" };
const BRAID: Finish = { colour: "#8f9296", metal: 1, rough: 0.5, skin: "plain" };
const SILICONE: Finish = { colour: "#1c3f8c", metal: 0, rough: 0.5, skin: "rubber" };
/** Cast iron that has glowed. */
const STAINED: Finish = { colour: "#7d6a5c", metal: 0.9, rough: 0.6, skin: "heated" };
const PAPER: Finish = { colour: "#b9382c", metal: 0, rough: 0.9, skin: "rubber" };

/** Outer radius of the pipe that the car's exhaust takes over. */
const OUTLET = 0.03;
/** Radius of the lips that a V-band clamp pulls together, and thickness of each. */
const LIP = { radius: OUTLET + 0.006, thickness: 0.005 };

const spot = ({ x, y, z }: Vector3): Spot => [x, y, z];
/** Added to a name when there is one on either side. */
const HANDS = [", left", ", right"] as const;
/** Puts the z axis of a part at a point and lets it look a certain way. */
const towards = (at: Vector3, way: Vector3) =>
  new Matrix4().makeRotationFromQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), way.clone().normalize())).setPosition(at);
const rectangle = (width: number, height: number): Point[] => [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([x, y]) => [(x * width) / 2, (y * height) / 2]);
const stadium = (half: number, radius: number, grow = 0) => rounded(2 * (half + grow), 2 * (radius + grow), (radius + grow) * 0.999);
/** A threaded hole seen from above: too small for a casting. */
const thread = (size: number) => turned([[size / 2000, 0.0003], [0, 0.0003]], 12);
const PITCH: Readonly<Record<number, number>> = { 4: 0.0007, 5: 0.0008, 6: 0.001, 8: 0.00125 };
/** A socket screw with fewer triangles than a bolt(), for those that come in dozens. The head stands on z = 0. */
function screw(size: number, length: number, finish: Finish = FINISH.black): BufferGeometry {
  const [d, end, smooth] = [size / 1000, -length / 1000, size < 5 ? 9 : 12];
  return new Solid()
    .add(turned([[0.48 * d, 0], [0.78 * d, 0], [0.78 * d, 0.92 * d], [0.7 * d, d], [0.45 * d, d], [0.45 * d, 0.45 * d]], smooth), finish)
    .add(cut(circle(0.46 * d, 6), 0.0002), DARK, place([0, 0, 0.55 * d]))
    .add(turned([[0, end], [0.42 * d, end], [0.5 * d, end + 0.1 * d]], smooth - 2), finish)
    .add(turned([[0.5 * d, end + 0.1 * d], [0.5 * d, 0]], smooth - 2), { ...finish, pitch: PITCH[size] })
    .build();
}
/** A brass nipple for a rubber hose, standing on z = 0. */
const BARB: readonly Point[] = [[0.0034, -0.006], [0.0034, 0.002], [0.0044, 0.002], [0.0044, 0.005], [0.0024, 0.005], [0.0024, 0.0065], [0.0032, 0.0072], [0.0025, 0.0095], [0.0025, 0.0102], [0.0033, 0.0109], [0.0022, 0.0142], [0.0012, 0.0142]];
/** A thin hose between two nipples that both look along their z axis. */
function thinHose(from: Matrix4, to: Matrix4, reach: number): BufferGeometry {
  const at = (nipple: Matrix4, z: number) => new Vector3(0, 0, z).applyMatrix4(nipple);
  const curve = new CubicBezierCurve3(at(from, 0.0062), at(from, reach), at(to, reach), at(to, 0.0062));
  const body = new Solid().add(new TubeGeometry(curve, 26, 0.0042, 9), SILICONE);
  for (const nipple of [from, to]) body.add(tube(0.0049, 0.004, 0.0075, 0.0115, 14), FINISH.steel, nipple);
  return body.build();
}
const mm = (metres: number) => (metres * 1000).toFixed(1).replace(/\.0$/, "");

export function breathing(sizes: Sizes): Part[] {
  if (sizes.spec.turbos) return [...plenumIntake(sizes), ...turbocharged(sizes)];
  return [...throttles(sizes), ...(isFlat(sizes) ? flatExhaust(sizes) : freeExhaust(sizes))];
}

const isFlat = ({ spec: { banks } }: Sizes) => Math.abs(banks[0]) === 90;

/** Where the car's fuel hoses plug in, in engine axes: at the end of each coupling, with z looking away from it. */
export function fuelCouplings(sizes: Sizes): { feeds: Matrix4[]; back: Matrix4 } {
  const parts = breathing(sizes);
  const ends = (name: string, end: Matrix4) =>
    (parts.find((part) => part.name === name)?.places ?? []).map(({ at }) => (at as Matrix4).clone().multiply(end).multiply(place([0, 0, 0.028])));
  return { feeds: ends("Fuel line union", FEED_END), back: ends("Fuel pressure regulator", RETURN_END)[0] };
}
/** Hose ends of the union and of the regulator, seen from the end of the rail. */
const FEED_END = place([0, 0.0235, 0.0748], [-62 * DEGREE, 0, 0]);
const RETURN_END = place([0, 0.0575, 0.0605], [-20 * DEGREE, 0, 0]);

/** Blends swell a body a little beyond the box around its pieces; without room for that it would be cut open there. */
const roomy = (body: Field, by = 0.004): Field => ({ ...body, low: body.low.map((v) => v - by) as unknown as Spot, high: body.high.map((v) => v + by) as unknown as Spot });

// Ports

/** The ports on one side of a head. Axes: x along the crank, y out of the head, z up the bore; the origin lies between the ports. */
interface Row {
  bank: Bank;
  axes: Matrix4;
  /** Which side of the bank: 1 = the inside of the vee. */
  side: 1 | -1;
  /** From the front to the back of the car. */
  ports: readonly number[];
  out: Vector3;
  up: Vector3;
}

function rowOf({ width, deck }: Sizes, bank: Bank, side: 1 | -1): Row {
  const axes = bank.frame.put([bank.centre, (side * width) / 2, deck + HEAD.ports], [0, 0, side === 1 ? 0 : Math.PI]);
  const front = side * bank.side;
  const ports = bank.cylinders.map(({ x }) => side * (bank.side * x - bank.centre)).sort((a, b) => front * (b - a));
  const [out, up] = [new Vector3(0, 1, 0), new Vector3(0, 0, 1)].map((way) => way.transformDirection(axes));
  return { bank, axes, side, ports, out, up };
}

/** Two studs beside every port, one high and one low, as the head has them. */
const studs = (bore: number, side: number): Point[] => sides.map((along) => [along * side * 0.36 * bore, along * 0.017]);
/** Outlines of flanges are drawn along the crank and down the bore, with the thickness going out of the head. */
const OUTWARD = place([0, 0, 0], [-Math.PI / 2, 0, 0]);
const portFlange = (bore: number, side: number, opening: readonly Point[]) =>
  hull([...opening, ...studs(bore, side).flatMap(([x, z]) => circle(0.0095, 16, [x, -z]))]);
const studHoles = (bore: number, side: number, radius = 0.0043) => studs(bore, side).map(([x, z]) => circle(radius, 14, [x, -z]));

const onPorts = (rows: readonly Row[], away: (row: Row) => Vector3, spots: readonly Spot[], turn?: Spot): Place[] =>
  rows.flatMap((row) => row.ports.flatMap((port) => spots.map(([x, y, z]) => ({ at: row.axes.clone().multiply(place([port + x, y, z], turn)), away: away(row) }))));

// Pipes

interface Run {
  from: Vector3;
  /** Direction in which the gas leaves the port. */
  out: Vector3;
  to: Vector3;
  /** Direction in which it arrives. */
  into: Vector3;
}

/**
 * Finds the way of several pipes of nearly the same length. They are treated like stiff ropes under water that push each other
 * and the engine away. `equal` = how much of the difference in length is made up; `clear` moves a point out of the engine.
 */
function lay(runs: readonly Run[], radius: number, equal: number, clear: (point: Vector3) => void): Spot[][] {
  const direct = runs.map(({ from, out, to, into }) => {
    const reach = 0.5 * from.distanceTo(to);
    return new CubicBezierCurve3(from, from.clone().addScaledVector(out, reach), to.clone().addScaledVector(into, -reach), to);
  });
  const lengths = direct.map((curve) => curve.getLength());
  const longest = Math.max(...lengths);
  const count = Math.min(30, Math.max(12, Math.round(longest / (0.6 * radius))));
  const ropes = direct.map((curve, i) => {
    const extra = (longest - lengths[i]) * equal;
    const { from, out, to, into } = runs[i];
    const step = (lengths[i] + extra) / (count - 1);
    const nodes = curve.getSpacedPoints(count - 1).map((point, k) => point.addScaledVector(into, -extra * 0.6 * Math.sin((Math.PI * k) / (count - 1))));
    for (const k of [0, 1]) {
      nodes[k] = from.clone().addScaledVector(out, k * step);
      nodes[count - 1 - k] = to.clone().addScaledVector(into, -k * step);
    }
    return { nodes, step };
  });
  const [gap, middle] = [new Vector3(), new Vector3()];
  const free = (k: number) => k > 1 && k < count - 2;
  /** Brings two points to a distance from each other; ends stay where they are. */
  const settle = (a: Vector3, b: Vector3, freeA: boolean, freeB: boolean, distance: number) => {
    const share = Number(freeA) + Number(freeB);
    if (!share) return;
    gap.subVectors(b, a);
    gap.multiplyScalar((distance / (gap.length() || 1) - 1) / share);
    if (freeA) a.sub(gap);
    if (freeB) b.add(gap);
  };
  const apart = 2 * radius + 0.003;
  const tightest = 1.7 * radius;
  for (let round = 0; round < 420; round++) {
    for (const { nodes } of ropes) for (let k = 2; k < count - 2; k++) nodes[k].lerp(middle.addVectors(nodes[k - 1], nodes[k + 1]).multiplyScalar(0.5), 0.45);
    ropes.forEach(({ nodes, step }, i) => {
      for (let j = i; j < ropes.length; j++) {
        const others = ropes[j].nodes;
        for (let k = 0; k < count; k++) {
          for (let m = i === j ? k + 7 : 0; m < count; m++) if (nodes[k].distanceToSquared(others[m]) < apart ** 2) settle(nodes[k], others[m], free(k), free(m), apart);
        }
      }
      for (let k = 2; k < count - 2; k++) clear(nodes[k]);
      const chord = 2 * step * Math.cos(step / tightest / 2);
      for (let k = 0; k < count - 2; k++) if (nodes[k].distanceToSquared(nodes[k + 2]) < chord ** 2) settle(nodes[k], nodes[k + 2], free(k), free(k + 2), chord);
      for (let k = 0; k < count - 1; k++) settle(nodes[k], nodes[k + 1], free(k), free(k + 1), step);
    });
  }
  return ropes.map(({ nodes }) => nodes.map(spot));
}

type Heat = (x: number, y: number, z: number) => number;
/** Fades from 1 at the port to 0 a third of a metre away. */
const heatFrom = (port: Vector3, reach = 0.35): Heat => (x, y, z) => Math.max(0, 1 - Math.hypot(x - port.x, y - port.y, z - port.z) / reach);

const bead = (radius: number) => turned([[radius - 0.0003, -0.0024], [radius + 0.0013, 0], [radius - 0.0003, 0.0024]], 22);

/** A tube of short bends welded together. */
function addWelded(body: Solid, points: readonly Spot[], radius: number, heat: Heat, joints = 5): Solid {
  body.add(pipe(points, radius, 32, radius < 0.025 ? 18 : 28), FINISH.exhaust, undefined, heat);
  for (let i = 0; i < joints; i++) {
    const k = Math.round(((i + 0.4) * (points.length - 1)) / joints);
    const [at, next] = [points[k], points[k + 1]].map((point) => new Vector3(...point));
    body.add(bead(radius), WELD, towards(at, next.sub(at)), heat);
  }
  return body;
}

/** Where `count` pipes lie side by side in a bundle, seen along them: outer column first. */
function bundle(count: number, spacing: number): Point[] {
  const outer = Math.ceil(count / 2);
  return Array.from({ length: count }, (_, i) => {
    const [column, row, rows] = i < outer ? [1, i, outer] : [-1, i - outer, count - outer];
    return [(column * spacing) / 2, (row - (rows - 1) / 2) * spacing];
  });
}

/** Gives a casting the colours of a part that has been hot. */
function heated(shape: BufferGeometry, heat: Heat): BufferGeometry {
  const [skin, at] = [shape.getAttribute("skin"), shape.getAttribute("position")];
  for (let i = 0; i < skin.count; i++) skin.setZ(i, heat(at.getX(i), at.getY(i), at.getZ(i)));
  return shape;
}

const HOT: Finish = { ...FINISH.exhaust, rough: 0.42 };
const HOT_CUT: Finish = { ...FINISH.exhaust, rough: 0.26 };

// Exhaust of the engines without turbos

/** Measured along a collector: length, depth of the sockets for the pipes. */
const COLLECTOR = { length: 0.105, socket: 0.026 };
/** Studs that carry a heat shield: angle around the pipe in degrees, distance along it. */
const SHIELD_STUDS = [38, -38].flatMap((angle) => [0.03, 0.085].map((z) => ({ angle, z })));

/** From the crankshaft to the middle of a pipe that runs beside the bell housing. */
const PAST_BELL = 0.206;

function freeExhaust(sizes: Sizes): Part[] {
  const { spec: { bore }, banks, back, outlets } = sizes;
  const radius = 0.21 * bore;
  const rows = banks.map((bank) => rowOf(sizes, bank, -1));
  const [{ side, ports }] = rows;
  const spacing = 2 * radius + 0.0035;
  const lines = Math.ceil(ports.length / 2);
  const slots = bundle(ports.length, spacing);
  const shield = (lines * spacing) / 2 + 0.024;
  // The collector lies below the rear ports. In its axes x points away from the engine and z along the gas.
  const collectors = rows.map((row) => {
    const centre = new Vector3().setFromMatrixPosition(row.axes).setX(back + 0.045 + COLLECTOR.length);
    centre.addScaledVector(row.out, spacing + 0.014).addScaledVector(row.up, -0.044 - (lines * spacing) / 2);
    // The elbow behind it has to pass the bell housing.
    centre.y = Math.sign(centre.y) * Math.max(Math.abs(centre.y), Math.sqrt(PAST_BELL ** 2 - centre.z ** 2));
    return new Matrix4().makeBasis(row.out, new Vector3().crossVectors(REARWARD, row.out), REARWARD).setPosition(centre);
  });
  const group = "Exhaust";
  const away = (distance: number, along = 0) => ({ out }: Row) => out.clone().multiplyScalar(distance).add(new Vector3(along, 0, -0.15 * distance));
  const onCollectors = (distance: number, along: number, spots: readonly Matrix4[]): Place[] =>
    rows.flatMap((row, i) => spots.map((at) => ({ at: collectors[i].clone().multiply(at), away: away(distance, along)(row) })));
  const shieldBolts = SHIELD_STUDS.map(({ angle, z }) => place([0, 0, z], [0, 0, angle * DEGREE]).multiply(place([shield + 0.0012, 0, 0], [0, Math.PI / 2, 0])));

  const pipes = rows.flatMap((row, index) => {
    // Pipes from the front take the outer places, the front one on top.
    const upright = new Vector3(0, 1, 0).transformDirection(collectors[index]).dot(row.up) > 0 ? -1 : 1;
    const ends = slots.map(([u, v]): Point => [u, upright * v]);
    const ways = once(() => lay(row.ports.map((port, i) => ({
      from: new Vector3(port, 0.0095, 0).applyMatrix4(row.axes), out: row.out, to: new Vector3(...ends[i], COLLECTOR.socket - 0.003).applyMatrix4(collectors[index]), into: REARWARD,
    })), radius, ports.length > 4 ? 0.55 : 0.75, clearOf(row, radius)));
    return row.ports.map((port, i): Part => ({
      group, name: `Primary pipe, cylinder ${1 + index * ports.length + i}`, spec: `Inconel, ${mm(2 * radius)} × 0.9 mm, bends welded together`,
      job: "All of them are about equally long, so the pressure wave of one cylinder helps the next one to empty.",
      shape: () => primary(bore, row, port, ways()[i], radius, collectors[index].clone().multiply(hook(ends[i], radius, -0.013))),
      places: [{ at: CAR.put([0, 0, 0]), away: away(0.34)(row) }],
    }));
  });
  const elbows = rows.map((row, index): Part => ({
    group, name: `Outlet elbow, ${index ? "right" : "left"}`, spec: "Cast Inconel, 60 mm outlet", job: "Goes flat behind the cylinder head, where a round pipe would not fit, and hands the gas to the car.",
    shape: () => outletElbow(new Vector3(0, 0, COLLECTOR.length).applyMatrix4(collectors[index]), new Vector3(...outlets[index])),
    places: [{ at: CAR.put([0, 0, 0]), away: away(0.34, -0.42)(row) }],
  }));
  return [
    {
      group, name: "Exhaust port gasket", spec: "Embossed steel, three layers", job: "Keeps gas of 900 °C from blowing out between head and pipe.",
      shape: () => portGasket(bore, side, 0.235, 0.157), places: onPorts(rows, away(0.12), [[0, 0.0006, 0]]),
    },
    ...exhaustFasteners(bore, rows, away(0.06), away(0.6)),
    ...pipes,
    { group, name: "Collector", spec: `${ports.length} into 1, Inconel`, job: "Lets the pipes meet at a shallow angle. The pulse of one then sucks at the others.", shape: () => collector(slots, radius, shield), places: onCollectors(0.34, -0.17, [new Matrix4()]) },
    { group, name: "Slip joint spring", spec: "Stainless steel", job: "Holds pipe and collector together but lets them grow and shake. A rigid joint would crack.", shape: slipSpring, places: onCollectors(0.46, -0.06, slots.map((slot) => hook(slot, radius, 0.0115))) },
    { group, name: "Collector heat shield", spec: "Beaded aluminium, 1 mm", job: "Keeps the glow of the collector away from floor and wiring.", shape: () => heatShield(shield, 0.112), places: onCollectors(0.47, -0.2, [new Matrix4()]) },
    { group, name: "Heat shield bolt", spec: "M6 × 12, stainless", job: "Screwed into a boss that keeps an air gap under the sheet.", shape: () => bolt(6, 12, "hex", FINISH.steel), places: onCollectors(0.56, -0.2, shieldBolts) },
    { group, name: "V-band clamp", spec: "Stainless, 72 mm", job: "One bolt draws its wedge over both lips and presses them together all around.", shape: () => vBand(LIP.radius), places: onCollectors(0.34, -0.3, [place([0, 0, COLLECTOR.length], [0, 0, 2.2])]) },
    ...elbows,
    { ...LAMBDA, places: onCollectors(0.62, -0.17, [place([OUTLET + 0.004, 0, 0.088], [0, Math.PI / 2, 0])]) },
  ];
}

/** Nothing of an engine hangs lower than this: 115 mm above the road. */
const LOWEST = -0.155;

/**
 * Under a flat engine there are 75 mm between the heads and the floor, so all pipes run side by side in one layer. The pipe of the
 * rear cylinder is hardly more than an elbow and joins the two others from the side, where the gas turns up behind the head.
 */
function flatExhaust(sizes: Sizes): Part[] {
  const { spec: { bore }, banks, back, outlets } = sizes;
  const radius = 0.21 * bore;
  const level = LOWEST + radius + 0.0068;
  const rows = banks.map((bank) => rowOf(sizes, bank, -1));
  const group = "Exhaust";
  const last = Math.min(...rows.map(({ axes, ports }) => new Vector3(ports[2], 0, 0).applyMatrix4(axes).x));
  const beside = new Vector3().setFromMatrixPosition(rows[0].axes).y;
  const manifolds = rows.map((row, index) => {
    const side = index ? -1 : 1;
    const at = (x: number, y: number, z = level) => new Vector3(x, side * y, z);
    const meeting = at(back + 0.007, 0.188, level + 0.003);
    const corner = at(last, beside);
    const slant = meeting.clone().sub(corner).setZ(0).normalize();
    /** Mouths of the sockets: z along the gas, x to the ear for the spring. */
    const mouths = [
      ...[0.1495, 0.199].map((y) => new Matrix4().makeBasis(new Vector3(0, 0, 1), new Vector3(0, 1, 0), REARWARD).setPosition(at(back + 0.112, y))),
      new Matrix4().makeBasis(new Vector3(side * slant.y, -side * slant.x, 0), new Vector3(0, 0, -side), slant).setPosition(corner.clone().addScaledVector(slant, 0.038)),
    ];
    const ways = row.ports.map((port, i) => {
      const start = new Vector3(port, 0.0095, 0).applyMatrix4(row.axes);
      const end = new Vector3(0, 0, COLLECTOR.socket - 0.003).applyMatrix4(mouths[i]);
      const turn = i < 2 ? at(back + 0.127, Math.abs(end.y)) : corner;
      const below = start.clone().setZ(level);
      const corners = below.distanceTo(turn) > 0.01 ? [start, below, turn, end] : [start, below, end];
      return new CatmullRomCurve3(bends(corners, 1.7 * radius)).getSpacedPoints(32).map(spot);
    });
    return { row, side, mouths, ways, meeting, to: new Vector3(...outlets[index]) };
  });
  const down = (distance: number, along = 0, sideways = 0) => (side: number) => new Vector3(along, side * sideways, -distance);
  const onEach = (away: (side: number) => Vector3, spots: (manifold: (typeof manifolds)[number]) => readonly Matrix4[]): Place[] =>
    manifolds.flatMap((manifold) => spots(manifold).map((at) => ({ at, away: away(manifold.side) })));
  const screws = SHIELD_SCREWS.map(([x, y]): Spot => [back + x, y, SHIELD_LEVEL + 0.0012]);
  return [
    {
      group, name: "Exhaust port gasket", spec: "Embossed steel, three layers", job: "Keeps gas of 900 °C from blowing out between head and pipe.",
      shape: () => portGasket(bore, rows[0].side, 0.235, 0.157), places: onPorts(rows, () => down(0.14)(1), [[0, 0.0006, 0]]),
    },
    ...exhaustFasteners(bore, rows, () => down(0.07)(1), () => down(0.6)(1)),
    ...manifolds.flatMap(({ row, mouths, ways }, index) => row.ports.map((port, i): Part => ({
      group, name: `Primary pipe, cylinder ${1 + index * 3 + i}`, spec: `Inconel, ${mm(2 * radius)} × 0.9 mm, bends welded together`,
      job: "Turns flat right under the head: there are only 75 mm down to the floor of the car.",
      shape: () => primary(bore, row, port, ways[i], radius, mouths[i].clone().multiply(place([radius + 0.0065, 0, -0.013]))),
      places: [{ at: CAR.put([0, 0, 0]), away: down(0.38)(1) }],
    }))),
    ...manifolds.map((manifold, index): Part => ({
      group, name: `Collector${HANDS[index]}`, spec: "3 into 1, Inconel, 60 mm outlet", job: "The pulse of one cylinder sucks at the next. Behind the head it goes flat, where a round pipe would not fit.",
      shape: () => flatCollector(manifold, radius, back), places: [{ at: CAR.put([0, 0, 0]), away: down(0.38, -0.2)(1) }],
    })),
    { group, name: "Slip joint spring", spec: "Stainless steel", job: "Holds pipe and collector together but lets them grow and shake. A rigid joint would crack.", shape: slipSpring, places: onEach(down(0.38, -0.1), ({ mouths }) => mouths.map((mouth) => mouth.clone().multiply(place([radius + 0.0065, 0, 0.0115])))) },
    ...manifolds.map(({ side }, index): Part => ({
      group, name: `Collector heat shield${HANDS[index]}`, spec: "Beaded aluminium, 1 mm", job: "Keeps the glow of the collector away from the crankcase and its oil.", inside: true,
      shape: () => flatShield(side), places: [{ at: CAR.put([back, 0, SHIELD_LEVEL]), away: down(0.3, -0.45)(1) }],
    })),
    { group, name: "Heat shield bolt", spec: "M6 × 12, stainless", job: "Screwed into a boss that keeps an air gap under the sheet.", inside: true, shape: () => bolt(6, 12, "hex", FINISH.steel), places: onEach(down(0.21, -0.45), ({ side }) => screws.map(([x, y, z]) => CAR.put([x, side * y, z]))) },
    { ...LAMBDA, places: onEach(down(0.38, -0.2, 0.09), ({ side, to }) => [new Matrix4().makeBasis(new Vector3(-side, 0, 0), new Vector3(0, 0, 1), new Vector3(0, side, 0)).setPosition(to.x + 0.012, side * LAMBDA_BOSS.y, LAMBDA_BOSS.z)]) },
  ];
}

/** Lower face of the flat heat shield, and its bolts behind the engine's rear face and beside the crank. */
const SHIELD_LEVEL = -0.0958;
const SHIELD_SCREWS: readonly Point[] = [[0.058, 0.146], [0.027, 0.206]];
const LAMBDA_BOSS = { y: 0.238, z: 0.03 };

/** In engine axes. */
function flatCollector({ side, mouths, meeting, to }: { side: number; mouths: readonly Matrix4[]; meeting: Vector3; to: Vector3 }, radius: number, back: number): BufferGeometry {
  const { socket } = COLLECTOR;
  const main = meeting.clone().setX(back + 0.05);
  const local = (mouth: Matrix4, z: number) => new Vector3(0, 0, z).applyMatrix4(mouth);
  const ducts = (grow: number, from: number) => [
    ...mouths.slice(0, 2).map((mouth) => hose([local(mouth, from), local(mouth, 0.03), main].map(spot), radius + grow, 0.0232 + grow, 8)),
    hose([main, meeting].map(spot), 0.0232 + grow, 0.0232 + grow, 3),
    hose([local(mouths[2], from), local(mouths[2], 0.028), meeting].map(spot), radius + grow, 0.0232 + grow, 7),
  ];
  const sockets = (grow: number, from: number, end: number) => mouths.map((mouth) => drum(spot(local(mouth, from)), spot(local(mouth, end)), radius + grow, grow > 0.001 ? 0.0015 : 0));
  const bosses = SHIELD_SCREWS.map(([x, y]) => drum([back + x, side * y, meeting.z], [back + x, side * y, SHIELD_LEVEL], 0.0065, 0.0008));
  const sensor = (radius_: number, inner: number, outer: number) => drum([to.x + 0.012, side * inner, LAMBDA_BOSS.z], [to.x + 0.012, side * outer, LAMBDA_BOSS.z], radius_, 0.0008);
  const body = carve(0, roomy(join(0.004, ...ducts(0.003, 0), ...sockets(0.0044, 0, socket + 0.004), elbowBody(meeting, to, 0.0252, 0.017), ...bosses, sensor(0.0125, 0.195, LAMBDA_BOSS.y))),
    ...ducts(-0.002, 0.01), ...sockets(0.0002, -0.01, socket), ...mouths.map((mouth) => moved(box([0.055, 0.055, 0.03], 0, [0, 0, -0.015]), mouth)), sensor(0.0088, 0.205, 0.3), ...elbowMouth(to));
  const shape = new Solid()
    .put(heated(sculpt(body, { finish: HOT, cut: HOT_CUT, machined: mouths.map((mouth) => moved(box([0.056, 0.056, 0.002], 0), mouth)), cell: 0.0042, error: 0.0004 }), heatFrom(local(mouths[2], 0), 0.6)))
    .add(lip(), HOT_CUT, towards(to, FORWARD));
  for (const mouth of mouths) shape.add(ear(), HOT_CUT, mouth.clone().multiply(place([radius + 0.0065, 0, 0.036])));
  return shape.build();
}

/** A small sheet between collector and cylinders, seen from above. Its place is the rear face of the engine at the crank. */
function flatShield(side: number): BufferGeometry {
  const hand = (outline: readonly Point[]) => (side > 0 ? [...outline] : outline.map(([x, y]): Point => [x, -y]).toReversed());
  const corners: Point[] = [[0.066, 0.134], [0.066, 0.196], [0.045, 0.219], [0.013, 0.219], [0.013, 0.158], [0.04, 0.134]];
  const outline = (radius: number) => hand(hull(corners.flatMap((corner) => circle(radius, 12, corner))));
  const sheet = new Solid()
    .add(cut(outline(0.004), 0.0011, SHIELD_SCREWS.map(([x, y]) => hand(circle(0.0033, 12, [x, y]))), 0.0002), SHEET, place([0, 0, 0.0006]));
  for (const y of [0.16, 0.175, 0.19]) sheet.add(cut(rounded(0.034, 0.006, 0.0029), 0.0022, [], 0.0009), SHEET, place([0.036, side * y, 0.0011], [0, 0, side * -0.45]));
  return sheet.build();
}

const LAMBDA = {
  group: "Exhaust", name: "Lambda sensor", spec: "Wideband, M18 × 1.5", job: "Measures how much oxygen is left in the exhaust, so the ECU can correct the fuel.", shape: lambdaSensor,
};

function exhaustFasteners(bore: number, rows: readonly Row[], near: (row: Row) => Vector3, far: (row: Row) => Vector3): Part[] {
  const spots = (height: number) => studs(bore, rows[0].side).map(([x, z]): Spot => [x, height, z]);
  const outward: Spot = [-Math.PI / 2, 0, 0];
  return [
    { group: "Exhaust", name: "Exhaust stud", spec: "M8 × 32, heat-resistant steel", job: "Stays in the head for good. A bolt would seize in the aluminium after a hundred heat cycles.", shape: () => stud(0.032, 0.012), places: onPorts(rows, near, spots(0), outward) },
    { group: "Exhaust", name: "Exhaust nut", spec: "M8, copper-plated", job: "Copper keeps it from welding itself to the stud, and its squashed thread locks it.", shape: copperNut, places: onPorts(rows, far, spots(0.0108), outward) },
  ];
}

const portGasket = (bore: number, side: number, half: number, radius: number) =>
  solid(cut(portFlange(bore, side, stadium(half * bore, radius * bore, 0.007)), 0.0012, [stadium(half * bore, radius * bore), ...studHoles(bore, side)]).applyMatrix4(OUTWARD), FINISH.steel);

/** Makes something when it is needed first, and keeps it. */
function once<T>(make: () => T): () => T {
  let made: T | undefined;
  return () => (made ??= make());
}

/** Keeps the axis of a pipe out of the head and the cam boxes above it, and off the floor of the car. */
function clearOf({ axes, out, up }: Row, radius: number) {
  const origin = new Vector3().setFromMatrixPosition(axes);
  const at = new Vector3();
  return (point: Vector3) => {
    at.subVectors(point, origin);
    const [y, z] = [at.dot(out), at.dot(up)];
    const wall = radius + (z > 0.03 ? 0.03 : 0.007);
    if (y < wall) point.addScaledVector(out, wall - y);
    point.z = Math.max(point.z, radius - 0.205);
  };
}

function primary(bore: number, { axes, side }: Row, port: number, points: readonly Spot[], radius: number, hooked: Matrix4): BufferGeometry {
  const heat = heatFrom(new Vector3(port, 0, 0).applyMatrix4(axes));
  const seat = axes.clone().multiply(place([port, 0.0012, 0])).multiply(OUTWARD);
  const flange = cut(portFlange(bore, side, stadium(0.23 * bore, 0.152 * bore, 0.008)), 0.0095, [circle(radius - 0.001, 28), ...studHoles(bore, side)], 0.001);
  const body = new Solid()
    .add(flange, HOT_CUT, seat.clone().multiply(place([0, 0, 0.00475])), heat)
    .add(bead(radius + 0.0012), WELD, seat.clone().multiply(place([0, 0, 0.0098])), heat)
    .add(ear(), HOT_CUT, hooked, heat);
  return addWelded(body, points, radius, heat).build();
}

/** Screwed `deep` into the head, which begins at z = 0. */
function stud(length: number, deep: number): BufferGeometry {
  const threaded = { ...FINISH.zinc, pitch: 0.00125 };
  return new Solid()
    .add(turned([[0, -deep], [0.0032, -deep], [0.004, -deep + 0.001], [0.004, -0.001]], 10), threaded)
    .add(turned([[0.0036, -0.001], [0.0036, 0.006]], 14), FINISH.zinc)
    .add(turned([[0.004, 0.006], [0.004, length - deep - 0.001], [0.0032, length - deep], [0, length - deep]], 10), threaded)
    .build();
}

const copperNut = () => new Solid()
  .add(turned([[0.0043, 0], [0.0083, 0], [0.0083, 0.0012], [0.0062, 0.0018]], 18), FINISH.copper)
  .put(nut(8, FINISH.copper), place([0, 0, 0.0012]))
  .build();

/** A place beside one pipe of a bundle, on the outside, where a spring hooks in. x points away from the pipe. */
const hook = ([u, v]: Point, radius: number, z: number) => place([u + Math.sign(u) * (radius + 0.0065), v, z], [0, 0, u > 0 ? 0 : Math.PI]);
/** The ear a spring hooks into. */
const ear = () => cut(rounded(0.011, 0.007, 0.0025), 0.0016, [circle(0.0016, 10, [0.0015, 0])], 0.0003).applyMatrix4(place([-0.0025, 0, 0], [Math.PI / 2, 0, 0]));

/** Wound tightly, with a hook at either end. */
function slipSpring(): BufferGeometry {
  const coils = 9;
  const profile = Array.from({ length: 2 * coils + 1 }, (_, i): Point => [i % 2 ? 0.0036 : 0.0027, (i / (2 * coils) - 0.5) * 0.026]);
  const body = new Solid().add(turned(profile, 9), FINISH.steel);
  for (const end of sides) body.add(pipe([[0.003, 0, end * 0.0125], [0, 0, end * 0.0165], [-0.0014, 0, end * 0.0225], [0.0008, 0, end * 0.0255]], 0.0006, 7, 4), FINISH.steel);
  return body.build();
}

/** In its own axes: x away from the engine, z along the gas. */
function collector(slots: readonly Point[], radius: number, shield: number): BufferGeometry {
  const { length, socket } = COLLECTOR;
  const merge = (grow: number, from: number) => slots.map(([u, v]) => hose([[u, v, from], [u, v, 0.03], [u * 0.55, v * 0.55, 0.066], [0, 0, 0.1]], radius + grow, OUTLET + grow - 0.0025, 10));
  const bosses = SHIELD_STUDS.map(({ angle, z }) => drum([0, 0, z], [Math.cos(angle * DEGREE) * shield, Math.sin(angle * DEGREE) * shield, z], 0.0065, 0.001));
  const body = carve(0,
    roomy(join(0.004, ...merge(0.003, 0), ...slots.map(([u, v]) => drum([u, v, 0], [u, v, socket + 0.004], radius + 0.0044, 0.0015)), drum([0, 0, 0.09], [0, 0, length], OUTLET, 0), ...bosses, drum([0, 0, 0.088], [OUTLET + 0.004, 0, 0.088], 0.0125, 0.001))),
    ...merge(-0.0028, 0.01), ...slots.map(([u, v]) => drum([u, v, -0.01], [u, v, socket], radius + 0.0002, 0)), drum([0, 0, 0.084], [0, 0, 0.2], OUTLET - 0.0032, 0), ...[-0.05, length + 0.05].map((z) => box([1, 1, 0.1], 0, [0, 0, z])));
  const shape = new Solid().put(heated(sculpt(body, { finish: HOT, cut: HOT_CUT, machined: [box([1, 1, 0.002], 0)], cell: 0.0042, error: 0.0006 }), (_x, _y, z) => 0.3 - 1.6 * z)).add(lip(), HOT_CUT, place([0, 0, length], [Math.PI, 0, 0]));
  for (const slot of slots) shape.add(ear(), HOT_CUT, hook(slot, radius, 0.036));
  return shape.build();
}

/** The end of a pipe for a V-band clamp; the joint is at z = 0 and the pipe goes up. */
const lip = (radius = LIP.radius, inner = OUTLET - 0.0018) =>
  turned([[inner, 0.012], [inner, 0], [radius, 0], [radius, 0.0018], [radius - 0.004, LIP.thickness], [radius - 0.005, LIP.thickness], [radius - 0.0053, 0.012]], 40);

/** From the collector around the rear corner of the head, in engine axes. */
function outletElbow(from: Vector3, to: Vector3): BufferGeometry {
  const body = carve(0, roomy(elbowBody(from, to)),
    ...elbowMouth(to), drum([from.x + 0.01, from.y, from.z], [from.x - 0.012, from.y, from.z], OUTLET - 0.002, 0), drum([from.x - 0.0005, from.y, from.z], [from.x + 0.1, from.y, from.z], 0.1, 0));
  return new Solid()
    .put(heated(sculpt(body, { finish: HOT, cut: HOT_CUT, cell: 0.0032, error: 0.0004 }), heatFrom(from, 1.2)))
    .add(lip(), HOT_CUT, towards(from, REARWARD))
    .add(lip(), HOT_CUT, towards(to, FORWARD))
    .build();
}

/** What has to be cut out where the elbow hands the gas to the car. */
const elbowMouth = ({ x, y, z }: Vector3) => [drum([x + 0.03, y, z], [x - 0.01, y, z], OUTLET - 0.002, 0), drum([x - 0.1, y, z], [x + 0.0005, y, z], 0.047, 0)];

/** `belly` = how far it swings outwards on its way, around the bell housing. */
function elbowBody(from: Vector3, to: Vector3, radius = OUTLET, belly = 0): Field {
  const across = new Vector3().subVectors(to, from).setX(0);
  const [way, reach] = [across.clone().normalize(), across.length()];
  const at = (x: number, along: number, side = 0): Spot => [x, from.y + way.y * along - way.z * side, from.z + way.z * along + way.y * side];
  // The round pipe turns behind the head; from there on it has to become flatter than it is wide.
  const [round, flat, turn] = [to.x + 0.005, to.x + 0.0195, 0.04];
  const start = Math.max(1.6 * turn, reach - 0.06);
  const middle = Math.max((turn + start) / 2 + 0.004, start - 0.055);
  const rise = [at(round, turn), ...(belly ? [at(round, (turn + middle) / 2, -Math.sign(from.y) * belly)] : [])];
  const bend = [
    hose([at(from.x - 0.002, 0), at(round + turn, 0), at(round + 0.293 * turn, 0.293 * turn), ...rise, at((round + flat) / 2, middle)], radius, 0.027, 14),
    ...[-1, 0, 1].map((side) => hose([...rise, at((round + flat) / 2, middle, side * 0.009), at(flat, start + 0.015, side * 0.023), at(flat, reach + 0.004, side * 0.023)], 0.026, 0.0165, 10)),
  ];

  const plate = moved(box([0.033, 0.081, 0.073], 0.0155), new Matrix4().makeBasis(FORWARD, new Vector3(0, way.z, -way.y), way).setPosition(flat, to.y - way.y * 0.006, to.z - way.z * 0.006));
  return join(0.01, ...bend, plate, drum([flat, to.y, to.z], [to.x - 0.01, to.y, to.z], OUTLET, 0));
}

/** Half a pipe of thin sheet. Its open side looks along negative x. */
function heatShield(radius: number, length: number): BufferGeometry {
  const sheet = (grow: number, thick: number, reach: number) => {
    const line = (r: number) => Array.from({ length: 27 }, (_, i): Point => {
      const angle = (i / 13 - 1) * reach * DEGREE;
      return [r * Math.cos(angle), r * Math.sin(angle)];
    });
    return [...line(radius + grow + thick), ...line(radius + grow).toReversed()];
  };
  const shell = new Solid().add(cut(sheet(0, 0.0011, 72), length), SHEET, place([0, 0, length / 2]));
  // Rolled edges and pressed beads make the thin sheet stiff.
  for (const z of [0.002, length - 0.002]) shell.add(cut(sheet(-0.0008, 0.0028, 73), 0.004, [], 0.0009), SHEET, place([0, 0, z]));
  for (const z of [0.046, 0.0575, 0.069]) shell.add(cut(sheet(0, 0.0032, 62), 0.006, [], 0.0016), SHEET, place([0, 0, z]));
  return shell.build();
}

/** Sits over two lips that meet at z = 0. */
function vBand(radius: number): BufferGeometry {
  const profile: Point[] = [[radius - 0.0045, -0.0085], [radius + 0.0008, -0.005], [radius + 0.0022, -0.0035], [radius + 0.0022, 0.0035], [radius + 0.0008, 0.005], [radius - 0.0045, 0.0085]];
  const reach = radius + 0.009;
  const clamp = new Solid().add(turned(profile, 40), FINISH.steel).add(tube(radius + 0.0032, radius + 0.002, -0.0055, 0.0055, 40), FINISH.turned);
  for (const y of sides) clamp.add(rod(0.0052, -0.0075, 0.0075, 12), FINISH.steel, place([reach, y * 0.0095, 0])).add(cut(rounded(0.012, 0.006, 0.001), 0.011), FINISH.steel, place([radius + 0.004, y * 0.0115, 0]));
  return clamp
    .put(bolt(6, 34, "hex", FINISH.steel), place([reach, 0.0147, 0], [-Math.PI / 2, 0, 0]))
    .put(nut(6, FINISH.copper), place([reach, -0.0147, 0], [Math.PI / 2, 0, 0]))
    .build();
}

/** Stands on its sealing face; the tip hangs into the pipe. */
function lambdaSensor(): BufferGeometry {
  const sensor = new Solid()
    .add(turned([[0, -0.021], [0.0045, -0.021], [0.0052, -0.02], [0.0052, -0.009]], 16), FINISH.steel)
    .add(turned([[0.0085, -0.009], [0.0088, 0]], 18), { ...FINISH.steel, pitch: 0.0015 })
    .add(tube(0.0115, 0.0088, 0, 0.0018, 20), FINISH.copper)
    .add(cut(circle(0.0127, 6), 0.0085, [], 0.0008), FINISH.steel, place([0, 0, 0.006]))
    .add(turned([[0.0092, 0.0102], [0.0092, 0.026], [0.0086, 0.027], [0.0086, 0.035], [0.008, 0.036], [0.0045, 0.0368]], 20), FINISH.turned);
  for (const angle of [0, 90, 180, 270]) sensor.add(rod(0.0011, -0.0165, -0.0115, 6), DARK, place([0, 0, 0], [0, 0, angle * DEGREE]).multiply(place([0.0046, 0, 0])));
  sensor.add(turned([[0.0062, 0.034], [0.0062, 0.041], [0.004, 0.047], [0, 0.047]], 14), FINISH.rubber);
  sensor.add(pipe([[0, 0, 0.034], [0, 0, 0.05], [0.004, 0.014, 0.066], [0.006, 0.045, 0.074], [0.004, 0.085, 0.07]], 0.0033, 22, 7), FINISH.rubber);
  return sensor.put(plug(), place([0.004, 0.083, 0.07], [-Math.PI / 2, 0, 0])).build();
}

/** An electrical connector with its locking tab. The wires enter at z = 0 and it looks along z. */
const plug = () => new Solid()
  .add(cut(rounded(0.013, 0.01, 0.002), 0.006, [], 0.001), FINISH.rubber, place([0, 0, 0.002]))
  .add(cut(rounded(0.0175, 0.0135, 0.0025), 0.019, [rounded(0.0135, 0.0095, 0.002)], 0.0007), FINISH.plastic, place([0, 0, 0.0145]))
  .add(cut(rounded(0.0135, 0.0095, 0.002), 0.012), FINISH.plastic, place([0, 0, 0.0115]))
  .add(cut(rounded(0.0075, 0.0028, 0.0008), 0.016, [], 0.0005), LATCH, place([0, 0.0079, 0.0135]))
  .build();

// Intake of the engines without turbos

/** A throttle body. In its axes z is the bore, standing upright, x lies along the crank and y points to the middle of the engine. */
interface Throttle {
  radius: number;
  /** Lean of the bank from vertical, in radians. */
  lean: number;
  /** The runner from the port: how it goes on after `share` of the bend, as (y, z). */
  bend: (share: number) => Point;
  /** Offset of the bore from the port. */
  y: number;
  /** Heights: lower end of the straight bore, shaft of the butterfly, upper face. */
  foot: number;
  shaft: number;
  top: number;
  /** Where the injector is seated, and its lean outwards. */
  injector: { y: number; z: number; lean: number };
}

function throttleOf({ spec: { bore, banks } }: Sizes): Throttle {
  const radius = 0.26 * bore;
  const lean = Math.abs(banks[0]) * DEGREE;
  const narrow = lean < 0.7;
  const [start, turn] = [0.012, narrow ? 0.03 : 0.045];
  const bend = (share: number): Point => {
    const angle = lean + (Math.PI / 2 - lean) * share;
    return [start * Math.cos(lean) + turn * (Math.sin(angle) - Math.sin(lean)), start * Math.sin(lean) + turn * (Math.cos(lean) - Math.cos(angle))];
  };
  const [y, foot] = bend(1);
  const tilt = (narrow ? 20 : 30) * DEGREE;
  return { radius, lean, bend, y, foot, shaft: foot + 0.044, top: foot + 0.07, injector: { y: y - radius - 0.004 - 0.018 * Math.sin(tilt), z: foot + 0.014 + 0.018 * Math.cos(tilt), lean: tilt } };
}

/** Thickness of the floor and the walls of the airbox. */
const WALL = 0.006;

function throttles(sizes: Sizes): Part[] {
  const { spec: { bore }, banks } = sizes;
  const throttle = throttleOf(sizes);
  const { radius, y, shaft, top } = throttle;
  const rows = banks.map((bank) => rowOf(sizes, bank, 1));
  const [{ side, ports }] = rows;

  const group = "Intake";
  const upright = (row: Row, x: number) => row.axes.clone().multiply(place([x, 0.0012, 0], [-throttle.lean, 0, 0]));
  const rise = (distance: number) => new Vector3(0, 0, distance);
  const stand = (distance: number, spots: readonly Spot[], turn?: Spot): Place[] =>
    rows.flatMap((row) => row.ports.flatMap((port) => spots.map((at) => ({ at: upright(row, port).multiply(place(at, turn)), away: rise(distance) }))));
  const around3 = [90, 210, 330].map((angle) => angle * DEGREE);
  const bolts = around3.map((angle): Spot => [(radius + 0.0085) * Math.cos(angle), y + (radius + 0.0085) * Math.sin(angle), top + WALL + 0.0045]);
  // From the last throttle to the motor of the shaft. Between the banks it hangs down beside the throttle, on a flat engine it lies.
  const aside = isFlat(sizes) ? 0.025 : 0.035;
  const end = Math.max(...ports) + radius + aside;

  return [
    { group, name: "Intake port gasket", spec: "Steel with a printed silicone bead", job: "Seals the throttle body to the head. Air that sneaks in here would make the mixture lean.", shape: () => portGasket(bore, side, 0.335, 0.187), places: onPorts(rows, () => rise(0.2), [[0, 0.0006, 0]]) },
    { group, name: "Throttle body", spec: `Cast aluminium, ${mm(2 * radius)} mm bore`, job: "One for each cylinder, right at the valves, so the engine answers the pedal at once.", shape: () => castThrottle(bore, side, throttle), places: rows.flatMap((row) => row.ports.map((port) => ({ at: row.axes.clone().multiply(place([port, 0.0012, 0])), away: rise(0.3) }))) },
    { group, name: "Throttle body bolt", spec: "M8 × 25", job: "Two per throttle body. The holes are slotted by a hair so the bores can be lined up.", shape: () => screw(8, 25), places: onPorts(rows, ({ out }) => rise(0.3).addScaledVector(out, 0.055), studs(bore, side).map(([x, z]) => [x, 0.0125, z]), [-Math.PI / 2, 0, 0]) },
    { group, name: "Throttle shaft", spec: "9 mm, ground steel", job: "Turns all butterflies of a bank together, so no cylinder gets more air than its neighbour.", inside: true, shape: () => throttleShaft(ports, radius, end), places: rows.map((row) => ({ at: shaftOf(upright(row, 0), y, shaft), away: rise(0.44) })) },
    { group, name: "Butterfly", spec: `Brass, ${mm(2 * radius)} mm`, job: "Lets in as much air as the driver asks for. It is slightly oval, so it closes without jamming.", inside: true, shape: () => solid(cut(circle(radius - 0.0004, 40), 0.0018, [], 0.0006), FINISH.zinc), places: stand(0.495, [[0, y, shaft]], [BUTTERFLY, 0, 0]) },
    { group, name: "Butterfly screw", spec: "M4 × 8, peened over", job: "Its end is flattened after tightening. If one came loose, the engine would swallow it.", inside: true, shape: () => screw(4, 8, FINISH.zinc), places: rows.flatMap((row) => row.ports.flatMap((port) => sides.map((along) => ({ at: upright(row, port).multiply(place([0, y, shaft], [BUTTERFLY, 0, 0])).multiply(place([along * 0.4 * radius, 0, 0.0045])), away: rise(0.52) })))) },
    ...actuators(rows.map((row) => ({ at: shaftOf(upright(row, 0), y, shaft).multiply(place([0, 0, end])), away: rise(0.44).addScaledVector(REARWARD, 0.16) })), isFlat(sizes) ? 0 : 1, aside - 0.014),
    { group, name: "Trumpet seal", spec: "O-ring, 2.5 mm", job: "Closes the gap between throttle body, airbox floor and trumpet.", inside: true, shape: () => ring(radius + 0.0032, 0.0013), places: stand(0.56, [[0, y, top + 0.0006]]) },
    { group, name: "Air trumpet", spec: "Spun aluminium", job: "Its length is tuned: the wave that runs back when the valve shuts returns as a little push of extra air.", inside: true, shape: () => trumpet(radius), places: stand(0.73, [[0, y, top + WALL]]) },
    { group, name: "Trumpet bolt", spec: "M4 × 20", job: "Clamps the trumpet and the floor of the airbox to the throttle body.", inside: true, shape: () => screw(4, 20, FINISH.steel), places: stand(0.82, bolts) },
    ...airboxes(rows.map((row) => row.ports.map((port) => new Vector3(0, y, top).applyMatrix4(upright(row, port)))), radius, sizes.spec.id, isFlat(sizes)),
    ...injection(rows.map((row) => row.ports.map((port) => upright(row, port).multiply(place([0, throttle.injector.y, throttle.injector.z], [throttle.injector.lean, 0, 0])))), rows.map(() => new Vector3(0, 0, 0.3)), rows.map((row) => row.bank.side)),
  ];
}

/** The butterflies stand a little open. */
const BUTTERFLY = 12 * DEGREE;

/** Along a throttle shaft: z to the back of the car, y up. */
const shaftOf = (upright: Matrix4, y: number, height: number) =>
  new Matrix4().makeBasis(new Vector3(0, -1, 0), new Vector3(0, 0, 1), REARWARD).setPosition(new Vector3(0, y, height).applyMatrix4(upright));

/** In the axes of the port: y out of the head. */
function castThrottle(bore: number, side: number, { radius, lean, bend, y, foot, shaft, top, injector }: Throttle): BufferGeometry {
  const lying = place([0, 0, 0], [-lean, 0, 0]);
  const way = [0, 0.25, 0.5, 0.75, 1].map((share): Spot => [0, ...bend(share)]);
  const inlet = (grow: number, to: number) => moved(extrusion(stadium(0.335 * bore, 0.187 * bore, grow), -0.01, to, 0), place([0, 0, 0], [-Math.PI / 2 + lean, 0, 0]));
  const seat = new Vector3(0, Math.sin(injector.lean), -Math.cos(injector.lean));
  const along = (from: number, to: number, r: number, x = 0) =>
    drum([x, injector.y + seat.y * from, injector.z + seat.z * from], [x, injector.y + seat.y * to, injector.z + seat.z * to], r, 0);
  const raw = join(0.005,
    hose([[0, 0, 0], ...way], radius + 0.005, radius + 0.005, 8),
    inlet(0.005, 0.02),
    drum([0, y, foot - 0.004], [0, y, top], radius + 0.005, 0.001),
    drum([0, y, top - 0.009], [0, y, top + 0.002], radius + 0.0135, 0.002),
    drum([-radius - 0.014, y, shaft], [radius + 0.014, y, shaft], 0.0105, 0.001),
    ...[-1, 1].map((x) => bar([x * 0.5 * radius, y + radius + 0.001, foot], [x * 0.5 * radius, y + radius + 0.001, top - 0.014], 0.0028)),
    along(0, 0.026, 0.0105),
    along(0, 0.026, 0.0068, 0.0215), bar([0, injector.y + seat.y * 0.013, injector.z + seat.z * 0.013], [0.0215, injector.y + seat.y * 0.013, injector.z + seat.z * 0.013], 0.0055));
  const flange = moved(extrusion(portFlange(bore, side, stadium(0.335 * bore, 0.187 * bore, 0.007)), 0, 0.0113, 0.0015), OUTWARD);
  const [wells, clear] = [studs(bore, side).map(([x, z]) => drum([x, 0.0113, z], [x, 0.045, z], 0.0085, 0)), studs(bore, side).map(([x, z]) => drum([x, -0.01, z], [x, 0.03, z], 0.0045, 0))];
  const body = carve(0, join(0.004, moved(raw, lying), flange),
    ...wells, ...clear, box([1, 0.1, 1], 0, [0, -0.05, 0]),
    moved(join(0, hose([[0, 0, 0], ...way], radius - 0.003, radius, 8), drum([0, y, foot - 0.006], [0, y, 1], radius, 0), inlet(0, 0.014), box([1, 1, 0.1], 0, [0, y, top + 0.05]),
      drum([-0.1, y, shaft], [0.1, y, shaft], 0.0047, 0), along(-0.01, 0.05, 0.0068), along(-0.01, 0.018, 0.0024, 0.0215)), lying));
  const machined = [
    box([1, 0.002, 1], 0), ...wells.map((well) => grown(well, 0.0012)),
    moved(join(0, box([1, 1, 0.002], 0, [0, y, top]), drum([0, y, foot - 0.002], [0, y, 1], radius + 0.0012, 0), ...sides.map((x) => box([0.002, 0.1, 0.1], 0, [x * (radius + 0.014), y, shaft])), along(-0.001, 0.001, 0.011), along(-0.001, 0.001, 0.008, 0.0215)), lying),
  ];
  const cast = new Solid().put(sculpt(body, { machined, cell: 0.0036, error: 0.0007 }));
  for (const angle of [90, 210, 330]) cast.add(thread(4), DARK, lying.clone().multiply(place([(radius + 0.0085) * Math.cos(angle * DEGREE), y + (radius + 0.0085) * Math.sin(angle * DEGREE), top])));
  return cast.build();
}

const ring = (radius: number, thick: number) => solid(new TorusGeometry(radius, thick, 5, radius > 0.01 ? 28 : 16), FINISH.rubber);

/** Along z, with a flat for every butterfly. */
function throttleShaft(ports: readonly number[], radius: number, end: number, start = end): BufferGeometry {
  const shaft = new Solid();
  let from = -start;
  for (const port of ports.toSorted((a, b) => a - b)) {
    shaft.add(rod(0.0045, from, port - 0.86 * radius, 16), FINISH.turned);
    shaft.add(cut(rounded(0.0088, 0.0058, 0.0014), 1.72 * radius), FINISH.steel, place([0, 0, port], [0, 0, BUTTERFLY]));
    from = port + 0.86 * radius;
  }
  return shaft.add(rod(0.0045, from, end + 0.012, 16), FINISH.turned).build();
}

/** Its foot stands on z = 0. */
const trumpet = (radius: number) => {
  const height = 0.066;
  const lipRadius = 0.0065;
  const wall = (r: number, z: number, from: number, to: number, steps: number) => arcOf(r, from, to, steps, [radius + 0.0015 + lipRadius, z]);
  return new Solid()
    .add(turned([[radius, 0], [radius + 0.0133, 0], [radius + 0.0133, 0.0042], [radius + 0.0128, 0.0045], [radius + 0.004, 0.0045], [radius + 0.0022, 0.0075], [radius + 0.0015, 0.014], ...wall(lipRadius, height, 180, 60, 4), ...wall(lipRadius - 0.0014, height, 60, 180, 2), [radius, 0]], 24), FINISH.turned)
    .build();
};

/** Points on an arc, angles in degrees. */
const arcOf = (radius: number, from: number, to: number, steps: number, [x, y]: Point): Point[] =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const angle = (from + ((to - from) * i) / steps) * DEGREE;
    return [x + radius * Math.cos(angle), y + radius * Math.sin(angle)];
  });

const ACTUATOR_SCREWS = [[0.021, 0.014], [-0.021, 0.014], [0.021, -0.062], [-0.021, -0.062]] as const;

/** The motors that turn throttle shafts. Placed with z along the shaft, away from the throttle, and y up. */
function actuators(places: readonly Place[], down: number, neck: number): Part[] {
  const turn = down ? 0 : Math.PI / 3;
  const set = places.map(({ at, away }, i) => ({ at: (at as Matrix4).clone().multiply(place([0, 0, 0], [0, 0, i % 2 ? -turn : turn])), away }));
  const group = "Intake";
  return [
    { group, name: "Throttle actuator", spec: "12 V motor, 1 to 25 gears", job: "There is no cable to the pedal. The ECU moves the throttle, and two sensors inside report where it is.", shape: () => throttleMotor(neck), places: set },
    { group, name: "Actuator screw", spec: "M5 × 25", job: "Holds the cover of the actuator and the actuator to its throttle.", shape: () => screw(5, 25, FINISH.zinc), places: set.flatMap(({ at, away }) => ACTUATOR_SCREWS.map(([x, y]) => ({ at: at.clone().multiply(place([x, y, 0.0225])), away: away.clone().addScaledVector(REARWARD, 0.06) }))) },
  ];
}

/** The shaft enters at the origin along z; the motor hangs beside it. `neck` = distance to the bearing of the shaft that carries it. */
function throttleMotor(neck: number): BufferGeometry {
  const outline = hull([...circle(0.0235, 24), ...circle(0.0245, 24, [0, -0.047]), ...ACTUATOR_SCREWS.flatMap(([x, y]) => circle(0.0062, 12, [x, y]))]);
  const body = carve(0, join(0.003, extrusion(outline, 0, 0.018, 0.002), drum([0, -0.047, 0.004], [0, -0.047, -0.026], 0.0205, 0.004), drum([0, 0, 0.004], [0, 0, -neck], 0.0125, 0.001),
    ...[-0.009, -0.018].map((z) => drum([0, -0.047, z - 0.0012], [0, -0.047, z + 0.0012], 0.0222, 0.0005))), drum([0, 0, -0.1], [0, 0, 0.012], 0.0068, 0));
  return new Solid()
    .put(sculpt(body, { machined: [drum([0, 0, -neck - 0.001], [0, 0, 0.001 - neck], 0.014, 0)], cell: 0.003, error: 0.0004 }))
    .add(cut(outline, 0.0045, [], 0.0012), FINISH.plastic, place([0, 0, 0.0202]))
    .add(cut(rounded(0.026, 0.045, 0.006), 0.005, [], 0.0015), FINISH.plastic, place([0, -0.024, 0.0245]))
    .put(plug(), place([0.022, -0.026, 0.012], [0, Math.PI / 2, 0]))
    .build();
}

/** Airboxes over the trumpets: one between the banks of a vee, or one per bank. */
function airboxes(mouths: readonly (readonly Vector3[])[], radius: number, name: string, apart: boolean): Part[] {
  const boxes = apart ? mouths : [mouths.flat()];
  const span = (axis: "x" | "y") => boxes.map((points) => [Math.min(...points.map((point) => point[axis])), Math.max(...points.map((point) => point[axis]))]);
  const [xs, ys] = [span("x"), span("y")];
  const margin = radius + 0.0205;
  const [length, width, height] = [xs[0][1] - xs[0][0] + 2 * margin + 0.012, ys[0][1] - ys[0][0] + 2 * margin, 0.098];
  const middles = boxes.map((points, i) => new Vector3((xs[i][0] + xs[i][1]) / 2, (ys[i][0] + ys[i][1]) / 2, points[0].z));
  const holes = boxes.map((points, i) => points.map(({ x, y }): Point => [x - middles[i].x, y - middles[i].y]));

  const rim = rounded(length + 0.026, width + 0.026, 0.04);
  const screws = around(rounded(length + 0.013, width + 0.013, 0.034), 0.085);
  const group = "Intake";
  const on = (distance: number, spots: readonly Spot[]): Place[] => middles.flatMap(({ x, y, z }) => spots.map((at) => ({ at: CAR.put([x + at[0], y + at[1], z + at[2]]), away: new Vector3(0, 0, distance) })));
  const bases = new Map<string, () => BufferGeometry>();
  return [
    ...middles.map((middle, i): Part => {
      const key = holes[i].map((hole) => hole.map((v) => v.toFixed(4)).join()).join();
      const shape = bases.get(key) ?? (() => airboxBase(length, width, height, holes[i], radius, rim));
      bases.set(key, shape);
      return { group, name: `Airbox base${apart ? HANDS[i] : ""}`, spec: "Carbon fibre, 2 mm", job: "Gives every trumpet the same calm air. Seen from outside it hides the throttles.", casing: true, shape, places: [{ at: CAR.put(spot(middle)), away: new Vector3(0, 0, 0.61) }] };
    }),
    { group, name: "Air filter", spec: "Oiled cotton between wire mesh", job: "Catches sand and rubber. The pleats give it ten times the area of the frame.", shape: () => panelFilter(length, width, rim), places: on(0.9, [[0, 0, height]]) },
    { group, name: "Airbox lid", spec: "Carbon fibre, 2 mm", job: "Takes in air through the duct at the front. At speed the wind packs it a little.", casing: true, shape: () => airboxLid(length, width, rim, name), places: on(1.02, [[0, 0, height + 0.0125]]) },
    { group, name: "Airbox fastener", spec: "M5 × 25, captive washer", job: "Clamps lid, filter and base. Small and many, because carbon cracks under a big one.", shape: () => bolt(5, 25, "hex", FINISH.steel), places: on(1.14, screws.map(([x, y]) => [x, y, height + 0.0168])) },
    { ...PRESSURE_SENSOR, name: "Airbox pressure sensor", places: middles.map(({ x, y, z }) => ({ at: CAR.put([x - length / 2, y, z + 0.05], [0, -Math.PI / 2, 0]), away: new Vector3(-0.12, 0, 0.61) })) },
  ];
}

const PRESSURE_SENSOR = {
  group: "Intake", name: "Manifold pressure sensor", spec: "0 to 4 bar, with thermometer", job: "Pressure and temperature tell the ECU how much air is in each cylinder, and so how much fuel it needs.", shape: pressureSensor,
};

/** Sits on z = 0 with its nose in the plenum. */
function pressureSensor(): BufferGeometry {
  return new Solid()
  .add(turned([[0, -0.014], [0.0045, -0.014], [0.0055, -0.012], [0.0055, 0]], 14), FINISH.plastic)
  .add(new TorusGeometry(0.0055, 0.0012, 6, 18), FINISH.rubber, place([0, 0, -0.005]))
  .add(cut(hull([...circle(0.0125, 18), ...circle(0.0065, 12, [0.022, 0])]), 0.005, [circle(0.0028, 12, [0.022, 0])], 0.0008), FINISH.plastic, place([0, 0, 0.0025]))
  .add(cut(rounded(0.024, 0.019, 0.004), 0.011, [], 0.0015), FINISH.plastic, place([-0.002, 0, 0.0103]))
  .put(plug(), place([-0.008, 0, 0.0105], [0, -Math.PI / 2, 0]))
  .put(bolt(5, 12, "socket", FINISH.steel), place([0.022, 0, 0.005]))
  .build();
}

/** Stands on the throttle bodies. */
function airboxBase(length: number, width: number, height: number, holes: readonly Point[], radius: number, rim: readonly Point[]): BufferGeometry {
  const body = carve(0,
    join(0.004, extrusion(rounded(length, width, 0.03), 0, height, 0.006), extrusion(rim, height - 0.007, height + 0.004, 0.001), ...holes.map(([x, y]) => drum([x, y, 0], [x, y, WALL], radius + 0.015, 0))),
    extrusion(rounded(length - 2 * WALL, width - 2 * WALL, 0.026), WALL, 1, 0.005), box([2, 2, 0.1], 0, [0, 0, height + 0.05]), box([2, 2, 0.1], 0, [0, 0, -0.05]),
    ...holes.map(([x, y]) => drum([x, y, -0.1], [x, y, 0.1], radius + 0.001, 0)), drum([-length, 0, 0.05], [0, 0, 0.05], 0.0062, 0));
  return sculpt(body, { finish: FINISH.carbon, cut: FINISH.carbon, cell: 0.0045, error: 0.0004 });
}

/** The frame lies between z = 0 and the lid. */
function panelFilter(length: number, width: number, rim: readonly Point[]): BufferGeometry {
  const [long, wide] = [length - 0.016, width - 0.016];
  const pleats = 2 * Math.round(long / 0.013);
  const line = (shift: number) => Array.from({ length: pleats + 1 }, (_, i): Point => [(i / pleats - 0.5) * long, (i % 2 ? 0.024 : -0.012) + shift]);
  const filter = new Solid()
    .add(cut(rim, 0.012, [rounded(length - 0.012, width - 0.012, 0.025)], 0.0015), FINISH.rubber, place([0, 0, 0.0062]))
    .add(cut([...line(0.0008), ...line(-0.0008).toReversed()], wide), PAPER, place([0, 0, 0], [Math.PI / 2, 0, 0]));
  const mesh = Math.round(wide / 0.03);
  for (let i = 1; i < mesh; i++) filter.add(cut(rounded(long, 0.0012, 0.0005), 0.0012), FINISH.steel, place([0, (i / mesh - 0.5) * wide, 0.0248]));
  return filter.build();
}

/** Its rim lies on the filter; the duct looks to the front. */
function airboxLid(length: number, width: number, rim: readonly Point[], name: string): BufferGeometry {
  const [high, duct] = [0.052, Math.min(0.2, width * 0.72)];
  const tall = Math.min(0.026, (width - 0.06) / name.length);
  const shell = (grow: number) => join(0.012,
    extrusion(rounded(length + 2 * grow, width + 2 * grow, 0.03 + grow), -0.02, high + grow, 0.016),
    moved(extrusion(rounded(duct + 2 * grow, 0.042 + 2 * grow, 0.014), length / 2 - 0.012, length / 2 + 0.055, 0), new Matrix4().makeBasis(new Vector3(0, 1, 0), new Vector3(0, 0, 1), FORWARD).setPosition(0, 0, 0.0255)));
  const lip = moved(extrusion(rounded(duct + 0.008, 0.05, 0.017), length / 2 + 0.045, length / 2 + 0.055, 0.002), new Matrix4().makeBasis(new Vector3(0, 1, 0), new Vector3(0, 0, 1), FORWARD).setPosition(0, 0, 0.0255));
  const beads = [-0.3, 0, 0.3].map((share) => bar([-0.34 * length, share * width, high], [0.2 * length, share * width, high], 0.0035));
  const body = carve(0, join(0.003, shell(0), extrusion(rim, 0, 0.0043, 0.001), lip, ...beads),
    shell(-0.006), box([2, 2, 0.1], 0, [0, 0, -0.05]), box([0.1, 2, 0.3], 0, [length / 2 + 0.105, 0, 0]),
    moved(extrusion(rounded(duct - 0.008, 0.034, 0.011), length / 2, length, 0), new Matrix4().makeBasis(new Vector3(0, 1, 0), new Vector3(0, 0, 1), FORWARD).setPosition(0, 0, 0.0255)));
  return new Solid()
    .put(sculpt(body, { finish: FINISH.carbon, cut: FINISH.carbon, cell: 0.0045, error: 0.0004 }))
    .add(lettering(name, tall, 0.002), FINISH.gold, place([0.29 * length, (-tall * (5.6 * name.length - 1.6)) / 12, high], [0, 0, Math.PI / 2]))
    .build();
}

// Fuel

/** Along an injector, measured from the face it is seated on: lower O-ring, plug, upper O-ring, middle of the fuel rail. */
const INJECTOR = { lower: -0.009, plug: 0.02, upper: 0.044, rail: 0.054 };
/** Beside every injector stands a post with a bolt that carries the rail. */
const POST = 0.0215;

/**
 * `seats` holds one row per rail: z along the injector to the rail, x along the crank. `fronts` tells which end of x is the front.
 */
function injection(seats: readonly (readonly Matrix4[])[], base: readonly Vector3[], fronts: readonly number[]): Part[] {
  const group = "Fuel";
  const along = (matrix: Matrix4, distance: number, more: Vector3) => new Vector3(0, 0, distance).applyMatrix4(new Matrix4().extractRotation(matrix)).add(more);
  const each = (distance: number, spots: readonly Spot[], turn?: Spot): Place[] =>
    seats.flatMap((row, i) => row.flatMap((seat) => spots.map((at) => ({ at: seat.clone().multiply(place(at, turn)), away: along(seat, distance, base[i]) }))));
  const middle = (row: readonly Matrix4[]) => {
    const [first, last] = [row[0], row[row.length - 1]].map((seat) => new Vector3().setFromMatrixPosition(seat));
    return row[0].clone().setPosition(first.add(last).multiplyScalar(0.5));
  };
  const rails = seats.map(middle);
  const inverse = rails[0].clone().invert();
  const ports = seats[0].map((seat) => new Vector3().setFromMatrixPosition(seat).applyMatrix4(inverse).x).sort((a, b) => a - b);
  const reach = ports[ports.length - 1] + 0.036;
  const onRail = (distance: number, spots: readonly { x: number; turn: number }[]): Place[] => rails.flatMap((rail, i) => spots.map(({ x, turn }) => ({
    at: rail.clone().multiply(place([fronts[i] * x, 0, INJECTOR.rail], [0, (fronts[i] * turn * Math.PI) / 2, 0])), away: along(rail, distance, base[i]).addScaledVector(FORWARD, 0.05 * Math.sign(x)),
  })));
  const parts: Part[] = [
    { group, name: "Injector O-ring", spec: "14.6 mm, green for petrol", job: "The upper one holds back fuel at 4 bar, the lower one keeps false air out.", shape: () => ring(0.0058, 0.0016), places: [...each(0.05, [[0, 0, INJECTOR.lower]]), ...each(0.16, [[0, 0, INJECTOR.upper]])] },
    { group, name: "Injector", spec: "Twelve holes, 550 cc/min", job: "A magnet lifts its needle for a few thousandths of a second and a cloud of fuel shoots at the valves.", shape: injector, places: each(0.1, [[0, 0, 0]]) },
    { group, name: "Injector clip", spec: "Spring steel", job: "Ties the injector to the rail so it cannot turn or drop out.", shape: injectorClip, places: each(0.14, [[0, 0, 0.0365]]).map(({ at, away }) => ({ at, away: away.clone() })) },
    { group, name: "Injector plug", spec: "Two pins, locking tab", job: "Carries the pulse from the ECU. It clicks, and it does not come off by itself.", shape: injectorPlug, places: each(0.1, [[-0.0075, 0, INJECTOR.plug]], [0, (-60 * Math.PI) / 180, 0]).map(({ at, away }) => ({ at, away: away.clone().add(new Vector3(-0.05, 0, 0).applyMatrix4(new Matrix4().extractRotation(at as Matrix4))) })) },
    { group, name: "Fuel rail", spec: "Milled aluminium, 4 bar", job: "Feeds all injectors of a bank with the same pressure.", shape: () => fuelRail(ports, reach), places: rails.map((rail, i) => ({ at: rail, away: along(rail, 0.22, base[i]) })) },
    { group, name: "Fuel rail bolt", spec: "M5 × 72", job: "Pulls the rail over the injectors and holds them in their seats.", shape: () => screw(5, 72), places: each(0.31, [[POST, 0, INJECTOR.rail + 0.0098]]) },
    { group, name: "Fuel line union", spec: "Dash 6, anodised", job: "A cone pressed on a cone: seals without any gasket, as on aircraft.", shape: fuelUnion, places: onRail(0.22, [{ x: reach, turn: 1 }]) },
    { group, name: "Fuel pressure regulator", spec: "4 bar, returns to the tank", job: "Lets through what the engine does not need, so the pressure at the injectors never changes.", shape: regulator, places: onRail(0.22, [{ x: -reach, turn: -1 }]).slice(0, 1) },
  ];
  if (seats.length === 2) {
    parts.push({ group, name: "Fuel rail plug", spec: "M16, anodised", job: "Closes the rear end of the second rail. Unscrewed, it lets a mechanic flush the rail.", shape: railPlug, places: onRail(0.22, [{ x: -reach, turn: -1 }]).slice(1) });
  }
  return parts;
}

const injector = () => new Solid()
  .add(turned([[0, -0.016], [0.0042, -0.016], [0.0046, -0.0152], [0.0046, -0.011], [0.0058, -0.011], [0.0058, -0.007], [0.0062, -0.0068], [0.0062, 0.0004]], 12), FINISH.turned)
  .add(turned([[0.0062, 0.0004], [0.0078, 0.0008], [0.0078, 0.0125], [0.007, 0.0135]], 16), FINISH.steel)
  .add(turned([[0.007, 0.0135], [0.0078, 0.0138], [0.0078, 0.032], [0.007, 0.033], [0.0046, 0.0332]], 16), FINISH.plastic)
  .add(turned([[0.0046, 0.0332], [0.0046, 0.0425], [0.0062, 0.0425], [0.0062, 0.0455], [0.0056, 0.0462], [0.003, 0.0462], [0.003, 0.04]], 12), FINISH.steel)
  .add(cut(rounded(0.0105, 0.012, 0.002), 0.012, [], 0.001), FINISH.plastic, place([-0.0075, 0, INJECTOR.plug], [0, (-60 * Math.PI) / 180, 0]).multiply(place([0, 0, 0.004])))
  .build();

const injectorClip = () => {
  const arms: Point[] = [...arcOf(0.0092, 30, 330, 12, [0, 0]), ...arcOf(0.0056, 330, 30, 12, [0, 0])];
  return new Solid().add(cut(arms, 0.0009), FINISH.zinc).add(cut(rounded(0.0009, 0.009, 0.0004), 0.009), FINISH.zinc, place([-0.0092, 0, 0.0045])).build();
};

const injectorPlug = () => new Solid()
  .put(plug(), place([0, 0, 0.028], [Math.PI, 0, 0]))
  .add(pipe([[0.002, 0, 0.026], [0.002, 0, 0.034], [0.0045, 0.002, 0.043], [0.013, 0.004, 0.05]], 0.0013, 8, 5), FINISH.rubber)
  .add(pipe([[-0.002, 0, 0.026], [-0.002, 0, 0.034], [0.0005, -0.001, 0.044], [0.011, 0.001, 0.052]], 0.0013, 8, 5), LATCH)
  .build();

function fuelRail(ports: readonly number[], reach: number): BufferGeometry {
  const { rail, upper } = INJECTOR;
  const along = (x: number) => SECTION.put([0, rail, x]);
  const bar_ = new Solid().add(cut(rounded(0.0185, 0.0185, 0.0045), 2 * reach, [circle(0.0059, 18)], 0.0008), FINISH.milled, along(0));
  for (const x of ports) {
    bar_.add(turned([[0.0069, upper + 0.004], [0.0069, upper - 0.0055], [0.0074, upper - 0.006], [0.0093, upper - 0.006], [0.0098, upper - 0.0055], [0.0098, rail - 0.008]], 24), FINISH.turned, place([x, 0, 0]));
    bar_.add(turned([[0.0028, 0.0002], [0.0054, 0.0002], [0.0058, 0.0006], [0.0058, rail - 0.011], [0.0075, rail - 0.009]], 18), FINISH.turned, place([x + POST, 0, 0]));
    bar_.add(tube(0.0066, 0.0028, rail + 0.0085, rail + 0.0098, 20), FINISH.milled, place([x + POST, 0, 0]));
  }
  // Turned grooves show how thick the wall is and save a few grams.
  for (const [i, x] of ports.slice(1).entries()) for (const y of sides) bar_.add(cut(rounded(x - ports[i] - 0.05, 0.006, 0.0028), 0.0004), FINISH.steel, place([(x + ports[i] + POST) / 2, y * 0.0093, rail], [Math.PI / 2, 0, 0]));
  return bar_.build();
}

/** Screwed into the end of a rail, looking along z, with the hose bent away. */
const fuelUnion = () => new Solid()
  .add(turned([[0.0058, -0.01], [0.0058, 0]], 14), { ...FINISH.anodisedBlue, pitch: 0.0015 })
  .add(cut(circle(0.0098, 6), 0.006, [], 0.0007), FINISH.anodisedBlue, place([0, 0, 0.003]))
  .add(turned([[0.0062, 0.006], [0.0062, 0.012]], 14), FINISH.anodisedBlue)
  .add(cut(circle(0.0104, 6), 0.012, [], 0.0008), FINISH.anodisedRed, place([0, 0, 0.015]))
  .add(turned([[0.0088, 0.021], [0.0092, 0.022], [0.0092, 0.031], [0.0082, 0.033], [0.0066, 0.033]], 18), FINISH.anodisedBlue)
  .add(pipe([[0, 0, 0.032], [0, 0, 0.05], [0, 0.008, 0.066], [0, 0.026, 0.076]], 0.0064, 12, 12), BRAID)
  .add(quickCoupling(), FINISH.anodisedRed, FEED_END)
  .build();

/** Lets go of the hose without spilling a drop. The hose ends at z = 0. */
const quickCoupling = () => turned([[0.0064, 0], [0.0085, 0.001], [0.0085, 0.009], [0.0105, 0.0105], [0.0105, 0.021], [0.0096, 0.022], [0.0096, 0.027], [0.0072, 0.028], [0.0072, 0.024], [0, 0.024]], 20);

const railPlug = () => new Solid()
  .add(turned([[0.0058, -0.01], [0.0058, 0]], 14), { ...FINISH.anodisedBlue, pitch: 0.0015 })
  .add(turned([[0.0098, 0], [0.0098, 0.0055], [0.009, 0.0063], [0, 0.0063]], 20), FINISH.anodisedBlue)
  .add(cut(circle(0.0045, 6), 0.0005), DARK, place([0, 0, 0.0064]))
  .build();

/** Its neck reaches past the corner of the airbox. */
const regulator = () => new Solid()
  .add(turned([[0.0058, -0.01], [0.0058, 0]], 14), { ...FINISH.anodisedBlue, pitch: 0.0015 })
  .add(cut(circle(0.0105, 6), 0.007, [], 0.0007), FINISH.anodisedBlue, place([0, 0, 0.0035]))
  .add(turned([[0.0085, 0.007], [0.0085, 0.02], [0.0165, 0.023], [0.0165, 0.03], [0.0178, 0.0305], [0.0178, 0.0335], [0.0165, 0.034], [0.0165, 0.046], [0.0145, 0.049], [0.006, 0.05]], 28), FINISH.anodisedBlue)
  .add(rod(0.004, 0.048, 0.062, 14), { ...FINISH.steel, pitch: 0.001 })
  .put(nut(8, FINISH.steel), place([0, 0, 0.051]))
  .add(cut(circle(0.0088, 6), 0.01, [], 0.0006), FINISH.anodisedRed, place([0, 0.0225, 0.0385], [-Math.PI / 2, 0, 0]))
  .add(pipe([[0, 0.02, 0.0385], [0, 0.038, 0.0385], [0, 0.052, 0.046], [0, 0.058, 0.062]], 0.0058, 12, 12), BRAID)
  .add(quickCoupling(), FINISH.anodisedBlue, RETURN_END)
  .build();

// Turbochargers

/**
 * In the axes of a turbocharger z runs along the shaft to the compressor, which looks to the front of the car. x and y are the
 * car's y and z. `hand` = 1: the turbine takes its gas from the left of the shaft, seen from the front.
 */
interface Turbo {
  at: Spot;
  hand: 1 | -1;
  /** Radians by which the two housings are turned on the shaft. Straight, their mouths look up. */
  turbine: number;
  compressor: number;
  /** Where the wastegate actuator sits around the shaft. */
  wastegate: number;
  /** Direction of the inlet elbow, or none if the filter sits right on the compressor. */
  inlet?: number;
  /** Ports that feed it, as numbers in the row of its bank. */
  row: number;
  ports: readonly number[];
  away: Vector3;
}

/** Tells the turbochargers of an engine apart. */
function nameOf({ at, inlet }: Turbo, all: readonly Turbo[]): string {
  if (all.length === 1) return "";
  if (inlet === undefined) return HANDS[at[1] > 0 ? 0 : 1];
  return all.some((other) => other.at[0] > at[0]) ? ", rear turbocharger" : ", front turbocharger";
}

const LOWER = 0.05;

function turbosOf(sizes: Sizes, rows: readonly Row[]): Turbo[] {
  const { width, deck, spec } = sizes;
  if (spec.hotVee) {
    return sides.map((hand, row) => ({
      at: [0.08, hand * 0.09, 0.385], hand: -hand as 1 | -1, turbine: -hand * 150 * DEGREE, compressor: -hand * 62 * DEGREE, wastegate: (90 - hand * 38) * DEGREE,
      row, ports: rows[row].ports, away: new Vector3(0, hand * 0.16, 0.62),
    }));
  }
  const { ports } = rows[0];
  const front = Math.sign(ports[0]);
  const groups = spec.turbos === 2 ? [ports.slice(0, 3), ports.slice(3)] : [ports];
  return groups.map((group, i) => {
    const middle = (front * group.reduce((sum, port) => sum + port, 0)) / group.length + rows[0].bank.centre * rows[0].bank.side;
    const shift = groups.length === 2 ? 0.008 - 0.03 * i : 0;
    // The front one of two hangs lower, so that its exhaust passes under the inlet of the other.
    const lower = groups.length === 2 && i === 0 ? LOWER : 0;
    return {
      at: [middle + 0.049 + shift, width / 2 + 0.172, deck + HEAD.ports - 0.146 - lower], hand: 1, turbine: 45 * DEGREE, compressor: -30 * DEGREE, wastegate: -10 * DEGREE,
      // Its filter looks down, away from the water pipes of the car.
      inlet: (lower ? -27 : 55) * DEGREE,
      row: 0, ports: group, away: new Vector3(0, 0.42, groups.length === 2 && i === 0 ? 0.42 : 0),
    };
  });
}

/** Snail of a housing: narrowest and widest radius of the gas way, radius of the circle it is wound around, length of its mouth. */
const TURBINE = { small: 0.006, big: 0.0185, ring: 0.034, mouth: 0.07, plane: (radius: number) => -0.041 - 0.6 * (radius - 0.006) };
const COMPRESSOR = { small: 0.006, big: 0.0195, ring: 0.045, mouth: 0.078, plane: (radius: number) => 0.0325 + radius };
type Snail = typeof TURBINE;
const mouthOf = ({ big, ring: around_, mouth, plane }: Snail, hand: number): Spot => [hand * (around_ + 0.85 * big), mouth, plane(big)];

/** Wound around z; its mouth looks along y. */
function snail(shape: Snail, hand: number, end = shape.big): Field {
  const { small, big, ring: around_, plane } = shape;
  const steps = 26;
  const points = Array.from({ length: steps + 1 }, (_, i) => {
    const radius = small + ((big - small) * i) / steps;
    const angle = (i / steps - 1) * 325 * DEGREE;
    const way = around_ + 0.85 * radius;
    return { at: [hand * way * Math.cos(angle), way * Math.sin(angle), plane(radius)] as Spot, radius };
  });
  const [x, y, z] = mouthOf(shape, hand);
  return join(0, ...points.slice(1).map((point, i) => bar(points[i].at, point.at, points[i].radius, point.radius)), bar([x, 0, z], [x, y + 0.02, z], big, end));
}

/** Where the exhaust side of a turbo ends, measured along the shaft. */
const EXIT = -0.1;
const FLANGE = { x: 0.027, y: 0.0235, thick: 0.011 };
const turbineFlange = () => rounded(2 * FLANGE.x + 0.019, 2 * FLANGE.y + 0.019, 0.0095);
const flangeCorners = sides.flatMap((x) => sides.map((y): Point => [x * FLANGE.x, y * FLANGE.y]));

function turbocharged(sizes: Sizes): Part[] {
  const { spec: { bore }, banks, flow, outlets } = sizes;
  const radius = 0.21 * bore;
  const rows = banks.map((bank) => rowOf(sizes, bank, flow === 1 ? -1 : 1));
  const [{ side }] = rows;
  const turbos = turbosOf(sizes, rows);
  const axes = ({ at: [x, y, z] }: Turbo, turn = 0) => SECTION.put([y, z, x], [0, 0, turn]);
  const group = "Turbocharger";
  const several = (along: number, spots: readonly Matrix4[], turn: (turbo: Turbo) => number = () => 0): Place[] =>
    turbos.flatMap((turbo) => spots.map((at) => ({ at: axes(turbo, turn(turbo)).multiply(at), away: turbo.away.clone().setX(along) })));
  const spinning = (turbo: Turbo): Place["at"] => (crank) => axes(turbo, -turbo.hand * crank * DEGREE * 12);
  /** Parts that differ between a left and a right turbocharger. */
  const handed = (part: Omit<Part, "shape" | "places">, along: number, shape: (hand: 1 | -1) => BufferGeometry, at: (turbo: Turbo) => Place["at"]): Part[] =>
    sides.flatMap((hand) => {
      const mine = turbos.filter((turbo) => turbo.hand === hand);
      if (!mine.length) return [];
      const name = part.name + (mine.length === turbos.length ? "" : nameOf(mine[0], turbos));
      return [{ ...part, name, shape: () => shape(hand), places: mine.map((turbo) => ({ at: at(turbo), away: turbo.away.clone().setX(along) })) }];
    });

  // Hot side
  const near = (distance: number) => ({ out }: Row) => out.clone().multiplyScalar(distance);
  const mouths = turbos.map((turbo) => axes(turbo, turbo.turbine).multiply(place(mouthOf(TURBINE, turbo.hand), [Math.PI / 2, 0, 0])));
  const manifolds = turbos.map((turbo, i): Part => {
    const row = rows[turbo.row];
    return {
      group: "Exhaust", name: `Exhaust manifold${nameOf(turbo, turbos)}`, spec: `Inconel, ${mm(2 * radius)} mm pipes, ${turbo.ports.length} into 1`, job: "Leads the pulses of its cylinders to the turbine on the shortest way, while they are hot and strong.",
      shape: () => manifold(bore, row, turbo.ports, mouths[i], radius), places: [{ at: CAR.put([0, 0, 0]), away: flow === 1 ? near(0.2)(row) : new Vector3(0, 0.06 * Math.sign(row.bank.side * -1), 0.36) }],
    };
  });
  const onMouth = (distance: number, spots: readonly Spot[]): Place[] => mouths.flatMap((mouth, i) => spots.map((at) => ({
    at: mouth.clone().multiply(place(at)), away: (flow === 1 ? near(0.2)(rows[turbos[i].row]) : new Vector3(0, 0.06 * Math.sign(-rows[turbos[i].row].bank.side), 0.36)).add(new Vector3(0, 0, distance).transformDirection(mouth).multiplyScalar(distance)),
  })));
  const ends = turbos.map((turbo) => new Vector3(0, 0, EXIT).applyMatrix4(axes(turbo)));
  const downpipes: Part[] = outlets.map((outlet, i): Part => ({
    group: "Exhaust", name: `Downpipe${outlets.length === 2 ? HANDS[i] : ""}`, spec: "Inconel, 60 × 1 mm", job: "Leads the gas away from the turbine. The wider and straighter it is, the faster the turbine wakes up.",
    shape: () => downpipe(outlets.length === 2 ? [ends[i]] : ends.toReversed(), new Vector3(...outlet)), places: [{ at: CAR.put([0, 0, 0]), away: turbos[i].away.clone().multiplyScalar(outlets.length === 2 ? 0.75 : 0.5).setX(-0.62) }],
  }));
  const clamps = turbos.map((turbo) => axes(turbo).multiply(place([0, 0, EXIT], [0, 0, 0.4])));

  const bolts = [20, 65, 115, 160, 200, 245, 295, 340].map((angle) => place([0, 0, 0], [0, 0, angle * DEGREE]).multiply(place([0.0575, 0, 0.0262], [Math.PI, 0, 0])));
  return [
    { group: "Exhaust", name: "Exhaust port gasket", spec: "Embossed steel, three layers", job: "Keeps gas of 950 °C from blowing out between head and manifold.", shape: () => portGasket(bore, side, 0.235, 0.157), places: onPorts(rows, flow === 1 ? near(0.1) : () => new Vector3(0, 0, 0.2), [[0, 0.0006, 0]]) },
    ...exhaustFasteners(bore, rows, near(0.05), flow === 1 ? near(0.3) : ({ out }) => new Vector3(0, 0, 0.36).addScaledVector(out, 0.1)),
    ...manifolds,
    { group: "Exhaust", name: "Turbine inlet gasket", spec: "Stainless steel, 1 mm", job: "Seals the joint that glows brightest when the car is on full throttle.", shape: () => solid(cut(turbineFlange(), 0.001, [circle(0.0205, 28), ...flangeCorners.map((at) => circle(0.0044, 12, at))]), FINISH.steel), places: onMouth(0.05, [[0, 0, -0.0005]]) },
    { group: "Exhaust", name: "Turbine inlet bolt", spec: "M8 × 25, Inconel", job: "Four of them carry the whole turbocharger. A steel bolt would stretch at this heat.", shape: () => bolt(8, 25, "twelve", FINISH.titanium), places: onMouth(-0.07, flangeCorners.map(([x, y]) => [x, y, -FLANGE.thick - 0.001])).map(({ at, away }) => ({ at: (at as Matrix4).multiply(place([0, 0, 0], [Math.PI, 0, 0])), away })) },
    ...downpipes,
    { group: "Exhaust", name: "V-band clamp", spec: "Stainless, 72 mm", job: "One bolt draws its wedge over both lips and presses them together all around.", shape: () => vBand(LIP.radius), places: clamps.map((at, i) => ({ at, away: turbos[i].away.clone().setX(-0.42) })) },
    { ...LAMBDA, places: outlets.map((outlet, i) => ({ at: lambdaSeat(ends[outlets.length === 2 ? i : ends.length - 1], new Vector3(...outlet)), away: turbos[i].away.clone().multiplyScalar(outlets.length === 2 ? 0.75 : 0.5).add(new Vector3(0, 0, 0.14)).setX(-0.62) })) },

    // From the turbine to the compressor
    ...handed({ group, name: "Turbine housing", spec: "Cast heat-resistant steel", job: "A snail that gets narrower, so the gas hits the wheel with the same speed all around.", casing: true }, -0.3, (hand) => turbineHousing(hand, turbos.find((turbo) => turbo.hand === hand) as Turbo), (turbo) => axes(turbo, turbo.turbine)),
    { group, name: "Wastegate valve", spec: "Heat-resistant steel", job: "Opens a way around the turbine when the boost is high enough.", inside: true, shape: wastegateValve, places: several(-0.36, [new Matrix4()], ({ wastegate }) => wastegate) },
    { group, name: "Wastegate rod", spec: "Stainless steel, adjustable", job: "Links the actuator to the valve. Two nuts on its thread set at which boost it opens.", shape: wastegateRod, places: several(-0.2, [new Matrix4()], ({ wastegate }) => wastegate).map(lifted(0.13)) },
    { group, name: "Wastegate actuator", spec: "1 bar spring, steered by the ECU", job: "Boost pushes on a membrane against a spring, and so holds itself in check.", shape: wastegateActuator, places: several(0, [new Matrix4()], ({ wastegate }) => wastegate).map(lifted(0.13)) },
    ...handed({ group, name: "Turbine wheel and shaft", spec: "Inconel 713, welded to a steel shaft", job: "Hot gas drives it to 160,000 rev/min. The tips of the blades move faster than sound.", inside: true }, -0.2, turbineWheel, spinning),
    { group, name: "Turbine heat shield", spec: "Stainless steel, 0.5 mm", job: "A thin dish that keeps the heat of the turbine away from the bearings.", inside: true, shape: () => solid(turned([[0.0105, -0.0275], [0.0105, -0.0335], [0.022, -0.0345], [0.031, -0.0325], [0.0325, -0.0305], [0.039, -0.0305], [0.039, -0.03], [0.032, -0.03], [0.03, -0.0315], [0.022, -0.0335], [0.0115, -0.0325], [0.0115, -0.0275]], 36), FINISH.exhaust), places: several(-0.135, [new Matrix4()]) },
    { group, name: "V-band clamp", spec: "Stainless, 87 mm", job: "Lets the housing be turned to any angle before it is tightened.", shape: () => vBand(0.0435), places: several(-0.235, [place([0, 0, -0.03], [0, 0, 2.6])]) },
    { group, name: "Bearing housing", spec: "Cast iron", job: "Oil runs in at the top and out at the bottom, water flows around it. Between two infernos the bearings stay below 150 °C.", casing: true, shape: bearingHousing, places: several(0, [new Matrix4()]) },
    { group, name: "Floating bearing", spec: "Bronze, 0.04 mm play inside and outside", job: "Swims in oil and turns at half the speed of the shaft, which calms its wobble.", inside: true, shape: floatingBearing, places: several(-0.075, [place([0, 0, -0.0165])]).concat(several(0.06, [place([0, 0, 0.0075])])) },
    { group, name: "Thrust bearing", spec: "Bronze, six oil wedges", job: "Takes the push along the shaft, so the wheels never touch their housings.", inside: true, shape: thrustBearing, places: several(0.095, [place([0, 0, 0.0195])]) },
    { group, name: "Back plate", spec: "Milled aluminium", job: "Closes the compressor towards the bearings and keeps the oil on its side.", shape: backPlate, places: several(0.135, [new Matrix4()]) },
    ...handed({ group, name: "Compressor wheel", spec: "Milled from solid aluminium, 62 mm", job: "Six long and six short blades fling the air outwards. Each second it moves the air of a small room.", inside: true }, 0.185, compressorWheel, spinning),
    { group, name: "Compressor nut", spec: "M5, left-hand thread", job: "The turning wheel would undo a normal thread.", inside: true, shape: () => new Solid().add(cut(circle(0.0052, 6), 0.005, [], 0.0006), FINISH.titanium, place([0, 0, 0.0025])).add(turned([[0.0025, 0.005], [0.0025, 0.0075], [0, 0.0078]], 12), FINISH.steel).build(), places: turbos.map((turbo): Place => ({ at: (crank) => axes(turbo, -turbo.hand * crank * DEGREE * 12).multiply(place([0, 0, 0.0605])), away: turbo.away.clone().setX(0.225) })) },
    ...handed({ group, name: "Compressor housing", spec: "Cast aluminium, inlet milled", job: "Its snail gets wider: the air slows down there, and speed turns into pressure.", casing: true }, 0.31, (hand) => compressorHousing(turbos.find((turbo) => turbo.hand === hand) as Turbo), (turbo) => axes(turbo, turbo.compressor)),
    { group, name: "Compressor housing bolt", spec: "M5 × 16", job: "Eight of them hold the housing to the back plate; loosened, it can be turned.", shape: () => bolt(5, 16, "hex", FINISH.zinc), places: several(0.085, bolts) },
    ...turbos.map((turbo): Part => ({
      group, name: `Boost hose${nameOf(turbo, turbos)}`, spec: "Silicone, 5 mm bore", job: "Leads boost from the compressor to the membrane that opens the wastegate.",
      shape: () => thinHose(axes(turbo, turbo.compressor).multiply(boostNipple(turbo).seat), axes(turbo, turbo.wastegate).multiply(ACTUATOR_NIPPLE), 0.034),
      places: [{ at: CAR.put([0, 0, 0]), away: lifted(0.2)({ at: axes(turbo, turbo.wastegate), away: turbo.away.clone().setX(0.1) }).away }],
    })),
    ...turboLines(turbos, axes),
  ];

  /** Moves something away from the shaft as well. */
  function lifted(distance: number) {
    return ({ at, away }: Place): Place => ({ at, away: away.clone().add(new Vector3(distance, 0, 0).transformDirection(at as Matrix4).multiplyScalar(distance)) });
  }
}

const downpipeWay = (from: Vector3, to: Vector3) => {
  const length = from.x - to.x;
  return new CubicBezierCurve3(from, from.clone().setX(from.x - 0.56 * length), to.clone().setX(to.x + 0.5 * length), to);
};
/** On top of the pipe, shortly before its end. */
function lambdaSeat(from: Vector3, to: Vector3): Matrix4 {
  const way = downpipeWay(from, to);
  const share = 1 - 0.036 / way.getLength();
  const along = way.getTangentAt(share);
  const up = new Vector3(0, 0, 1).addScaledVector(along, -along.z).normalize();
  return towards(way.getPointAt(share).addScaledVector(up, OUTLET + 0.004), up);
}

/** All pipes from the ports to one turbine, in engine axes. The gas leaves along the z axis of `mouth`. */
function manifold(bore: number, row: Row, ports: readonly number[], mouth: Matrix4, radius: number): BufferGeometry {
  const reach = 0.058;
  const slots = bundle(ports.length, 2 * radius + 0.003);
  const into = new Vector3(0, 0, 1).transformDirection(mouth);
  const ends = slots.map(([u, v]) => new Vector3(u, v, -reach + 0.004).applyMatrix4(mouth)).sort((a, b) => b.x - a.x);
  const starts = ports.map((port) => new Vector3(port, 0.0095, 0).applyMatrix4(row.axes));
  const ways = lay(starts.map((from, i) => ({ from, out: row.out, to: ends[i], into })), radius, 0.12, clearOf(row, radius));
  const body = new Solid();
  ports.forEach((port, i) => {
    const heat = heatFrom(starts[i], 0.6);
    const seat = row.axes.clone().multiply(place([port, 0.0012, 0])).multiply(OUTWARD);
    const flange = cut(portFlange(bore, row.side, stadium(0.23 * bore, 0.152 * bore, 0.008)), 0.0095, [circle(radius - 0.001, 28), ...studHoles(bore, row.side)], 0.001);
    body.add(flange, HOT_CUT, seat.clone().multiply(place([0, 0, 0.00475])), heat).add(bead(radius + 0.0012), WELD, seat.clone().multiply(place([0, 0, 0.0098])), heat);
    addWelded(body, ways[i], radius, heat, 4);
  });
  const inner = 0.0205;
  const flows = (grow: number, from: number) => slots.map(([u, v]) => hose([[u, v, from], [u, v, -reach + 0.007], [0.25 * u, 0.25 * v, -0.035], [0, 0, -FLANGE.thick - 0.004]], radius + grow, inner + grow, 9));
  const merge = carve(0,
    join(0.004, ...flows(0.0022, -reach), ...slots.map(([u, v]) => drum([u, v, -reach], [u, v, -reach + 0.007], radius + 0.003, 0.001)), extrusion(turbineFlange(), -FLANGE.thick, -0.001, 0.001)),
    drum([0, 0, -FLANGE.thick - 0.006], [0, 0, 1], inner, 0), box([0.4, 0.4, 0.1], 0, [0, 0, -reach - 0.05]),
    ...flangeCorners.flatMap(([x, y]) => [drum([x, y, -0.1], [x, y, 0.1], 0.0044, 0), bar([x, y, -0.0185], [x, y, -FLANGE.thick + 0.0098], 0.0098)]));
  return body.put(heated(sculpt(merge, { finish: HOT, cut: HOT_CUT, cell: 0.003, machined: [box([1, 1, 0.001], 0, [0, 0, -0.001])], error: 0.0004 }), () => 0.76).applyMatrix4(mouth)).build();
}

/** From one turbine, or from two, to the outlet; in engine axes. The rear turbine comes first. */
function downpipe(ends: readonly Vector3[], to: Vector3): BufferGeometry {
  const [from, other] = ends;
  const main = downpipeWay(from, to).getSpacedPoints(24).map(spot);
  const heat = heatFrom(from, 0.3);
  const body = new Solid();
  addWelded(body, main, OUTLET, (x, y, z) => 0.7 * heat(x, y, z), 4);
  if (other) {
    const [x, y, z] = main[15];
    const way = [spot(other), [other.x - 0.01, other.y, other.z], [other.x - 0.032, other.y + 0.015, other.z - 0.017], [other.x - 0.11, 0.312, 0.034], [other.x - 0.22, 0.345, 0.05], [other.x - 0.31, 0.327, 0.086], [x + 0.026, y + 0.044, z - 0.03], main[19], main[22]] as Spot[];
    // It runs into the other one and ends inside it, so it is a little thinner.
    const late = heatFrom(other, 0.3);
    const points = new CatmullRomCurve3(way.map((point) => new Vector3(...point)), false, "centripetal").getSpacedPoints(30).map(spot);
    addWelded(body, points, OUTLET - 0.001, (a, b, c) => 0.7 * late(a, b, c), 5);
    body.add(pipe(weldLine(points, OUTLET - 0.001, main), 0.0019, 60, 5), WELD, undefined, (a, b, c) => 0.5 * late(a, b, c));
    body.add(lip(), HOT_CUT, towards(other, REARWARD));
  }
  const bung = lambdaSeat(from, to);
  return body
    .add(tube(0.0135, 0.0092, -0.007, 0, 24), HOT_CUT, bung)
    .add(bead(0.0135), WELD, bung.clone().multiply(place([0, 0, -0.0035])))
    .add(lip(), HOT_CUT, towards(from, REARWARD))
    .add(lip(), HOT_CUT, towards(to, FORWARD))
    .build();
}

/** Where the wall of a pipe disappears in a wider one, all around. */
function weldLine(joining: readonly Spot[], radius: number, main: readonly Spot[]): Spot[] {
  const [thin, wide] = [joining, main].map((points) => new CatmullRomCurve3(points.map((point) => new Vector3(...point))));
  const axis = wide.getSpacedPoints(200);
  const steps = Array.from({ length: 150 }, (_, i) => 0.5 + i / 300).map((share) => {
    const along = thin.getTangentAt(share);
    const across = new Vector3(0, 0, 1).cross(along).normalize();
    return { at: thin.getPointAt(share), across, up: along.cross(across) };
  });
  return Array.from({ length: 31 }, (_, i): Spot => {
    const angle = (i * Math.PI) / 15;
    const wall = steps.map(({ at, across, up }) => at.clone().addScaledVector(across, radius * Math.cos(angle)).addScaledVector(up, radius * Math.sin(angle)));
    return spot(wall.find((point) => axis.some((centre) => centre.distanceTo(point) < OUTLET)) ?? wall[wall.length - 1]);
  });
}

// Parts of one turbocharger. Every shape lies where it belongs on the shaft.

function turbineHousing(hand: 1 | -1, { wastegate, turbine }: Turbo): BufferGeometry {
  const gas = snail(TURBINE, hand, 0.0205);
  const [mx, my, mz] = mouthOf(TURBINE, hand);
  const angle = wastegate - turbine;
  const at = (radius: number, z: number): Spot => [radius * Math.cos(angle), radius * Math.sin(angle), z];
  const flange = moved(extrusion(turbineFlange(), 0, 0.012, 0.0012), place([mx, my, mz], [Math.PI / 2, 0, 0]));
  const body = carve(0,
    join(0.005,
      grown(gas, 0.0042),
      spun([[0, -0.0305], [0.0425, -0.0305], [0.0425, -0.0355], [0.05, -0.038], [0.05, -0.048], [0.039, -0.06], [0.0335, -0.074], [0.0335, EXIT + 0.004], [0, EXIT + 0.004]]),
      bar(at(0.03, -0.074), at(0.045, -0.072), 0.013, 0.011), drum(at(0.03, -0.08), at(0.0585, -0.08), 0.0085, 0.001),
      flange, ...sides.map((x) => bar([mx + x * 0.02, my - 0.008, mz], [mx + x * 0.012, my - 0.04, mz], 0.005))),
    gas,
    spun([[0, 0], [0.0392, 0], [0.0392, -0.0332], [0.036, -0.0355], [0.045, -0.0362], [0.045, -0.046], [0.0296, -0.046], [0.0262, -0.0535], [0.0246, -0.06], [0.0246, -0.068], [0.0285, -0.092], [0.0285, -0.2], [0, -0.2]]),
    box([0.2, 0.1, 0.2], 0, [mx, my + 0.05, mz]), drum(at(0.02, -0.08), at(0.1, -0.08), 0.0042, 0),
    ...flangeCorners.map(([x, y]) => drum([mx + x, my - 0.0125, mz + y], [mx + x, my + 0.1, mz + y], 0.0036, 0)), box([0.2, 0.2, 0.1], 0, [0, 0, EXIT - 0.05 + 0.004]), box([0.09, 0.09, 0.05], 0, [0, 0, -0.0055]));
  const machined = [moved(box([0.2, 0.2, 0.002], 0), place([mx, my, mz], [Math.PI / 2, 0, 0])), spun([[0, 0], [0.0255, 0], [0.0255, -0.0535], [0.0255, -0.068], [0.0293, -0.092], [0.0293, -0.2], [0, -0.2]]), drum(at(0.058, -0.08), at(0.06, -0.08), 0.01, 0), box([0.09, 0.09, 0.002], 0, [0, 0, -0.0305])];
  const heat: Heat = (x, y, z) => Math.max(0.25, 0.95 - 4.2 * Math.hypot(x - mx, y - my, z - mz));
  const lip_ = (z: number, turn: number, radius: number, inner: number) => [lip(radius, inner), HOT_CUT, place([0, 0, z], [turn, 0, 0])] as const;
  return new Solid()
    .put(heated(sculpt(body, { finish: STAINED, cut: HOT_CUT, machined, cell: 0.0036, error: 0.0004 }), heat))
    .add(...lip_(EXIT, 0, LIP.radius, 0.0285))
    .add(...lip_(-0.03, Math.PI, 0.0435, 0.0392))
    .add(lettering("A/R .82", 0.0065, 0.0006), STAINED, place([mx + 0.018, my - 0.009, mz - FLANGE.y - 0.0095], [0, Math.PI, 0]))
    .build();
}

/** Largest radius of the snail around the compressor. */
const SNAIL = 0.0228;
/** The nipple on that snail which tells the wastegate how high the boost is, in the axes of the housing. It sits beside the actuator. */
function boostNipple({ hand, wastegate, compressor, at: [, y], inlet }: Turbo): { seat: Matrix4; deep: number } {
  const angle = wastegate - compressor + (inlet === undefined ? Math.sign(y) : 1) * 17 * DEGREE;
  const turn = 2 * Math.PI;
  const share = 1 - ((((hand > 0 ? angle - Math.PI : -angle) % turn) + turn) % turn) / (325 * DEGREE);
  const radius = COMPRESSOR.small + (SNAIL - COMPRESSOR.small) * share;
  const way = COMPRESSOR.ring + 0.85 * radius;
  return { seat: place([0, 0, COMPRESSOR.plane(radius)], [0, 0, angle]).multiply(place([way + radius + 0.009, 0, 0], [0, Math.PI / 2, 0])), deep: radius + 0.009 };
}

function compressorHousing(turbo: Turbo): BufferGeometry {
  const hand = -turbo.hand;
  const { seat, deep } = boostNipple(turbo);
  const air = snail(COMPRESSOR, hand, SNAIL);
  const [mx, my, mz] = mouthOf(COMPRESSOR, hand);
  const bosses = [20, 65, 115, 160, 200, 245, 295, 340].map((angle) => [0.0575 * Math.cos(angle * DEGREE), 0.0575 * Math.sin(angle * DEGREE)] as const);
  const ribs = [35, 95, 155, 215, 275, 335].map((angle) => {
    const [x, y] = [Math.cos(angle * DEGREE), Math.sin(angle * DEGREE)];
    return bar([0.052 * x, 0.052 * y, 0.05], [0.0345 * x, 0.0345 * y, 0.077], 0.0024);
  });
  const body = carve(0,
    join(0.005,
      grown(air, 0.0042),
      spun([[0, 0.032], [0.062, 0.032], [0.062, 0.0385], [0.05, 0.044], [0.04, 0.053], [0.0345, 0.065], [0.0332, 0.076], [0.0332, 0.085], [0, 0.085]]), ...ribs,
      ...bosses.map(([x, y]) => drum([x, y, 0.032], [x, y, 0.041], 0.0064, 0.001)),
      moved(drum([0, 0, -deep], [0, 0, 0], 0.0068, 0.001), seat)),
    air,
    spun([[0, 0], [0.047, 0], [0.047, 0.0378], [0.0322, 0.0378], [0.0285, 0.0425], [0.0245, 0.05], [0.0236, 0.0575], [0.0236, 0.078], [0.026, 0.0845], [0.026, 0.2], [0, 0.2]]),
    box([0.06, 0.1, 0.2], 0, [mx, my + 0.05 - 0.02, mz]), box([0.4, 0.4, 0.1], 0, [0, 0, -0.018]),
    moved(drum([0, 0, -deep], [0, 0, 0.01], 0.0028, 0), seat));
  const machined = [spun([[0, 0], [0.0338, 0], [0.0245, 0.0575], [0.0245, 0.078], [0.027, 0.0845], [0.027, 0.2], [0, 0.2]])];
  const spigot = turned([[CHARGE - 0.0024, -0.0215], [CHARGE + 0.0024, -0.0215], [CHARGE + 0.0024, -0.019], [CHARGE, -0.0175], [CHARGE, -0.0085], [CHARGE + 0.0018, -0.0065], [CHARGE + 0.0018, -0.0045], [CHARGE, -0.0015], [CHARGE - 0.001, 0], [CHARGE - 0.0024, 0], [CHARGE - 0.0024, -0.0215]], 36);
  const inlet = turned([[0.0338, 0.0825], [0.0338, 0.0848], [0.0325, 0.0862], [0.0325, 0.0895], [0.0344, 0.0912], [0.0344, 0.0935], [0.0325, 0.0965], [0.0318, 0.099], [0.0306, 0.099], [0.029, 0.095], [0.0262, 0.0845], [0.0262, 0.0825]], 44);
  return new Solid()
    .add(spigot, FINISH.turned, place([mx, my, mz], [-Math.PI / 2, 0, 0]))
    .add(inlet, FINISH.turned)
    .put(sculpt(body, { machined, cell: 0.0034, error: 0.0004 }))
    .add(turned(BARB, 12), FINISH.zinc, seat)
    .build();
}

interface Blading {
  /** Lines along which blades meet the hub and end at the housing, as (radius, z) at a share of the way of the gas. */
  hub: (share: number) => Point;
  tip: (share: number) => Point;
  /** How far a blade has turned around the shaft by then, in radians. */
  turn: (share: number) => number;
  thickness: number;
}

function blade({ hub, tip, turn, thickness }: Blading, from: number, hand: number): BufferGeometry {
  const [long, high] = [9, 2];
  const point = (i: number, j: number, face: number): Vector3 => {
    const share = from + ((1 - from) * i) / long;
    const [[r0, z0], [r1, z1]] = [hub(share), tip(share)];
    const up = j / high;
    const radius = r0 + (r1 - r0) * up;
    // Thin at the edges, thicker at the foot.
    const half = (thickness * (1.6 - up) * (i === 0 || i === long ? 0.35 : 1)) / 2;
    const angle = hand * turn(share) + (face * half) / Math.max(radius, 0.006);
    return new Vector3(radius * Math.cos(angle), radius * Math.sin(angle), z0 + (z1 - z0) * up);
  };
  const corners: Vector3[] = [];
  const quad = (a: Vector3, b: Vector3, c: Vector3, d: Vector3) => corners.push(a, b, c, a, c, d);
  for (let i = 0; i < long; i++) {
    for (let j = 0; j < high; j++) {
      quad(point(i, j, 1), point(i, j + 1, 1), point(i + 1, j + 1, 1), point(i + 1, j, 1));
      quad(point(i, j, -1), point(i + 1, j, -1), point(i + 1, j + 1, -1), point(i, j + 1, -1));
    }
    quad(point(i, high, 1), point(i, high, -1), point(i + 1, high, -1), point(i + 1, high, 1));
  }
  for (let j = 0; j < high; j++) {
    quad(point(0, j, 1), point(0, j, -1), point(0, j + 1, -1), point(0, j + 1, 1));
    quad(point(long, j, 1), point(long, j + 1, 1), point(long, j + 1, -1), point(long, j, -1));
  }
  return toCreasedNormals(new BufferGeometry().setFromPoints(corners), 0.7);
}

function compressorWheel(hand: number): BufferGeometry {
  const quarter = (share: number) => (share * Math.PI) / 2;
  const blading: Blading = {
    hub: (share) => [0.0062 + 0.0248 * (1 - Math.cos(quarter(share))), 0.0355 + 0.0245 * (1 - Math.sin(quarter(share)))],
    tip: (share) => [0.0231 + 0.0079 * (1 - Math.cos(quarter(share))) ** 1.3, 0.0372 + 0.0205 * (1 - Math.sin(quarter(share))) ** 0.8],
    turn: (share) => 0.95 * (1 - (1 - share) ** 1.8) + 0.3 * share ** 3, thickness: 0.0009,
  };
  const profile = Array.from({ length: 13 }, (_, i) => blading.hub(1 - i / 12));
  const wheel = new Solid()
    .add(turned([[0.0025, 0.0335], [0.012, 0.0335], [0.0295, 0.0346], [0.031, 0.0346], ...profile, [0.0025, 0.0602]], 36), FINISH.milled);
  for (let i = 0; i < 12; i++) wheel.add(blade(blading, i % 2 ? 0.36 : 0, -hand), FINISH.milled, place([0, 0, 0], [0, 0, (i * Math.PI) / 6]));
  return wheel.build();
}

function turbineWheel(hand: number): BufferGeometry {
  const quarter = (share: number) => (share * Math.PI) / 2;
  const blading: Blading = {
    hub: (share) => [0.0285 - 0.0215 * Math.sin(quarter(share)) ** 0.8, -0.0362 - 0.0265 * (1 - Math.cos(quarter(share)))],
    tip: (share) => [0.0285 - 0.0045 * Math.sin(quarter(share)) ** 1.6, -0.0452 - 0.0178 * (1 - Math.cos(quarter(share))) ** 0.8],
    turn: (share) => 0.85 * share ** 2.4, thickness: 0.0014,
  };
  const profile = Array.from({ length: 11 }, (_, i) => blading.hub(1 - i / 10));
  const wheel = new Solid()
    .add(turned([[0, -0.0675], [0.0052, -0.0675], [0.0068, -0.066], ...profile, [0.026, -0.0355], [0.0095, -0.0342]], 30), HOT)
    .add(turned([[0.0095, -0.0342], [0.0095, -0.029], [0.0082, -0.029], [0.0082, -0.0272], [0.0095, -0.0272], [0.0095, -0.025], [0.0046, -0.0245], [0.0046, 0.016], [0.0036, 0.0165], [0.0036, 0.0335]], 24), FINISH.turned)
    .add(turned([[0.0025, 0.0335], [0.0025, 0.06], [0.0025, 0.0675]], 14), { ...FINISH.steel, pitch: 0.0008 });
  for (let i = 0; i < 11; i++) wheel.add(blade(blading, 0, hand), HOT, place([0, 0, 0], [0, 0, (i * 2 * Math.PI) / 11]));
  return wheel.build();
}

/** Bosses of the bearing housing: oil at the top, drain at the bottom, water at both sides. */
const OIL = { top: 0.034, bottom: -0.036, side: 0.0335 };

function bearingHousing(): BufferGeometry {
  const drain = moved(extrusion(hull([...circle(0.012, 20), ...sides.flatMap((x) => circle(0.0065, 12, [x * 0.0165, 0]))]), 0, 0.008, 0.001), place([0, OIL.bottom, -0.003], [-Math.PI / 2, 0, 0]));
  const body = carve(0,
    join(0.004,
      spun([[0, -0.0295], [0.0376, -0.0295], [0.0376, -0.0235], [0.031, -0.0215], [0.025, -0.012], [0.025, 0.008], [0.033, 0.0165], [0.044, 0.0175], [0.044, 0.0255], [0, 0.0255]]),
      drum([0, 0, -0.003], [0, OIL.top, -0.003], 0.0095, 0.001), bar([0, -0.012, -0.003], [0, -0.03, -0.003], 0.0125), drain,
      ...sides.map((x) => drum([0, 0, -0.003], [x * OIL.side, 0, -0.003], 0.0098, 0.001)),
      ...[45, 135, 225, 315].map((angle) => bar([0.026 * Math.cos(angle * DEGREE), 0.026 * Math.sin(angle * DEGREE), 0.012], [0.028 * Math.cos(angle * DEGREE), 0.028 * Math.sin(angle * DEGREE), -0.018], 0.0032))),
    spun([[0, -1], [0.0101, -1], [0.0101, -0.024], [0.0082, -0.024], [0.0082, 0.0165], [0.019, 0.0165], [0.019, 1], [0, 1]]),
    drum([0, 0.012, -0.003], [0, 0.1, -0.003], 0.004, 0), drum([0, -0.012, -0.003], [0, -0.1, -0.003], 0.0075, 0),
    ...sides.flatMap((x) => [drum([x * 0.015, 0, -0.003], [x, 0, -0.003], 0.005, 0), drum([x * 0.0165, OIL.bottom - 0.01, -0.003], [x * 0.0165, OIL.bottom + 0.02, -0.003], 0.0028, 0)]),
    box([0.1, 0.02, 0.1], 0, [0, OIL.bottom - 0.01, 0]));
  const machined = [box([0.05, 0.003, 0.026], 0, [0, OIL.bottom, -0.003]), box([0.021, 0.003, 0.021], 0, [0, OIL.top, -0.003]), ...sides.map((x) => box([0.003, 0.021, 0.021], 0, [x * OIL.side, 0, -0.003]))];
  return new Solid()
    .put(sculpt(body, { finish: FINISH.iron, machined, cell: 0.0027, error: 0.0004 }))
    .add(lip(0.0435, 0.0385).scale(1, 1, 0.6), FINISH.turned, place([0, 0, -0.03]))
    .build();
}

const floatingBearing = () => {
  const bearing = new Solid().add(turned([[0.0047, -0.0045], [0.0076, -0.0045], [0.008, -0.004], [0.008, -0.0012], [0.0074, -0.0008], [0.0074, 0.0008], [0.008, 0.0012], [0.008, 0.004], [0.0076, 0.0045], [0.0047, 0.0045], [0.0047, -0.0045]], 28), FINISH.bronze);
  for (let i = 0; i < 6; i++) bearing.add(rod(0.0011, 0, 0.0001, 8), DARK, place([0, 0, 0], [0, 0, (i * Math.PI) / 3]).multiply(place([0.00745, 0, 0], [0, Math.PI / 2, 0])));
  return bearing.build();
};

const thrustBearing = () => {
  const grooves = Array.from({ length: 6 }, (_, i) => rounded(0.0014, 0.0014, 0.0006, [0.0115 * Math.cos((i * Math.PI) / 3 + 0.4), 0.0115 * Math.sin((i * Math.PI) / 3 + 0.4)]));
  const outline = arcOf(0.0185, -60, 240, 24, [0, 0]);
  return solid(cut(outline, 0.0045, [circle(0.0052, 20), ...grooves, circle(0.0016, 10, [0.0145, 0.006]), circle(0.0016, 10, [-0.0145, 0.006])], 0.0004), FINISH.bronze);
};

function backPlate(): BufferGeometry {
  const holes = [20, 65, 115, 160, 200, 245, 295, 340].map((angle) => circle(0.0027, 12, [0.0575 * Math.cos(angle * DEGREE), 0.0575 * Math.sin(angle * DEGREE)]));
  const plate = new Solid()
    .add(cut(circle(0.0625, 56), 0.0055, [circle(0.0075, 24), ...holes], 0.0006), FINISH.milled, place([0, 0, 0.0292]))
    .add(turned([[0.0075, 0.02], [0.0183, 0.02], [0.0183, 0.0265]], 32), FINISH.turned)
    .add(new TorusGeometry(0.0183, 0.0009, 6, 30), FINISH.rubber, place([0, 0, 0.0235]))
    .add(turned([[0.0075, 0.0321], [0.0145, 0.0321], [0.0145, 0.0319]], 28), FINISH.turned);
  for (const angle of [45, 135, 225, 315]) plate.put(screw(5, 10), place([0, 0, 0], [0, 0, angle * DEGREE]).multiply(place([0.037, 0, 0.0292])).multiply(place([0, 0, -0.0005])));
  return plate.build();
}

// The wastegate. x points from the shaft to the actuator.

const wastegateValve = () => new Solid()
  .add(rod(0.0041, 0.0265, 0.069, 16), FINISH.steel, place([0, 0, -0.08], [0, Math.PI / 2, 0]))
  .add(cut(rounded(0.012, 0.009, 0.003), 0.005, [], 0.0008), HOT, place([0.03, 0, -0.0745]))
  .add(turned([[0, -0.0035], [0.0095, -0.0035], [0.0105, -0.002], [0.0105, 0.001], [0, 0.001]], 24), HOT, place([0.03, 0, -0.069]))
  .build();

/** The lever sits on the spindle of the valve; the rod runs along the shaft to the actuator. */
const wastegateRod = () => new Solid()
  .add(cut(hull([...circle(0.0075, 18), ...circle(0.0055, 14, [0, 0.017])]), 0.0045, [circle(0.0041, 16)], 0.0007), FINISH.steel, place([0.0655, 0, -0.08], [Math.PI / 2, 0, Math.PI / 2]))
  .add(rod(0.0028, -0.0045, 0.0125, 12), FINISH.steel, place([0.0655, 0, -0.063], [0, Math.PI / 2, 0]))
  .add(cut(circle(0.0062, 18), 0.0045, [circle(0.0029, 12)], 0.0006), FINISH.steel, place([0.0745, 0, -0.063], [0, Math.PI / 2, 0]))
  .add(turned([[0.0021, 0.005], [0.0021, 0.06]], 12), { ...FINISH.steel, pitch: 0.0008 }, place([0.0745, 0, -0.063]))
  .add(turned([[0.0042, 0.0045], [0.0042, 0.02], [0.0035, 0.021], [0.0021, 0.021]], 6), FINISH.zinc, place([0.0745, 0, -0.063]))
  .put(nut(5, FINISH.zinc), place([0.0745, 0, -0.041]))
  .build();

const ACTUATOR_NIPPLE = place([0.0935, 0.004, 0.0085], [0, Math.PI / 2, 0]);
const wastegateActuator = () => {
  const can = new Solid()
    .add(turned([[0.0035, -0.017], [0.0075, -0.017], [0.009, -0.0145], [0.0205, -0.0135], [0.0222, -0.0115], [0.0222, 0.0005]], 32), FINISH.zinc, place([0.0745, 0, 0]))
    .add(turned([[0.0222, 0.0005], [0.0252, 0.0008], [0.0256, 0.0022], [0.0252, 0.0036], [0.0222, 0.0038]], 32), FINISH.steel, place([0.0745, 0, 0]))
    .add(turned([[0.0222, 0.0038], [0.0218, 0.011], [0.0195, 0.0135], [0.0045, 0.0148], [0, 0.0148]], 32), FINISH.zinc, place([0.0745, 0, 0]))
    .add(cut([[0.034, -0.017], [0.05, -0.02], [0.088, -0.016], [0.092, 0], [0.088, 0.016], [0.05, 0.02], [0.034, 0.017]], 0.0026, [], 0.0005), FINISH.steel, place([0, 0, -0.0152]))
    .add(cut(rounded(0.0026, 0.03, 0.001), 0.032), FINISH.steel, place([0.0395, 0, 0.0005]));
  for (const y of sides) can.put(nut(6, FINISH.zinc), place([0.087, y * 0.009, -0.0165], [Math.PI, 0, 0]));
  return can
    .add(turned(BARB, 12), FINISH.zinc, ACTUATOR_NIPPLE)
    .build();
};

/** Oil and water of the turbochargers. */
function turboLines(turbos: readonly Turbo[], axes: (turbo: Turbo) => Matrix4): Part[] {
  const group = "Turbocharger";
  const vee = turbos[0].inlet === undefined;
  /** Towards the block: to the other bank in a vee, to the right of a straight engine. */
  const inward = ({ at }: Turbo) => (vee ? -Math.sign(at[1]) : -1);
  const on = (distance: Vector3, at: (turbo: Turbo) => Matrix4): Place[] => turbos.map((turbo) => ({ at: axes(turbo).multiply(at(turbo)), away: turbo.away.clone().add(distance) }));
  /** A flat turn, so that one shape bends to the left or to the right. */
  const faced = (turbo: Turbo) => (inward(turbo) > 0 ? 0 : Math.PI);
  const banjos = [0.0012, 0.0133];
  const waters = turbos.flatMap((turbo) => sides.map((x) => ({ x, turbo })));
  const water = ({ x, turbo }: (typeof waters)[number]): Place => ({
    // Linked pipes hang to the rear, clear of the oil; on a straight engine the outer one looks up, past the downpipe.
    at: axes(turbo).multiply(place([x * OIL.side, 0, -0.003], [0, (x * Math.PI) / 2, 0])).multiply(place([0, 0, 0], [0, 0, vee ? (x === inward(turbo) ? x * 35 * DEGREE : 0) : x > 0 ? Math.PI : 0])),
    away: turbo.away.clone().add(new Vector3(0, 0.1 * x, 0.1)),
  });
  return [
    ...turbos.map((turbo): Part => ({
      group, name: `Oil feed line${nameOf(turbo, turbos)}`, spec: "Dash 4, braided steel", job: "Fresh oil from the main gallery reaches the bearings first.", shape: () => oilFeed(turbo, turbos),
      places: [{ at: axes(turbo).multiply(place([0, OIL.top, -0.003], [-Math.PI / 2, 0, 0])).multiply(place([0, 0, 0], [0, 0, faced(turbo)])), away: turbo.away.clone().add(new Vector3(0, 0, 0.16)) }],
    })),
    { group, name: "Water line", spec: "10 mm steel pipe", job: "Cools the housing. After a stop the water goes on boiling slowly through it and carries the heat away.", shape: () => waterLine(false), places: waters.filter(({ x, turbo }) => !vee || x !== inward(turbo)).map(water) },
    ...(vee ? [{ group, name: "Water link", spec: "Steel pipes, silicone hose", job: "Joins the two turbochargers in the vee, so that one circuit of water cools both.", shape: () => waterLine(true), places: waters.filter(({ x, turbo }) => x === inward(turbo)).map(water) }] : []),
    { group, name: "Banjo bolt", spec: "M10, drilled hollow", job: "Bolt and pipe in one: the fluid runs through its middle and out of holes in its side.", shape: banjoBolt, places: [...on(new Vector3(0, 0, 0.24), () => place([0, OIL.top + 0.0132, -0.003], [-Math.PI / 2, 0, 0])), ...sides.flatMap((x) => on(new Vector3(0, 0.17 * x, 0.1), () => place([x * (OIL.side + 0.0132), 0, -0.003], [0, (x * Math.PI) / 2, 0])))] },
    { group, name: "Banjo washer", spec: "Copper, 1 mm", job: "Soft enough to fill every scratch. It is used once.", shape: () => solid(tube(0.0077, 0.0052, 0, 0.0011, 20), FINISH.copper), places: banjos.flatMap((z) => [...on(new Vector3(0, 0, z < 0.01 ? 0.1 : 0.2), () => place([0, OIL.top + z - 0.0012, -0.003], [-Math.PI / 2, 0, 0])), ...sides.flatMap((x) => on(new Vector3(0, x * (z < 0.01 ? 0.06 : 0.135), 0.1), () => place([x * (OIL.side + z - 0.0012), 0, -0.003], [0, (x * Math.PI) / 2, 0])))]) },
    ...turbos.map((turbo): Part => ({
      group, name: `Oil drain${nameOf(turbo, turbos)}`, spec: "Aluminium flange, silicone hose", job: "Wide, because the oil leaves as foam and has only its weight to push it.", shape: () => oilDrain(turbo, turbos),
      places: [{ at: axes(turbo).multiply(place([0, OIL.bottom, -0.003], [Math.PI / 2, 0, 0])).multiply(place([0, 0, 0], [0, 0, faced(turbo) + Math.PI])), away: turbo.away.clone().add(new Vector3(0, vee ? 0.2 * inward(turbo) : 0, -0.14)) }],
    })),
  ];
}

/** An eye around a hollow bolt, 12 mm thick, standing on z = 0. */
const banjoEye = () => cut(circle(0.0085, 20), 0.0108, [circle(0.0054, 16)], 0.0008).translate(0, 0, 0.0066);
const banjoBolt = () => bolt(10, 24, "hex", FINISH.zinc);

/** How much deeper than the others of its engine a turbocharger hangs. */
const depthOf = ({ at }: Turbo, all: readonly Turbo[]) => Math.max(...all.map((other) => other.at[2])) - at[2];

/** Bends away along x, then down in a vee; ends on the block. */
const oilFeed = (turbo: Turbo, all: readonly Turbo[]) => {
  const [vee, wall, rise] = [turbo.inlet === undefined, all.length === 2 ? 0.1805 : 0.1865, depthOf(turbo, all)];
  const rear = 0.03 * -Math.sign(turbo.at[1]);
  const ends: Spot[] = vee
    ? [[0.05, 0, 0.0066], [0.07, 0, -0.012], [0.074, 0, -0.1], [0.073, 0.6 * rear, -0.2], [0.072, rear, -0.27], [0.072, rear, -0.304]]
    : [[0.05, 0, 0.0066], [0.095, 0, 0.002 + 0.4 * rise], [wall - 0.05, 0, -0.0125 + rise], [wall - 0.014, 0, -0.013 + rise]];
  const [before, tip] = ends.slice(-2).map((point) => new Vector3(...point));
  return new Solid()
    .add(banjoEye(), FINISH.anodisedBlue)
    .add(rod(0.0048, 0.0075, 0.018, 14), FINISH.anodisedBlue, place([0, 0, 0.0066], [0, Math.PI / 2, 0]))
    .add(turned([[0.0058, 0.017], [0.0066, 0.018], [0.0066, 0.03], [0.0052, 0.032]], 16), FINISH.anodisedRed, place([0, 0, 0.0066], [0, Math.PI / 2, 0]))
    .add(pipe([[0.028, 0, 0.0066], ...ends], 0.0046, 26, 9), BRAID)
    .add(turned([[0.0055, -0.016], [0.0066, -0.014], [0.0066, -0.003], [0.0055, -0.002]], 16), FINISH.anodisedRed, towards(tip, tip.clone().sub(before)))
    .add(cut(circle(0.0088, 6), 0.011, [], 0.0008), FINISH.anodisedBlue, towards(tip, tip.clone().sub(before)).multiply(place([0, 0, 0.0035])))
    .add(tube(0.0098, 0.006, 0.009, 0.014, 20), FINISH.milled, towards(tip, tip.clone().sub(before)))
    .build();
};

/** `linked` = it runs on to the other turbocharger, otherwise it ends in a coupling. */
const waterLine = (linked: boolean) => new Solid()
  .add(banjoEye(), FINISH.zinc)
  .add(pipe([[0, -0.006, 0.0066], [0, -0.018, 0.0066], [0, -0.034, 0.008], [0, -0.046, 0.015], [0, -0.05, 0.03]], 0.005, 20, 10), FINISH.zinc)
  .add(pipe([[0, -0.0485, 0.022], [0, -0.05, 0.032], ...(linked ? [[0, -0.05, 0.045], [0, -0.05, 0.0565]] as const : [[0, -0.0475, 0.05], [0, -0.036, 0.066]] as const)], 0.0078, 14, 12), FINISH.rubber)
  .add(linked ? tube(0.0092, 0.0078, -0.007, 0, 20) : quickCoupling(), linked ? FINISH.steel : FINISH.anodisedBlue, linked ? place([0, -0.05, 0.0565]) : towards(new Vector3(0, -0.037, 0.0645), new Vector3(0, 0.6, 0.8)))
  .add(tube(0.0088, 0.0078, -0.004, 0.004, 20), FINISH.steel, place([0, -0.0495, 0.028], [0.05, 0, 0]))
  .build();

/** Stands on the bearing housing. The oil runs down along z and into the block, in a vee through its floor, else through its side. */
const oilDrain = (turbo: Turbo, all: readonly Turbo[]) => {
  const vee = turbo.inlet === undefined;
  // A single turbocharger has a rib of the crankcase in front of it.
  const beside = all.length === 2 ? 0 : -0.034;
  const fall = 0.08 - 0.75 * depthOf(turbo, all);
  const way: Spot[] = vee
    ? [[-0.004, 0, 0.06], [-0.03, 0, 0.12], [-0.055, 0, 0.18], [-0.058, 0, 0.238]]
    : [[-0.008, 0.2 * beside, 0.022 + 0.29 * fall], [-0.045, 0.7 * beside, 0.022 + 0.6 * (fall - 0.0135)], [-0.09, beside, fall - 0.0015], [-0.12, beside, fall]];
  const outline = (grow: number) => hull([...circle(0.012 + grow, 20), ...sides.flatMap((x) => circle(0.0065 + grow, 12, [x * 0.0165, 0]))]);
  const end = vee ? place([-0.058, 0, 0.2503], [Math.PI, 0, Math.PI / 2]) : place([-0.1325, beside, fall], [0, Math.PI / 2, 0]);
  const drain = new Solid().add(pipe([[0, 0, 0.0125], [0, 0, 0.022], ...way], 0.0125, 30, 16), SILICONE);
  for (const at of [new Matrix4(), end]) {
    drain
      .add(cut(outline(0), 0.007, [circle(0.0075, 18)], 0.0008), FINISH.milled, at.clone().multiply(place([0, 0, 0.0045])))
      .add(cut(outline(-0.0002), 0.001), FINISH.plastic, at.clone().multiply(place([0, 0, 0.0005])))
      .add(tube(0.0098, 0.0078, 0.008, 0.018, 20), FINISH.milled, at)
      .add(tube(0.0133, 0.0124, 0.0135, 0.0205, 22), FINISH.steel, at);
    for (const x of sides) drain.put(bolt(6, 14), at.clone().multiply(place([x * 0.0165, 0, 0.008])));
  }
  // The pad cast on the side of the block.
  if (!vee) drain.add(cut(outline(0.0015), 0.007), FINISH.cast, end.clone().multiply(place([0, 0, -0.0035])));
  return drain.build();
};

// Intake of the turbo engines, from the filter to the ports

/** The plenum, in the axes of a row of ports: from and to, out of the head and up. The outer side is open for the charge cooler. */
const PLENUM = { near: 0.09, far: 0.18, low: -0.06, high: 0.042, wall: 0.0075 };
const COOLER = { y: (PLENUM.far + PLENUM.near) / 2, z: (PLENUM.high + PLENUM.low) / 2, thick: 0.009 };
/** The single throttle of a plenum: bore, thickness, and its bolts. */
const THROTTLE = { radius: 0.0325, long: 0.05, shaft: 0.026, bolt: 0.0335, /** Ends of the bearings of the shaft; the motor needs room beside the bore. */ near: 0.046, far: 0.07 };
/** Outer radius of the charge pipes. */
const CHARGE = 0.0255;

interface Feed {
  row: Row;
  /** Which end of x is the front of the car. */
  front: number;
  /** Half the length of the plenum. */
  half: number;
  /** Where the throttle is bolted on: z away from the plenum. */
  throttle: Matrix4;
}

function plenumIntake(sizes: Sizes): Part[] {
  const { spec: { bore }, banks, flow, layout } = sizes;
  const vee = banks.length === 2;
  const rows = banks.map((bank) => rowOf(sizes, bank, flow));
  const exhausts = banks.map((bank) => rowOf(sizes, bank, flow === 1 ? -1 : 1));
  const turbos = turbosOf(sizes, exhausts);
  const [{ side }] = rows;
  const feeds = rows.map((row): Feed => {
    const front = row.side * row.bank.side;
    const half = (row.ports.length * layout.pitch) / 2 + 0.004;
    // In a vee the pipe comes from the front, in a straight engine over the top of it.
    const seat = vee
      ? new Matrix4().makeBasis(new Vector3(0, 1, 0), new Vector3(0, 0, front), new Vector3(front, 0, 0)).setPosition(front * (half + 0.012), COOLER.y - 0.004, COOLER.z + 0.008)
      : place([front * (half - 0.05), COOLER.y + 0.006, PLENUM.high + 0.012]);
    return { row, front, half, throttle: row.axes.clone().multiply(seat) };
  });
  const group = "Intake";
  const away = (distance: number, more = 0) => ({ out }: Row) => out.clone().multiplyScalar(distance).addScaledVector(FORWARD, more);
  const onFeeds = (distance: number, spots: readonly Spot[], turn?: Spot): Place[] => rows.flatMap((row) => spots.map((at) => ({ at: row.axes.clone().multiply(place(at, turn)), away: away(distance)(row) })));
  /** On the throttle: `off` = how far from the plenum when taken apart. */
  const onThrottles = (off: number, spots: readonly Matrix4[], more = new Vector3()): Place[] =>
    feeds.flatMap(({ row, throttle }) => spots.map((at) => ({ at: throttle.clone().multiply(at), away: away(0.3)(row).add(new Vector3(0, 0, off).transformDirection(throttle).multiplyScalar(off)).add(more) })));
  const { half } = feeds[0];
  const cooler = coolerBolts(half);
  const shaft = place([0, 0, THROTTLE.shaft], [0, Math.PI / 2, 0]);
  const flap = place([0, 0, THROTTLE.shaft], [BUTTERFLY, 0, 0]);
  const square = sides.flatMap((x) => sides.map((y): Point => [x * THROTTLE.bolt, y * THROTTLE.bolt]));
  const ways = feeds.map(({ throttle }, i) => chargeWay(turbos.filter(({ row }) => row === i), throttle, vee));
  /** Upwards from a straight engine, out to the front in a vee. */
  const pipeAway = (i: number) => (vee ? new Vector3(0.32, 0.4 * Math.sign(turbos[i].at[1]), 0.3) : new Vector3(0, 0, 0.82));

  const plenums = feeds.map((_, i): Part => ({
    group, name: `Intake plenum${vee ? HANDS[i] : ""}`, spec: "Cast aluminium, charge cooler inside", casing: true, job: "A store of calm, cooled air from which every cylinder draws the same share.",
    shape: () => castPlenum(sizes, rows[i].ports, side, feeds[i], vee), places: [{ at: rows[i].axes.clone().multiply(place([0, 0.0012, 0])), away: away(0.3)(rows[i]) }],
  }));
  const pipes = ways.map(({ lines, valve }, i): Part => ({
    group: "Charge air", name: `Charge pipe${vee ? HANDS[i] : ""}`, spec: `Aluminium, ${mm(2 * CHARGE)} × 1.5 mm, welded`, job: "Brings the squeezed air from the compressor to the throttle.",
    shape: () => chargePipe(lines, valve), places: [{ at: CAR.put([0, 0, 0]), away: pipeAway(i) }],
  }));
  const hoses = [...ways.flatMap(({ lines }) => lines.map(([first, second]) => towards(first, second.clone().sub(first)))), ...feeds.map(({ throttle }) => throttle.clone().multiply(place([0, 0, THROTTLE.long + 0.032])))];
  /** A hose stays halfway between the pipe and what it joined it to. */
  const leave = [
    ...turbos.map((turbo) => turbo.away.clone().setX(0.31).lerp(pipeAway(turbo.row), 0.5)),
    ...feeds.map(({ row, throttle }, i) => away(0.3)(row).add(new Vector3(0, 0, 0.1).transformDirection(throttle).multiplyScalar(0.1)).lerp(pipeAway(i), 0.5)),
  ];

  const inlets = turbos.map((turbo) => ({ turbo, mouth: SECTION.put([turbo.at[1], turbo.at[2], turbo.at[0] + 0.099], [0, 0, turbo.inlet ?? 0]) }));
  const bent = turbos[0].inlet !== undefined;
  const filterAt = bent ? place([ELBOW.turn + ELBOW.end, 0, ELBOW.turn + ELBOW.start], [0, Math.PI / 2, 0]) : new Matrix4();
  return [
    { group, name: "Intake port gasket", spec: "Steel with a printed silicone bead", job: "Seals the plenum to the head. At two bar of boost a leak here whistles.", shape: () => portGasket(bore, side, 0.335, 0.187), places: onPorts(rows, away(0.13), [[0, 0.0006, 0]]) },
    ...plenums,
    { group, name: "Plenum bolt", spec: "M8 × 25", job: "Two per port, tightened from the middle outwards.", shape: () => screw(8, 25), places: onPorts(rows, away(0.21), studs(bore, side).map(([x, z]) => [x, 0.0125, z]), [-Math.PI / 2, 0, 0]) },
    { group, name: "Charge cooler", spec: "Aluminium, 24 rows of fins, cooled by water", job: "Squeezed air leaves the turbo at 150 °C. This brings it down to 45, and cooler air carries more oxygen.", shape: () => chargeCooler(half), places: onFeeds(0.5, [[0, PLENUM.far + 0.0012, COOLER.z]]) },
    { group, name: "Charge cooler bolt", spec: "M6 × 20", job: "They sit close together, because boost pushes on the plate with the weight of half a ton.", shape: () => bolt(6, 20, "hex", FINISH.zinc), places: onFeeds(0.61, cooler.map(([x, z]) => [x, PLENUM.far + 0.0012 + COOLER.thick, COOLER.z + z]), [-Math.PI / 2, 0, 0]) },
    { ...PRESSURE_SENSOR, places: feeds.map(({ row, front }) => ({ at: row.axes.clone().multiply(place([-front * SENSOR * half, COOLER.y, PLENUM.high + 0.0045], [0, 0, front > 0 ? 0 : Math.PI])), away: away(0.3)(row).addScaledVector(row.up, 0.08) })) },

    { group, name: "Throttle body", spec: "Cast aluminium, 65 mm bore", job: "Meters the air for all cylinders of its plenum.", shape: singleThrottle, places: onThrottles(0.1, [new Matrix4()]) },
    { group, name: "Throttle body bolt", spec: "M6 × 60", job: "Goes through the whole throttle into the plenum.", shape: () => screw(6, 60), places: onThrottles(0.19, square.map(([x, y]) => place([x, y, THROTTLE.long - 0.002]))) },
    { group, name: "Throttle shaft", spec: "9 mm, ground steel", job: "Carries the butterfly and is turned by the actuator.", inside: true, shape: () => throttleShaft([0], THROTTLE.radius, THROTTLE.far, THROTTLE.near), places: onThrottles(0.1, [shaft]).map(({ at, away: far }) => ({ at, away: far.clone().add(new Vector3(0, 0, -0.1).transformDirection(at as Matrix4).multiplyScalar(0.1)) })) },
    { group, name: "Butterfly", spec: "Brass, 65 mm", job: "Lets in as much air as the driver asks for. It is slightly oval, so it closes without jamming.", inside: true, shape: () => solid(cut(circle(THROTTLE.radius - 0.0004, 44), 0.0018, [], 0.0006), FINISH.zinc), places: onThrottles(0.17, [flap]) },
    { group, name: "Butterfly screw", spec: "M4 × 8, peened over", job: "Its end is flattened after tightening. If one came loose, the engine would swallow it.", inside: true, shape: () => screw(4, 8, FINISH.zinc), places: onThrottles(0.2, sides.map((x) => flap.clone().multiply(place([x * 0.4 * THROTTLE.radius, 0, 0.0045])))) },
    ...actuators(feeds.map(({ row, throttle }) => ({
      at: throttle.clone().multiply(shaft).multiply(place([0, 0, THROTTLE.far], [0, 0, vee ? 0 : Math.PI])), away: away(0.3)(row).add(new Vector3(0, 0, 0.1).transformDirection(throttle).multiplyScalar(0.1)).add(new Vector3(1, 0, 0).transformDirection(throttle).multiplyScalar(0.1)),
    })), 1, 0),
    ...injection(rows.map((row) => row.ports.map((port) => row.axes.clone().multiply(place([port, INLET_SEAT.y, INLET_SEAT.z], [-INLET_SEAT.lean, 0, 0])))), rows.map((row) => away(0.3)(row)), feeds.map(({ front }) => front)),

    ...pipes,
    { group: "Charge air", name: "Charge hose", spec: "Silicone with four layers of fabric", job: "Joins two pipes that move against each other. Boost tries to blow it off.", shape: chargeHose, places: hoses.map((at, i) => ({ at, away: leave[i] })) },
    { group: "Charge air", name: "T-bolt clamp", spec: "Stainless, 57 to 60 mm", job: "A spring under the nut keeps it tight while the hose sets.", shape: () => hoseClamp(CHARGE + 0.0036), places: hoses.flatMap((at, i) => sides.map((end) => ({ at: at.clone().multiply(place([0, 0, end * 0.0155], [0, 0, 0.8])), away: leave[i].clone().add(new Vector3(0, 0, 0.055 * end).transformDirection(at).multiplyScalar(0.055)) }))) },
    { group: "Charge air", name: "Blow-off valve", spec: "50 mm piston, anodised", job: "When the throttle snaps shut, the air has nowhere to go. This lets it out with the famous sneeze.", shape: blowOffValve, places: ways.map(({ valve }, i) => ({ at: valve, away: pipeAway(i).add(new Vector3(0, 0, 0.12).transformDirection(valve).multiplyScalar(0.12)) })) },
    ...ways.map(({ valve }, i): Part => ({
      group: "Charge air", name: `Blow-off valve hose${vee ? HANDS[i] : ""}`, spec: "Silicone, 5 mm bore", job: "When the throttle shuts, the plenum behind it sucks through this hose and pulls the valve open.",
      shape: () => thinHose(valve.clone().multiply(VALVE_NIPPLE), rows[i].axes.clone().multiply(plenumNipple(feeds[i], vee)), vee ? 0.16 : 0.1),
      places: [{ at: CAR.put([0, 0, 0]), away: away(0.3)(rows[i]).lerp(pipeAway(i), 0.5) }],
    })),
    ...(bent ? [
      { group: "Charge air", name: "Inlet elbow", spec: "Silicone, 90 degrees", job: "Leads clean air to the compressor around the corner. A wire inside keeps it from being sucked flat.", shape: inletElbow, places: inlets.map(({ turbo, mouth }) => ({ at: mouth, away: turbo.away.clone().setX(0.42) })) },
      { group: "Charge air", name: "Inlet elbow clamp", spec: "Stainless, 73 to 78 mm", job: "Holds the elbow on the bead of the compressor.", shape: () => hoseClamp(0.0366), places: inlets.map(({ turbo, mouth }) => ({ at: mouth.clone().multiply(place([0, 0, -0.011])), away: turbo.away.clone().setX(0.37) })) },
    ] : []),
    { group: "Charge air", name: "Air filter", spec: "Oiled cotton, rubber neck", job: "A grain of sand would act like a bullet on blades that turn 160,000 times a minute.", shape: coneFilter, places: inlets.map(({ turbo, mouth }) => {
      const at = mouth.clone().multiply(filterAt);
      return { at, away: turbo.away.clone().setX(0.42).add(new Vector3(0, 0, 0.1).transformDirection(at).multiplyScalar(0.1)) };
    }) },
  ];
}

/** The pressure sensor sits this share of the way from the middle of a plenum to its rear end. */
const SENSOR = 0.1;
/** Where injectors sit on the runners of a plenum. */
const INLET_SEAT = { y: 0.0475, z: 0.0405, lean: 35 * DEGREE };

const coolerPlate = (half: number, grow = 0) => rounded(2 * half - 0.004 + 2 * grow, PLENUM.high - PLENUM.low + 0.014 + 2 * grow, 0.012 + grow);
const coolerBolts = (half: number) => around(coolerPlate(half, -0.0055), 0.052);

/** One runner from its port at y = 0 to the plenum, with the seat of an injector. */
function castRunner(bore: number, side: number): BufferGeometry {
  const end = PLENUM.near + PLENUM.wall;
  const inlet = (grow: number, from: number) => join(0,
    moved(extrusion(stadium(0.335 * bore, 0.187 * bore, grow), from, grow > 0 ? 0.024 : 0.015, 0), OUTWARD),
    hose([[0, 0.014, 0], [0, 0.045, 0.002], [0, 0.078, -0.004], [0, end + 0.006, -0.0125]], 0.235 * bore + grow, 0.235 * bore + grow + 0.003, 8));
  const [sin, cos] = [Math.sin(INLET_SEAT.lean), Math.cos(INLET_SEAT.lean)];
  const seat = (from: number, to: number, radius: number, x = 0) =>
    drum([x, INLET_SEAT.y + sin * from, INLET_SEAT.z + cos * from], [x, INLET_SEAT.y + sin * to, INLET_SEAT.z + cos * to], radius, 0);
  const holes = studs(bore, side);
  const web = [INLET_SEAT.y - 0.012 * sin, INLET_SEAT.z - 0.012 * cos] as const;
  // The plate disappears in the wall of the plenum and leaves only the fillet outside.
  const body = carve(0,
    roomy(join(0.007, inlet(0.0052, 0), box([0.08, 0.006, 0.076], 0.002, [0, PLENUM.near + 0.0045, -0.0125]),
      moved(extrusion(portFlange(bore, side, stadium(0.335 * bore, 0.187 * bore, 0.007)), 0, 0.0113, 0.0012), OUTWARD),
      seat(0, -0.026, 0.0105), seat(0, -0.024, 0.0068, POST), bar([0, ...web], [POST, ...web], 0.005))),
    inlet(0, -0.01), box([1, 0.1, 1], 0, [0, -0.05, 0]), box([1, 0.1, 1], 0, [0, end + 0.05, 0]),
    ...holes.flatMap(([x, z]) => [drum([x, 0.0113, z], [x, 0.05, z], 0.0085, 0), drum([x, -0.01, z], [x, 0.03, z], 0.0045, 0)]),
    seat(0, 0.03, 0.0145), seat(0, 0.03, 0.0095, POST), seat(0.01, -0.05, 0.0068), seat(0.01, -0.016, 0.0024, POST));
  const machined = [box([1, 0.002, 1], 0), seat(-0.001, 0.001, 0.012), seat(-0.001, 0.001, 0.008, POST), ...holes.map(([x, z]) => drum([x, 0.01, z], [x, 0.05, z], 0.0097, 0))];
  return sculpt(body, { machined, cell: 0.0045, error: 0.0004 });
}

/** In the axes of the ports. */
function castPlenum({ spec }: Sizes, ports: readonly number[], side: number, feed: Feed, ahead: boolean): BufferGeometry {
  const { front, half } = feed;
  const nipple = plenumNipple(feed, ahead);
  const { near, far, low, high, wall } = PLENUM;
  const middle = COOLER.y - 0.004;
  const mount = ahead
    ? { flange: box([0.014, 0.084, 0.084], 0.004, [front * (half + 0.005), middle, COOLER.z + 0.008]), bore: drum([front * (half - 0.03), middle, COOLER.z + 0.008], [front * (half + 0.05), middle, COOLER.z + 0.008], THROTTLE.radius, 0), face: box([0.1, 0.2, 0.2], 0, [front * (half + 0.062), middle, COOLER.z]) }
    : { flange: box([0.084, 0.084, 0.018], 0.004, [front * (half - 0.05), COOLER.y + 0.006, high + 0.004]), bore: drum([front * (half - 0.05), COOLER.y + 0.006, high - 0.03], [front * (half - 0.05), COOLER.y + 0.006, high + 0.05], THROTTLE.radius, 0), face: box([0.1, 0.1, 0.1], 0, [front * (half - 0.05), COOLER.y + 0.006, high + 0.062]) };
  const sensor = -front * SENSOR * half;
  const ribs = ports.slice(1).map((port, i) => (port + ports[i]) / 2);
  const body = carve(0,
    join(0.006,
      box([2 * half, far - near, high - low], 0.012, [0, (near + far) / 2, COOLER.z]),
      box([2 * half - 0.004, 0.012, high - low + 0.014], 0.003, [0, far - 0.005, COOLER.z]),
      moved(drum([0, 0, -0.012], [0, 0, 0], 0.0068, 0.001), nipple), mount.flange, drum([sensor, COOLER.y, high - 0.004], [sensor, COOLER.y, high + 0.0045], 0.0135, 0.001), drum([sensor + front * 0.022, COOLER.y, high - 0.004], [sensor + front * 0.022, COOLER.y, high + 0.0045], 0.007, 0.001),
      ...ribs.map((x) => bar([x, near + 0.004, high - 0.001], [x, far - 0.008, high - 0.001], 0.003)), ...ribs.map((x) => bar([x, near + 0.004, low + 0.001], [x, far - 0.008, low + 0.001], 0.003))),
    // The room for the cooler, open to the outside.
    box([2 * half - 2 * wall - 0.004, 0.2, high - low - 2 * wall - 0.004], 0.006, [0, near + wall + 0.1, COOLER.z]),
    ...ports.map((port) => drum([port, near - 0.02, -0.0125], [port, near + 0.03, -0.0125], 0.235 * spec.bore + 0.0035, 0)), box([2, 0.1, 1], 0, [0, far + 0.05, 0]), mount.bore, mount.face,
    drum([sensor, COOLER.y, high - 0.03], [sensor, COOLER.y, high + 0.02], 0.0058, 0), box([0.07, 0.04, 0.04], 0, [sensor + front * 0.01, COOLER.y, high + 0.0245]));
  const machined = [box([2, 0.003, 1], 0, [0, far, 0]), grown(mount.face, 0.001), grown(mount.bore, 0.001), drum([sensor, COOLER.y, high + 0.003], [sensor, COOLER.y, high + 0.006], 0.013, 0)];
  const plenum = new Solid().put(sculpt(body, { machined, cell: 0.0046, error: 0.0004 }));
  plenum.add(turned(BARB, 12), FINISH.zinc, nipple);
  const runner = castRunner(spec.bore, side);
  for (const port of ports) plenum.put(runner, place([port, 0, 0]));
  for (const [x, z] of coolerBolts(half)) plenum.add(thread(6), DARK, place([x, far, COOLER.z + z], [-Math.PI / 2, 0, 0]));
  return plenum.add(lettering(`${spec.id} turbo`, 0.011, 0.0008), FINISH.cast, place([front > 0 ? -0.9 * half : 0.4 * half, near + 0.035, high])).build();
}

/** Its plate lies on the plenum at y = 0; fins and tubes reach in. */
function chargeCooler(half: number): BufferGeometry {
  const [long, deep, high] = [2 * half - 0.034, PLENUM.far - PLENUM.near - 0.016, PLENUM.high - PLENUM.low - 0.03];
  const holes = coolerBolts(half).map((at) => circle(0.0033, 12, at));
  const cooler = new Solid()
    .add(cut(coolerPlate(half), COOLER.thick, holes, 0.001), FINISH.milled, place([0, COOLER.thick / 2, 0], [-Math.PI / 2, 0, 0]))
    .add(lettering("water", 0.007, 0.0004), DARK, place([0.33 * half, COOLER.thick, -0.0035], [Math.PI / 2, 0, Math.PI]));
  for (const x of sides) cooler.add(cut(rounded(high, deep, 0.004), 0.004, [], 0.0008), FINISH.milled, place([(x * long) / 2, -deep / 2, 0], [0, Math.PI / 2, 0]));
  const rowsOfTubes = 5;
  for (let i = 0; i < rowsOfTubes; i++) cooler.add(cut(rounded(long, 0.0026, 0.0012), deep - 0.006), FINISH.milled, place([0, -deep / 2, ((i + 0.5) / rowsOfTubes - 0.5) * high], [Math.PI / 2, 0, 0]));
  const fins = Math.round(long / 0.0085);
  const fin = rectangle(high, deep - 0.004);
  for (let i = 1; i < fins; i++) cooler.add(cut(fin, 0.0006), FINISH.steel, place([(i / fins - 0.5) * long, -deep / 2, 0], [0, Math.PI / 2, 0]));
  for (const x of sides) {
    cooler.add(turned([[0.0125, 0], [0.0125, 0.004], [0.0096, 0.006], [0.0096, 0.017], [0.0104, 0.018], [0.0104, 0.0205], [0.0096, 0.0225], [0.0076, 0.0225], [0.0076, 0]], 24), FINISH.anodisedBlue, place([x * 0.62 * half, COOLER.thick, 0], [-Math.PI / 2, 0, 0]));
    // A hose for each nipple, with the coupling where the water of the car is joined on.
    const nipple = place([x * 0.62 * half, COOLER.thick, 0], [-Math.PI / 2, 0, 0]).multiply(place([0, 0, 0], [0, 0, x > 0 ? Math.PI : 0]));
    cooler.add(pipe([[0, 0, 0.007], [0, 0, 0.02], [0.004, 0, 0.032], [0.016, 0, 0.0385], [0.036, 0, 0.0385]], 0.0118, 16, 14), SILICONE, nipple)
      .add(tube(0.0128, 0.0118, 0.0095, 0.0165, 22), FINISH.steel, nipple)
      .add(quickCoupling().scale(1.55, 1.55, 1.2), FINISH.anodisedRed, nipple.clone().multiply(place([0.032, 0, 0.0385], [0, Math.PI / 2, 0])));
  }
  return cooler.build();
}

/** z runs from the plenum to the hose; the shaft lies along x. */
function singleThrottle(): BufferGeometry {
  const { radius, long, shaft, bolt: at } = THROTTLE;
  const corners = sides.flatMap((x) => sides.map((y): Point => [x * at, y * at]));
  const body = carve(0,
    join(0.004, box([0.084, 0.084, 0.01], 0.003, [0, 0, 0.005]), drum([0, 0, 0], [0, 0, long], radius + 0.0052, 0.001), ...corners.map(([x, y]) => drum([x, y, 0], [x, y, long - 0.002], 0.0066, 0.001)),
      drum([-THROTTLE.near, 0, shaft], [THROTTLE.far, 0, shaft], 0.0125, 0.001)),
    drum([0, 0, -0.1], [0, 0, long - 0.006], radius, 0), drum([0, 0, 0], [0, 0, 0.2], CHARGE - 0.002, 0), drum([-0.1, 0, shaft], [0.1, 0, shaft], 0.0047, 0), box([0.3, 0.3, 0.1], 0, [0, 0, -0.05]),
    ...corners.map(([x, y]) => drum([x, y, -0.1], [x, y, 0.1], 0.0033, 0)), ...corners.map(([x, y]) => box([0.018, 0.018, 0.1], 0, [x + Math.sign(x) * 0.0025, y + Math.sign(y) * 0.0025, long + 0.048])));
  const machined = [box([0.2, 0.2, 0.002], 0), drum([0, 0, -0.1], [0, 0, long - 0.002], radius + 0.001, 0), drum([0, 0, long - 0.002], [0, 0, long + 0.002], 0.05, 0), ...[-THROTTLE.near, THROTTLE.far].map((x) => box([0.002, 0.05, 0.05], 0, [x, 0, shaft])), ...corners.map(([x, y]) => box([0.018, 0.018, 0.002], 0, [x, y, long - 0.002]))];
  const lip_ = CHARGE + 0.0018;
  const spigot: Point[] = [[CHARGE + 0.002, long], [CHARGE, long + 0.002], [CHARGE, long + 0.023], [lip_, long + 0.025], [lip_, long + 0.027], [CHARGE, long + 0.03], [CHARGE - 0.002, long + 0.03], [CHARGE - 0.002, long - 0.002]];
  return new Solid().put(sculpt(body, { machined, cell: 0.0025, error: 0.0004 })).add(turned(spigot, 40), FINISH.turned).build();
}

/** The way from the compressors to one throttle: a line of points per compressor, the first one going all the way. */
function chargeWay(turbos: readonly Turbo[], throttle: Matrix4, vee: boolean): { lines: Vector3[][]; valve: Matrix4 } {
  const starts = turbos.map(({ at: [x, y, z], hand, compressor }) => {
    const mouth = SECTION.put([y, z, x], [0, 0, compressor]).multiply(place(mouthOf(COMPRESSOR, -hand)));
    const way = new Vector3(0, 1, 0).transformDirection(mouth);
    return { at: new Vector3(0, 0.004, 0).applyMatrix4(mouth), way };
  });
  const end = new Vector3(0, 0, THROTTLE.long + 0.03 + 0.004).applyMatrix4(throttle);
  const [{ at: first, way }] = starts;
  const hand = Math.sign(first.y);
  const corners = vee
    ? [first.clone().addScaledVector(way, 0.075), new Vector3(0.3, first.y + hand * 0.085, first.z + 0.03), new Vector3(0.3, end.y + hand * 0.012, 0.22), end.clone().setX(0.3)]
    : [first.clone().addScaledVector(way, 0.13), new Vector3(first.x, 0.2, 0.492), new Vector3(end.x, -0.1, 0.492), end.clone().setZ(0.485)];
  const main = bends([first, ...corners, end], 0.055);
  const lines = [main];
  if (starts[1]) {
    const { at, way: up } = starts[1];
    const joint = corners[0].clone().lerp(corners[1], 0.42);
    lines.push(bends([at, at.clone().addScaledVector(up, 0.16), new Vector3(first.x - 0.12, joint.y + 0.004, joint.z - 0.022), joint], 0.055));
  }
  const place_ = Math.round(main.length * (vee ? 0.4 : 0.52));
  const [at, along] = [main[place_], main[place_ + 1].clone().sub(main[place_]).normalize()];
  const out = vee ? new Vector3(0.75, 0, 0.66) : new Vector3(0.6, 0, 0.8);
  out.addScaledVector(along, -out.dot(along)).normalize();
  // Its nipple looks away from the engine in a vee and to the rear on a straight engine, so the hose stays clear of the pipe.
  const aside = vee ? new Vector3(0, hand, 0) : REARWARD.clone();
  aside.addScaledVector(out, -aside.dot(out)).normalize();
  return { lines, valve: new Matrix4().makeBasis(aside, new Vector3().crossVectors(out, aside), out).setPosition(at.clone().addScaledVector(out, CHARGE + 0.012)) };
}

/** Straight pieces with bends of one radius between them, as a pipe bender makes them. */
function bends(corners: readonly Vector3[], radius: number): Vector3[] {
  const points = [corners[0].clone()];
  corners.slice(1, -1).forEach((corner, i) => {
    const [before, after] = [corners[i].clone().sub(corner), corners[i + 2].clone().sub(corner)];
    const open = before.angleTo(after);
    const cutBack = Math.min(radius / Math.tan(open / 2), 0.49 * before.length(), 0.49 * after.length());
    const [from, to] = [before, after].map((way) => corner.clone().add(way.normalize().multiplyScalar(cutBack)));
    const steps = Math.max(2, Math.round(((Math.PI - open) / Math.PI) * 14));
    // A circle through both ends that touches both straights, as a rational curve.
    const weight = Math.sin(open / 2);
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      const [a, b, c] = [(1 - t) ** 2, 2 * t * (1 - t) * weight, t ** 2];
      points.push(new Vector3().addScaledVector(from, a).addScaledVector(corner, b).addScaledVector(to, c).divideScalar(a + b + c));
    }
  });
  return [...points, corners[corners.length - 1].clone()];
}

function chargePipe(lines: readonly (readonly Vector3[])[], valve: Matrix4): BufferGeometry {
  const body = new Solid();
  for (const line of lines) {
    const curve = new CatmullRomCurve3(line.map((point) => point.clone()), false, "centripetal");
    body.add(new TubeGeometry(curve, 64, CHARGE, 18), FINISH.milled);
    const last = line.length - 1;
    body.add(new TorusGeometry(CHARGE, 0.0013, 6, 26), FINISH.milled, towards(line[0].clone().lerp(line[1], Math.min(1, 0.004 / line[0].distanceTo(line[1]))), line[1].clone().sub(line[0])));
    if (line === lines[0]) body.add(new TorusGeometry(CHARGE, 0.0013, 6, 26), FINISH.milled, towards(line[last].clone().lerp(line[last - 1], Math.min(1, 0.004 / line[last].distanceTo(line[last - 1]))), line[last].clone().sub(line[last - 1])));
    for (const share of [0.2, 0.5, 0.78]) body.add(bead(CHARGE), WELD, towards(curve.getPointAt(share), curve.getTangentAt(share)));
    if (line !== lines[0]) body.add(bead(CHARGE + 0.004), WELD, towards(line[last].clone().lerp(line[last - 1], Math.min(1, 0.03 / line[last].distanceTo(line[last - 1]))), line[last].clone().sub(line[last - 1])));
  }
  return body
    .add(turned([[0.0155, -0.022], [0.0155, -0.004], [0.022, -0.004], [0.022, 0]], 28), FINISH.milled, valve)
    .add(bead(0.0155), WELD, valve.clone().multiply(place([0, 0, -0.0095])))
    .build();
}

/** Around a joint at z = 0. */
const chargeHose = () => solid(turned([[CHARGE + 0.0005, -0.026], [CHARGE + 0.0045, -0.026], [CHARGE + 0.0048, -0.0255], [CHARGE + 0.0036, -0.024], [CHARGE + 0.0036, -0.006], [CHARGE + 0.0062, 0], [CHARGE + 0.0036, 0.006], [CHARGE + 0.0036, 0.024], [CHARGE + 0.0048, 0.0255], [CHARGE + 0.0045, 0.026], [CHARGE + 0.0005, 0.026]], 32), SILICONE);

function hoseClamp(radius: number): BufferGeometry {
  const clamp = new Solid().add(tube(radius + 0.001, radius, -0.0065, 0.0065, 36), FINISH.turned);
  for (const y of sides) clamp.add(rod(0.0042, -0.0065, 0.0065, 12), FINISH.steel, place([radius + 0.0062, y * 0.0085, 0])).add(cut(rounded(0.009, 0.0036, 0.001), 0.012), FINISH.steel, place([radius + 0.0028, y * 0.0105, 0]));
  return clamp
    .put(bolt(5, 34, "hex", FINISH.steel), place([radius + 0.0062, 0.0127, 0], [-Math.PI / 2, 0, 0]))
    .put(nut(5, FINISH.steel), place([radius + 0.0062, -0.0127, 0], [Math.PI / 2, 0, 0]))
    .build();
}

/** Clamped to a pipe stub at z = 0. */
const VALVE_NIPPLE = place([0.0245, 0, 0.0405], [0, Math.PI / 2, 0]);
/** On the plenum, in the axes of its ports. */
const plenumNipple = ({ front, half }: Feed, vee: boolean) => place([front * (half - (vee ? 0.06 : 0.18)), COOLER.y + 0.02, PLENUM.high + 0.006]);
function blowOffValve(): BufferGeometry {
  const valve = new Solid()
    .add(turned([[0.0155, 0], [0.022, 0], [0.022, 0.004], [0.0185, 0.0055], [0.0185, 0.012], [0.0245, 0.0145], [0.0245, 0.0365], [0.0232, 0.0375]], 36), FINISH.anodisedRed)
    .add(turned([[0.0245, 0.0375], [0.0262, 0.0385], [0.0262, 0.0425], [0.0245, 0.0435], [0.0215, 0.0475], [0.0062, 0.0495], [0.0062, 0.0545], [0.004, 0.0555], [0, 0.0555]], 36), FINISH.anodisedBlue)
    .add(tube(0.0236, 0.0216, -0.0038, 0.0038, 30), FINISH.steel);
  for (let i = 0; i < 6; i++) {
    const turn = place([0, 0, 0], [0, 0, (i * Math.PI) / 3]);
    valve.add(cut(rounded(0.013, 0.0085, 0.004), 0.0006), DARK, turn.clone().multiply(place([0.0244, 0, 0.0245], [Math.PI / 2, Math.PI / 2, 0])));
    valve.put(screw(4, 8), turn.clone().multiply(place([0.0225, 0.0045, 0.0445])));
  }
  return valve
    .add(turned(BARB, 12), FINISH.zinc, VALVE_NIPPLE)
    .build();
}

/** Slipped over the compressor; its other end looks along x. */
const ELBOW = { start: 0.012, turn: 0.044, end: 0.016 };

function inletElbow(): BufferGeometry {
  const { start, turn, end } = ELBOW;
  const way = [new Vector3(0, 0, -0.018), new Vector3(0, 0, start), ...Array.from({ length: 9 }, (_, i) => {
    const angle = ((i + 1) / 10) * (Math.PI / 2);
    return new Vector3(turn * (1 - Math.cos(angle)), 0, start + turn * Math.sin(angle));
  }), new Vector3(turn, 0, start + turn), new Vector3(turn + end, 0, start + turn)];
  const curve = new CatmullRomCurve3(way, false, "centripetal");
  const elbow = new Solid().add(new TubeGeometry(curve, 30, 0.0365, 26), SILICONE);
  for (const share of [0, 0.3, 0.42, 0.54, 0.66, 0.78, 1]) elbow.add(new TorusGeometry(0.0366, 0.0013, 5, 28), SILICONE, towards(curve.getPointAt(share), curve.getTangentAt(share)));
  return elbow.build();
}

/** Its neck begins at z = 0. */
function coneFilter(): BufferGeometry {
  const [low, high] = [0.024, 0.116];
  const pleats = 44;
  const outline = (radius: number, deep: number) => Array.from({ length: 2 * pleats }, (_, i): Point => {
    const angle = (Math.PI * i) / pleats;
    return [(radius - (i % 2 ? deep : 0)) * Math.cos(angle), (radius - (i % 2 ? deep : 0)) * Math.sin(angle)];
  });
  const cone = cut(outline(0.05, 0.007), high - low);
  const at = cone.getAttribute("position");
  for (let i = 0; i < at.count; i++) {
    const narrow = 1 - 0.2 * (at.getZ(i) / (high - low) + 0.5);
    at.setXY(i, at.getX(i) * narrow, at.getY(i) * narrow);
  }
  cone.computeVertexNormals();
  return new Solid()
    .add(turned([[0.0325, -0.018], [0.0385, -0.018], [0.039, -0.016], [0.0385, 0.006], [0.047, 0.012], [0.052, 0.014], [0.053, 0.017], [0.053, 0.025], [0.051, 0.027], [0.03, 0.027]], 40), FINISH.rubber)
    .add(cone, PAPER, place([0, 0, (low + high) / 2]))
    .add(turned([[0.037, 0.112], [0.0425, 0.112], [0.043, 0.115], [0.042, 0.121], [0.036, 0.124], [0.034, 0.121], [0, 0.1205]], 40), FINISH.plastic)
    .add(tube(0.0402, 0.0384, -0.0125, -0.0035, 36), FINISH.steel)
    .add(lettering("GT3", 0.012, 0.0006), FINISH.gold, place([-0.0155, -0.006, 0.1205]))
    .build();
}
