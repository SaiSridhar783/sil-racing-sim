<h1><img src="docs/logo.svg" alt="Brakepoint" width="480"></h1>

**Play it in the browser: https://saisridhar783.github.io/sil-racing-sim/**

Two race cars, same driver, different firmware. Stop anywhere and ask the firmware why it did that. The ECU is real firmware written in Rust. It is compiled once and sees nothing but CAN
frames, exactly as it would in a car. Everything around it (car, circuit, sensors, driver, CAN bus) is simulated.

```powershell
bun install
bun run dev
```

Then open http://localhost:3000. `bun run pack` writes the whole page to one file, `dist/sil-racing-sim.html`, that opens with a double click.

## What to try

- **Watch.** Both cars start together. The orange one has its electronics off and locks its wheels at turn 1.
- **Drive.** Arrow keys or a gamepad. `1`/`2` turn traction control, `3`/`4` turn ABS. Spin with both at 0, turn them up, press
  Backspace to go back 5 seconds, and take the same corner again.
- **Send your lap.** The first clean lap after a start becomes a link or a small file. Whoever opens it races your ghost. The page drives every lap again before it counts, so the time
  is what this car really did with those inputs; a lap of 1:42 takes about 2 kB.
- **Ask why.** Click a chart, a label above a car, or press `Y`. The race stops, and the firmware says what it decided at that moment, what it believed, what was true, and which line of its source did it.
- **Brands Hatch.** The button under the map moves the race to a real circuit, made from open survey data. It drops 16 % out of the first corner.
- **Break.** Unplug a sensor or damage the CAN bus while the car is running and see what the firmware makes of it.
- **Prove.** Run every requirement in the page, in web workers beside the race, and watch the runs.
- **Mystery.** Something on the orange car breaks while it drives, and nobody tells you what. Compare it with its healthy twin on the charts, test
  it on the pad, then take the car apart and pull out the part you suspect. 17 kinds of fault, and a test proves that each can be found.
  The fault of the day is the same for everybody.
- **Teardown.** The same car in parts, down to the screws. Take it apart, click a part to read what it does, open the engine, press Run and
  cut it open. Swap between seven engines, from an inline-four to a V12, and race the one you like: it changes power and sound.
- **Race your own firmware.** Drop a `.wasm` on the page.

## What is proven

| | |
|---|---|
| `bun run sil` | 38 requirement scenarios: braking, traction, gears, seven engines, lost and damaged messages, dead and loose sensors, worn brakes, a slipping clutch, a dead cylinder, restarts at speed, whole laps |
| `bun run mutate` | plants 26 realistic bugs in the firmware, one at a time; the bench catches all 26 |
| `bun run tune` | breeds faster calibrations that must still pass every requirement. In eight minutes it found 0.02 s a lap, so the hand-set values stay |
| `bun run lap file.lap` | drives a recorded lap again: same time to the last bit, inside the track, steered by hand |
| `bun run check` | build, types, format, lint, unit tests and the bench, side by side |

Every limit states where it comes from: a braking regulation, a Formula SAE rule, or the physics of the car. The same run gives the same
result to the last bit, in bun and in Chrome.

Some numbers: 200-0 km/h in 79 m with ABS and 95 m without, dry lap 83.7 s against a theoretical 79.7 s, firmware size 26 kB.

The same firmware source also builds for a Cortex-M4F, the kind of microcontroller real ECUs use: 23 kB of flash and 0.8 kB of RAM plus
stack, no emulated floating point, no crash paths. It has not run on real hardware yet.

### Against a real car

One number can be checked from outside: a lap of a real circuit. The reference and the tolerance were committed before the circuit was imported, and the car was not tuned afterwards.

| Brands Hatch, Grand Prix layout, dry | |
|---|---|
| Porsche 911 GT3 R, qualifying, from the official sheets of [2023](https://www.gt-world-challenge-europe.com/images/News%202023/Q1.pdf) and [2025](https://www.gt-world-challenge-europe.com/images/News%202025/PDFs/Q2%20BH.pdf) | 83.17 s and 83.64 s, mean 83.40 s |
| allowed | 2.5 %: 81.32 to 85.49 s |
| this car's planned lap | **81.17 s, 2.7 % too fast: missed by 0.15 s** |
| this car with its simulated driver | 84.9 s |

The driver is the slow part, and we did not tune the car to hide it. Our engine makes 370 kW, the real one up to 416 depending on the rules of the event. Corner speeds, braking and downforce are not compared, because we found no
measurements of a GT3 car that anyone can check.

## How it fits together

```
 rig.wasm (Rust)        host (TypeScript)         ecu.wasm (Rust, no_std)
 car, circuit,    CAN   virtual bus:        CAN   ABS, traction control,
 driver,         ─────► drop, damage,      ─────► launch, gears, torque,
 sensors,        ◄───── freeze, delay      ◄───── fault diagnosis
 actuators
```

The two modules have separate memories, so the firmware cannot peek at the truth. `crates/ecu` is the place to start reading;
`docs/SPEC.md` has the physics, the requirements and the reasons.

A firmware needs four exports and one import, in any language that compiles to WebAssembly:

```
ecu_version() -> u32      ecu_init()      ecu_can_rx(id, lo, hi)      ecu_tick()      // every 1 ms
ecu_reasons() -> address  // optional, says why the last tick did what it did
import env.can_tx(id, lo, hi)
```

The messages are in `crates/bus/src/lib.rs`.

## Licences

The code is under the MIT licence, see `LICENSE`. One file is not: the table of Brands Hatch, `crates/track/src/brands_hatch.rs`, contains data © OpenStreetMap contributors and © Environment Agency and is
offered under the ODbL 1.0, see `DATA-LICENCES.md`. This project is not connected with the circuit or its owner.

## Known limits

- The car is representative of the GT3 class, not measured from one car. No tyre wear, camber or aligning torque.
- The driver works the pedals like switches in slow corners. Smoother versions cost lap time.
- For about 4 s after a spin the firmware overestimates its speed and may refuse a downshift.
- The teardown's shapes are generated by code in this project, not scanned or modelled after real parts. Engine figures are partly estimated,
  and all engines share one gearbox with one final drive and one wiring loom, so straight engines may leave probe sockets empty.
- The teardown needs about half a minute until every part is there; the outside of the car comes first.
- Nobody has judged the sound by ear; it was checked by calculation only. A gamepad has not been tried.
