// Compiles the firmware and the rig to WebAssembly, then writes the names found inside rig.wasm and the
// bus crate as TypeScript types, so host code is checked against the real thing.
import { $ } from "bun";
import { homedir } from "node:os";

const target = "target/wasm32-unknown-unknown/release";

// Panic messages carry source paths; without the remap the account name ends up in a file meant for sharing.
const RUSTFLAGS = `--remap-path-prefix=${homedir()}=~`;
await $`cargo build --release --target wasm32-unknown-unknown -p rig -p ecu-wasm -p sculpt`.env({ ...process.env, RUSTFLAGS });
await Bun.write("builds/rig.wasm", Bun.file(`${target}/rig.wasm`));
await Bun.write("builds/ecu.wasm", Bun.file(`${target}/ecu_wasm.wasm`));
await Bun.write("builds/sculpt.wasm", Bun.file(`${target}/sculpt.wasm`));
await $`bun scripts/names.ts`;
await $`bun scripts/worker.ts`;

for (const file of ["rig", "ecu", "sculpt"]) console.log(`builds/${file}.wasm  ${Bun.file(`builds/${file}.wasm`).size} bytes`);
