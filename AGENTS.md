# AGENTS.md

Software-in-the-loop racing sim. ECU firmware (Rust, `no_std`) is compiled to WebAssembly and driven only through CAN frames by a
simulated GT3-class car. The same two binaries run in the headless requirements bench and in the 3D page.

`docs/SPEC.md` is the source of truth for physics, firmware behaviour, requirements and the page. Change it together with the code.

## Commands

| command | does |
|---|---|
| `bun install` | once |
| `bun run build` | compile firmware and rig to `builds/*.wasm`, regenerate `src/host/names.gen.ts` |
| `bun run dev` | the page on http://localhost:5180 |
| `bun run sil` | requirements bench; `--only ABS`, `--ecu path.wasm`, `--seed 2` |
| `bun run mutate` | plant known defects in the firmware and check that the bench catches each one; also writes `builds/defects/`, which the page imports, so a fresh copy needs it once before `dev` or `pack` |
| `bun run tune` | search for a faster calibration, `--minutes 8`; a gain is written to `builds/tuned.wasm` |
| `bun run check` | build, types, format, lint, unit tests, bench and a Cortex-M4 build of the firmware, side by side |
| `bun run pack` | the page as one HTML file in `dist/` |

Use `bun`/`bunx`, never npm, npx or node. Needs a Rust toolchain with the `wasm32-unknown-unknown` and `thumbv7em-none-eabihf` targets.

## Map

| path | what | may depend on |
|---|---|---|
| `crates/bus` | CAN messages, CRC, trouble codes: the only code both sides share | nothing |
| `crates/ecu` | firmware under test: `no_std`, no `unsafe`, no heap, `f32` | `bus` |
| `crates/ecu-wasm` | board support for the virtual target; a real board would replace it | `ecu`, `bus` |
| `crates/vehicle` | 14-degree-of-freedom car | nothing |
| `crates/track` | circuit, racing line, speed profile | nothing |
| `crates/rig` | sensors, actuators, driver, module exports | `bus`, `vehicle`, `track`; `ecu` in tests only |
| `src/host` | loads modules, virtual CAN bus with fault injection, one-car simulator | |
| `src/bench` | scenarios, measures, command line, planted defects | `src/host` |
| `src/ui` | the page | `src/host`, `src/bench` |

## Rules that are easy to break

- The firmware must never learn the truth. `ecu` depends on `bus` only; if a control function needs a signal, it has to arrive in a CAN frame.
- The firmware has no dependencies and no `f64`: the target chip computes `f32` in hardware and has to emulate anything wider.
- Runs are bit-identical for the same seed. No wall clock, no `Math.random`, nothing that depends on frame rate.
- `rig_init` allocates and detaches every typed array over rig memory; `rig_step` must not allocate.
- Parameters and channels are defined once, in `crates/rig/src/tables.rs`. After changing them run `bun run build`.
- `Ecu::new()` is the power-on reset. State that survives it breaks DET-1.
- Bench limits come from a regulation or from the car's physics, stated in `because`. Do not move a limit to make a build pass.
- Scenario scripts use only their arguments, so the page can replay them.
- The page plays the bench in web workers. `scripts/worker.ts` bundles them to `builds/bench-worker.js`; `build`, `dev` and `pack` run it first.
- `Sim.save` and `Bus.save` hold every bit of run state. Anything added to either class goes in there too, or rewind drifts.
