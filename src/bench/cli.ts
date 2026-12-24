// bun run sil [--ecu file.wasm] [--only ABS] [--seed 2]

import { basename } from "node:path";
import { parseArgs } from "node:util";
import { openBuild, openFirmware } from "../host/firmware.ts";
import { Sim } from "../host/sim.ts";
import { passed, play, type Check, type Scenario } from "./scenario.ts";
import { SCENARIOS } from "./scenarios.ts";

const ROOT = `${import.meta.dir}/../..`;

const number = (value: number) =>
  Math.abs(value) >= 1000 ? value.toFixed(0) : String(Number(value.toPrecision(4)));

const measured = (c: Check) => {
  const value = c.value === Infinity ? "never" : `${number(c.value)} ${c.unit}`.trimEnd();
  return `${c.name} ${value} (${c.op} ${number(c.limit)})`;
};

const { values } = parseArgs({
  options: { ecu: { type: "string" }, only: { type: "string", default: "" }, seed: { type: "string", default: "1" } },
});
/** Of the sensor noise. */
const seed = Number(values.seed);
const selected = SCENARIOS.filter((s) => s.id.startsWith(values.only.toUpperCase()));
if (selected.length === 0) throw new Error(`no scenario starts with ${values.only}`);

const ecuFile = values.ecu ?? `${ROOT}/builds/ecu.wasm`;
const rig = await openBuild("rig", await Bun.file(`${ROOT}/builds/rig.wasm`).arrayBuffer());
const ecu = await openFirmware(basename(ecuFile), await Bun.file(ecuFile).arrayBuffer());
const sim = await Sim.create({ rig, ecu });
console.log(`${ecu.name} ${sim.version} (${ecu.sha}) on rig ${rig.sha}\n`);

const titleWidth = Math.max(...SCENARIOS.map((s) => s.title.length));
let simulated = 0;

/** Plays one scenario and prints its line; the most important check of each scenario comes first. */
function report(scenario: Scenario) {
  const checks = play(
    {
      ...scenario,
      runs: scenario.runs.map((run) => ({ ...run, params: { seed, ...run.params } })),
      judge(logs) {
        simulated += logs.reduce((ms, log) => ms + log.ticks, 0) / 1000;
        return scenario.judge(logs);
      },
    },
    sim,
  );
  const failed = checks.filter((c) => !passed(c));
  const verdict = failed.length === 0 ? "pass" : "FAIL";
  console.log(`${verdict}  ${scenario.id.padEnd(6)}  ${scenario.title.padEnd(titleWidth)}  ${measured(failed[0] ?? checks[0])}`);
  for (const c of failed) console.log(`        ${measured(c)}\n          ${c.because}`);
  const { id, title, requirement } = scenario;
  return { id, title, requirement, passed: failed.length === 0, checks: checks.map((c) => ({ ...c, passed: passed(c) })) };
}

const start = performance.now();
const results = selected.map(report);
const elapsed = (performance.now() - start) / 1000;

const build = { name: ecu.name, version: sim.version, sha: ecu.sha };
// JSON has no infinity; a check that was never met says so instead of null.
const json = JSON.stringify({ ecu: build, rig: rig.sha, results }, (_, v) => (v === Infinity ? "never" : v), 2);
await Bun.write(`${ROOT}/reports/sil.json`, json);

const failures = results.filter((r) => !r.passed).length;
console.log(
  `\n${results.length - failures} passed, ${failures} failed; ` +
    `${simulated.toFixed(0)} s simulated in ${elapsed.toFixed(1)} s, ${(simulated / elapsed).toFixed(0)} x real time`,
);
process.exit(failures === 0 ? 0 : 1);
