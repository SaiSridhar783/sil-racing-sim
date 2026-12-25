// Everything that can break in the game "Mystery fault": what it does to the car, and every word said about it.

import { WHEELS, type Wheel } from "../../bench/measures.ts";
import type { Script } from "../../bench/runs.ts";
import type { BusFault } from "../../host/bus.ts";
import { MESSAGE, type Param } from "../../host/names.gen.ts";
import type { Setup } from "../../host/sim.ts";
import type { QuantityName } from "../quantities.ts";
import { BURNT, DIRTY, GLAZED, type Look, OILY } from "../teardown/look.ts";
import type { Part, System } from "../teardown/part.ts";
import { holds, type Unit, WHERE } from "../teardown/unit.ts";

export type PadTestName = "brake" | "pull" | "straight" | "swerve";
/** A chart, or the ECU's own trouble codes. */
export type Evidence = QuantityName | "codes";

export interface Fault {
  /** Plain words, as in the list of what can break: "damper". */
  kind: string;
  /** What this part is for, in one sentence. The same for every fault of a kind. */
  does: string;
  /** What has to come out. */
  at: Unit;
  /** On every tick since it broke, `ms` ago. Uses only its arguments, so a rewound run breaks the same way. */
  act: Script;
  /** What the driver feels, in one sentence that names no part and no corner. */
  complaint: string;
  /** How it shows. Also shown after a healthy part of this kind was taken out. */
  signs: string;
  /** What one sees on the bench. */
  found: string;
  look?: Look;
  /** What shows it best on the road. */
  evidence: Evidence;
  /** The pad test that shows it best, and the chart to read there if it is another one. */
  test: PadTestName;
  onPad?: QuantityName;
  /** The fault most easily taken for this one, where the two differ, and in words. */
  alike: { kind: string; shows: Evidence; by: string };
}

/** Names of the systems of the car, for the middle of a sentence. */
export const SYSTEM_WORDS: Readonly<Record<string, string>> = {
  body: "body and wing",
  brakes: "brakes",
  chassis: "chassis and cockpit",
  electronics: "electronics",
  engine: "engine",
  suspension: "suspension and steering",
  wheels: "wheels and tyres",
};

type Params = NonNullable<Setup["params"]>;
/** Reaches its full size after this many seconds. Like every `act` it depends on nothing but `ms`, so a fault can also start fully grown. */
const growing = (seconds: number, params: Params): Script => (sim, ms) => {
  const share = Math.min(1, ms / (seconds * 1000));
  for (const [name, value] of Object.entries(params)) sim.set(name as Param, value * share);
};
const set = (params: Params): Script => (sim) => {
  for (const [name, value] of Object.entries(params)) sim.set(name as Param, value);
};

const isFront = (wheel: Wheel) => wheel[0] === "f";
const isLeft = (wheel: Wheel) => wheel[1] === "l";
const capitalised = (text: string) => text[0].toUpperCase() + text.slice(1);

const PULLS = "When I slow down it pulls to one side, and it takes longer to stop.";
const LIGHT = "I feel nothing wrong, but a warning light has come on.";
const CROOKED = "I have to hold the wheel at an angle to go straight.";
const COUNTS = "Counts the teeth on a ring and tells the ECU how fast this wheel turns.";
const OUTWARDS = "It is bent. The wheel points outwards by a third of a degree.";
const TESTER_SAYS = {
  kind: "engine connector", shows: "codes",
  by: "The tester says what is missing. Here it is a wheel, there it is the engine.",
} as const;

const caliper = (wheel: Wheel): Fault => ({
  kind: "brake caliper",
  does: "Presses the pads against the disc.",
  at: { system: "brakes", parts: ["Piston seal", "Dust boot", `${capitalised(WHERE[wheel])} caliper`], corners: [wheel] },
  act: set({ [`fault_drag_${wheel}`]: isFront(wheel) ? 6 : 10 }),
  complaint: "Something holds it back, as if I never quite let go of the pedal.",
  signs: "Its disc keeps getting hotter than the one on the other side, even while nobody brakes. The brake pressure looks normal.",
  found: "Heat has hardened the seal behind one piston. It no longer pulls the piston back, so the pads never let go.",
  look: BURNT,
  evidence: "discTemperature",
  test: "straight",
  onPad: "discTemperature",
  alike: { kind: "tyre", shows: "discTemperature", by: "Both slow the car. A dragging caliper heats its disc, a soft tyre does not." },
});

const hose = (wheel: Wheel): Fault => ({
  kind: "brake hose",
  does: "Carries the push of the pedal to one brake.",
  at: { system: "brakes", parts: ["Copper sealing washer", "Banjo bolt", `${capitalised(WHERE[wheel])} brake hose`], corners: [wheel] },
  act: set({ [`fault_leak_${wheel}`]: 0.5 }),
  complaint: PULLS,
  signs: "On the brakes this wheel gets less pressure than the one on the other side: half of it, or somewhat more where ABS holds the other one back.",
  found: "A copper washer was used twice and no longer seals. Fluid gets out as soon as the pressure rises.",
  look: OILY,
  evidence: "brakePressure",
  test: "brake",
  alike: { kind: "brake pads", shows: "brakePressure", by: "Look at the pressure. A leak lowers it. Glazed pads get all of it and still do not bite." },
});

const pads = (wheel: Wheel): Fault => ({
  kind: "brake pads",
  does: "Rub on the disc and slow the wheel down.",
  at: { system: "brakes", parts: [isFront(wheel) ? "Front brake pad" : "Rear brake pad", "Pad retaining bolt"], corners: [wheel] },
  act: set({ [`fault_pad_${wheel}`]: 0.5 }),
  complaint: PULLS,
  signs: "The pressure is as high as on the other side, or higher where ABS holds the healthy wheel back. Still this disc stays cooler than its partner.",
  found: "The pads were overheated once. Their surface has turned to glass and slides instead of biting.",
  look: GLAZED,
  evidence: "discTemperature",
  test: "brake",
  onPad: "discTemperature",
  alike: { kind: "brake hose", shows: "brakePressure", by: "Look at the pressure. It is never lower here, often higher. A leaking hose lowers it." },
});

const deadSensor = (wheel: Wheel): Fault => ({
  kind: "wheel speed sensor",
  does: COUNTS,
  at: { system: "brakes", parts: ["Wheel speed sensor", "Sensor bolt", "Sensor bracket"], corners: [wheel] },
  act: set({ [`fault_wss_${wheel}`]: 1 }),
  complaint: LIGHT,
  signs: "The ECU names the wheel and keeps naming it, also on a smooth straight. The car drives almost as before.",
  found: "The cable is broken inside. On the tester the sensor gives no pulses.",
  evidence: "codes",
  test: "brake",
  alike: TESTER_SAYS,
});

const looseSensor = (wheel: Wheel): Fault => ({
  kind: "wheel speed sensor",
  does: COUNTS,
  at: { system: "brakes", parts: ["Sensor bolt", "Wheel speed sensor", "Sensor bracket"], corners: [wheel] },
  act: set({ [`fault_wss_${wheel}`]: 4 }),
  complaint: LIGHT,
  signs: "The ECU names the wheel after kerbs and hard braking, and takes it back on a smooth road.",
  found: "The bolt has worked loose. When the wheel shakes, the sensor loses the teeth of its ring.",
  evidence: "codes",
  test: "brake",
  alike: TESTER_SAYS,
});

const tyre = (wheel: Wheel): Fault => ({
  kind: "tyre",
  does: "Carries its corner of the car. Everything the driver asks for goes through it.",
  at: { system: "wheels", parts: ["Valve core", "Tyre valve", "Tread", "Sidewall", "Inner liner", "Body ply", "Cap ply"], corners: [wheel] },
  act: growing(25, { [`fault_puncture_${wheel}`]: 0.5 }),
  complaint: "In some corners it slides earlier than before, and it gets worse.",
  signs: "It gets hotter and hotter than the same tyre of the healthy car, and its spring is pressed in less than the one on the other side.",
  found: "The valve core does not close. Half of the air has got out.",
  evidence: "tyreTemperature",
  test: "straight",
  onPad: "travel",
  alike: { kind: "spring", shows: "travel", by: "A soft tyre lets the spring out a little. A loose spring seat presses it in." },
});

const spring = (wheel: Wheel): Fault => ({
  kind: "spring",
  does: "Carries its corner of the car and lets the wheel follow the road.",
  at: { system: "suspension", parts: ["Spring perch and lock ring", "Main spring", "Helper spring and coupler"], corners: [wheel] },
  act: growing(15, { [`fault_perch_${wheel}`]: 0.012 }),
  complaint: "It corners better one way than the other.",
  signs: "On every straight this corner is pressed in about 5 mm further than the other side. It never levels out.",
  found: "The lock ring came loose, and the seat of the spring has unscrewed by six turns.",
  evidence: "travel",
  test: "straight",
  onPad: "travel",
  alike: { kind: "damper", shows: "travel", by: "On a steady straight a loose spring still sits lower. A bent damper has long caught up." },
});

const damper = (wheel: Wheel): Fault => ({
  kind: "damper",
  does: "Stops the car from bouncing after a bump.",
  at: {
    system: "suspension",
    parts: ["Damper rod", "Damper body", "Damper piston", "Damper gland", "Shim stack", "Damper reservoir", "Reservoir hose", "Adjuster knob"],
    corners: [wheel],
  },
  act: set({ [`fault_damper_${wheel}`]: 9 }),
  complaint: "It jumps over the kerbs and rocks when I hit the pedal hard.",
  signs: "When the brakes bite, this corner moves later than the other side and catches up after a moment. On kerbs it hardly moves.",
  found: "The rod is bent and binds in its guide.",
  look: OILY,
  evidence: "travel",
  test: "brake",
  onPad: "travel",
  alike: { kind: "spring", shows: "travel", by: "Brake and wait a second. With a bent damper the difference goes away, with a loose spring it stays." },
});

const rollBarLink = (front: boolean): Fault => ({
  kind: "anti-roll bar link",
  does: "Joins the two wheels of an axle, so that the car leans less in bends.",
  at: {
    system: "suspension",
    parts: ["Drop link", "Drop link bolt", "Drop link nut", "Roll bar blade", "Blade holder"],
    corners: front ? ["fl", "fr"] : ["rl", "rr"],
  },
  act: set({ [front ? "fault_link_front" : "fault_link_rear"]: 1 }),
  complaint: front ? "It leans more than it should, and the tail is nervous." : "It leans more than it should, and it pushes wide.",
  signs: "In bends this axle leans about 6 mm more than on the healthy car. The other axle hardly changes.",
  found: "The rod end has pulled out. The bar turns freely and does nothing.",
  evidence: "lean",
  test: "swerve",
  alike: { kind: "rear wing", shows: "lean", by: "A missing link is felt in slow bends too. A loose wing only shows in fast ones." },
});

/** The arms of the steering and the links of the rear axle sit behind the wheel, so a shorter one turns the wheel outwards. */
const bent = (wheel: Wheel): Script => set({ [`fault_toe_${wheel}`]: isLeft(wheel) ? -0.006 : 0.006 });

const tieRod = (wheel: "fl" | "fr"): Fault => ({
  kind: "tie rod",
  does: "Turns the front wheel when the driver steers.",
  at: { system: "suspension", parts: ["Tie rod", "Rack boot"], corners: [wheel] },
  act: bent(wheel),
  complaint: CROOKED,
  signs: "On every straight the steering is off centre, and the car does not drift sideways. Hands off, it pulls towards the side of the bent rod.",
  found: OUTWARDS,
  evidence: "steering",
  test: "straight",
  alike: {
    kind: "toe link", shows: "steering",
    by: "Look at the sideways drift on a straight. It is 0 with a bent tie rod and not 0 with a bent toe link.",
  },
});

const toeLink = (wheel: "rl" | "rr"): Fault => ({
  kind: "toe link",
  does: "Keeps the rear wheel pointing straight ahead.",
  at: { system: "suspension", parts: ["Toe link"], corners: [wheel] },
  act: bent(wheel),
  complaint: CROOKED,
  signs: "On every straight the steering is off centre, and the car runs slightly sideways. Hands off, it pulls away from the side of the bent link.",
  found: OUTWARDS,
  evidence: "steering",
  test: "straight",
  alike: { kind: "tie rod", shows: "steering", by: "Look at the sideways drift on a straight. It is not 0 here. With a bent tie rod it is." },
});

const ONCE: readonly Fault[] = [
  {
    kind: "rear wing",
    does: "Presses the rear tyres onto the road at speed.",
    at: {
      system: "body",
      parts: ["Wing angle bolt", "Wing angle nut", "Wing bracket", "Swan neck", "Main plane", "Flap", "Gurney flap", "End plate"],
      corners: [],
    },
    // From 0.45 on the driver spins.
    act: set({ fault_wing: 0.4 }),
    complaint: "In fast corners the tail wants to overtake me. In slow ones all is well.",
    signs: "The faster it goes, the less load the rear wheels carry compared with the healthy car. In slow corners nothing shows.",
    found: "The rear bolt is gone, and the wing has swung flat.",
    evidence: "load",
    test: "straight",
    onPad: "load",
    alike: {
      kind: "anti-roll bar link", shows: "load",
      by: "A loose wing takes load off both rear wheels on a straight. A missing link changes nothing there.",
    },
  },
  {
    kind: "clutch",
    does: "Joins the engine to the gearbox.",
    at: { system: "engine", parts: ["Diaphragm spring", "Friction plate", "Floater plate", "Pressure plate", "Clutch cover"], corners: [] },
    act: set({ fault_clutch: 0.55 }),
    complaint: "The revs shoot up, but the car does not go with them.",
    signs: "At full throttle the engine turns faster than the wheels ask for.",
    found: "Cooked in bad starts, the spring has lost its force and the plates slip.",
    look: BURNT,
    evidence: "engine",
    test: "pull",
    alike: { kind: "ignition coil", shows: "engine", by: "With a dead coil the engine speed still fits the road speed. With a worn clutch it runs ahead." },
  },
  {
    kind: "ignition coil",
    does: "Makes the spark for one cylinder.",
    at: { system: "engine", parts: ["Ignition coil", "Coil bolt"], corners: [] },
    act: set({ fault_cylinder: 1 }),
    complaint: "It runs rough and has lost some of its pull.",
    signs: "The engine pulls about a sixth less, all the time, and you can hear it run unevenly.",
    found: "Its winding has burnt through. One cylinder has stopped working.",
    look: BURNT,
    evidence: "engine",
    test: "pull",
    alike: { kind: "alternator", shows: "engine", by: "A dead coil costs a sixth of the power all the time. The alternator takes all of it, for a moment." },
  },
  {
    kind: "throttle",
    does: "Lets air into the engine. The ECU moves it.",
    at: { system: "engine", parts: ["Throttle shaft", "Throttle actuator", "Actuator screw"], corners: [] },
    // Waits for full throttle, and then holds itself: jammed shut, the ECU would notice nothing.
    act: (sim) => sim.set("fault_plate", Number(sim.get("plate") > 0.9)),
    complaint: "I lift my foot, and it keeps pulling.",
    signs: "The driver lifts, and the throttle stays open. The ECU notices and cuts the ignition instead.",
    found: "There is grit in the bearing of its shaft. It jams where it is.",
    look: DIRTY,
    evidence: "codes",
    test: "pull",
    alike: { kind: "engine connector", shows: "codes", by: "Both hold the engine back. The tester says which of the two it is." },
  },
  {
    kind: "engine connector",
    does: "Carries the signals of the engine to the ECU.",
    at: { system: "electronics", parts: ["Engine connector", "Connector screw"], corners: [] },
    act: (sim) => {
      sim.bus.faults = BOUNCING;
    },
    complaint: "Half the power is gone, and it will not change gear.",
    signs: "The ECU no longer hears the engine properly. It allows half throttle and changes no gear.",
    found: "The red ring never clicked. The contacts bounce.",
    evidence: "codes",
    test: "pull",
    alike: { kind: "alternator", shows: "codes", by: "Plug in the tester. The connector leaves a trouble code, the alternator none." },
  },
  {
    kind: "alternator",
    does: "Makes the electricity for the ECU and everything else.",
    at: { system: "engine", parts: ["Voltage regulator", "Alternator rear housing", "Stator", "Rotor", "Alternator front housing"], corners: [] },
    act: (sim, ms) => {
      if (ms % 7000 === 0) sim.rebootEcu(300);
    },
    complaint: "It goes dead for a moment, comes back, and does it again.",
    signs: "Every seven seconds the engine gives nothing for about a third of a second. There is no trouble code, because each restart wipes the ECU's memory.",
    found: "A worn brush lets the voltage collapse, and the ECU starts again each time.",
    evidence: "engine",
    test: "pull",
    alike: { kind: "engine connector", shows: "codes", by: "Plug in the tester. The alternator leaves no trouble code, the connector does." },
  },
  {
    kind: "brake balance bar",
    does: "Shares the push of the foot between front and rear brakes.",
    at: { system: "chassis", parts: ["Brake balance bar"], corners: [] },
    act: set({ brake_bias: 0.8 }),
    complaint: "It needs longer to stop, and the nose does all the work.",
    signs: "Both rear brakes get far less pressure than on the healthy car, left and right alike, and their discs stay cooler.",
    found: "The lock nut has come loose. The bar has wandered over to the front cylinder.",
    evidence: "brakePressure",
    test: "brake",
    alike: { kind: "brake hose", shows: "brakePressure", by: "A leaking hose takes the pressure from one wheel. This takes it from both rear wheels alike." },
  },
];

/** A bad contact: four of five messages of the engine get lost. */
const BOUNCING: readonly BusFault[] = [{ kind: "drop", id: MESSAGE.Powertrain, rate: 0.8 }];

/** The order of the list the player sees. */
export const FAULTS: readonly Fault[] = [
  ...[caliper, hose, pads, deadSensor, looseSensor, tyre, spring, damper].flatMap((make) => WHEELS.map(make)),
  ...[true, false].map(rollBarLink),
  ...(["fl", "fr"] as const).map(tieRod),
  ...(["rl", "rr"] as const).map(toeLink),
  ...ONCE,
];

/** Everything that can break in the game, once each. */
export const KINDS: readonly Fault[] = [...Map.groupBy(FAULTS, ({ kind }) => kind).values()].map(([first]) => first);

/** A fault of the unit that this copy of a part belongs to, or null if it never breaks in this game. */
export const faultAt = (item: { system: System; part: Part }, copy: number): Fault | null =>
  FAULTS.find(({ at }) => holds(at, item, copy)) ?? null;

/** "front left damper", "front anti-roll bar link", "alternator" */
export function nameOf({ kind, at: { corners } }: Fault): string {
  if (corners.length === 0) return kind;
  if (corners.length === 1) return `${WHERE[corners[0]]} ${kind}`;
  return `${isFront(corners[0]) ? "front" : "rear"} ${kind}`;
}
