# Laps you can send to somebody

Used by milestone 3 of [PLAN.md](PLAN.md). Tasks, order and checks are there. Where this file and PLAN.md differ, PLAN.md wins.

In short: record the values written to the car, not the keys. Only the first lap after a start can be shared. The proof is that driving it again gives the same time to the last bit. Link and file carry the same bytes; the link appears only on an https page. Sizes are from a model of the inputs, not from a real lap; task SL-3 measures one.

## 1. Does the premise hold?

Yes, with one condition: record **what was written to the car**, not what the player pressed. Everything that enters car A between reset and finish in the Drive scene:

| what | where | when it takes effect | recorded? |
|---|---|---|---|
| start parameters: place, speed, dials, engine | `Session.placeOnGrid` | reset | circuit, engine and both dials; the rest is fixed by the format |
| wheel, throttle, brake | `Driving.apply`, once per frame, computed from frame time and channels | next tick | yes, as written |
| paddles, from the first pull on | same | next tick | yes; NaN before that means automatic gears |
| R, back on the road | `in_recover` | the tick on which it goes from 0 to 1 | yes |
| dials, keys 1 to 4 and the sliders | `Session.turnDial` | next tick | yes |
| hand-over to the driver model | `Driving.release` writes NaN | next tick | yes; if a tick runs like that, the lap is not offered |
| rewind | `Session.rewind` | the car returns to a saved moment | the abandoned part disappears from the recording |
| pause, slow motion, slow frames | `Session.advance` | only change which tick a value lands on | the tick is recorded |
| new firmware or engine | restarts both cars | cannot happen inside a lap | no |
| bus faults, sensor faults, ECU restart | Break tab, car B only | cannot reach car A in Drive | no; the check would notice |
| marshals | off for car A in Drive | never | no |
| `drv_heavy` | race scene only | never in Drive | no |

**Several writes in one tick.** The rig reads parameters only in `rig_step`, so the last write of a tick counts and the others are dropped. This matters after a rewind: `release` writes NaN and the next key writes a number, both in the same tick.

**Rewind.** The recording is part of the run's state. Each value written points to the one before it, so a saved moment needs only one pointer, and restoring it drops the abandoned part at no cost. The result is one continuous run that nobody drove in one go, but it repeats exactly.

**Browsers and processors.**
- WebAssembly arithmetic is exact except for NaN bits, relaxed SIMD and exhausted resources. The rig contains its own sine and logarithm. The project already compares bun (JavaScriptCore) with Chrome (V8).
- No NaN is expected in a channel. The only place I found that could make one is `pose.rs:49`, `asin` of a value above 1, with the car standing on its nose.
- `Math.atan2` in `driving.ts` may differ in the last bit between browsers. It runs before the value is written, so it does not matter.
- Foreign firmware can break the premise: it may keep state in WebAssembly globals, which `Sim.save` does not copy, or survive `ecu_init`. The check on a fresh instance (section 4) finds this, and such a lap is not offered.

**Rule for the other features in this plan.** A feature that lets the player change a new parameter while driving must add it to `LIVE` in `tape.ts`, and a new starting choice to `SETUP`. If it is forgotten, the check fails and laps driven with it cannot be shared; nothing false gets out. If cars ever influence each other (slipstream, contact), that must be off in the Drive scene, or a lap no longer depends on its own inputs alone.

## 2. What is recorded: `src/host/sim.ts`

```ts
/** A value written during a run, and the one written before it. */
export interface Written { tick: number; param: Param; value: number; before: Written | null }

  /** What the run began with. */
  setup: Setup = {};
  /** The newest value written since the reset. It leads to all the others, so a saved moment needs only this one. */
  written: Written | null = null;

  set(param: Param, value: number): void {
    const index = PARAM_INDEX[param];
    if (Object.is(this.params[index], value)) return;
    this.params[index] = value;
    this.written = { tick: this.tick, param, value, before: this.written };
  }
```

`reset` sets `this.setup = { params, faults }` and `this.written = null`. `save` adds `written` to its list; `restore` already copies it with `Object.assign`. Nothing changes in the arithmetic, in `rig.wasm` or in `ecu.wasm`, so every fingerprint stays.

Memory: 30 to 60 writes a second in the size model, so 6 to 13 MB for an hour of driving without a restart (estimate).

## 3. The format: `src/host/tape.ts`

```ts
/** Every recorded lap starts like this, 150 m before the line. */
export const ROLLING = { start_s: -150, start_speed: 45 };
/** What may differ at the start, all whole numbers, with the highest value. Venue 1 is the pad and is refused; 2 is Brands Hatch (milestone 5). */
const SETUP = { venue: 2, engine: 6, dial_tc: 11, dial_abs: 11 } as const;
/** What may change on the way, lowest and highest. Nothing else can be written in a recording: grip, for example. */
const LIVE = {
  in_steer: [-1, 1], in_throttle: [0, 1], in_brake: [0, 1], in_up: [0, 1], in_down: [0, 1], in_recover: [0, 1],
  dial_tc: [0, 11], dial_abs: [0, 11],
} as const;

export type Write = readonly [tick: number, param: Param, value: number];
export interface Tape {
  /** `Build.sha` of the firmware. */
  ecu: string;
  /** The lap time it claims, s. */
  time: number;
  /** Ticks from power-up to the finish. */
  ticks: number;
  rewinds: number;
  slow: boolean;
  setup: { venue: number; engine: number; dial_tc: number; dial_abs: number };
  /** Those of one parameter are in order of time. */
  writes: readonly Write[];
}
export interface Lap { time: number; clean: boolean; same: boolean }
```

`ROLLING` moves here from `session.ts`, which imports it.

### Bytes

Byte 0 is the format, `1`. The rest is one `deflate-raw` stream of this body, little-endian. *varint* = 7 bits a byte, lowest first, top bit set while more follow. *zigzag* = 0, -1, 1, -2, 2 become 0, 1, 2, 3, 4.

| field | type | bytes |
|---|---|---|
| time | f64, exact | 8 |
| ecu | u32 | 4 |
| ticks | varint | 3 |
| rewinds x 2 + slow | varint | 1 |
| venue, engine, dial_tc, dial_abs | varint each | 4 |
| for each parameter of `LIVE`, in that order: | | |
| number of writes n | varint | 1-2 |
| n times: ticks since the previous write (the first counts from 0) | varint | 1-2 each |
| n times: code minus previous code (the first from 0) | zigzag varint | 1-2 each |

code = value x `STEPS`, or -2 x `STEPS` for NaN: -512 with 256 steps, -1024 with 512, so that NaN never meets full lock. Ticks and values stand in separate blocks because deflate packs like with like better.

### Steps

```ts
const STEPS = 256;
/** So coarse that a lap fits a link, so fine that nobody feels it. Adding 0 turns -0 into 0, which would be another bit pattern. */
export const stepped = (value: number) => Math.round(value * STEPS) / STEPS + 0;
```

`Driving.apply` wraps wheel, throttle and brake in `stepped`. The car then drives with exactly the values that are recorded; rounding only in the recording would give another lap. One step is 0.42 / 256 = 1.64 mrad = 0.09 degrees at the road wheels.

### Functions

```ts
export function tapeOf(sim: Sim, ecu: Build, help: { rewinds: number; slow: boolean }): Tape
export function byHand(tape: Tape): boolean
export async function pack(tape: Tape): Promise<Uint8Array>
export async function unpack(bytes: Uint8Array): Promise<Tape>
export function repeater(tape: Tape): (sim: Sim) => void
export async function driveAgain(tape: Tape, rig: Build, ecu: Build): Promise<Lap>
export const toLink = (address: string, bytes: Uint8Array) => string
export const fromLink = (text: string) => Uint8Array
```

- `tapeOf` walks `sim.written` from the newest back and keeps the first it meets for each pair of tick and parameter, ignoring ticks >= `sim.tick`; then it reverses the list. `setup` comes from `sim.setup.params`, venue and engine 0 when absent.
- `byHand`: the first `in_steer` write is at tick 0, and no `in_steer` write is NaN. Without this a lap by the driver model, 84 s, would beat most people.
- `through(stream, bytes)`, for both directions, is `new Response(new Blob([bytes]).stream().pipeThrough(stream)).bytes()`.
- `repeater` groups the writes once with `Map.groupBy(writes, ([tick]) => tick)`. The function it returns is called before every tick and sets what is due at `sim.tick`. At `sim.tick === ticks` it writes NaN to wheel, pedals and paddles and 0 to `in_recover`, so the driver model takes the ghost on. It remembers nothing between calls, so rewind needs no extra code.

```ts
export async function driveAgain(tape: Tape, rig: Build, ecu: Build): Promise<Lap> {
  const sim = await Sim.create({ rig, ecu, params: { ...ROLLING, ...tape.setup } });
  const repeat = repeater(tape);
  while (sim.tick < tape.ticks) {
    repeat(sim);
    sim.step();
  }
  const time = sim.get("last_lap");
  return { time, clean: sim.get("lap") === 2 && sim.get("last_lap_valid") === 1, same: time === tape.time };
}
```

`lap === 2` means one full lap has just ended, so a second lap on warm tyres does not pass.

### Reading what a stranger sent

A lap is data, never code. `unpack` throws when: the format byte is not 1; there are more than 32,768 bytes; the stream breaks off; ticks exceed 300,000; a parameter has more writes than ticks; a tick is not below `ticks`; a code is outside the range in `LIVE`; a setup number is above `SETUP`; the venue is 1. Without the range, brake 2 would mean 220 bar. There is no name or free text in the format, so nothing to moderate and nothing personal to leak.

| cause | words |
|---|---|
| wrong first byte, too long, numbers out of range | `This is not a lap this page can read` |
| stream or link breaks off | `The lap is incomplete. Copy the whole link` |

### Size

From a synthetic model of the inputs, **not measured on the page**. The modelled lap took 97 s; the last column scales the link to 84 s.

| device, picture rate | writes | bytes | link, characters | link for 84 s |
|---|---|---|---|---|
| keyboard, 60 a second | 2,870 | 2,090 | 2,780 | 2,400 |
| keyboard, 144 | 6,810 | 3,060 | 4,080 | 3,500 |
| gamepad, 60 | 3,110 | 2,670 | 3,560 | 3,100 |
| gamepad, 144 | 6,060 | 4,280 | 5,700 | 4,900 |

This fits a URL fragment easily (Chromium allows 2 million characters). It does not fit a Discord message (2,000 characters); there the file is the way. People need 95 to 125 s rather than 84, so expect the longer figures.

## 4. Link, file, old laps

- **Link**: `<address of the page>#lap=<base64url>`. The part after `#` never reaches a server. Encoding: `bytes.toBase64({ alphabet: "base64url", omitPadding: true })`, already typed in the installed libraries; it needs a browser from late 2025 (assumption, not looked up).
- **File**: `lap-1-23.41.lap`, the same bytes. It opens by dropping it anywhere on the page or with a button, and works for the local HTML file.
- Both sides need the same firmware. The page looks for `tape.ecu` among its builds and otherwise tries the release firmware; the check decides. A visitor's own firmware is not put into the link: it would be other people's code, and too long.

**Old laps after a new build.** No version number is compared. The page drives the lap again.
1. The behaviour is unchanged, which the project demands for the flat-six with default parameters: the time matches to the last bit and the lap still counts.
2. The physics changed: the time differs and the page refuses the lap in words.
3. For links that must live on, each published version gets its own folder (milestone 6). A link leads to the page it was made with, and that page stays. 500 versions of 2 MB fit the 1 GB of GitHub Pages.

## 5. Racing it: `src/ui/session.ts`

```ts
  /** Called when car A finishes the first lap after the start: null if the lap does not count or a person did not drive all of it. */
  onFinish: (tape: Tape | null) => void = () => {};
  /** The recorded lap that car B repeats in the driving scene, or null. */
  get chased(): Tape | null { return this.scene === "drive" ? this.ghost?.tape ?? null : null; }

  async chase(tape: Tape, build: Build): Promise<void> {
    if (this.racers[1].build !== build) this.racers[1] = await this.assemble(build);
    this.ghost = { tape, repeat: repeater(tape) };
    this.engines.fill(tape.setup.engine);
    // From milestone 5 on: this.circuit = tape.setup.venue as 0 | 2;
    this.enter("drive");
  }
  /** Car B is an opponent again. */
  dismiss(): void { this.ghost = null; this.restart(); }
```

New private state: `ghost: { tape: Tape; repeat: (sim: Sim) => void } | null = null`, `help = { rewinds: 0, slow: false }`, `lapOver = false`. (Not `finished`: Session already has a public getter of that name.) Changes to existing methods:

| method | change |
|---|---|
| `restart` | `help = { rewinds: 0, slow: false }`, `lapOver = false` |
| `rewind` | `help.rewinds++`; skip the dials of car B while `chased`; afterwards `lapOver = racers[0].sim.get("last_lap") > 0`, so a line crossed again counts again |
| `advance` | `if (this.pace < 1) this.help.slow = true` |
| `tick` | before `sim.step()`: `if (i === 1 && this.chased) this.ghost!.repeat(sim)`; after both cars: in the drive scene, if not `lapOver` and car A's `last_lap > 0`, set `lapOver` and call `onFinish` with the tape, or null when `last_lap_valid !== 1` or `!byHand(tape)` |
| `placeOnGrid` | car B while `chased`: `{ ...ROLLING, ...tape.setup }` instead of the scene's parameters |
| `dial` / `turnDial` | car B while `chased`: `tape.setup[dial]` / do nothing |
| `install`, `fitEngine` | for car 1: `this.ghost = null` first, because the lap belongs to its firmware and engine |

Without the skip in `rewind` the page would write today's dials into the ghost and it would leave its lap.

Works without new code: gap in the tower, speed and time against distance in the telemetry (key T), dot on the map, rewind of both cars.

**Picture and sound.** Milestone 1 has already added `Stage.ghost: CarIndex | null` and the silent twin. While `session.chased`, set `stage.ghost = 1` in `session.onJump`, before `stage.cut`, and pass `{ distance: Infinity, opening: 0 }` for car 1 in `updateSound`. The shell has 6 meshes against 8 and casts no shadow.

**The first key.** Today a visitor who presses an arrow key while watching gets a lap the page would refuse: `takeTheWheel` enters the Drive scene, whose reset puts the controls back to NaN, and the ticks of that first frame run before the hands write anything. In `takeTheWheel()`, after `select("drive")`, add `driving.apply(session.cars[0].sim, 0);`, so that the hands are on the wheel at tick 0.

## 6. The page

`src/bench/page-worker.ts`: `Task` gets a third form, `{ rig: Build; ecu: Build; tape: Tape }`. Most messages are plain numbers, and `in` on a number throws, so the number comes first:

```ts
self.onmessage = async ({ data }: MessageEvent<Task>) => {
  if (typeof data === "number") postMessage({ index: data, checks: play(SCENARIOS[data], await bench) } satisfies Answer);
  else if ("tape" in data) postMessage(await driveAgain(data.tape, data.rig, data.ecu).catch(() => null));
  else bench = Sim.create(data);
};
```

Without the `catch` a trap would leave the page waiting for ever.

`src/ui/laps.ts`, new: `checkLap(tape, rig, ecu): Promise<Lap | null>` starts one worker with the bundle that `prove-sheet.ts` already holds (export its `SCRIPT`), asks and terminates it; `saveFile(bytes, name)`; `helpWords(tape)`.

**A lap ends.** `main.ts` sets `session.onFinish`. It shows a notice and, if there is a tape, hands it to the Drive sheet. The sheet packs, unpacks and checks it, so the check covers the exact bytes that will be sent. It keeps the fastest checked lap of the visit.

**A lap is opened** (address on load, `hashchange`, dropped file, button): end the opening, show the Drive tab, notice, `unpack`, find the build, `checkLap`. Only if `same`, `clean` and `byHand` hold, the Drive sheet offers two buttons. **Race against it**: `driving.release`, `session.chase`, `waiting = true`, camera behind the car. **Watch it**: `session.chase`, `follow(1)`, television camera, `waiting = false`. The page has no touch controls, so with `matchMedia("(pointer: coarse)").matches` and no gamepad it chooses 'Watch it' by itself and says 'A lap of 1:23.41, driven by hand. To race against it, open the link on a computer with a keyboard.'

`driving.release(...)` comes before every `waiting = true` and before every change of scene. Without it `driving.engaged` is still true, the next frame clears `waiting`, and the car leaves at 162 km/h with no key held.

In the Drive sheet, after "Your lap", a section **Share a lap**:

| state | text | buttons |
|---|---|---|
| nothing yet | `Restart, cross the line and drive one lap inside the white lines. The first lap after a start can be shared.` | `Open a lap file` |
| checking | `Checking the lap by driving it again.` | |
| ready | `1:24.32, checked.` or `1:24.32, checked. 2 rewinds, slow motion.` | `Race against it`, `Save as a file`, `Copy link` (only when `location.protocol === "https:"`) |
| ready, own firmware | adds `Whoever opens it needs your firmware too, fingerprint 1a2b3c4d.` | as above |
| ready, but a later lap was faster | adds `Your best lap, 1:21.90, was not the first one after a start, so it cannot be shared. Restart and do it again.` | as above |
| check failed | `This lap did not come out the same when driven again, so it cannot be shared.` | |
| chasing | `You are racing a recorded lap of 1:23.41.` | `Send the ghost away` |

The first paragraph of the sheet, while chasing: `You drive the blue car. The see-through one repeats a recorded lap.` The tower calls car B `Ghost 1:23.41`.

| moment | notice or caption |
|---|---|
| lap opened, being checked | `Checking the lap by driving it first.` |
| waiting for the first key | `Beat 1:23.41. Press an arrow key and drive.` |
| finished, counts | `1:24.32. Share it under Drive.` Said by one function, `lapNotice(car)`, which milestone 5 extends |
| finished with a ghost | `1:24.32, 0.91 s behind the ghost. Share it under Drive.` (or `ahead of`) |
| finished, off the track | `1:24.32, but the car left the track, so the lap does not count.` |
| finished, partly driven by the model | `The computer drove part of this lap, so it cannot be shared.` |
| time differs | `This lap of 1:23.41 does not come out the same here. It was driven in another version of the car, or with a firmware this page does not have.` |
| repeats, but off the track or not by hand | `This lap repeats, but it does not count.` |
| link copied | `Link copied.` |

`lapTime` stays in `drive-sheet.ts` and is exported, because the tower needs it too.

**What the check proves.** That this car can do this time with these inputs. Not that a person did it in one go: inputs can be edited, and the note about rewinds is only as honest as the sender. Good enough between friends, not for prizes.

## 7. Command line: `src/bench/lap.ts`

`bun run lap <file.lap | link> [--ecu file.wasm]`. It uses the firmware given, otherwise the one in `builds/` or `builds/defects/` whose hash matches, otherwise `builds/ecu.wasm`. Exit code 0 only if the lap repeats, is clean and was driven by hand.

```
1:24.317  flat-six, TC 5, ABS 5, 2 rewinds, 2136 bytes, link 2848 characters
pass  drives again to the same time
pass  one lap, inside the track limits
pass  driven by hand
checked in 1.9 s
```

(Example figures; the speed was not measured.)

## 8. Second version, not planned here

- Laps after the first one: the recording holds them already; the ghost would have to be driven ahead before the start.
- A table of people's laps through GitHub issues.
- The page with the lap inside, as one file to send.

## Sources: what the design rests on

- Every live parameter goes through one function, Sim.set, which writes into wasm memory and keeps no record. Bus faults and ECU restarts bypass it: bus.faults is assigned directly and rebootEcu is its own method. [src/host/sim.ts:146, src/host/sim.ts:111, src/ui/break-sheet.ts:124]
- The wheel and pedal values are written once per picture frame, before the ticks of that frame, and are computed from the frame time and live channels. The same key presses at another frame rate give another run, so the resulting values must be recorded, not the keys. [src/ui/driving.ts:68-89, src/ui/driving.ts:145-160, src/ui/main.ts:383-391]
- The wheel input uses Math.atan2, whose last bit ECMAScript leaves to the implementation. It runs before the value is written, so a recording of written values does not depend on it. [src/ui/driving.ts:162-166]
- src/host has no Math function except Math.imul and Math.floor, no clock and no Math.random. The bus fault generator is integer mulberry32. [src/host/bus.ts:95-101, src/host/sim.ts:138]
- rig.wasm needs no import except env.can_tx, so its sine, tangent and logarithm are compiled into the module and are the same in every browser. [scripts/names.ts instantiates it with only can_tx; crates/rig/src/abi.rs:8-11]
- WebAssembly leaves the bits of a NaN, relaxed SIMD and exhausted resources (memory, stack) undefined. Everything else in floating point is exact. [https://raw.githubusercontent.com/WebAssembly/design/main/Nondeterminism.md]
- The host writes NaN to mean 'the driver model has this control'. The rig only asks is_nan() and never computes with it. Parameters are not hashed, so NaN bits do not reach the fingerprint that way. [crates/rig/src/driver.rs:207-214, crates/rig/src/driver.rs:374, src/ui/driving.ts:93, src/host/sim.ts:138]
- The release firmware cannot leak NaN bits into a frame: put() turns NaN into 0. A foreign firmware could, because it may send any bits. [crates/bus/src/lib.rs, fn put]
- The fingerprint hashes all channel words of every tick, so adding a channel changes it even when the car drives the same. [src/host/sim.ts:138]
- The Drive scene starts car A at start_s -150 and 45 m/s with dials 5 and 5. The simulation stands still until the first driving key, so the player's first values are written at tick 0. [src/ui/session.ts:26, src/ui/session.ts:32, src/ui/main.ts:163, src/ui/main.ts:391]
- Going from Drive to Prove releases car A to the driver model while the drive scene runs on, so a lap in that scene can be partly or wholly driven by the computer. [src/ui/main.ts:153-160]
- Rewind restores a saved moment of both cars and then writes the present dials into both. The page then hands the controls back to the driver model until the next key. [src/ui/session.ts:145-153, src/ui/main.ts:274-279, src/ui/history.ts:37-45]
- Sim.save copies linear memory but not WebAssembly globals, and reset only calls ecu_init on the same instance. A foreign firmware can therefore keep state through a rewind or a reset. [src/host/sim.ts:117-128, src/host/sim.ts:91-108, src/host/sim.ts:155-159]
- Changing firmware or engine restarts both cars, so neither can happen inside a recorded lap. [src/ui/session.ts:174-187]
- Cars do not influence each other, so a ghost can drive in car B's place without changing car A. [docs/SPEC.md:19]
- The car model already has a see-through shell for overlapping cars, with fewer meshes (6) than the solid car (8). It fades in only while simulated time passes. [src/ui/scene/car.ts:211-232, src/ui/scene/car.ts:242-262, src/ui/stage.ts:124-128]
- A recovery puts the car on the line at the same place along the track, standing in first gear, so it cannot gain time. [crates/rig/src/lib.rs:127-142]
- A lap time is interpolated within the tick and kept as f64. [crates/rig/src/timing.rs, update and cross_line]
- The dry lap is 83.7 s against a theoretical 79.7 s, and eight minutes of automatic calibration found 0.02 s a lap. [README.md:34, README.md:28]
- openFirmware refuses any import except env.can_tx, but its trial power-up runs on the calling thread without a time limit, so an endless loop in a dropped file hangs the page today. [src/host/firmware.ts:27-40]
- The compiled modules are committed (rig.wasm 141 kB, ecu.wasm 22 kB). The packed page was 1.1 MB on 24 December, before the teardown was finished. The repository has no git remote and no CI. [git ls-files builds; dist/sil-racing-sim.html; git remote -v (empty)]
- CompressionStream offers deflate-raw, is not limited to secure pages, and throws a TypeError on truncated input. Bun has it since 1.3.3; the installed Bun types are 1.5.0. [https://compression.spec.whatwg.org/, https://bun.com/blog/bun-v1.3.3, node_modules/bun-types/package.json]
- Chromium accepts addresses up to 2 x 1024 x 1024 characters. A Discord message holds 2,000 characters (4,000 with Nitro). [https://chromium.googlesource.com/chromium/src/+/main/url/url_constants.h, https://support.discord.com/hc/en-us/articles/33694251638295]
- Estimated size, from a synthetic model of a 97 s lap and not from the real page: keyboard 2.1 kB at 60 frames a second and 3.1 kB at 144; gamepad 2.7 and 4.3 kB. As a link: 2,800, 4,100, 3,600 and 5,700 characters. [scratch model run for this plan; SL-3 measures a real lap]
- A GitHub Pages site may be 1 GB, with a soft limit of 100 GB of traffic a month. [https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits]
- The steering formulas in SPEC section 9 no longer match the code: the spec has 0.053 and a dead band of 0.06, the code has 0.045, 0.03, gain 2 and 0.2 s ahead. [docs/SPEC.md section 9 'Driving'; src/ui/driving.ts:24-38]
