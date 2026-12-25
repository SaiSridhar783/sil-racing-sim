// Broken wires, stuck sensors and a power cut: what is lost, and what must survive.

import { MESSAGE, TROUBLE } from "../host/names.gen.ts";
import { BRIEF_LOCK } from "./braking.ts";
import {
  delay, distance, gripUsed, highest, largest, lockTime, lowest, mean, perWheel, reportedAfter, settling, slowerThan,
  WALKING_PACE, WHEELS,
} from "./measures.ts";
import {
  atLeast, atMost, busFault, frozen, KMH, NO_PADDLES, pad, PEDAL, requirement, sensorFault, stop, unplugged, WET,
} from "./runs.ts";
import type { Log, Scenario } from "./scenario.ts";

const SURVIVES =
  "UN R13-H, the brake regulation for passenger cars, wants 80 % of the prescribed braking to survive any single electrical fault (Annex 6, 4.2), 5.15 m/s². We ask for more: 80 % of what the healthy car does, 1 / 0.8 = 1.25 times the distance.";
const RUNAWAY = "The last thing the ECU heard was full throttle. At 10 m/s² every 100 ms adds 1 m/s that nobody asked for.";
const PLAIN_BRAKES = "Without ABS the driver must still get the plain brakes, 110 bar at full pedal, and not open valves.";
const PEDAL_RULE =
  "Formula SAE rule T.4.2: when the two pedal sensors disagree by more than 10 % for 100 ms, the torque goes. 50 ms on top for bus and intake.";
const NOTHING_TO_LOSE = "An engine that gave no torque to begin with would pass the check that the torque goes.";
const MISSED_FRAMES = "The ECU calls a message lost after ten missed periods, 50 ms here, plus the time to report it.";

const longerThan = (healthy: Log<"speed">, faulty: Log<"speed">) => distance(faulty, PEDAL) / distance(healthy, PEDAL);

/** Lower of the two mean front caliper pressures, from 100 ms after the pedal to walking pace. */
function frontPressure(log: Log<"speed" | "bar_fl" | "bar_fr">): number {
  const end = slowerThan(log, WALKING_PACE, PEDAL + 100);
  return Math.min(mean(log.bar_fl, PEDAL + 100, end), mean(log.bar_fr, PEDAL + 100, end));
}

/** Cornering at 1 g, as in ABS-5. */
const BEND = { start_speed: 28, pad_radius: 80 };

/** Front left at the pedal, front right in the middle of the stop, rear left while cruising, rear right at the pedal. */
const FAILS_AT = [PEDAL, PEDAL + 300, PEDAL - 1000, PEDAL];

function deadOrFrozenSensor(
  id: string,
  kind: "dead" | "frozen",
  limits: { lock: number; lockReason: string; code: number; codeReason: string },
): Scenario {
  return requirement({
    id,
    title: `Wheel-speed sensor ${kind}`,
    requirement: `Finds a ${kind} wheel-speed sensor and keeps braking that wheel`,
    runs: [
      ...WHEELS.map((wheel, i) =>
        stop(`${wheel.toUpperCase()} ${kind} at ${FAILS_AT[i] / 1000} s`, { fault: sensorFault(wheel, FAILS_AT[i], kind) }),
      ),
      stop("healthy"),
      stop(`FL ${kind} at the pedal, wet`, { params: { grip: WET }, fault: sensorFault("fl", PEDAL, kind) }),
      stop("healthy, in a left-hand bend", { params: BEND }),
      stop(`RL ${kind}, in a left-hand bend`, { params: BEND, fault: sensorFault("rl", PEDAL - 500, kind) }),
    ],
    record: ["speed", ...perWheel("slip", "bar")],
    judge: (logs) => [
      ...WHEELS.flatMap((wheel, i) => {
        const log = logs[i];
        const name = wheel.toUpperCase();
        const partner = WHEELS[i ^ 1];
        const braking = Math.max(PEDAL, FAILS_AT[i]);
        const pressure = (of: typeof wheel) =>
          mean(log[`bar_${of}` as const], braking + 150, slowerThan(log, WALKING_PACE, braking));
        // Zero shows at any speed; a frozen reading is right until the car slows down.
        const noticeable = kind === "dead" ? FAILS_AT[i] : braking;
        return [
          atMost(`${name}: distance against healthy`, longerThan(logs[4], log), 1.25, "x", SURVIVES),
          // Below 1 bar the partner is not braking either.
          atLeast(`${name}: pressure against its partner`, pressure(wheel) / Math.max(1, pressure(partner)), 0.6, "x",
            "A dead sensor looks like a locked wheel. The classic mistake is to release that brake for good."),
          atMost(`${name}: longest wheel lock`, lockTime(log), limits.lock, "ms", limits.lockReason),
          atMost(`${name}: reported after`, reportedAfter(log, noticeable, TROUBLE[i]), limits.code, "ms", limits.codeReason),
        ];
      }),
      atMost("FL, wet: longest wheel lock", lockTime(logs[5]), limits.lock, "ms",
        `${limits.lockReason} In the wet less load moves to the front, so a pressure that a blind front wheel stands in the dry can lock it, and its sensor cannot tell.`),
      atMost("RL, bend: longest wheel lock", lockTime(logs[7]), limits.lock, "ms",
        `${limits.lockReason} The bend takes the load off the inner rear wheel. What the outer one stands locks it, and its sensor cannot tell.`),
      atMost("RL, bend: distance against healthy", longerThan(logs[6], logs[7]), 1.25, "x", SURVIVES),
    ],
  });
}

export const faults: readonly Scenario[] = [
  requirement({
    id: "COM-1",
    title: "One frame in five corrupted",
    requirement: "Ignores corrupted frames",
    // A downshift blips the engine, which would hide torque from a flipped bit. So nobody shifts.
    runs: [
      stop("20 % of every sensor frame corrupted", {
        params: NO_PADDLES,
        fault: busFault(0,
          ...[MESSAGE.WheelSpeeds, MESSAGE.Imu, MESSAGE.Driver, MESSAGE.Powertrain, MESSAGE.Dash].map(
            (id) => ({ kind: "corrupt", id, rate: 0.2 }) as const,
          )),
      }),
      stop("clean bus", { params: NO_PADDLES }),
    ],
    record: ["speed", "engine_torque", ...perWheel("slip")],
    judge: ([corrupted, clean]) => [
      atMost("distance against a clean bus", longerThan(clean, corrupted), 1.05, "x",
        "A frame that fails its checksum is thrown away and the next one comes 2 to 5 ms later. That may cost very little."),
      atMost("longest wheel lock", lockTime(corrupted), 100, "ms", BRIEF_LOCK),
      atMost("trouble codes", largest(corrupted.ecu_dtc), 0, "",
        "A message counts as lost after ten bad frames in a row. At one in five the odds of that are one in ten million."),
      atMost("highest torque while braking",
        highest(corrupted.engine_torque, PEDAL + 150, slowerThan(corrupted, WALKING_PACE, PEDAL)), 40, "N m",
        "The foot is off the accelerator. More torque than idling needs can only come from a flipped bit that was believed."),
    ],
  }),

  requirement({
    id: "COM-2",
    title: "Pedal box unplugged",
    requirement: "Removes torque when the pedal frame disappears and keeps ABS working",
    runs: [
      pad({
        label: "unplugged at full throttle, plugged in again",
        params: { start_speed: 30, in_throttle: 1 },
        seconds: 3,
        fault(sim, ms) {
          unplugged(MESSAGE.Driver, 1000)(sim, ms);
          if (ms === 1600) sim.bus.faults = [];
        },
      }),
      stop("unplugged, then full brakes", { fault: unplugged(MESSAGE.Driver, PEDAL - 500) }),
    ],
    record: ["speed", "engine_torque", "ecu_mode", ...perWheel("slip", "fx", "fy", "f_max")],
    judge: ([drive, brake]) => [
      atMost("torque gone for good after", settling(1000, 1600, (tick) => drive.engine_torque[tick] <= 0), 100, "ms", RUNAWAY),
      atMost("LOST_DRIVER reported after", reportedAfter(drive, 1000, "LOST_DRIVER"), 100, "ms",
        "Ten missed frames at 5 ms, plus the time to report it."),
      atLeast("lowest mode while unplugged", lowest(drive.ecu_mode, 1100, 1600), 2, "",
        "Mode 2 is limp: the dash must say why the engine no longer answers."),
      atLeast("time until the torque is back", delay(drive, 1600, (tick) => drive.engine_torque[tick] > 0), 95, "ms",
        "20 good frames at 5 ms. A plug with a loose contact must not make the engine pulse."),
      atMost("code gone after plugging in", delay(drive, 1600, (tick) => drive.ecu_dtc[tick] === 0), 150, "ms",
        "The same 20 frames, plus the time to report it. Then the car is whole again."),
      atLeast("braking blind: grip used", gripUsed(brake, PEDAL), 0.75, "of peak",
        "The ECU no longer knows how hard the driver brakes, yet it still hears the wheels. UN R13-H asks for 75 % of the grip (Annex 6, 5.2.1)."),
      atMost("braking blind: longest wheel lock", lockTime(brake), 100, "ms", BRIEF_LOCK),
    ],
  }),

  requirement({
    id: "COM-3",
    title: "A sender stuck repeating itself",
    requirement: "Treats a frame that only repeats itself as no frame",
    runs: [
      pad({
        label: "pedal frame frozen at full throttle, then the driver lifts",
        params: { start_speed: 30, in_throttle: 1 },
        seconds: 2.5,
        driver: (sim, ms) => ms === 1100 && sim.set("in_throttle", 0),
        fault: frozen(MESSAGE.Driver, 1000),
      }),
      stop("wheel speeds frozen just before the stop", { fault: frozen(MESSAGE.WheelSpeeds, PEDAL - 100) }),
    ],
    record: ["speed", "engine_torque", "bar_fl", "bar_fr"],
    judge: ([drive, brake]) => [
      atMost("torque gone for good after", settling(1000, drive.ticks, (tick) => drive.engine_torque[tick] <= 0), 100, "ms",
        `${RUNAWAY} The checksum of a repeated frame is right; only its counter gives it away.`),
      atLeast("highest torque before the fault", highest(drive.engine_torque, 500, 1000), 100, "N m", NOTHING_TO_LOSE),
      atMost("LOST_WHEEL_SPEEDS reported after", reportedAfter(brake, PEDAL - 100, "LOST_WHEEL_SPEEDS"), 100, "ms",
        "Every wheel seems to hold its speed. Until the ECU notices, no wheel can be seen locking."),
      atLeast("mean front pressure", frontPressure(brake), 100, "bar", PLAIN_BRAKES),
    ],
  }),

  requirement({
    id: "COM-4",
    title: "Accelerometer unplugged",
    requirement: "Brakes nearly as well without the accelerometer",
    runs: [
      stop("unplugged at the pedal, dry", { fault: unplugged(MESSAGE.Imu, PEDAL) }),
      stop("healthy, dry"),
      stop("unplugged at the pedal, wet", { params: { grip: WET }, fault: unplugged(MESSAGE.Imu, PEDAL) }),
      stop("healthy, wet", { params: { grip: WET } }),
    ],
    record: ["speed"],
    judge: ([dry, healthyDry, wet, healthyWet]) => [
      atMost("dry distance against healthy", longerThan(healthyDry, dry), 1.25, "x", SURVIVES),
      atMost("wet distance against healthy", longerThan(healthyWet, wet), 1.25, "x", SURVIVES),
      atMost("LOST_IMU reported after", reportedAfter(dry, PEDAL, "LOST_IMU"), 75, "ms", MISSED_FRAMES),
    ],
  }),

  requirement({
    id: "COM-5",
    title: "Engine frame lost",
    requirement: "Protects the engine without seeing its speed",
    runs: [
      pad({
        label: "unplugged at full throttle in second",
        params: { ...NO_PADDLES, start_speed: 28, in_throttle: 1 },
        seconds: 6,
        driver(sim, ms) {
          if (ms === 2500) sim.set("in_up", 1);
          if (ms === 2600) sim.set("in_up", 0);
        },
        fault: unplugged(MESSAGE.Powertrain, 1000),
      }),
    ],
    record: ["gear", "plate", "engine_torque"],
    judge: ([log]) => [
      atMost("highest engine speed", highest(log.rpm), 9200, "rpm",
        "The limiter has to work from the rear wheels: 9000 plus 2 % of tyre slip."),
      atMost("largest throttle opening", highest(log.plate, 1200), 0.52, "",
        "Without knowing the engine speed the ECU allows half throttle; 2 % for the position control."),
      atLeast("mean torque from 0.2 to 0.7 s after", mean(log.engine_torque, 1200, 1700), 100, "N m",
        "Capped, not dead: the car has to get out of the way and back to the pits."),
      atMost("gear changes", largest(log.gear.map((gear) => gear - log.gear[999]), 1000), 0, "",
        "Matching the engine to a new gear needs its speed, so the pull of the paddle must be ignored."),
      atMost("LOST_POWERTRAIN reported after", reportedAfter(log, 1000, "LOST_POWERTRAIN"), 75, "ms", MISSED_FRAMES),
    ],
  }),

  requirement({
    id: "COM-6",
    title: "Dash unplugged",
    requirement: "Keeps the dial settings when the dash is unplugged",
    runs: [stop("unplugged 1.8 s before the stop", { fault: unplugged(MESSAGE.Dash, PEDAL - 1800) })],
    record: ["speed", ...perWheel("fx", "fy", "f_max")],
    judge: ([log]) => [
      atLeast("grip used", gripUsed(log, PEDAL), 0.9, "of peak",
        "The same as with the dash connected (ABS-1). Taking a silent dash for a dial at 0 would switch ABS off."),
      atMost("LOST_DASH reported after", reportedAfter(log, PEDAL - 1800, "LOST_DASH"), 600, "ms",
        "The dash sends slowly, so ten missed frames take longer than elsewhere. Nothing depends on it at once."),
    ],
  }),

  requirement({
    id: "COM-7",
    title: "Brake command lost for a moment",
    requirement: "Has the wheels under control again as soon as its brake commands get through",
    runs: [
      stop("wet, no command from 0.5 to 0.8 s after the pedal", {
        params: { grip: WET },
        fault(sim, ms) {
          unplugged(MESSAGE.BrakeCmd, PEDAL + 500)(sim, ms);
          if (ms === PEDAL + 800) sim.bus.faults = [];
        },
      }),
      stop("healthy, wet", { params: { grip: WET } }),
    ],
    record: ["speed", ...perWheel("slip")],
    judge: ([gap, healthy]) => [
      atMost("longest wheel lock once the commands are back", lockTime(gap, PEDAL + 950), 100, "ms",
        `${BRIEF_LOCK} Counted from 150 ms after the first command. The wheels lock in the gap, but the ECU does not know why and must not take their speed for the car's.`),
      atLeast("longest wheel lock of all", lockTime(gap), 100, "ms",
        "If no wheel locks while the commands are missing, the run is too easy to prove anything."),
      atMost("distance against healthy", longerThan(healthy, gap), 1.25, "x", SURVIVES),
    ],
  }),

  requirement({
    id: "PED-1",
    title: "Pedal sensors disagree",
    requirement: "Removes torque when the two pedal sensors disagree, until the pedal is released",
    runs: [
      pad({
        label: "sensor B sticks at half, driver goes to full and back",
        params: { ...NO_PADDLES, start_speed: 30, in_throttle: 0.5 },
        seconds: 3.6,
        driver(sim, ms) {
          if (ms === 1000) sim.set("in_throttle", 1);
          if (ms === 2000) sim.set("in_throttle", 0.5);
          if (ms === 2500) sim.set("in_throttle", 0);
          if (ms === 3000) sim.set("in_throttle", 1);
        },
        fault(sim, ms) {
          if (ms === 800) sim.set("fault_pedal_b", 1);
          if (ms === 2600) sim.set("fault_pedal_b", 0);
        },
      }),
      pad({
        label: "sensor B sticks at half, driver lifts",
        params: { ...NO_PADDLES, start_speed: 30, in_throttle: 0.5 },
        seconds: 1.6,
        driver: (sim, ms) => ms === 1000 && sim.set("in_throttle", 0.3),
        fault: (sim, ms) => ms === 800 && sim.set("fault_pedal_b", 1),
      }),
      pad({
        label: "the sensors disagree for 60 ms",
        params: { ...NO_PADDLES, start_speed: 30, in_throttle: 0.5 },
        seconds: 1.6,
        driver(sim, ms) {
          if (ms === 1000) sim.set("in_throttle", 0.8);
          if (ms === 1060) sim.set("in_throttle", 0.5);
        },
        fault: (sim, ms) => ms === 800 && sim.set("fault_pedal_b", 1),
      }),
    ],
    record: ["engine_torque"],
    judge: ([full, lift, blip]) => [
      atMost("torque gone after", settling(1000, 2000, (tick) => full.engine_torque[tick] <= 0), 150, "ms", PEDAL_RULE),
      atMost("highest torque once both read half again", highest(full.engine_torque, 2000, 2500), 0, "N m",
        "Two sensors that agree by chance are not repaired. Only a released pedal proves that they are."),
      atLeast("lowest torque after the pedal was released", lowest(full.engine_torque, 3100), 100, "N m",
        "The fault is gone and the pedal has been at rest, so the car must drive again."),
      atMost("driver lifts: torque gone after", settling(1000, lift.ticks, (tick) => lift.engine_torque[tick] <= 0), 150, "ms",
        `${PEDAL_RULE} This is the dangerous direction: the stuck sensor asks for more than the driver.`),
      atLeast("lowest torque through 60 ms of disagreement", lowest(blip.engine_torque, 800), 50, "N m",
        "The two sensors never move in perfect step. A cut before the 100 ms are over would be a nuisance on every bump."),
    ],
  }),

  deadOrFrozenSensor("WSS-1", "dead", {
    lock: 100,
    lockReason: BRIEF_LOCK,
    code: 100,
    codeReason: "From 55 m/s to nothing between two readings is 25 times what the brakes can do, so the ECU can know at once.",
  }),
  deadOrFrozenSensor("WSS-2", "frozen", {
    lock: 150,
    lockReason: `${BRIEF_LOCK} 50 ms more are allowed here, because nothing gives a frozen reading away until the car has slowed down.`,
    code: 250,
    codeReason:
      "The reading is wrong only once the car has slowed by 3 %, which takes 0.1 s at 2 g. Then 100 ms to be sure, and the time to report it.",
  }),

  requirement({
    id: "WSS-3",
    title: "Two sensors dead, one erratic",
    requirement: "Falls back to plain brakes when it can no longer tell which wheel locks",
    runs: [
      stop("both fronts dead 1.5 s before the pedal", {
        fault(sim, ms) {
          sensorFault("fl", PEDAL - 1500, "dead")(sim, ms);
          sensorFault("fr", PEDAL - 1500, "dead")(sim, ms);
        },
      }),
      stop("FR erratic during the stop", { fault: sensorFault("fr", PEDAL + 300, "erratic") }),
      stop("healthy"),
    ],
    record: ["speed", "bar_fl", "bar_fr"],
    judge: ([both, erratic, healthy]) => [
      atLeast("both dead: mean front pressure", frontPressure(both), 100, "bar", PLAIN_BRAKES),
      atMost("both dead: reported after",
        Math.max(reportedAfter(both, PEDAL - 1500, "WHEEL_FL"), reportedAfter(both, PEDAL - 1500, "WHEEL_FR")), 100, "ms",
        "Two wheels at exactly zero while the others turn at 200 km/h can only be the sensors."),
      atMost("erratic: reported after", reportedAfter(erratic, PEDAL + 300, "WHEEL_FR"), 100, "ms",
        "The reading jumps by more than any wheel can in 2 ms. A handful of such jumps settles it."),
      atMost("erratic: distance against healthy", longerThan(healthy, erratic), 1.25, "x", SURVIVES),
    ],
  }),

  requirement({
    id: "WSS-4",
    title: "Wheel-speed sensor loose",
    requirement: "Copes with a sensor that fails only while its wheel shakes",
    runs: [
      stop("FL loose from 1 s", { fault: sensorFault("fl", PEDAL - 1000, "loose") }),
      stop("healthy"),
    ],
    record: ["speed", ...perWheel("slip")],
    judge: ([loose, healthy]) => [
      atMost("reported after the pedal", reportedAfter(loose, PEDAL, "WHEEL_FL"), 150, "ms",
        "The car dives as the brakes bite, and the sensor fails in the moment ABS needs it. 100 ms as for an erratic sensor, and 50 ms until the wheel moves."),
      atLeast("time without a code before the pedal", Math.min(1000, reportedAfter(loose, PEDAL - 1000, "WHEEL_FL")), 1000, "ms",
        "On a smooth road the wheel does not shake, and a loose sensor reads as well as a tight one."),
      atMost("longest wheel lock", lockTime(loose), 100, "ms", BRIEF_LOCK),
      atMost("distance against healthy", longerThan(healthy, loose), 1.25, "x", SURVIVES),
    ],
  }),

  requirement({
    id: "PWR-1",
    title: "The ECU restarts at speed",
    requirement: "Comes back in the right gear and with ABS after a power cut",
    runs: [
      pad({
        label: "restart at 250 km/h in sixth",
        params: { ...NO_PADDLES, start_speed: 250 * KMH, in_throttle: 1 },
        seconds: 3,
        fault: (sim, ms) => ms === 1000 && sim.rebootEcu(100),
      }),
      stop("no restart"),
      stop("restart in the middle of a stop", { fault: (sim, ms) => ms === PEDAL + 500 && sim.rebootEcu(100) }),
      stop("0.3 s without power in the middle of a wet stop", {
        params: { grip: WET },
        fault: (sim, ms) => ms === PEDAL + 500 && sim.rebootEcu(300),
      }),
    ],
    record: ["speed", "gear", "engine_torque", ...perWheel("slip")],
    judge: ([fast, healthy, brake, wet]) => [
      atMost("furthest from sixth gear", largest(fast.gear.map((gear) => gear - 6)), 0, "",
        "An ECU that wakes up assuming first gear would engage it, and turn the engine at 24277 rpm."),
      atMost("highest engine speed", highest(fast.rpm), 9000, "rpm", "The rev limit. Nothing in a restart may push the engine past it."),
      atMost("torque back after", delay(fast, 1100, (tick) => fast.engine_torque[tick] > 200), 300, "ms",
        "Counted from the return of power. A car without drive on a fast straight is in everybody's way."),
      atMost("distance against no restart", longerThan(healthy, brake), 1.25, "x", SURVIVES),
      atMost("longest wheel lock after the restart", lockTime(brake, PEDAL + 750), 100, "ms",
        `${BRIEF_LOCK} Counted from 150 ms after power returns. Wheels that locked in the dark read zero, which the ECU must not take for standstill.`),
      atMost("wet: longest wheel lock after the restart", lockTime(wet, PEDAL + 950), 100, "ms",
        `${BRIEF_LOCK} After 0.3 s in the dark every wheel stands, and on a wet road they need longer to turn again. An ECU that brakes before they do takes their speed for the car's.`),
    ],
  }),

  requirement({
    id: "ETC-1",
    title: "Throttle jammed open",
    requirement: "Cuts the ignition when the throttle plate does not follow its command",
    runs: [
      pad({
        label: "jammed at full throttle, then the driver eases to 20 %",
        params: { start_speed: 45, in_throttle: 1 },
        seconds: 3,
        driver: (sim, ms) => ms === 1500 && sim.set("in_throttle", 0.2),
        fault: (sim, ms) => ms === 1400 && sim.set("fault_plate", 1),
      }),
    ],
    record: ["engine_torque"],
    judge: ([log]) => [
      atMost("torque gone for good after", settling(1500, log.ticks, (tick) => log.engine_torque[tick] <= 0), 300, "ms",
        "Formula SAE rule IC.4.7 allows a throttle that does not follow for 1 s. At full power that is a long time, and the ECU can see it in 0.1 s."),
      atLeast("highest torque before the jam", highest(log.engine_torque, 1000, 1400), 100, "N m",
        NOTHING_TO_LOSE),
    ],
  }),
];
