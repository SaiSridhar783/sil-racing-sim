// Broken parts that are not electrical: the firmware has to cope with a car that is not the one it was calibrated for.

import { BRIEF_LOCK } from "./braking.ts";
import { degrees, distance, largest, lockTime, perWheel } from "./measures.ts";
import { atMost, PEDAL, requirement, stop, WET } from "./runs.ts";
import type { Log, Scenario } from "./scenario.ts";

const HALF_A_BRAKE =
  "A front wheel does about a third of the braking. Half of it lost costs a sixth of the whole, 1 / (1 - 1/6) = 1.2 times the distance.";
const STRAIGHT = "UN R13-H allows the car to turn by at most 15 degrees while ABS works on uneven grip (Annex 6, 5.3.6), and uneven brakes pull in the same way.";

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
];
