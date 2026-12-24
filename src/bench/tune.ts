// bun run tune [--minutes 8]
//
// Breeds a faster calibration. A candidate is the release firmware with some numbers in cal.rs changed, compiled and raced. It
// replaces the best one so far only if it is faster and still meets every requirement.

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openBuild, openFirmware } from "../host/firmware.ts";
import { Sim } from "../host/sim.ts";
import { WET } from "./runs.ts";
import { SCENARIOS } from "./scenarios.ts";
import { compile, copyFirmware, type Failure, firstFailure, inWorker, type Job, LANES, ROOT } from "./variants.ts";

const CALIBRATION = "crates/ecu/src/cal.rs";
/** Seconds a candidate must gain to be worth a full run of the bench. */
const WORTHWHILE = 0.02;
const TRAINING_SEEDS = [1, 2];
/** The search never sees these, so a gain here is not luck with the sensor noise. */
const FRESH_SEEDS = [11, 12, 13];

interface Knob {
  name: string;
  /** Three groups: the text before the number, the number, the text after it. */
  pattern: RegExp;
  low: number;
  high: number;
}

const constant = (name: string, low: number, high: number): Knob =>
  ({ name, pattern: new RegExp(`(pub const ${name}: f32 = )([\\d._]+)(;)`), low, high });

const KNOBS: readonly Knob[] = [
  { name: "slip target at dial 0", pattern: /(\n {4})([\d.]+)( - 0\.0125 \* f32::from)/, low: 0.15, high: 0.24 },
  constant("ABS_GAIN", 5, 14),
  constant("ABS_ROAD_LAG_S", 0.002, 0.02),
  constant("TC_BANDWIDTH", 15, 80),
  constant("TC_ROAD_LAG_S", 0.005, 0.06),
  constant("TC_MIN_SLIP_SPEED", 0.4, 1.6),
  constant("TC_LATERAL_TIGHTENING", 0.01, 0.08),
  constant("TC_LATERAL_FLOOR", 0.1, 0.6),
  constant("LAUNCH_RPM", 5000, 8000),
  constant("LAUNCH_CLUTCH_GAIN", 0.1, 1),
  constant("LAUNCH_BLIND_NM", 250, 700),
];

/** One number per knob. */
type Calibration = readonly number[];

const read = (source: string): Calibration =>
  KNOBS.map(({ name, pattern }) => {
    const match = source.match(pattern);
    if (!match) throw new Error(`${name} not found in ${CALIBRATION}`);
    return Number(match[2].replaceAll("_", ""));
  });

/** Four significant digits, and always the decimal point that Rust insists on. */
function rustFloat(value: number): string {
  const text = String(Number(value.toPrecision(4)));
  return text.includes(".") ? text : `${text}.0`;
}

const write = (source: string, values: Calibration) =>
  KNOBS.reduce((text, { pattern }, i) => text.replace(pattern, (_, before, __, after) => before + rustFloat(values[i]) + after), source);

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const normal = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());

/** Changes about half of the numbers, each by a random share of itself. */
const vary = (values: Calibration, step: number): Calibration =>
  values.map((value, i) => Math.random() < 0.5 ? value : clamp(value * Math.exp(step * normal()), KNOBS[i].low, KNOBS[i].high));

interface Race {
  ecuFile: string;
  seeds: readonly number[];
}

/** Mean time from power-up to the end of the first lap, dry and wet. Leaving the track limits costs ten seconds. */
async function raceTime({ ecuFile, seeds }: Race): Promise<number> {
  const rig = await openBuild("rig", await Bun.file(`${ROOT}/builds/rig.wasm`).arrayBuffer());
  const sim = await Sim.create({ rig, ecu: await openFirmware(ecuFile, await Bun.file(ecuFile).arrayBuffer()) });
  const times = seeds.flatMap((seed) => [1, WET].map((grip) => {
    sim.reset({ params: { seed, grip, start_s: -8 } });
    while (sim.get("lap") < 2 && sim.tick < 200_000) sim.step();
    return sim.tick / 1000 + (sim.get("last_lap_valid") ? 0 : 10);
  }));
  return times.reduce((sum, time) => sum + time) / times.length;
}

const race = (ecuFile: string, seeds: readonly number[]) => inWorker<number, Race>(import.meta.path, { ecuFile, seeds });
const meetsRequirements = async (ecuFile: string) =>
  (await inWorker<Failure | null>(import.meta.path, { ecuFile, ids: SCENARIOS.map((s) => s.id) })) === null;

async function main() {
  const minutes = Number(process.argv[process.argv.indexOf("--minutes") + 1]) || 8;
  const source = await Bun.file(`${ROOT}/${CALIBRATION}`).text();
  const release = read(source);
  const folder = await mkdtemp(join(tmpdir(), "sil-tune-"));
  try {
    const workspaces = Array.from({ length: LANES }, (_, lane) => `${folder}/${lane}`);
    await Promise.all(workspaces.map(copyFirmware));
    const build = async (values: Calibration, workspace: string) => {
      await Bun.write(`${workspace}/${CALIBRATION}`, write(source, values));
      return compile(workspace);
    };

    const winner = `${folder}/best.wasm`;
    await Bun.write(winner, Bun.file(await build(release, workspaces[0])));
    const releaseTimes = [await race(winner, TRAINING_SEEDS), await race(winner, FRESH_SEEDS)];
    let best = { values: release, time: releaseTimes[0] };
    let step = 0.15;
    let tried = 0;
    console.log(`release ${best.time.toFixed(3)} s`);

    const end = performance.now() + minutes * 60_000;
    await Promise.all(workspaces.map(async (workspace) => {
      while (performance.now() < end) {
        const values = vary(best.values, step);
        const ecuFile = await build(values, workspace);
        const time = await race(ecuFile, TRAINING_SEEDS);
        const promising = () => time < best.time - WORTHWHILE;
        // Asked twice, because another lane may have found something better during the bench run.
        const better = promising() && (await meetsRequirements(ecuFile)) && promising();
        if (better) {
          best = { values, time };
          await Bun.write(winner, Bun.file(ecuFile));
          console.log(`${time.toFixed(3)} s after ${tried} tries`);
        }
        step = clamp(step * (better ? 1.3 : 0.98), 0.03, 0.3);
        tried++;
      }
    }));

    const fresh = await race(winner, FRESH_SEEDS);
    console.log(`\n${tried} candidates. Seeds it trained on: ${releaseTimes[0].toFixed(3)} -> ${best.time.toFixed(3)} s. Fresh seeds: ${releaseTimes[1].toFixed(3)} -> ${fresh.toFixed(3)} s.`);
    KNOBS.forEach(({ name }, i) => {
      if (best.values[i] !== release[i]) console.log(`${name.padEnd(24)} ${rustFloat(release[i])} -> ${rustFloat(best.values[i])}`);
    });
    if (fresh < releaseTimes[1]) await Bun.write(`${ROOT}/builds/tuned.wasm`, Bun.file(winner));
    else console.log("No gain on fresh seeds; builds/tuned.wasm left as it was.");
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

if (Bun.isMainThread) await main();
else self.onmessage = async ({ data }: MessageEvent<Race | Job>) => postMessage("seeds" in data ? await raceTime(data) : await firstFailure(data));
