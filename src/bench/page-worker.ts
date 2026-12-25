// Plays scenarios for the page, away from the thread that draws. scripts/worker.ts bundles it.

import type { Build } from "../host/firmware.ts";
import { Sim } from "../host/sim.ts";
import { driveAgain, type Tape } from "../host/tape.ts";
import { type Check, play } from "./scenario.ts";
import { SCENARIOS } from "./scenarios.ts";

/** First the modules, then one index into SCENARIOS after the other; or a recorded lap to drive again, answered with a `Lap` or null. */
export type Task = { rig: Build; ecu: Build } | number | { rig: Build; ecu: Build; tape: Tape };

export interface Answer {
  index: number;
  checks: Check[];
}

let bench: Promise<Sim>;

self.onmessage = async ({ data }: MessageEvent<Task>) => {
  if (typeof data === "number") postMessage({ index: data, checks: play(SCENARIOS[data], await bench) } satisfies Answer);
  // A firmware that crashes gives no lap, and nobody may wait for one.
  else if ("tape" in data) postMessage(await driveAgain(data.tape, data.rig, data.ecu).catch(() => null));
  else bench = Sim.create(data);
};
