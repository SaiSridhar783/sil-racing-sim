// Builds changed copies of the firmware and plays scenarios against them, several at a time.

import { cp } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { openBuild, openFirmware } from "../host/firmware.ts";
import { Sim } from "../host/sim.ts";
import { passed, play, type Check } from "./scenario.ts";
import { SCENARIOS } from "./scenarios.ts";

export const ROOT = join(import.meta.dir, "../..");
/** Variants built and driven at the same time, each lane in its own copy of the source. */
export const LANES = 4;

/** What a worker is asked to do: play these scenarios in order until one fails. */
export interface Job {
  ecuFile: string;
  ids: readonly string[];
}

export interface Failure {
  id: string;
  check: Check;
}

export async function firstFailure({ ecuFile, ids }: Job): Promise<Failure | null> {
  const rig = await openBuild("rig", await Bun.file(`${ROOT}/builds/rig.wasm`).arrayBuffer());
  const ecu = await openFirmware(ecuFile, await Bun.file(ecuFile).arrayBuffer());
  const sim = await Sim.create({ rig, ecu });
  for (const id of ids) {
    const check = play(SCENARIOS.find((s) => s.id === id)!, sim).find((c) => !passed(c));
    if (check) return { id, check };
  }
  return null;
}

/** Runs `script` as a worker, hands it the job and returns its one answer. */
export function inWorker<Answer, Request extends { ecuFile: string } = Job>(script: string, job: Request): Promise<Answer> {
  const worker = new Worker(script);
  return new Promise<Answer>((resolve, reject) => {
    worker.onmessage = ({ data }) => resolve(data);
    worker.onerror = ({ message }) => reject(new Error(`${job.ecuFile}: ${message}`));
    worker.postMessage(job);
  }).finally(() => worker.terminate());
}

/** Works through the jobs in order, one at a time per lane. */
export async function inLanes<T>(jobs: readonly T[], work: (job: T, lane: number) => Promise<void>) {
  const waiting = jobs.values();
  await Promise.all(Array.from({ length: LANES }, async (_, lane) => {
    for (const job of waiting) await work(job, lane);
  }));
}

/** A workspace of the firmware alone, so that a rebuild takes a second or two. */
export async function copyFirmware(workspace: string) {
  for (const crate of ["bus", "ecu", "ecu-wasm"]) {
    await cp(`${ROOT}/crates/${crate}`, `${workspace}/crates/${crate}`, { recursive: true });
  }
  await cp(`${ROOT}/Cargo.toml`, `${workspace}/Cargo.toml`);
  await cp(`${ROOT}/Cargo.lock`, `${workspace}/Cargo.lock`);
}

export async function compile(workspace: string): Promise<string> {
  const child = Bun.spawn(["cargo", "build", "--release", "--target", "wasm32-unknown-unknown", "-p", "ecu-wasm"], {
    cwd: workspace,
    // As in scripts/build.ts: no account name in files meant for sharing.
    env: { ...process.env, RUSTFLAGS: `--remap-path-prefix=${homedir()}=~` },
    stderr: "pipe",
  });
  const [output, code] = await Promise.all([new Response(child.stderr).text(), child.exited]);
  if (code !== 0) throw new Error(`the firmware does not compile\n${output}`);
  return `${workspace}/target/wasm32-unknown-unknown/release/ecu_wasm.wasm`;
}
