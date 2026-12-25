// The upper half of an engine: heads, valves, camshafts, timing drive, covers and ignition.
// Heights called z are measured from the deck along the bore, unless a comment says otherwise.

import { BufferAttribute, BufferGeometry, CircleGeometry, LatheGeometry, Matrix4, Path, RingGeometry, Shape, ShapeGeometry, Vector2, Vector3 } from "three";
import { type Cylinder, litres } from "./engines.ts";
import { around, hull, Loop } from "./loops.ts";
import { type Part, type Place, SECTION } from "./part.ts";
import { bar, box, carve, drum, extrusion, type Field, join, meet, moved, sculpt } from "./sculpt.ts";
import { block, circle, cut, FINISH, type Finish, lettering, pipe, place, type Point, rod, rounded, Solid, solid, type Spot, tube, turned as spun } from "./shapes.ts";
import { arc, type Bank, HEAD, type Sizes, TIMING } from "./sizes.ts";

const DEGREE = Math.PI / 180;
/** Seats sit this far above the deck, in the sloping roof of the chamber. */
const SEAT = 0.008;
const LIFT = 0.0115;
/** Half the angle over which a lobe keeps its valve open, in degrees of the camshaft. */
const OPEN = 80;

const CAM = {
  base: 0.015, journal: 0.0125, lobe: 0.0135,
  /** Along the shaft: a bearing in the head, and its cap. */
  saddle: 0.026, cap: 0.021,
  /** Distance of the inner cap bolt from the shaft, and height of the feet of a cap. */
  bolt: 0.0195, foot: 0.011,
};
/** Along the valve, measured from the camshaft: top of the bucket, end of the stem, floor under the spring. */
const TRAIN = { bucket: CAM.base, stem: CAM.base + 0.0033, floor: 0.06, spring: 0.0245 };
const STUD = { seat: 0.064, well: 0.0089 };
const PLUG = { seat: 0.032, well: 0.0125, tube: 0.0145, top: 0.16 };
const COVER = { rim: HEAD.top + 0.0012, flange: 0.146, top: 0.1695, valley: 0.162 };

/** 8 mm roller chain. */
const CHAIN = { pitch: 0.008, teeth: 16, roller: 0.0025, plate: 0.0034 };
/** Along the crank, measured from the front of the block: face of the timing case, seat of the cover bolts, face of the cover. */
const CASE = { face: 0.005, bolts: 0.036, cover: TIMING.cover - 0.0025, wall: 0.0055 };

const DARK: Finish = { colour: "#08080a", metal: 0, rough: 0.95, skin: "plain" };
const NYLON: Finish = { colour: "#4a3b22", metal: 0, rough: 0.5, skin: "plain" };
const GRAPHITE: Finish = { colour: "#3a3c40", metal: 0.6, rough: 0.6, skin: "plain" };

const ALONG_BANK = SECTION.put([0, 0, 0]);
/** For outlines seen along a bank: drawn in its y and z, `thickness` along its x. */
const acrossBank = ({ frame }: Bank, at: Spot, turn = 0) => frame.put(at).multiply(ALONG_BANK).multiply(place([0, 0, 0], [0, 0, turn]));
const sides = [1, -1] as const;
/** A threaded hole, seen from above: too small for a casting. */
const thread = (size: number) => new CircleGeometry(size / 2000, 10).translate(0, 0, 0.0003);

/** Spins a profile, without the empty triangles that it leaves on the axis. */
function turned(profile: readonly Point[], segments = 32): BufferGeometry {
  const shape = spun(profile, segments);
  const at = shape.getAttribute("position");
  const onAxis = (i: number) => Math.hypot(at.getX(i), at.getY(i)) < 1e-9;
  const corners = [...shape.index!.array];
  return shape.setIndex(corners.filter((_, i) => {
    const first = i - (i % 3);
    return corners.slice(first, first + 3).filter(onAxis).length < 2;
  }));
}

/** Leaves out the face that looks up (1) or down (-1), where another part hides it. */
function without(plate: BufferGeometry, face: 1 | -1): BufferGeometry {
  const normal = plate.getAttribute("normal");
  return plate.setIndex(Array.from({ length: normal.count }, (_, i) => i).filter((i) => face * normal.getZ(i - (i % 3)) < 0.9));
}

/** Like turned(), but the profile flows without edges. */
const flowing = (profile: readonly Point[], segments: number) => new LatheGeometry(profile.map((point) => new Vector2(...point)), segments).rotateX(Math.PI / 2);

/** The upper face of a plate, for places where the rest of it cannot be seen. */
function sheet(outline: readonly Point[], holes: readonly (readonly Point[])[] = []): BufferGeometry {
  const points = (line: readonly Point[]) => line.map(([x, y]) => new Vector2(x, y));
  const face = new Shape(points(outline));
  face.holes.push(...holes.map((hole) => new Path(points(hole))));
  return new ShapeGeometry(face);
}

/** Lift of a valve `turn` degrees of the camshaft away from full lift, and how fast it changes per radian. */
function lobe(turn: number): { lift: number; speed: number } {
  const u = turn / OPEN;
  if (Math.abs(u) >= 1) return { lift: 0, speed: 0 };
  return { lift: LIFT * (1 - u * u) ** 2, speed: (-4 * LIFT * u * (1 - u * u)) / (OPEN * DEGREE) };
}

interface Valve {
  /** 1 = towards the inside of the vee. */
  side: 1 | -1;
  /** Offset of each of the two valves from the middle of the cylinder. */
  x: number;
  /** Middle of the seat. */
  y: number;
  radius: number;
  /** Radians between valve and bore. */
  lean: number;
  /** Seat to camshaft. */
  reach: number;
  /** Degrees of the crank from firing to full lift. */
  peak: number;
  /** The oval in which the ports of a cylinder end: half the distance between its two centres, and their radius. */
  mouth: { apart: number; radius: number };
}

interface Head {
  intake: Valve;
  exhaust: Valve;
  tappet: number;
  /** Half the width of the box around the camshafts. */
  wall: number;
  stud: number;
  /** Distance of the outer cap bolt from the camshaft. */
  outerBolt: number;
  /** Bolts of the valve cover, from the middle of the bank. */
  rim: readonly Point[];
}

function headOf({ spec: { bore }, width, length, flow, banks }: Sizes): Head {
  const valve = (side: 1 | -1, x: number, radius: number, peak: number, mouth: Point): Valve => {
    const [y, up] = [0.21 * bore, HEAD.cam.up - SEAT];
    const across = HEAD.cam.across - y;
    return {
      side, x: x * bore, y: side * y, radius: radius * bore, lean: Math.atan2(across, up), reach: Math.hypot(across, up), peak,
      mouth: { apart: mouth[0] * bore, radius: mouth[1] * bore },
    };
  };
  const wall = Math.max(0.079, width / 2 + 0.0135);
  const stud = width / 2 - 0.012;
  const steps = banks[0].cylinders.length;
  const along = Array.from({ length: steps + 1 }, (_, i) => (i / steps - 0.5) * (length - 0.03));
  const rim = along.flatMap((x) => sides.map((side): Point => [x, side * (wall + 0.0055)]));
  return {
    intake: valve(flow, 0.205, 0.195, 470, [0.148, 0.187]), exhaust: valve(flow === 1 ? -1 : 1, 0.185, 0.165, 250, [0.078, 0.152]),
    tappet: 0.18 * bore, wall, stud, outerBolt: Math.max(CAM.bolt, stud - HEAD.cam.across + 0.0125), rim,
  };
}

/** Cell of the castings that are repeated at every cylinder. */
const GRAIN = 0.0035;

/** Corners of a small round part. Twelve cylinders have three times the valves of four, so each gets fewer. */
const smoothness = ({ spec }: Sizes) => Math.max(11, Math.min(24, Math.round(130 / spec.firing.length - 2.5)));

/** Corners of the round parts of the valve gear, which people look at from close by. */
const roundness = ({ spec }: Sizes) => (spec.firing.length > 8 ? 22 : 26);

/** How far the castings may stray from their shape. Again, the largest engines get the coarser ones. */
const slack = ({ spec }: Sizes) => (spec.firing.length > 6 ? 0.0008 : 0.0006);

/** What tells the two banks apart in a name. */
const hand = ({ spec }: Sizes, index: number) => (spec.banks.length === 1 ? "" : `, ${spec.banks[index] > 0 ? "left" : "right"} bank`);

/** From the seat of a valve up its stem; the shape stands on the seat. */
const onSeat = ({ side, y, lean }: Valve, x: number, up = 0) => place([x, y, SEAT], [-side * lean, 0, 0]).multiply(place([0, 0, up]));

export function topEnd(sizes: Sizes): Part[] {
  const { banks, deck, length, lift } = sizes;
  const head = headOf(sizes);
  const { intake, exhaust, tappet, stud } = head;
  const mm = (metres: number) => (metres * 1000).toFixed(1).replace(/\.0$/, "");
  const [smooth, round] = [smoothness(sizes), roundness(sizes)];
  const parts: Part[] = [];

  // Where things sit. Everything above the deck leaves along the bore.
  const up = (bank: Bank, away: number) => bank.frame.way(0, 0, lift + away);
  const perBank = (away: number, at: (bank: Bank) => Matrix4): Place[] => banks.map((bank) => ({ at: at(bank), away: up(bank, away) }));
  const onBank = (away: number, spots: readonly Spot[], turn?: Spot): Place[] =>
    banks.flatMap((bank) => spots.map(([x, y, z]) => ({ at: bank.frame.put([bank.centre + x, y, deck + z], turn), away: up(bank, away) })));
  const perCylinder = (away: number, [x, y, z]: Spot, turn?: Spot): Place[] =>
    banks.flatMap((bank) => bank.cylinders.map((cylinder) => ({ at: bank.frame.put([bank.side * cylinder.x + x, y, deck + z], turn), away: up(bank, away) })));
  const opened = (valve: Valve, { fires }: Cylinder, crank: number) => {
    const turn = ((((crank - fires - valve.peak) % 720) + 1080) % 720) - 360;
    return lobe(turn / 2).lift;
  };
  /** One per valve. `share` = how much of the lift it follows; `turns` = several copies around the stem. */
  const perValve = (valves: readonly Valve[], away: number, height: (valve: Valve) => number, share: 0 | 1 = 0, turns: readonly number[] = [0]): Place[] =>
    banks.flatMap((bank) => bank.cylinders.flatMap((cylinder) => valves.flatMap((valve) => sides.flatMap((side) => turns.map((turn): Place => {
      const seat = bank.frame.put([0, 0, deck]).multiply(onSeat(valve, bank.side * cylinder.x + side * valve.x, height(valve)));
      const at = (down: number) => seat.clone().multiply(place([0, 0, -down], [0, 0, turn]));
      return { at: share ? (crank, apart) => at(opened(valve, cylinder, crank) * (1 - apart)) : at(0), away: up(bank, away) };
    })))));
  const both = [intake, exhaust];
  const fromCam = (distance: number) => ({ reach }: Valve) => reach - distance;
  const gaps = banks[0].gaps.map((x) => x - banks[0].centre);
  const studs = gaps.flatMap((x) => sides.map((side): Spot => [x, side * stud, 0]));

  // Heads
  const group = "Cylinder heads";
  parts.push(
    { group, name: "Head gasket", spec: "Three layers of steel, 0.8 mm", job: "Seals 100 bar of combustion between water and oil. The beads around the bores work like springs.", shape: () => headGasket(sizes, head), places: perBank(0.198, ({ frame, centre }) => frame.put([centre, 0, deck])) },
    { group, name: "Head dowel", spec: "13 mm, hollow", job: "Keeps the head exactly over the bores; the stud runs through it.", inside: true, shape: () => solid(tube(0.0065, 0.0053, -0.006, 0.006, 20), FINISH.steel), places: onBank(0.183, [studs[0], studs[studs.length - 1]]) },
    { group, name: "Cylinder head", spec: `Cast aluminium, ${4 * banks[0].cylinders.length} valves`, casing: true, job: "Closes the cylinders and lets them breathe. Gas goes in on one side and leaves on the other.", shape: () => castHead(sizes, head), places: perBank(0.35, ({ frame, centre }) => frame.put([centre, 0, deck])) },
    { group, name: "Head stud", spec: "M10 × 105, rolled threads", job: "Pulls the head onto the gasket. A stud stretches straight, a bolt would also twist.", inside: true, shape: () => headStud(smooth), places: onBank(0.238, studs) },
    { group, name: "Head stud washer", spec: "Hardened and ground", job: "Keeps the nut from digging into the aluminium.", inside: true, shape: () => solid(tube(0.0088, 0.0053, 0, 0.0016, smooth), FINISH.turned), places: onBank(0.432, studs.map(([x, y]) => [x, y, STUD.seat])) },
    { group, name: "Head stud nut", spec: "M10, twelve-point", job: "Tightened in three steps from the middle of the head outwards.", inside: true, shape: twelvePointNut, places: onBank(0.446, studs.map(([x, y]) => [x, y, STUD.seat + 0.0016])) },
    {
      group, name: "Freeze plug", spec: "25 mm steel cup", job: "Closes the hole through which the foundry shook out the sand core of the water jacket.",
      shape: () => solid(turned([[0.0126, -0.005], [0.0126, 0.0002], [0.0118, 0.001], [0.0108, 0.0002], [0.0108, -0.003], [0, -0.0036]], 24), FINISH.zinc),
      places: banks.map((bank) => ({ at: bank.frame.put([bank.centre - (bank.side * length) / 2, 0.032, deck + HEAD.ports], [0, (-bank.side * Math.PI) / 2, 0]), away: up(bank, 0.35).add(new Vector3(-0.05, 0, 0)) })),
    },
    {
      group, name: "Camshaft end plug", spec: "Aluminium cup with rubber lip", job: "Seals the rear end of the camshaft tunnel.",
      shape: () => new Solid().add(turned([[0.0121, 0], [0.0121, 0.0042], [0.0112, 0.005], [0.0092, 0.005], [0.0082, 0.003], [0, 0.003]], 24), FINISH.milled).add(turned([[0.0121, 0.001], [0.0125, 0.0015], [0.0125, 0.003], [0.0121, 0.0035]], 24), FINISH.rubber).build(),
      places: banks.flatMap((bank) => sides.map((side) => ({ at: bank.frame.put([bank.centre - bank.side * (length / 2 - 0.0045), side * HEAD.cam.across, deck + HEAD.cam.up], [0, (-bank.side * Math.PI) / 2, 0]), away: up(bank, 0.58).add(new Vector3(-0.06, 0, 0)) }))),
    },
  );

  // Valves
  const valves = "Valves";
  parts.push(
    { group: valves, name: "Intake valve", spec: `Titanium, ${mm(2 * intake.radius)} mm head, 6 mm stem`, job: "Lets the mixture in. Light, because the spring has to bring it back dozens of times a second.", inside: true, shape: () => poppet(intake, FINISH.titanium, round), places: perValve([intake], 0.21, () => 0, 1) },
    { group: valves, name: "Exhaust valve", spec: `Nickel steel, ${mm(2 * exhaust.radius)} mm head, sodium-filled`, job: "Lets the burnt gas out and glows doing it. Liquid sodium in the stem carries heat away from the head.", inside: true, shape: () => poppet(exhaust, FINISH.exhaust, round), places: perValve([exhaust], 0.21, () => 0, 1) },
    { group: valves, name: "Intake valve seat", spec: "Sintered steel, 45°", job: "The hard ring the valve closes against.", inside: true, shape: () => seatRing(intake, round), places: perValve([intake], 0.325, () => 0) },
    { group: valves, name: "Exhaust valve seat", spec: "Copper-beryllium, 45°", job: "Carries most of the heat from the valve into the water jacket.", inside: true, shape: () => seatRing(exhaust, round, FINISH.bronze), places: perValve([exhaust], 0.325, () => 0) },
    { group: valves, name: "Valve guide", spec: "Bronze, 38 mm", job: "Keeps the stem straight, with 0.03 mm of play.", inside: true, shape: () => solid(turned([[0.0045, 0], [0.0055, 0.004], [0.0055, 0.0265], [0.0068, 0.0272], [0.0048, 0.038], [0.0031, 0.038]], 11), FINISH.bronze), places: perValve(both, 0.452, fromCam(TRAIN.floor + 0.028)) },
    { group: valves, name: "Spring seat", spec: "Hardened steel", job: "Centres the spring and keeps it from wearing into the head.", inside: true, shape: () => solid(turned([[tappet - 0.0022, 0], [tappet - 0.0022, 0.0012], [0.0072, 0.0012]], 20), FINISH.steel), places: perValve(both, 0.468, fromCam(TRAIN.floor)) },
    { group: valves, name: "Valve stem seal", spec: "Fluorocarbon rubber, garter spring", job: "Lets just enough oil down the stem to keep it sliding.", inside: true, shape: () => new Solid().add(turned([[0.0062, 0], [0.0062, 0.006], [0.005, 0.0076]], 10), FINISH.rubber).add(turned([[0.0055, 0.0076], [0.0055, 0.0092]], 10), FINISH.steel).add(turned([[0.0055, 0.0092], [0.0046, 0.0112], [0.0031, 0.0115]], 10), FINISH.rubber).build(), places: perValve(both, 0.474, fromCam(TRAIN.floor - 0.0015)) },
    { group: valves, name: "Valve spring", spec: `${mm(TRAIN.floor - TRAIN.spring)} mm, chrome-silicon wire`, job: "Closes the valve and keeps the bucket on the cam, up to the red line.", inside: true, shape: () => coil(tappet - 0.0046, round), places: springs() },
    { group: valves, name: "Spring retainer", spec: "Titanium", job: "The spring pushes against it, and it pulls the valve shut.", inside: true, shape: () => retainer(tappet, round), places: perValve(both, 0.508, fromCam(TRAIN.spring + 0.0025), 1) },
    { group: valves, name: "Valve collet", spec: "Two per valve, hardened", job: "Two half cones wedge the retainer to a groove in the stem. The harder the spring pulls, the tighter they sit.", inside: true, shape: collet, places: perValve(both, 0.523, fromCam(TRAIN.spring + 0.0022), 1, [0, Math.PI]) },
    { group: valves, name: "Bucket tappet", spec: `${mm(2 * tappet)} mm steel, carbon-coated`, job: "Takes the sideways rub of the cam so that the valve only feels a push.", inside: true, shape: () => bucket(tappet, 6 + round), places: perValve(both, 0.552, fromCam(TRAIN.bucket), 1) },
  );
  function springs(): Place[] {
    return perValve(both, 0.493, fromCam(TRAIN.floor - 0.0012)).map((still, i): Place => {
      const free = TRAIN.floor - 0.0012 - TRAIN.spring;
      const perHead = 2;
      const cylinder = banks.flatMap(({ cylinders }) => cylinders)[Math.floor(i / (both.length * perHead))];
      const valve = both[Math.floor(i / perHead) % both.length];
      const seat = still.at as Matrix4;
      return { ...still, at: (crank, apart) => seat.clone().scale(new Vector3(1, 1, 1 - (opened(valve, cylinder, crank) * (1 - apart)) / free)) };
    });
  }

  // Camshafts
  const camshafts = "Camshafts";
  banks.forEach((bank, index) => {
    for (const [name, valve, job] of [
      ["Intake camshaft", intake, "Opens the intake valves. The shape of its lobes decides at which speed the engine pulls hardest."],
      ["Exhaust camshaft", exhaust, "Opens the exhaust valves while the piston is still on its way down, so the gas rushes out by itself."],
    ] as const) {
      parts.push({
        group: camshafts, name: `${name}${hand(sizes, index)}`, spec: `Hollow steel, ${mm(LIFT)} mm lift, 269° at 1 mm`, job, inside: true,
        shape: () => camshaft(sizes, bank, index, valve),
        places: [{ at: (crank) => acrossBank(bank, [0, valve.side * HEAD.cam.across, deck + HEAD.cam.up], (bank.side * -crank * DEGREE) / 2), away: up(bank, 0.582) }],
      });
    }
  });
  const caps = sides.flatMap((side) => gaps.map((x): Spot => [x, side * HEAD.cam.across, HEAD.cam.up]));
  const turnedOut = (spots: readonly Spot[], away: number, offset: Spot = [0, 0, 0]): Place[] =>
    banks.flatMap((bank) => spots.map(([x, y, z]) => ({ at: bank.frame.put([bank.centre + x, y, deck + z], [0, 0, y > 0 ? 0 : Math.PI]).multiply(place(offset)), away: up(bank, away) })));
  parts.push(
    { group: camshafts, name: "Camshaft cap", spec: "Aluminium, line-bored with its head", job: "Holds the camshaft down. Each cap fits only its own place, so they are numbered.", inside: true, shape: () => camCap(head), places: turnedOut(caps, 0.628) },
    { group: camshafts, name: "Camshaft cap bolt", spec: "M6 × 30", job: "Loosened a little at a time, because the valve springs push the camshaft up.", inside: true, shape: () => slimBolt(6, 30, 6), places: [-CAM.bolt, head.outerBolt].flatMap((y) => turnedOut(caps, 0.68, [0, y, CAM.foot])) },
  );

  parts.push(...timingDrive(sizes, head));

  // Covers
  const covers = "Valve covers";
  const wells = banks[0].cylinders.map(({ x }): Spot => [banks[0].side * x - banks[0].centre, 0, 0]);
  const rim = head.rim.map(([x, y]): Spot => [x, y, COVER.flange]);
  parts.push(
    { group: covers, name: "Spark plug tube", spec: "Drawn aluminium, pressed in", job: "Keeps the oil around the camshafts away from the plugs.", inside: true, shape: () => solid(tube(PLUG.tube, PLUG.well, 0.052, PLUG.top, 8 + smooth), FINISH.milled), places: perCylinder(0.5, [0, 0, 0]) },
    { group: covers, name: "Plug tube seal", spec: "Rubber lip, 29 mm", job: "Seals the tube against the valve cover.", inside: true, shape: () => solid(turned([[0.0144, 0], [0.0168, 0], [0.0168, 0.004], [0.0158, 0.0045], [0.0144, 0.003]], 6 + smooth), FINISH.rubber), places: perCylinder(0.679, [0, 0, PLUG.top - 0.0045]) },
    { group: covers, name: "Valve cover gasket", spec: "Moulded silicone", job: "Reusable, but nobody does. A weeping one drips oil onto the exhaust.", shape: () => coverGasket(sizes, head), places: perBank(0.708, ({ frame, centre }) => frame.put([centre, 0, deck + HEAD.top])) },
    { group: covers, name: "Valve cover", spec: "Cast magnesium, red wrinkle paint", casing: true, job: "Keeps the oil in. The fins are milled bare after painting.", shape: () => valveCover(sizes, head, wells), places: perBank(0.722, ({ frame, centre }) => frame.put([centre, 0, deck])) },
    { group: covers, name: "Valve cover washer", spec: "Aluminium with rubber face", job: "Lets the bolt press softly, so the thin cover does not warp.", shape: () => solid(tube(0.0064, 0.0031, 0, 0.0012, smooth), FINISH.milled), places: onBank(0.775, rim) },
    { group: covers, name: "Valve cover bolt", spec: "M6 × 25, socket head", job: "Tightened crosswise to 10 newton metres, hand-tight with a short key.", shape: () => capScrew(6, 25, smooth), places: onBank(0.815, rim.map(([x, y, z]) => [x, y, z + 0.0012])) },
    { group: covers, name: "Oil filler cap", spec: "Anodised billet, quarter turn", job: "Fresh oil goes in here. The knurled rim is for greasy gloves.", shape: fillerCap, places: onBank(0.762, [[0, HEAD.cam.across, 0.1775]]).slice(0, 1) },
  );
  if (banks.length === 2) parts.push({ group: covers, name: "Breather union", spec: "Dash-10, anodised", job: "Gas that leaks past the pistons leaves here for the catch tank.", shape: breather, places: onBank(0.762, [[0, HEAD.cam.across, 0.1775]]).slice(1) });

  // Ignition
  const ignition = "Ignition";
  parts.push(
    { group: ignition, name: "Spark plug", spec: "M12 × 1.25, iridium tip", job: "Fires a spark of 30,000 volts across a gap of 0.6 mm.", shape: () => sparkPlug(Math.max(15, smooth)), places: perCylinder(0.95, [0, 0, PLUG.seat]) },
    { group: ignition, name: "Spark plug washer", spec: "Crushable steel ring", job: "Flattens once to seal, and tells the mechanic's hand when to stop.", inside: true, shape: () => solid(tube(0.0085, 0.0062, 0, 0.0014, 22), FINISH.zinc), places: perCylinder(0.915, [0, 0, PLUG.seat]) },
    { group: ignition, name: "Ignition coil", spec: "Pencil coil, one per cylinder", job: "Turns 14 volts into 30,000, right on top of the plug, so there are no leads that can break down.", shape: () => ignitionCoil(smooth), places: perCylinder(0.967, [0, 0, COVER.valley + 0.0015]) },
    { group: ignition, name: "Coil bolt", spec: "M6 × 20", job: "Holds the coil against the vibration of the engine.", shape: () => capScrew(6, 20, smooth), places: perCylinder(1.012, [0.0235, 0, COVER.valley + 0.0075]) },
  );
  banks.forEach((bank, index) => parts.push({
    group: ignition, name: `Coil loom${hand(sizes, index)}`, spec: "Three wires per coil, braided sleeve", job: "Carries the fire command from the engine computer to every coil.",
    shape: () => coilLoom(wells, length, bank.side), places: perBank(1.045, ({ frame, centre }) => frame.put([centre, 0, deck])).slice(index, index + 1),
  }));
  return parts;
}

// Heads

function headGasket({ length, width, spec: { bore }, banks }: Sizes, { stud }: Head): BufferGeometry {
  const [{ cylinders, centre, side, gaps }] = banks;
  const middles = cylinders.map(({ x }) => side * x - centre);
  const water = middles.flatMap((x) => sides.flatMap((across) => sides.map((end) => circle(0.0042, 6, [x + end * 0.2 * bore, across * (bore / 2 + 0.0085)]))));
  const studs = gaps.flatMap((x) => sides.map((across) => circle(0.0062, 10, [x - centre, across * stud])));
  const sheet = cut(rounded(length - 0.001, width - 0.001, 0.006), 0.0008, [...middles.map((x) => circle(bore / 2 + 0.001, 32, [x, 0])), ...water, ...studs]);
  const gasket = new Solid().add(sheet, { ...FINISH.steel, colour: "#7d8790" });
  const bead = new RingGeometry(bore / 2 + 0.0008, bore / 2 + 0.0038, 32, 1).translate(0, 0, 0.0006);
  for (const x of middles) for (const face of [0, Math.PI]) gasket.add(bead, FINISH.turned, place([x, 0, 0], [face, 0, 0]));
  return gasket.build();
}

/** Keeps what lies between two places along x. */
function between(shape: BufferGeometry, low: number, high: number): BufferGeometry {
  const names = Object.keys(shape.attributes);
  const widths = names.map((name) => shape.getAttribute(name).itemSize);
  const kept: number[][] = [];
  const corner = (i: number) => names.flatMap((name, n) => Array.from({ length: widths[n] }, (_, k) => shape.getAttribute(name).getComponent(i, k)));
  const x = names.slice(0, names.indexOf("position")).reduce((sum, _, n) => sum + widths[n], 0);
  const clip = (polygon: number[][], inside: (corner: number[]) => number) => polygon.flatMap((a, i) => {
    const b = polygon[(i + 1) % polygon.length];
    const [from, to] = [inside(a), inside(b)];
    const crossing = from * to < 0 ? [a.map((v, k) => v + ((b[k] - v) * from) / (from - to))] : [];
    return from >= 0 ? [a, ...crossing] : crossing;
  });
  for (let i = 0; i < shape.getAttribute("position").count; i += 3) {
    const polygon = clip(clip([corner(i), corner(i + 1), corner(i + 2)], (c) => c[x] - low), (c) => high - c[x]);
    for (let k = 2; k < polygon.length; k++) kept.push(polygon[0], polygon[k - 1], polygon[k]);
  }
  const part = new BufferGeometry();
  names.forEach((name, n) => {
    const start = widths.slice(0, n).reduce((sum, width) => sum + width, 0);
    part.setAttribute(name, new BufferAttribute(new Float32Array(kept.flatMap((c) => c.slice(start, start + widths[n]))), widths[n]));
  });
  return part;
}

/** Heads and covers look the same at every cylinder, so two of them are cast and what lies between is repeated. */
function repeated(cast: BufferGeometry, pitch: number, cylinders: number): BufferGeometry {
  const row = new Solid();
  const shift = (i: number) => new Matrix4().makeTranslation((i - (cylinders - 2) / 2) * pitch, 0, 0);
  const middle = between(cast, -pitch / 2, pitch / 2);
  row.put(between(cast, -1, -pitch / 2), shift(0)).put(between(cast, pitch / 2, 1), shift(cylinders - 2));
  for (let i = 0; i < cylinders - 1; i++) row.put(middle, shift(i));
  return row.build();
}

/** Thickness of the plates the roof of a chamber is cut from: as deep as the valve seats. */
const ROOF = 0.0064;

/** One slope of the roof, with the openings for its two valves and half of the plug hole. */
function chamberRoof(valve: Valve, bore: number): BufferGeometry {
  const { side, x, y, radius, lean } = valve;
  // Seen along the valves the round chamber is an ellipse.
  const flat = ([px, py]: Point): Point => [px, (y - py) / Math.cos(lean)];
  const outline = [...arc(bore / 2 - 0.0001, 0, side * 180, 22), ...arc(0.0061, side * 180, 0, 8)].map(flat);
  const openings = sides.map((along) => circle(radius + 0.0007, 20, [along * x, 0]));
  const roof = new Solid().add(sheet(outline, openings), FINISH.milled, onSeat(valve, 0).multiply(place([0, 0, 0], [Math.PI, 0, 0])));
  const recess = turned([[radius * 0.72, ROOF - 0.0001], [radius + 0.0007, ROOF - 0.0001], [radius + 0.0007, 0]], 20);
  for (const along of sides) roof.add(recess, FINISH.milled, onSeat(valve, along * x));
  return roof.build();
}

function castHead(sizes: Sizes, head: Head): BufferGeometry {
  const { spec, width, length, flow, banks, layout } = sizes;
  const { intake, exhaust, tappet, wall, stud, outerBolt, rim } = head;
  const { bore } = spec;
  const { pitch } = layout;
  const half = width / 2;
  // Two cylinders.
  const [middles, gaps, end] = [[-pitch / 2, pitch / 2], [-pitch, 0, pitch], pitch + 0.015];
  const ears = gaps.flatMap((x) => sides.map((across): Point => [x, across * Math.abs(rim[0][1])]));
  const valves = middles.flatMap((middle) => [intake, exhaust].flatMap((valve) => sides.map((across) => ({ valve, middle, x: middle + across * valve.x }))));
  /** A drum around the stem, between two heights above the seat. */
  const bored = (valve: Valve, x: number, from: number, to: number, radius: number) => moved(drum([0, 0, from], [0, 0, to], radius, 0), onSeat(valve, x));
  const camLines = (radius: number, from: number, to: number) => sides.map((side) => {
    const [y, z] = [side * HEAD.cam.across, HEAD.cam.up];
    return drum([from, y, z], [to, y, z], radius, 0);
  });
  const studWells = gaps.flatMap((x) => sides.map((across): Spot => [x, across * stud, STUD.seat]));
  const bay = pitch - CAM.saddle;

  const profile: Point[] = [[half - 0.0045, 0], [half - 0.0045, 0.058], [half + 0.001, 0.0645], [half + 0.001, 0.074], [wall, 0.1], [wall, HEAD.top + 0.002]];
  const cast = join(0.005,
    moved(extrusion([...profile, ...profile.toReversed().map(([y, z]): Point => [-y, z])], -end, end, 0), ALONG_BANK),
    box([2 * end, width, 0.016], 0, [0, 0, 0.006]),
    ...studWells.map(([x, y]) => bar([x, y, 0.004], [x, y, 0.066], 0.0105)),
    ...ears.map(([x, y]) => bar([x, y, 0.112], [x, y, HEAD.top], 0.0072)),
    ...middles.flatMap((middle) => sides.map((along) => {
      const x = middle + along * 0.3 * bore;
      return bar([x, -flow * (half - 0.004), 0.07], [x, -flow * (wall - 0.002), 0.106], 0.005);
    })));
  // The intake side is one long milled face, the exhaust side has a pad per port.
  const pads = middles.map((x) => box([0.72 * bore + 0.0195, 0.02, 0.053], 0, [x, -flow * (half - 0.009), HEAD.ports]));
  const face = box([2 * end, 0.02, 0.074], 0, [0, flow * (half - 0.009), 0.037]);
  const raw = join(0, cast, ...pads, face, box([2 * end, 2 * wall + 0.008, 0.011], 0, [0, 0, HEAD.top - 0.0045]));

  // The tunnel around the camshafts: a shelf that carries the buckets, a groove along its middle and gutters for the oil outside.
  const [inner, gutter] = [wall - 0.0055, HEAD.cam.across - 0.004 + tappet + 0.004];
  const tunnel = middles.flatMap((x) => [
    box([bay, 2 * inner, 0.1], 0, [x, 0, 0.112 + 0.05]),
    box([bay, 0.03, 0.1], 0, [x, 0, 0.102 + 0.05]),
    ...sides.map((across) => box([bay, inner - gutter, 0.1], 0, [x, (across * (inner + gutter)) / 2, 0.1 + 0.05])),
    ...camLines(0.0285, x - bay / 2, x + bay / 2),
  ]);

  // The bridges between the valves are two millimetres wide. The roof is cut from plates, and cast only behind them.
  const roof = (valve: Valve) => moved(box([1, 1, 1], 0, [0, 0, -0.5]), onSeat(valve, 0, ROOF - 0.0004));
  const pockets = middles.map((x) => drum([x, 0, -0.01], [x, 0, 0.04], bore / 2 - 0.0005, 0));
  const chambers = meet(meet(join(0, ...pockets), roof(intake)), roof(exhaust));
  const ports = valves.flatMap(({ valve, middle, x }) => {
    const [from, bend] = [0.004, 0.029].map((up): Spot => new Vector3(0, 0, up).applyMatrix4(onSeat(valve, x)).toArray());
    const { apart, radius } = valve.mouth;
    return [
      drum(from, bend, valve.radius * 0.78, 0),
      bar(bend, [middle + Math.sign(x - middle) * apart, valve.side * (half - 0.004), HEAD.ports], valve.radius * 0.78, radius * 0.84),
    ];
  });
  // Both ports of a cylinder end in one oval mouth.
  const mouths = middles.flatMap((x) => [intake, exhaust].flatMap((valve) => {
    const { apart, radius } = valve.mouth;
    const [from, to] = [half - 0.012, half + 0.01].map((y) => valve.side * y);
    return [
      ...sides.map((along) => drum([x + along * apart, from, HEAD.ports], [x + along * apart, to, HEAD.ports], radius, 0)),
      box([2 * apart, 0.022, 2 * radius], 0, [x, (from + to) / 2, HEAD.ports]),
    ];
  }));
  const faces = [
    box([1, 1, 0.1], 0, [0, 0, -0.05]), box([1, 1, 0.1], 0, [0, 0, HEAD.top + 0.05]),
    ...sides.flatMap((across) => [box([1, 0.1, 0.078], 0, [0, across * (half + 0.05), 0.039]), box([0.1, 1, 1], 0, [across * (end + 0.05), 0, 0])]),
  ];
  const plugs = middles.map((x) => drum([x, 0, PLUG.seat], [x, 0, 0.2], PLUG.well, 0));
  const threads = middles.map((x) => drum([x, 0, 0.004], [x, 0, PLUG.seat + 0.001], 0.0064, 0));
  const outlets = sides.map((along) => drum([along * (end - 0.03), -0.032, HEAD.ports], [along * (end + 0.01), -0.032, HEAD.ports], 0.0135, 0));
  const cores = sides.map((along) => drum([along * (end - 0.006), 0.032, HEAD.ports], [along * (end + 0.01), 0.032, HEAD.ports], 0.0125, 0));

  const body = carve(0, raw,
    ...tunnel, ...faces, chambers, ...ports, ...mouths, ...plugs, ...threads, ...outlets, ...cores,
    ...valves.map(({ valve, x }) => bored(valve, x, valve.reach - TRAIN.floor, 0.2, tappet + 0.0004)),
    box([1, 2 * inner, 0.1], 0, [0, 0, HEAD.cam.up + 0.05]), ...camLines(CAM.journal, -1, 1),
    ...studWells.map(([x, y, z]) => drum([x, y, z], [x, y, 0.2], STUD.well, 0)));
  const machined = [
    box([1, 1, 0.002], 0), box([1, 1, 0.002], 0, [0, 0, HEAD.top]),
    ...sides.flatMap((across) => [box([1, 0.002, 0.078], 0, [0, across * half, 0.039]), box([0.002, 1, 1], 0, [across * end, 0, 0])]),
    box([1, 2 * (wall - 0.006), 0.002], 0, [0, 0, HEAD.cam.up]),
    ...middles.map((x) => drum([x, 0, -0.002], [x, 0, 0.04], bore / 2, 0)), ...camLines(CAM.journal + 0.001, -1, 1), ...plugs,
    ...valves.map(({ valve, x }) => bored(valve, x, valve.reach - TRAIN.floor - 0.001, 0.12, tappet + 0.0012)),
    ...studWells.map(([x, y, z]) => drum([x, y, z - 0.001], [x, y, 0.2], STUD.well + 0.001, 0)),
  ];
  const row = banks[0].cylinders.length;
  const casting = new Solid().put(repeated(sculpt(body, { machined, cell: GRAIN, error: slack(sizes) }), pitch, row));
  const all = banks[0].gaps.map((x) => x - banks[0].centre);
  for (const [x, y] of rim) casting.add(thread(6), DARK, place([x, y, HEAD.top]));
  // Too small to cast: holes for the studs, for water around every bore and for the valve guides.
  const down: Spot = [Math.PI, 0, 0];
  for (const x of all) for (const across of sides) {
    casting.add(thread(11.5), DARK, place([x, across * stud, 0], down)).add(thread(11.5), DARK, place([x, across * stud, STUD.seat]));
    for (const y of [-CAM.bolt, outerBolt]) casting.add(thread(6), DARK, place([x, across * (HEAD.cam.across + y), HEAD.cam.up]));
  }
  for (const x of all.slice(1).map((gap) => gap - pitch / 2)) for (const across of sides) for (const along of sides) {
    casting.add(thread(8.4), DARK, place([x + along * 0.2 * bore, across * (bore / 2 + 0.0085), 0], down));
    for (const valve of [intake, exhaust]) if (valve.side === across) casting.add(thread(11), DARK, onSeat(valve, x + along * valve.x, valve.reach - TRAIN.floor));
  }
  for (const x of all.slice(1)) for (const valve of [intake, exhaust]) casting.put(chamberRoof(valve, bore), place([x - pitch / 2, 0, 0]));
  // The rim across both ends, between the camshafts.
  for (const along of sides) for (const [from, to] of [[-0.0335, 0.0335], [0.0585, inner + 0.001], [-inner - 0.001, -0.0585]]) {
    const [low, high] = [HEAD.cam.up - 0.001, HEAD.top];
    casting.add(brick(0.005, to - from, high - low, 0.0003), FINISH.milled, place([along * (length / 2 - 0.0025), (from + to) / 2, (low + high) / 2]));
  }
  // Water leaves at the rear, through a flange with two bolts.
  for (const along of sides) for (const up of sides) {
    casting.add(thread(6), DARK, place([(along * length) / 2, -0.032 + up * 0.0135, HEAD.ports + up * 0.0135], [0, (along * Math.PI) / 2, 0]));
  }
  // Studs for the manifolds: two beside every port.
  for (const x of all.slice(1).map((gap) => gap - pitch / 2)) for (const across of sides) for (const along of sides) {
    casting.add(thread(8), DARK, place([x + along * 0.36 * bore, across * half, HEAD.ports + along * 0.017], [(-across * Math.PI) / 2, 0, 0]));
  }
  casting.add(lettering(spec.id, 0.0085, 0.0008), FINISH.cast, place([-0.012, -wall, 0.108], [Math.PI / 2, 0, 0]));
  return casting.build();
}

function headStud(smooth: number): BufferGeometry {
  const threaded: Finish = { ...FINISH.black, pitch: 0.0015 };
  return new Solid()
    .add(turned([[0.004, -0.028], [0.005, -0.027], [0.005, 0]], smooth), threaded)
    .add(turned([[0.005, 0], [0.0044, 0.001], [0.0044, 0.054], [0.005, 0.055]], smooth), FINISH.black)
    .add(turned([[0.005, 0.055], [0.005, 0.076], [0.004, 0.077], [0, 0.0768]], smooth), threaded)
    .build();
}

function twelvePointNut(): BufferGeometry {
  const star = circle(1, 24).map(([x, y], i): Point => [x * (i % 2 ? 0.0066 : 0.0076), y * (i % 2 ? 0.0066 : 0.0076)]);
  return new Solid()
    .add(turned([[0.0086, 0], [0.0086, 0.0014], [0.007, 0.0022]], 14), FINISH.black)
    .add(without(cut(star, 0.0065, [circle(0.005, 10)]), -1), FINISH.black, place([0, 0, 0.0052]))
    .build();
}

// Valves. Everything stands on the seat of its valve, on the floor under the spring, or on its own lower face.

function poppet({ radius, reach }: Valve, finish: Finish, segments: number): BufferGeometry {
  const [stem, tip] = [0.003, reach - TRAIN.stem];
  const groove = reach - TRAIN.spring;
  return new Solid()
    .add(turned([[0, -0.0024], [radius - 0.0006, -0.0018], [radius, 0.0002]], segments), finish)
    .add(turned([[radius, 0.0002], [radius - 0.0024, 0.0026]], segments), FINISH.turned)
    .add(flowing([[radius - 0.0024, 0.0026], [radius * 0.5, 0.0055], [stem * 1.45, 0.0125], [stem, 0.022]], segments), finish)
    .add(turned([[stem, 0.022], [stem, groove], [0.0022, groove + 0.0004], [0.0022, groove + 0.0018], [stem, groove + 0.0022], [stem, tip - 0.0004], [0, tip]], 8), FINISH.turned)
    .build();
}

const seatRing = ({ radius }: Valve, segments: number, finish: Finish = FINISH.turned) =>
  solid(turned([[radius - 0.0044, 0.0062], [radius - 0.0044, 0.0034], [radius + 0.0004, 0.0002], [radius + 0.0006, 0.0062], [radius - 0.0044, 0.0062]], segments), finish);

/** A valve spring: the last turn at either end lies flat and is ground off. */
function coil(radius: number, segments: number): BufferGeometry {
  const [turns, wire, height] = [4.25, 0.0018, TRAIN.floor - 0.0012 - TRAIN.spring];
  const steps = Math.round(turns * (3 + 0.5 * segments));
  const free = height - 3 * wire;
  const points = Array.from({ length: steps + 1 }, (_, i): Spot => {
    const turn = (turns * i) / steps;
    const rise = Math.min(1, Math.max(0, (turn - 0.8) / (turns - 1.6)));
    const dead = 0.9 * wire * (Math.min(turn, 0.8) + Math.max(0, turn - turns + 0.8));
    return [radius * Math.cos(2 * Math.PI * turn), radius * Math.sin(2 * Math.PI * turn), 0.8 * wire + dead + rise * (free - 0.04 * wire)];
  });
  return solid(pipe(points, wire, steps, 4), { ...FINISH.steel, colour: "#6d7480", rough: 0.3 });
}

function retainer(tappet: number, segments: number): BufferGeometry {
  return new Solid()
    .add(turned([[0.0045, 0], [tappet - 0.0068, 0], [tappet - 0.0068, 0.0025]], 12), FINISH.titanium)
    .add(turned([[tappet - 0.0068, 0.0025], [tappet - 0.0024, 0.0025], [tappet - 0.0024, 0.0042], [0.0085, 0.0062], [0.0056, 0.0062]], segments), FINISH.titanium)
    .build();
}

/** Half a cone around the end of the stem. */
function collet(): BufferGeometry {
  const layer = (outer: number, inner: number, height: number, z: number) => cut([...arc(outer, 4, 176, 4), ...arc(inner, 176, 4, 1)], height).translate(0, 0, z);
  return new Solid().add(layer(0.0048, 0.0031, 0.003, 0.0015), FINISH.turned).add(layer(0.0054, 0.0023, 0.003, 0.0045), FINISH.turned).build();
}

/** Hangs below z = 0, the face the cam slides on. */
function bucket(radius: number, segments: number): BufferGeometry {
  const coated: Finish = { ...FINISH.turned, colour: "#34363b", rough: 0.18 };
  return new Solid()
    .add(turned([[radius, -0.001], [radius - 0.0006, 0], [0, 0]], segments), coated)
    .add(turned([[radius - 0.0014, -0.026], [radius, -0.0257], [radius, -0.001]], segments), FINISH.turned)
    .add(turned([[0, -0.0033], [radius - 0.0014, -0.0024], [radius - 0.0014, -0.026]], 14), FINISH.steel)
    .build();
}

// Camshafts

/** Where a lobe for a flat tappet touches it at this angle. Its nose points along x. */
function lobeAt(turn: number): { at: Point; facing: Point } {
  const { lift, speed } = lobe(turn);
  const [cos, sin] = [Math.cos(turn * DEGREE), Math.sin(turn * DEGREE)];
  const reach = CAM.base + lift;
  return { at: [reach * cos - speed * sin, reach * sin + speed * cos], facing: [cos, sin] };
}

/** A ground lobe with broken edges. The light runs around it without steps. */
function camLobe(corners: number): BufferGeometry {
  const [half, bevel] = [CAM.lobe / 2, 0.0007];
  const line = Array.from({ length: corners + 1 }, (_, i) => lobeAt(360 * ((i % corners) / corners - 0.5)));
  const [position, normal]: [number[], number[]] = [[], []];
  /** `tilt` = how much the surface looks along the shaft. */
  const strip = (from: Point, to: Point, tilt: number) => {
    const corner = (i: number, [inset, z]: Point) => {
      const { at, facing } = line[i];
      position.push(at[0] - inset * facing[0], at[1] - inset * facing[1], z);
      normal.push(facing[0] * Math.sqrt(1 - tilt * tilt), facing[1] * Math.sqrt(1 - tilt * tilt), tilt);
    };
    for (let i = 0; i < corners; i++) {
      for (const [k, end] of [[0, from], [1, from], [1, to], [0, from], [1, to], [0, to]] as const) corner(i + k, end);
    }
  };
  strip([bevel, -half], [0, bevel - half], -0.7);
  strip([0, bevel - half], [0, half - bevel], 0);
  strip([0, half - bevel], [bevel, half], 0.7);
  for (const side of sides) for (let i = 1; i < corners - 1; i++) {
    for (const k of side > 0 ? [0, i, i + 1] : [0, i + 1, i]) {
      const { at, facing } = line[k];
      position.push(at[0] - bevel * facing[0], at[1] - bevel * facing[1], side * half);
      normal.push(0, 0, side);
    }
  }
  return new BufferGeometry().setAttribute("position", new BufferAttribute(new Float32Array(position), 3)).setAttribute("normal", new BufferAttribute(new Float32Array(normal), 3));
}

/** Drawn in y and z of its bank, running along x. */
function camshaft(sizes: Sizes, { side, cylinders, gaps, centre }: Bank, index: number, valve: Valve): BufferGeometry {
  const { front, length, spec } = sizes;
  const shaft = new Solid();
  const [from, to] = [-side * (length / 2 - 0.006) + centre, side * (front + TIMING.chains[index] - 0.003)];
  const [low, high] = [Math.min(from, to), Math.max(from, to)];
  shaft.add(turned([[0.0045, low], [0.0098, low], [0.0104, low + 0.0008], [0.0104, high - 0.004], [0.0104, high]], 20), FINISH.steel);
  // The sprocket is bolted to the flange at the front end.
  const nose = place([0, 0, to], [side > 0 ? 0 : Math.PI, 0, 0]);
  shaft.add(turned([[0.0104, -0.005], [0.0148, -0.004], [0.0148, -0.0005], [0.0143, 0], [0.0045, 0], [0.0045, -0.01]], 28), FINISH.turned, nose);
  for (const angle of [0, 120, 240]) shaft.add(thread(6), DARK, nose.clone().multiply(place([0, 0, 0], [0, 0, angle * DEGREE])).multiply(place([0.0098, 0, 0])));
  shaft.add(rod(0.0045, low + 0.004, high - 0.004, 12), DARK);
  for (const x of gaps) shaft.add(turned([[0.0104, x - 0.0112], [0.0124, x - 0.0109], [0.0124, x + 0.0109], [0.0104, x + 0.0112]], 28), FINISH.turned);
  const first = Math.max(...gaps.map((x) => side * x)) * side;
  // The collar beside the first bearing keeps the shaft from wandering.
  shaft.add(turned([[0.0104, -0.0015], [0.0162, -0.0015], [0.0166, -0.001], [0.0166, 0.001], [0.0162, 0.0015], [0.0104, 0.0015]], 28), FINISH.turned, place([0, 0, first - side * 0.0142]));
  for (const { x, fires } of cylinders) {
    const towards = Math.atan2(valve.y - valve.side * HEAD.cam.across, SEAT - HEAD.cam.up) / DEGREE;
    const angle = 90 - (towards - (side * (fires + valve.peak)) / 2);
    for (const across of sides) shaft.add(camLobe(10 + roundness(sizes)), FINISH.turned, place([0, 0, side * x + across * valve.x], [0, 0, angle * DEGREE]));
  }
  // Flats for a spanner, to hold the shaft while the sprocket bolts are loosened.
  shaft.add(cut(circle(0.0148, 6), 0.011, [], 0.0008), FINISH.steel, place([0, 0, side * cylinders[spec.firing.length > 8 ? 2 : 1].x]));
  return shaft.build();
}

/** Stands on the split line of the bearing. y points away from the middle of the bank. */
function camCap({ outerBolt }: Head): BufferGeometry {
  const [inner, outer, foot] = [-CAM.bolt - 0.0065, outerBolt + 0.0065, CAM.foot];
  const outline: Point[] = [
    [outer, 0], [outer, foot - 0.001], [outer - 0.001, foot], [outerBolt - 0.006, foot], ...arc(0.0195, 38, 142, 9), [-CAM.bolt + 0.0058, foot], [inner + 0.001, foot], [inner, foot - 0.001], [inner, 0],
    ...arc(CAM.journal, 180, 0, 12),
  ];
  return new Solid()
    .add(cut(outline, CAM.cap, [], 0.0008), FINISH.milled, ALONG_BANK)
    .add(thread(6.6), DARK, place([0, -CAM.bolt, foot])).add(thread(6.6), DARK, place([0, outerBolt, foot]))
    .add(turned([[0.0024, 0.0197], [0, 0.0197]], 8), DARK)
    .build();
}

/** Like bolt(), with a flange, a low head of 6 or 12 points and fewer corners, for places with dozens of them. */
function slimBolt(size: number, long: number, points: 6 | 12, finish: Finish = FINISH.black): BufferGeometry {
  const [d, end] = [size / 1000, -long / 1000];
  const star = circle(d, 2 * points).map(([x, y], i): Point => [x * (i % 2 ? 0.66 : 0.78), y * (i % 2 ? 0.66 : 0.78)]);
  return new Solid()
    .add(turned([[1.05 * d, 0], [1.05 * d, 0.12 * d], [0.6 * d, 0.22 * d]], 9), finish)
    .add(without(cut(points === 6 ? circle(0.88 * d, 6) : star, 0.62 * d), -1), finish, place([0, 0, 0.45 * d]))
    .add(turned([[0.4 * d, end], [0.5 * d, end + 0.1 * d], [0.5 * d, 0]], 7), { ...finish, pitch: size / 6000 })
    .build();
}

/** Socket head, with a dark hexagon instead of a hole. */
function capScrew(size: number, long: number, smooth = 16): BufferGeometry {
  const [d, end] = [size / 1000, -long / 1000];
  return new Solid()
    .add(turned([[0.75 * d, 0], [0.75 * d, 0.92 * d], [0.67 * d, d], [0.4 * d, d]], smooth), FINISH.steel)
    .add(new CircleGeometry(0.46 * d, 6), DARK, place([0, 0, d + 0.0001]))
    .add(turned([[0.4 * d, end], [0.5 * d, end + 0.1 * d], [0.5 * d, 0]], 8), { ...FINISH.steel, pitch: size / 6000 })
    .build();
}

/** A block with broken edges and as few triangles as possible. */
const brick = (x: number, y: number, z: number, bevel = 0.0007) => cut([[x / 2, y / 2], [-x / 2, y / 2], [-x / 2, -y / 2], [x / 2, -y / 2]], z, [], bevel);

// Timing drive. Drawn seen from the front with the bank upright: x to the taut side of the chain, y up the bank.

/** The chain of one bank. */
function chainDrive(deck: number) {
  const top = deck + HEAD.cam.up;
  const small = (pitch: number) => (CHAIN.teeth * pitch) / (2 * Math.PI);
  const loopAt = (pitch: number) => new Loop([
    { at: [0, 0], radius: small(pitch) }, ...sides.map((side) => ({ at: [side * HEAD.cam.across, top] as const, radius: 2 * small(pitch) })),
  ]);
  // Inner and outer links take turns, so their number is even. The pitch gives way by a fraction of a percent.
  const links = 2 * Math.round(loopAt(CHAIN.pitch).length / CHAIN.pitch / 2);
  let { pitch }: { pitch: number } = CHAIN;
  for (let i = 0; i < 12; i++) pitch = loopAt(pitch).length / links;
  const loop = loopAt(pitch);
  const radius = small(pitch);
  const gap = Math.hypot(HEAD.cam.across, top);
  const outward = Math.atan2(top, HEAD.cam.across) - Math.PI / 2 + Math.asin(-radius / gap);
  /** Distance of the chain from the middle at a height between crank and camshafts. */
  const strand = (y: number) => (radius - Math.sin(outward) * y) / Math.cos(outward);
  /** The tensioner pushes the slack side inwards. */
  const bow = (y: number) => (y > 0.1 * top && y < 0.9 * top ? 0.008 * Math.sin((Math.PI * (y / top - 0.1)) / 0.8) ** 2 : 0);
  const at = (distance: number): Point => {
    const { point: [x, y] } = loop.at(distance);
    return [x < 0 ? x + bow(y) : x, y];
  };
  /** Shifts the chain so that a roller sits at this angle on the crank sprocket. */
  const start = (angle: number) => {
    const step = (2 * Math.PI) / CHAIN.teeth;
    // Somewhere under the crank, where the chain is sure to touch the sprocket.
    let low = 0;
    while (!(Math.abs(Math.hypot(...loop.at(low).point) - radius) < 1e-6 && loop.at(low).point[1] < -0.95 * radius)) low += 0.001;
    const [x, y] = loop.at(low).point;
    const missing = angle - Math.atan2(y, x);
    return low + (missing - step * Math.round(missing / step)) * radius;
  };
  /** Angle of a roller on the sprocket of a camshaft. */
  const onCam = (side: number, from: number) => {
    for (let i = 0; i < links; i++) {
      const [x, y] = at(from + i * pitch);
      const [dx, dy] = [x - side * HEAD.cam.across, y - top];
      if (Math.abs(Math.hypot(dx, dy) - 2 * radius) < 1e-6) return Math.atan2(dy, dx);
    }
    throw new Error("the chain misses a camshaft");
  };
  return { top, links, pitch, radius, at, strand, bow, start, onCam };
}
type Drive = ReturnType<typeof chainDrive>;

/** Outlines of everything that closes the front of the engine, seen from the front. `inset` makes them smaller. */
function silhouettes({ banks, rail, width, skirt, spec, deck }: Sizes, inset: number): Point[][] {
  const corners: Point[] = [[rail.y, rail.z], [-rail.y, rail.z]];
  for (const { frame } of banks) for (const y of sides) {
    const { y: across, z } = frame.way(0, y * (width / 2 - 0.012), skirt + 0.022);
    corners.push([across, z]);
  }
  const smaller = corners.map(([y, z]): Point => [y - Math.sign(y) * inset, z - Math.sign(z) * inset]);
  const arms = spec.banks.map((lean) => {
    const [sin, cos] = [Math.sin(lean * DEGREE), Math.cos(lean * DEGREE)];
    const discs = sides.map((side) => circle(0.0525 - inset, 20, [cos * side * HEAD.cam.across + sin * (deck + HEAD.cam.up), -sin * side * HEAD.cam.across + cos * (deck + HEAD.cam.up)]));
    return hull([...circle(0.06 - inset, 20), ...discs.flat()]);
  });
  return [hull(smaller.flatMap((corner) => circle(0.004, 8, corner))), ...arms];
}

/** One line around several outlines that all contain the middle of the crankshaft. */
function merged(outlines: readonly Point[][], corners: number): Point[] {
  return circle(1, corners).map(([x, y]): Point => {
    const reach = Math.max(...outlines.map((outline) => Math.min(...outline.map(([ax, ay], i) => {
      const [bx, by] = outline[(i + 1) % outline.length];
      const facing = x * (by - ay) - y * (bx - ax);
      return facing > 1e-9 ? (ax * (by - ay) - ay * (bx - ax)) / facing : Infinity;
    }))));
    return [x * reach, y * reach];
  });
}

function timingDrive(sizes: Sizes, head: Head): Part[] {
  const { spec, banks, deck, front } = sizes;
  const drive = chainDrive(deck);
  const { top, links, pitch, radius } = drive;
  const group = "Timing drive";
  const forward = (away: number, sideways = new Vector3()) => new Vector3(away, 0, 0).add(sideways);
  /** The axes the chain is drawn in, `x` along the crank. */
  const upright = (index: number, x: number) => SECTION.put([0, 0, front + x], [0, 0, -spec.banks[index] * DEGREE]);
  const plane = (index: number) => TIMING.chains[index];
  /** The key points up at crank angle 0. The sprocket has a tooth above it, so the nearest roller sits half a tooth further. */
  const key = Math.PI / 2;
  const starts = spec.banks.map((lean) => drive.start(key + Math.PI / CHAIN.teeth + lean * DEGREE));
  const eachBank = <T>(make: (index: number) => T[]) => banks.flatMap((_, index) => make(index));
  const eachCam = (away: number, x: number, spot: Spot = [0, 0, 0], count = 1): Place[] => eachBank((index) => sides.flatMap((side) => {
    const turn = drive.onCam(side, starts[index]);
    return Array.from({ length: count }, (_, i): Place => ({
      at: (crank) => upright(index, plane(index) + x).multiply(place([side * HEAD.cam.across, top, 0], [0, 0, turn - (crank * DEGREE) / 2 + (2 * Math.PI * i) / count])).multiply(place(spot)),
      away: forward(away),
    }));
  }));
  const linkPlaces = (odd: 0 | 1): Place[] => eachBank((index) => Array.from({ length: links / 2 }, (_, i): Place => ({
    at: (crank) => {
      const distance = starts[index] + (2 * i + odd) * pitch - crank * DEGREE * radius;
      const [[ax, ay], [bx, by]] = [drive.at(distance), drive.at(distance + pitch)];
      return upright(index, plane(index)).multiply(place([(ax + bx) / 2, (ay + by) / 2, 0], [0, 0, Math.atan2(by - ay, bx - ax)]));
    },
    away: forward(0.27),
  })));
  const still = (away: number, x: number, spots: readonly Point[] = [[0, 0]]): Place[] =>
    eachBank((index) => spots.map(([sx, sy]) => ({ at: upright(index, plane(index) + x).multiply(place([sx, sy, 0])), away: forward(away) })));

  const bolts = around(merged(silhouettes(sizes, -0.0025), 180), 0.062);
  const anchors = caseBolts(sizes);
  const mounts = [...guidePoints(drive, 1), guidePoints(drive, -1)[0]];
  // High enough to leave the tensioner room between the banks of a V12.
  const pushed = 0.6 * top;
  const outside = (index: number, by: number) => {
    const lean = spec.banks[index] * DEGREE;
    return new Vector3(0, -Math.cos(lean) * by, Math.sin(lean) * by);
  };
  const sensors: Point[] = sides.map((side) => [side * (HEAD.cam.across - 0.0255), top]);
  const face = TIMING.cover;

  return [
    { group, name: "Timing case", spec: "Cast aluminium", casing: true, job: "Closes the front of the block and the heads, and gives the front cover something to seal against.", shape: () => timingCase(sizes, head, bolts, anchors, mounts), places: [{ at: SECTION.put([0, 0, 0]), away: forward(0.09) }] },
    { group, name: "Timing case bolt", spec: "M6 × 20", job: "Hidden behind the chain: the case only comes off after the drive.", inside: true, shape: () => slimBolt(6, 20, 12), places: anchors.map(({ at: [y, z], seat }) => ({ at: SECTION.put([y, z, seat]), away: forward(0.192) })) },
    { group, name: "Crankshaft key", spec: "5 × 5 × 28 mm", job: "Fixes the sprockets to the crankshaft at exactly one angle.", inside: true, shape: () => solid(block(0.005, 0.0038, 0.028, 0.0004), FINISH.steel), places: [{ at: (crank) => SECTION.put([0, 0, front + plane(0) + (banks.length - 1) * 0.007], [0, 0, -crank * DEGREE]).multiply(place([0, 0.0168, 0])), away: forward(0.155) }] },
    { group, name: "Crankshaft sprocket", spec: `${CHAIN.teeth} teeth, 8 mm pitch`, job: "Drives the chain. It has half the teeth of the camshaft sprockets, so the camshafts turn at half speed.", inside: true, shape: crankSprocket, places: eachBank((index) => [{ at: (crank) => SECTION.put([0, 0, front + plane(index)], [0, 0, key - crank * DEGREE]), away: forward(0.2 + 0.03 * index) }]) },
    { group, name: "Camshaft sprocket", spec: `${2 * CHAIN.teeth} teeth, adjustable`, job: "Slotted bolt holes let the engine builder set the camshaft to a fraction of a degree.", inside: true, shape: () => camSprocket(2 * radius), places: eachCam(0.2, 0) },
    { group, name: "Cam trigger wheel", spec: "Stamped steel, four windows", job: "The uneven windows tell the engine computer which cylinder fires next.", inside: true, shape: triggerWheel, places: eachCam(0.335, 0.0015) },
    { group, name: "Camshaft sprocket bolt", spec: "M6 × 16, three per camshaft", job: "Clamps the sprocket to the camshaft by friction, so it gets thread lock.", inside: true, shape: () => slimBolt(6, 16, 12), places: eachCam(0.365, 0.003, [0.0098, 0, 0], 3) },
    { group, name: "Timing chain, outer link", spec: `${links / 2} per chain`, job: "Two side plates riveted to two pins.", inside: true, shape: outerLink, places: linkPlaces(0) },
    { group, name: "Timing chain, inner link", spec: `${links / 2} per chain`, job: "Its rollers turn on the pins as they drop between the teeth.", inside: true, shape: innerLink, places: linkPlaces(1) },
    { group, name: "Chain guide", spec: "Nylon on aluminium", job: "Keeps the pulling side of the chain from whipping.", inside: true, shape: () => guideRail(drive, 1), places: still(0.27, 0) },
    { group, name: "Tensioner blade", spec: "Nylon on aluminium", job: "Swings on its lower bolt and presses on the slack side of the chain.", inside: true, shape: () => guideRail(drive, -1), places: still(0.27, 0) },
    { group, name: "Guide bolt", spec: "M6 × 20, shouldered", job: "The one under the tensioner blade is its hinge.", inside: true, shape: () => slimBolt(6, 20, 6, FINISH.steel), places: still(0.335, 0.005, mounts) },
    {
      group, name: "Chain tensioner", spec: "Oil pressure and spring", job: "A plunger pushed out by engine oil takes up the slack as the chain wears.", shape: () => tensioner(drive, pushed),
      places: eachBank((index) => [{ at: upright(index, plane(index)).multiply(place([0, pushed, 0], [0, -Math.PI / 2, 0])), away: forward(0.31, outside(index, 0.07)) }]),
    },
    { group, name: "Front cover gasket", spec: "0.5 mm fibre", job: "Seals the joint between timing case and front cover.", shape: () => coverSeal(sizes, bolts), places: [{ at: SECTION.put([0, 0, front + CASE.face + 0.0003]), away: forward(0.4) }] },
    { group, name: "Front cover", spec: "Cast aluminium", casing: true, job: "Keeps the oil that is thrown off the chain inside, and holds the front crankshaft seal.", shape: () => frontCover(sizes, drive, bolts, pushed), places: [{ at: SECTION.put([0, 0, front]), away: forward(0.44) }] },
    { group, name: "Front cover bolt", spec: "M6 × 40", job: "One every six centimetres, so the thin rim seals all the way round.", shape: () => slimBolt(6, 40, 6, FINISH.zinc), places: bolts.map(([y, z]) => ({ at: SECTION.put([y, z, front + CASE.bolts]), away: forward(0.57) })) },
    { group, name: "Front crankshaft seal", spec: "34 × 52 × 7 mm", job: "A rubber lip with a garter spring rides on the turning shaft and keeps the oil behind it.", shape: crankSeal, places: [{ at: SECTION.put([0, 0, front + face - 0.0065]), away: forward(0.52) }] },
    ...banks.map((_, index): Part => ({
      group, name: `Camshaft sensor${hand(sizes, index)}`, spec: "Hall sensor, 5 volts", job: "Sees the windows of the trigger wheel pass and tells the engine computer where the camshaft is.",
      shape: () => camSensor(face - plane(index) - 0.0042), places: sensors.map(([x, y]) => ({ at: upright(index, face).multiply(place([x, y, 0])), away: forward(0.63) })),
    })),
    { group, name: "Sensor bolt", spec: "M6 × 16", job: "Holds the sensor one millimetre from the wheel.", shape: () => capScrew(6, 16), places: eachBank((index) => sensors.map(([x, y]) => ({ at: upright(index, face + 0.004).multiply(place([x, y - 0.0185, 0])), away: forward(0.67) }))) },
  ];
}

/** Teeth with a gap at angle 0 for the first roller. */
const sprocketOutline = (teeth: number, radius: number): Point[] => Array.from({ length: teeth }, (_, tooth) =>
  ([[0, -CHAIN.roller], [0.2, -0.0016], [0.42, 0.002], [0.58, 0.002], [0.8, -0.0016]] as const).map(([share, height]): Point => {
    const angle = (2 * Math.PI * (tooth + share)) / teeth;
    return [(radius + height) * Math.cos(angle), (radius + height) * Math.sin(angle)];
  })).flat();

function crankSprocket(): BufferGeometry {
  const radius = (CHAIN.teeth * CHAIN.pitch) / (2 * Math.PI);
  // The keyway points at angle 0, which has to be a tooth.
  const hole: Point[] = [...arc(0.0172, 9, 351, 40), [0.0186, -0.0026], [0.0186, 0.0026]];
  return new Solid()
    .add(cut(sprocketOutline(CHAIN.teeth, radius), 0.0034, [circle(0.0173, 40)], 0.0004), FINISH.steel, place([0, 0, 0], [0, 0, Math.PI / CHAIN.teeth]))
    .add(cut(circle(0.0195, 32), 0.0105, [hole]), FINISH.turned, place([0, 0, 0.00875 - 0.007 + 0.0001]))
    .build();
}

function camSprocket(radius: number): BufferGeometry {
  const slots = [0, 120, 240].map((angle) => [...arc(0.0129, angle - 16, angle + 16, 3), ...arc(0.0067, angle + 16, angle - 16, 3)]);
  const windows = Array.from({ length: 6 }, (_, i) => circle(0.0068, 10, [0.0262 * Math.cos((i * Math.PI) / 3), 0.0262 * Math.sin((i * Math.PI) / 3)]));
  return new Solid()
    .add(cut(sprocketOutline(2 * CHAIN.teeth, radius), 0.0034, [circle(0.0165, 24), ...windows]), FINISH.steel)
    .add(cut(circle(0.0168, 20), 0.0045, [circle(0.0045, 10), ...slots]), FINISH.turned, place([0, 0, -0.00075]))
    .build();
}

function triggerWheel(): BufferGeometry {
  const spans = [[4, 60], [100, 150], [172, 262], [285, 342]];
  const rim = spans.flatMap(([from, to]) => [...arc(0.0296, from, to, 8), ...arc(0.0222, to + 4, to + 5, 1)]);
  const holes = [0, 120, 240].map((angle) => circle(0.0032, 10, [0.0098 * Math.cos(angle * DEGREE), 0.0098 * Math.sin(angle * DEGREE)]));
  return solid(cut(rim, 0.0015, [circle(0.0045, 14), ...holes]).translate(0, 0, 0.00075), FINISH.zinc);
}

const linkPlate = (): Point[] => {
  const ends = sides.flatMap((side) => [-50, 50].map((angle): Point => [side * (CHAIN.pitch / 2 + 0.0026 * Math.cos(angle * DEGREE)), side * CHAIN.plate * Math.sin(angle * DEGREE) * 1.2]));
  return [...ends.slice(0, 2), [0, 0.0023], ...ends.slice(2), [0, -0.0023]];
};

function outerLink(): BufferGeometry {
  const link = new Solid();
  for (const side of sides) link.add(without(cut(linkPlate(), 0.0009), -side as 1 | -1), FINISH.steel, place([0, 0, side * 0.0034]));
  for (const side of sides) link.add(cut(circle(0.0014, 5), 0.0088), FINISH.turned, place([(side * CHAIN.pitch) / 2, 0, 0]));
  return link.build();
}

function innerLink(): BufferGeometry {
  const link = new Solid();
  for (const side of sides) link.add(without(cut(linkPlate(), 0.0008), -side as 1 | -1), { ...FINISH.steel, colour: "#6e6250" }, place([0, 0, side * 0.0024]));
  for (const side of sides) link.add(turned([[CHAIN.roller, -0.002], [CHAIN.roller, 0.002]], 7), FINISH.turned, place([(side * CHAIN.pitch) / 2, 0, 0]));
  return link.build();
}

/** Bolts of a guide: behind the chain, on the outside. */
const guidePoints = ({ strand, top }: Drive, side: number): Point[] => [0.075, 0.5 * top].map((y) => [side * (strand(y) + 0.0135), y]);

/** The rail follows the chain. `side` 1 = the taut side, -1 = the slack side. */
function guideRail(drive: Drive, side: 1 | -1): BufferGeometry {
  const { strand, bow, top } = drive;
  const [from, to] = [0.062, 0.8 * top];
  const heights = Array.from({ length: 15 }, (_, i) => from + ((to - from) * i) / 14);
  const line = (offset: (share: number) => number) => heights.map((y, i): Point => [side * (strand(y) - (side < 0 ? bow(y) : 0) + offset(i / 14)), y]);
  // The ends curl away from the chain, so that it runs in without catching.
  const run = line((share) => CHAIN.plate + 0.0003 + 0.002 * Math.max(0, Math.abs(2 * share - 1) - 0.86) / 0.14);
  const back = line(() => CHAIN.plate + 0.0033);
  const spine = line((share) => CHAIN.plate + 0.0045 + 0.005 * Math.sin(Math.PI * Math.min(1, 1.15 * share)) ** 0.7);
  const between = (a: Point[], b: Point[]) => (side > 0 ? [...a.toReversed(), ...b] : [...b.toReversed(), ...a]);
  const rail = new Solid()
    .add(cut(between(run, back), 0.0088, [], 0.0003), NYLON)
    .add(cut(between(back, spine), 0.0072, [], 0.0005), FINISH.cast);
  const mounts = guidePoints(drive, side).slice(0, side > 0 ? 2 : 1);
  for (const [x, y] of mounts) rail.add(tube(0.0066, 0.003, -0.005, 0.005, 18), FINISH.milled, place([x, y, 0]));
  return rail.build();
}

/** Points outwards along z, from the middle of the bank. */
function tensioner({ strand, bow }: Drive, y: number): BufferGeometry {
  const blade = strand(y) - bow(y) + CHAIN.plate + 0.0092;
  const wall = tensionerFace(strand(y));
  return new Solid()
    .add(turned([[0, blade], [0.0036, blade], [0.0042, blade + 0.0006], [0.0042, wall - 0.012]], 18), FINISH.turned)
    .add(turned([[0.0042, wall - 0.014], [0.0066, wall - 0.014], [0.0072, wall - 0.013]], 24), FINISH.steel)
    .add(turned([[0.0072, wall - 0.013], [0.0072, wall]], 24), { ...FINISH.steel, pitch: 0.0015 })
    .add(tube(0.0112, 0.0072, wall, wall + 0.0015, 24), FINISH.copper)
    .add(turned([[0.0108, wall + 0.0015], [0.0108, wall + 0.003]], 24), FINISH.zinc)
    .add(cut(circle(0.0108, 6), 0.0075, [], 0.0008), FINISH.zinc, place([0, 0, wall + 0.0065]))
    .build();
}
/** Where the tensioner is screwed into the front cover, from the middle of the bank. */
const tensionerFace = (strand: number) => strand + 0.0375;

interface Anchor {
  at: Point;
  /** Along the crank. */
  seat: number;
}

/** Bolts of the timing case, inside the loop of the chain, where the block and the heads are behind it. */
function caseBolts({ banks, deck, length, front }: Sizes): Anchor[] {
  return banks.flatMap(({ frame, side, centre }) => {
    const face = length / 2 + side * centre;
    return ([[0, 0.092], [0.032, 0.03], [-0.032, 0.03], [0.02, -0.06], [-0.02, -0.06]] as const).map(([y, z]) => {
      const spot = frame.way(0, y, deck + z);
      return { at: [spot.y, spot.z], seat: Math.min(front + CASE.face, face + 0.012) };
    });
  });
}

/** Drawn in y and z of the engine, with x along z, like everything that closes its front. */
function timingCase(sizes: Sizes, { wall }: Head, bolts: readonly Point[], anchors: readonly Anchor[], pillars: readonly Point[]): BufferGeometry {
  const { banks, deck, skirt, length, width, front, spec } = sizes;
  const outer = silhouettes(sizes, 0);
  const face = front + CASE.face;
  const back = front - 2 * Math.abs(banks[0].centre);
  const plate = join(0, ...outer.map((outline) => extrusion(outline, back, face + 0.002, 0)));
  const fromSection = SECTION.put([0, 0, 0]).invert();
  /** Something described in the axes of a bank. */
  const banked = ({ frame }: Bank, body: Field) => moved(body, fromSection.clone().multiply(frame.put([0, 0, 0])));
  const behind = banks.flatMap((bank) => {
    const end = length / 2 + bank.side * bank.centre;
    const slab = (y: number, from: number, to: number) => banked(bank, box([0.4, 2 * y, to - from], 0, [bank.side * (end - 0.2), 0, (from + to) / 2]));
    return [slab(wall + 0.0145, deck - 0.018, deck + 0.3), slab(Math.max(spec.bore / 2 + 0.02, width / 2 + 0.002), skirt, deck)];
  });
  const cams = banks.flatMap((bank) => sides.map((side) => {
    const { y, z } = bank.frame.way(0, side * HEAD.cam.across, deck + HEAD.cam.up);
    return drum([y, z, back - 0.01], [y, z, face + 0.01], 0.0185, 0);
  }));
  /** Behind the bosses below the crankshaft lies the flange of the sump. */
  const foot = (z: number) => Math.max(front - 0.007, z < 0 ? length / 2 : 0);
  const casting = carve(0,
    join(0.004, plate, ...bolts.map(([y, z]) => drum([y, z, foot(z)], [y, z, face + 0.002], 0.0078, 0.001))),
    box([2, 2, 0.1], 0, [0, 0, face + 0.05]),
    // The case fills the steps between the crankcase and the two banks, which stand one behind the other.
    extrusion(outer[0], back - 0.1, length / 2, 0),
    ...behind, ...cams, drum([0, 0, back - 0.1], [0, 0, face + 0.01], 0.036, 0),
    ...anchors.map(({ at: [y, z], seat }) => drum([y, z, seat], [y, z, face + 0.01], 0.0085, 0)));
  const machined = [box([2, 2, 0.002], 0, [0, 0, face]), ...anchors.map(({ at: [y, z], seat }) => drum([y, z, seat - 0.001], [y, z, seat + 0.001], 0.009, 0))];
  const plateWithHoles = new Solid().put(sculpt(casting, { machined, cell: 0.0034, error: slack(sizes) }));
  const camHoles = banks.flatMap(({ frame }) => sides.map((side) => frame.way(0, side * HEAD.cam.across, deck + HEAD.cam.up)));
  const openings = [circle(0.036, 40), ...camHoles.map(({ y, z }) => circle(0.0185, 28, [y, z])), ...anchors.map(({ at }) => circle(0.0085, 18, at))];
  plateWithHoles.add(sheet(merged(outer, 180), openings), FINISH.milled, place([0, 0, face + 0.0002]));
  for (const [y, z] of bolts) plateWithHoles.add(turned([[0.0081, foot(z) + 0.0002], [0.0081, face + 0.0001]], 14), FINISH.cast, place([y, z, 0]));
  for (const [y, z] of bolts) plateWithHoles.add(new RingGeometry(0.003, 0.0078, 18, 1), FINISH.milled, place([y, z, face + 0.0002])).add(thread(6), DARK, place([y, z, face + 0.0001]));
  // The guides of the chains stand on pillars, long ones for the chain in front.
  banks.forEach((_, index) => {
    const upright = place([0, 0, 0], [0, 0, -spec.banks[index] * DEGREE]);
    const foot = front + TIMING.chains[index] - 0.005;
    for (const [x, y] of pillars) plateWithHoles.add(turned([[0.0085, face], [0.0066, face + 0.0012], [0.0062, foot], [0.003, foot]], 18), FINISH.cast, upright.clone().multiply(place([x, y, 0])));
  });
  return plateWithHoles.build();
}

function coverSeal(sizes: Sizes, bolts: readonly Point[]): BufferGeometry {
  const outside = merged(silhouettes(sizes, 0), 144);
  const inside = merged(silhouettes(sizes, CASE.wall), 144);
  const sheet = new Solid().add(cut(outside, 0.0006, [inside]), GRAPHITE);
  for (const [y, z] of bolts) sheet.add(cut(circle(0.0076, 10), 0.0006, [circle(0.0033, 6)]), GRAPHITE, place([y, z, 0]));
  return sheet.build();
}

/** Stands on the front of the block. */
function frontCover(sizes: Sizes, { strand, top }: Drive, bolts: readonly Point[], pushed: number): BufferGeometry {
  const { banks, spec, flow } = sizes;
  const [seam, skin, proud] = [CASE.face + 0.0006, CASE.cover, TIMING.cover];
  const [outer, inner] = [silhouettes(sizes, 0), silhouettes(sizes, CASE.wall)];
  /** From the axes of the timing drive to those of the engine, both seen from the front. */
  const leaning = (index: number, [x, y]: Point): Point => {
    const lean = spec.banks[index] * DEGREE;
    return [x * Math.cos(lean) + y * Math.sin(lean), -x * Math.sin(lean) + y * Math.cos(lean)];
  };
  const cams = banks.flatMap((_, index) => sides.map((side) => ({ index, side, at: leaning(index, [side * HEAD.cam.across, top]) })));
  const plugs = banks.map((_, index) => {
    const ends = [strand(pushed) + 0.012, tensionerFace(strand(pushed))].map((x): Spot => [...leaning(index, [-x, pushed]), TIMING.chains[index]]);
    return { from: ends[0], to: ends[1] };
  });
  const shell = join(0.005,
    ...outer.map((outline) => extrusion(outline, seam - 0.004, skin, 0.005)),
    ...bolts.map(([y, z]) => drum([y, z, seam - 0.004], [y, z, CASE.bolts], 0.0078, 0.0015)),
    ...plugs.map(({ from, to }) => drum(from, to, 0.0135, 0.002)));
  const holes = [
    join(0, ...inner.map((outline) => extrusion(outline, -0.05, skin - 0.0045, 0.003))),
    box([2, 2, 0.1], 0, [0, 0, seam - 0.05]), drum([0, 0, 0], [0, 0, 0.1], 0.0215, 0), drum([0, 0, proud - 0.007], [0, 0, 0.1], 0.026, 0),
    ...plugs.map(({ from, to }) => drum(from, to.map((v, i) => v + (to[i] - from[i])) as unknown as Spot, 0.0073, 0)),
    ...bolts.map(([y, z]) => drum([y, z, CASE.bolts - 0.0003], [y, z, 0.1], 0.0089, 0)),
    ...cams.map(({ index, side }) => leaning(index, [side * (HEAD.cam.across - 0.0255), top])).map(([y, z]) => drum([y, z, 0], [y, z, 0.1], 0.0062, 0)),
  ];
  const machined = [
    box([2, 2, 0.002], 0, [0, 0, seam]), drum([0, 0, proud - 0.008], [0, 0, 0.1], 0.027, 0),
    ...bolts.map(([y, z]) => drum([y, z, CASE.bolts - 0.001], [y, z, CASE.bolts + 0.001], 0.0085, 0)),
    ...plugs.map(({ from, to }) => moved(box([0.03, 0.03, 0.002], 0), new Matrix4().lookAt(new Vector3(...to), new Vector3(...from), new Vector3(0, 0, 1)).setPosition(...to))),
  ];
  const cover = new Solid().put(sculpt(carve(0, shell, ...holes), { machined, cell: 0.004, error: slack(sizes) }));
  // Too small to cast well: the bosses under the bolts.
  for (const [y, z] of bolts) {
    cover.add(turned([[0.0081, seam], [0.0081, CASE.bolts - 0.0006]], 14), FINISH.cast, place([y, z, 0]));
    cover.add(turned([[0.0081, CASE.bolts - 0.0006], [0.0075, CASE.bolts], [0.003, CASE.bolts]], 14), FINISH.milled, place([y, z, 0]));
  }
  const flush = (skin + proud) / 2;
  for (const { index, side, at: [y, z] } of cams) {
    // Round every camshaft a machined ring, and in it a pad for the sensor.
    const upright: Spot = [0, 0, -spec.banks[index] * DEGREE];
    const [sensor, screw] = [0, -0.0185].map((down): Point => [-side * 0.0255, down]);
    const pad = hull([...circle(0.0105, 14, sensor), ...circle(0.0078, 10, screw)]);
    cover.add(turned([[0.0335, skin - 0.001], [0.0335, proud - 0.0009], [0.033, proud - 0.0004], [0.0292, proud - 0.0004], [0.0292, skin - 0.001]], 40), FINISH.milled, place([y, z, 0]));
    cover.add(cut(pad, proud - skin + 0.0004, [circle(0.0062, 16, sensor), circle(0.003, 10, screw)], 0.0004), FINISH.milled, place([y, z, flush - 0.0002], upright));
    const intake = side === banks[index].side * flow;
    cover.add(lettering(intake ? "IN" : "EX", 0.0095, 0.0011), FINISH.milled, place([...leaning(index, [side * (HEAD.cam.across + 0.007) - 0.0074, top - 0.0048]), skin], upright));
    // A rib from the seal to every camshaft stiffens the large flat face.
    const span = Math.hypot(y, z);
    const long = span - 0.064;
    const rib: Point[] = [[long / 2, 0.0032], [-long / 2, 0.0045], [-long / 2, -0.0045], [long / 2, -0.0032]];
    const middle = 0.0325 + long / 2;
    if (side > 0) for (const share of [0.44, 0.62, 0.78]) {
      const half = HEAD.cam.across * share - 0.002;
      cover.add(brick(2 * half, 0.0062, 0.0032, 0.0015), FINISH.cast, place([...leaning(index, [0, share * top]), flush - 0.0005], [0, 0, -spec.banks[index] * DEGREE]));
    }
    cover.add(cut(rib, proud - skin + 0.001, [], 0.0016), FINISH.cast, place([(y / span) * middle, (z / span) * middle, flush - 0.0005], [0, 0, Math.atan2(z, y)]));
  }
  cover.add(tube(0.0335, 0.026, skin - 0.0008, proud, 48), FINISH.milled);
  const tall = Math.min(0.0115, 0.05 / spec.id.length);
  const [y, z] = leaning(0, [-spec.id.length * tall * 0.45, 0.68 * top]);
  cover.add(lettering(spec.id, tall, 0.0022), FINISH.milled, place([y, z, skin], [0, 0, -spec.banks[0] * DEGREE]));
  return cover.build();
}

function crankSeal(): BufferGeometry {
  return new Solid()
    .add(turned([[0.0225, 0], [0.026, 0], [0.026, 0.0062], [0.0252, 0.0068], [0.0205, 0.0068], [0.0205, 0.0055]], 40), { ...FINISH.rubber, colour: "#5a2f1c" })
    .add(turned([[0.0205, 0.0055], [0.0185, 0.0048], [0.0171, 0.0025], [0.0182, 0.0012], [0.0225, 0]], 40), { ...FINISH.rubber, colour: "#5a2f1c" })
    .add(tube(0.0202, 0.0188, 0.0012, 0.0026, 32), FINISH.steel)
    .build();
}

/** Stands on the cover; its nose reaches `nose` into it. */
function camSensor(nose: number): BufferGeometry {
  return new Solid()
    .add(turned([[0, -nose], [0.0052, -nose], [0.0056, -nose + 0.0005], [0.0056, 0]], 18), FINISH.plastic)
    .add(turned([[0.0057, -0.004], [0.0063, -0.003], [0.0057, -0.002]], 18), FINISH.rubber)
    .add(cut(hull([...circle(0.0095, 16), ...circle(0.0068, 16, [0, -0.0185])]), 0.004, [circle(0.0031, 12, [0, -0.0185])], 0.0005), FINISH.plastic, place([0, 0, 0.002]))
    .add(turned([[0.0085, 0.004], [0.0085, 0.012], [0.0075, 0.013], [0, 0.013]], 18), FINISH.plastic)
    // The socket for the plug, with its latch, points up the cover.
    .add(brick(0.013, 0.0105, 0.017), FINISH.plastic, place([0, 0.0125, 0.0085], [-Math.PI / 2, 0, 0]))
    .add(brick(0.0145, 0.012, 0.011), { ...FINISH.plastic, colour: "#55585e" }, place([0, 0.0235, 0.0085], [-Math.PI / 2, 0, 0]))
    .add(block(0.005, 0.009, 0.002, 0.0005), { ...FINISH.plastic, colour: "#a5231c" }, place([0, 0.022, 0.0153]))
    .add(pipe([[0, 0.028, 0.0085], [0, 0.036, 0.0085], [0.003, 0.046, 0.004], [0.006, 0.06, -0.006], [0.007, 0.064, -0.022]], 0.0024, 14, 7), FINISH.rubber)
    .add(brick(0.0125, 0.0095, 0.02), FINISH.plastic, place([0.007, 0.0645, -0.032]))
    .add(brick(0.0145, 0.0115, 0.005), { ...FINISH.plastic, colour: "#55585e" }, place([0.007, 0.0645, -0.034]))
    .build();
}

// Covers

/** Outline of the rim that head and valve cover share, with an ear at every bolt. */
function coverGasket({ length }: Sizes, { wall, rim }: Head): BufferGeometry {
  const silicone: Finish = { ...FINISH.rubber, colour: "#7e2d1c" };
  const [end, across, thick] = [length / 2 - 0.0005, HEAD.cam.across, 0.0014];
  const gasket = new Solid();
  const strip = (from: Point, to: Point) => gasket.add(brick(to[0] - from[0], to[1] - from[1], thick, 0.0002), silicone, place([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, 0.0006]));
  // It arches over the four openings for the camshafts.
  const arch = [...arc(0.0152, 12, 168, 12), ...arc(0.0127, 166, 14, 12)];
  for (const side of sides) {
    strip([-end, side > 0 ? wall - 0.0045 : -wall - 0.0015], [end, side > 0 ? wall + 0.0015 : -wall + 0.0045]);
    const [low, high] = side > 0 ? [end - 0.0045, end] : [-end, -end + 0.0045];
    strip([low, -across + 0.0125], [high, across - 0.0125]);
    for (const along of sides) {
      strip([low, along > 0 ? across + 0.0125 : -wall + 0.0045], [high, along > 0 ? wall - 0.0045 : -across - 0.0125]);
      gasket.add(cut(arch, 0.0045), silicone, place([(low + high) / 2, along * across, HEAD.cam.up - HEAD.top]).multiply(ALONG_BANK));
    }
  }
  for (const [x, y] of rim) gasket.add(cut(circle(0.0066, 10), 0.0014, [circle(0.0033, 6)]), silicone, place([x, y, 0.0006]));
  return gasket.build();
}

function valveCover(sizes: Sizes, { wall, rim }: Head, middles: readonly Spot[]): BufferGeometry {
  const { length, spec, layout: { pitch } } = sizes;
  const { rim: base, flange, top, valley } = COVER;
  // Two cylinders, like the head.
  const [wells, end] = [[-pitch / 2, pitch / 2].map((x) => [x]), pitch + 0.015];
  const ears = [-pitch, 0, pitch].flatMap((x) => sides.map((across): Point => [x, across * Math.abs(rim[0][1])]));
  const mirrored = (outline: readonly Point[]) => [...outline, ...outline.toReversed().map(([y, z]): Point => [-y, z])];
  const outside = mirrored([[wall, base - 0.004], [wall - 0.003, 0.152], [wall - 0.015, top], [0.0325, top], [0.0245, valley]]);
  const inside = mirrored([[wall - 0.005, 0.1], [wall - 0.0075, 0.1505], [wall - 0.0175, top - 0.0042], [0.0345, top - 0.0042], [0.0265, valley - 0.0042]]);
  const filler: Spot = [0, HEAD.cam.across, 0.1775];
  const body = join(0.005,
    moved(extrusion(outside, -end + 0.0005, end - 0.0005, 0.004), ALONG_BANK),
    box([2 * end - 0.001, 2 * wall + 0.008, 0.01], 0.002, [0, 0, base + 0.001]),
    ...ears.map(([x, y]) => drum([x, y, base - 0.004], [x, y, flange + 0.001], 0.0074, 0.001)));
  const tunnels = sides.flatMap((side) => sides.map((along) => drum([along * (end - 0.02), side * HEAD.cam.across, HEAD.cam.up], [along * (end + 0.01), side * HEAD.cam.across, HEAD.cam.up], 0.0154, 0)));
  const hollowed = carve(0, moved(extrusion(inside, -end + 0.0055, end - 0.0055, 0.003), ALONG_BANK), ...wells.map(([x]) => drum([x, 0, 0.15], [x, 0, 0.2], 0.0205, 0)));
  const casting = carve(0, body,
    box([1, 1, 0.1], 0, [0, 0, base - 0.05]), hollowed, ...tunnels,
    ...ears.map(([x, y]) => drum([x, y, flange], [x, y, 0.2], 0.0078, 0)),
    ...wells.flatMap(([x]) => [drum([x, 0, 0.1], [x, 0, 0.2], PLUG.tube, 0), drum([x, 0, 0.1], [x, 0, PLUG.top], 0.0168, 0)]));
  const machined = [
    box([1, 1, 0.001], 0, [0, 0, base]),
  ];
  const cover = new Solid().put(repeated(sculpt(casting, { finish: FINISH.red, machined, cell: GRAIN, error: slack(sizes) }), pitch, middles.length));
  const neck = place([0, filler[1], 0]);
  cover.add(turned([[0.0225, top - 0.001], [0.0205, top + 0.002], [0.0205, filler[2] - 0.0006], [0.0199, filler[2]]], 32), FINISH.red, neck);
  cover.add(turned([[0.0199, filler[2]], [0.0145, filler[2]]], 32), FINISH.milled, neck).add(rod(0.0145, top, top + 0.0005, 24), DARK, neck);

  // Fins, painted with the cover and then skimmed. On the outside they make room for the name.
  const title = `${spec.id} ${litres(spec).toFixed(1)}`;
  const tall = 0.0115;
  const text = title.length * 5.6 * (tall / 6);
  const fin = (from: number, to: number, y: number) => {
    const slab = (height: number, width: number) => cut([[to, width / 2], [from, width / 2], [from, -width / 2], [to, -width / 2]], height);
    cover.add(without(without(slab(0.0052, 0.0034), -1), 1), FINISH.red, place([0, y, top + 0.0018]));
    cover.add(without(slab(0.0009, 0.0034), -1), FINISH.milled, place([0, y, top + 0.0048]));
  };
  const count = Math.floor((wall - 0.0175 - 0.0345) / 0.0066) + 1;
  for (let i = 0; i < count; i++) {
    const y = 0.0345 + i * 0.0066;
    for (const along of sides) {
      const [near, far] = [0.0245, length / 2 - 0.012];
      fin(Math.min(along * near, along * far), Math.max(along * near, along * far), y);
      const beside = text / 2 + 0.007;
      if (far > beside + 0.01) fin(Math.min(along * beside, along * far), Math.max(along * beside, along * far), -y);
    }
  }
  const middle = -(0.0345 + ((count - 1) * 0.0066) / 2);
  cover.add(lettering(title, tall, 0.0028), FINISH.milled, place([-text / 2, middle - tall / 2, top + 0.0015]));
  // Pads that were milled flat after painting: under the coils and under the bolts.
  const pad = [hull([...circle(0.0172, 24), ...circle(0.0068, 12, [0.0235, 0])]), circle(PLUG.tube, 20)];
  for (const [x] of middles) {
    cover.add(without(without(cut(pad[0], 0.003), -1), 1), FINISH.red, place([x, 0, valley - 0.0001]));
    cover.add(sheet(pad[0], [pad[1]]), FINISH.milled, place([x, 0, valley + 0.0015]));
  }
  for (const [x, y] of rim) cover.add(new RingGeometry(0.003, 0.0074, 16, 1), FINISH.milled, place([x, y, flange + 0.0004]));
  for (const [x] of middles) cover.add(thread(6), DARK, place([x + 0.0235, 0, valley + 0.0017]));
  return cover.build();
}

function fillerCap(): BufferGeometry {
  const knurl = Array.from({ length: 48 }, (_, i): Point => circle(i % 2 ? 0.0192 : 0.0204, 48)[i]);
  return new Solid()
    .add(tube(0.0142, 0.0115, -0.012, 0.001, 24), FINISH.milled)
    .add(tube(0.0166, 0.014, 0, 0.0016, 28), FINISH.rubber)
    .add(cut(knurl, 0.009, [], 0.0006), FINISH.anodisedBlue, place([0, 0, 0.0061]))
    .add(turned([[0.0182, 0.0106], [0.0165, 0.0112], [0, 0.0112]], 32), FINISH.anodisedBlue)
    .add(cut(rounded(0.027, 0.006, 0.0025), 0.007, [], 0.0008), FINISH.anodisedBlue, place([0, 0, 0.0138]))
    .add(lettering("OIL", 0.0055, 0.0004), FINISH.milled, place([-0.0068, 0.0055, 0.0112]))
    .build();
}

function breather(): BufferGeometry {
  const hexagon = (z: number, size: number, thick: number, finish: Finish) => [cut(circle(size, 6), thick, [], 0.0007), finish, place([0, 0, z])] as const;
  const bend: Spot[] = [[0, 0, 0.017], [0, 0, 0.026], [-0.004, 0, 0.034], [-0.013, 0, 0.0385], [-0.026, 0, 0.0395]];
  return new Solid()
    .add(tube(0.0142, 0.0115, -0.012, 0.001, 24), FINISH.milled)
    .add(turned([[0.0145, 0], [0.0195, 0], [0.0195, 0.003], [0.0185, 0.004], [0.0125, 0.004]], 32), FINISH.anodisedBlue)
    .add(...hexagon(0.0085, 0.0148, 0.009, FINISH.anodisedBlue))
    .add(...hexagon(0.0165, 0.0135, 0.006, FINISH.anodisedRed))
    .add(pipe(bend, 0.0088, 16, 16), FINISH.anodisedBlue)
    .add(turned([[0.0088, -0.004], [0.0118, -0.003], [0.0118, 0.012], [0.0105, 0.013]], 20), FINISH.anodisedRed, place([-0.024, 0, 0.0395], [0, -Math.PI / 2, 0]))
    .add(pipe([[-0.034, 0, 0.0395], [-0.05, 0, 0.0395], [-0.066, 0.004, 0.0385], [-0.08, 0.012, 0.036]], 0.0098, 14, 14), FINISH.rubber)
    .build();
}

// Ignition

/** z = 0 is the seat under the hexagon. */
function sparkPlug(smooth: number): BufferGeometry {
  const shell: Finish = { ...FINISH.steel, colour: "#c3c6cb", rough: 0.28 };
  return new Solid()
    .add(turned([[0.0036, -0.019], [0.0055, -0.019], [0.006, -0.018], [0.006, -0.0025]], smooth), { ...shell, pitch: 0.00125 })
    .add(turned([[0.006, -0.0025], [0.0052, -0.0022], [0.0052, 0], [0.0088, 0], [0.0088, 0.003]], smooth), shell)
    .add(cut(circle(0.0088, 6), 0.0105, [], 0.0007), shell, place([0, 0, 0.008]))
    .add(turned([[0.0078, 0.013], [0.0078, 0.0165], [0.0068, 0.0175], [0.005, 0.0175]], smooth), shell)
    // Porcelain above, with ribs that lengthen the way for stray current, and below around the electrode.
    .add(turned([[0.005, 0.0175], [0.005, 0.0235], [0.0043, 0.0246], [0.005, 0.0257], [0.005, 0.0275], [0.0043, 0.0286], [0.0048, 0.0297], [0.004, 0.044], [0.002, 0.0448]], smooth), FINISH.ceramic)
    .add(turned([[0.0026, -0.0165], [0.0018, -0.0195], [0.0009, -0.02]], 9), FINISH.ceramic)
    .add(turned([[0.0036, -0.019], [0.0034, -0.012], [0.0026, -0.012]], 9), DARK)
    .add(turned([[0, -0.0212], [0.0004, -0.0212], [0.0004, -0.0204], [0.0009, -0.0198]], 6), FINISH.turned)
    .add(turned([[0.002, 0.0448], [0.0031, 0.046], [0.0031, 0.0485], [0.0024, 0.05], [0.0031, 0.0515], [0.0028, 0.0535], [0, 0.0535]], 9), FINISH.turned)
    .add(cut([[0.0058, -0.0188], [0.0045, -0.0188], [0.0045, -0.0214], [0.004, -0.0219], [-0.001, -0.0219], [-0.001, -0.0232], [0.0046, -0.0232], [0.0058, -0.022]], 0.0024), shell, place([0, 0, 0], [Math.PI / 2, 0, 0]))
    .build();
}

/** z = 0 lies on the valve cover. Below it the pencil reaches down to the plug. */
function ignitionCoil(smooth: number): BufferGeometry {
  const grey: Finish = { ...FINISH.plastic, colour: "#3c3f45" };
  return new Solid()
    .add(turned([[0.0045, -0.0905], [0.0074, -0.0905], [0.0082, -0.088], [0.0085, -0.056]], smooth), FINISH.rubber)
    .add(turned([[0.0045, -0.0905], [0.0035, -0.08], [0, -0.08]], 8), DARK)
    .add(turned([[0.0085, -0.056], [0.0104, -0.054], [0.0104, 0]], smooth), FINISH.plastic)
    .add(turned([[0.0104, -0.012], [0.0121, -0.01], [0.0104, -0.008], [0.0121, -0.006], [0.0104, -0.004]], smooth), FINISH.rubber)
    .add(cut(rounded(0.033, 0.026, 0.006), 0.017, [], 0.0014), FINISH.plastic, place([0, 0, 0.0085]))
    .add(brick(0.022, 0.017, 0.002), grey, place([0, 0, 0.0177]))
    .add(cut(hull([...circle(0.0078, 12, [0.0235, 0]), [0.012, 0.0115], [0.012, -0.0115]]), 0.006, [circle(0.0032, 8, [0.0235, 0])]), FINISH.plastic, place([0, 0, 0.003]))
    // The plug with its latch.
    .add(brick(0.013, 0.0165, 0.01), grey, place([-0.021, 0, 0.0095]))
    .add(brick(0.0095, 0.0185, 0.0125), FINISH.plastic, place([-0.0275, 0, 0.0095]))
    .add(brick(0.012, 0.006, 0.0022, 0.0005), { ...FINISH.plastic, colour: "#a5231c" }, place([-0.0245, 0, 0.0168]))
    .build();
}

/** Lies beside the coils and leaves at the rear end of the bank. */
function coilLoom(wells: readonly Spot[], length: number, side: number): BufferGeometry {
  const loom = new Solid();
  const [y, z] = [0.0205, COVER.valley + 0.017];
  const plug = (x: number): Spot => [x - 0.0335, 0, COVER.valley + 0.011];
  const xs = wells.map(([x]) => plug(x)[0]);
  const rear = (-side * length) / 2;
  const front = side > 0 ? Math.max(...xs) : Math.min(...xs);
  const last = rear + side * 0.012;
  const trunk = Array.from({ length: 7 }, (_, i): Spot => [front + ((last - front) * i) / 6, y + (i % 2 ? 0.0012 : 0), z]);
  loom.add(pipe([...trunk, [rear, y - 0.001, z - 0.001], [rear - side * 0.0075, y - 0.004, z - 0.008], [rear - side * 0.0105, y - 0.006, z - 0.022]], 0.0042, 36, 9), FINISH.rubber);
  for (const [x] of wells) {
    const [px, py, pz] = plug(x);
    [["#b02a22", 0.0042], ["#2456a8", 0], ["#d9d4c4", -0.0042]].forEach(([colour, across]) => {
      const offset = across as number;
      loom.add(pipe([[px - 0.0005, py + offset, pz], [px - 0.007, py + offset * 0.8 + 0.001, pz + 0.001], [px - 0.009, py + 0.01 + offset * 0.3, z - 0.001], [px - 0.004 - offset, y, z]], 0.0011, 7, 4), { ...FINISH.rubber, colour: colour as string });
    });
    loom.add(turned([[0.004, -0.0016], [0.0052, -0.0014], [0.0052, 0.0014], [0.004, 0.0016]], 10), { ...FINISH.plastic, colour: "#e4e2da" }, place([px + 0.012, y + 0.0004, z], [0, Math.PI / 2, 0]));
  }
  const at = new Matrix4().makeTranslation(rear - side * 0.0105, y - 0.0064, z - 0.03);
  loom.add(cut(rounded(0.016, 0.02, 0.003), 0.024, [], 0.001), FINISH.plastic, at.clone().multiply(place([0, 0, -0.01])));
  loom.add(cut(rounded(0.019, 0.023, 0.003), 0.007, [], 0.001), { ...FINISH.plastic, colour: "#55585e" }, at.clone().multiply(place([0, 0, -0.014])));
  loom.add(block(0.008, 0.003, 0.014, 0.0005), { ...FINISH.plastic, colour: "#a5231c" }, at.clone().multiply(place([0, 0.0115, -0.01])));
  return loom.build();
}
