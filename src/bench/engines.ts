// The six engines the firmware is not calibrated for. A coding message tells it which one it sits on.

import { MESSAGE } from "../host/names.gen.ts";
import { delay, distance, highest, longest, mean, perWheel, reportedAfter, type PerWheel } from "./measures.ts";
import { atLeast, atMost, band, KMH, NO_PADDLES, pad, PEDAL, requirement, stop, unplugged, type Drive } from "./runs.ts";
import type { Log, Scenario } from "./scenario.ts";

/** Index = value of the rig parameter `engine`; 0 is the flat-six of all other scenarios. */
export const NAMES = ["Flat-six", "V6", "V8", "V10", "V12", "Straight-six", "Inline-four"];
const [V8, INLINE_FOUR] = [2, 6];
const withEachEngine = (run: (engine: number, name: string) => Drive) => NAMES.slice(1).map((name, i) => run(i + 1, name));

/** The coded rev limit against the redline, as on the flat-six: 9000 of 9300. */
const LIMIT = -300;
/** Engine speed against the redline of the engine on board, at every tick. */
const revs = (log: Log<"rpm" | "redline">) => log.rpm.map((rpm, tick) => rpm - log.redline[tick]);
const worst = (logs: readonly Log<"rpm" | "redline">[]) => Math.max(...logs.map((log) => highest(revs(log))));

const LAUNCH = 2000;
/** Foot down in first gear until the limiter holds the engine. */
const FLAT_OUT = { ...NO_PADDLES, start_speed: 15, in_throttle: 1 };
const lastSecond = (log: Log<"rpm" | "redline">) => mean(revs(log), log.ticks - 1000);

export const engines: readonly Scenario[] = [
  requirement({
    id: "ENG-1",
    title: "Rev limiter, every engine",
    requirement: "Holds the rev limit of whatever engine is on board, even with the wheels spinning freely",
    runs: withEachEngine((engine, name) =>
      pad({
        label: `${name}, first gear onto ice, traction control off`,
        params: { ...FLAT_OUT, engine, dial_tc: 0, start_speed: 10, ...band(12, 400, 0.05) },
        seconds: 3,
      }),
    ),
    record: ["rpm", "redline"],
    judge: (logs) => [
      atMost("highest engine speed against the redline", worst(logs), 0, "rpm",
        "The limiter closes 300 below the redline. A free V6, the quickest of them, gains 40 rpm per ms, the cut begins 200 earlier, and the loop needs 10 ms to react."),
      atLeast("lowest mean engine speed over the last second, against the redline", Math.min(...logs.map(lastSecond)), 2 * LIMIT, "rpm",
        "The driver keeps the foot down. A limiter holds the engine just below its limit; one that works for a slower engine gives away power."),
    ],
  }),

  requirement({
    id: "ENG-2",
    title: "Downshift abuse, every engine",
    requirement: "Refuses the downshifts that would destroy the engine on board and takes the others",
    runs: withEachEngine((engine, name) =>
      pad({
        label: `${name}, braking from 245 km/h, pulling all the way`,
        params: { ...NO_PADDLES, engine, start_speed: 245 * KMH },
        seconds: 15,
        until: (sim) => sim.get("speed") < 50 * KMH,
        driver(sim, ms) {
          if (ms >= 200) sim.set("in_down", ms % 250 < 100 ? 1 : 0);
          if (ms === 1000) {
            sim.set("in_throttle", 0);
            sim.set("in_brake", 0.35);
          }
        },
      }),
    ),
    record: ["rpm", "redline", "gear"],
    judge: (logs) => [
      atMost("highest engine speed against the redline", worst(logs), LIMIT, "rpm",
        "The road turns the engine here, and no ignition cut helps against that. A gear may only go in below the rev limit."),
      atMost("highest gear at 50 km/h", Math.max(...logs.map((log) => log.gear[log.ticks - 1])), 2, "",
        "A firmware that takes the engine for a faster one refuses too little; one that takes it for a slower one refuses everything."),
    ],
  }),

  requirement({
    id: "ENG-3",
    title: "Standing start and first corners, every engine",
    requirement: "Launches and laps with every engine without a trouble code",
    runs: withEachEngine((engine, name) => ({
      label: `${name}, from the grid through turn 4`,
      params: { venue: 0, engine, start_s: -8 },
      seconds: 18,
    })),
    record: ["speed", "off_track", "clutch", ...perWheel("slip")],
    judge: (logs) => [
      atMost("slowest sprint to 100 km/h", Math.max(...logs.map((log) => delay(log, LAUNCH, (tick) => log.speed[tick] >= 100 * KMH))) / 1000, 4.9, "s",
        "The weakest engine, 420 N m in first gear, pushes the car with 7.5 m/s², which takes 3.7 s. A third more for boost, clutch and a gear change."),
      atMost("longest wheelspin", Math.max(...logs.map((log) => wheelspin(log))), 150, "ms",
        "Counted above a slip of 0.24, twice that of peak grip. Traction control works out its cut from the torque of the engine, so it has to know which one it is."),
      atMost("time with all four wheels off the road", Math.max(...logs.map((log) => longest(0, log.ticks, (tick) => log.off_track[tick] === 1))), 0, "ms",
        "The driver, the brakes and the corners are the same as with any other engine."),
    ],
  }),

  requirement({
    id: "ENG-4",
    title: "Engine coding damaged or missing",
    requirement: "Protects an engine it knows nothing about, and forgets no engine it has been told about",
    runs: [
      pad({
        label: "Inline-four, coding never arrives, foot down in first gear",
        params: { ...FLAT_OUT, engine: INLINE_FOUR },
        seconds: 4,
        fault: unplugged(MESSAGE.EngineCoding, 0),
      }),
      pad({
        label: "Inline-four, coding never arrives, standing start",
        params: { ...NO_PADDLES, engine: INLINE_FOUR, in_throttle: 1, in_launch: 1 },
        seconds: 7,
        driver: (sim, ms) => ms === LAUNCH && sim.set("in_launch", 0),
        fault: unplugged(MESSAGE.EngineCoding, 0),
      }),
      stop("Inline-four, coding never arrives, emergency stop", { params: { engine: INLINE_FOUR }, fault: unplugged(MESSAGE.EngineCoding, 0) }),
      stop("Inline-four, emergency stop", { params: { engine: INLINE_FOUR } }),
      pad({
        label: "V8, every other coding damaged, foot down in first gear",
        params: { ...FLAT_OUT, engine: V8 },
        seconds: 6,
        fault: (sim, ms) => {
          if (ms === 0) sim.bus.faults = [{ kind: "corrupt", id: MESSAGE.EngineCoding, rate: 0.5 }];
        },
      }),
      pad({
        label: "V8, coding unplugged after half a second, foot down in first gear",
        params: { ...FLAT_OUT, engine: V8 },
        seconds: 4,
        fault: unplugged(MESSAGE.EngineCoding, 500),
      }),
      pad({
        label: "V8, the ECU restarts at 250 km/h in sixth",
        params: { ...NO_PADDLES, engine: V8, start_speed: 250 * KMH, in_throttle: 1 },
        seconds: 3,
        fault: (sim, ms) => ms === 1000 && sim.rebootEcu(100),
      }),
    ],
    record: ["rpm", "redline", "speed", "gear", "engine_torque", ...perWheel("slip")],
    judge: ([missing, start, blind, coded, damaged, cut, restart]) => [
      atMost("coding missing: highest engine speed against the redline", worst([missing, start]), 0, "rpm",
        "The firmware's own calibration would let this engine turn 9000, and it breaks at 6800."),
      atMost("coding missing: reported after", reportedAfter(missing, 0, "WRONG_ENGINE"), 400, "ms",
        "Engine and rear wheels turn at the wrong ratio from the first moment. Two and a half codings of patience, 250 ms, then the time to report it."),
      atLeast("coding missing: mean engine speed over the last second, against the redline", lastSecond(missing), 2 * LIMIT, "rpm",
        "Protected, not dead: the car has to get back to the pits."),
      atMost("coding missing: stopping distance against coded", distance(blind, PEDAL) / distance(coded, PEDAL), 1.05, "x",
        "The brakes do not depend on the engine. The firmware must not treat a car with a strange engine as a strange car."),
      atMost("codings damaged: highest engine speed against the redline", worst([damaged]), LIMIT + 50, "rpm",
        "One good coding is enough, and ten bad ones in a row are one chance in a thousand. After that the limiter works at 7200, plus 50 as in REV-2."),
      atMost("codings damaged: trouble codes at the end", damaged.ecu_dtc[damaged.ticks - 1], 0, "",
        "Once a good coding is through, nothing is wrong any more."),
      atMost("coding unplugged later: trouble codes", highest(cut.ecu_dtc), 0, "",
        "Nobody changes an engine on the road, so what the ECU has heard once stays true until its power goes."),
      atMost("coding unplugged later: highest engine speed against the redline", worst([cut]), LIMIT + 50, "rpm",
        "The limit is 7200. An ECU that forgets the coding would go back to 9000."),
      atMost("restart: highest engine speed against the redline", worst([restart]), LIMIT, "rpm",
        "Sixth turns the engine at 6200 rpm here. For the first tenth of a second the ECU does not know which engine it is."),
      atMost("restart: trouble codes", highest(restart.ecu_dtc), 0, "",
        "The coding comes again every 100 ms, so the ECU has to wait for it before it calls the engine a stranger."),
      atMost("restart: torque back after", delay(restart, 1100, (tick) => restart.engine_torque[tick] > 200), 300, "ms",
        "Counted from the return of power, as with the engine it is calibrated for."),
    ],
  }),
];

/** Longest time with a rear wheel at more than twice the slip at which it grips best. */
const wheelspin = (log: Log<PerWheel<"slip">>) =>
  longest(0, log.ticks, (tick) => Math.max(log.slip_rl[tick], log.slip_rr[tick]) > 0.24);
