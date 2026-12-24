# sil-racing-sim

Two race cars, same driver, different firmware. The ECU is real firmware written in Rust. It is compiled once and sees nothing but CAN
frames, exactly as it would in a car. Everything around it (car, circuit, sensors, driver, CAN bus) is simulated.

```powershell
bun install
bun run dev
```

Then open http://localhost:5180. `bun run pack` writes the whole page to one file, `dist/sil-racing-sim.html`, that opens with a double click.

## What to try

- **Watch.** Both cars start together. The orange one has its electronics off and locks its wheels at turn 1.
- **Drive.** Arrow keys or a gamepad. `1`/`2` turn traction control, `3`/`4` turn ABS. Spin with both at 0, turn them up, press
  Backspace to go back 5 seconds, and take the same corner again.
- **Break.** Unplug a sensor or damage the CAN bus while the car is running and see what the firmware makes of it.
- **Prove.** Run every requirement in the page, in web workers beside the race, and watch the runs.
- **Race your own firmware.** Drop a `.wasm` on the page.

## What is proven

| | |
|---|---|
| `bun run sil` | 29 requirement scenarios: braking, traction, gears, lost and damaged messages, dead sensors, restarts at speed, whole laps |
| `bun run mutate` | plants 21 realistic bugs in the firmware, one at a time; the bench catches all 21 |
| `bun run tune` | breeds faster calibrations that must still pass every requirement. In eight minutes it found 0.02 s a lap, so the hand-set values stay |
| `bun run check` | build, types, format, lint, unit tests and the bench, side by side |

Every limit states where it comes from: a braking regulation, a Formula SAE rule, or the physics of the car. The same run gives the same
result to the last bit, in bun and in Chrome.

Some numbers: 200-0 km/h in 79 m with ABS and 95 m without, dry lap 83.7 s against a theoretical 79.7 s, firmware size 21 kB.

The same firmware source also builds for a Cortex-M4F, the kind of microcontroller real ECUs use: 18 kB of flash and 0.5 kB of RAM plus
stack, no emulated floating point, no crash paths. It has not run on real hardware yet.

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
import env.can_tx(id, lo, hi)
```

The messages are in `crates/bus/src/lib.rs`.

## Known limits

- The car is representative of the GT3 class, not measured from one car. No tyre wear, camber or aligning torque.
- The driver works the pedals like switches in slow corners. Smoother versions cost lap time.
- For about 4 s after a spin the firmware overestimates its speed and may refuse a downshift.
- Nobody has judged the sound by ear; it was checked by calculation only. A gamepad has not been tried.
