// Broken parts that are not electrical: the firmware has to cope with a car that is not the one it was calibrated for.

import { BRIEF_LOCK } from "./braking.ts";
import { degrees, distance, highest, largest, lockTime, mean, perWheel, reportedAfter } from "./measures.ts";
import { atLeast, atMost, NO_PADDLES, pad, PEDAL, requirement, stop, WET } from "./runs.ts";
import type { Log, Scenario } from "./scenario.ts";
import type { Script } from "./runs.ts";

const HALF_A_BRAKE =
  "A front wheel does about a third of the braking. Half of it lost costs a sixth of the whole, 1 / (1 - 1/6) = 1.2 times the distance.";
const STRAIGHT = "UN R13-H allows the car to turn by at most 15 degrees while ABS works on uneven grip (Annex 6, 5.3.6), and uneven brakes pull in the same way.";

/** Foot down in one gear, with an engine by its number. */
const pull = (label: string, engine: number, start_speed: number, seconds: number, fault?: Script) =>
  pad({ label, params: { ...NO_PADDLES, engine, start_speed, in_throttle: 1 }, seconds, fault });

const DIES = 500;
const deadCylinder: Script = (sim, ms) => ms === DIES && sim.set("fault_cylinder", 1);
/** Crankshaft turns from the failure to the code. */
function turns(log: Log<"rpm" | "ecu_dtc">): number {
  const ms = reportedAfter(log, DIES, "MISFIRE");
  return Number.isFinite(ms) ? log.rpm.subarray(DIES, DIES + ms).reduce((sum, rpm) => sum + rpm / 60_000, 0) : Infinity;
}

const WEARS = 1000;
const wornClutch = (share: number): Script => (sim, ms) => ms === WEARS && sim.set("fault_clutch", share);

const against = (broken: Log<"speed">, healthy: Log<"speed">) => distance(broken, PEDAL) / distance(healthy, PEDAL);

export const mechanical: readonly Scenario[] = [
  requirement({
    id: "BRK-1",
    title: "A brake that is not what it was",
    requirement: "ABS copes with a brake that holds less, or more, than the pressure in it says",
    runs: [
      stop("FL pads glazed", { fault: (sim) => sim.set("fault_pad_fl", 0.5) }),
      stop("healthy"),
      stop("FL loses half its pressure", { fault: (sim) => sim.set("fault_leak_fl", 0.5) }),
      stop("RL caliper drags, wet", { params: { grip: WET }, fault: (sim) => sim.set("fault_drag_rl", 10) }),
      stop("healthy, wet", { params: { grip: WET } }),
    ],
    record: ["speed", "yaw", ...perWheel("slip")],
    judge: ([pads, dry, leak, drag, wet]) => [
      atMost("pads glazed: distance against healthy", against(pads, dry), 1.2, "x", HALF_A_BRAKE),
      atMost("pressure lost: distance against healthy", against(leak, dry), 1.2, "x", HALF_A_BRAKE),
      atMost("caliper drags: distance against healthy", against(drag, wet), 1.2, "x",
        "A brake that drags only adds to the braking. What it must not do is mislead the ABS about the other wheels."),
      atMost("longest wheel lock", Math.max(...[pads, leak, drag].map((log) => lockTime(log))), 100, "ms",
        `${BRIEF_LOCK} The ABS works out what the road holds from the pressure it believes is there, and here that is wrong.`),
      atMost("furthest from straight ahead", degrees(Math.max(...[pads, leak, drag].map((log) => largest(log.yaw, PEDAL)))), 15, "deg", STRAIGHT),
    ],
  }),

  requirement({
    id: "MIS-1",
    title: "One cylinder dies",
    requirement: "Finds a cylinder that does not fire, in an engine with four cylinders as in one with twelve",
    runs: [
      pull("Flat-six in third", 0, 33, 3, deadCylinder),
      pull("V12 in sixth", 4, 62, 4, deadCylinder),
      pull("Inline-four in third", 6, 38, 3, deadCylinder),
      pull("V6, healthy", 1, 33, 3),
    ],
    record: ["engine_torque", "ecu_mode"],
    judge: ([six, twelve, four]) => [
      ...([["flat-six", six], ["V12", twelve], ["inline-four", four]] as const).map(([name, log]) =>
        atMost(`${name}: crankshaft turns until reported`, turns(log), 200, "",
          "California's rule for on-board diagnosis judges misfire that destroys a catalyst in steps of 200 turns.")),
      atMost("state of the ECU", Math.max(...[six, twelve, four].map((log) => highest(log.ecu_mode))), 0, "",
        "Reported, not acted on: the driver needs the power that is left."),
      atMost("mean torque 0.3 s after against 0.3 s before", Math.max(...[six, twelve, four].map((log) => mean(log.engine_torque, DIES, DIES + 300) / mean(log.engine_torque, DIES - 300, DIES))), 0.95, "x",
        "One cylinder of twelve is worth 8 %. If nothing is lost here, the scenario proves nothing."),
    ],
  }),

  requirement({
    id: "CLU-1",
    title: "The clutch wears out",
    requirement: "Tells a slipping clutch from a strange engine, and leaves the driver the power that is left",
    runs: [
      pull("Flat-six in third, clutch worn after 1 s", 0, 33, 4, wornClutch(0.55)),
      pull("V6 in third, clutch worn after 1 s", 1, 33, 4, wornClutch(0.33)),
    ],
    record: ["engine_torque"],
    judge: (logs) => [
      atMost("reported after", Math.max(...logs.map((log) => reportedAfter(log, WEARS, "CLUTCH_SLIPS"))), 500, "ms",
        "0.1 s until the engine is 5 % ahead, 250 ms of patience, and the time to report it."),
      atLeast("time without blaming the engine", Math.min(4000, ...logs.map((log) => reportedAfter(log, 0, "WRONG_ENGINE"))), 4000, "ms",
        "A wrong name sends the mechanic to the wrong end of the car."),
      atMost("highest engine speed against the redline", Math.max(...logs.map((log) => highest(log.rpm.map((rpm, tick) => rpm - log.redline[tick])))), -250, "rpm",
        "An engine that no longer turns the wheels runs into its limiter, which closes 300 below the redline, plus 50 of overshoot as in REV-2."),
      atLeast("flat-six: mean engine speed over the last second, against the redline", mean(logs[0].rpm.map((rpm, tick) => rpm - logs[0].redline[tick]), 3000), -1500, "rpm",
        "An ECU that takes this for a strange engine holds it at 6500, which is 2800 below this redline."),
    ],
  }),
];
