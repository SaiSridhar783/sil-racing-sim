// What a scenario is, and the only code that advances one. The bench runs it flat out, the pit wall in
// slices between frames; both get identical results.

import type { BusFault } from "../host/bus.ts";
import type { Channel, Param } from "../host/names.gen.ts";
import type { Sim } from "../host/sim.ts";

export interface Run {
  label: string;
  params: Readonly<Partial<Record<Param, number>>>;
  faults?: readonly BusFault[];
  /** The run ends after this long, */
  seconds: number;
  /** or as soon as this holds. When given and never reached, the scenario fails. */
  until?(sim: Sim): boolean;
  /** Before every tick; `ms` = ticks since the start. Uses nothing but its arguments, so a replay repeats it. */
  script?(sim: Sim, ms: number): void;
}

/** One value per tick, sampled after the tick. */
export type Log<C extends Channel> = { readonly [K in C]: Float64Array } & {
  readonly ticks: number;
  readonly fingerprint: string;
};

export interface Check {
  name: string;
  value: number;
  op: "<=" | ">=";
  limit: number;
  unit: string;
  /** Why the limit is what it is. */
  because: string;
}

export interface Scenario<C extends Channel = Channel> {
  id: string;
  title: string;
  requirement: string;
  /** The pit wall shows run 0 as car A and run 1 as car B. */
  runs: readonly Run[];
  record: readonly C[];
  /** Pure. One log per run, in order. */
  judge(logs: readonly Log<C>[]): Check[];
}

/** Infers the recorded channels, so `judge` can only read what `record` names. */
export const scenario = <C extends Channel>(s: Scenario<C>): Scenario<C> => s;

/** A check that produced NaN or infinity has not been met. */
export const passed = (c: Check) =>
  Number.isFinite(c.value) && (c.op === "<=" ? c.value <= c.limit : c.value >= c.limit);

export class Player<C extends Channel> {
  ms = 0;
  ended = false;
  private readonly columns: [C, Float64Array][];

  constructor(private readonly run: Run, readonly sim: Sim, record: readonly C[]) {
    sim.reset({ params: run.params, faults: run.faults });
    this.columns = record.map((c) => [c, new Float64Array(run.seconds * 1000)]);
  }

  advance(ticks: number): void {
    for (; ticks > 0 && !this.ended; ticks--) {
      this.run.script?.(this.sim, this.ms);
      this.sim.step();
      for (const [channel, column] of this.columns) column[this.ms] = this.sim.get(channel);
      this.ms++;
      if (this.run.until?.(this.sim)) this.ended = true;
      else if (this.ms >= this.run.seconds * 1000) {
        this.ended = true;
        if (this.run.until) throw new Error(`"${this.run.label}" did not finish in ${this.run.seconds} s`);
      }
    }
  }

  log(): Log<C> {
    const columns = Object.fromEntries(this.columns.map(([c, column]) => [c, column.subarray(0, this.ms)]));
    return { ...(columns as Record<C, Float64Array>), ticks: this.ms, fingerprint: this.sim.fingerprint() };
  }
}

export function play<C extends Channel>(s: Scenario<C>, sim: Sim): Check[] {
  const logs = s.runs.map((run) => {
    const player = new Player(run, sim, s.record);
    player.advance(Infinity);
    return player.log();
  });
  return s.judge(logs);
}
