// ABS and the reference speed it depends on.

import type { Log, Scenario } from "./scenario.ts";
import {
  degrees, delay, distance, gripUsed, largest, lockTime, lowest, perWheel, sideslip, slowerThan,
  WALKING_PACE, WHEELS, type PerWheel,
} from "./measures.ts";
import { atLeast, atMost, band, KMH, pad, PEDAL, REAR_AXLE, requirement, stop, WET } from "./runs.ts";

const R13H = "UN R13-H, the brake regulation for passenger cars,";
export const BRIEF_LOCK =
  `A locked wheel cannot steer. ${R13H} tolerates only brief locking above 15 km/h; its US counterpart FMVSS 135 puts a figure on it, 0.1 s.`;
const HAZARD = "This run has the function switched off. If nothing goes wrong here, the scenario is too easy to prove anything.";
const STANDARD_GRAVITY = 9.81;

const FORCES = perWheel("slip", "fx", "fy", "f_max");

const RELEASED = PEDAL + 800;
const AGAIN = PEDAL + 1200;

const straightStop = (id: string, title: string, grip: number): Scenario =>
  requirement({
    id,
    title,
    requirement: "Uses at least 90 % of the grip there is and never locks a wheel",
    runs: [
      stop("ABS on", { params: { grip, dial_abs: 5 } }),
      stop("ABS off", { params: { grip, dial_abs: 0 } }),
      stop("pedal released and stamped on again", {
        params: { grip, dial_abs: 5 },
        driver(sim, ms) {
          if (ms === RELEASED) sim.set("in_brake", 0);
          if (ms === AGAIN) sim.set("in_brake", 1);
        },
      }),
    ],
    record: ["speed", "rpm", "ecu_abs", ...FORCES],
    judge: ([on, off, again]) => [
      atLeast("grip used", gripUsed(on, PEDAL), 0.9, "of peak",
        "Locked tyres of this car still give 0.78 of their peak, so the 0.75 that UN R13-H asks for would pass without any ABS. 0.90 is half-way from locked to perfect."),
      atLeast("grip used after a second application", gripUsed(again, AGAIN), 0.9, "of peak",
        "A driver may lift and stamp again. Nothing the ABS remembers from the first application may cost grip in the second."),
      atMost("distance against locked wheels", distance(on, PEDAL) / distance(off, PEDAL), 0.9, "x",
        "Perfect braking would need 0.80 of the distance with locked wheels; 1.00 is no benefit at all."),
      atMost("longest wheel lock", lockTime(on), 100, "ms", BRIEF_LOCK),
      atMost("ABS reported before the pedal", largest(on.ecu_abs, 0, PEDAL), 0, "",
        "The dash light must stay dark while nobody brakes."),
      atMost("ABS reported after the pedal was released", largest(again.ecu_abs, RELEASED + 200, AGAIN), 0, "",
        "The hydraulics need 0.2 s to empty. An ABS still at work after that meets the next braking with the pressure limit of the last."),
      atMost("ABS reported after the pedal", delay(on, PEDAL, (tick) => on.ecu_abs[tick] !== 0), 100, "ms",
        "Full pedal at this speed asks for more than the tyres have at once, and the driver is told so."),
      atLeast("lowest engine speed", lowest(on.rpm, PEDAL), 800, "rpm",
        "A real engine dies below about 800 rpm, and an engine that stalls in every emergency stop is no use."),
      atLeast("ABS off: longest wheel lock", lockTime(off), 1000, "ms", HAZARD),
    ],
  });

const iceOnOneSide = (label: string, dial_abs: number, patch1_right: number, patch1_left: number) =>
  stop(label, {
    params: { start_speed: 130 * KMH, dial_abs, patch1_from: 0, patch1_to: 500, patch1_right, patch1_left, patch1_mu: 0.2 },
  });

function judgeIce(side: string, log: Log<"speed" | "yaw" | "steer" | PerWheel<"slip">>) {
  const end = slowerThan(log, WALKING_PACE, PEDAL);
  const deceleration = (log.speed[PEDAL] - WALKING_PACE) / ((end - PEDAL) / 1000) / STANDARD_GRAVITY;
  return [
    atMost(`${side}: heading error`, degrees(largest(log.yaw, PEDAL, end)), 15, "deg",
      "The dry side brakes harder and turns the car. UN R13-H, Annex 6, 5.3.6 wants it to stay on course; within 15 deg it still points down the road."),
    atMost(`${side}: steering in the first 2 s`, largest(log.steer, PEDAL, PEDAL + 2000), 0.16, "rad",
      "UN R13-H, Annex 6, 5.3.7 lets the driver correct by 120 deg at the steering wheel in the first 2 s. Through this car's 13:1 rack that is 0.16 rad at the road wheels."),
    atMost(`${side}: longest front lock`, lockTime(log, 0, ["fl", "fr"]), 100, "ms", BRIEF_LOCK),
    atLeast(`${side}: mean braking`, deceleration, 0.49, "g",
      "UN R13-H, Annex 6, appendix 3 asks for 0.75 (4 kL + kH) / 5, where kL and kH are the braking in g that the slippery and the good surface allow. Here they are 0.36 and 1.81. An ABS that gives up the dry side falls short."),
  ];
}

/** Largest error of the ECU's own speed estimate, m/s. */
const speedError = (log: Log<"vx" | "ecu_v_ref">, from: number, to = log.ticks) =>
  largest(log.ecu_v_ref.map((estimate, tick) => estimate - log.vx[tick]), from, to);

export const braking: readonly Scenario[] = [
  straightStop("ABS-1", "Emergency stop, dry", 1),
  straightStop("ABS-2", "Emergency stop, wet", WET),

  requirement({
    id: "ABS-3",
    title: "Ice",
    requirement: "Stays straight and still brakes with one side of the car on ice, and locks no wheel with all of it on ice",
    runs: [
      iceOnOneSide("ice right, ABS on", 5, -20, 0.4),
      iceOnOneSide("ice right, ABS off", 0, -20, 0.4),
      iceOnOneSide("ice left, ABS on", 5, -0.4, 20),
      { ...stop("ice under every wheel", { params: { start_speed: 100 * KMH, grip: 0.08 } }), seconds: 9, until: undefined },
    ],
    // The offset from the lane is worth seeing, but the regulation leaves the steering to a human tester.
    record: ["speed", "yaw", "steer", "line_error", ...FORCES],
    judge: ([right, off, left, all]) => [
      ...judgeIce("ice right", right),
      ...judgeIce("ice left", left),
      atMost("all on ice: longest wheel lock", lockTime(all), 100, "ms",
        `${BRIEF_LOCK} With no wheel on good ground, nothing shows the ECU the true speed. One that believes a slipping wheel lowers its estimate, and with it every wheel, until all of them stand.`),
      atLeast("all on ice: grip used", gripUsed(all, PEDAL), 0.75, "of peak",
        `${R13H} asks for 75 % of the available grip (Annex 6, 5.2.1). Releasing the brakes would avoid the lock too.`),
      atLeast("ABS off: heading error", degrees(largest(off.yaw, PEDAL)), 90, "deg", HAZARD),
    ],
  }),

  requirement({
    id: "ABS-4",
    title: "Grip drops and returns",
    requirement: "Lets go when grip drops and takes all of it back when it returns",
    runs: [
      stop("20 m wet patch", { params: band(141, 161, 0.3) }),
      stop("all dry"),
      stop("2 m strip of ice", { params: band(141, 143, 0.05) }),
      { ...stop("a quarter of the pedal onto ice", { pedal: 0.25, params: band(121, 181, 0.15) }), seconds: 5, until: undefined },
    ],
    record: ["speed", "x", ...FORCES],
    judge([patch, dry, strip, light]) {
      const leaves = delay(patch, 0, (tick) => patch.x[tick] > 161 + REAR_AXLE);
      const total = (tick: number, quantity: "fx" | "f_max") =>
        WHEELS.reduce((sum, wheel) => sum + Math.abs(patch[`${quantity}_${wheel}` as const][tick]), 0);
      return [
        atMost("back to 90 % of the grip after the patch",
          delay(patch, leaves, (tick) => total(tick, "fx") >= 0.9 * total(tick, "f_max")), 200, "ms",
          "UN R13-H, Annex 6, 5.3.3 wants the braking back within a reasonable time once grip returns. 200 ms costs 4 m, about one car length."),
        atMost("longest wheel lock on the patch", lockTime(patch), 100, "ms", BRIEF_LOCK),
        atMost("light braking onto ice: longest wheel lock", lockTime(light), 100, "ms",
          `${BRIEF_LOCK} A light pedal must be watched too: here it is the road that changes, not the driver's foot.`),
        atMost("distance lost to a 2 m strip", distance(strip, PEDAL) - distance(dry, PEDAL), 6.5, "m",
          "2 m without grip plus 100 ms of recovery at 45 m/s. An ABS that takes the strip for a frozen road loses tens of metres."),
      ];
    },
  }),

  requirement({
    id: "ABS-5",
    title: "Braking in a corner",
    requirement: "Stops from full cornering without leaving the lane",
    runs: [5, 0].map((dial_abs) =>
      stop(dial_abs ? "ABS on" : "ABS off", { params: { start_speed: 28, pad_radius: 80, dial_abs } }),
    ),
    record: ["speed", "beta", "line_error", ...FORCES],
    judge: ([on, off]) => [
      atMost("distance from the line", largest(on.line_error, PEDAL), 0.78, "m",
        "UN R13-H, Annex 6, 5.3.6 tests in a lane 3.5 m wide. The car is 1.95 m wide, which leaves 0.78 m on either side."),
      atMost("sideslip", sideslip(on, PEDAL), 8, "deg",
        "The rear tyres give their most at 6 deg. Two degrees beyond that the back of the car is sliding."),
      atMost("longest wheel lock", lockTime(on), 100, "ms", BRIEF_LOCK),
      atLeast("grip used", gripUsed(on, PEDAL), 0.75, "of peak",
        `${R13H} asks for 75 % of the available grip (Annex 6, 5.2.1). Braking and cornering force count together here.`),
      atLeast("ABS off: distance from the line", largest(off.line_error, PEDAL), 0.78, "m", HAZARD),
    ],
  }),

  requirement({
    id: "REF-1",
    title: "Speed while wheels slip",
    requirement: "Knows the speed of the car while its wheels slip, even with an accelerometer that is off",
    runs: [
      stop("dry stop, accelerometer reads 0.5 m/s² high", {
        pedalAt: 5000,
        fault: (sim, ms) => ms === 0 && sim.set("fault_ax_bias", 0.5),
      }),
      stop("wet stop, accelerometer reads 0.5 m/s² low", {
        pedalAt: 5000,
        params: { grip: WET },
        fault: (sim, ms) => ms === 0 && sim.set("fault_ax_bias", -0.5),
      }),
      pad({
        label: "wheelspin in the wet, traction control off",
        params: { start_speed: 10, grip: WET, dial_tc: 0, in_throttle: 1 },
        seconds: 2.5,
      }),
      pad({ label: "steady corner", params: { start_speed: 15, pad_radius: 30 }, seconds: 4 }),
    ],
    record: ["speed", "vx", "ecu_v_ref"],
    judge([dry, wet, spin, corner]) {
      const budget =
        "While every wheel slips the ECU has to integrate its accelerometer. Allowed: 0.24 m/s for the age of the report, 0.45 for the nose dipping, 0.3 for the sensor offset it has not learnt.";
      return [
        atMost("dry stop: worst error", speedError(dry, 5000, slowerThan(dry, WALKING_PACE, 5000)), 1, "m/s", budget),
        atMost("wet stop: worst error", speedError(wet, 5000, slowerThan(wet, WALKING_PACE, 5000)), 1, "m/s", budget),
        // The first report needs a few milliseconds to arrive.
        atMost("wheelspin: worst error", speedError(spin, 200), 1, "m/s",
          "Only the rear wheels are driven. An ECU that listens to them believes the car is much faster than it is."),
        atMost("steady corner: worst error", speedError(corner, 2000), 0.1, "m/s",
          "The outer wheels travel further than the car and the inner ones less. Correcting that with the wrong sign costs 0.16 m/s here."),
      ];
    },
  }),
];
