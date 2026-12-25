// Building blocks for scenarios: the runs they share, the faults they inject, and the checks every one gets.

import type { BusFault } from "../host/bus.ts";
import { TROUBLE, type Channel } from "../host/names.gen.ts";
import type { Sim } from "../host/sim.ts";
import { highest, longest, type Wheel } from "./measures.ts";
import { scenario, type Check, type Log, type Run, type Scenario } from "./scenario.ts";

export type Script = (sim: Sim, ms: number) => void;

/** A run whose injected fault is kept apart from what the driver does, so that healthy runs are known. */
export interface Drive extends Omit<Run, "faults" | "script"> {
  driver?: Script;
  fault?: Script;
}

export const KMH = 1 / 3.6;
export const WET = 0.6;
/** Metres from the centre of gravity, which the `x` channel follows, back to the rear axle. */
export const REAR_AXLE = 1.2;
/** Braking runs hold their speed until this tick, then get the whole pedal. */
export const PEDAL = 2000;
/** The driver model's hands stay off the paddles. */
export const NO_PADDLES = { in_up: 0, in_down: 0 } as const;

export const atMost = (name: string, value: number, limit: number, unit: string, because: string): Check => ({
  name, value, op: "<=", limit, unit, because,
});
export const atLeast = (name: string, value: number, limit: number, unit: string, because: string): Check => ({
  name, value, op: ">=", limit, unit, because,
});

/** A run on the flat proving ground, along y = 0 or around a circle of `pad_radius`. */
export const pad = (drive: Drive): Drive => ({ ...drive, params: { venue: 1, ...drive.params } });

interface Stop {
  params?: Run["params"];
  pedal?: number;
  pedalAt?: number;
  /** What the driver does besides braking. */
  driver?: Script;
  fault?: Script;
}

/** Holds the start speed, 200 km/h unless given, then brakes to standstill. */
export const stop = (label: string, { params, pedal = 1, pedalAt = PEDAL, driver, fault }: Stop = {}): Drive =>
  pad({
    label,
    params: { start_speed: 200 * KMH, ...params },
    seconds: pedalAt / 1000 + 13,
    until: (sim) => sim.tick > pedalAt + 200 && sim.get("speed") < 0.3,
    driver(sim, ms) {
      if (ms === pedalAt) {
        sim.set("in_throttle", 0);
        sim.set("in_brake", pedal);
      }
      driver?.(sim, ms);
    },
    fault,
  });

/** A band of different grip across the whole pad. */
export const band = (from: number, to: number, mu: number) => ({
  patch1_from: from, patch1_to: to, patch1_right: -20, patch1_left: 20, patch1_mu: mu,
});

export const busFault = (from: number, ...faults: BusFault[]): Script => (sim, ms) => {
  if (ms === from) sim.bus.faults = faults;
};
export const unplugged = (id: number, from: number) => busFault(from, { kind: "drop", id, rate: 1 });
export const frozen = (id: number, from: number) => busFault(from, { kind: "freeze", id });
export const sensorFault = (wheel: Wheel, from: number, kind: "dead" | "frozen" | "erratic" | "loose"): Script => (sim, ms) => {
  if (ms === from) sim.set(`fault_wss_${wheel}`, ["healthy", "dead", "frozen", "erratic", "loose"].indexOf(kind));
};

type Vitals = "rpm" | "redline" | "ecu_dtc" | "ecu_alive";

interface Definition<C extends Channel> extends Omit<Scenario<C>, "runs" | "judge"> {
  runs: readonly Drive[];
  judge(logs: readonly Log<C | Vitals>[]): Check[];
}

/** Adds the checks every scenario must meet: runs end in time, and the ECU finds nothing wrong with a healthy car. */
export function requirement<C extends Channel>(definition: Definition<C>): Scenario<C | Vitals> {
  const { runs, record, judge } = definition;
  return scenario({
    ...definition,
    runs: runs.map(toRun),
    record: [...new Set<C | Vitals>([...record, "rpm", "redline", "ecu_dtc", "ecu_alive"])],
    judge: (logs) => [
      ...judge(logs),
      ...endsInTime(runs, logs),
      ...staysHealthy(logs.filter((_, i) => runs[i].fault === undefined)),
    ],
  });
}

/** `Player` throws when `until` is never reached. Ending on the last tick instead leaves a log to judge. */
function toRun({ driver, fault, until, ...run }: Drive): Run {
  return {
    ...run,
    until: until && ((sim) => until(sim) || sim.tick >= run.seconds * 1000),
    script(sim, ms) {
      driver?.(sim, ms);
      fault?.(sim, ms);
    },
  };
}

function endsInTime(runs: readonly Drive[], logs: readonly { ticks: number }[]): Check[] {
  const spare = runs.flatMap((run, i) => (run.until ? [run.seconds * 1000 - logs[i].ticks] : []));
  if (spare.length === 0) return [];
  return [
    atLeast("time to spare when the slowest run ended", Math.min(...spare), 1, "ms",
      "A run cut off by its time limit, before the car stopped or reached its goal, proves nothing."),
  ];
}

function staysHealthy(logs: readonly Log<Vitals>[]): Check[] {
  if (logs.length === 0) return [];
  // Refusing a downshift is the driver's doing, not a fault.
  const faultBits = ~(1 << TROUBLE.indexOf("DOWNSHIFT_REFUSED"));
  const seen = logs.reduce((bits, log) => log.ecu_dtc.reduce((a, b) => a | b, bits), 0) & faultBits;
  return [
    atMost("trouble codes with nothing broken", TROUBLE.filter((_, bit) => (seen >> bit) & 1).length, 0, "",
      "A false alarm switches functions off in a healthy car, and teaches the driver to ignore the light."),
    atMost("longest silence of the ECU with nothing broken",
      Math.max(...logs.map((log) => longest(0, log.ticks, (tick) => log.ecu_alive[tick] !== 1))), 0, "ms",
      "Valves and throttle fall back to their safe state when they stop hearing from the ECU."),
    atMost("engine speed beyond the redline with nothing broken",
      Math.max(...logs.map((log) => highest(log.rpm.map((rpm, tick) => rpm - log.redline[tick])))), 0, "rpm",
      "The limiter closes 300 below it, at 9000 of 9300 for the flat-six. Wheels spinning freely add 30 rpm per ms, and the loop needs 10 ms to react."),
  ];
}
