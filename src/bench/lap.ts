// bun run lap <file.lap | link> [--ecu file.wasm]

import { basename } from "node:path";
import { parseArgs } from "node:util";
import { openBuild, openFirmware } from "../host/firmware.ts";
import { NAMES } from "./engines.ts";
import { byHand, driveAgain, fromLink, toLink, unpack } from "../host/tape.ts";

const ROOT = `${import.meta.dir}/../..`;
const read = (file: string) => Bun.file(file).arrayBuffer();

const { values, positionals } = parseArgs({ options: { ecu: { type: "string" } }, allowPositionals: true });
const [lap] = positionals;
if (!lap) throw new Error("bun run lap <file.lap | link> [--ecu file.wasm]");
const bytes = lap.includes("#lap=") ? fromLink(lap) : new Uint8Array(await read(lap));
const tape = await unpack(bytes);

/** The firmware asked for, otherwise the one the lap was driven with, otherwise the release. */
async function firmware() {
  if (values.ecu) return openFirmware(basename(values.ecu), await read(values.ecu));
  const files = [...new Bun.Glob("**/*.wasm").scanSync(`${ROOT}/builds`)];
  const builds = await Promise.all(files.map(async (file) => openBuild(file, await read(`${ROOT}/builds/${file}`))));
  return builds.find(({ sha }) => sha === tape.ecu) ?? builds.find(({ name }) => name === "ecu.wasm")!;
}

const ecu = await firmware();
const rig = await openBuild("rig", await read(`${ROOT}/builds/rig.wasm`));
const start = performance.now();
const { clean, same } = await driveAgain(tape, rig, ecu);
const elapsed = (performance.now() - start) / 1000;

const { time, rewinds, slow, setup } = tape;
const clock = `${Math.floor(time / 60)}:${(time % 60).toFixed(3).padStart(6, "0")}`;
const facts = [NAMES[setup.engine], `TC ${setup.dial_tc}`, `ABS ${setup.dial_abs}`, `${rewinds} rewind${rewinds === 1 ? "" : "s"}`, ...(slow ? ["slow motion"] : [])];
console.log(`${clock}  ${facts.join(", ")}, ${bytes.length} bytes, link ${toLink("", bytes).length} characters`);
const checks: [string, boolean][] = [["drives again to the same time", same], ["one lap, inside the track limits", clean], ["driven by hand", byHand(tape)]];
for (const [check, passed] of checks) console.log(`${passed ? "pass" : "FAIL"}  ${check}`);
console.log(`checked in ${elapsed.toFixed(1)} s with ${ecu.name}${ecu.sha === tape.ecu ? "" : `; the lap was driven with another firmware, ${tape.ecu}`}`);
process.exit(checks.every(([, passed]) => passed) ? 0 : 1);
