// What the page says for the decisions of the firmware, and what it believed set against the truth.

import type { Wheel } from "../bench/measures.ts";
import type { Decision, ReasonName } from "../host/reasons.gen.ts";
import type { Instant } from "./recorder.ts";
import { TYRES } from "./scene/wheel.ts";

/** What a visitor can ask about. */
export type Subject = Wheel | "engine";
type Firmware = NonNullable<Instant["firmware"]>;
type Believed = Firmware["believed"];
type Sentence = (believed: Believed, wheel: Wheel) => string;

/** Front pressure above which the firmware takes the car for braked, bar. */
const BRAKING = 2;
const KMH = 3.6;

/** In whole steps of `step`, so that nobody reads "-0" or more digits than mean something. */
const shown = (value: number, step = 1) => (Math.round(value / step) * step).toFixed(step < 1 ? 1 : 0);
const rpm = (value: number) => shown(value, 10);
const percent = (share: number) => shown(share * 100);
/** The usual target is 13.5 %: in whole numbers a wheel beyond it would mostly read the same as the target. */
const slip = (share: number) => shown(share * 100, 0.1);
const limit = (believed: Believed, wheel: Wheel) => believed[`limit_bar_${wheel}`];
const rearSlip = (from: { slip_rl: number; slip_rr: number }) => Math.max(from.slip_rl, from.slip_rr);

/** For every reason what it means here. What decides about a brake or the engine also has a short name, for the list of changes. */
export const WORDS: Readonly<Record<Exclude<ReasonName, "Nothing">, readonly [short: string | null, sentence: Sentence]>> = {
  PedalDecides: ["Driver's pressure", (believed, wheel) => limit(believed, wheel) < BRAKING
    ? "Nobody is braking. The valve is open."
    : `The driver asks for ${shown(limit(believed, wheel))} bar and the tyre can take it. ABS leaves this brake alone.`],
  WheelTooSlow: ["Wheel too slow", (believed, wheel) =>
    `This wheel turns ${slip(-believed[`slip_${wheel}`])} % slower than the car; the target is ${slip(believed.slip_target)} %. ABS allows only ${shown(limit(believed, wheel))} bar, less than the road holds at the moment, so the wheel speeds up again.`],
  GripToSpare: ["Grip to spare", (believed, wheel) => {
    const slower = -believed[`slip_${wheel}`];
    const turns = slower > 0
      ? `This wheel turns ${slip(slower)} % slower than the car, less than the target of ${slip(believed.slip_target)} %.`
      : "This wheel turns no slower than the car.";
    return `${turns} ABS allows ${shown(limit(believed, wheel))} bar, a little more than the road holds at the moment.`;
  }],
  OtherRearDecides: ["Other rear wheel decides", (believed, wheel) =>
    `The other rear wheel stands less. Both rear brakes get the lower pressure, ${shown(limit(believed, wheel))} bar, which keeps the car straight.`],
  HoldsForDoubt: ["Reading in doubt", (believed, wheel) =>
    `The reading of this wheel jumped as no wheel can. ABS holds ${shown(limit(believed, wheel))} bar until it knows more.`],
  OpensAfterFreeze: ["Opens to be safe", () =>
    "This sensor kept repeating itself, so the wheel may have locked unseen. ABS opens the brake for 60 ms to get it turning again."],
  FollowsOtherFront: ["Follows the other front wheel", (believed, wheel) =>
    `This wheel has no usable sensor. It gets three quarters of the pressure in the other front brake, ${shown(limit(believed, wheel))} bar, too little to keep it locked.`],
  BlindRear: ["One rear wheel is blind", (believed, wheel) =>
    `One rear sensor is unusable. Both rear brakes get ${shown(limit(believed, wheel))} bar, a part of what the healthy wheel stands.`],
  TooSlowForAbs: ["Almost standing", () => "Below 11 km/h ABS leaves the brakes to the driver."],
  AbsOff: ["ABS is off", () => "The ABS dial is at 0. The driver's pressure goes straight to the brake."],
  TooFewWheels: ["Too few sensors", () =>
    "Two or more wheel speeds are missing, so the ECU cannot tell which wheel locks. ABS is off: plain brakes."],
  PowerUpRelease: ["Restarted on the brakes", () =>
    "The ECU restarted while the driver was braking. The wheels may stand, so every brake opens until they turn with the car."],

  SensorInDoubt: [null, () => "Its sensor just read zero or jumped by more than 8 m/s. Too early to call that a fault."],
  SensorDead: [null, () => "Its sensor is dead: exactly zero for 10 ms while the car moves. A locking wheel never reads exactly zero."],
  SensorErratic: [null, () => "Its sensor is erratic: 4 of 20 readings in a row jumped by more than 4 m/s."],
  SensorFrozen: [null, () => "Its sensor is stuck: the same number for 60 ms while the car changed its speed."],

  PedalRules: ["Nothing in the way", ({ plate, traction_dial }) =>
    `No rule takes power away. The throttle is open ${percent(plate)} %.${traction_dial === 0 ? " Traction control is off." : ""}`],
  WheelsSpin: ["Traction control", (believed) => {
    const faster = rearSlip(believed);
    // It also holds back an engine that was revved up for a lower gear on the brakes.
    const wheels = faster > 0 ? `The rear wheels slip by ${slip(faster)} %.` : "The rear wheels turn slower than the car.";
    return `${wheels} Traction control cuts ${percent(believed.ignition_cut)} % of the ignition, so that the engine gives what the road can take.`;
  }],
  RevLimit: ["Rev limiter", (believed) =>
    `The engine turns ${rpm(believed.rpm)} rpm. The limiter begins 200 below ${rpm(believed.rev_limit)} and now cuts ${percent(believed.ignition_cut)} %.`],
  Upshift: ["Changing up", () => "A higher gear is going in. The ignition is off until it is engaged, or the engine would race."],
  IntakeFilling: ["Getting ready to raise the revs", () =>
    "Before a lower gear goes in, the throttle opens for 50 ms with the ignition off. The intake is then full when the engine has to speed up."],
  EngineFastEnough: ["Engine matched", () =>
    "The engine has reached the speed of the lower gear. The ignition is off until the gear is engaged."],
  LaunchHold: ["Holding launch speed", (believed) =>
    `The launch button is held. The clutch is open and ignition cuts hold the engine, now at ${rpm(believed.rpm)} rpm.`],
  LaunchCalledOff: ["Start called off", () =>
    "The start was called off. The engine gives no torque until it has slowed down, or the car would jump."],
  PedalsLost: ["Pedals unknown", () =>
    "The pedal messages have stopped. The ECU does not know what the driver wants, so the engine gives nothing."],
  PedalsDisagree: ["Pedal sensors disagree", () =>
    "The two pedal sensors differ by more than 10 %. The engine gives nothing until both read released."],
  ThrottleJammed: ["Throttle jammed", () => "The throttle is open further than commanded. The ECU cuts the ignition instead."],
  EngineUnseen: ["Engine speed unknown", () =>
    "The engine messages have stopped. Without the engine speed the ECU allows half throttle at most."],
  IntakeStillFull: ["Intake still full", () =>
    "The driver wants less, but the intake is still full of air. Ignition cuts take the torque away at once."],
  NoGearYet: ["Waiting for the gearbox", () =>
    "The ECU has just started and does not know which gear is engaged. Until it does it commands nothing."],

  AntiStall: [null, () => "The clutch opens below 2200 rpm so that the engine does not stall."],
  ClutchDropped: [null, () => "Traction control is off, so the clutch closes in 60 ms and nothing limits the wheelspin."],
  LaunchBlind: [null, () =>
    "The rear wheels hardly turn yet and cannot be measured. The clutch carries a fixed torque at most until they do."],
  LaunchSlips: [null, () => "The clutch slips and passes on what the engine makes until the wheels have caught up."],

  ShiftsDown: [null, () =>
    "The driver pulled for a lower gear. The ECU opens the throttle itself so that the engine matches it."],
  // The firmware refuses from 100 below the limit on, so without the margin the numbers could contradict the sentence.
  WouldOverRev: [null, (believed) =>
    `The lower gear would turn the engine at ${rpm(believed.asked_rpm)} rpm. The limit is ${rpm(believed.rev_limit)} with 100 to spare, so the pull was refused.`],
  GearboxSilent: [null, () => "The gearbox reports nothing, so no gear is changed."],

  FastestWheel: [null, () => "from the fastest wheel, because it has just started."],
  FrontWheels: [null, () => "from the front wheels, which roll freely while nobody brakes."],
  Accelerometer: [null, () => "from the accelerometer, because on the brakes every wheel slips and none can be believed."],
  BrakePressure: [null, () => "from the brake pressure, because the accelerometer is silent."],
  WheelRolls: [null, () => "corrected just now by a front wheel that rolled with its brake open."],
  StartsAgain: [null, () => "started again from the front wheels, which had contradicted it for 0.3 s."],
  Standing: [null, () => "all wheels stand."],
};

/** The decision that counts most for a subject. */
export const decisionOn = (subject: Subject): Decision => (subject === "engine" ? "torque" : `brake_${subject}`);

export const shortName = (why: ReasonName) => (why === "Nothing" ? "No decision" : WORDS[why][0]!);

/** What the firmware did with a brake or the engine and why, the decision that counts most first. */
export function sentences({ why, believed }: Firmware, subject: Subject): string[] {
  const engine = subject === "engine";
  const besides: Decision[] = engine ? ["clutch", "gear"] : [`sensor_${subject}`];
  return [decisionOn(subject), ...besides].flatMap((decision, i) => {
    const reason = why[decision];
    // No sentence about the engine names a wheel.
    if (reason !== "Nothing") return WORDS[reason][1](believed, engine ? "rl" : subject);
    return i === 0 ? "The ECU has not heard from the wheels yet, so it leaves the brakes to the driver." : [];
  });
}

/** Null until the first wheel speed has come. */
export const howItKnowsTheSpeed = ({ why, believed }: Firmware): string | null =>
  why.speed === "Nothing" ? null : `How it knows the speed: ${WORDS[why.speed][1](believed, "fl")}`;

/** The front wheel with the lower brake pressure, or the engine while nobody brakes. */
export const subjectOf = ({ truth }: Instant): Subject =>
  truth.master_bar <= BRAKING ? "engine" : truth.bar_fr < truth.bar_fl ? "fr" : "fl";

export interface Comparison {
  name: string;
  /** Empty without the firmware's own numbers. */
  believed: string;
  truth: string;
  difference: string;
}

export function compare({ truth, firmware }: Instant, subject: Subject): Comparison[] {
  const believed = firmware?.believed;
  const row = (name: string, step: number, factor: number, belief: number | undefined, fact: number): Comparison => {
    const [ours, theirs] = [shown(fact * factor, step), belief === undefined ? "" : shown(belief * factor, step)];
    // Between the numbers as they are shown, or the sum would look wrong.
    const difference = shown(Number(theirs) - Number(ours), step);
    return { name, truth: ours, believed: theirs, difference: theirs === "" ? "" : Number(difference) > 0 ? `+${difference}` : difference };
  };
  const speed = row("Car speed, km/h", 0.1, KMH, believed?.car_speed, truth.vx);
  if (subject === "engine") {
    return [
      row("Engine speed, rpm", 10, 1, believed?.rpm, truth.rpm),
      row("Engine torque, N\u00a0m", 1, 1, believed?.engine_nm, truth.engine_torque),
      row("Slip of the faster rear wheel, %", 0.1, 100, believed && rearSlip(believed), rearSlip(truth)),
      speed,
    ];
  }
  const { radius } = TYRES[subject.startsWith("f") ? 0 : 1];
  const doubted = firmware !== null && firmware.why[`sensor_${subject}`] !== "Nothing";
  return [
    speed,
    ...(doubted ? [row("Speed of this wheel, km/h", 0.1, KMH, believed?.[`wheel_speed_${subject}`], truth[`omega_${subject}`] * radius)] : []),
    row("Turns slower by, %", 0.1, -100, believed?.[`slip_${subject}`], truth[`slip_${subject}`]),
    row("Pressure in the brake, bar", 1, 1, believed?.[`caliper_bar_${subject}`], truth[`bar_${subject}`]),
    ...(truth.master_bar > BRAKING ? [row("Force the road takes, kN", 0.1, 0.001, believed?.[`road_n_${subject}`], -truth[`fx_${subject}`])] : []),
  ];
}
