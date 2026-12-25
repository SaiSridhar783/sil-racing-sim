// Writes src/host/names.gen.ts from builds/rig.wasm and the message definitions in crates/bus, and
// src/host/reasons.gen.ts from the reasons the firmware gives for what it does.
const { instance } = await WebAssembly.instantiate(await Bun.file("builds/rig.wasm").arrayBuffer(), {
  env: { can_tx() {} },
});
const rig = instance.exports as unknown as {
  memory: WebAssembly.Memory;
  rig_names(table: number): number;
  rig_names_len(table: number): number;
};

const list = (table: number) => {
  const bytes = new Uint8Array(rig.memory.buffer, rig.rig_names(table), rig.rig_names_len(table));
  return JSON.stringify(new TextDecoder().decode(bytes).trim().split("\n"), null, 2);
};

const bus = await Bun.file("crates/bus/src/lib.rs").text();
const ids = [...bus.matchAll(/impl Message for (\w+) \{\s*const ID: u16 = (0x\w+);/g)].map(([, name, id]) => `${name}: ${id}`);
const troubles = [...bus.matchAll(/pub const (\w+): u16 = 1 << \d+;/g)].map(([, name]) => name);

await Bun.write(
  "src/host/names.gen.ts",
  `// Written by scripts/names.ts. Do not edit.
export const PARAMS = ${list(0)} as const;
export const CHANNELS = ${list(1)} as const;
export const TRACK_FIELDS = ${list(2)} as const;
export const MESSAGE = { ${ids.join(", ")} } as const;
/** Index = bit in the ecu_dtc channel. */
export const TROUBLE = ${JSON.stringify(troubles)} as const;
export type Param = (typeof PARAMS)[number];
export type Channel = (typeof CHANNELS)[number];
export type TrackField = (typeof TRACK_FIELDS)[number];
`,
);

const FIRMWARE = "crates/ecu/src";
const reasons = await Bun.file(`${FIRMWARE}/reasons.rs`).text();
const lines = (text: string) => text.split(/\r?\n/);
const between = (from: string, to: string) => lines(reasons.slice(reasons.indexOf(from) + from.length).split(to)[0]).map((line) => line.trim());
const names = between("pub enum Reason {", "\n}").filter((line) => /^\w+,$/.test(line)).map((line) => line.slice(0, -1));
const fields = between("pub struct Reasons {", "\n}").flatMap((line) => {
  const [, name, type] = /^pub (\w+): (.+),$/.exec(line) ?? [];
  if (!name || name === "layout") return [];
  const wheels = type.startsWith("[") ? ["_fl", "_fr", "_rl", "_rr"] : [""];
  return wheels.map((wheel) => ({ name: name + wheel, decision: type.includes("Reason") }));
});
const pick = (decision: boolean) => fields.filter((field) => field.decision === decision).map(({ name }) => name);
/** FNV-1a, as in reasons.rs. */
const layout = new Uint8Array(await Bun.file(`${FIRMWARE}/reasons.rs`).arrayBuffer()).reduce((hash, byte) => Math.imul(hash ^ byte, 0x01000193), 0x811c9dc5) >>> 0;

// The one place in the firmware where each reason is given, with the lines around it.
const [BEFORE, AFTER] = [4, 2];
const files = (await Array.fromAsync(new Bun.Glob("*.rs").scan(FIRMWARE))).filter((file) => !["reasons.rs", "tests.rs"].includes(file)).sort();
const code = await Promise.all(files.map(async (file) => ({ file, code: lines((await Bun.file(`${FIRMWARE}/${file}`).text()).split(/#\[cfg\(test\)\]\r?\nmod tests \{/)[0]) })));
const decidedAt = Object.fromEntries(names.slice(1).map((name) => {
  const given = new RegExp(`\\bReason::${name}\\b`);
  const hits = code.flatMap(({ file, code }) => code.flatMap((line, i) => (given.test(line) ? [{ file, line: i + 1, code }] : [])));
  if (hits.length !== 1) throw new Error(`Reason::${name} has to be given in one place, not in ${hits.length}: ${hits.map(({ file, line }) => `${file}:${line}`).join(", ")}`);
  const [{ file, line, code: all }] = hits;
  const from = Math.max(1, line - BEFORE);
  const excerpt = all.slice(from - 1, line + AFTER);
  const indent = Math.min(...excerpt.filter((text) => text.trim()).map((text) => text.search(/\S/)));
  return [name, { file, line, from, code: excerpt.map((text) => text.slice(indent)).join("\n") }];
}));

await Bun.write(
  "src/host/reasons.gen.ts",
  `// Written by scripts/names.ts. Do not edit.
/** Hash of crates/ecu/src/reasons.rs. A firmware built from another version of it has another table. */
export const REASONS_LAYOUT = 0x${layout.toString(16).padStart(8, "0")};
export const REASONS_BYTES = ${4 + pick(true).length + 4 * pick(false).length};
/** Index = the byte in the table. */
export const REASON = ${JSON.stringify(names, null, 2)} as const;
/** From byte 4 on, one byte each. */
export const DECISIONS = ${JSON.stringify(pick(true))} as const;
/** After them, four bytes each. */
export const BELIEFS = ${JSON.stringify(pick(false), null, 2)} as const;
export type ReasonName = (typeof REASON)[number];
export type Decision = (typeof DECISIONS)[number];
export type Belief = (typeof BELIEFS)[number];
/** Where in crates/ecu/src each of them is decided. */
export const DECIDED_AT: Readonly<Record<Exclude<ReasonName, "Nothing">, { file: string; line: number; from: number; code: string }>> = ${JSON.stringify(decidedAt, null, 2)};
`,
);
