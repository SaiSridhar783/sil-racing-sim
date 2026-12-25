// Traction control, launch, gear changes and the rev limiter.

import type { Log, Scenario } from "./scenario.ts";
import {
  delay, highest, largest, longest, lowest, mean, perWheel, reportedAfter, sideslip, type PerWheel,
} from "./measures.ts";
import { atLeast, atMost, band, KMH, NO_PADDLES, pad, REAR_AXLE, requirement, WET } from "./runs.ts";

const HAZARD = "This run has traction control switched off. If nothing goes wrong here, the scenario is too easy to prove anything.";
const LAUNCH = 2000;

const launch = (label: string, dial_tc: number) =>
  pad({
    label,
    params: { grip: WET, dial_tc, in_throttle: 1, in_launch: 1 },
    seconds: 12,
    until: (sim) => sim.get("speed") >= 100 * KMH,
    driver: (sim, ms) => ms === LAUNCH && sim.set("in_launch", 0),
  });

/** Longest time with a rear wheel at more than twice the slip at which it grips best. */
const wheelspin = (log: Log<PerWheel<"slip">>) =>
  longest(0, log.ticks, (tick) => Math.max(log.slip_rl[tick], log.slip_rr[tick]) > 0.24);

/** Second down pull of the stab in REV-1. */
const STAB_PULL = 2200;

export const powertrain: readonly Scenario[] = [
  requirement({
    id: "TRC-1",
    title: "Standing start, wet",
    requirement: "Launches close to what the tyres allow and does not creep before the start",
    runs: [
      launch("launch and traction control", 5), launch("traction control off", 0),
      pad({
        label: "foot off the throttle, then the button released",
        params: { grip: WET, in_throttle: 1, in_launch: 1 },
        seconds: 4,
        driver(sim, ms) {
          if (ms === 1500) sim.set("in_throttle", 0);
          if (ms === 1600) sim.set("in_launch", 0);
        },
      }),
    ],
    record: ["speed", "x"],
    judge: ([on, , off]) => [
      atMost("0 to 100 km/h", (on.ticks - LAUNCH) / 1000, 5.05, "s",
        "With the rear tyres at their best all the way it takes 4.21 s. A start may cost 20 % more; one with spinning wheels costs 25 %."),
      atMost("creep while the button is held", largest(on.x.map((x) => x - on.x[0]), 0, LAUNCH), 0.05, "m",
        "A car that moves before the lights go out has jumped the start."),
      atMost("creep after a start that was called off", largest(off.x.map((x) => x - off.x[0])), 0.05, "m",
        "A driver who gives up a start must not be pushed into the car in front."),
    ],
  }),

  requirement({
    id: "TRC-2",
    title: "Full throttle out of a hairpin, wet",
    requirement: "Full throttle in a wet hairpin does not spin the car",
    runs: [5, 0].map((dial_tc) =>
      pad({
        label: dial_tc ? "traction control on" : "traction control off",
        params: { grip: WET, start_speed: 10, pad_radius: 30, dial_tc },
        seconds: 3,
        driver: (sim, ms) => ms === 1000 && sim.set("in_throttle", 1),
      }),
    ),
    record: ["speed", "beta"],
    judge: ([on, off]) => [
      atMost("sideslip", sideslip(on, 1000), 8, "deg",
        "The rear tyres give their most at 6 deg. Two degrees beyond that the back of the car is sliding."),
      atLeast("speed gained", on.speed[on.ticks - 1] - on.speed[1000], 2, "m/s",
        "Cutting all the torque would also keep the car straight. The driver asked to accelerate."),
      atLeast("traction control off: sideslip", sideslip(off, 1000), 30, "deg", HAZARD),
    ],
  }),

  requirement({
    id: "TRC-3",
    title: "Wet patch at full throttle",
    requirement: "Contains wheelspin on a wet patch and gives the torque back after it",
    runs: [5, 0].map((dial_tc) =>
      pad({
        label: dial_tc ? "traction control on" : "traction control off",
        params: { start_speed: 15, dial_tc, ...band(30, 60, 0.4) },
        seconds: 6,
        until: (sim) => sim.get("x") > 110,
        driver: (sim, ms) => ms === 200 && sim.set("in_throttle", 1),
      }),
    ),
    record: ["x", "plate", "engine_torque", "ecu_tc_cut", ...perWheel("slip")],
    judge([on, off]) {
      const leaves = delay(on, 0, (tick) => on.x[tick] > 60 + REAR_AXLE);
      return [
        atMost("longest wheelspin", wheelspin(on), 150, "ms",
          "Counted above a slip of 0.24, twice that of peak grip. 150 ms is over before a driver could have reacted."),
        atMost("full torque back after the patch",
          delay(on, leaves, (tick) => on.plate[tick] > 0.9 && on.engine_torque[tick] > 350), 400, "ms",
          "Throttle and intake need about 50 ms. A cut that lingers for half a second is slower than the wheelspin it prevented."),
        atLeast("largest cut reported", highest(on.ecu_tc_cut), 0.1, "",
          "Grip falls to 40 %, so the ECU must take torque away, and the dash must show it."),
        atLeast("traction control off: longest wheelspin", wheelspin(off), 300, "ms", HAZARD),
      ];
    },
  }),

  requirement({
    id: "SHF-1",
    title: "Gear changes",
    requirement: "Changes one gear per pull, with a cut on the way up and a blip on the way down",
    runs: [
      pad({
        label: "paddle held for half a second",
        params: { ...NO_PADDLES, start_speed: 20, in_throttle: 1 },
        seconds: 2.5,
        driver(sim, ms) {
          if (ms === 500) sim.set("in_up", 1);
          if (ms === 1000) sim.set("in_up", 0);
        },
      }),
      pad({
        label: "third to second under braking",
        params: { ...NO_PADDLES, start_speed: 36 },
        seconds: 2,
        driver(sim, ms) {
          if (ms === 1000) {
            sim.set("in_throttle", 0);
            sim.set("in_brake", 0.35);
          }
          if (ms === 1100) sim.set("in_down", 1);
          if (ms === 1200) sim.set("in_down", 0);
        },
      }),
      pad({
        label: "launch button at 150 km/h",
        params: { ...NO_PADDLES, start_speed: 150 * KMH },
        seconds: 1.5,
        driver(sim, ms) {
          if (ms === 700) sim.set("in_launch", 1);
          if (ms === 1200) sim.set("in_launch", 0);
        },
      }),
    ],
    record: ["gear", "engine_torque", "clutch", ...perWheel("slip")],
    judge([up, down, button]) {
      const taken = up.gear[up.ticks - 1] - up.gear[499];
      return [
        atMost("time without drive in an upshift",
          longest(500, up.ticks, (tick) => up.gear[tick] === 0 || up.engine_torque[tick] <= 0), 120, "ms",
          "The gearbox is in neutral for 45 ms. Frames on the bus and the intake add the rest."),
        atMost("gears off target after one long pull", Math.abs(taken - 1), 0, "",
          "One pull, one gear, however long the driver holds the paddle."),
        atMost("engine speed gained in the upshift", highest(up.rpm, 500, 620) - up.rpm[499], 200, "rpm",
          "Without an ignition cut the unloaded engine gains 1700 rpm in 45 ms of neutral."),
        atMost("rear slip in the downshift", -Math.min(lowest(down.slip_rl, 1100), lowest(down.slip_rr, 1100)), 0.12, "",
          "The tyres grip best at 0.12. Without a blip the slow engine drags the rear wheels past that, and the back steps out."),
        atMost("gears off target after the downshift", Math.abs(down.gear[down.ticks - 1] - 2), 0, "",
          "Third to second at 36 m/s is safe for the engine, so the ECU has no reason to refuse."),
        atLeast("clutch with the launch button pressed at speed", lowest(button.clutch, 700), 0.99, "",
          "Launch control may arm at standstill only. Opening the clutch at 150 km/h would cut the drive."),
      ];
    },
  }),

  requirement({
    id: "REV-1",
    title: "Downshift abuse",
    requirement: "Refuses a downshift that would destroy the engine and takes every other one",
    runs: [
      pad({
        label: "braking from 245 km/h, pulling all the way",
        params: { ...NO_PADDLES, start_speed: 245 * KMH },
        seconds: 15,
        until: (sim) => sim.get("speed") < 50 * KMH,
        driver(sim, ms) {
          if (ms === 300) sim.set("in_up", 1);
          if (ms === 400) sim.set("in_up", 0);
          if (ms >= 1000) sim.set("in_down", ms % 250 < 100 ? 1 : 0);
          if (ms === 2000) {
            sim.set("in_throttle", 0);
            sim.set("in_brake", 0.35);
          }
        },
      }),
      pad({
        label: "a stab at the brakes and a pull while the wheels slip, ABS off",
        params: { ...NO_PADDLES, start_speed: 245 * KMH, dial_abs: 0 },
        seconds: 3,
        driver(sim, ms) {
          if (ms === 1000) sim.set("in_down", 1);
          if (ms === 1100) sim.set("in_down", 0);
          if (ms === 2000) {
            sim.set("in_throttle", 0);
            sim.set("in_brake", 1);
          }
          if (ms === STAB_PULL) sim.set("in_down", 1);
          if (ms === STAB_PULL + 50) sim.set("in_brake", 0);
          if (ms === STAB_PULL + 100) sim.set("in_down", 0);
        },
      }),
    ],
    record: ["gear"],
    judge: ([log, stab]) => [
      atMost("highest engine speed", Math.max(highest(log.rpm), highest(stab.rpm)), 9000, "rpm",
        "The ECU accepts a gear up to 8900 rpm; 1 % for the error of its speed estimate. Beyond 9000 the valves no longer follow the cams."),
      atMost("gears away from fifth after the first pull", Math.abs(log.gear[1200] - 5), 0, "",
        "Fifth turns the engine at 8624 rpm here, which is allowed. The up pull in sixth before it must do nothing."),
      atMost("refusal reported after the second pull", reportedAfter(log, 1250, "DOWNSHIFT_REFUSED"), 50, "ms",
        "Fourth would mean 10260 rpm. The driver is told at once why nothing happened."),
      atMost("gear at 50 km/h", log.gear[log.ticks - 1], 2, "",
        "An ECU that refuses everything would protect the engine too, and leave the car in fifth at the hairpin."),
      atMost("longest time in neutral", longest(0, log.ticks, (tick) => log.gear[tick] === 0), 60, "ms",
        "The gearbox needs 45 ms. Longer means that a pull was answered with neutral instead of a gear."),
      atMost("wheels slipping: refusal reported after the pull", reportedAfter(stab, STAB_PULL, "DOWNSHIFT_REFUSED"), 50, "ms",
        "The car still does 230 km/h, 9600 rpm in fourth. The wheels turn that fast again as soon as the driver lets go of the brakes."),
      atMost("wheels slipping: engine speed at the pull", stab.rpm[STAB_PULL], 7480, "rpm",
        "Fourth turns the engine 1.19 times as fast as fifth. Above this the engine speed alone would forbid the shift, and the run would prove nothing about the road speed."),
    ],
  }),

  requirement({
    id: "REV-2",
    title: "Rev limiter",
    requirement: "Holds the rev limit without shutting the engine down",
    runs: [
      pad({
        label: "first gear, foot down",
        params: { ...NO_PADDLES, start_speed: 15, in_throttle: 1 },
        seconds: 4,
      }),
      pad({
        label: "first gear onto ice, traction control off",
        params: { ...NO_PADDLES, start_speed: 15, in_throttle: 1, dial_tc: 0, ...band(30, 400, 0.05) },
        seconds: 4,
      }),
    ],
    record: ["rpm"],
    judge: ([grip, ice]) => [
      atMost("highest engine speed", highest(grip.rpm), 9050, "rpm",
        "The limit is 9000. In first gear the engine gains 3.4 rpm per ms, and the loop needs 10 ms to react."),
      atLeast("mean engine speed over the last second", mean(grip.rpm, grip.ticks - 1000), 8700, "rpm",
        "The driver keeps the foot down. A limiter holds the engine just below the limit; it does not switch it off."),
      atMost("highest engine speed on ice", highest(ice.rpm), 9300, "rpm",
        "With the wheels spinning freely the engine gains 30 rpm per ms, for the same 10 ms."),
    ],
  }),
];
