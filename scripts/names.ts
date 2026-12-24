// Writes src/host/names.gen.ts from builds/rig.wasm and the message definitions in crates/bus.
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

