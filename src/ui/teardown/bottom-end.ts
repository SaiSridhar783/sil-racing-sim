// The lower half of an engine: block, crankshaft, rods, pistons and the sump.
// Heights called z are measured from the crank axis: up the bore in the axes of a bank, upwards in those of the engine.

import { type BufferGeometry, CircleGeometry, LatheGeometry, Matrix4, PlaneGeometry, RingGeometry, Shape, ShapeGeometry, Vector2, Vector3 } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { type Cylinder, litres, ROD_WIDTH, slider } from "./engines.ts";
import { hull } from "./loops.ts";
import { CAR, type Part, type Place, SECTION } from "./part.ts";
import { bar, box, carve, drum, extrusion, type Field, grown, hose, join, meet, moved, sculpt, spun } from "./sculpt.ts";
import { block, bolt, circle, cut, FINISH, type Finish, lettering, nut, pipe, place, type Point, rounded, Solid, solid, type Spot, tube, turned } from "./shapes.ts";
import { acrossCrank, arc, type Bank, HEAD, type Sizes, turning } from "./sizes.ts";

const DEGREE = Math.PI / 180;
const sides = [1, -1] as const;

/** The gearbox is bolted to the rear face of the block: M10, angles in degrees seen from the front, 0 = left. */
export const BELL = { radius: 0.152, bolts: [-14, 14, 42, 74, 106, 138, 166, 194], dowels: [28, 152], edge: 0.166 };
/** Both ends of the crankshaft: the nose stands in front of the front face, the flange for the flywheel behind the rear face. */
/** Seat of the starter on the flange, `out` in front of the rear face: its shaft and its two bolts beside the crank. */
export function starterSeat({ spec }: Sizes) {
  const [angle, ears] = spec.banks[0] === 90 ? [62, [158, 33]] : [-20, [60, -65]];
  const at = polar(0.1333, angle);
  return { out: 0.0225, at, ears: ears.map((turn): Point => polar(0.038, turn).map((v, axis) => v + at[axis]) as unknown as Point) };
}
/** Where the crank sensor looks through the flange at the ring gear: how far from the crank, and in which direction. */
export const crankSensorSeat = ({ spec }: Sizes) => ({ radius: 0.1185, angle: spec.banks[0] === 90 ? 124 : 187, screw: 0.0195 });
export const CRANK_ENDS = {
  nose: { length: 0.068, radius: 0.017 },
  flange: { length: 0.012, radius: 0.0445, circle: 0.034, bolts: 8, pilot: 0.0125 },
};

/** Thickness of a cylinder liner. */
const LINER = 0.004;
/** Water around the bores: distance from the bore to the middle of the gap, and its width. */
const WATER = { from: 0.0105, wide: 0.007 };
/** Main bearing caps: half their width, distance of the studs from the middle, seat of the nuts. */
const CAP = { half: 0.055, stud: 0.043, seat: -0.04 };
/** The two halves of a flat engine are held together above and below every main bearing. */
const TIE = { up: 0.044, seat: 0.056 };
/** Upper edge of every ring below the crown, the heights of the rings and the lower end of the belt that carries them. */
const RINGS = { top: 0.0056, second: 0.0096, oil: 0.0141, height: 0.0012, oilHeight: 0.0022, belt: 0.0178, depth: 0.0036 };
/** The dry sump, measured from its gasket. A flat engine hangs lower, so its sump has to be shallower to keep off the road. */
const SUMP = { floor: -0.0605, foot: -0.0665, wall: 0.0065, tube: -0.0505, shallow: 0.01 };
export function sumpOf({ spec }: Sizes) {
  const up = spec.banks[0] === 90 ? SUMP.shallow : 0;
  return { floor: SUMP.floor + up, foot: SUMP.foot + up, tube: SUMP.tube + up };
}
/** Middle of a scavenge pick-up across the car, and its two screws along the crank. */
const PICKUP = { y: -0.012, screw: 0.033 };

const DARK: Finish = { colour: "#08080a", metal: 0, rough: 0.95, skin: "plain" };
const FORGED: Finish = { colour: "#b9bcc0", metal: 1, rough: 0.38, skin: "plain" };
const COATED: Finish = { colour: "#33353a", metal: 0.2, rough: 0.6, skin: "plain" };
const OVERLAY: Finish = { colour: "#a59a8c", metal: 1, rough: 0.3, skin: "turned" };
const TUNGSTEN: Finish = { colour: "#6d7076", metal: 1, rough: 0.3, skin: "turned" };
const SHEET: Finish = { colour: "#8d9196", metal: 1, rough: 0.32, skin: "plain" };
const SEAL: Finish = { ...FINISH.rubber, colour: "#5a2f1c" };

const mm = (metres: number) => (metres * 1000).toFixed(1).replace(/\.0$/, "");
const polar = (radius: number, angle: number): Point => [radius * Math.cos(angle * DEGREE), radius * Math.sin(angle * DEGREE)];
/** A threaded or drilled hole seen from above: too small for a casting. */
export const thread = (size: number, corners = 12) => new CircleGeometry(size / 2000, corners).translate(0, 0, 0.0003);
/** The rest of such a hole: a closed skin around the air, seen from inside. Without it a cut would show the bolt in solid metal. */
const drilled = (size: number, deep: number) => mergeGeometries([
  turned([[size / 2000, 0], [size / 2000, -deep]], 8), new CircleGeometry(size / 2000, 8).translate(0, 0, -deep), new CircleGeometry(size / 2000, 8).rotateX(Math.PI),
]);
const STUD_HOLE = { radius: 0.0055, thread: { ...FINISH.steel, colour: "#6f7377", rough: 0.45, pitch: 0.0015 } };
/** The thread in a hole that is large enough to be cast, from its mouth down. */
const tapped = (from: number, deep: number) => turned([[STUD_HOLE.radius - 0.0003, -from], [STUD_HOLE.radius - 0.0003, -deep]], 16);
/** The bright rim of such a hole. */
const rim = (size: number) => turned([[size / 2000 + 0.001, 0.0002], [size / 2000, 0.0002]], 16);
/** A piece of a ring around z, between two angles in degrees. */
function ringPart(outer: number, inner: number, wide: number, from: number, to: number, steps: number): BufferGeometry {
  const corners = [[inner, -1], [outer, -1], [outer, 1], [inner, 1], [inner, -1]].map(([radius, end]) => new Vector2(radius, (end * wide) / 2));
  const walls = corners.slice(1).map((end, i) => new LatheGeometry([corners[i], end], steps, (from + 90) * DEGREE, (to - from) * DEGREE).rotateX(Math.PI / 2));
  const ends = [from, to].map((angle, i) => {
    const [x, y] = polar(1, angle);
    const way = 2 * i - 1;
    const axes = new Matrix4().makeBasis(new Vector3(x, y, 0), new Vector3(0, 0, -way), new Vector3(-way * y, way * x, 0));
    return new PlaneGeometry(outer - inner, wide).applyMatrix4(axes.setPosition((x * (outer + inner)) / 2, (y * (outer + inner)) / 2, 0));
  });
  return mergeGeometries([...walls, ...ends]);
}
/** Brings z to x, for things that lie along the crank. */
const ALONG = new Matrix4().makeRotationY(Math.PI / 2);
/** Outlines of (y, z), with the thickness along x. */
const ACROSS = SECTION.put([0, 0, 0]);
const FLIPPED: Spot = [Math.PI, 0, 0];
const REARWARD: Spot = [0, Math.PI, 0];
const down = (away: number, aside = 0) => new Vector3(0, aside, -away);

/** The bright ring that a cutter leaves around a hole. */
const seat = (outer: number, hole: number) => turned([[outer, 0.0002], [hole, 0.0002]], 28);

/** Each stroke of a text, drawn with blunt ends: twenty corners around each of them are too many for letters this small. */
function strokes(text: string, height: number, made: (outline: Point[]) => BufferGeometry): BufferGeometry {
  const corners = lettering(text, height).getAttribute("position");
  const [size, wide] = [lettering("-", height).getAttribute("position").count, height / 13];
  return mergeGeometries(Array.from({ length: corners.count / size }, (_, stroke) => {
    const points = Array.from({ length: size }, (_, i): Point => [corners.getX(stroke * size + i), corners.getY(stroke * size + i)]);
    const [x, y] = [0, 1].map((axis) => (Math.min(...points.map((point) => point[axis])) + Math.max(...points.map((point) => point[axis]))) / 2);
    const [tipX, tipY] = points.reduce((far, next) => (Math.hypot(next[0] - x, next[1] - y) > Math.hypot(far[0] - x, far[1] - y) ? next : far));
    const [end, side] = [Math.hypot(tipX - x, tipY - y), Math.hypot(tipX - x, tipY - y) - 0.6 * wide];
    return made([[end, 0], [side, wide], [-side, wide], [-end, 0], [-side, -wide], [side, -wide]]).applyMatrix4(place([x, y, 0], [0, 0, Math.atan2(tipY - y, tipX - x)]));
  }));
}
/** Letters without sides, for those that are printed on or stamped into a surface. */
export const stamped = (text: string, height: number) =>
  strokes(text, height, (outline) => new ShapeGeometry(new Shape(outline.map(([x, y]) => new Vector2(x, y)))).translate(0, 0, 0.0002));
const raised = (text: string, height: number, proud: number) => strokes(text, height, (outline) => cut(outline, 2 * proud));

/** What the parts of the crank drive have to agree on. */
interface Drive {
  /** Two crankcase halves instead of a block with caps. */
  flat: boolean;
  /** Distance between two crank throws. */
  spacing: number;
  pinWidth: number;
  /** Along the crank: a web, a main journal, the wall that carries it. */
  web: number;
  main: number;
  wall: number;
  mainRadius: number;
  pinRadius: number;
  wristRadius: number;
  /** Middles of the main bearings, front to back. */
  mains: readonly number[];
  /** Radius of the counterweights, and of everything the rods sweep. */
  weight: number;
  sweep: number;
  /** Lower end of the cylinders. Where the rods swing wide it lies above the skirt. */
  foot: number;
  /** Length of a rod bolt in millimetres. */
  rodBolt: number;
  /** Corners of a round part. Twelve cylinders have three times the parts of four, so each gets fewer. */
  smooth: number;
  /** Of the forgings that are repeated at every cylinder: size of their details, and how far a point may be off. */
  grain: number;
  slack: number;
}

function driveOf({ spec, layout, scale: q, skirt }: Sizes): Drive {
  const { throws } = layout;
  const spacing = Math.abs(throws[1].x - throws[0].x);
  const pinWidth = throws[0].rods * ROD_WIDTH + 0.002;
  const room = spacing - pinWidth;
  const main = Math.min(0.0285, 0.5 * room);
  const many = spec.firing.length > 8;
  const flat = spec.banks[0] === 90;
  // How far along the crank the rods reach that swing under a cylinder.
  const beside = 0.0105 + (throws[0].rods - 1) * ROD_WIDTH;
  const sweep = spec.stroke / 2 + Math.hypot(0.036 * q + 0.0087, 0.014 * q + 0.0068);
  return {
    flat, spacing, pinWidth, main, web: (room - main) / 2, wall: main - 0.0048,
    mainRadius: 0.029 * q, pinRadius: 0.0255 * q, wristRadius: 0.0105 * q,
    mains: [...throws.map(({ x }) => x + spacing / 2), throws[throws.length - 1].x - spacing / 2],
    weight: Math.min(spec.stroke / 2 + 0.032, skirt - (flat ? 0.006 : 0.003)), sweep,
    foot: Math.max(skirt, Math.sqrt((sweep + 0.0015) ** 2 - (spec.bore / 2) ** 2 + beside ** 2)),
    rodBolt: 5 * Math.floor(8.9 * q), smooth: many ? 24 : 32, grain: many ? 0.003 : 0.0025, slack: many ? 0.0004 : 0.0003,
  };
}

/** Outline of the crankcase seen from the front, in y and z, with room for the rods; it may reach further down than the crankcase itself. */
function crankcase({ banks, width, skirt, rail }: Sizes, sweep: number, further = 0): Point[] {
  const corners = [rail.z, rail.z - further].flatMap((z): Point[] => [[rail.y, z], [-rail.y, z]]);
  for (const { frame } of banks) for (const side of sides) {
    const { y, z } = frame.way(0, side * (width / 2 - 0.012), skirt + 0.022);
    corners.push([y, z]);
  }
  return hull([...corners, ...arc(sweep, -20, 200, 22)]);
}

/** Where an outline ends: its largest y at a height, or its largest z at a distance `aside` from the middle. */
function edge(outline: readonly Point[], at: number, aside = false): number {
  const [along, across] = aside ? [0, 1] : [1, 0];
  return Math.max(...outline.flatMap((a, i) => {
    const b = outline[(i + 1) % outline.length];
    const share = (at - a[along]) / (b[along] - a[along]);
    return share >= 0 && share <= 1 ? [a[across] + (b[across] - a[across]) * share] : [];
  }));
}

/** Places that the castings share with the parts bolted to them. */
function fittings(sizes: Sizes, drive: Drive) {
  const { spec, banks, layout, length, width, rail, skirt, deck } = sizes;
  const { flat, spacing, wall } = drive;
  const { throws } = layout;
  const outline = crankcase(sizes, drive.sweep + 0.01);
  const straight = banks.length === 1;
  const lean = Math.abs(spec.banks[0]) * DEGREE;
  const valley = straight ? 0 : Math.max(edge(outline, 0, true), (spec.bore / 2 + 0.013) / Math.sin(lean));
  const across = rail.y + 0.004;
  const long = length / 2 - 0.006;
  const count = Math.round((2 * long) / 0.054);
  const ends = flat ? [0.03, -0.03, 0.068, -0.068] : [0, rail.y - 0.028, 0.028 - rail.y];
  const middle = throws.reduce((best, { x }) => (Math.abs(x) < Math.abs(best) - 1e-9 ? x : best), Infinity);
  return {
    outline, valley,
    /** How deep the carrier of the rear seal lies in the block. A straight engine has less room behind its last bearing. */
    carrier: straight ? 0.0055 : 0.0085,
    /** Seats of the bolts that hold the main caps from the side. */
    cross: { y: Math.max(edge(outline, -0.03) + 0.007, rail.y + 0.004), z: -0.03 },
    /** The main oil passage runs through the valley of a vee, along the side of a straight engine and over the crank of a flat one. */
    gallery: straight ? { y: edge(outline, 0.03) + 0.001, z: 0.03, turn: -Math.PI / 2, reach: 0.0135 }
      : flat ? { y: 0.05, z: edge(outline, 0.05, true) - 0.002, turn: 0, reach: 0.0135 } : { y: 0, z: valley, turn: 0, reach: 0.015 },
    plugs: [0.3, -0.1].map((share) => share * length),
    /** Oil jets sit beside every bore on its outer side, away from the rod that shares the crank pin. In a flat engine, whose rods
     *  need that room, they are pressed into the walls beside the crankshaft. */
    jets: flat ? [] : banks.flatMap((bank, index) => bank.cylinders.map((cylinder) => {
      const pin = throws.reduce((best, { x }) => (Math.abs(x - cylinder.x) < Math.abs(best - cylinder.x) ? x : best), Infinity);
      const offset = cylinder.x - pin;
      const x = cylinder.x + (offset < 0 ? -1 : 1) * Math.min(0.025, spacing / 2 - wall / 2 - 0.0085 - Math.abs(offset));
      return { bank, index, at: [bank.side * x, -(spec.bore / 2 + 0.0085), skirt] as Spot };
    })),
    knock: { up: skirt + 0.66 * (deck - skirt), face: width / 2 - 0.001 },
    /** Between which cylinders the knock sensors sit. */
    listening: ({ gaps }: Bank) => (straight ? [gaps[1], gaps[gaps.length - 2]] : [gaps[Math.floor(gaps.length / 2)]]),
    core: { up: skirt + 0.36 * (deck - skirt), face: spec.bore / 2 + 0.0185 },
    /** Holes for the engine mounts. The upper one is missing where the cylinders lie low. */
    mounts: flat ? [] : sides.flatMap((side) => ([[0.028, -0.031], [-0.028, -0.031], [0, 0.005]] as const).slice(0, spec.banks[0] > 50 ? 2 : 3).map(([x, z]): Spot => [middle + x, side * (rail.y + 0.012), z])),
    /** Sump bolts keep clear of the seam of the crankcase, of the caps and of the seal carrier. */
    rim: [
      ...sides.flatMap((side) => Array.from({ length: count + 1 }, (_, i): Point => [(i / count - 0.5) * 2 * long, side * across])),
      ...sides.flatMap((end) => ends.map((y): Point => [end * long, y])),
    ],
  };
}
type Fittings = ReturnType<typeof fittings>;

export function bottomEnd(sizes: Sizes): Part[] {
  const drive = driveOf(sizes);
  const fit = fittings(sizes, drive);
  return [
    ...blockParts(sizes, drive, fit),
    ...(drive.flat ? caseBolts(sizes, drive, fit) : mainCaps(sizes, drive, fit)),
    ...crankParts(sizes, drive),
    ...rodsAndPistons(sizes, drive),
    ...sumpParts(sizes, drive, fit),
  ];
}

/** How far the halves of a flat engine move apart. Whatever is bolted to one of them goes along. */
const SPREAD = 0.07;

// Block

function blockParts(sizes: Sizes, drive: Drive, fit: Fittings): Part[] {
  const { spec: { bore, stroke }, spec, banks, deck, rail, back } = sizes;
  const { flat, smooth, foot } = drive;
  const { gallery, core } = fit;
  const group = "Block";
  const spread = flat ? SPREAD : 0;
  const names = flat ? ["Crankcase half, left", "Crankcase half, right"] : ["Cylinder block"];
  const carrier = carrierBolts(rail.z);

  const onGallery = (out: number, away: number): Place[] => fit.plugs.map((x) => {
    const at = CAR.put([x, gallery.y, gallery.z], [gallery.turn, 0, 0]).multiply(place([0, 0, gallery.reach + out]));
    return { at, away: new Vector3(0, 0, 1).transformDirection(at).multiplyScalar(away).add(new Vector3(0, spread, 0)) };
  });
  const jet = { group, name: "Piston oil jet", inside: true, job: "Sprays oil at the underside of the piston, which would otherwise soften on a long flat-out straight." };
  const pressed = banks.flatMap(({ frame, side, cylinders }) => cylinders.map(({ x }): Place => ({
    at: frame.put([side * x + drive.spacing / 2 - drive.wall / 2, 0.034, 0.0675], [0, -Math.PI / 2, 0]), away: frame.way(-0.013, 0, spread - 0.05),
  })));
  const jets = (away: number, out = 0): Place[] => fit.jets.map(({ bank, at }) => ({
    at: bank.frame.put(at, FLIPPED).multiply(place([0, 0, out], [0, 0, Math.PI])), away: down(away),
  }));
  const behind = (away: number, x: number): Place[] => [{ at: SECTION.put([0, 0, back + x]), away: new Vector3(-away, 0, 0) }];

  return [
    ...names.map((name, index): Part => ({
      group, name, spec: `Cast aluminium, ${litres(spec).toFixed(1)} litres, ${mm(bore)} mm bores`, casing: true,
      job: flat ? "Two halves meet on the plane of the crankshaft. Each carries three cylinders and one side of every main bearing."
        : "Carries the crankshaft and guides the pistons. Coolant runs around the bores, oil through drillings in its walls.",
      shape: () => castBlock(sizes, drive, fit, flat ? index : null), places: [{ at: CAR.put([0, 0, 0]), away: banks[index].frame.way(0, 0, spread) }],
    })),
    {
      group, name: "Cylinder liner", spec: `Coated steel, ${Math.round((deck - foot) * 1000)} mm long`, job: "The wall the piston rings slide on. Fine crossed scratches in it hold the oil.", casing: true,
      shape: () => cylinderLiner(bore, foot, deck, 1.75 * smooth),
      places: banks.flatMap(({ frame, side, cylinders }) => cylinders.map(({ x }) => ({ at: frame.put([side * x, 0, 0]), away: frame.way(0, 0, flat ? 0.09 + spread : stroke + 0.07) }))),
    },
    {
      group, name: "Core plug", spec: "30 mm brass cup", job: "Closes the hole through which the sand core was shaken out. In hard frost it pops out before the block cracks.",
      shape: () => solid(turned([[0.0151, -0.006], [0.0151, 0], [0.0143, 0.0008], [0.0132, 0], [0.0126, -0.0036], [0, -0.0036]], 28), FINISH.zinc),
      places: banks.flatMap(({ frame, side, cylinders }) => cylinders.map(({ x }) => ({ at: frame.put([side * x, -core.face, core.up], [Math.PI / 2, 0, 0]), away: frame.way(0, -0.05, spread) }))),
    },
    { group, name: "Oil gallery plug", spec: "M16 × 1.5, socket head", job: "Closes the main oil passage. Taken out, it lets a brush through the drilling when the engine is rebuilt.", shape: () => socketPlug(16, 0.012), places: onGallery(0.0015, 0.09) },
    { group, name: "Gallery plug washer", spec: "Copper, 1.5 mm", job: "Soft enough to fill every scratch when the plug is tightened. Used once.", shape: () => solid(tube(0.0118, 0.0081, 0, 0.0015, 28), FINISH.copper), places: onGallery(0, 0.055) },
    ...knockSensors(sizes, fit, spread),
    ...(flat ? [
      { ...jet, spec: "Pressed in, 1.4 mm nozzle", shape: pressedJet, places: pressed },
    ] : [
      { ...jet, spec: "Steel, 1.4 mm nozzle", shape: oilJet, places: jets(0.14) },
      { group, name: "Oil jet banjo bolt", spec: "M6 × 14, hollow", inside: true, job: "Holds the jet and feeds it. A valve in the bolt opens only above 2 bar, so the bearings get oil first.", shape: banjoBolt, places: jets(0.18, 0.005) },
    ]),
    {
      group, name: "Bell housing dowel", spec: "14 mm, hollow", job: "Lines the gearbox up with the crankshaft to a few hundredths of a millimetre.",
      shape: () => solid(turned([[0.0052, 0.011], [0.0052, -0.011], [0.0064, -0.011], [0.007, -0.0095], [0.007, 0.0095], [0.0064, 0.011], [0.0052, 0.011]], 20), FINISH.steel),
      places: BELL.dowels.map((angle) => ({ at: SECTION.put([...polar(BELL.radius, angle), back]), away: new Vector3(-0.05, angle < 90 ? spread : -spread, 0) })),
    },
    { group, name: "Rear seal carrier", spec: "Milled aluminium", job: "Closes the slot through which the crankshaft is taken out, and centres the rear seal.", shape: () => sealCarrier(rail.z, carrier, fit.carrier), places: behind(0.1, 0) },
    { group, name: "Rear crankshaft seal", spec: "91 × 108 × 8 mm", job: "Its lip keeps the oil out of the clutch. If it weeps, the clutch slips and the race is over.", shape: rearSeal, places: behind(0.135, 0.001) },
    { group, name: "Seal carrier bolt", spec: "M6 × 16", job: "Tightened only after the carrier has been centred on the shaft.", shape: () => bolt(6, 16), places: carrier.map(([y, z]) => ({ at: SECTION.put([y, z, back + fit.carrier - 0.0045], REARWARD), away: new Vector3(-0.18, 0, 0) })) },
  ];
}

/** The block as the foundry pours it; bores, deck, bearing seats and flanges are cut afterwards. A flat engine has two halves. */
function castBlock(sizes: Sizes, drive: Drive, fit: Fittings, half: number | null): BufferGeometry {
  const { spec: { bore }, banks: all, deck, skirt, length, width, rail, back } = sizes;
  const { mains, mainRadius, wall, flat, foot } = drive;
  const { outline, gallery, cross, core, knock } = fit;
  const banks = half === null ? all : [all[half]];
  const [bodies, holes, collars, machined]: [Field[], Field[], Field[], Field[]] = [[], [], [], []];

  for (const bank of banks) {
    const { frame, side, cylinders, centre, gaps } = bank;
    const put = (...fields: Field[]) => moved(join(0, ...fields), frame.put([0, 0, 0]));
    const middles = cylinders.map(({ x }) => side * x);
    const [low, high] = [centre - length / 2, centre + length / 2];
    const columns = gaps.flatMap((x) => sides.map((s): Point => [Math.min(Math.max(x, low + 0.0105), high - 0.0105), s * (width / 2 - 0.012)]));
    const cylinder = (radius: number, from: number, to: number, round = 0) => middles.map((x) => drum([x, 0, from], [x, 0, to], radius, round));
    const text = deck - 0.042;
    bodies.push(moved(join(0.012,
      // The water jacket, with the cylinders bulging through it.
      box([length, bore + 0.026, deck - skirt], 0, [centre, 0, (deck + skirt) / 2]),
      ...cylinder(bore / 2 + 0.0195, skirt + 0.004, deck),
      ...columns.map(([x, y]) => bar([x, y, skirt + 0.02], [x, y, deck - 0.012], 0.0092)),
      ...middles.map((x) => drum([x, -bore / 2, core.up], [x, -core.face - 0.001, core.up], 0.0195, 0)),
            ...fit.listening(bank).map((x) => drum([x, width / 2 - 0.03, knock.up], [x, knock.face + 0.001, knock.up], 0.0135, 0)),
      box([0.13, 0.03, 0.04], 0, [centre, -(width / 2 - 0.013), text + 0.007]),
      box([length, width, 0.022], 0, [centre, 0, deck - 0.009])), frame.put([0, 0, 0])));
    collars.push(put(...cylinder(bore / 2 + LINER + 0.006, foot, deck)));
    holes.push(put(
      box([1, 1, 0.1], 0, [0, 0, deck + 0.05]), ...cylinder(bore / 2 + LINER, skirt - 0.003, deck + 0.01),
      ...gaps.flatMap((x) => sides.map((s) => drum([x, s * (width / 2 - 0.012), deck - 0.031], [x, s * (width / 2 - 0.012), deck + 0.01], STUD_HOLE.radius, 0))),
      ...sides.map((s) => box([1, 0.1, 0.03], 0, [0, s * (width / 2 + 0.05), deck - 0.012])),
      ...fit.listening(bank).map((x) => drum([x, knock.face, knock.up], [x, knock.face + 0.02, knock.up], 0.0155, 0)),
      ...middles.map((x) => drum([x, -core.face, core.up], [x, -core.face - 0.1, core.up], 0.021, 0)),
      ...middles.map((x) => drum([x, -core.face - 0.01, core.up], [x, -core.face + 0.008, core.up], 0.0151, 0)),
      box([0.15, 0.1, 0.034], 0, [centre, -width / 2 - 0.05, text])));
    machined.push(put(
      ...cylinder(bore / 2 + LINER + 0.0012, skirt - 0.005, deck + 0.01), box([1, 1, 0.003], 0, [centre, 0, deck]),
      ...sides.map((s) => box([0.003, 1, deck - skirt], 0, [centre + (s * length) / 2, 0, (deck + skirt) / 2 + 0.012]))));
  }

  // The crankcase: a trough with a wall between every two crank throws, open at the bottom.
  const front = length / 2;
  const [long, centre] = [front - back, (front + back) / 2];
  const room = moved(extrusion(crankcase(sizes, drive.sweep + 0.01, 0.05), back, front, 0), ACROSS);
  const bays = mains.slice(1).map((x, i) => box([mains[i] - x - wall, 1, 1], 0, [(mains[i] + x) / 2, 0, 0]));
  // Both ends of a bank are cut flat, down to where the crankcase begins, but the flange for the gearbox stays.
  const ends = banks.flatMap(({ frame, side, centre: middle }) => sides.map((end) => {
    const from = end === side && side * middle > 0.001 ? skirt + 0.012 : skirt + 0.022;
    return moved(box([0.1, width + 0.03, deck + 0.02 - from], 0, [middle + end * (length / 2 + 0.05), 0, (deck + 0.02 + from) / 2]), frame.put([0, 0, 0]));
  }));
  // Seen from the rear, that flange is a wheel around the crankshaft.
  const wheel = hull([...arc(BELL.edge, -16, 196, 40), [rail.y + 0.014, rail.z], [-rail.y - 0.014, rail.z]]);
  const onWheel = (angle: number, x: number, radius = BELL.radius): Spot => [x, ...polar(radius, angle)];
  /** A disc standing on something that looks sideways, between two distances from its face. */
  const beside = ([x, y, z]: Spot, radius: number, from: number, to: number, round = 0) => drum([x, y + Math.sign(y) * from, z], [x, y + Math.sign(y) * to, z], radius, round);
  const flange = (grow: number) => join(0, moved(extrusion(wheel, back - grow, back + 0.014, 0), ACROSS), ...BELL.bolts.map((angle) => drum(onWheel(angle, back - grow), onWheel(angle, back + 0.026), 0.0125, 0)));
  const starter = starterSeat(sizes);
  const [ownStarter, ownSensor] = flat ? [all[half!].side < 0, all[half!].side > 0] : [true, true];
  const alongCrank = ([y, z]: Point, radius: number, from: number, to: number) => drum([back + from, y, z], [back + to, y, z], radius, 0);
  const sensor = crankSensorSeat(sizes);
  const [sensorAt, sensorScrew] = [0, sensor.screw].map((out) => polar(sensor.radius + out, sensor.angle));
  const crosses = flat ? [] : mains.flatMap((x) => sides.map((side): Spot => [x, side * cross.y, cross.z]));
  const jets = fit.jets.filter(({ index }) => half === null || index === half).map(({ bank, at: [x, y, z] }) => (radius: number, from: number, to: number) =>
    moved(drum([x, y, z + from], [x, y, z + to], radius, 0), bank.frame.put([0, 0, 0])));
  const upwards = place([0, 0, 0], [gallery.turn, 0, 0]);
  const pads = fit.plugs.map((x) => (radius: number, from: number, to: number, round = 0) =>
    moved(drum([0, 0, from], [0, 0, to], radius, round), CAR.put([x, gallery.y, gallery.z]).multiply(upwards)));
  const ridge = flat ? edge(outline, 0, true) : 0;
  // One bank stands further to the front than the crankcase. The timing case fills the steps.
  const ahead = banks.filter(({ side, centre: middle }) => side * middle > 0.001).map(({ frame }) =>
    moved(box([1, bore + 0.04, deck + 0.088 - skirt], 0, [0, 0, (deck + skirt + 0.112) / 2]), frame.put([0, 0, 0])));
  bodies.push(
    // The front face is as wide as the timing case that is bolted to it.
    moved(extrusion(crankcase(sizes, 0.03), back, front, 0.006), ACROSS), moved(extrusion(outline, back, front - 0.018, 0.004), ACROSS),
    flange(0),
    ...[28, 58, 122, 152].map((angle) => bar(onWheel(angle, back + 0.01, 0.146), onWheel(angle, back + 0.075, 0.095), 0.0055)),
    ...sides.map((side) => box([long, 0.028, 0.02], 0, [centre, side * rail.y, rail.z + 0.007])),
    ...mains.flatMap((x) => sides.map((side) => bar([x, side * (rail.y + 0.002), rail.z + 0.012], [x, side * (edge(outline, 0.02) - 0.001), 0.02], 0.0065))),
    ...crosses.map((spot) => beside(spot, 0.0125, CAP.half - cross.y, 0.001)),
    ...fit.mounts.map((spot) => beside(spot, 0.0125, -0.03, 0.001)),
    bar([back + 0.02, gallery.y, gallery.z], [front - 0.02, gallery.y, gallery.z], 0.0105),
    ...pads.map((pad) => pad(0.0135, 0, gallery.reach + 0.001)),
    ...jets.map((jet) => jet(0.0125, -0.004, 0.022)),
    ...(ownStarter ? [moved(extrusion(hull([...circle(0.0235, 20, starter.at), ...starter.ears.flatMap((at) => circle(0.0115, 14, at))]), back, back + starter.out, 0), ACROSS)] : []),
    ...(ownSensor ? [moved(extrusion(hull([...circle(0.0112, 16, sensorAt), ...circle(0.008, 14, sensorScrew)]), back, back + starter.out, 0), ACROSS)] : []),
  );
  if (flat) bodies.push(box([long - 0.03, 0.03, 0.024], 0.003, [centre, 0, ridge + 0.004]));
  // Ribs across the valley, between the cylinders.
  if (all.length === 2 && !flat) for (const x of mains.slice(1, -1)) bodies.push(box([0.007, 0.11, 0.05], 0.003, [x, 0, fit.valley - 0.017]));

  const [last, reach] = [mains[mains.length - 1] - wall / 2, front + 0.02];
  /** The way out for the crankshaft and its caps. In front of the first cap it only has to let the nose pass. */
  const slot = (more: number, height: number) => {
    const step = mains[0] + wall / 2 + more;
    return join(0, box([step - last, 2 * CAP.half + more, -rail.z + height], 0, [(step + last) / 2, 0, (rail.z - height) / 2]), box([reach - last, 2 * mainRadius + 0.004, 0.2], 0, [(reach + last) / 2, 0, -0.1]));
  };
  const carrier = (grow: number, deep: number) => moved(extrusion(carrierOutline(rail.z, grow), back - 0.1, back + deep, 0), ACROSS);
  holes.push(
    carve(0, meet(grown(room, -0.0075), join(0, ...bays)), ...collars, ...jets.map((jet) => jet(0.0095, 0, 0.03)), ...(ownStarter ? [alongCrank(starter.at, 0.024, 0, 0.071)] : [])),
    ...jets.map((jet) => jet(0.0092, -0.03, 0)),
    carve(0, box([1, 1, 0.1], 0, [0, 0, rail.z - 0.05]), ...(flat ? [] : [box([0.06, 0.1, 0.2], 0, [back, rail.y + 0.0635, rail.z])])),
    // The pinion comes through here and meets the ring gear further in.
    ...(ownStarter ? [alongCrank(starter.at, 0.0168, -0.01, 0.03), moved(extrusion(hull([1, 0.88].flatMap((share) => circle(0.0168, 20, starter.at.map((v) => v * share) as unknown as Point))), back - 0.01, back + 0.0042, 0), ACROSS), alongCrank(starter.at, 0.019, starter.out, 0.0665), ...starter.ears.map((at) => alongCrank(at, 0.0119, starter.out, 0.045))] : []),
    ...(ownSensor ? [alongCrank(sensorAt, 0.0079, -0.01, 0.05), alongCrank(sensorAt, 0.0112, starter.out, 0.045), alongCrank(sensorScrew, 0.008, starter.out, 0.045)] : []),
    box([0.1, 1, 1], 0, [back - 0.05, 0, 0]), carve(0, box([0.1, 1, 1], 0, [front + 0.05, 0, 0]), ...ahead), carve(0, join(0, ...ends), flange(0.001)),
    drum([last, 0, 0], [front + 0.1, 0, 0], mainRadius + 0.002, 0),
    // At the rear the crankshaft comes out downwards, once its seal carrier is off.
    drum([back - 0.1, 0, 0], [last, 0, 0], 0.0505, 0), box([last - back + 0.1, 0.101, 0.2], 0, [(last + back - 0.1) / 2, 0, -0.1]),
    carrier(0.0004, fit.carrier),
    // The last one may not break through the flange.
    ...crosses.map((spot) => beside(spot, Math.min(0.0165, spot[0] - back - 0.0045), 0, 0.03)),
    ...fit.mounts.map((spot) => beside(spot, 0.0165, 0, 0.03)),
    ...pads.map((pad) => pad(0.017, gallery.reach, gallery.reach + 0.03)),
    // The rear wall is thinner between its rim and the seal.
    carve(0, drum([back - 0.1, 0, 0], [back + 0.004, 0, 0], BELL.edge - 0.027, 0), carrier(0.012, 0.1), box([1, 1, 0.1], 0, [0, 0, rail.z - 0.036]),
      ...crosses.filter(([x]) => x < back + 0.0205).map((spot) => beside(spot, 0.016, -0.03, 0.03))),
  );
  if (flat) {
    holes.push(
      ...mains.flatMap((x) => sides.flatMap((up) => sides.map((side) => drum([x, side * TIE.seat, up * TIE.up], [x, side * 0.09, up * TIE.up], 0.0085, 0)))),
      box([1, 0.1, 0.1], 0, [back + 0.514, 0, ridge + 0.066]), ...sides.map((side) => box([long - 0.01, 0.1, 0.03], 0, [centre + 0.02, side * 0.0645, ridge + 0.0205])),
    );
  } else holes.push(slot(0.0004, 0.03), ...mains.flatMap((x) => sides.map((side) => drum([x, side * CAP.stud, -0.01], [x, side * CAP.stud, 0.036], STUD_HOLE.radius, 0))));
  machined.push(
    box([2, 2, 0.003], 0, [0, 0, rail.z]), drum([last, 0, 0], [front + 0.1, 0, 0], mainRadius + 0.0032, 0),
    box([0.003, 2, 2], 0, [front, 0, 0]), box([0.0025, 2, 2], 0, [back, 0, 0]), carrier(0.002, fit.carrier + 0.001),
    flat ? box([2, 0.002, 2], 0) : slot(0.003, 0),
  );
  const poured = carve(0, join(0.01, ...bodies), ...holes);
  const hand = half === null ? 0 : -all[half].side;
  const casting = hand ? meet(poured, box([4, 2, 4], 0, [0, hand, 0])) : poured;
  const block = new Solid().put(sculpt(casting, { machined, cell: 0.008, error: 0.0006 }));
  for (const bank of banks) deckDetails(block, sizes, bank, fit);

  // Threaded holes.
  const mine = (y: number) => hand === 0 || y * hand > 0.004;
  for (const angle of BELL.bolts) {
    const [y, z] = polar(BELL.radius, angle);
    const at = SECTION.put([y, z, back], REARWARD);
    if (mine(y)) block.add(thread(10), DARK, at).add(rim(10), FINISH.milled, at);
  }
  for (const [own, holes, size] of [[ownStarter, starter.ears, 10], [ownSensor, [sensorScrew], 6]] as const) if (own) for (const [y, z] of holes) {
    const at = SECTION.put([y, z, back + starter.out]);
    block.add(thread(size), DARK, at).add(rim(size), FINISH.milled, at).add(drilled(size, 0.018), DARK, at);
  }
  for (const [x, y] of fit.rim) if (mine(y)) block.add(thread(6), DARK, CAR.put([x, y, rail.z], FLIPPED)).add(drilled(6, 0.0115), DARK, CAR.put([x, y, rail.z], FLIPPED));
  for (const [holes, size] of [[fit.mounts, 10], [crosses, 8]] as const) for (const [x, y, z] of holes) {
    const at = CAR.put([x, y, z], [(-Math.sign(y) * Math.PI) / 2, 0, 0]);
    block.add(thread(size), DARK, at).add(seat(0.0118, size / 2000), FINISH.milled, at);
  }
  if (mine(gallery.y)) for (const x of fit.plugs) {
    const at = CAR.put([x, gallery.y, gallery.z]).multiply(upwards).multiply(place([0, 0, gallery.reach]));
    block.add(thread(16), DARK, at).add(seat(0.0128, 0.008), FINISH.milled, at);
  }
  if (!flat) for (const x of mains) for (const y of sides) block.add(tapped(0.002, 0.035), STUD_HOLE.thread, CAR.put([x, y * CAP.stud, 0], FLIPPED));
  for (const [x, y, z] of crosses) block.add(drilled(8.4, cross.y - CAP.half), DARK, CAR.put([x, y, z], [(-Math.sign(y) * Math.PI) / 2, 0, 0]));
  return block.build();
}

/** What is too small to cast on the deck and the outer side of a bank. */
function deckDetails(block: Solid, { spec, deck, width }: Sizes, bank: Bank, { core, knock, listening }: Fittings) {
  const { frame, side, cylinders, centre, gaps } = bank;
  gaps.forEach((x, i) => {
    for (const s of sides) {
      const at = frame.put([x, s * (width / 2 - 0.012), deck]);
      block.add(tapped(0.0025, 0.03), STUD_HOLE.thread, at).add(rim(11), FINISH.turned, at);
      // Oil for the camshafts goes up beside one row of studs and comes back beside the other.
      if (i < gaps.length - 1) block.add(thread(s > 0 ? 4 : 7), DARK, frame.put([x + 0.0135, s * (width / 2 - 0.0065), deck]));
    }
  });
  // The water around the bores comes up here and meets the holes in the head gasket.
  const [inner, outer] = [-1, 1].map((s) => spec.bore / 2 + WATER.from + (s * WATER.wide) / 2);
  const slot = mergeGeometries(sides.map((s) => new RingGeometry(inner, outer, 12, 1, (s * 90 - 27) * DEGREE, 54 * DEGREE)));
  for (const { x } of cylinders) block.add(slot, DARK, frame.put([side * x, 0, deck + 0.0002]));
  for (const x of listening(bank)) {
    const at = frame.put([x, knock.face, knock.up], [-Math.PI / 2, 0, 0]);
    block.add(thread(8), DARK, at).add(seat(0.0128, 0.004), FINISH.milled, at);
  }
  for (const { x } of cylinders) block.add(seat(0.0188, 0.0151), FINISH.milled, frame.put([side * x, -core.face, core.up], [Math.PI / 2, 0, 0]));
  const letters = `${litres(spec).toFixed(1)} ${spec.id.toUpperCase()}`;
  block.add(raised(letters, 0.012, 0.0016), FINISH.cast, frame.put([centre - 0.0056 * letters.length, -width / 2, deck - 0.048], [Math.PI / 2, 0, 0]));
}

function cylinderLiner(bore: number, foot: number, deck: number, around: number): BufferGeometry {
  const [inner, outer] = [bore / 2, bore / 2 + LINER];
  const profile: Point[] = [
    [inner, deck - 0.0008], [inner, foot + 0.001], [inner + 0.0012, foot], [outer, foot],
    [outer, deck], [inner + 0.0008, deck], [inner, deck - 0.0008],
  ];
  const liner = new Solid().add(turned(profile, around), FINISH.turned);
  // Two O-rings keep the water out of the oil.
  for (const z of [0.0133, 0.0198]) liner.add(turned(arc(0.0013, -90, 90, 3, [outer - 0.0006, foot + z]), around), FINISH.rubber);
  return liner.build();
}

/** Its collar stands on z = 0. */
function socketPlug(size: number, long: number): BufferGeometry {
  const d = size / 1000;
  return new Solid()
    .add(cut(circle(0.72 * d, 28), 0.0045, [circle(0.29 * d, 6)], 0.0006), FINISH.steel, place([0, 0, 0.00225]))
    .add(thread(600 * d), DARK)
    .add(turned([[0, -long], [0.44 * d, -long], [0.5 * d, -long + 0.0012], [0.5 * d, 0]], 20), { ...FINISH.steel, pitch: 0.0015 })
    .build();
}

/** A jet is seated on z = 0 and looks to the crankshaft; its nozzle points along y. */
const oilJet = () => new Solid()
  .add(turned([[0.0031, 0.005], [0.0031, 0], [0.0062, 0], [0.0066, 0.0004], [0.0066, 0.0046], [0.0062, 0.005], [0.0031, 0.005]], 20), FINISH.steel)
  .add(pipe([[0, 0.0058, 0.0027], [0, 0.011, 0.003], [0, 0.0165, 0.0028], [0, 0.0198, 0.0014]], 0.0017, 6, 7), FINISH.steel)
  .add(turned([[0.0017, 0], [0.0021, 0.0004], [0.0017, 0.0016], [0, 0.0016]], 10), FINISH.zinc, place([0, 0.0198, 0.0014], [Math.PI * 0.72, 0, 0]))
  .build();

/** Stands on the wall with a nozzle that looks along x. */
const pressedJet = () => new Solid()
  .add(turned([[0.0026, -0.008], [0.0026, 0.0026], [0.002, 0.0034], [0, 0.0034]], 14), FINISH.zinc)
  .add(turned([[0.0011, -0.001], [0.0011, 0.0034], [0.0007, 0.0036], [0, 0.0032]], 10), FINISH.steel, place([0.001, 0, 0.0016], [0, Math.PI / 2, 0]))
  .build();

const banjoBolt = () => new Solid()
  .put(bolt(6, 14, "hex", FINISH.zinc))
  .add(thread(1.8, 8), DARK, place([0.00305, 0, -0.0026], [0, Math.PI / 2, 0]))
  .build();

const carrierOutline = (rail: number, grow: number): Point[] => hull([...arc(0.066 + grow, -10, 190, 24), ...sides.map((side): Point => [side * (0.066 + grow), rail - grow])]);
const carrierBolts = (rail: number): Point[] => [...[25, 65, 115, 155].map((angle) => polar(0.0605, angle)), ...sides.map((side): Point => [side * 0.0595, rail + 0.012])];

/** Seen from the front; its rear face lies at z = 0. */
function sealCarrier(rail: number, bolts: readonly Point[], deep: number): BufferGeometry {
  const carrier = new Solid()
    .add(cut(carrierOutline(rail, 0), 0.0045, [circle(0.054, 48), ...bolts.map((at) => circle(0.0033, 12, at))], 0.0005), FINISH.milled, place([0, 0, deep - 0.0023]))
    .add(turned([[0.054, deep - 0.0001], [0.054, 0], [0.0572, 0], [0.058, 0.0008], [0.058, 0.004]], 48), FINISH.milled);
  for (const angle of [205, 335, 45, 90, 135]) carrier.add(block(0.0085, 0.003, 0.0032, 0.0006), FINISH.milled, place([...polar(0.0608, angle), 0.0026], [0, 0, angle * DEGREE]));
  return carrier.build();
}

const rearSeal = () => new Solid()
  .add(turned([[0.0495, 0.0066], [0.047, 0.0045], [0.0457, 0.0022], [0.0468, 0.0004], [0.0505, 0], [0.0538, 0], [0.0538, 0.007], [0.0495, 0.0066]], 48), SEAL)
  .add(tube(0.0492, 0.048, 0.0002, 0.0014, 48), FINISH.steel)
  .build();

function knockSensors({ banks, length }: Sizes, { listening, knock }: Fittings, spread: number): Part[] {
  const group = "Block";
  const upright = banks.length === 1 || spread > 0;
  const spots = banks.flatMap((bank) => listening(bank).map((x) => ({ bank, x })));
  const on = (out: number, away: number): Place[] => spots.map(({ bank: { frame }, x }) => ({
    at: frame.put([x, knock.face + out, knock.up], [-Math.PI / 2, 0, 0]),
    away: upright ? frame.way(0, away, spread) : frame.way(0, 0.6 * away, 0).add(new Vector3(0, 0, 0.11)),
  }));
  return [
    { group, name: "Knock sensor", spec: "Piezo ring, 5 to 20 kHz", job: "Listens for the ping of fuel that burns too early, so the ECU can delay the spark within one turn.", shape: knockSensor, places: on(0, 0.05) },
    { group, name: "Knock sensor bolt", spec: "M8 × 30, 20 newton metres", job: "Its tightness decides what the sensor hears, so it is set with a torque wrench.", shape: () => bolt(8, 30, "hex", FINISH.zinc), places: on(0.0135, 0.1) },
    ...spots.map(({ bank: { side, centre }, x }, i): Part => ({
      group, name: `Knock sensor lead ${i + 1}`, spec: "Screened pair in a braided sleeve", job: "Two thin wires inside a screen, because the signal is only a few thousandths of a volt.",
      // On a straight engine the first lead has to pass the second sensor.
      shape: () => knockLead(length / 2 + side * (x - centre) - KNOCK_LEAD, side === 1 ? -1 : 1, banks.length === 1 && i === 0 ? 0.024 : 0.002),
      places: [{ at: on(0, 0)[i].at, away: on(0, 0.05)[i].away.add(new Vector3(side * 0.035, 0, 0)) }],
    })),
  ];
}

/** The plug at the end of a lead lies this far in front of the rear face, so that the one of the loom stays clear of the gearbox. */
export const KNOCK_LEAD = 0.055;
/** Where the plug meets the sensor: along x and up. */
const SOCKET = { x: 0.0235, up: 0.0065 };

const knockSensor = () => new Solid()
  .add(turned([[0.0041, 0.0135], [0.0041, 0], [0.0088, 0], [0.0088, 0.0012]], 24), FINISH.steel)
  .add(turned([[0.0088, 0.0012], [0.011, 0.0012], [0.0114, 0.0018], [0.0114, 0.0108], [0.0106, 0.0118], [0.0088, 0.0118]], 28), FINISH.plastic)
  .add(turned([[0.0088, 0.0118], [0.0088, 0.0135], [0.0041, 0.0135]], 24), FINISH.steel)
  .add(block(0.016, 0.0105, 0.0095, 0.0008), FINISH.plastic, place([0.0165, 0, SOCKET.up]))
  .build();

/** Runs from the plug in the sensor along the bank to the rear of the engine, which lies in the direction `way` of x. */
function knockLead(reach: number, way: 1 | -1, aside: number): BufferGeometry {
  const { x, up } = SOCKET;
  const end = way * reach;
  const last = way > 0 ? aside : 0;
  const points: Spot[] = way > 0
    ? [0, 0.35, 0.7, 1].map((share): Spot => [x + 0.0145 + share * (end - x - 0.0145), Math.min(1.4 * share, 1) * aside, up + Math.min(1.4 * share, 1) * (0.0045 - up)])
    : [[x + 0.0145, 0, up], [x + 0.024, -0.006, up], [x + 0.012, -0.0185, 0.0048], [-0.02, -0.0195, 0.0042], [0.5 * end - 0.01, -0.012, 0.0045], [end, 0, 0.0045]];
  return new Solid()
    .add(block(0.018, 0.0125, 0.0118, 0.001), FINISH.plastic, place([x + 0.0035, 0, up]))
    .add(block(0.011, 0.005, 0.002, 0.0006), FINISH.red, place([x + 0.0015, 0, up + 0.0066]))
    .add(turned([[0.0036, 0], [0.0042, 0.001], [0.0036, 0.006], [0.0024, 0.007]], 14), FINISH.rubber, place([x + 0.0125, 0, up], [0, Math.PI / 2, 0]))
    .add(pipe(points, 0.0023, 36, 8), { ...FINISH.plastic, colour: "#33363b", rough: 0.75 })
    .add(block(0.022, 0.012, 0.0085, 0.001), FINISH.plastic, place([end + way * 0.004, last, 0.0052]))
    .add(block(0.01, 0.0045, 0.002, 0.0005), FINISH.gold, place([end + way * 0.004, last, 0.0102]))
    .build();
}

// What holds the crankshaft

function mainCaps({ rail, back }: Sizes, { mains, mainRadius, wall }: Drive, { cross, carrier }: Fittings): Part[] {
  const group = "Crankshaft";
  const inside = true;
  const long = 5 * Math.round((cross.y - CAP.half + 0.0165) * 200);
  const caps = mains.map((x) => ({ at: SECTION.put([0, 0, x]), away: down(0.455) }));
  // In a straight engine the last cap reaches into the seal and its carrier.
  const rear = { carrier: back + carrier - mains[mains.length - 1], seal: back + 0.0083 - mains[mains.length - 1] };
  const short = rear.carrier > -wall / 2;
  const pairs = (away: number, z: number, turn: Spot): Place[] => mains.flatMap((x) => sides.map((y) => ({ at: CAR.put([x, y * CAP.stud, z], turn), away: down(away) })));
  const beside = (away: number, out: number): Place[] => mains.flatMap((x) => sides.map((y) => ({ at: CAR.put([x, y * (cross.y + out), cross.z], [(-y * Math.PI) / 2, 0, 0]), away: new Vector3(0, y * away, 0) })));
  return [
    { group, name: "Main bearing cap", spec: "Billet steel, line-bored with the block", inside, job: "Clamps the crankshaft into the block. Bored together with it, so each cap fits only its own place.", shape: () => mainCap(mainRadius, wall, rail.z), places: caps.slice(0, short ? -1 : undefined) },
    ...(short ? [{ group, name: "Rear main bearing cap", spec: "Billet steel, recessed for the seal", inside, job: "Like the others, but cut back to make room for the rear seal of the crankshaft.", shape: () => mainCap(mainRadius, wall, rail.z, rear), places: caps.slice(-1) }] : []),
    { group, name: "Main stud", spec: "M10 × 88, rolled threads", inside, job: "Stays in the block. A nut on a stud can be tightened without wearing out the thread in the aluminium.", shape: mainStud, places: pairs(0.11, 0, [0, 0, 0]) },
    { group, name: "Main stud washer", spec: "Hardened, 17 mm", inside, job: "Gives the nut a smooth face, so the torque goes into the stud and not into friction.", shape: () => solid(tube(0.0085, 0.0052, 0, 0.0016, 18), FINISH.turned), places: pairs(0.54, CAP.seat, FLIPPED) },
    { group, name: "Main stud nut", spec: "M10, twelve-point", inside, job: "Two per cap, tightened in three steps from the middle bearing outwards.", shape: twelvePointNut, places: pairs(0.565, CAP.seat - 0.0016, FLIPPED) },
    { group, name: "Cap cross bolt", spec: `M8 × ${long}`, job: "Comes in through the side wall. It stops the cap from walking and ties the skirts of the block together.", shape: () => bolt(8, long, "hex"), places: beside(0.16, 0.0016) },
    { group, name: "Cross bolt washer", spec: "Copper, 1.6 mm", job: "Seals the bolt, because oil splashes on the inner side of the wall.", shape: () => solid(tube(0.0098, 0.0042, 0, 0.0016, 20), FINISH.copper), places: beside(0.075, 0) },
  ];
}

/** Seen along the crank. `rear` tells how far the seal and its carrier reach into the last one. */
function mainCap(mainRadius: number, wall: number, rail: number, rear?: { carrier: number; seal: number }): BufferGeometry {
  const foot = rail + 0.0006;
  const shape = extrusion([[CAP.half, 0], [-CAP.half, 0], [-CAP.half, -0.034], [-0.047, foot + 0.004], [-0.043, foot], [0.043, foot], [0.047, foot + 0.004], [CAP.half, -0.034]], -wall / 2, wall / 2, 0.0008);
  const journal = (more: number) => drum([0, 0, -1], [0, 0, 1], mainRadius + more, 0);
  const holes = [
    journal(0.002),
    ...sides.flatMap((side) => [
      drum([side * CAP.stud, CAP.seat, 0], [side * CAP.stud, -0.1, 0], 0.0108, 0), drum([side * CAP.stud, 0.01, 0], [side * CAP.stud, -0.1, 0], 0.0052, 0),
      box([0.05, 0.05, 1], 0, [side * (CAP.stud + 0.0142), CAP.seat - 0.025, 0]),
    ]),
  ];
  if (rear) holes.push(box([1, 1, 1], 0, [0, 0, rear.carrier - 0.5]), drum([0, 0, -1], [0, 0, rear.seal], 0.0545, 0));
  const machined = [journal(0.003), box([1, 0.002, 1], 0), box([1, 0.002, 1], 0, [0, CAP.seat, 0])];
  const cap = new Solid().put(sculpt(carve(0, shape, ...holes), { finish: FORGED, cut: FINISH.turned, machined, cell: 0.003, error: 0.0004 }));
  const size = mm(2 * mainRadius);
  cap.add(stamped(size, 0.0075), DARK, place([-0.0029 * size.length, -mainRadius - 0.018, wall / 2]));
  for (const side of sides) {
    const at = place([side * CAP.half, -0.03, 0], [0, (side * Math.PI) / 2, 0]);
    cap.add(thread(8), DARK, at).add(rim(8), FINISH.milled, at).add(drilled(8, 0.0055), DARK, at);
  }
  return cap.build();
}

function mainStud(): BufferGeometry {
  const threaded: Finish = { ...FINISH.black, pitch: 0.0015 };
  return new Solid()
    .add(turned([[0, -0.0545], [0.0042, -0.0545], [0.005, -0.0535], [0.005, -0.034]], 12), threaded)
    .add(turned([[0.005, -0.034], [0.0044, -0.033], [0.0044, 0.005], [0.005, 0.006]], 12), FINISH.black)
    .add(turned([[0.005, 0.006], [0.005, 0.0325], [0.004, 0.0335], [0, 0.0335]], 12), threaded)
    .build();
}

const twelvePointNut = () => new Solid()
  .add(turned([[0.005, 0], [0.0083, 0], [0.0083, 0.0016], [0.0074, 0.0022]], 20), FINISH.black)
  .add(cut(Array.from({ length: 24 }, (_, i) => polar(i % 2 ? 0.0068 : 0.0079, 15 * i)), 0.0072, [circle(0.005, 12)]), FINISH.black, place([0, 0, 0.0052]))
  .build();

/** A flat engine has no caps: bolts pull its two halves together. */
function caseBolts({ layout }: Sizes, { mains }: Drive, { outline }: Fittings): Part[] {
  const group = "Block";
  const inside = true;
  const facing = (x: number, y: number, z: number, side: 1 | -1) => CAR.put([x, side * y, z], [(-side * Math.PI) / 2, 0, 0]);
  const tied = (side: 1 | -1, y: number): Place[] => mains.flatMap((x) => sides.map((up) => ({ at: facing(x, y, up * TIE.up, side), away: new Vector3() })));
  const top = edge(outline, 0, true) + 0.0075;
  const seam = (side: 1 | -1): Place[] => layout.throws.map(({ x }) => ({ at: facing(x, 0.0145, top, side), away: new Vector3(0, side * 0.03, 0.07) }));
  return [
    { group, name: "Crankcase through-bolt", spec: "M8 × 122, waisted", inside, job: "Reaches from one half through the other, above and below every main bearing. The spanner goes in through the bores.", shape: throughBolt, places: tied(1, TIE.seat + 0.0014) },
    { group, name: "Through-bolt washer", spec: "Hardened and ground", inside, job: "Keeps bolt and nut from digging into the aluminium.", shape: () => solid(tube(0.0074, 0.0042, 0, 0.0014, 18), FINISH.turned), places: sides.flatMap((side) => tied(side, TIE.seat)) },
    { group, name: "Through-bolt nut", spec: "M8", inside, job: "Tightened by angle until the long bolt has stretched by a quarter of a millimetre.", shape: () => nut(8), places: tied(-1, TIE.seat + 0.0014) },
    { group, name: "Crankcase seam bolt", spec: "M8 × 40", job: "Presses the two halves together along their upper edge. A thin line of sealant does the rest.", shape: () => bolt(8, 40, "hex", FINISH.zinc), places: seam(1) },
    { group, name: "Crankcase seam nut", spec: "M8, zinc-plated", job: "Sits on the right-hand half, where a spanner still fits between the cylinders.", shape: () => nut(8, FINISH.zinc), places: seam(-1) },
  ];
}

const throughBolt = () => new Solid()
  .put(bolt(8, 12))
  .add(turned([[0.0034, -0.1], [0.0034, -0.012]], 14), FINISH.black)
  .add(turned([[0, -0.1225], [0.0032, -0.1225], [0.004, -0.1215], [0.004, -0.1], [0.0034, -0.0995]], 14), { ...FINISH.black, pitch: 0.00125 })
  .build();

// Crankshaft

function crankParts(sizes: Sizes, drive: Drive): Part[] {
  const { mains, mainRadius, wall, smooth, flat } = drive;
  const group = "Crankshaft";
  const inside = true;
  const [upper, lower] = [true, false].map((grooved) => () => bearingShell(mainRadius, 0.86 * wall, smooth, grooved));
  const spec = `For a ${mm(2 * mainRadius)} mm journal`;
  const shells = (turn: number, away: Vector3): Place[] => mains.map((x) => ({ at: SECTION.put([0, 0, x], [0, 0, turn]), away }));
  const middle = mains[Math.floor(mains.length / 2)];
  return [
    {
      group, name: "Crankshaft", spec: `Forged steel, ${mm(sizes.spec.stroke)} mm stroke, ${mains.length} main bearings`, inside,
      job: "Turns the push of the pistons into rotation. The heavy webs balance pistons and rods.",
      shape: () => crankshaft(sizes, drive), places: [{ at: turning(new Matrix4()), away: down(0.26) }],
    },
    {
      group, name: "Balance slug", spec: "Tungsten alloy, pressed in", inside, job: "Twice as heavy as steel. It balances the crankshaft without making the counterweights larger.",
      shape: () => solid(turned([[0.0076, 0], [0.0082, 0.0006], [0.0082, 0.0056], [0.0078, 0.006], [0, 0.006]], 24), TUNGSTEN),
      places: slugs(sizes, drive).map((at) => ({ at: turning(at), away: new Vector3(0, at.elements[13], at.elements[14]).setLength(0.045).add(down(0.26)) })),
    },
    ...(flat ? [
      { group, name: "Main bearing shell, left", spec, inside, job: "The crank floats on an oil film a few hundredths of a millimetre thick inside it.", shape: upper, places: shells(-Math.PI / 2, new Vector3(0, 0.035, 0)) },
      { group, name: "Main bearing shell, right", spec, inside, job: "The groove spreads the oil that comes through the hole around the whole journal.", shape: upper, places: shells(Math.PI / 2, new Vector3(0, -0.035, 0)) },
    ] : [
      { group, name: "Upper main bearing shell", spec, inside, job: "The crank floats on an oil film a few hundredths of a millimetre thick inside it. Oil comes through the hole.", shape: upper, places: shells(0, down(0.105)) },
      { group, name: "Lower main bearing shell", spec, inside, job: "Takes most of the combustion load, so it has no groove that would cost bearing area.", shape: lower, places: shells(Math.PI, down(0.4)) },
    ]),
    {
      group, name: "Thrust washer", spec: "2 mm, tin-aluminium on steel", inside, job: "Two half rings at the middle bearing take the push of the clutch along the crankshaft.", shape: () => thrustWasher(mainRadius),
      places: sides.map((side) => ({
        at: SECTION.put([0, 0, middle + (side * wall) / 2], [0, 0, flat ? -Math.PI / 2 : 0]).multiply(place([0, 0, 0], side > 0 ? [0, 0, 0] : REARWARD)),
        away: flat ? new Vector3(side * 0.012, 0.035, 0) : new Vector3(side * 0.012, 0, -0.105),
      })),
    },
  ];
}

/** Half a ring across the crank, its open side down: a steel back with a soft lining. */
function bearingShell(radius: number, width: number, smooth: number, grooved: boolean): BufferGeometry {
  const steps = smooth / 2;
  const half = (outer: number, inner: number, wide: number) => ringPart(outer, inner, wide, 0.6, 179.4, steps);
  const shell = new Solid().add(half(radius + 0.0019, radius + 0.0006, width), FINISH.steel);
  if (grooved) {
    for (const side of sides) shell.add(half(radius + 0.0006, radius + 0.0001, 0.36 * width), OVERLAY, place([0, 0, side * 0.32 * width]));
    for (const angle of [90, 45]) shell.add(thread(3.2), DARK, place([0, 0, 0], [0, 0, angle * DEGREE]).multiply(place([radius + 0.0006, 0, 0], [0, -Math.PI / 2, 0])));
  } else shell.add(half(radius + 0.0006, radius + 0.0001, width), OVERLAY);
  // The tang drops into a notch, so that the shell cannot turn.
  return shell.add(cut(rounded(0.0014, 0.0042, 0.0005), 0.2 * width), FINISH.steel, place([radius + 0.0021, 0.0024, 0.28 * width])).build();
}

function thrustWasher(mainRadius: number): BufferGeometry {
  const [inner, outer] = [mainRadius + 0.0054, mainRadius + 0.0118];
  const part = (from: number, to: number, steps: number, thick: number) => ringPart(outer, inner, thick, from, to, steps);
  const washer = new Solid().add(part(2, 178, 18, 0.0014), FINISH.steel, place([0, 0, 0.0007]));
  for (const from of [2, 62, 124]) washer.add(part(from, from + 54, 6, 0.0006), OVERLAY, place([0, 0, 0.0017]));
  return washer.build();
}

/** Seen along the crank: x to the crank pin, z to the main journal that this web grows out of. */
function crankWeb({ spec }: Sizes, { pinRadius, mainRadius, web, weight, slack }: Drive): BufferGeometry {
  const [reach, half] = [spec.stroke / 2, web / 2];
  const arm = extrusion(hull([...circle(pinRadius + 0.0095, 32, [reach, 0]), ...circle(mainRadius + 0.0055, 32)]), -half, half, 0.0022);
  const slice = extrusion([...arc(weight, 114, 246, 24), [0.004, -mainRadius - 0.007], [0.004, mainRadius + 0.007]], -half, half, 0.0018);
  // Knife edges cut through the oil mist in the crankcase.
  const knife = spun([[0, -half], [weight - 0.016, -half], [weight - 0.0012, -0.22 * half], [weight, 0], [weight - 0.0012, 0.22 * half], [weight - 0.016, half], [0, half]]);
  const raw = join(0.004, arm, meet(slice, knife), drum([0, 0, 0], [0, 0, half + 0.0022], mainRadius - 0.0002, 0), drum([reach, 0, 0], [reach, 0, -half - 0.0022], pinRadius - 0.0002, 0));
  const bevel = moved(box([0.06, 0.2, 0.06], 0, [0, 0, 0.03]), place([reach + 0.55 * pinRadius, 0, half], [0, 0.62, 0]));
  const holes = [drum([reach + 0.002, 0, -1], [reach + 0.002, 0, 1], 0.4 * pinRadius, 0), bevel];
  // Drilled on the balancing machine until the shaft runs true.
  if (web > 0.0125) for (const angle of [152, 180, 208]) holes.push(drum([...polar(weight + 0.01, angle), 0], [...polar(weight - 0.011, angle), 0], 0.0042, 0));
  const machined = [
    drum([0, 0, half - 0.0004], [0, 0, 1], mainRadius + 0.004, 0), drum([reach, 0, -half + 0.0004], [reach, 0, -1], pinRadius + 0.004, 0),
    grown(bevel, 0.0006), spun([[weight - 0.0014, -1], [weight + 0.01, -1], [weight + 0.01, 1], [weight - 0.0014, 1]]),
  ];
  return sculpt(carve(0, raw, ...holes), { finish: FORGED, cut: FINISH.turned, machined, cell: 0.0045, error: 1.6 * slack });
}

/** Every throw has two webs, and each looks to its main journal. */
const webPlaces = ({ layout }: Sizes, { pinWidth, web }: Drive) => layout.throws.flatMap(({ x, pin }) => sides.map((side) =>
  acrossCrank(x + (side * (pinWidth + web)) / 2, pin).multiply(place([0, 0, 0], side > 0 ? [0, 0, 0] : FLIPPED))));

/** Heavy metal in the counterweights of the outermost webs. */
function slugs(sizes: Sizes, drive: Drive): Matrix4[] {
  const webs = webPlaces(sizes, drive);
  return [webs[0], webs[webs.length - 1]].flatMap((web) => sides.map((side) => web.clone().multiply(place([...polar(drive.weight - 0.0262, 180 + side * 27), drive.web / 2 - 0.0055]))));
}

function crankshaft(sizes: Sizes, drive: Drive): BufferGeometry {
  const { spec, layout: { throws }, front, back } = sizes;
  const { mains, main, pinWidth, mainRadius, pinRadius, smooth, web } = drive;
  const crank = new Solid();
  const cheek = crankWeb(sizes, drive);
  for (const at of webPlaces(sizes, drive)) crank.put(cheek, at);
  const journal = (axes: Matrix4, radius: number, wide: number) => crank.add(turned([[radius, -wide / 2], [radius, wide / 2]], smooth + 8), FINISH.turned, axes);
  /** Chamfered oil hole on a journal, `turn` degrees around it. */
  const oilway = (axes: Matrix4, radius: number, turn: number) => {
    const at = axes.clone().multiply(place([0, 0, 0], [0, 0, turn * DEGREE])).multiply(place([radius, 0, 0], [0, Math.PI / 2, 0]));
    crank.add(turned([[0.0036, -0.0001], [0.0021, 0.0001]], 14), FINISH.milled, at).add(thread(4.3), DARK, at.multiply(place([0, 0, -0.0002])));
  };
  mains.forEach((x, i) => {
    const axes = acrossCrank(x, throws[Math.min(i, throws.length - 1)].pin);
    journal(axes, mainRadius, main);
    for (const turn of [90, 270]) oilway(axes, mainRadius, turn);
  });
  for (const { x, pin, rods } of throws) {
    const axes = acrossCrank(x, pin).multiply(place([spec.stroke / 2, 0, 0]));
    journal(axes, pinRadius, pinWidth);
    crank.add(turned([[0.4 * pinRadius, pinWidth / 2 + web / 2], [0.4 * pinRadius, -(pinWidth + web) / 2]], 18), FINISH.milled, axes.clone().multiply(place([0.002, 0, 0])));
    for (let i = 0; i < rods; i++) oilway(axes.clone().multiply(place([0, 0, (i - (rods - 1) / 2) * ROD_WIDTH])), pinRadius, 62);
  }

  // The nose carries the sprockets and the damper, held by one key and one large bolt.
  const { nose, flange } = CRANK_ENDS;
  const shoulder = nose.radius + 0.004;
  const from = mains[0] + main / 2;
  crank
    .add(turned([[mainRadius, from - 0.0002], [mainRadius - 0.001, from], [shoulder, from], [shoulder, front - 0.003], [nose.radius, front - 0.003]], smooth + 8), FINISH.turned, ACROSS)
    .add(ringPart(nose.radius, 0.0147, nose.length + 0.003, 99.2, 440.8, 40), FINISH.turned, SECTION.put([0, 0, front + nose.length / 2 - 0.0015]))
    .add(turned([[0.0147, -0.003], [0.0147, nose.length], [0.0082, nose.length]], 28), FINISH.turned, SECTION.put([0, 0, front]))
    .add(turned([[0.0082, nose.length], [0.007, nose.length - 0.0014], [0.007, nose.length - 0.03], [0, nose.length - 0.03]], 20), { ...FINISH.steel, colour: "#3b3d41", pitch: 0.002 }, SECTION.put([0, 0, front]));

  // Behind the last bearing: the surface the seal runs on and the flange. A pin lets the flywheel go on in one position only.
  const [end, start] = [back - flange.length, mains[mains.length - 1] - main / 2];
  crank.add(turned([
    [0, end + 0.018], [flange.pilot, end + 0.018], [flange.pilot, end + 0.0012], [flange.pilot + 0.0012, end], [0.0225, end], [0.0225, end - 0.0025], [0.026, end - 0.0025], [0.026, end],
    [flange.radius - 0.0012, end], [flange.radius, end + 0.0012], [flange.radius, end + 0.0085], [0.0455, end + 0.0095], [0.0455, start - 0.003], [0.0442, start - 0.0012], [mainRadius, start - 0.0012],
  ], 48), FINISH.turned, ACROSS);
  for (let i = 0; i < flange.bolts; i++) {
    const at = SECTION.put([...polar(flange.circle, (360 * i) / flange.bolts), end], REARWARD);
    crank.add(thread(10, 16), DARK, at).add(rim(10), FINISH.milled, at);
  }
  return crank.add(turned([[0.003, -0.002], [0.003, 0.006], [0.0024, 0.0068], [0, 0.0068]], 14), FINISH.steel, SECTION.put([...polar(flange.circle, 22.5), end], REARWARD)).build();
}

// Rods and pistons

function rodsAndPistons(sizes: Sizes, drive: Drive): Part[] {
  const { spec: { bore, stroke, turbos }, banks, scale: q, crown, rod: length, lift } = sizes;
  const { pinRadius, wristRadius, rodBolt, smooth } = drive;
  const group = "Rods and pistons";
  const inside = true;
  /** Apart, every piston stands at the top of its stroke. */
  const settled = (cylinder: Cylinder, crank: number, apart: number) => {
    const { across, up, wristPin } = slider(stroke, length, cylinder, crank);
    const stay = 1 - apart;
    return { across: across * stay, up: up * stay + (stroke / 2) * apart, wristPin: wristPin * stay + (stroke / 2 + length) * apart };
  };
  const each = (away: number, at: (cylinder: Cylinder, bank: Bank) => Place["at"], aside = 0): Place[] =>
    banks.flatMap((bank) => bank.cylinders.map((cylinder) => ({ at: at(cylinder, bank), away: bank.frame.way(aside, 0, lift + away) })));
  const onRod = (away: number, at: Spot = [0, 0, 0], turn?: Spot) => each(away, (cylinder, { frame, side }) => (crank, apart) => {
    const { across, up } = settled(cylinder, crank, apart);
    return frame.put([side * cylinder.x, side * across, up], [Math.asin((side * across) / length), 0, 0]).multiply(place(at, turn));
  });
  const onPiston = (away: number, at: Spot = [0, 0, 0], turn?: Spot, aside = 0) => each(away, (cylinder, { frame, side }) => (crank, apart) =>
    frame.put([side * cylinder.x, 0, settled(cylinder, crank, apart).wristPin]).multiply(place(at, turn)), aside);

  const metal = turbos ? FORGED : FINISH.titanium;
  const shell = () => bearingShell(pinRadius, 0.84 * ROD_WIDTH, smooth, false).applyMatrix4(ACROSS);
  const steps = 1.5 * smooth;
  /** A ring with a gap; its upper edge lies at z = 0. */
  const ring = (height: number, finish: Finish, wide: number) => () =>
    solid(ringPart(bore / 2 - 0.0001, bore / 2 - wide, height, 1.3, 358.7, steps), finish).translate(0, 0, -height / 2);
  const inGroove = (away: number, depth: number, turn: number) => onPiston(away, [0, 0, crown - depth], [0, 0, turn]);
  return [
    { group, name: "Connecting rod", spec: `Forged ${turbos ? "steel, I-section" : "titanium, H-section"}, ${mm(length)} mm`, inside, job: "Links the piston to the crank. At full revs it is pulled with the weight of a small truck.", shape: () => connectingRod(sizes, drive, metal), places: onRod(0) },
    { group, name: "Rod cap", spec: "Made with its rod, never swapped", inside, job: "Closes the big end around the crank pin. The number on its side has to match the rod.", shape: () => rodCap(sizes, drive, metal), places: onRod(-0.058) },
    { group, name: "Rod bolt", spec: `M8 × ${rodBolt}, twelve-point`, inside, job: "The most highly stressed bolt in the engine. If one breaks, the rod comes through the block.", shape: () => bolt(8, rodBolt, "twelve"), places: sides.flatMap((side) => onRod(-0.112, [0, side * 0.036 * q, -0.0142 * q], FLIPPED)) },
    { group, name: "Upper rod bearing shell", spec: `For a ${mm(2 * pinRadius)} mm pin`, inside, job: "Carries the combustion push into the crank pin.", shape: shell, places: onRod(-0.018) },
    { group, name: "Lower rod bearing shell", spec: `For a ${mm(2 * pinRadius)} mm pin`, inside, job: "Carries the pull when the piston is stopped at the top.", shape: shell, places: onRod(-0.038, [0, 0, 0], FLIPPED) },
    { group, name: "Small end bush", spec: "Bronze", inside, job: "The wrist pin swings in it.", shape: () => solid(tube(wristRadius + 0.0013, wristRadius, -0.0092, 0.0092, 24), FINISH.bronze).applyMatrix4(ALONG), places: onPiston(0, [0, 0, 0], [0, 0, 0], 0.026) },
    { group, name: "Wrist pin", spec: `${mm(2 * wristRadius)} mm steel, carbon-coated`, inside, job: "Joins piston and rod. Hollow and tapered inside, because every gram here is thrown back and forth.", shape: () => wristPin(wristRadius, 0.31 * bore, smooth), places: onPiston(0.045) },
    { group, name: "Wrist pin clip", spec: "1.2 mm spring steel", inside, job: "Keeps the wrist pin from touching the bore.", shape: () => pinClip(wristRadius), places: sides.flatMap((side) => onPiston(0.045, [side * 0.325 * bore, 0, 0], [0, Math.PI / 2, 0], side * 0.012)) },
    { group, name: "Piston", spec: `Forged aluminium, ${mm(bore)} mm`, inside, job: "Takes the combustion pressure. The four pockets in the crown clear the valves, the dark skirt is a low-friction coat.", shape: () => piston(sizes, drive), places: onPiston(0.095) },
    { group, name: "Top ring", spec: "1.2 mm nitrided steel", inside, job: "Seals the combustion pressure, which gets behind the ring and presses it against the wall.", shape: ring(RINGS.height, FINISH.steel, 0.0032), places: inGroove(0.176, RINGS.top, 0) },
    { group, name: "Second ring", spec: "1.2 mm cast iron, taper face", inside, job: "Scrapes oil down and catches what passes the top ring.", shape: ring(RINGS.height, FINISH.iron, 0.0032), places: inGroove(0.164, RINGS.second, Math.PI) },
    { group, name: "Oil ring rail", spec: "0.4 mm steel, two per piston", inside, job: "Two thin blades wipe the oil off the wall.", shape: ring(0.0004, FINISH.steel, 0.0028), places: [...inGroove(0.152, RINGS.oil, 2), ...inGroove(0.136, RINGS.oil + 0.0018, 4)] },
    { group, name: "Oil ring expander", spec: "Crimped spring steel", inside, job: "Presses both rails outwards and lets the oil run back through the holes in the groove.", shape: () => expander(bore, smooth), places: inGroove(0.144, RINGS.oil + 0.0011, 1) },
  ];
}

// Connecting rods: x lies along the crank, z along the rod from the big end to the small end.

/** Outline of (y, z), `wide` along the crank. */
const plate = (outline: readonly Point[], wide: number, round = 0.001) => moved(extrusion(outline, -wide / 2, wide / 2, round), ACROSS);
const mirrored = (half: readonly Point[]): Point[] => [...half, ...half.toReversed().map(([y, z]): Point => [-y, z])];
/** A line along the crank through a height. */
const lengthwise = (z: number, radius: number) => drum([-1, 0, z], [1, 0, z], radius, 0);
/** The holes for the rod bolts, seen on the face at a height. */
const boltHoles = (rod: Solid, q: number, z: number, turn?: Spot) => sides.forEach((side) => {
  const at = place([0, side * 0.036 * q, z], turn);
  rod.add(thread(8.4, 16), DARK, at).add(rim(8.4), FINISH.turned, at);
});
const SHELL = 0.0019;

function connectingRod({ rod: length, scale: q, spec }: Sizes, { pinRadius, wristRadius, grain, slack }: Drive, metal: Finish): BufferGeometry {
  const seat = pinRadius + SHELL;
  const [wide, eye] = [0.92 * ROD_WIDTH, wristRadius + 0.0058];
  const [foot, neck] = [0.034 * q, length - 0.5 * eye];
  /** Half the width of the beam. */
  const width = (z: number) => (0.0185 - (0.0067 * (z - foot)) / (neck - foot)) * q;
  const body = join(0.006,
    plate(mirrored([[0.0455 * q, 0], [0.0455 * q, 0.0195 * q], [0.0395 * q, 0.0325 * q], [0.026 * q, 0.041 * q]]), wide, 0.0012),
    plate(mirrored([[width(foot), foot], [width(neck), neck]]), 0.88 * wide, 0.0012),
    drum([-wide / 2, 0, length], [wide / 2, 0, length], eye, 0.001));
  // An H-section is hollowed out on its narrow sides, an I-section on its broad ones.
  const [low, high] = [0.046 * q, length - eye - 0.004];
  const hollows = sides.flatMap((side) => spec.turbos
    ? [moved(plate(mirrored([[width(low) - 0.0042, low], [width(high) - 0.0036, high]]), 0.02, 0.002), place([side * 0.0125, 0, 0]))]
    : [bar([0, side * (width(low) + 0.0022), low], [0, side * (width(high) + 0.0022), high], 0.0062 * Math.sqrt(q))]);
  const casting = carve(0, body,
    box([1, 1, 0.1], 0, [0, 0, -0.05]), lengthwise(0, seat), lengthwise(length, wristRadius + 0.0013), ...hollows,
    ...sides.map((side) => box([0.1, 1, 1], 0, [side * (wide / 2 + 0.05), 0, 0])));
  const machined = [lengthwise(0, seat + 0.001), lengthwise(length, wristRadius + 0.0024), box([1, 1, 0.0016], 0), ...sides.map((side) => box([0.0012, 0.1, 0.07 * q], 0, [(side * wide) / 2, 0, 0]))];
  const forged = new Solid().put(sculpt(casting, { finish: metal, cut: FINISH.turned, machined, cell: grain, error: slack }));
  boltHoles(forged, q, 0, FLIPPED);
  return forged
    .add(thread(3.4, 10), DARK, place([0, 0, length + eye]))
    .add(stamped(`${Math.round(length * 1000)}`, 0.0055), DARK, place([-0.0072, -0.0455 * q, 0.006 * q], [Math.PI / 2, 0, 0]))
    .build();
}

function rodCap({ scale: q, rod: length }: Sizes, { pinRadius, grain, slack }: Drive, metal: Finish): BufferGeometry {
  const seat = pinRadius + SHELL;
  const [wide, ear] = [0.92 * ROD_WIDTH, -0.0142 * q];
  const band = (x: number, half: number, thick: number) => drum([x - half, 0, 0], [x + half, 0, 0], seat + thick * q, 0.0008);
  const body = join(0.002,
    plate(mirrored([[0.0455 * q, 0], [0.0455 * q, ear], [0.026 * q, ear], [0.018 * q, -0.024 * q]]), wide, 0.0008),
    band(0, wide / 2, 0.0048), ...sides.map((side) => band(side * 0.0058, 0.0018, 0.0078)));
  const casting = carve(0, body,
    box([1, 1, 0.1], 0, [0, 0, 0.05]), lengthwise(0, seat),
    ...sides.map((side) => drum([0, side * 0.036 * q, ear], [0, side * 0.036 * q, -0.05], 0.0092, 0)));
  const machined = [lengthwise(0, seat + 0.001), box([1, 1, 0.0016], 0), box([1, 1, 0.0012], 0, [0, 0, ear])];
  const forged = new Solid().put(sculpt(casting, { finish: metal, cut: FINISH.turned, machined, cell: grain, error: slack }));
  boltHoles(forged, q, 0);
  boltHoles(forged, q, ear, FLIPPED);
  return forged
    .add(stamped(`${Math.round(length * 1000)}`, 0.0055), DARK, place([-0.0072, -0.0455 * q, -0.0095 * q], [Math.PI / 2, 0, 0]))
    .build();
}

// Pistons: the origin is the middle of the wrist pin, which lies along x; y points to the inside of the vee.

function piston({ spec: { bore, firing }, crown, flow }: Sizes, { wristRadius, smooth, grain, slack }: Drive): BufferGeometry {
  const [outer, groove] = [bore / 2 - 0.0004, bore / 2 - RINGS.depth];
  const [foot, belt] = [-0.16 * bore, crown - RINGS.belt];
  const [skin, boss] = [outer - 0.0001, wristRadius + 0.0042];
  /** A round bar around the axis of the piston. */
  const core = (radius: number, from: number, to: number, round = 0) => drum([0, 0, from], [0, 0, to], radius, round);
  // The valves lean, and so do their pockets.
  const lean = Math.atan2(HEAD.cam.across - 0.21 * bore, HEAD.cam.up);
  const pocket = (x: number, side: number, radius: number) => moved(core(radius * bore + 0.0008, -0.0005, 0.05), place([x * bore, side * 0.21 * bore, crown - 0.0008], [-side * lean, 0, 0]));
  const pockets = sides.flatMap((s) => [pocket(s * 0.205, flow, 0.195), pocket(s * 0.185, -flow, 0.165)]);
  // A roof between the pockets that runs out before it reaches the edge.
  const dome = meet(moved(extrusion(mirrored([[0.0032, crown + 0.0034], [0.24 * bore, crown], [0.24 * bore, crown - 0.004]]), -1, 1, 0), ACROSS),
    spun([[0, crown - 0.004], [0.44 * bore, crown - 0.004], [0.44 * bore, crown], [0.3 * bore, crown + 0.0036], [0, crown + 0.0036]]));
  const ring = carve(0, core(groove - 0.0003, belt, crown - 0.0004), core(groove - 0.0042, -1, crown - 0.0072));
  // Short skirts on the two sides the rod pushes against, joined by a box that carries the pin.
  const panel = moved(extrusion(mirrored([[0.3 * bore, belt + 0.003], [0.265 * bore, foot + 0.004], [0.24 * bore, foot]]), -1, 1, 0),
    new Matrix4().makeBasis(new Vector3(1, 0, 0), new Vector3(0, 0, 1), new Vector3(0, -1, 0)));
  const skirts = meet(carve(0, core(skin, foot, belt + 0.003, 0.0006), core(outer - 0.0036, -1, 1)), panel);
  const bridge = sides.flatMap((s) => [
    box([0.0036, 0.8 * bore, belt - foot], 0.001, [s * 0.205 * bore, 0, (belt + foot + 0.008) / 2]),
    drum([s * 0.166 * bore, 0, 0], [s * 0.345 * bore, 0, 0], boss, 0.001),
    box([0.17 * bore, 2 * boss - 0.004, crown - 0.004], 0.001, [s * 0.253 * bore, 0, (crown - 0.004) / 2]),
    box([0.31 * bore, 0.0035, 0.008], 0.001, [0, s * 0.17 * bore, crown - 0.0085]),
  ]);
  // The walls of the box are open where they would only add weight.
  const windows = sides.flatMap((s) => sides.map((t) => drum([s * 0.12 * bore, t * 0.285 * bore, 0.15 * foot], [s * 0.3 * bore, t * 0.285 * bore, 0.15 * foot], 0.062 * bore, 0)));
  const forged = carve(0,
    join(0, meet(join(0.0025, ring, ...bridge, skirts), core(skin, foot, crown)), core(skin, crown - 0.0045, crown, 0.0005), dome),
    ...pockets, ...windows, lengthwise(0, wristRadius));
  const coat = carve(0, core(bore, foot - 0.001, belt + 0.0022), core(outer - 0.0008, -1, 1));
  const body = new Solid().put(sculpt(forged, { finish: FORGED, cut: COATED, machined: [coat], cell: 0.0026, error: 1.2 * slack }));

  const grooves = [[RINGS.top, RINGS.height], [RINGS.second, RINGS.height], [RINGS.oil, RINGS.oilHeight]].flatMap(([depth, height]): Point[] => {
    const [high, low] = [crown - depth, crown - depth - height - 0.0001];
    return [[outer, high], [groove, high], [groove, low], [outer, low]];
  });
  const wall: Point[] = [[outer - 0.0006, crown], [outer, crown - 0.0006], ...grooves, [outer, belt], [groove - 0.0045, belt]];
  body.add(turned(wall.toReversed(), 1.5 * smooth), FINISH.turned);
  // Grooves for the clips, and holes through which the oil ring drains.
  for (const s of sides) body.add(turned([[wristRadius + 0.0011, 0.0008], [wristRadius + 0.0011, -0.0008], [wristRadius, -0.0008]], 20), DARK, place([s * 0.325 * bore, 0, 0], [0, Math.PI / 2, 0]));
  if (firing.length < 12) for (let i = 0; i < 12; i++) {
    body.add(thread(1.8, 6), DARK, place([0, 0, crown - RINGS.oil - RINGS.oilHeight / 2], [0, 0, (i + 0.5) * 30 * DEGREE]).multiply(place([groove, 0, 0], [0, Math.PI / 2, 0])));
  }
  return body.build();
}

const wristPin = (radius: number, half: number, smooth: number) => solid(turned([
  [0.52 * radius, 0], [0.78 * radius, -half], [radius - 0.0008, -half], [radius, -half + 0.0008],
  [radius, half - 0.0008], [radius - 0.0008, half], [0.78 * radius, half], [0.52 * radius, 0],
], smooth), { ...FINISH.turned, colour: "#4d5056" }).applyMatrix4(ALONG);

const pinClip = (radius: number) => solid(ringPart(radius + 0.0009, radius - 0.0005, 0.0012, 22, 338, 14), FINISH.steel);

/** A band crimped into waves. */
function expander(bore: number, smooth: number): BufferGeometry {
  const waves = 1.25 * smooth;
  const line = (depth: number) => Array.from({ length: 2 * waves + 1 }, (_, i) => polar(bore / 2 - depth - (i % 2 ? 0.0011 : 0), 1 + (179 * i) / waves));
  return solid(cut([...line(0.001), ...line(0.0018).toReversed()], 0.0012), FINISH.zinc);
}

// Sump. Heights are measured from the gasket.

function sumpParts(sizes: Sizes, drive: Drive, { rim }: Fittings): Part[] {
  const { length, rail, layout: { throws } } = sizes;
  const group = "Sump";
  // Without main caps there is less to make room for.
  const down = (away: number, aside = 0) => new Vector3(0, aside, (drive.flat ? 0.2 : 0) - away);
  const inside = true;
  const wells = throws.length > 4 ? 3 : 2;
  const chambers = Array.from({ length: wells }, (_, i) => ((wells - 1) / 2 - i) * ((length - 0.036) / wells));
  const tray = trayOf(sizes, drive);
  const trayBolts = throws.flatMap(({ x }) => sides.map((side): Point => [x, side * tray.bolt]));
  const outlet = -(rail.y + 0.0085);
  const { floor, foot, tube: up } = sumpOf(sizes);
  const plug = { y: 0.045, z: foot - 0.0015 };
  const at = (x: number, y: number, z: number, turn?: Spot) => CAR.put([x, y, rail.z - 0.001 + z], turn);
  const outward: Spot = [Math.PI / 2, 0, 0];
  const inEach = (away: number, y: number, z: number, turn?: Spot, aside = 0): Place[] => chambers.map((x) => ({ at: at(x, y, z, turn), away: down(away, aside) }));
  return [
    { group, name: "Sump gasket", spec: "1 mm steel, rubber beads", job: "Keeps the oil in and air out: the pumps suck the crankcase empty, which saves power.", shape: () => sumpGasket(sizes, rim), places: [{ at: CAR.put([0, 0, rail.z - 0.0005]), away: down(0.6) }] },
    { group, name: "Windage tray bolt", spec: "M5 × 12", inside, job: "Glued in, because a loose one would go straight into a scavenge pump.", shape: () => bolt(5, 12), places: trayBolts.map(([x, y]) => ({ at: at(x, y, tray.edge + 0.0012), away: down(0.63) })) },
    { group, name: "Windage tray", spec: "Steel, 1.2 mm, louvred", inside, job: "Peels the oil off the spinning crankshaft. Without it the crank would whip the oil to foam and lose power.", shape: () => windageTray(sizes, tray, trayBolts), places: [{ at: at(0, 0, 0), away: down(0.67) }] },
    { group, name: "Pick-up screw", spec: "M5 × 16", inside, job: "Two hold every pick-up a few millimetres above the floor.", shape: () => bolt(5, 16), places: chambers.flatMap((x) => sides.map((side) => ({ at: at(x + side * PICKUP.screw, PICKUP.y, floor + 0.0135), away: down(0.7) }))) },
    { group, name: "Scavenge pick-up", spec: `Cast aluminium, ${wells} of them`, inside, job: "Each has its own pump, so in a corner one may suck air while another gets all the oil.", shape: () => pickUp(rail.y), places: inEach(0.725, PICKUP.y, floor) },
    { group, name: "Pick-up O-ring", spec: "13 × 2 mm", inside, job: "Seals the spigot in the wall. A leak here lets the pump suck air instead of oil.", shape: () => solid(turned(arc(0.0011, -90, 270, 8, [0.0072, 0]), 22), FINISH.rubber), places: inEach(0.725, 0.0045 - rail.y, up, outward, -0.02) },
    { group, name: "Pick-up screen", spec: "Steel mesh, 2 mm", inside, job: "Catches what must not reach the pump. After an engine failure, the story is written in this mesh.", shape: screen, places: inEach(0.75, PICKUP.y, floor) },
    { group, name: "Dry sump", spec: "Cast magnesium, ribbed", casing: true, job: "Shallow, because pumps suck the oil to a separate tank. The engine sits lower and never runs dry in a corner.", shape: () => castSump(sizes, { chambers, tray, trayBolts, rim, outlet, plug }), places: [{ at: at(0, 0, 0), away: down(0.8) }] },
    { group, name: "Scavenge union", spec: "Dash-12, anodised", job: "The hose to the scavenge pump is screwed on here. The cone seals metal on metal.", shape: scavengeUnion, places: inEach(0.8, outlet, up, outward, -0.05) },
    { group, name: "Drain plug washer", spec: "Copper, 18 mm", job: "Squeezed flat to seal. A new one goes in with every oil change.", shape: () => solid(tube(0.0132, 0.0091, 0, 0.0015, 28), FINISH.copper), places: inEach(0.84, plug.y, plug.z, FLIPPED) },
    { group, name: "Drain plug", spec: "M18 × 1.5, magnetic", job: "Lets the oil out. Mechanics look at the magnet first: fine grey fur is wear, glitter is trouble.", shape: () => socketPlug(18, 0.011), places: inEach(0.87, plug.y, plug.z - 0.0015, FLIPPED) },
    {
      group, name: "Sump bolt", spec: "M6 × 20, flanged head", job: "Holds the sump to the block. The flange does the work of a washer, and nothing can get lost under the car.",
      shape: () => bolt(6, 20, "hex", FINISH.zinc), places: rim.map(([x, y]) => ({ at: at(x, y, -0.0092, FLIPPED), away: down(0.9) })),
    },
  ];
}

/** The tray runs close under the rods. Its edges lie on pillars of the sump. */
function trayOf({ rail }: Sizes, { sweep }: Drive) {
  const [half, close] = [rail.y - 0.034, sweep + 0.0035];
  const drop = Math.max(close + rail.z, 0.024);
  const edge = Math.min(-rail.z - Math.sqrt(close ** 2 - half ** 2), -0.008);
  const sagitta = drop + edge;
  const radius = (half ** 2 + sagitta ** 2) / (2 * sagitta);
  return { half, edge, radius, reach: Math.asin(half / radius) / DEGREE, middle: radius - drop, bolt: rail.y - 0.0235, rim: rail.y - 0.0135 };
}

function windageTray({ length }: Sizes, { edge, radius, reach, middle, half, bolt: across, rim: end }: ReturnType<typeof trayOf>, bolts: readonly Point[]): BufferGeometry {
  const [long, thick] = [length - 0.05, 0.0012];
  const tray = new Solid().add(ringPart(radius + thick, radius, long, -90 - reach, -90 + reach, 24), SHEET, SECTION.put([0, middle, 0]));
  for (const side of sides) tray.add(cut([[half, edge + thick], [half, edge], [end, edge], [end, edge + thick]].map(([y, z]): Point => [side * y, z]), long), SHEET, ACROSS);
  // Pressed louvres, open against the turn of the crank.
  const rows = Math.round(long / 0.036);
  const louvre = cut([[0.013, -0.003], [0.013, 0.0015], [0.0112, 0.003], [-0.0112, 0.003], [-0.013, 0.0015], [-0.013, -0.003]], 0.0022, [], 0.0007);
  const slit = new PlaneGeometry(0.024, 0.0032);
  for (const angle of [-0.76, -0.26, 0.26, 0.76].map((share) => share * reach)) for (let i = 0; i < rows; i++) {
    const [y, z] = polar(radius, -90 + angle);
    const at = CAR.put([((i + 0.5) / rows - 0.5) * (long - 0.014), y, z + middle], [angle * DEGREE, 0, 0]);
    tray.add(louvre, SHEET, at.clone().multiply(place([0, 0, 0.0006], [0.22, 0, 0]))).add(slit, DARK, at.multiply(place([0, 0.0046, 0.0002])));
  }
  for (const [x, y] of bolts) tray.add(tube(0.0056, 0.0028, 0, 0.0002, 14), FINISH.turned, CAR.put([x, Math.sign(y) * across, edge + thick]));
  return tray.build();
}

/** Stands on the floor of the sump; the spigot looks to -y. */
function pickUp(rail: number): BufferGeometry {
  const up = SUMP.tube - SUMP.floor;
  const spigot = 0.0005 - rail - PICKUP.y;
  const body = join(0.004,
    extrusion(rounded(0.05, 0.036, 0.014), 0.0035, 0.0125, 0.0015),
    hose([[0, -0.006, up - 0.001], [0, -0.024, up], [0, 0.6 * spigot, up], [0, spigot, up]], 0.0066, 0.0066, 6),
    ...sides.map((side) => join(0.002, drum([side * PICKUP.screw, 0, 0], [side * PICKUP.screw, 0, 0.0135], 0.0062, 0.0008), bar([side * 0.02, 0, 0.006], [side * PICKUP.screw, 0, 0.006], 0.0042))));
  const casting = carve(0, body,
    extrusion(rounded(0.0425, 0.0285, 0.0105), -0.01, 0.0098, 0), box([0.2, 0.2, 0.02], 0, [0, 0, 0.0235]), box([0.046, 0.034, 0.0035], 0, [0, 0, 0.0017]),
    drum([0, 0, up - 0.0005], [0, spigot - 0.01, up - 0.0005], 0.0046, 0), box([0.1, 0.02, 0.1], 0, [0, spigot - 0.01, up]));
  return sculpt(casting, { machined: [box([0.2, 0.1, 0.0012], 0, [0, 0, 0.0135]), drum([0, 0.55 * spigot, up], [0, spigot - 0.01, up], 0.0072, 0)], cell: 0.002, error: 0.0002 });
}

function screen(): BufferGeometry {
  const at = 0.0042;
  const mesh = new Solid().add(cut(rounded(0.0425, 0.0285, 0.0105), 0.0012, [rounded(0.0385, 0.0245, 0.0088)]), FINISH.steel, place([0, 0, at]));
  const wire = (long: number, x: number, y: number, turn: number) =>
    mesh.add(cut([[long / 2, 0.0003], [-long / 2, 0.0003], [-long / 2, -0.0003], [long / 2, -0.0003]], 0.0005), FINISH.steel, place([x, y, at], [0, 0, turn]));
  for (let i = -5; i <= 5; i++) wire(0.039 - Math.max(0, Math.abs(i) - 3) * 0.004, 0, i * 0.0021, 0);
  for (let i = -8; i <= 8; i++) wire(0.025 - Math.max(0, Math.abs(i) - 5) * 0.0032, i * 0.0022, 0, Math.PI / 2);
  return mesh.build();
}

function sumpGasket({ length, rail }: Sizes, bolts: readonly Point[]): BufferGeometry {
  const line = (by: number, radius: number) => rounded(length - by, 2 * rail.y + 0.012 - by, radius);
  const gasket = new Solid().add(cut(rounded(length - 0.003, 2 * rail.y + 0.021, 0.014), 0.0007, [line(0.024, 0.012), ...bolts.map((at) => circle(0.0034, 8, at))]), { ...FINISH.steel, colour: "#6e7a86" });
  for (const face of sides) gasket.add(cut(line(0.0185, 0.0145), 0.0002, [line(0.022, 0.013)]), FINISH.rubber, place([0, 0, face * 0.0004]));
  return gasket.build();
}

interface SumpPlan {
  /** Middles of the pans along the crank. */
  chambers: readonly number[];
  tray: ReturnType<typeof trayOf>;
  trayBolts: readonly Point[];
  rim: readonly Point[];
  /** Face for the unions, across the car. */
  outlet: number;
  plug: { y: number; z: number };
}

function castSump(sizes: Sizes, { chambers, tray, trayBolts, rim: bolts, outlet, plug }: SumpPlan): BufferGeometry {
  const { length, rail, spec } = sizes;
  const { floor, foot, tube: up } = sumpOf(sizes);
  const { wall } = SUMP;
  const tub = rail.y - 0.003;
  const bay = (length - 0.036) / chambers.length;
  const slab = (x: number, y: number, from: number, to: number, round: number, at: Point = [0, 0]) => box([x, y, to - from], round, [...at, (from + to) / 2]);
  const steps = Math.round((length - 0.06) / 0.05);
  const ribs = Array.from({ length: steps + 1 }, (_, i) => (i / steps - 0.5) * (length - 0.06));
  const upright = (x: number, y: number, from: number, to: number, radius: number, round = 0) => drum([x, y, from], [x, y, to], radius, round);
  const sideways = (x: number, from: number, to: number, radius: number, round = 0) => drum([x, from, up], [x, to, up], radius, round);
  const raw = join(0.005,
    extrusion(rounded(length, 2 * rail.y + 0.024, 0.014), -0.0095, 0.002, 0), slab(length - 0.028, 2 * tub, floor - 0.0045, 0, 0.01),
    ...ribs.map((x) => slab(0.0042, 2 * tub - 0.02, foot, floor, 0.0012, [x, 0])),
    ...[0.62, 0.05, -0.55].map((y) => slab(length - 0.05, 0.0042, foot, floor, 0.0012, [0, y * tub])),
    ...bolts.map(([x, y]) => upright(x, y, -0.0092, -0.004, 0.0082, 0.001)),
    ...ribs.flatMap((x) => sides.map((side) => bar([x, side * (tub - 0.001), floor + 0.012], [x, side * (rail.y + 0.004), -0.008], 0.0034))),
    ...chambers.flatMap((x) => [upright(x, plug.y, plug.z - 0.001, floor + 0.001, 0.0165, 0.001), sideways(x, outlet - 0.001, 0.02 - tub, 0.0145, 0.001)]));
  const holes = [
    box([2, 2, 0.1], 0, [0, 0, 0.05]),
    // One room above, and below it a pan with its own pick-up for each chamber.
    slab(length - 0.028 - 2 * wall, 2 * (tub - wall), -0.036, 0.01, 0.006),
    ...chambers.map((x) => slab(bay - 0.005, 2 * (tub - wall), floor, 0.01, 0.007, [x, 0])),
    ...bolts.map(([x, y]) => upright(x, y, -0.0092, -0.03, 0.0085)),
    ...chambers.flatMap((x) => [sideways(x, -tub - 0.05, 0.05 - tub, 0.0068), sideways(x, outlet, outlet - 0.03, 0.02), upright(x, plug.y, plug.z, plug.z - 0.03, 0.02), upright(x, plug.y, -0.03, -0.2, 0.0088)]),
  ];
  // Room for the nose of the starter beside the flange.
  if (spec.banks[0] !== 90) {
    const { at: [y, z], out } = starterSeat(sizes);
    holes.push(drum([sizes.back + out - 0.001, y, z - rail.z + 0.001], [sizes.back + 0.058, y, z - rail.z + 0.001], 0.0193, 0));
  }
  const pillars = trayBolts.map(([x, y]) => upright(x, y, floor - 0.001, tray.edge, 0.0062));
  const seats = chambers.flatMap((x) => sides.map((side) => upright(x + side * PICKUP.screw, PICKUP.y, floor - 0.001, floor, 0.007)));
  const machined = [
    box([2, 2, 0.002], 0), ...bolts.map(([x, y]) => upright(x, y, -0.0088, -0.0105, 0.0084)), ...trayBolts.map(([x, y]) => upright(x, y, tray.edge - 0.001, tray.edge + 0.001, 0.007)),
    ...chambers.flatMap((x) => [sideways(x, outlet + 0.0012, outlet - 0.002, 0.0135), upright(x, plug.y, plug.z + 0.0012, plug.z - 0.002, 0.0155)]),
  ];
  const sump = new Solid().put(sculpt(join(0, carve(0, raw, ...holes), ...pillars, ...seats), { finish: { ...FINISH.cast, colour: "#8f9294" }, machined, cell: 0.007, error: 0.0006 }));
  for (const [x, y] of bolts) sump.add(thread(6.4), DARK, place([x, y, 0])).add(thread(6.4), DARK, place([x, y, -0.0092], FLIPPED)).add(drilled(6.4, 0.0092), DARK, place([x, y, 0]));
  for (const [x, y] of trayBolts) sump.add(thread(5, 10), DARK, place([x, y, tray.edge]));
  const bayMiddle = (ribs[steps >> 1] + ribs[(steps >> 1) + 1]) / 2;
  return sump.add(raised(spec.id, 0.0095, 0.0014), FINISH.cast, place([bayMiddle + 0.0042 * spec.id.length, tub, -0.045], [Math.PI / 2, 0, Math.PI])).build();
}

const scavengeUnion = () => new Solid()
  .add(tube(0.0088, 0.0058, -0.012, 0, 20), { ...FINISH.anodisedBlue, pitch: 0.0015 })
  .add(turned([[0.0128, 0], [0.0136, 0.0004], [0.0136, 0.0016], [0.0128, 0.002]], 24), FINISH.rubber)
  .add(cut(circle(0.0155, 6), 0.007, [circle(0.0058, 16)], 0.0007), FINISH.anodisedBlue, place([0, 0, 0.0055]))
  .add(turned([[0.0105, 0.009], [0.0105, 0.0115], [0.0126, 0.0125], [0.0126, 0.022], [0.0119, 0.0228], [0.0105, 0.0228]], 24), { ...FINISH.anodisedBlue, pitch: 0.0016 })
  .add(turned([[0.0105, 0.0228], [0.0078, 0.0285], [0.0058, 0.0285], [0.0058, -0.012]], 24), FINISH.anodisedBlue)
  .build();
