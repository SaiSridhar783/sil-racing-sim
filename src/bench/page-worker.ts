// Plays scenarios for the page, away from the thread that draws. scripts/worker.ts bundles it.

import type { Build } from "../host/firmware.ts";
import { Sim } from "../host/sim.ts";
import { type Check, play } from "./scenario.ts";
import { SCENARIOS } from "./scenarios.ts";

/** First the modules, then one index into SCENARIOS after the other. */
export type Task = { rig: Build; ecu: Build } | number;

export interface Answer {
  index: number;
  checks: Check[];
}

let bench: Promise<Sim>;

self.onmessage = async ({ data }: MessageEvent<Task>) => {
  if (typeof data !== "number") bench = Sim.create(data);
  else postMessage({ index: data, checks: play(SCENARIOS[data], await bench) } satisfies Answer);
};
