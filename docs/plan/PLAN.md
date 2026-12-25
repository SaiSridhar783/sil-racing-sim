# Plan: what comes after the teardown

For sil-racing-sim. Written 25 December 2026, from the code as it was at 01:20.

## In one minute

**Build the mystery fault first.** The sim secretly breaks one real part, you find it by driving, reading charts and pulling the part out of the teardown. It joins the two halves of the project that do not touch today, and it is the smallest thing worth showing to people.

| milestone | what you get | about lines | needs |
|---|---|---|---|
| 0 Base | teardown finished, committed, and a check that nothing changed by accident | 20 | the running build |
| **1 Mystery fault** | 16 kinds of failure, 44 single ones, playable from start to verdict | 1,900 | 0 |
| 2 The firmware notices | the ECU finds a dead cylinder and a slipping clutch by itself, as real ones do | 450 | 1 |
| 3 Send me your lap | a lap as a small file (later a link) that proves its own time, and a ghost to race | 700 | 1 |
| 4 Why did it do that? | stop anywhere and see what the firmware believed, what was true, and the line that decided | 850 | 2 |
| 5 Brands Hatch | a real circuit, and the car's lap compared with a real Porsche's | 900 | 1, better after 3 |
| 6 Publish | links that work for strangers, a fault of the day | 100 | 3, and the two points at its start |

2 and 3 can run at the same time. Everything else runs in this order.

**Not now:** controller rumble, firmware league, tyre wear, camber, aligning torque. Reasons are in [not-now.md](not-now.md).

**Decided by the owner on 25 December 2026.**

| question | answer | what follows |
|---|---|---|
| Publish the page and the repository? | Yes | Milestone 6 is on. Everything committed from now on will be public, so nothing private goes into a commit |
| Download public data for Brands Hatch? | Yes | 5.1 needs no further question for the three files named there, about 7 MB together (estimate) |
| A gamepad? | None | No rumble. The README keeps its line that a gamepad has not been tried |

**What is not proven yet.** Nothing was built or run for this plan. How strongly each fault shows comes from ports of the car's formulas, not from the finished sim. Task 1.13 is the first real proof that a person can find these faults, so it runs before the texts are polished. The Brands Hatch lap times were checked twice on the official sheets. That the widths of the road can be measured from the 1 m terrain data is an assumption; 5.1 tests it.

Details: [1-mystery-fault.md](1-mystery-fault.md), [2-car-faults.md](2-car-faults.md), [3-shared-laps.md](3-shared-laps.md), [4-why.md](4-why.md), [5-brands-hatch.md](5-brands-hatch.md).

---

# For the building agent

## Rules

1. **One owner per file.** In each milestone one agent owns all of `crates/` and `builds/`, one owns `session.ts`, one owns `main.ts`, `index.html` and `style.css` and works last, one owns `docs/SPEC.md`, `README.md` and `AGENTS.md` and writes them at the end from the notes of the others. No two agents write the same file.
2. **Memory.** The PC has 8 GB. Only the owner of `crates/` runs cargo, `bun run build`, `bun run mutate` and `bun run check`, never two at once. Everybody else verifies with `bunx tsc --noEmit` and `bun test <own file>`. At most one browser at a time. The exit check runs when every lane has stopped.
3. **Same bits.** `bun run sil --same reports/before.json` must find no difference in any run that existed before, unless the task says otherwise. At the end of each milestone copy the new report over `reports/before.json`.
4. **No new channel.** Every channel word goes into the fingerprint. New parameters are fine; their default must leave the arithmetic unchanged.
5. **Commit binaries with their source.** A change to Rust or `tables.rs` also commits `builds/*.wasm` and `src/host/names.gen.ts`, or a fresh copy stops at 'rig.wasm and names.gen.ts differ'. After a change to `crates/bus` or `crates/ecu`, run `bun run mutate` last and commit `builds/defects/*.wasm` too.
6. **Let go of the wheel first.** Call `driving.release(...)` before every `waiting = true` and before every change of scene. Otherwise `driving.engaged` is still true, the next frame clears `waiting`, and the car leaves at 162 km/h with no key held. One exception: `takeTheWheel` goes through `select("drive")` with the key held on purpose, so there release only when the scene was "mystery".
7. **Limits do not move** to make something pass. Find out whether car, firmware or limit is wrong, and say which.
8. **main.ts, session.ts, view.ts and sheet.ts are found by function name**, not by line number. They are still changing.
9. **Document in the same commit as the code.** AGENTS.md gets only the new rules of that milestone.

**Exit check of every milestone**, besides its own: `bun run check` all ok · `bun run mutate` catches every defect · `bun run pack`, open `dist/sil-racing-sim.html` by double click, use the new feature there, no error in the console · race view at most 80 draw calls and 500,000 triangles · committed, `git status` empty.

Totals for the documents: scenarios 33, 35 after milestone 1, 37 after 2, 38 after 5; planted defects 24, 26 after 2. Write checks as '0 failed' and 'every defect caught', never as totals.

## Milestone 0: base

One agent, nothing in parallel. The running teardown build has done 0.1 as far as joining the car goes (its report of 25 December, morning: 4,130 parts with the V8, all 91 teardown tests passed); it is still polishing.

| task | files | do | check |
|---|---|---|---|
| 0.1 Whole car in the teardown | `teardown/car.ts`, `engine.ts` | `FIXED` = driveline, suspension, brakes, wheels, chassis, cooling, electronics, panels. `FITTED` = engine, exhaust. Join the accessories to the engine. | `bun test src/ui/teardown`. Every part name in 1-mystery-fault.md, section 4, is found in the built lists |
| 0.2 Commit | everything | The address for public commits is set in this repository's git config; do not pass another one. Check, mutate, pack, and commit engines, coding, sculptor and teardown, `builds/sculpt.wasm` included. Today one commit stands against 64 changed paths | exit check |
| 0.3 `--same` (WY-1) | `src/bench/cli.ts`, SPEC 8 | `report` also stores the fingerprint of every run. `--same <file>` compares runs that exist in both by scenario id and run index, prints `TRC-1, run 2: behaves differently`, exits 1 on a difference. Then `bun run sil` and copy the report to `reports/before.json` | `--same reports/before.json` finds nothing. With `--ecu builds/defects/abs-left-right-swapped.wasm --only ABS` it lists differences and exits 1 |
| 0.4 Measure the garage | none | Flat-six, from the click on Teardown until every shape of 'Suspension and steering' is there: once cold, once after 70 s back on the road. Note the browser's memory | Two numbers. If cold takes more than 10 s, 1.9 and 1.14 apply the rule in 1-mystery-fault.md, section 11. Expect that: the build reports that the body appears only after about 15 s |

## Milestone 1: mystery fault

**Step 1, one agent.** The types everything else hangs on, with the four faults that need no new physics.

| task | files | do | check |
|---|---|---|---|
| 1.1 Contracts | `teardown/unit.ts`, `teardown/look.ts`, `quantities.ts`, `mystery/faults.ts`, their tests | Sections 3, 4 and 7: `Unit`, `holds`, `cornerOf`, `Look` and its constants, `QUANTITIES`, `PadTestName`, `Fault`, `nameOf`. Faults: wheel speed sensor (dead), throttle, engine connector, brake balance bar | `bun test` on the new files. Flipping the sign of y in `cornerOf` fails. 'Wheel sensor' instead of 'Wheel speed sensor' fails and names it |

**Step 2, six lanes at once.**

| lane | task | files | do | check |
|---|---|---|---|---|
| a car | 1.2 Faults in the vehicle | `crates/vehicle` | 2-car-faults.md, section 3. Four tests: 6 bar of drag for 1 s at 50 m/s makes disc FL 4 to 10 K hotter while `bar` is 0; puncture 0.5 makes FL turn 0.6 to 0.85 % faster; a dead cylinder leaves 79 to 84 % of mean torque; clutch 0.55 lets the engine run more than 5 % ahead | `cargo test -p vehicle`, old tests unchanged |
| a | 1.3 Parameters and loose sensor | `crates/rig`, `builds/`, `names.gen.ts` | Sections 2 and 3: 12 parameters, `faults(p)`, `fault_wss` 4. Then `bun run build` | `cargo test -p rig`; `--same` finds nothing; the CHANNELS list has no change. Once, by hand: a factor of 0.999 for a healthy car must make `--same` fail; undo it |
| a | 1.4 Two requirements | `bench/mechanical.ts`, `faults.ts`, `scenarios.ts`, `prove-sheet.ts` | BRK-1 and WSS-4, section 8. `WATCHABLE = /^(ABS\|TRC\|BRK\|LAP)-\|^WSS-1$/` | both pass with seeds 1 and 2 |
| b charts | 1.5 Charts for all four wheels | `charts.ts`, `trail.ts`, `race.test.ts`, `style.css` (this lane's until step 4) | 1-mystery-fault.md, section 7. `Chart` gets a title that can change and draws a given length of road instead of the constant `WINDOW`; `show(name)`; one point per pixel. Under 600 px wide, two rows | `bun test src/ui/race.test.ts`: null for metres not driven and older than 2048; identical after a rewind |
| c session | 1.6 Scene with a hidden fault | `session.ts`, `session.test.ts`, `dials.ts`, `tower.ts` | Section 5, everything but `main.ts` | the tests of section 12. The first one fails if the fault is applied in `advance()` instead of `tick()` |
| c | 1.7 One ECU report for two sheets | `ecu-report.ts`, `break-sheet.ts` | Move state, speed, bus load, codes and trace into `EcuReport { element; codes; load; trace; listen(sim); refresh(sim) }`, where `codes` and `load` are the elements that Mystery hides | Break tab as before: sensor dead shows 'Front left wheel sensor is wrong' |
| c | 1.8 Pad tests | `mystery/pad.ts`, test | Section 7 | with no fault both runs of every test end with the same fingerprint; in 'brake' the healthy car stands before the end |
| d garage | 1.9 The bench | `teardown/view.ts`, `look.ts`, tests | Section 9: `bench`, `layOut`, `putBack`, `wear` | `bun test src/ui/teardown`. In the page an oily front left damper lies alone, the slider takes it apart, Escape brings four dry ones back |
| e rules | 1.10 A case | `mystery/case.ts`, test | Section 8 and the texts of section 10 for findings, hints and verdict. No DOM, no Sim | `bun test src/ui/mystery/case.test.ts` |
| e, after 1.3 | 1.11 The whole catalogue | `mystery/faults.ts`, test | Section 4: all kinds but the clutch, with every text | `bun test src/ui/mystery/faults.test.ts`: 16 kinds, 44 failures |
| f picture, sound | 1.12 Twin and dead cylinder | `stage.ts`, `scene/car.ts`, `sound.ts`, `voice.ts`, `sound.test.ts` | Section 7, 'The twin' and 'Sound', without the lines in `main.ts` | half engine orders appear with one ignition missing and not without |

**Step 3, one agent, as soon as a, b, c and e are done:**

| task | files | do | check |
|---|---|---|---|
| **1.13 Can the faults be found?** | `mystery/signs.test.ts` | Section 12, all five parts. Report the measured value of every fault next to the port value in 2-car-faults.md; a gap of more than 30 % needs an explanation. Then drive one lap per kind with the driver model and note any car that leaves the road | passes for all 16 kinds. With one fault's `act` emptied it fails for that one. More than 60 s: split the kinds over two test files. Do not shorten the drive: tyre and brake pads need 30 to 45 s to pass the 6 % |

**Step 4, one agent**, owner of `main.ts`, `index.html`, `style.css`:

| task | files | do | check |
|---|---|---|---|
| 1.14 Job sheet and verdict | `teardown/sheet.ts`, `mystery/repair.ts` | Sections 9 and 10. `Repair` implements `Job`. Findings have `role=status`. Each action that leaves the tab goes through a callback from `main.ts` | without a job the tab is as before, engine list included. Choosing 'Wheel speed sensor' shows four corner buttons |
| 1.15 The Mystery tab | `mystery/sheet.ts`, `main.ts`, `index.html`, `style.css` | Button between Prove and Teardown; sections 5, 7, 8 and 10 | at 1366x768: start a case, take out a wrong part (30 min), then the right one; 'Fit a new one and drive' keeps orange inside blue for a lap; after a pad test the race goes on where it stood; Break, Watch and Prove show only healthy cars; the arrow keys scroll the open sheet and do not steer |
| 1.16 Measure | SPEC 9 | 180 frame times in the race before and after a visit to the garage, draw calls, triangles, seconds until the opened system was complete | 95th percentile after the garage at most 2 ms above before; no teardown worker alive during the race |
| 1.17 Documents | SPEC 3, 6, 8, 9; README; AGENTS | AGENTS: `src/ui/mystery` in the map; 'a renamed part has to be renamed in mystery/faults.ts, its test says which'; 'a fault multiplies by 1 - x or subtracts x, never adds x'; 'a new channel changes the fingerprint of every run'. SPEC 9: six tabs, the drawer, codes no longer 'in the Break sheet only' | exit check |

**Milestone exit:** three cases solved by hand in the packed file, one of them with the sound of the dead cylinder.

## Milestone 2: the firmware notices

One agent, owner of `crates/`. 2-car-faults.md, sections 5 and 8. The new codes only report; no torque is cut and `ecu_mode` stays 0.

| task | files | do | check |
|---|---|---|---|
| 2.1 Slipping clutch | `crates/bus`, `ecu/diagnosis.rs`, `tests.rs`, `words.ts`, `mutate.ts` | `CLUTCH_SLIPS`, section 5.2. Today a worn clutch is reported as the wrong engine and holds the car at 6500 rpm. Change the text of the existing planted defect to the new line | rpm 10 % high after 500 ms of match gives CLUTCH_SLIPS within 300 ms, never WRONG_ENGINE; a V8 without coding still gives WRONG_ENGINE; ENG-4 passes |
| 2.2 Dead cylinder | `ecu/misfire.rs`, `cal.rs`, `diagnosis.rs`, `lib.rs`, `words.ts` | `MISFIRE`, section 5.1. First log the highest healthy ripple over LAP-1, LAP-2 and ENG-1 to ENG-3 with seeds 1 to 3. Above 1.5 rpm: stop and report, do not raise the limit of 3 | unit tests in misfire.rs: 10 rpm of ripple in step with the camshaft at 5300 rpm is found after 220 readings; the same 10 rpm at 12 Hz, a steady speed and a steady ramp are not; a missing reading starts the count again and keeps `found`; the Cortex-M4 build passes; no trouble code in any healthy run with seeds 1 to 3 |
| 2.3 Requirements | `bench/mechanical.ts` | MIS-1 and CLU-1 | pass with seeds 1 and 2. With the `ecu.wasm` of milestone 1 (`git show <commit>:builds/ecu.wasm`, written to a scratch folder) CLU-1 fails on WRONG_ENGINE |
| 2.4 Planted defects | `mutate.ts` | the two of section 8 | every defect caught, the clutch one by CLU-1, the misfire one by MIS-1 |
| 2.5 Into the game, documents | `mystery/faults.ts`, `ecu-wasm/src/lib.rs`, SPEC 5 and 8, README | Clutch joins the catalogue. Firmware 1.1.0 | `faults.test.ts` and `signs.test.ts` with 17 kinds; one clutch case solved in the page; `--same` finds nothing |

## Milestone 3: send me your lap

Beside milestone 2, no shared file except the documents. 3-shared-laps.md.

| lane | task | files | do | check |
|---|---|---|---|---|
| a | 3.1 The sim remembers what was written (SL-1) | `host/sim.ts`, `host.test.ts` | Section 2 | `bun test src/host`; `--same` finds nothing |
| a | 3.2 Format (SL-2) | `host/tape.ts`, test | Section 3, with `venue` in `SETUP` from the first day. `ROLLING` moves here; session.ts follows in 3.5 | round trip; an 8 s run with a save and restore in the middle repeats with the same fingerprint; the refusals of section 3, venue 1 included. Fails if `repeat(sim)` runs after `sim.step()` |
| a | 3.3 Steps of 1/256, a whole lap (SL-3) | `driving.ts`, `driving.test.ts` | `stepped()` around wheel, throttle and brake. The gamepad test expects a throttle of exactly 0.8, which is no step of 1/256: use 0.75 there. One lap by `Player` of driving.test.ts (not by the driver model, which writes nothing) through pack, unpack and `driveAgain`. Print bytes and characters. If one of the four laps with two arrow keys fails, use 512 steps and say so | link at most 6,000 characters; the measured size goes into the README |
| a | 3.4 `bun run lap` (SL-4) | `bench/lap.ts`, `package.json` | Section 7 | the packed bytes of 3.3, written to a scratch file, exit 0 with the same time; one byte changed exits 1; `--ecu builds/defects/abs-left-right-swapped.wasm` exits 1 |
| b, after 3.2 | 3.5 Finish, ghost, rewind (SL-5) | `session.ts`, `session.test.ts` | Section 5. The new field is `lapOver`; `finished` exists already | the ghost's fingerprint equals the scripted run's, also with a rewind in between; that one fails when `rewind` no longer skips the ghost's dials |
| b | 3.6 Check in the worker (SL-6) | `page-worker.ts`, `ui/laps.ts`, `prove-sheet.ts` | Section 6. Numbers are tested first | 'Test all requirements' still ends with all passed |
| b, last | 3.7 In the page (SL-7) | `drive-sheet.ts`, `main.ts`, `tower.ts` | Section 6, `lapNotice(car)`, and the line in `takeTheWheel()` that puts the hands on the wheel at tick 0 | in the packed file: drive a lap that starts with an arrow key pressed while watching, save it, `bun run lap` accepts it, drop it on the page, race it, also across a Backspace. A shortened file: 'The lap is incomplete.' |
| | 3.8 Documents (SL-8) | SPEC 7 and 9, README, AGENTS | Also correct the steering formulas of SPEC 9 to those of driving.ts. AGENTS: 'a parameter the player can change while driving belongs in `LIVE`, a new starting choice in `SETUP`' | exit check |

## Milestone 4: why did it do that?

After 2, because both change `diagnosis.rs`. 4-why.md.

| task | files | do | check |
|---|---|---|---|
| 4.1 The firmware marks its decisions (WY-2) | `crates/ecu` | Sections 2.1 and 2.2. No arithmetic, order or condition changes. Leave every `original` text of `mutate.ts` intact and unique | `cargo test -p ecu`; the Cortex-M4 build; `--same` finds nothing |
| 4.2 Export and names (WY-3) | `ecu-wasm`, `scripts/names.ts`, `reasons.gen.ts`, `sim.ts`, `host.test.ts` | Sections 2.3 and 2.4 | 44 entries in `DECIDED_AT`; a reason given twice fails the build by name; asking changes no fingerprint; all four built-in firmwares answer after `bun run mutate`; `ecu.wasm` grows by at most 3,000 bytes (assumed limit; 22,263 before milestone 2) |
| *then three lanes* | | | |
| 4.3 The bench counts decisions (WY-4) | `cli.ts`, `powertrain.ts` | Section 8, points 3 and after. A reason nobody takes is a gap in the bench and gets a run, not an exemption | `bun run sil` ends with '44 of 44 decisions of the firmware taken'. Without the new TRC-1 run it exits 1 and names `LaunchCalledOff` |
| 4.4 The last minute (WY-5) | `recorder.ts`, test, `session.ts` | Section 4, 6.8 MB per car | values equal the channels then; null after a rewind and after 60 s; the rewind tests of session.test.ts unchanged |
| 4.5 Words (WY-7) | `ui/reasons.ts`, test, `words.ts`, `ecu-report.ts` | Section 3, texts as written there | every reason has a sentence or it does not compile; no sentence contains NaN or undefined |
| *then one agent* | | | |
| 4.6 Clickable charts (WY-6) | `charts.ts` | Section 5: about 30 lines, no new chart | the mark appears in turn 1 for car A and not for car B without ABS; `charts.refresh` under 3 ms |
| 4.7 Panel and wiring (WY-8, WY-9) | `why-sheet.ts`, `main.ts`, `index.html`, `style.css`, `overlay.ts` | Sections 6 and 7 | in the packed file: Why? in turn 1 names a front wheel; Break with a dead sensor says 'Its sensor is dead'; 'ABS sides swapped' shows believed and true pressure far apart; closing it in Drive waits for a key; during a case it stays shut |
| 4.8 Documents (WY-10) | SPEC 1, 5, 8, 9; README; AGENTS | The rules for marks; the new wasm size | exit check. `--same`: only TRC-2 run B may differ, if 4.3 made it longer |

## Milestone 5: Brands Hatch

5-brands-hatch.md. **5.1 decides whether the rest happens.** It touches no shared file and can run any time after milestone 0. The owner has allowed the download.

| task | files | do | check |
|---|---|---|---|
| 5.1 Fetch and look (RC-3a) | `circuit-data/`, ignored by git | The three inputs of section 3. Read the licence line of the height data. Check that the heights cover the lap without gaps, and measure the road's width from them (step 5) | heights: licence and cover hold, or stop and report; a flat Brands Hatch would be a false comparison. Widths: an edge is found on both sides for at least 80 % of the lap, and the median differs by at most 1 m from the TUMFTM file; otherwise stop and report |
| 5.2 Reference first (RC-2) | `bench/reality.ts`, SPEC 8 | Section 2: real laps, tolerance of 2.5 %, the four rules. A commit of its own | older in `git log` than the circuit table |
| 5.3 Import (RC-3b) | `scripts/circuit.py`, `track/brands_hatch.rs`, `DATA-LICENCES.md` | Section 3 | length 3896 to 3936 m, at most 0.75 m off the outline, closure under 1e-6 m, gradient within 12 %, 32 to 42 m of height, nine corners right right left left right right right left right; a second run writes the same file; no number of the TUMFTM file is in the table |
| 5.4 Second circuit (RC-4, RC-5) | `crates/track`, `crates/rig` | Section 4; `venue` 2. No expression of the first circuit changes its order | `cargo test -p track -p rig`; `--same` finds nothing; `names.gen.ts` unchanged |
| 5.5 LAP-3 and the comparison (RC-6) | `bench/laps.ts`, `reality.test.ts` | Section 6. LAP-3 starts at s = -180. The comparison with the real car is a test and a line in the README, not a bench check | `bun run sil --only LAP`; `PLANNED_LAP` is the measured number, whatever it says |
| 5.6 The page follows (RC-7) | `session.ts`, `stage.ts`, `overlay.ts`, `charts.ts`, `tower.ts`, `circuit.ts`, `main.ts` | Section 5. Mystery always uses the first circuit. A recorded lap brings its own | both directions in session.test.ts; a lap driven at Brands Hatch passes pack, unpack and `driveAgain` |
| 5.7 Switch and notices (RC-8), beside 5.8 | `main.ts`, `index.html`, `style.css` | Section 7. `lapNotice` gains the comparison | switch there and back twice at 1366x768 and 800 px wide, no console error, nothing overlaps |
| 5.8 Scenery (RC-9) | `scene/barriers.ts`, `buildings.ts`, `venue.ts` | Section 5 | both circuits within 80 draw calls; pictures of all nine corners; start and turn 1 of the first circuit unchanged |
| 5.9 Documents (RC-10) | README, SPEC 4, 8, 9, 10, AGENTS | The table of real numbers with the quality of each source. The sentence about the driver, who is about 5 % slower than the plan | exit check; every number equals the report |

## Milestone 6: publish

The owner has said yes to publishing. Before the repository goes public:

1. **The email address in the history.** Every commit shows it for good. The owner chose a private address on 25 December, and the first commit was changed to it. `git log --all --format='%ae %ce'` must show only that address.
2. **A licence for the code**, still the owner's decision. There is no licence file. Without one, people may look and play but not reuse anything. That is the default.

Before the first push, search all files git would publish for names, addresses, local paths and keys, and show the owner the result. On 25 December there were none in 177 files, the wasm files included. Creating the GitHub repository, making it public and the first push are each shown to the owner before they happen.

| task | do | check |
|---|---|---|
| 6.1 Page (SL-9) | GitHub Pages. Each build in its own folder `<rig sha>-<ecu sha>/`, `index.html` forwards to the newest and keeps `#lap=`. A build that changes only the page has the same name and replaces that one folder, because the laps in its links still repeat. All other folders are never touched, so old links keep working. Actions pinned by commit | two builds give two folders, the first unchanged; a copied link opens in a private window |
| 6.2 Fault of the day | Seed = year x 10000 + month x 100 + day, read in `MysterySheet`, `new Case(title, seed, true)`. Result in `localStorage["fault-of-the-day"]`: day and minutes, never the fault. 'The same for everybody today.' | reloading keeps the result; two browsers get the same case |

## Final form of what several milestones touch

`session.ts`, each milestone adds its line:

```ts
/** What `Stage.setVenue` needs. */
get venue(): Params {
  if (this.replay) return this.replay.scenario.runs[0].params;
  // A case is the same for everybody.
  return { venue: this.scene === "mystery" ? 0 : this.circuit };              // milestone 5; until then {}
}
private placeOnGrid(car: CarIndex): void {
  const racer = this.racers[car];
  const recorded = car === 1 ? this.chased?.setup : undefined;                // milestone 3
  const own = {
    ...SCENES[this.scene as keyof typeof SCENES][car], ...this.dials[car],
    ...this.venue,                                                            // milestone 5
    engine: this.scene === "mystery" ? 0 : this.engines[car],                 // milestone 1
  };
  racer.sim.reset({ params: recorded ? { ...ROLLING, ...recorded } : own });
  racer.trail = new Trail(racer.sim);
  racer.recorder.reset();                                                     // milestone 4
}
```

| shared thing | decided in | used by |
|---|---|---|
| `Stage.ghost: CarIndex \| null` | 1.12 | the twin (0), a recorded lap (1) |
| telemetry drawer and its scales | 1.5 | 4.6 adds clicks and marks, no charts |
| `EcuReport` | 1.7 | Break, Mystery, 4.5 |
| `atTheWheel()` | 1.15 | everything that means "the car a person drives" |
| `lapNotice(car)` | 3.7 | 5.7 |

## Risks

| risk | answer |
|---|---|
| A fault is weaker in the real sim than in the port, and cannot be seen | 1.13 measures all of them before the texts are polished. Change the fault's size, never the 6 % |
| The loose wing (`fault_wing` 0.5) may throw the car off in the fast fifth corner: in a port of the car it spun after about 30 s and then stood still | First one to look at in 1.13. If it does, make it smaller until a lap is possible and the load chart still shows 6 % |
| The alternator only just passes the road test in the port: 118 m in the rpm chart where 100 are needed, 199 m in the torque chart | Second one to look at in 1.13. If it fails, let it strike every 5 s |
| Two cars in one place look bad, or smoke is drawn twice | Look at it first in 1.15. If the shell is too strong, hide car A while the cars are less than 0.3 m apart |
| Making the parts takes too long after 'Open the car' | 0.4 measures it first, and section 11 has the rule |
| A fault throws the car off the road for good | `marshal` is 1. 1.13 drives one lap per kind and says which |
| The misfire detector raises a false alarm on the circuit | 2.2 logs the healthy ripple first and stops above half the limit |
| The planned lap at Brands Hatch misses the real one | Publish the miss. The car is not tuned to a lap time |

## What the review changed

Five designs were checked by three critics against the code, and three fresh readers then tried to build from the written plan on paper. All corrections are worked into the files. The ones that matter if you read an older draft:

- One catalogue of faults, not two, and a fault is a function of time, or faults that grow or repeat could not exist.
- Bent rods are mirrored left and right, and a bent rear link pulls the car away from its side, a front one towards it. With equal signs, left and right could not be told apart.
- Four kinds of fault would have been invisible on the chart their hint names. The charts 'lean' and 'steering' and the fitted scales on the pad exist because of that.
- The throttle must jam open, or the ECU says nothing.
- A recorded lap names its circuit from the first version, or no lap at Brands Hatch could ever be shared.
- The comparison with the real Porsche is a test, not a bench check, or a miss would stop `mutate`, `tune` and `check`.
- Cut: a third firmware diagnosis with a margin of 1.15, turbo faults that no case can contain, difficulty levels, three of four ways to compare fingerprints, a second pair of brake and torque charts.
