# AGENTS.md

Brakepoint, a software-in-the-loop racing sim. Repository, page address and packed file keep the name `sil-racing-sim`, because links with laps lead there. ECU firmware (Rust, `no_std`) is compiled to WebAssembly and driven only through CAN frames by a
simulated GT3-class car. The same two binaries run in the headless requirements bench and in the 3D page.

`docs/SPEC.md` is the source of truth for physics, firmware behaviour, requirements and the page. Change it together with the code.

## Commands

| command | does |
|---|---|
| `bun install` | once |
| `bun run build:wasm` | compile firmware, rig and sculptor to `builds/*.wasm`, regenerate `src/host/names.gen.ts` and `reasons.gen.ts` |
| `bun run dev` | the page on http://localhost:3000, served by Vite |
| `bun run build`, `bun run preview` | the page as separate files in `dist/`, and a server for them |
| `bun run sil` | requirements bench; `--only ABS`, `--ecu path.wasm`, `--seed 2`; `--same report.json` names the runs that differ from those of an earlier report |
| `bun run mutate` | plant known defects in the firmware and check that the bench catches each one; also writes `builds/defects/`, which the page imports, so a fresh copy needs it once before `dev` or `pack` |
| `bun run lap file.lap` | drives a recorded lap again and says whether it counts; also takes a link |
| `bun run tune` | search for a faster calibration, `--minutes 8`; a gain is written to `builds/tuned.wasm` |
| `bun run check` | build, types, format, lint, unit tests, bench and a Cortex-M4 build of the firmware, side by side |
| `bun run pack` | the page as one HTML file in `dist/`; the workflow that publishes the page runs it |

Use `bun`/`bunx`, never npm, npx or node. Needs a Rust toolchain with the `wasm32-unknown-unknown` and `thumbv7em-none-eabihf` targets.

## Map

| path | what | may depend on |
|---|---|---|
| `crates/bus` | CAN messages, CRC, trouble codes: the only code both sides share | nothing |
| `crates/ecu` | firmware under test: `no_std`, no `unsafe`, no heap, `f32` | `bus` |
| `crates/ecu-wasm` | board support for the virtual target; a real board would replace it | `ecu`, `bus` |
| `crates/vehicle` | 14-degree-of-freedom car | nothing |
| `crates/track` | two circuits, racing line, speed profile; `brands_hatch.rs` is written by `scripts/circuit.py` | nothing |
| `crates/rig` | sensors, actuators, driver, module exports | `bus`, `vehicle`, `track`; `ecu` in tests only |
| `crates/sculpt` | turns blended bodies into triangles, for castings and forgings in the teardown | nothing |
| `src/host` | loads modules, virtual CAN bus with fault injection, one-car simulator | |
| `src/bench` | scenarios, measures, command line, planted defects | `src/host` |
| `src/ui` | the page | `src/host`, `src/bench` |
| `src/ui/mystery` | the game "Mystery fault": `faults.ts` is the catalogue with physics and texts, `case.ts` the rules, `sheet.ts` the tab, `repair.ts` its sheet in the garage | `src/ui`, `src/ui/teardown`, `src/bench` |
| `scripts/publish.ts`, `.github/workflows` | the page on the web; folders of older cars and firmwares stay, because links with laps lead to them | |
| `src/ui/teardown` | the car in parts: `part.ts` is the contract, `sizes.ts` and `fit.ts` say where parts meet, `studio.ts` lights them, `lookout.ts` leaves out what is hidden, `view.ts` and `sheet.ts` are the tab | `src/ui/scene` |

## Rules that are easy to break

- The firmware must never learn the truth. `ecu` depends on `bus` only; if a control function needs a signal, it has to arrive in a CAN frame.
- The firmware has no dependencies and no `f64`: the target chip computes `f32` in hardware and has to emulate anything wider.
- Runs are bit-identical for the same seed. No wall clock, no `Math.random`, nothing that depends on frame rate.
- A new channel changes the fingerprint of every run. A new parameter must not: at its default the arithmetic stays the same to the last bit. A fault multiplies by 1 - x or 1 + x, subtracts x, or takes the larger of two pressures; it never adds x, because -0 + 0 is +0.
- `rig_init` allocates and detaches every typed array over rig memory; `rig_step` must not allocate.
- The seven engines stand in one order in `crates/vehicle/src/engine.rs`, `UPSHIFT_RPM` in `crates/rig/src/driver.rs`, `src/bench/engines.ts` and `src/ui/teardown/engines.ts`. The flat-six is index 0, sends no coding message, and its runs must stay bit-identical.
- Parameters and channels are defined once, in `crates/rig/src/tables.rs`. After changing them run `bun run build:wasm`.
- `Ecu::new()` is the power-on reset. State that survives it breaks DET-1.
- Every decision of the firmware marks its `Reason`, at exactly one place in the source; no control function reads a mark. A new rule gets a reason in `reasons.rs`, a sentence in `src/ui/reasons.ts` and a bench run that takes it.
- The code is under the MIT licence. A new library in the page also goes into `scripts/notices.ts`.
- `brands_hatch.rs` is under the ODbL (`DATA-LICENCES.md`). Never edit it by hand and never put a number of the TUMFTM database into it. The planned lap in `src/bench/reality.ts` is a measurement: no car parameter changes to improve it.
- Bench limits come from a regulation or from the car's physics, stated in `because`. Do not move a limit to make a build pass.
- Scenario scripts use only their arguments, so the page can replay them.
- The page plays the bench and makes the teardown's shapes in web workers. Import them with `?worker&inline`: `scripts/pack.ts` needs them inside the page, and builds them as plain scripts, because Chrome starts no module worker for a page opened from disk.
- `builds/sculpt.wasm` and the second half of `src/ui/teardown/sculpt.ts` talk to each other through raw memory. Change both together.
- `src/ui/scene/body.ts` and `src/ui/scene/livery.ts` also feed `src/ui/teardown/panels.ts`: a change to the racing car's skin changes the panels, their openings and what fits behind them.
- A part that is renamed in the teardown has to be renamed in `src/ui/mystery/faults.ts`; its test says which. After a change to a fault, the driver or the car, `signs.test.ts` says whether every fault can still be found.
- A parameter the player can change while driving belongs in `LIVE` of `src/host/tape.ts`, a new starting choice in `SETUP`; otherwise recorded laps of it are refused or come out wrong.
- The logo stands in three places: `docs/logo.svg`, `src/ui/icon.svg` (simpler, for 16 pixels) and the loading screen in `src/ui/index.html`, where the disc turns. The page's script
  has to stay behind the loading screen in the packed file, or the window is blank until all of it has arrived.
- Let go of the wheel (`driving.release(session.atTheWheel)`) before every change of scene.
- Part files of the teardown run in the page and in its workers, so they must not touch the DOM, and must give the same list of parts in the same order every time.
- `Sim.save` and `Bus.save` hold every bit of run state. Anything added to either class goes in there too, or rewind drifts.
