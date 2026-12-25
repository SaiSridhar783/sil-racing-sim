// Brakes at all four corners: discs that float on their bells, monobloc calipers, cooling, and the sensors that watch wheel and disc.
// Shapes are drawn as in wheels.ts: z along the axle and away from the car, y away from the axle. z = 0 is the middle of the disc
// for everything that belongs to the caliper, and the wheel centre for the rest.

import { type BufferGeometry, MathUtils, Matrix4, Vector3 } from "three";
import { CALIPER, CORNER, DISCS, HUB, HUBS } from "./fit.ts";
import { hull } from "./loops.ts";
import type { Part, Place, System } from "./part.ts";
import { box, carve, drum, extrusion, type Field, grown, join, meet, moved, sculpt, spun } from "./sculpt.ts";
import {
  bolt, circle, cut, FINISH, type Finish, nut, pipe, place, type Point, rod, rounded, Solid, solid, type Spot, tube, turned,
} from "./shapes.ts";
import { type Corner, CORNERS, once, otherHand, polar, printed, put, ringOf, sheet, spin, way, wrapped } from "./wheels.ts";

const { sin, cos, PI, hypot } = Math;

// Disc and bell

/** The pins on which the disc floats: how many, their circle, their radius. */
const BOBBINS = { count: 12, circle: 0.1165, radius: 0.006 } as const;
/** Inner edge of the disc. */
const EYE = 0.125;
/** Rubbed bright by the pads from here outwards. */
const SWEPT = 0.1355;
const GAP = 0.0155;

const IRON: Finish = { colour: "#4c4a48", metal: 0.85, rough: 0.62, skin: "cast" };
const FACE: Finish = { colour: "#a9abad", metal: 1, rough: 0.3, skin: "turned" };
const HARD_BLACK: Finish = { colour: "#33363b", metal: 0.9, rough: 0.42, skin: "milled" };
const STAINLESS: Finish = { colour: "#b9bcc0", metal: 1, rough: 0.28, skin: "plain" };
const SEAL: Finish = { colour: "#15100f", metal: 0, rough: 0.7, skin: "rubber" };

/** Steel that was turned and has been hot since: brushed round the axis, with temper colours. */
function tempered(shape: BufferGeometry, finish: Finish, heat: (x: number, y: number, z: number) => number): BufferGeometry {
  const result = new Solid().add(shape, { ...finish, skin: "turned" }, undefined, heat).build();
  const skin = result.getAttribute("skin");
  const heated = new Solid().add(cut(circle(1, 3), 1), { ...finish, skin: "heated" }).build().getAttribute("skin").getX(0);
  for (let i = 0; i < skin.count; i++) skin.setX(i, heated);
  return result;
}

const disc = once((axle: 0 | 1): BufferGeometry => {
  const { radius, thickness } = DISCS[axle];
  const [half, plate] = [thickness / 2, (thickness - GAP) / 2];
  const shape = new Solid();
  // One rubbing face as a grid whose columns follow the curved grooves.
  const grooves = 10;
  const across = [0, 0.003, 0.024, 0.027, 0.22, 0.42, 0.61, 0.81];
  const columns = grooves * across.length;
  const [first, last] = [SWEPT + 0.004, radius - 0.0055];
  const rows = [SWEPT, first, first, 0.155, 0.171, last, last, radius - 0.001];
  const curve = (r: number) => 0.62 * ((r - SWEPT) / (radius - SWEPT)) ** 1.35;
  const spot = (up: 1 | -1) => (column: number, row: number): Spot => {
    const [groove, step] = [Math.floor(column / across.length), column % across.length];
    const cutIn = row > 1 && row < rows.length - 2 && (step === 1 || step === 2);
    const angle = (2 * PI * (groove + across[step])) / grooves + up * 0.16 - curve(rows[row]);
    return polar(rows[row], angle, up * (half - (cutIn ? 0.0009 : 0)));
  };
  const hot = (x: number, y: number) => {
    const r = hypot(x, y);
    const edge = Math.max(MathUtils.smoothstep(r, radius - 0.016, radius), 1 - MathUtils.smoothstep(r, SWEPT, SWEPT + 0.012));
    return 0.03 + 0.27 * edge * edge;
  };
  for (const up of [1, -1] as const) {
    const at = spot(up);
    // Seen from above, columns run to the right when the angle falls.
    const face = (from: number, to: number) => sheet(columns, to - from, (column, row) => at(up > 0 ? columns - column : column, from + row));
    shape.add(face(1, 5), FACE).put(tempered(face(0, 1), FACE, hot)).put(tempered(face(5, 7), FACE, hot));
  }
  for (const up of [1, -1]) {
    const wall = (points: Point[], finish: Finish) => shape.add(turned(up > 0 ? points : points.map(([r, z]): Point => [r, -z]).reverse(), 80), finish);
    wall([[radius, half - plate], [radius, half - 0.001], [radius - 0.001, half]], { ...IRON, colour: "#5d5751" });
    wall([[SWEPT, half], [SWEPT - 0.0008, half - 0.0009], [EYE + 0.001, half - 0.0009], [EYE, half - 0.002], [EYE, half - plate], [radius, half - plate]], IRON);
  }
  // The vanes between the two plates throw the air outwards.
  const vanes = 40;
  const sweep = (r: number) => 0.55 * ((r - EYE) / (radius - EYE)) ** 0.8;
  for (let i = 0; i < vanes; i++) {
    const outline = Array.from({ length: 10 }, (_, k): Point => {
      const side = k < 5 ? 1 : -1;
      const share = (k < 5 ? k : 9 - k) / 4;
      const r = EYE + 0.003 + share * (radius - EYE - 0.007);
      const [x, y] = polar(r, sweep(r) + (side * (0.0012 + 0.0012 * sin(PI * share))) / r, 0);
      return [x, y];
    });
    const walls = sheet(10, 1, (column, row) => {
      const [x, y] = outline[column % 10];
      return [x, y, (row - 0.5) * GAP];
    });
    shape.add(walls, IRON, spin((2 * PI * i) / vanes));
  }
  // Ears with slots: the disc may grow outwards with the heat, but not turn.
  const { circle: bolts, radius: pin, count } = BOBBINS;
  const slot = Array.from({ length: 7 }, (_, i): Point => [-(pin + 0.0003) * cos((i * PI) / 6), bolts + 0.0022 + (pin + 0.0003) * sin((i * PI) / 6)]);
  const ear: Point[] = [[0.0165, EYE + 0.0035], [-0.0165, EYE + 0.0035], [-0.0118, 0.1175], [-0.0112, 0.1095], [-0.0092, 0.1078], [-pin - 0.0003, 0.1078], ...slot, [pin + 0.0003, 0.1078], [0.0092, 0.1078], [0.0112, 0.1095], [0.0118, 0.1175]];
  for (let i = 0; i < count; i++) shape.add(cut(ear, 0.008), IRON, spin((2 * PI * i) / count).multiply(place([0, 0, 0.009])));
  return shape.build();
});

/** Letters that must read the right way round on both sides of the car are added to the finished hand. */
const discStamp = (axle: 0 | 1) => {
  const { radius, thickness } = DISCS[axle];
  return new Solid().add(wrapped(`MIN ${thickness * 1000 - 3}  ${radius * 2000}X${thickness * 1000}`, 0.0048, 0.1285, () => thickness / 2 - 0.0008, 0.0002), { ...FACE, rough: 0.5 }).build();
};

/** Billet aluminium. It stands on the flange of the hub and the wheel stands on it. */
function bell(): BufferGeometry {
  const { face } = HUB.flange;
  const { wheelFace, disc: middle } = CORNER;
  const [low, high] = [middle + 0.0132, middle + 0.0192];
  const { circle: bolts, count } = BOBBINS;
  const hat = spun([[HUB.spigot.radius + 0.0002, face], [HUB.spigot.radius + 0.0002, wheelFace], [0.091, wheelFace], [0.095, wheelFace - 0.004], [0.1035, high], [0.109, high], [0.109, low], [0.0985, low], [0.0905, face - 0.003], [0.088, face]]);
  const turnOf = (i: number) => spin((2 * PI * i) / count);
  const lugs = Array.from({ length: count }, (_, i) => moved(extrusion([[0.0175, 0.104], [0.0105, 0.114], [0.0098, 0.1235], [0.006, 0.1265], [-0.006, 0.1265], [-0.0098, 0.1235], [-0.0105, 0.114], [-0.0175, 0.104]], low, high, 0.0008), turnOf(i)));
  const windows = Array.from({ length: count }, (_, i) => moved(join(0, drum([-0.0055, 0.08, 0.0268], [-0.0055, 0.12, 0.0268], 0.006), drum([0.0055, 0.08, 0.0268], [0.0055, 0.12, 0.0268], 0.006), box([0.011, 0.04, 0.012], 0.001, [0, 0.1, 0.0268])), turnOf(i + 0.5)));
  const holes = Array.from({ length: count }, (_, i) => moved(drum([0, bolts, 0], [0, bolts, 0.03], BOBBINS.radius + 0.0002, 0), turnOf(i)));
  const { pins, screws } = HUB;
  for (let i = 0; i < pins.count; i++) {
    const at = spin((2 * PI * i) / pins.count);
    holes.push(moved(drum([0, pins.circle, 0.02], [0, pins.circle, 0.06], pins.radius + 0.0002, 0), at));
    const between = at.clone().multiply(spin(PI / screws.count)).multiply(place([0, screws.circle, wheelFace]));
    holes.push(moved(spun([[0, -0.02], [0.0033, -0.02], [0.0033, -0.0031], [0.0064, 0], [0.0064, 0.002], [0, 0.002]]), between));
  }
  const body = carve(0, carve(0.0018, join(0.003, hat, ...lugs), ...windows), ...holes);
  const machined = [spun([[0, 0.0365], [0.0862, 0.0365], [0.0862, 0.0375], [0, 0.0375]]), spun([[0, 0.0445], [0.0835, 0.0445], [0.0835, 0.046], [0, 0.046]])];
  return sculpt(body, { finish: HARD_BLACK, machined, cell: 0.003, error: 0.0008 });
}

const bellScrew = () => {
  const hexagon = circle(0.0023, 6);
  return new Solid()
    .add(turned([[0.003, -0.0031], [0.006, 0], [0.0032, 0]], 18), STAINLESS)
    .add(cut(circle(0.0033, 14), 0.003, [hexagon]), STAINLESS, place([0, 0, -0.0015]))
    .add(cut(hexagon, 0.0004), FINISH.black, place([0, 0, -0.0028]))
    .add(turned([[0, -0.018], [0.0024, -0.018], [0.003, -0.0165], [0.003, -0.0031]], 10), { ...STAINLESS, pitch: 0.001 })
    .build();
};

/** Height of the inboard face of the ears, seen from the wheel centre. */
const EAR = CORNER.disc + 0.005;
const bobbin = () => {
  const { radius } = BOBBINS;
  return solid(turned([
    [0, -0.002], [radius + 0.003, -0.002], [radius + 0.003, 0], [radius, 0], [radius, 0.0168], [radius - 0.0006, 0.0182],
    [0.0028, 0.0182], [0.0022, 0.012], [0, 0.012],
  ], 12), FINISH.turned);
};

const arcOf = (radius: number, from: number, to: number, steps: number): Point[] =>
  Array.from({ length: steps + 1 }, (_, i) => {
    const angle = MathUtils.degToRad(from + ((to - from) * i) / steps);
    return [radius * cos(angle), radius * sin(angle)];
  });
const halfClip = () => solid(cut([...arcOf(0.0092, -70, 250, 12), ...arcOf(0.0062, 250, -70, 10)], 0.0011), FINISH.bronze);
const circlip = () => {
  const lug = (side: number): Point[] => [[side * 0.0021, -0.0088], [side * 0.0048, -0.0088]];
  return solid(cut([...arcOf(0.0077, -52, 232, 9), ...lug(-1).reverse(), ...lug(-1).slice(0, 1), ...arcOf(0.0051, 246, -66, 8), ...lug(1)], 0.0009, [circle(0.0007, 6, [0.0034, -0.0076]), circle(0.0007, 6, [-0.0034, -0.0076])]), FINISH.black);
};

// Caliper. Leading pistons are smaller, so that the pads wear evenly. x grows towards the end where the disc enters.

const LEADING = [[{ size: 30, x: 0.0395 }, { size: 34, x: 0.004 }, { size: 38, x: -0.0355 }], [{ size: 34, x: 0.0215 }, { size: 38, x: -0.0193 }]] as const;
/** Half the length of a pad. */
const PAD = [0.058, 0.045] as const;
/** Everything is counted from the edge of the disc inwards or outwards. */
const levels = (axle: 0 | 1) => {
  const { radius, thickness } = DISCS[axle];
  return {
    radius,
    pistons: radius - 0.03,
    outside: radius + 0.0235,
    pins: radius + 0.0118,
    /** Friction material, back of the pad, body, piston crown and outside of the caliper: distances from the middle of the disc. */
    pad: thickness / 2 + 0.0005,
    back: thickness / 2 + 0.023,
    body: thickness / 2 + 0.0265,
    wall: thickness / 2 + 0.043,
    outer: thickness / 2 + 0.0545,
  };
};
/** Where the hydraulics are connected. */
const PORTS = { end: 0.098, pipe: 0.0205, bleed: 0.0235, banjo: 0.043 } as const;
const PAD_BOLT = 0.031;
const pistonAt = (axle: 0 | 1, x: number): Point => [x, Math.sqrt(levels(axle).pistons ** 2 - x * x)];

/** A strip between two radii, from -x to x. */
const band = (inner: number, outer: number, x: number, steps = 12): Point[] => {
  const line = (r: number) => Array.from({ length: steps + 1 }, (_, i): Point => [x - (2 * x * i) / steps, Math.sqrt(r * r - (x - (2 * x * i) / steps) ** 2)]);
  return [...line(outer), ...line(inner).reverse()];
};

const caliperBody = once((axle: 0 | 1): BufferGeometry => {
  const { radius, outside, back, body, wall, outer, pins } = levels(axle);
  const { half: stud, seat, inset } = CALIPER;
  const { end } = PORTS;
  const pistons = LEADING[axle].map(({ size, x }) => ({ size: size / 2000, at: pistonAt(axle, x) }));
  const inner = radius - 0.0585;
  const plate: Point[] = [...band(inner + 0.0015, outside + 0.004, 0.079).slice(0, 13), [-end, radius - 0.004], [-end, inner + 0.012], [-0.085, inner - 0.002], ...band(inner + 0.0015, outside + 0.004, 0.068).slice(13), [0.085, inner - 0.002], [end, inner + 0.012], [end, radius - 0.004]];
  const both = (make: (side: 1 | -1) => Field[]) => ([1, -1] as const).flatMap(make);
  const between = (side: number, a: number, b: number): [number, number] => (side > 0 ? [a, b] : [-b, -a]);
  const halves = both((side) => [
    extrusion(plate, ...between(side, body, wall), 0.003),
    ...pistons.map(({ size, at: [x, y] }) => drum([x, y, side * body], [x, y, side * outer], size + 0.0062, 0.0035)),
  ]);
  const posts = both((side) => [extrusion([[side * PAD[axle], inner + 0.002], [side * end, inner + 0.012], [side * end, radius - 0.004], [side * 0.079, outside + 0.002], [side * PAD[axle], outside + 0.006]], -wall, wall, 0.003)]);
  const bridge = extrusion(band(radius + 0.0045, outside + 0.004, 0.09), -wall, wall, 0.002);
  // Ears on the studs of the upright, and bosses for hose, bleed nipples and pipe.
  const ears = both((side) => [drum([side * stud, seat, -inset], [side * stud, radius - 0.004, -inset], 0.0128, 0.001)]);
  const banjo = drum([PORTS.banjo, radius - 0.007, -wall], [PORTS.banjo, radius - 0.007, -outer], 0.0088, 0.0015);
  // Ribs run from the pistons to the ends and carry the load.
  const plinth = both((side) => [extrusion(band(radius - 0.016, outside, 0.041), ...between(side, body, outer), 0.002)]);
  const ribs = both((side) => pistons.slice(1).map(({ at: [x, y] }, i) => {
    const [px, py] = pistons[i].at;
    return moved(box([hypot(px - x, py - y), 0.012, 0.006], 0.002), place([(x + px) / 2, (y + py) / 2 - 0.002, side * (outer - 0.004)], [0, 0, Math.atan2(py - y, px - x)]));
  }));
  const chamfer = 0.014;
  const envelope = grown(spun([[0.05, 0.0015 - outer], [outside - chamfer, -outer + 0.0015], [outside - 0.0015, -outer + chamfer + 0.006], [outside - 0.0015, outer - chamfer - 0.006], [outside - chamfer, outer - 0.0015], [0.05, outer - 0.0015]]), 0.0015);
  const raw = meet(join(0.0062, ...halves, ...posts, bridge, ...ears, banjo, ...ribs, ...plinth), envelope);

  const window = box([2 * PAD[axle] + 0.003, 0.12, 2 * body], 0.004, [0, radius + 0.03, 0]);
  const slots = both((side) => [
    // Air for the edge of the disc.
    box([0.0135, 0.05, 0.036], 0.0055, [side * (axle === 0 ? 0.077 : 0.071), radius + 0.012, 0.012]),
    // Metal taken off the ends, where it carries little.
    moved(box([0.03, 0.06, 0.024], 0.006), place([side * (end - 0.002), inner + 0.042, wall + 0.0095], [0, side * 0.32, 0])),
  ]);
  const soft = carve(0.0032, raw, window, ...slots);
  const gap = spun([[0, -DISCS[axle].thickness / 2 - 0.0028], [radius + 0.0042, -DISCS[axle].thickness / 2 - 0.0028], [radius + 0.0042, DISCS[axle].thickness / 2 + 0.0028], [0, DISCS[axle].thickness / 2 + 0.0028]]);
  const bay = extrusion([[PAD[axle] + 0.0006, 0.1], [PAD[axle] + 0.0006, 0.24], [-PAD[axle] - 0.0006, 0.24], [-PAD[axle] - 0.0006, 0.1]], -body, body, 0);
  const bores = both((side) => pistons.map(({ size, at: [x, y] }) => drum([x, y, 0], [x, y, side * (wall + 0.0065)], size + 0.0002, 0.001)));
  // Each bore has a groove for its seal.
  const grooves = both((side) => pistons.map(({ size, at: [x, y] }) => {
    const grow = (2000 * size) / NOMINAL;
    return drum([x, y, side * (back + SEAL_AT - 0.0002)], [x, y, side * (back + SEAL_AT + 0.0034 * grow)], 0.0206 * grow, 0);
  }));
  const studs = both((side) => [
    drum([side * stud, 0.1, -inset], [side * stud, 0.24, -inset], 0.0065, 0),
    drum([side * stud, NUT_SEAT, -inset], [side * stud, 0.26, -inset], 0.0122, 0.0005),
    box([0.034, 0.03, 0.034], 0, [side * stud, seat - 0.015, -inset]),
    drum([side * PAD_BOLT, pins, -0.1], [side * PAD_BOLT, pins, wall + 0.02], 0.0042, 0),
    drum([side * PAD_BOLT, pins, -0.1], [side * PAD_BOLT, pins, -wall + 0.001], 0.0078, 0),
  ]);
  const ends = both((side) => [box([0.02, 0.2, 0.3], 0, [side * (end + 0.01), 0.15, 0])]);
  const flats = [drum([PORTS.banjo, radius - 0.007, -outer], [PORTS.banjo, radius - 0.007, -outer - 0.02], 0.02, 0)];
  // Threads for the hose, the bleed nipples and the pipe.
  const ports = [
    drum([PORTS.banjo, radius - 0.007, -outer - 0.01], [PORTS.banjo, radius - 0.007, 0.0105 - outer], 0.0051, 0),
    ...both((side) => [
      drum([end - 0.0125, radius - PORTS.bleed, side * 0.046], [end + 0.01, radius - PORTS.bleed, side * 0.046], 0.0043, 0),
      drum([0.0065 - end, radius - PORTS.pipe, side * 0.046], [-end - 0.01, radius - PORTS.pipe, side * 0.046], 0.0047, 0),
    ]),
  ];
  const milled = [gap, bay, ...bores, ...grooves, ...studs, ...flats, ...ports];
  const trimmed = carve(0, soft, ...milled, ...ends);
  return sculpt(trimmed, { finish: GOLD, machined: milled.map((field) => grown(field, 0.0002)), cell: 0.0025, error: 0.0006 });
});

const GOLD: Finish = { ...FINISH.gold, colour: "#d9a413", rough: 0.33 };
/** Height above the axle where the nuts press on the caliper. */
const NUT_SEAT = 0.176;

function caliper(axle: 0 | 1, hand: 1 | -1): BufferGeometry {
  const { radius, outer } = levels(axle);
  const body = caliperBody(axle);
  const shape = new Solid().put(hand > 0 ? body : otherHand(body));
  const ink: Finish = { colour: "#101012", metal: 0.1, rough: 0.5, skin: "plain" };
  shape.add(wrapped("KALVOR", 0.0112, radius - 0.0045, () => outer, 0.0003), ink);
  const [x, y] = pistonAt(axle, LEADING[axle][1].x);
  shape.add(printed(axle === 0 ? "6P" : "4P", 0.008, 0.0003).translate(-0.0068, -0.004, 0), ink, place([hand * x, y, outer]));
  return shape.build();
}

// Inside the caliper. Pistons, seals, boots and caps stand on the back of the pad and look away from the disc.

const piston = (size: number) => {
  const r = size / 2000;
  return new Solid()
    .add(turned([[r - 0.0045, 0.0025], [r, 0.0028], [r, 0.0036], [r - 0.0012, 0.0038], [r - 0.0012, 0.0052], [r, 0.0054], [r, 0.0205], [r - 0.0012, 0.0217], [0, 0.0217]], 24), FINISH.turned)
    .add(turned([[0, 0.017], [r - 0.0065, 0.017], [r - 0.0045, 0.015], [r - 0.0045, 0.0025]], 24), FINISH.milled)
    .build();
};

/** Drawn for 34 mm. */
const NOMINAL = 34;
/** From the back of the pad to the groove of the seal. */
const SEAL_AT = 0.0115;
const seal = () => solid(turned([[0.0171, 0], [0.0204, 0], [0.0204, 0.0032], [0.0171, 0.0032], [0.0171, 0]], 24), { ...SEAL, colour: "#241a17" });
const boot = () =>
  solid(turned([[0.0162, 0], [0.0172, -0.0009], [0.0181, 0.0006], [0.019, -0.0009], [0.0202, -0.0004], [0.0202, 0.0009], [0.0162, 0.0012], [0.0162, 0]], 22), SEAL);
/** A ring of stainless steel with a ceramic face; its slots let air behind the pad. */
const cap = () => {
  const shape = new Solid();
  shape.add(tube(0.0124, 0.0098, 0.0022, 0.009, 14), STAINLESS);
  shape.add(tube(0.0158, 0.0098, 0.0012, 0.0026, 18), STAINLESS);
  for (let i = 0; i < 6; i++) shape.add(cut([...arcOf(0.0158, 4, 56, 3), ...arcOf(0.0098, 56, 4, 1)], 0.0013), { ...FINISH.ceramic, colour: "#cfc7b8" }, spin((i * PI) / 3).multiply(place([0, 0, 0.0006])));
  return shape.build();
};

function pad(axle: 0 | 1): BufferGeometry {
  const { radius, pins, pad: front, back } = levels(axle);
  const long = PAD[axle];
  const depth = back - front;
  const plate = 0.0062;
  const shape = new Solid();
  const ear = (side: number): Point[] => [[side * PAD_BOLT + 0.0105, radius - 0.0022], [side * PAD_BOLT + 0.0082, pins + 0.0035], [side * PAD_BOLT + 0.0045, pins + 0.0075], [side * PAD_BOLT - 0.0045, pins + 0.0075], [side * PAD_BOLT - 0.0082, pins + 0.0035], [side * PAD_BOLT - 0.0105, radius - 0.0022]];
  const top = band(radius - 0.056, radius - 0.0012, long - 0.0002);
  const outline = [top[0], ...ear(1), ...ear(-1), ...top.slice(12)];
  shape.add(cut(outline, plate, [1, -1].map((side) => circle(0.0044, 14, [side * PAD_BOLT, pins])), 0.0006), { colour: "#2f4a3a", metal: 0.3, rough: 0.5, skin: "plain" }, place([0, 0, depth - plate / 2]));
  // Two blocks of friction material with a slot between them.
  const compound: Finish = { colour: "#3b3734", metal: 0.25, rough: 0.85, skin: "cast" };
  const arc = (r: number, from: number, to: number) => Array.from({ length: 7 }, (_, i): Point => {
    const x = from + ((to - from) * i) / 6;
    return [x, Math.sqrt(r * r - x * x)];
  });
  for (const [from, to] of [[0.0012, long - 0.002], [0.002 - long, -0.0012]]) {
    shape.add(cut([...arc(radius - 0.0015, to, from), ...arc(radius - 0.0545, from, to)], depth - plate, [], 0.0012), compound, place([0, 0, (depth - plate) / 2]));
  }
  shape.add(printed(axle === 0 ? "K-29 FRONT" : "K-29 REAR", 0.0062, 0.0002), FINISH.ceramic, place([axle === 0 ? -0.027 : -0.024, radius - 0.0525, depth + 0.0001]));
  return shape.build();
}

const padBolt = (axle: 0 | 1) => {
  const { wall } = levels(axle);
  return bolt(8, 2 * wall * 1000 - 4, "socket", FINISH.titanium);
};

/** A leaf that sits under both pad bolts and presses the pads against the ends of their bay. */
function antiRattle(): BufferGeometry {
  const line: Point[] = [[0.0415, 0.0089], [0.039, 0.0071], [PAD_BOLT + 0.003, 0.0068], [PAD_BOLT - 0.003, 0.0068], [0.021, 0.0045], [0.012, 0.0027], [0.004, 0.0064]];
  const whole = [...line, ...line.map(([x, y]): Point => [-x, y]).reverse()];
  const strip = [...whole.map(([x, y]): Point => [x, y + 0.0007]), ...whole.toReversed()];
  const shape = new Solid();
  for (const z of [-0.0125, 0.0125]) shape.add(cut(strip, 0.014, [], 0.0002), STAINLESS, place([0, 0, z]));
  shape.add(cut(rounded(0.012, 0.0008, 0.0003, [0, 0.0066]), 0.014), STAINLESS);
  return shape.build();
}

// Hydraulics

/** Stands on the caliper, thread down. */
const bleedNipple = () =>
  new Solid()
    .add(turned([[0, -0.012], [0.001, -0.012], [0.0036, -0.0085], [0.0042, -0.0085], [0.0042, 0]], 14), FINISH.zinc)
    .add(cut(circle(0.0061, 6), 0.0065, [], 0.0004), FINISH.zinc, place([0, 0, 0.0036]))
    .add(turned([[0.0036, 0.0068], [0.0032, 0.0085], [0.0032, 0.0105], [0.0042, 0.0115], [0.0034, 0.0165], [0.0013, 0.0168], [0.0013, 0.01]], 14), FINISH.zinc)
    .build();
const nippleCap = () =>
  new Solid()
    .add(turned([[0.0036, 0.0086], [0.0052, 0.0086], [0.0054, 0.0115], [0.0046, 0.0165], [0.0042, 0.0185], [0, 0.0187]], 16), SEAL)
    .add(pipe([[0, 0.0045, 0.0105], [0, 0.011, 0.009], [0, 0.0125, 0.004], [0, 0.008, 0.0012], [0, 0.0045, 0.0022]], 0.0008, 12, 5), SEAL)
    .build();

/** Crosses over the edge of the disc at the lower end of the caliper and joins its halves. */
function bridgePipe(): BufferGeometry {
  const reach = 0.046;
  const shape = new Solid();
  const bend: Spot[] = [[0, 0.004, -reach], [0, 0.0105, -reach], [0, 0.0155, -reach + 0.004], [0, 0.0165, -reach + 0.013], [0, 0.0165, 0], [0, 0.0165, reach - 0.013], [0, 0.0155, reach - 0.004], [0, 0.0105, reach], [0, 0.004, reach]];
  shape.add(pipe(bend, 0.0023, 32, 7), STAINLESS);
  for (const z of [-reach, reach]) {
    const up: Spot = [-PI / 2, 0, 0];
    shape.add(cut(circle(0.0058, 6), 0.0062, [circle(0.0025, 10)], 0.0004), FINISH.zinc, place([0, 0.0032, z], up));
    shape.add(turned([[0.0046, -0.006], [0.0046, 0]], 12), { ...FINISH.zinc, pitch: 0.001 }, place([0, 0, z], up));
  }
  return shape.build();
}

/** Tubes of the subframes beside which the hoses end: a point on the left one in the car, how far the tube turns outwards towards the front, its radius. */
const FRAME_TUBES = [{ at: [1.598, 0.268, 0.42], turn: 0 }, { at: [-1.0505, 0.2588, 0.45], turn: Math.atan2(0.027, 0.079) }] as const;
const FRAME_TUBE = 0.0145;
/** The plate for the fitting lies against the outside of the tube; the hole for it is this far above. */
const HOLDER = { up: 0.05, thick: 0.004 } as const;
/** A fitting that goes through a plate: from the end of the hose to the plate, and to the seat for the pipe. */
const FITTING = { plate: 0.0233, seat: 0.0368 } as const;
/** Where the hoses end and the pipes of the car begin, left side, and the way the pipe leaves. */
export const HOSE_ENDS = FRAME_TUBES.map(({ at: [x, y, z], turn }) => {
  const inwards: Spot = [sin(turn), -cos(turn), 0];
  const from = FRAME_TUBE + HOLDER.thick + FITTING.plate - FITTING.seat;
  return { at: [x - from * inwards[0], y - from * inwards[1], z + HOLDER.up] as Spot, way: inwards };
});
/** Which way the hose leaves the caliper, turned about the axle. */
const BANJO_TURN = -2.04;

/** From the banjo on the caliper over the upper wishbone to the subframe. Drawn from the wheel centre of a left wheel: x backwards, y up, z outwards. */
const brakeHose = once((axle: 0 | 1): BufferGeometry => {
  const { x: axleAt, y: middle, z: high } = HUBS[axle];
  const seen = ([x, y, z]: Spot) => new Vector3(axleAt - x, z - high, y - middle);
  const { radius, outer } = levels(axle);
  const banjo = spin(MathUtils.degToRad(90 - CALIPER.rise)).multiply(place([PORTS.banjo, radius - 0.007, CORNER.disc - outer - 0.0011], [0, 0, BANJO_TURN]));
  const eye = 0.0055;
  const shape = new Solid();
  shape.add(cut(circle(0.0098, 20), 0.0104, [circle(0.0051, 16)], 0.0006), STAINLESS, banjo.clone().multiply(place([0, 0, -eye])));
  shape.add(turned([[0.0036, 0.008], [0.0036, 0.012], [0.0056, 0.0125], [0.0056, 0.0275], [0.0046, 0.0285], [0.0034, 0.0285]], 14), STAINLESS, banjo.clone().multiply(place([0, 0, -eye], [-PI / 2, 0, 0])));
  const { at, way: inwards } = HOSE_ENDS[axle];
  const leave = seen([axleAt + inwards[0], middle + inwards[1], high]);
  const end = seen(at).addScaledVector(leave, -FITTING.seat);
  const over: Spot[] = axle === 0 ? [[0.138, 0.705, 0.13], [0.135, 0.6, 0.15], [0.135, 0.46, 0.151]] : [[0.133, 0.69, 0.13], [0.124, 0.57, 0.152], [0.119, 0.43, 0.158]];
  const line = [
    ...[[0.026, -eye], [0.043, -eye - 0.001], [0.06, -0.0155]].map(([y, z]) => new Vector3(0, y, z).applyMatrix4(banjo)),
    ...over.map(([x, y, z]) => seen([axleAt + x, y, high + z])), end.clone().addScaledVector(leave, -0.035), end,
  ].map(({ x, y, z }): Spot => [x, y, z]);
  // Steel braid under a clear sleeve.
  shape.add(pipe(line, 0.0036, 48, 8), { colour: "#8f9499", metal: 0.95, rough: 0.34, skin: "carbon" });
  // Drawn along z from the end of the hose.
  const side = new Vector3(0, 1, 0);
  const on = (z: number) => new Matrix4().makeBasis(side.clone().cross(leave), side, leave).setPosition(end).multiply(place([0, 0, z]));
  shape.add(turned([[0.0034, -0.002], [0.0048, -0.002], [0.0056, -0.001], [0.0056, 0.012], [0.0036, 0.0125], [0.0036, 0.015]], 14), STAINLESS, on(0));
  shape.add(cut(circle(0.0088, 6), 0.0085, [], 0.0006), FINISH.anodisedBlue, on(FITTING.plate - 0.00425));
  shape.add(turned([[0.005, 0.023], [0.005, 0.036], [0.0042, FITTING.seat], [0.0024, FITTING.seat], [0, 0.034]], 14), { ...FINISH.anodisedBlue, pitch: 0.001 }, on(0));
  shape.add(cut(circle(0.0085, 6), 0.0042, [circle(0.005, 12)], 0.0004), FINISH.anodisedBlue, on(FITTING.plate + HOLDER.thick + 0.0021));
  return shape.build();
});

/** Seen along the tube, which lies at the origin: y away from the car, z up. A bent rod with two nuts ties the plate to it. */
function hoseHolder(): BufferGeometry {
  const leg = FRAME_TUBE + 0.0026;
  const face = FRAME_TUBE + HOLDER.thick;
  const outline = hull([...circle(0.0125, 20, [0, HOLDER.up]), ...rounded(0.025, 0.046, 0.005)]);
  const flat = place([0, FRAME_TUBE + HOLDER.thick / 2, 0], [PI / 2, 0, 0]);
  const shape = new Solid().add(cut(outline, HOLDER.thick, [circle(0.0052, 14, [0, HOLDER.up]), circle(0.0027, 10, [0, leg]), circle(0.0027, 10, [0, -leg])], 0.0006), FINISH.zinc, flat);
  const bend = Array.from({ length: 9 }, (_, i): Spot => [0, -leg * sin((i * PI) / 8), leg * cos((i * PI) / 8)]);
  shape.add(pipe([[0, face + 0.0075, leg], [0, face * 0.5, leg], ...bend, [0, face * 0.5, -leg], [0, face + 0.0075, -leg]], 0.0025, 28, 7), FINISH.steel);
  for (const up of [leg, -leg]) shape.put(nut(5), place([0, face, up], [-PI / 2, 0, 0]));
  return shape.build();
}

const banjoBolt = () =>
  new Solid()
    .put(bolt(10, 22, "hex", FINISH.zinc))
    .add(tube(0.0088, 0.0049, -0.0003, 0.0006, 18), FINISH.zinc)
    .build();
const copperWasher = () => solid(cut(circle(0.0076, 24), 0.0011, [circle(0.0051, 14)]), FINISH.copper);

// Mounting: the studs stand in the upright, z = 0 is its face.

const studLength = 0.0655;
const mountStud = () =>
  new Solid()
    .add(turned([[0, -0.02], [0.0048, -0.02], [0.006, -0.0186], [0.006, -0.001]], 16), { ...STAINLESS, pitch: 0.00175 })
    .add(turned([[0.006, -0.001], [0.0055, 0], [0.0055, 0.044], [0.006, 0.0445]], 16), STAINLESS)
    .add(turned([[0.006, 0.0445], [0.006, studLength - 0.0014], [0.0048, studLength]], 16), { ...STAINLESS, pitch: 0.00125 })
    .add(cut(circle(0.0048, 16), 0.002, [circle(0.0024, 6)]), STAINLESS, place([0, 0, studLength - 0.001]))
    .add(rod(0.0026, studLength - 0.003, studLength - 0.0019, 8), FINISH.black)
    .build();
/** Twelve-point with a flange and a squeezed top that grips the thread. */
const studNut = () => {
  const twelve = Array.from({ length: 24 }, (_, i): Point => circle(i % 2 ? 0.0082 : 0.0093, 24)[i]);
  return new Solid()
    .add(turned([[0.0062, 0], [0.0112, 0], [0.0112, 0.0014], [0.0092, 0.0026]], 22), { ...STAINLESS, colour: "#8c8f93" })
    .add(cut(twelve, 0.009, [circle(0.006, 14)], 0.0003), { ...STAINLESS, colour: "#8c8f93" }, place([0, 0, 0.0062]))
    .add(tube(0.0077, 0.006, 0.0106, 0.0128, 18), { ...STAINLESS, colour: "#8c8f93" })
    .build();
};

// Cooling. The duct is drawn with its intake at the top, and lies between upright and disc.

/** Behind the axle the upright has an opening for the neck of the duct: its direction in degrees up from straight ahead. */
const INTAKE = 146.6;
const DUCT = { back: -0.0447, wall: 0.0024, outer: 0.121, inner: 0.0605, neck: 0.0946, tube: 0.0255, mouth: -0.1145, bolts: 0.0665 } as const;
/** Angles from the neck at which it is bolted to the upright. */
const DUCT_BOLTS = [60, 180, -60] as const;
/** Where the arm of the duct holds the temperature sensor, seen along the axle. */
const HEAT = { angle: 60, radius: 0.147 } as const;

/** Drawn with its neck at the top. */
const coolingDuct = once<void>(() => {
  const { back, wall, outer, inner, neck, tube: size, mouth, bolts } = DUCT;
  const channel = (grow: number, from: number, to: number) => spun([[inner - grow, from], [outer + grow, from], [outer + grow, to], [inner - grow, to]]);
  const cone = moved(spun([[0, back - 0.0005], [size, back - 0.0005], [size + 0.004, back + 0.006], [0, back + 0.006]]), place([0, neck, 0]));
  const bead = moved(spun([[0, mouth + 0.002], [size + 0.0012, mouth + 0.002], [size + 0.0012, mouth + 0.005], [0, mouth + 0.005]]), place([0, neck, 0]));
  const pipeOf = (radius: number, from: number) => drum([0, neck, from], [0, neck, back + 0.004], radius, 0);
  const arm = moved(
    extrusion([[0.019, 0.112], [-0.019, 0.112], [-0.0098, HEAT.radius + 0.003], [-0.0058, HEAT.radius + 0.0085], [0.0058, HEAT.radius + 0.0085], [0.0098, HEAT.radius + 0.003]], back, back + 0.0045, 0.001),
    spin(MathUtils.degToRad(INTAKE - HEAT.angle)),
  );
  const [x, y] = polar(HEAT.radius, MathUtils.degToRad(90 + INTAKE - HEAT.angle), 0);
  const screws = DUCT_BOLTS.map((angle) => {
    const [a, b] = polar(bolts, MathUtils.degToRad(90 + angle), 0);
    return drum([a, b, back - 0.01], [a, b, back + 0.02], 0.0032, 0);
  });
  const skin = join(0, join(0.004, channel(0, back, -0.0262), arm), pipeOf(size, mouth), cone, bead);
  const air = join(0, channel(-wall, back + wall, 0), pipeOf(size - wall, mouth - 0.01));
  // The inner wall is low, to clear the flange of the hub.
  const low = drum([0, 0, -0.036], [0, 0, 0], inner + 0.006, 0);
  const body = carve(0, skin, air, low, ...screws, drum([x, y, -0.06], [x, y, -0.02], 0.0062, 0));
  return sculpt(body, { finish: FINISH.carbon, cell: 0.0024, error: 0.0005 });
});

/** Corrugated silicone over a wire spiral; its first end slides over the neck of the duct. */
function ductHose(): BufferGeometry {
  const { neck, tube: size } = DUCT;
  const line: Spot[] = [[0, neck, -0.1035], [0, neck, -0.125], [0, neck + 0.004, -0.15], [0, neck + 0.02, -0.178], [0, neck + 0.044, -0.198], [0, neck + 0.07, -0.21]];
  const around = 14;
  const skin = (radius: number, along: number, ribs: number) => {
    const shape = pipe(line, radius, along, around);
    const [at, normal] = [shape.getAttribute("position"), shape.getAttribute("normal")];
    for (let i = 0; i < at.count; i++) {
      const ring = Math.floor(i / (around + 1));
      const lift = ring > 5 && ring < along - 5 && ring % 2 ? ribs : 0;
      at.setXYZ(i, at.getX(i) + lift * normal.getX(i), at.getY(i) + lift * normal.getY(i), at.getZ(i) + lift * normal.getZ(i));
    }
    return shape;
  };
  const ribbed = skin(size + 0.0015, 48, 0.0024).toNonIndexed();
  ribbed.computeVertexNormals();
  const silicone: Finish = { colour: "#8f3414", metal: 0, rough: 0.62, skin: "rubber" };
  return new Solid().add(ribbed, silicone).add(turnedInside(skin(size + 0.0003, 14, 0)), { ...silicone, colour: "#4a2011" }).build();
}
/** The same surface seen from its other side. */
function turnedInside(shape: BufferGeometry): BufferGeometry {
  const flat = shape.toNonIndexed();
  const [at, normal] = [flat.getAttribute("position"), flat.getAttribute("normal")];
  for (const values of [at, normal]) {
    for (let i = 0; i < values.count; i += 3) {
      const [b, c] = [i + 1, i + 2].map((k) => new Vector3().fromBufferAttribute(values, k));
      values.setXYZ(i + 1, c.x, c.y, c.z);
      values.setXYZ(i + 2, b.x, b.y, b.z);
    }
  }
  for (let i = 0; i < normal.count; i++) normal.setXYZ(i, -normal.getX(i), -normal.getY(i), -normal.getZ(i));
  return flat;
}
/** Where the clamps sit on the hose, how far they lean with it, and how far they move when it comes apart. */
const CLAMPS: readonly { at: Spot; lean: number; away: number }[] = [
  { at: [0, DUCT.neck, -0.1085], lean: 0, away: -0.235 },
  { at: [0, DUCT.neck + 0.0645, -0.2078], lean: 1.11, away: -0.37 },
];

/** Stands in the outer end of the hose, z away from it. */
function ductInlet(): BufferGeometry {
  const { tube: size } = DUCT;
  const [rim, plate] = [0.043, 0.003];
  const shape = new Solid()
    .add(turned([[size - 0.002, -0.022], [size, -0.022], [size, 0]], 32), FINISH.carbon)
    .add(cut(circle(rim, 40), plate, [circle(size - 0.002, 32), ...circle(0.0355, 4, [0, 0], PI / 4).map((at) => circle(0.0024, 10, at))]), FINISH.carbon, place([0, 0, plate / 2]))
    .add(turned([[size - 0.002, 0], [size - 0.002, -0.022]], 32), FINISH.carbon);
  // A woven screen.
  for (let i = -4; i <= 4; i++) {
    const [at, reach] = [i * 0.0052, Math.sqrt((size - 0.002) ** 2 - (i * 0.0052) ** 2)];
    for (const turn of [0, PI / 2]) shape.add(turned([[0.0005, -reach], [0.0005, reach]], 4), STAINLESS, spin(turn).multiply(place([at, 0, turn ? -0.0045 : -0.0052], [PI / 2, 0, 0])));
  }
  return shape.build();
}

function hoseClamp(): BufferGeometry {
  const radius = DUCT.tube + 0.0021;
  const shape = new Solid().add(tube(radius + 0.0008, radius, -0.0045, 0.0045, 32), STAINLESS);
  shape.add(cut(rounded(0.015, 0.0085, 0.0018, [0, radius + 0.0045]), 0.0115, [], 0.0006), STAINLESS);
  shape.add(cut(circle(0.004, 6), 0.005, [], 0.0004), STAINLESS, place([0.0105, radius + 0.005, 0], [0, PI / 2, 0]));
  return shape.build();
}

// Sensors

const chamfered = (width: number, height: number, corner: number): Point[] => {
  const [x, y] = [width / 2, height / 2];
  return [[x, corner - y], [x, y - corner], [x - corner, y], [corner - x, y], [-x, y - corner], [-x, corner - y], [corner - x, -y], [x - corner, -y]];
};
/** A plug with its locking tab at the end of a cable, pointing along z. */
const plug = (shape: Solid, at: Spot, turn: Spot) => {
  const whole = place(at, turn);
  const add = (piece: BufferGeometry, finish: Finish, spot: Spot) => shape.add(piece, finish, whole.clone().multiply(place(spot)));
  add(cut(chamfered(0.0135, 0.0165, 0.003), 0.021, [], 0.0008), FINISH.plastic, [0, 0, 0.0125]);
  add(cut(chamfered(0.0158, 0.019, 0.0035), 0.004, [], 0.0006), FINISH.plastic, [0, 0, 0.02]);
  add(cut(chamfered(0.0062, 0.0028, 0.0008), 0.0135, [], 0.0004), { ...FINISH.plastic, colour: "#b33a12" }, [0, 0.0096, 0.011]);
  add(turned([[0.0024, -0.005], [0.0046, -0.004], [0.0052, 0.0025]], 12), SEAL, [0, 0, 0]);
  add(cut(chamfered(0.0098, 0.0125, 0.002), 0.001), { ...FINISH.plastic, colour: "#060607" }, [0, 0, 0.0234]);
};

/** Boss of the upright on which the wheel speed sensor stands: degrees up from straight ahead, height above the axle, distance of its bolt. */
const SPEED = { angle: 100, seat: 0.092, bolt: 0.0165 } as const;
const RING = (HUB.ring.from + HUB.ring.to) / 2;

/** One tooth for each step that crates/rig/src/sensors.rs counts. */
const TEETH = 48;
function speedRing(): BufferGeometry {
  const { radius, from, to } = HUB.ring;
  const teeth = Array.from({ length: TEETH }, (_, tooth) =>
    ([[0.02, radius - 0.0036], [0.07, radius], [0.43, radius], [0.48, radius - 0.0036]] as const).map(([share, r]): Point => {
      const angle = (2 * PI * (tooth + share)) / TEETH;
      return [r * cos(angle), r * sin(angle)];
    }),
  ).flat();
  const windows = circle(0.0445, 6).map((at) => circle(0.0042, 10, at));
  return new Solid()
    .add(cut(teeth, to - from, [circle(0.05, 36)]), FINISH.steel, place([0, 0, RING]))
    .add(cut(circle(0.0502, 36), 0.004, [circle(0.0361, 30), ...windows]), FINISH.steel, place([0, 0, to - 0.002]))
    .build();
}

/** Drawn with z towards its bolt, which is also the way the cable leaves; y away from the axle. */
const upwards: Spot = [-PI / 2, 0, 0];
const CABLE: readonly Spot[] = [[0, 0.114, 0], [0, 0.1195, 0.002], [0, 0.1235, 0.01], [0, 0.122, 0.024], [0, 0.117, 0.036], [0, 0.11, 0.047], [0, 0.1055, 0.055]];
function speedSensor(): BufferGeometry {
  const { seat, bolt: reach } = SPEED;
  const at = (y: number) => place([0, y, 0], upwards);
  const tip = HUB.ring.radius + 0.0011;
  const flange = hull([...circle(0.0098, 20), ...circle(0.0062, 14, [0, -reach])]);
  const shape = new Solid()
    .add(turned([[0, 0], [0.0042, 0], [0.0046, 0.0005], [0.0046, 0.004], [0.0056, 0.0042], [0.0056, seat - tip]], 18), STAINLESS, at(tip))
    .add(ringOf(0.0054, 0.0008, 5, 14), SEAL, at(seat - 0.005))
    .add(cut(flange, 0.004, [circle(0.0027, 10, [0, -reach])], 0.0005), FINISH.plastic, at(seat + 0.002))
    .add(turned([[0.0078, 0.004], [0.0074, 0.013], [0.006, 0.0145], [0.0042, 0.015], [0.0042, 0.0165], [0.0048, 0.017], [0.0036, 0.0185], [0.0036, 0.021], [0.0025, 0.023]], 16), FINISH.plastic, at(seat))
    .add(pipe(CABLE, 0.0022, 30, 7), { ...FINISH.plastic, rough: 0.7 });
  plug(shape, CABLE[CABLE.length - 1], [0.5, 0, 0]);
  return shape.build();
}

/** A sheet that lies on the flange of the sensor under the same bolt, with a clip for the cable. */
function sensorBracket(): BufferGeometry {
  const { seat, bolt: reach } = SPEED;
  const outline = hull([...circle(0.0108, 18), ...circle(0.0072, 12, [0, -reach]), [0.005, -0.0262], [-0.005, -0.0262]]);
  const [, y, z] = CABLE[3];
  return new Solid()
    .add(cut(outline, 0.0015, [circle(0.0081, 18), circle(0.0027, 10, [0, -reach])], 0.0002), FINISH.zinc, place([0, seat + 0.00475, 0], upwards))
    .add(cut(rounded(0.01, y - seat - 0.0065, 0.001, [0, (y + seat + 0.0015) / 2]), 0.0015, [], 0.0002), FINISH.zinc, place([0, 0, 0.0255]))
    .add(tube(0.0043, 0.0023, -0.004, 0.004, 14), SEAL, place([0, y - 0.0004, z + 0.0008], [0.32, 0, 0]))
    .add(tube(0.0048, 0.0042, -0.0028, 0.0028, 14), FINISH.zinc, place([0, y - 0.0004, z + 0.0008], [0.32, 0, 0]))
    .build();
}

/** Infrared: it looks at the rubbed face of the disc without touching it. z = 0 at its window. */
const heatSensor = () => {
  const shape = new Solid();
  shape.add(turned([[0, 0.0006], [0.0032, 0.0006], [0.0034, 0], [0.005, 0], [0.006, -0.0008], [0.006, -0.003]], 18), STAINLESS);
  shape.add(turned([[0.0032, 0.0008], [0, 0.0008]], 12), { colour: "#3a1230", metal: 0.6, rough: 0.08, skin: "plain" });
  shape.add(turned([[0.006, -0.032], [0.006, -0.003]], 18), { ...STAINLESS, pitch: 0.001 });
  shape.add(turned([[0.0025, -0.044], [0.004, -0.042], [0.0052, -0.0325], [0.006, -0.032]], 14), SEAL);
  for (const z of [-0.0047, -0.0147]) shape.add(cut(circle(0.0098, 6), 0.0042, [circle(0.0058, 14)], 0.0004), FINISH.zinc, place([0, 0, z]));
  shape.add(pipe([[0, 0, -0.042], [0, 0.0005, -0.055], [0, 0.008, -0.072], [0, 0.02, -0.088], [0, 0.026, -0.108], [0, 0.026, -0.125]], 0.002, 24, 7), { ...FINISH.plastic, colour: "#7a2b14", rough: 0.6 });
  plug(shape, [0, 0.026, -0.127], [PI, 0, 0]);
  return shape.build();
};

// The list

export function brakes(): System {
  const parts: Part[] = [];
  const axles = [0, 1] as const;
  const ends = ["Front", "Rear"] as const;
  const hands = [{ side: 1, name: "left" }, { side: -1, name: "right" }] as const;
  const { rise, half: stud, seat, inset } = CALIPER;
  const at = (corner: Corner, angle: number, spot: Spot, away: Spot, turn?: Spot): Place => ({
    at: put(corner, angle, spot, turn), away: way(corner, angle, away), out: way(corner, angle, [0, 0, 0.6]),
  });
  const everywhere = (make: (corner: Corner) => Place[]) => CORNERS.flatMap(make);
  const middle = CORNER.disc;
  /** Seen from the caliper: along the disc, away from the axle, away from its middle plane. */
  const on = (corner: Corner, [x, y, z]: Spot, away: Spot, turn?: Spot) => at(corner, rise, [x, y, middle + z], away, turn);
  const ring = (corner: Corner, count: number, radius: number, z: number, away: number, start = 0) =>
    Array.from({ length: count }, (_, i) => at(corner, 90 + start + (360 * i) / count, [0, radius, z], [0, 0, away]));
  /** The caliper leaves the disc straight away from the axle. */
  const clear = 0.25;
  /** What sits in the caliper rides along until its turn comes. `stops` say how far it is from its seat, and at which share of the way. */
  const riding = (corner: Corner, spot: Spot, stops: readonly (readonly [share: number, offset: Spot])[], turn?: Spot, grow = 1): Place => {
    const { at: seat, ...rest } = on(corner, spot, [0, clear, 0], turn);
    const home = (seat as Matrix4).clone().scale(new Vector3(grow, grow, grow));
    const moves = [...stops, [1.001, stops[stops.length - 1][1]] as const].map(([share, offset]) => ({ share, offset: way(corner, rise, offset) }));
    return {
      ...rest,
      at: (_, apart) => {
        const next = Math.max(1, moves.findIndex(({ share }) => share > apart));
        const [from, to] = [moves[next - 1], moves[next]];
        const { x, y, z } = from.offset.clone().lerp(to.offset, MathUtils.clamp((apart - from.share) / (to.share - from.share), 0, 1));
        return home.clone().premultiply(new Matrix4().makeTranslation(x, y, z));
      },
    };
  };

  for (const axle of axles) {
    for (const { side, name } of hands) {
      const { radius, thickness } = DISCS[axle];
      parts.push({
        group: "Discs", name: `${ends[axle]} ${name} brake disc`, spec: `Grey iron, ${radius * 2000} × ${thickness * 1000} mm, 40 curved vanes`,
        job: "Turns speed into heat. Its vanes work as a fan, which is why left and right discs are not the same.",
        shape: () => new Solid().put(side > 0 ? disc(axle) : otherHand(disc(axle))).put(discStamp(axle)).build(),
        places: [at({ axle, side }, 90, [0, 0, middle], [0, 0, 0.08])],
      });
    }
  }
  parts.push(
    { group: "Discs", name: "Disc bell", spec: "Aluminium 7075, hard anodised", job: "Carries the disc and is clamped between hub and wheel. Being thin, it lets little heat reach the bearings.", shape: bell, places: everywhere((corner) => [at(corner, 90, [0, 0, 0], [0, 0, 0.19])]) },
    { group: "Discs", name: "Bell screw", spec: "M6 × 18, countersunk", job: "Holds bell and disc on the hub while the wheel is off.", shape: bellScrew, places: everywhere((corner) => ring(corner, HUB.screws.count, HUB.screws.circle, CORNER.wheelFace - 0.0002, 0.33, 36)) },
    { group: "Discs", name: "Floating bobbin", spec: "Stainless steel, 12 mm", job: "Drives the disc but lets it slide outwards as it grows: a glowing disc is more than a millimetre larger.", shape: bobbin, places: everywhere((corner) => ring(corner, BOBBINS.count, BOBBINS.circle, EAR, 0.025)) },
    { group: "Discs", name: "Bobbin half clip", spec: "Spring bronze", job: "Presses lightly on the bell, so that the disc floats without rattling.", shape: halfClip, places: everywhere((corner) => ring(corner, BOBBINS.count, BOBBINS.circle, middle + 0.0199, 0.245)) },
    { group: "Discs", name: "Bobbin circlip", spec: "Spring steel, for a 12 mm pin", job: "Locks the bobbin in its place.", shape: circlip, places: everywhere((corner) => ring(corner, BOBBINS.count, BOBBINS.circle, EAR + 0.0163, 0.285)) },
  );

  // Calipers
  for (const axle of axles) {
    for (const { side, name } of hands) {
      parts.push({
        group: "Calipers", name: `${ends[axle]} ${name} caliper`, spec: `Milled from one block of aluminium, ${axle === 0 ? "six" : "four"} pistons`,
        job: "Squeezes the disc from both sides. One piece without a joint bends less, so the pedal stays firm.",
        shape: () => caliper(axle, side), places: [on({ axle, side }, [0, 0, 0], [0, clear, 0])],
      });
    }
  }
  const bores = LEADING.flatMap((row, axle) => row.map(({ size, x }) => ({ size, x, axle: axle as 0 | 1 })));
  /**
   * Every piston twice, on both sides of the disc. `z` counts from the back of the pad. With the pads gone they come out of their bores
   * towards the disc, leave the caliper downwards and spread out in the order in which they were fitted.
   */
  const behind = (chosen: typeof bores, z: number, away: number, scaled = false) =>
    CORNERS.flatMap((corner) => chosen.filter(({ axle }) => axle === corner.axle).flatMap(({ size, x, axle }) => [1, -1].map((face) => {
      const [along, up] = pistonAt(axle, x);
      const out = -0.0205 * face;
      return riding(corner, [along, up, face * (levels(axle).back + z)], [[0.45, [0, 0, 0]], [0.6, [0, 0, out]], [0.8, [0, -0.145, out]], [1, [0, -0.145, face * away]]],
        face > 0 ? undefined : [0, PI, 0], scaled ? size / NOMINAL : 1);
    })));
  for (const size of [30, 34, 38] as const) {
    parts.push({
      group: "Pistons", name: `Piston, ${size} mm`, spec: "Nickel-plated aluminium, hollow", inside: true,
      job: ["The smallest ones sit where the disc enters, because the pad digs in there by itself.", "Pushes with more than a tonne when the driver stamps on the pedal.", "The largest ones sit where the disc leaves, so that the pad wears evenly."][(size - 30) / 4],
      shape: () => piston(size), places: behind(bores.filter((bore) => bore.size === size), 0, 0.1),
    });
  }
  parts.push(
    { group: "Pistons", name: "Piston seal", spec: "Square section, 30, 34 and 38 mm", job: "Twists a little when the piston moves out and pulls it back afterwards, so that the pads let go of the disc.", inside: true, shape: seal, places: behind(bores, SEAL_AT, 0.152, true) },
    { group: "Pistons", name: "Dust boot", spec: "Silicone, for 30, 34 and 38 mm", job: "Keeps pad dust away from the polished piston.", inside: true, shape: boot, places: behind(bores, 0.0024, 0.142, true) },
    { group: "Pistons", name: "Heat shield cap", spec: "Stainless steel and ceramic", job: "Touches the pad with little area and lets air through, so that the brake fluid does not boil.", inside: true, shape: cap, places: behind(bores, 0, 0.066, true) },
  );
  for (const axle of axles) {
    parts.push({
      group: "Pads", name: `${ends[axle]} brake pad`, spec: `Sintered compound, 16.3 mm on a steel plate`,
      job: "Pressed against the disc at up to 800 °C. A new set lasts a race of several hours.",
      shape: () => pad(axle),
      places: CORNERS.filter((corner) => corner.axle === axle).flatMap((corner) => [1, -1].map((face) =>
        riding(corner, [0, 0, face * levels(axle).pad], [[0.25, [0, 0, 0]], [0.6, [0, 0.105, 0]], [1, [0, 0.105, face * 0.024]]], face > 0 ? undefined : [0, PI, 0]))),
    });
  }
  parts.push(
    { group: "Pads", name: "Pad retaining bolt", spec: "Titanium, M8 × 115", job: "The pads hang on two of these. Take them out and the pads lift away without touching the caliper.", shape: () => padBolt(0), places: everywhere((corner) => [1, -1].map((side) => riding(corner, [side * PAD_BOLT, levels(corner.axle).pins, -levels(corner.axle).wall + 0.001], [[0, [0, 0, 0]], [0.2, [0, 0, -0.13]], [1, [0, 0, -0.19]]], [PI, 0, 0]))) },
    { group: "Pads", name: "Anti-rattle spring", spec: "Stainless steel leaf", job: "Presses the pads down, so that they do not clatter while the brakes are off.", shape: antiRattle, places: everywhere((corner) => [riding(corner, [0, DISCS[corner.axle].radius, 0], [[0.18, [0, 0, 0]], [0.5, [0, 0.17, 0]]])]) },
  );

  // Hydraulics
  const onEnd = (z: number, down: number) => (corner: Corner) => {
    const { radius } = levels(corner.axle);
    return [1, -1].map((face) => riding(corner, [PORTS.end + z, radius - PORTS.bleed, face * 0.046], [[0.1, [0, 0, 0]], [0.6, [down, 0, 0]]], [0, PI / 2, 0]));
  };
  const onBanjo = (depth: number, away: number, turn: Spot = [0, 0, 0]) => (corner: Corner) => {
    const { radius, outer } = levels(corner.axle);
    return [on(corner, [PORTS.banjo, radius - 0.007, -outer - depth], [0, clear, -away], turn)];
  };
  parts.push(
    ...axles.flatMap((axle) => hands.map(({ side, name }): Part => ({
      group: "Hydraulics", name: `${ends[axle]} ${name} brake hose`, spec: "PTFE in steel braid, 7 mm", job: "Follows the wheel up, down and round the bend. The braid keeps it from swelling under 100 bar.",
      shape: () => new Solid().put(side > 0 ? brakeHose(axle) : otherHand(brakeHose(axle))).build(), places: [at({ axle, side }, 90, [0, 0, 0], [0, 0.19, -0.16])],
    }))),
    {
      group: "Hydraulics", name: "Hose bracket", spec: "Zinc-plated steel, with a bent M5 rod", job: "Ties the end of the hose to the frame. Here the soft hose ends and the steel pipe of the car begins.", shape: hoseHolder,
      places: CORNERS.map(({ axle, side }): Place => {
        const { at: [x, y, z], turn } = FRAME_TUBES[axle];
        return { at: place([x, side * y, z], [0, 0, side > 0 ? turn : PI - turn]), away: new Vector3(0, -side * 0.05, 0.2), out: new Vector3(0, side * 0.6, 0) };
      }),
    },
    { group: "Hydraulics", name: "Banjo bolt", spec: "M10 × 1, hollow", job: "Clamps the hose to the caliper; the fluid flows through its middle.", shape: banjoBolt, places: everywhere(onBanjo(0.0132, 0.145, [PI, 0, 0])) },
    { group: "Hydraulics", name: "Copper sealing washer", spec: "10 × 15 × 1 mm", job: "Soft enough to fill every scratch. It is used once and then thrown away.", shape: copperWasher, places: everywhere((corner) => [...onBanjo(0.00055, 0.04)(corner), ...onBanjo(0.01265, 0.11)(corner)]) },
    { group: "Hydraulics", name: "Bridge pipe", spec: "Stainless steel, 4.6 mm", job: "Takes the pressure across the disc to the outer pistons.", shape: bridgePipe, places: everywhere((corner) => [riding(corner, [-PORTS.end, levels(corner.axle).radius - PORTS.pipe, 0], [[0.1, [0, 0, 0]], [0.6, [-0.05, 0, 0]]], [0, 0, PI / 2])]) },
    { group: "Hydraulics", name: "Bleed nipple", spec: "M8, 11 mm spanner", job: "Opened to let air out. It sits at the top end, where the bubbles collect.", shape: bleedNipple, places: everywhere(onEnd(0, 0.035)) },
    { group: "Hydraulics", name: "Bleed nipple cap", spec: "Rubber", job: "Keeps dirt out of the nipple.", shape: nippleCap, places: everywhere(onEnd(0, 0.065)) },
    { group: "Mounting", name: "Caliper stud", spec: `M12, ${Math.round(studLength * 1000)} mm above the upright`, job: "Stays in the upright, so that the soft thread there does not wear out.", shape: mountStud, places: everywhere((corner) => [1, -1].map((side) => on(corner, [side * stud, seat, -inset], [0, 0, 0], [-PI / 2, 0, 0]))) },
    { group: "Mounting", name: "Caliper nut", spec: "M12 × 1.25, twelve-point, self-locking", job: "Two of these hold the caliper against more force than the weight of the whole car.", shape: studNut, places: everywhere((corner) => [1, -1].map((side) => on(corner, [side * stud, NUT_SEAT, -inset], [0, clear + 0.09, 0], [-PI / 2, 0, 0]))) },
  );

  // Cooling
  const onDuct = (corner: Corner, spot: Spot, away: Spot, turn?: Spot) => at(corner, INTAKE, spot, away, turn);
  parts.push(
    ...hands.map(({ side, name }): Part => ({
      group: "Cooling", name: `Brake duct, ${name}`, spec: "Carbon fibre", job: "Reaches through the upright and blows cold air into the eye of the disc; the vanes throw it out at the edge.",
      shape: () => new Solid().put(side > 0 ? coolingDuct() : otherHand(coolingDuct())).build(), places: CORNERS.filter((corner) => corner.side === side).map((corner) => onDuct(corner, [0, 0, 0], [0, 0, -0.17])),
    })),
    { group: "Cooling", name: "Duct bolt", spec: "M6 × 16", job: "Holds the duct on the upright.", shape: () => bolt(6, 16), places: everywhere((corner) => DUCT_BOLTS.map((angle) => at(corner, INTAKE + angle, [0, DUCT.bolts, DUCT.back + DUCT.wall], [0, 0, -0.085]))) },
    { group: "Cooling", name: "Duct hose", spec: "Silicone on a wire spiral, 55 mm", job: "Brings the air to the duct and gives way when wheel and suspension move.", shape: ductHose, places: everywhere((corner) => [onDuct(corner, [0, 0, 0], [0, 0, -0.29])]) },
    { group: "Cooling", name: "Duct inlet", spec: "Carbon fibre, with a wire screen", job: "Plugs into the air channel of the bodywork. The screen keeps stones and scraps of rubber out of the brake.", shape: ductInlet, places: everywhere((corner) => [onDuct(corner, [0, DUCT.neck + 0.0712, -0.2105], [0, 0.05, -0.4], [-2.003, 0, 0])]) },
    { group: "Cooling", name: "Hose clamp", spec: "Stainless steel, worm drive", job: "Squeezes the hose onto the duct.", shape: hoseClamp, places: everywhere((corner) => CLAMPS.map(({ at: spot, lean, away }) => onDuct(corner, spot, [0, 0, away], [lean, 0, 0]))) },
  );

  // Sensors
  const onSpeed = (z: number, away: number) => everywhere((corner) => [at(corner, SPEED.angle, [0, z, RING], [0, away, -0.24], [0, -PI / 2, 0])]);
  parts.push(
    { group: "Sensors", name: "Disc temperature sensor", spec: "Infrared, up to 1,000 °C", job: "Looks at the disc from 15 mm away. The engineers use it to choose how much air the ducts let in.", shape: heatSensor, places: everywhere((corner) => [at(corner, HEAT.angle, [0, HEAT.radius, DUCT.back + 0.0073], [0, 0.09, -0.12])]) },
    { group: "Sensors", name: "Wheel speed ring", spec: `Steel, ${TEETH} teeth`, job: "Turns with the hub. Each tooth that passes the sensor gives one pulse.", shape: speedRing, places: everywhere((corner) => [at(corner, 90, [0, 0, 0], [0, 0, -0.33])]) },
    { group: "Sensors", name: "Wheel speed sensor", spec: "Hall effect, 1.1 mm from the teeth", job: "Tells ABS and traction control how fast this wheel turns. You can unplug exactly this one in the Break tab.", shape: speedSensor, places: onSpeed(0, 0.05) },
    { group: "Sensors", name: "Sensor bracket", spec: "Sheet steel with a rubber-lined clip", job: "Holds the cable, so that it does not shake itself loose from the sensor.", shape: sensorBracket, places: onSpeed(0, 0.1) },
    { group: "Sensors", name: "Sensor bolt", spec: "M5 × 16", job: "Holds sensor and bracket on the upright. Undo this one to clean brake dust off the tip.", shape: () => bolt(5, 16), places: everywhere((corner) => [at(corner, SPEED.angle, [-SPEED.bolt, SPEED.seat + 0.0055, RING], [0, 0.15, -0.24], upwards)]) },
  );
  return { id: "brakes", name: "Brakes", origin: [0, 0, 0], out: [0, 0, 0], parts };
}
