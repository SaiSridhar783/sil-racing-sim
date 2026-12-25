// The dials, whole laps, and the promise that a run can be repeated.

import { mean, perWheel, slowerThan } from "./measures.ts";
import { atLeast, atMost, pad, PEDAL, requirement, stop, WET, type Drive } from "./runs.ts";
import type { Log, Scenario } from "./scenario.ts";

const brakingSlip = (log: Log<"speed" | "slip_fl">) => -mean(log.slip_fl, PEDAL + 300, slowerThan(log, 10, PEDAL));
const drivingSlip = (log: Log<"slip_rl">) => mean(log.slip_rl, 700, 1900);

/** Where a flying lap starts, on a straight. */
const BOUCLE = { venue: 0, start_s: -300, start_speed: 50 };
/** Its road is straight only from 126 m before the line, where the plan is at 60.4 m/s. */
const BRANDS_HATCH = { venue: 2, start_s: -120, start_speed: 60 };

const flyingLap = (id: string, weather: "dry" | "wet", start: typeof BOUCLE, grip: number, slowest: number, because: string, ...more: Drive[]): Scenario =>
  requirement({
    id,
    title: `Flying lap, ${start === BOUCLE ? weather : "Brands Hatch"}`,
    requirement: `Laps ${start === BOUCLE ? "the circuit" : "Brands Hatch"} in the ${weather} at the pace the driver aims for, inside the track limits`,
    runs: [
      {
        label: `Rolling start ${-start.start_s} m before the line and one lap, ${weather}`,
        params: { ...start, grip },
        seconds: 180,
        until: (sim) => sim.get("last_lap") > 0,
      },
      ...more,
    ],
    record: ["last_lap", "last_lap_valid", "ideal_lap", "speed"],
    judge([log]) {
      const end = log.ticks - 1;
      const pace = log.last_lap[end] / log.ideal_lap[end];
      return [
        atMost("lap time against the ideal lap", pace, slowest, "x", because),
        atLeast("lap time against the ideal lap, at least", pace, 1, "x",
          "The ideal lap uses all the grip there is, everywhere. Beating it means that car and circuit disagree about the grip."),
        atLeast("lap inside the track limits", log.last_lap_valid[end], 1, "",
          "With all four wheels beyond the white line the lap does not count."),
      ];
    },
  });

const DRY_PACE = "The driver aims for 96 % of the possible speed, which costs 2.7 % of lap time, and is human: 3 % more for reactions and gear changes.";

export const laps: readonly Scenario[] = [
  requirement({
    id: "DIAL-1",
    title: "The dials",
    requirement: "A higher dial setting intervenes earlier",
    runs: [
      ...[2, 10].map((dial_abs) => stop(`ABS ${dial_abs}`, { params: { dial_abs } })),
      ...[2, 10].map((dial_tc) =>
        pad({ label: `TC ${dial_tc}, wet`, params: { start_speed: 10, grip: WET, dial_tc, in_throttle: 1 }, seconds: 2 }),
      ),
    ],
    record: ["speed", ...perWheel("slip")],
    judge([abs2, abs10, tc2, tc10]) {
      const because = "The driver turns the dial to feel a difference: 0.02 of slip is 2.5 % of grip. A dial wired backwards gives a negative number.";
      return [
        atLeast("ABS: slip at 2 minus slip at 10", brakingSlip(abs2) - brakingSlip(abs10), 0.02, "", because),
        atLeast("traction control: slip at 2 minus slip at 10", drivingSlip(tc2) - drivingSlip(tc10), 0.02, "", because),
      ];
    },
  }),

  flyingLap("LAP-1", "dry", BOUCLE, 1, 1.06, DRY_PACE),
  // Down 8 % and up 11 % within 200 m, which the reference speed of the firmware has to survive. The first circuit has nothing like it.
  flyingLap("LAP-3", "dry", BRANDS_HATCH, 1, 1.06, DRY_PACE),
  flyingLap("LAP-2", "wet", BOUCLE, WET, 1.07,
    "The driver aims for 96 % of the possible speed, which costs 3.6 % of lap time in the wet, and is human: 3 % more for reactions and gear changes.",
    // Judged for trouble codes only. Easing off the brakes into turn 1 of the second lap, the rear right wheel holds its
    // speed for 60 ms while the car slows down, and looks like a frozen sensor.
    {
      label: "At 80 % of the possible speed, one lap and turn 1 of the next",
      params: { ...BOUCLE, grip: WET, drv_push: 0.8 },
      seconds: 130,
    }),

  requirement({
    id: "DET-1",
    title: "Same run, same result",
    requirement: "A power-on reset clears everything, so the same stop gives the same result to the last bit",
    runs: [stop("first time"), stop("after a reset")],
    record: ["speed"],
    judge: ([first, second]) => [
      atMost("runs that differ", first.fingerprint === second.fingerprint ? 0 : 1, 0, "",
        "Both runs start from a reset. Any difference is something the firmware remembered through it, and no other result on this bench could be trusted."),
    ],
  }),
];
