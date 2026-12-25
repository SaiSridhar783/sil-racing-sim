# Why did it do that?

Used by milestone 4 of [PLAN.md](PLAN.md). Tasks, order and checks are there. Where this file and PLAN.md differ, PLAN.md wins.

In short: the firmware sets a reason at the line that takes each decision. One optional wasm export fills a 132-byte table with 12 decisions and 29 believed numbers. The page copies it every 2 ms into a ring of one minute. No control code reads a reason, there is one build, and nothing goes over the CAN bus: debug frames would need 112 % of it on top of today's 55 %.

## 1. What the visitor sees

Three ways in: the button **Why?** beside the telemetry button (key **Y**) for the present moment, a click on the label above a car ("ABS working", "Wheels locked, cannot steer"), or a click on any point of any chart in the telemetry drawer. On the charts 'Brake pressure' and 'Engine' a thin mark along the bottom edge shows where a rule of the firmware stepped in. The race stops, and this opens in the side sheet (320 px):

```
Why did it do that?                                    x
Car A, 12.485 s, 187 km/h
[Front left] [Front right] [Rear left] [Rear right] [Engine]

This wheel turns 19 % slower than the car; the target is
14 %. ABS allows only 47 bar, less than the road holds at
the moment, so the wheel speeds up again.

                      It believed   In truth   Difference
Car speed               187.2         188.0       -0.8  km/h
Turns slower by           19            21          -2  %
Pressure in the brake     52            50          +2  bar
Force the road takes     5.1           4.8        +0.3  kN

How it knows the speed: from the accelerometer, because on
the brakes every wheel slips and none can be believed.

One second around this moment
[ strip: driver's pressure, pressure in the brake, limit, cursor ]
[ < 2 ms ]  [ 2 ms > ]
  -38 ms   Grip to spare
    now    Wheel too slow
  +24 ms   Grip to spare

Decided in crates/ecu/src/abs.rs, line 52
  | six lines of source around it, the deciding one highlighted |
```

If trouble codes were active at that moment, they are listed under the sentence in the words of `src/ui/words.ts`.

## 2. How the reasons leave the firmware

| way | cost while driving | works for broken and dropped builds | verdict |
|---|---|---|---|
| CAN debug frames | about 9 frames per 2 ms: bus load from 55 % to about 168 % | yes | does not fit on the bus |
| **Optional export with a table, copied every 2 ms** | one call and 132 bytes per car per 2 ms | yes, if the file has the export | **build this** |
| Trace build, replayed on a click | a log of 1120 received frames a second | needs a twin of every build; dropped files never | second choice |
| Reading fields by address | none | no: layout differs per build, branches are not stored | no |

Why the replay loses although runs are deterministic: `Sim.save` copies raw memory, and a trace build has another layout, so it can never be restored from a saved moment. It could only be fed the logged CAN frames from power-up. That works, because the ECU is a function of its frames alone, but it needs more code than the live table and explains fewer firmwares.

### 2.1 New file `crates/ecu/src/reasons.rs` (about 100 lines)

```rust
//! Why the firmware acts as it does. A reason is set at the line that takes the decision. No control function reads one:
//! they are for whoever asks afterwards.

/// Every reason but `Nothing` is given at exactly one place, which is how `scripts/names.ts` finds the line for the page.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Reason {
    Nothing,
    // Brakes, one per wheel
    PedalDecides, WheelTooSlow, GripToSpare, OtherRearDecides, HoldsForDoubt, OpensAfterFreeze, FollowsOtherFront,
    BlindRear, TooSlowForAbs, AbsOff, TooFewWheels, PowerUpRelease,
    // Wheel-speed sensors, one per wheel
    SensorInDoubt, SensorDead, SensorErratic, SensorFrozen,
    // Engine torque
    PedalRules, WheelsSpin, RevLimit, Upshift, IntakeFilling, EngineFastEnough, LaunchHold, LaunchCalledOff,
    PedalsLost, PedalsDisagree, ThrottleJammed, EngineUnseen, IntakeStillFull, NoGearYet,
    // Clutch
    AntiStall, ClutchDropped, LaunchBlind, LaunchSlips,
    // Gearbox
    ShiftsDown, WouldOverRev, GearboxSilent,
    // Speed of the car
    FastestWheel, FrontWheels, Accelerometer, BrakePressure, WheelRolls, StartsAgain, Standing,
}

/// Differs whenever this file does, so nobody reads the table of another build with the names of this one.
pub const LAYOUT: u32 = { /* FNV-1a over include_bytes!("reasons.rs"), a while loop, constants as in src/host/firmware.ts */ };

/// Decisions of the last tick and what they were based on. SI units, bar, rev/min.
#[derive(Clone, Copy)]
#[repr(C)]
pub struct Reasons {
    pub layout: u32,
    pub brake: [Reason; 4],
    pub sensor: [Reason; 4],
    pub torque: Reason,
    pub clutch: Reason,
    pub gear: Reason,
    pub speed: Reason,
    pub car_speed: f32,
    pub wheel_speed: [f32; 4],
    /// Against the rolling speed of this wheel, normalised by the faster of the two, as in the rig's `slip`.
    pub slip: [f32; 4],
    pub slip_target: f32,
    pub caliper_bar: [f32; 4],
    pub limit_bar: [f32; 4],
    /// Braking force the road takes from each wheel, N.
    pub road_n: [f32; 4],
    pub rpm: f32,
    pub rev_limit: f32,
    /// Engine speed the last downshift asked for would have given.
    pub asked_rpm: f32,
    pub engine_nm: f32,
    pub ignition_cut: f32,
    pub plate: f32,
    /// 0 also when too few wheels can be believed.
    pub traction_dial: f32,
}
```

Size: 4 + 12 + 29 x 4 = **132 bytes**. One name per line in the enum, so the generator can read it.

### 2.2 Marks in the control code

All arithmetic stays as it is. A mark is an assignment next to the branch.

- **`abs.rs`**: `Abs` gets `pub why: [Reason; 4]`. In `update`, after `slip_law`: `self.why[i] = if error < 0.0 { WheelTooSlow } else { GripToSpare }`. `blind_request` returns `(f32, Reason)`; its last arm (rear) returns `Nothing`. The rear pair:
  ```rust
  let share = blind_rear_share(wheels, motion.lateral);
  let rear = request[2].min(request[3]) * share;
  if share < 1.0 { self.why[2..].fill(Reason::BlindRear) }
  else { self.why[2 + usize::from(request[2] < request[3])] = Reason::OtherRearDecides }
  ```
  After `command`, a channel that is not active gets `PedalDecides` if `allowed`, else `AbsOff` for dial 0, else `TooSlowForAbs`. `release` fills `PowerUpRelease`. Three accessors of one line each: `caliper_bar()`, `limit_bar()`, `road_n()` = `road_bar * AXLE[i / 2].force_per_bar`.
- **`lib.rs`**, `control_brakes`: keep `let possible = ...slip_control_possible(..)`, use it for the dial, and after `self.abs.update(..)` write `if !possible { self.abs.why = [Reason::TooFewWheels; 4]; }`.
- **`torque.rs`**: `Limit` gets `pub why: Reason`; `Limit::cut(ignition_cut, why)`; `NONE` and `NO_TORQUE` carry `Nothing`. The unit tests in torque.rs, gears.rs and launch.rs compare whole `Limit`s: give the expected value its reason too, for example `Limit::cut(1.0, Reason::Upshift)` or `Limit { why: Reason::LaunchCalledOff, ..Limit::NO_TORQUE }`. Reasons inside `mod tests` do not count for `DECIDED_AT`. In the fold: `why: if b.ignition_cut > a.ignition_cut || b.plate < a.plate { b.why } else { a.why }`. At the end:
  ```rust
  let excess = engine.excess_flow_cut(plate);
  why: if excess > lowest.ignition_cut { IntakeStillFull }
       else if lowest.ignition_cut > 0.0 || lowest.plate < demand { lowest.why }
       else { PedalRules }
  ```
- **`traction.rs`**: the field `cut: f32` becomes `limit: Limit`, set at the law: `self.limit = Limit::cut(engine.cut_for(request / gain, rpm), Reason::WheelsSpin)`. `pause` sets `Limit::NONE`, `cut()` returns `self.limit.ignition_cut`, new `limit()`.
- **`gears.rs`**: `limit` becomes a match with one reason per arm. Fields `pub why`, `pub asked_rpm`. `request_downshift` stores `self.asked_rpm = by_road.max(by_engine)`, compares that, and sets `WouldOverRev` or `ShiftsDown`. At the top of `step`, `why` returns to `Nothing` when settled and `refused_ms == 0`; the silent branch sets `GearboxSilent`.
- **`launch.rs`**: `limit` gives `LaunchHold` or `LaunchCalledOff`; `clutch` sets `pub why` in its last match: `AntiStall` only while `engagement(rpm) < 1.0`, and `Nothing` with a closed clutch and in `Armed` and `Cancelled`, which the torque reason already explains.
- **`diagnosis.rs`**: `engine_limit` splits its first condition in two (`PedalsLost`, `PedalsDisagree`). `SensorCheck` gets `why`: while not faulty it is `SensorInDoubt` if `impossible`, else `Nothing`; set to `SensorDead`, `SensorFrozen` or `SensorErratic` where `faulty` becomes true. The reset below 3 m/s must carry `why: self.why`.
- **`vref.rs`**: `pub why`, set to `FastestWheel` in the early return; then by one match over (coasting or no front wheel, accelerometer present) to `FrontWheels`, `Accelerometer` or `BrakePressure`; then `WheelRolls`, `StartsAgain`, `Standing` where those things happen.
- **`lib.rs`**: `torque_why: Reason`, taken from the arbitration; `NoGearYet` in the else branch of `if self.gears.target().is_some()`. New `pub fn reasons(&self) -> Reasons`, which only reads: it calls `gather_signals`, and fills the table from the fields above and existing functions.

RAM grows by roughly 40 bytes. Flash for the marks is a few hundred bytes (assumption, to be measured in WY-10).

`mutate.ts` finds its places by exact text. The edits above leave all 26 texts (24 before milestone 2) intact and unique; after the change `bun run mutate` says so within its first seconds or stops with the text it cannot find.

### 2.3 Export, `crates/ecu-wasm/src/lib.rs`

```rust
static mut REASONS: MaybeUninit<Reasons> = MaybeUninit::uninit();

/// Optional: why the firmware acts as it does, as of the last tick. Computed only when asked.
#[unsafe(no_mangle)]
extern "C" fn ecu_reasons() -> *const Reasons {
    let table = &raw mut REASONS;
    unsafe { (&mut *table).write(ecu().reasons()) }
}
```

The bench pays nothing for it unless it calls it. `ecu_reasons` becomes a fifth, *optional* row of the ABI table in SPEC section 1.

### 2.4 Host

`scripts/names.ts` also writes `src/host/reasons.gen.ts`:

```ts
export const REASONS_LAYOUT = 0x........;      // same FNV-1a over crates/ecu/src/reasons.rs
export const REASONS_BYTES = 132;
/** Index = the byte in the table. */
export const REASON = ["Nothing", "PedalDecides", ...] as const;
/** From byte 4 on, one byte each. */
export const DECISIONS = ["brake_fl", ..., "sensor_rr", "torque", "clutch", "gear", "speed"] as const;
/** After them, four bytes each. */
export const BELIEFS = ["car_speed", "wheel_speed_fl", ...] as const;
export const DECIDED_AT: Record<Exclude<ReasonName, "Nothing">, { file: string; line: number; from: number; code: string }>;
```

For `DECIDED_AT` it reads every file in `crates/ecu/src` except `reasons.rs` and `tests.rs`, each cut off at `#[cfg(test)]\nmod tests {`, and looks for `Reason::Name`. Zero or more than one hit is a build error that names the reason and the hits. `code` is four lines before to two lines after, with the common indentation removed.

`src/host/sim.ts`: `ecu_reasons?(): number` in `EcuModule`, and

```ts
/** Why the firmware did what it did in its last tick. Null without power, after a crash, and from a firmware that does not say. */
reasons(): DataView | null {
  const { memory, ecu_reasons } = this.ecu;
  if (!this.ecuRunning || this.crash !== null || !memory || !ecu_reasons) return null;
  try {
    const table = new DataView(memory.buffer, ecu_reasons(), REASONS_BYTES);
    return table.getUint32(0, true) === REASONS_LAYOUT ? table : null;
  } catch {
    return null; // A dropped file may export anything under this name.
  }
}
```

## 3. The decision points and their texts

Line numbers are those of the present code, before the marks. "Seen in" is my prediction from reading the scenarios; WY-4 measures it. `{}` are numbers from the table; `target` is `slip_target`.

**Brakes, per wheel**

| reason | short name | decided at | sentence | seen in |
|---|---|---|---|---|
| PedalDecides | Driver's pressure | abs.rs:214 | The driver asks for {limit} bar and the tyre can take it. ABS leaves this brake alone. *(below 2 bar: Nobody is braking. The valve is open.)* | all |
| WheelTooSlow | Wheel too slow | abs.rs:48-50, 209 | This wheel turns {slip} % slower than the car; the target is {target} %. ABS allows only {limit} bar, less than the road holds at the moment, so the wheel speeds up again. | ABS-1 |
| GripToSpare | Grip to spare | abs.rs:48-50, 209 | This wheel turns {slip} % slower than the car, less than the target of {target} %. ABS allows {limit} bar, a little more than the road holds at the moment. | ABS-1 |
| OtherRearDecides | Other rear wheel decides | abs.rs:58 | The other rear wheel stands less. Both rear brakes get the lower pressure, {limit} bar, which keeps the car straight. | ABS-3 |
| HoldsForDoubt | Reading in doubt | abs.rs:74 | The reading of this wheel jumped as no wheel can. ABS holds {limit} bar until it knows more. | WSS-1 |
| OpensAfterFreeze | Opens to be safe | abs.rs:75 | This sensor kept repeating itself, so the wheel may have locked unseen. ABS opens the brake for 60 ms to get it turning again. | WSS-2 |
| FollowsOtherFront | Follows the other front wheel | abs.rs:76 | This wheel has no usable sensor. It gets three quarters of the pressure in the other front brake, {limit} bar, too little to keep it locked. | WSS-1 |
| BlindRear | One rear wheel is blind | abs.rs:58, 152-161 | One rear sensor is unusable. Both rear brakes get {limit} bar, a part of what the healthy wheel stands. | WSS-1 |
| TooSlowForAbs | Almost standing | abs.rs:62 | Below 11 km/h ABS leaves the brakes to the driver. | ABS-1 |
| AbsOff | ABS is off | abs.rs:62 | The ABS dial is at 0. The driver's pressure goes straight to the brake. | ABS-1 |
| TooFewWheels | Too few sensors | lib.rs:231, diagnosis.rs:118 | Two or more wheel speeds are missing, so the ECU cannot tell which wheel locks. ABS is off: plain brakes. | WSS-3, COM-3 |
| PowerUpRelease | Restarted on the brakes | lib.rs:243-248 | The ECU restarted while the driver was braking. The wheels may stand, so every brake opens until they turn with the car. | PWR-1 |

**Wheel-speed sensors**, a second sentence when not `Nothing`

| reason | decided at | sentence | seen in |
|---|---|---|---|
| SensorInDoubt | diagnosis.rs:242 | Its sensor just read zero or jumped by more than 8 m/s. Too early to call that a fault. | WSS-1 |
| SensorDead | diagnosis.rs:244 | Its sensor is dead: exactly zero for 10 ms while the car moves. A locking wheel never reads exactly zero. | WSS-1 |
| SensorErratic | diagnosis.rs:245 | Its sensor is erratic: 4 of 20 readings in a row jumped by more than 4 m/s. | WSS-3 |
| SensorFrozen | diagnosis.rs:248-251 | Its sensor is stuck: the same number for 60 ms while the car changed its speed. | WSS-2 |

**Engine torque**

| reason | short name | decided at | sentence | seen in |
|---|---|---|---|---|
| PedalRules | Nothing in the way | torque.rs:39 | No rule takes power away. The throttle is open {plate} %. *(traction_dial 0: Traction control is off.)* | all |
| WheelsSpin | Traction control | traction.rs:69-74 | The rear wheels slip by {slip} %. Traction control cuts {cut} % of the ignition, so that the engine gives what the road can take. | TRC-2 |
| RevLimit | Rev limiter | torque.rs:33, 49-52 (lib.rs:185 for an unknown engine) | The engine turns {rpm} rpm. The limiter begins 200 below {rev_limit} and now cuts {cut} %. | REV-2 |
| Upshift | Changing up | gears.rs:123 | A higher gear is going in. The ignition is off until it is engaged, or the engine would race. | SHF-1 |
| IntakeFilling | Getting ready to raise the revs | gears.rs:123 | Before a lower gear goes in, the throttle opens for 50 ms with the ignition off. The intake is then full when the engine has to speed up. | SHF-1 |
| EngineFastEnough | Engine matched | gears.rs:124 | The engine has reached the speed of the lower gear. The ignition is off until the gear is engaged. | REV-1 |
| LaunchHold | Holding launch speed | launch.rs:53-57 | The launch button is held. The clutch is open and ignition cuts hold the engine, now at {rpm} rpm. | TRC-1 |
| LaunchCalledOff | Start called off | launch.rs:59 | The start was called off. The engine gives no torque until it has slowed down, or the car would jump. | **none today**, new run in WY-4 |
| PedalsLost | Pedals unknown | diagnosis.rs:124 | The pedal messages have stopped. The ECU does not know what the driver wants, so the engine gives nothing. | COM-2 |
| PedalsDisagree | Pedal sensors disagree | diagnosis.rs:124, 74-80 | The two pedal sensors differ by more than 10 %. The engine gives nothing until both read released. | PED-1 |
| ThrottleJammed | Throttle jammed | diagnosis.rs:126, 85-88 | The throttle is open further than commanded. The ECU cuts the ignition instead. | ETC-1 |
| EngineUnseen | Engine speed unknown | diagnosis.rs:128-133 | The engine messages have stopped. Without the engine speed the ECU allows half throttle at most. | COM-5 |
| IntakeStillFull | Intake still full | torque.rs:44, 89-96 | The driver wants less, but the intake is still full of air. Ignition cuts take the torque away at once. | REV-1 |
| NoGearYet | Waiting for the gearbox | lib.rs:125 | The ECU has just started and does not know which gear is engaged. Until it does it commands nothing. | PWR-1 |

**Clutch and gearbox**, a second sentence under Engine when not `Nothing`

| reason | decided at | sentence | seen in |
|---|---|---|---|
| AntiStall | launch.rs:81, 116 | The clutch opens below 2200 rpm so that the engine does not stall. | ABS-1 |
| ClutchDropped | launch.rs:83 | Traction control is off, so the clutch closes in 60 ms and nothing limits the wheelspin. | TRC-1 |
| LaunchBlind | launch.rs:86-88 | The rear wheels hardly turn yet and cannot be measured. The clutch carries a fixed torque at most until they do. | TRC-1 |
| LaunchSlips | launch.rs:84-93 | The clutch slips and passes on what the engine makes until the wheels have caught up. | TRC-1 |
| ShiftsDown | gears.rs:98 | The driver pulled for a lower gear. The ECU opens the throttle itself so that the engine matches it. | SHF-1 |
| WouldOverRev | gears.rs:96 | The lower gear would turn the engine at {asked} rpm. The limit is {rev_limit}, so the pull was refused. | REV-1 |
| GearboxSilent | gears.rs:61-64 | The gearbox reports nothing, so no gear is changed. | COM-5 |

**Speed of the car**, the line "How it knows the speed"

| reason | decided at | words | seen in |
|---|---|---|---|
| FastestWheel | vref.rs:65-71 | from the fastest wheel, because it has just started. | PWR-1 |
| FrontWheels | vref.rs:90-94 | from the front wheels, which roll freely while nobody brakes. | all |
| Accelerometer | vref.rs:64, 73, 81 | from the accelerometer, because on the brakes every wheel slips and none can be believed. | ABS-1 |
| BrakePressure | vref.rs:64, signals.rs:55 | from the brake pressure, because the accelerometer is silent. | COM-4 |
| WheelRolls | vref.rs:84, 135-146 | corrected just now by a front wheel that rolled with its brake open. | ABS-1 run C or a lap |
| StartsAgain | vref.rs:115-118 | started again from the front wheels, which had contradicted it for 0.3 s. | uncertain: TRC-2 run B |
| Standing | vref.rs:96, 148-160 | all wheels stand. | TRC-1 |

**Decision points without a reason of their own.** Lost messages (comms.rs:62), limp and degraded mode (diagnosis.rs:162-170) and a refused engine coding (lib.rs:161-171) already have trouble codes, which the panel shows. Left out as too fine: rejected checksums and repeated counters (comms.rs:35, 40), pulls in top or first gear or during a change (gears.rs:70-87), the last traction cut standing while both rear readings are in doubt (traction.rs:59), the slow climb of the reference (vref.rs:129), trust regained after 1 s (diagnosis.rs:265-271), and traction control paused during a gear change (lib.rs:302).

## 4. The ring: `src/ui/recorder.ts`

```ts
/** One sample per fast task of the firmware, so this is one minute. */
const KEPT = 30_000;
export const TRUTHS = ["vx", "master_bar", "rpm", "engine_torque", "plate", "ign_cut", "gear", "ecu_dtc",
  ...perWheel("slip", "bar", "fx", "omega")] as const;            // 24, from bench/measures.ts

export interface Instant {
  tick: number;
  truth: Readonly<Record<Truth, number>>;
  /** Null while the ECU had no power or had crashed, and from a firmware that does not say. */
  firmware: { why: Readonly<Record<Decision, ReasonName>>; believed: Readonly<Record<Belief, number>> } | null;
}

export class Recorder {
  constructor(private readonly sim: Sim);
  reset(): void;                                                  // new run
  record(): void;                                                 // after every tick; keeps odd ticks
  rewind(): void;                                                 // after Sim.restore
  at(tick: number): Instant | null;                               // null when older than the ring or not yet driven
  lowest(columns: readonly Truth[], from: number, to: number): number | null;       // seconds
  acts(slots: readonly Decision[], from: number, to: number): boolean;              // anything but Nothing, PedalDecides, AbsOff, TooSlowForAbs, PedalRules, IntakeStillFull
  changes(slot: Decision, tick: number, span: number): { tick: number; why: ReasonName }[];
}
```

- `sim.tick` is odd right after the ticks on which the fast task runs, so decision and beliefs belong together. Sample index = `(tick - 1) / 2`. After a restart of the ECU by an odd number of ms a sample is 1 ms old, which nobody can see.
- Storage: `Float32Array(KEPT * 24)` and `Uint8Array(KEPT * 132)`, together **6.8 MB per car**. A null table is stored as zeros, and layout 0 reads back as null.
- Validity: a sample exists if it is not newer than the last one recorded and not older than the newest index ever written minus `KEPT`. After a rewind the newer ones count as unwritten.
- `changes` drops stretches shorter than 3 samples (6 ms). Wheel speeds come in steps, and without this the list would only flicker.
- `Car` in `session.ts` gets `recorder` next to `trail`: created in `assemble`, `reset` in `placeOnGrid` and `startAgain`, `record` after `trail.record()` in `tick`, `rewind` in `rewind`. It is page state like `Trail`, not run state, so `Sim.save` does not change.

## 5. The charts: `src/ui/charts.ts`

Milestone 1 owns the drawer. This adds about 30 lines and no chart.

- `Chart` remembers `from` and `road` of its last draw. A click on any chart calls `ask(stage.followed, tick, subject)` with `distance = from + ((offsetX - LEFT) / (width - LEFT - RIGHT)) * road` and `tick = 2 * Math.floor(trail.timeAt(distance)! * 500) + 1`. The canvas gets `cursor: pointer`.
- The subject is the wheel of the chart that was clicked for every quantity with one chart per wheel, `Engine` for 'Engine', otherwise the default of section 6.
- 'Brake pressure' also draws the followed car's `master_bar` in `#a7afba` on the two front charts. `Trail` does not log it: each pixel asks `recorder.lowest(["master_bar"], from, to)` for the seconds between its two edges.
- On 'Brake pressure' and 'Engine' a 3 px bar of `#f2f4f7` on the bottom edge marks the road where `recorder.acts` holds for the followed car.

`Trail` stores one time per metre and interpolates, which is good to about a millisecond. The pixel is the coarse part: with the sheet open one pixel is 4 m, 0.08 s at 50 m/s. That is why the panel has its own strip. A car that stands still covers no distance, so the launch cannot be hit on a road chart; the button, the label and the strip reach it.

## 6. The panel: `src/ui/reasons.ts` (words) and `src/ui/why-sheet.ts`

`reasons.ts` holds `WORDS: Record<Exclude<ReasonName, "Nothing">, readonly [short: string, sentence: (i: Instant, wheel: number) => string]>`, so a reason without a sentence does not compile. Slip in percent without decimals, pressure in whole bar, engine speed in tens.

`WhySheet.show(car, tick, subject?)` returns false if the moment is gone. Without a subject: the front wheel with the lower pressure if `master_bar > 2`, else Engine.

**What fits.** At 1366x768 the sheet shows about 590 px once the map is hidden (`.explaining #map { display: none; }`). Order: time and car, subject buttons, sentence, strip with its two buttons, table, 'How it knows the speed'. All but the last then fits without scrolling. Two closed `<details>` follow: 'What it decided before and after', and 'The line of firmware that decided' with `overflow-x: auto`. The drawing in section 1 shows the contents, not this order.

Rows of the table:

| subject | row | believed | true |
|---|---|---|---|
| wheel | Car speed, km/h | `car_speed` | `vx` |
| wheel | Speed of this wheel, km/h (only if its sensor slot is not `Nothing`) | `wheel_speed` | `omega` x `TYRES[axle].radius` |
| wheel | Turns slower than the car by, % | -`slip` | -`slip` |
| wheel | Pressure in the brake, bar | `caliper_bar` | `bar` |
| wheel | Force the road takes, kN (only on the brakes) | `road_n` | `-fx` |
| Engine | Engine speed, rpm | `rpm` | `rpm` |
| Engine | Engine torque, N m | `engine_nm` | `engine_torque` |
| Engine | Slip of the faster rear wheel, % | larger of `slip_rl`, `slip_rr` | same of the truth |
| Engine | Car speed, km/h | `car_speed` | `vx` |

This table explains the broken builds without extra work. With "ABS sides swapped" the panel says that ABS allows the front left brake 12 bar and believes 14 are in it, while in truth there are 110.

The strip is a canvas of 288 x 96 px, 0.5 s either side, one sample about 0.6 px. For a wheel: limit (thin, white), true pressure (thick, car colour), driver's pressure (grey, front wheels only). For Engine: believed torque (thin) and true torque (thick). Pointer down or drag moves the moment. The two 2 ms buttons and the list of changes (three before, three after, each a button) do the same from the keyboard.

Special cases, in place of the sentence:
- `firmware` null and the build exports nothing: "This firmware does not give reasons. Here is what was true." The believed column is hidden.
- `firmware` null, but the build gives reasons at other times: "The ECU was without power, or had crashed. The car falls back to plain brakes and a closed throttle."
- A build broken on purpose: the text of `flawOf(build)` above the source, followed by "The source below is that of the healthy build."

## 7. Wiring in `src/ui/main.ts`

```ts
/** The race stands still while someone reads why the firmware did something. */
let explaining = false;

function explain(car: CarIndex, tick: number, subject?: Subject): void {
  endOpening();
  if (openCase()) return say("The ECU's own reasons open when the case is closed.");
  // Only a person's hands: in a replay this would wipe the pedals that the scenario has set.
  if (driving.engaged) driving.release(atTheWheel());
  if (!sheets.why.show(car, tick, subject)) return say("Only the last minute can be explained.");
  showSheet(true);
  explaining = driving.asleep = true;
  document.body.classList.add("explaining");
  write(find("sheet-title"), "Why did it do that?");
  find("sheet-body").replaceChildren(sheets.why.element);
}
```

- `showSheet` begins by ending it: if `explaining`, clear the flag and the class, and if `tab === "drive"` set `waiting = true`. (The tab, not the scene: Prove lets the drive scene run on, and `select` has already set the new tab.)
- `frame`: `building || waiting || explaining ? 0 : session.advance(dt)`.
- `updateSound`: `explaining` joins the reasons for silence.
- `session.onJump`: `if (explaining) showSheet(false)`, because the moment is gone.
- index.html, in `#playback` after the telemetry button: `<button type="button" id="why" title="Why did it do that? (Y)">Why?</button>`, which calls the same function as Y. The labels above the cars become clickable: `.tag { pointer-events: auto; cursor: pointer; }`, a click calls `explain(car, now)`. The caption of a finished replay ends with 'Why? explains any moment.'
- `openCase()` is true while a mystery case is unsolved: this panel would name the fault for free.
- `SHORTCUTS.KeyY = () => explain(stage.followed, session.cars[stage.followed].sim.tick)`. `at` rounds down to the last sample.
- It works during a replay from Prove without further code: WSS-1, Watch, then a click on the brake chart shows the dead sensor being found.

`troubles` in `words.ts` takes the bits instead of the `Sim`, so that it also serves a past moment. `ecu-report.ts` passes `sim.get("ecu_dtc")`.

## 8. Proofs

1. **Same behaviour.** There is one build, so "traced equals release" becomes "after equals before". `bun run sil --same reports/before.json` fails if the fingerprint of any run differs. Every run of every scenario must match.
2. **Asking changes nothing.** Host test: two `Sim`s, one asked after every tick, have the same fingerprint after 5 s that contain a stop.
3. **Every decision is taken.** `cli.ts` wraps each run's `script` and collects the 12 bytes before every tick. After a full run it prints `44 of 44 decisions of the firmware taken`, or the names that are missing, and then exits 1. The line is left out with `--only` and for a firmware without the export.
4. **What it says is true of itself.** On ABS-1 run A, for every sample above 3 m/s with an odd `sim.tick` (right after a fast task, and what the recorder keeps), with a tolerance of 0.0001 on slip: `WheelTooSlow` implies believed slip beyond the target, `GripToSpare` implies the opposite, and believed car speed is within 1.0 m/s of `vx` down to 15 km/h, the limit of REF-1.
5. **All four built-in firmwares explain themselves**: `reasons()` is not null after 10 ticks. This catches a stale `builds/defects`.

If the count shows a reason that no scenario takes, that is a rule of the firmware the bench does not test. Add a run with a limit from the rule's own purpose; do not exempt the reason. Two cases can be foreseen:
- `LaunchCalledOff`: third run in TRC-1, `{ grip: WET, in_throttle: 1, in_launch: 1 }`, 4 s, pedal to 0 at 1.5 s, button released at 1.6 s. Check: "creep after a start that was called off" at most 0.05 m, because "A driver who gives up a start must not be pushed into the car in front."
- `StartsAgain`: if TRC-2 run B does not reach it, let run B last 6 s instead of 3. It is the control run, and its limit (sideslip of at least 30 deg) only gets easier to reach.

## 9. Second version

- The picture jumps to the clicked moment (pose of both cars in the ring, about 1.4 MB more per car).
- "What if": change a dial in the panel and replay the same corner from there.
- Texts from the firmware itself through a second optional export, so that a dropped firmware can name its own rules.

## Sources: what the design rests on

- A pixel already maps to a distance with from + ((hover - LEFT) / (width - LEFT - RIGHT)) * WINDOW, and a distance to a time with Trail.timeAt. [src/ui/charts.ts:88; src/ui/trail.ts:41]
- A saved moment is a byte copy of both wasm memories, so it can only be restored into the same build. The session says so itself: a firmware cannot take over the memory of another one. [src/host/sim.ts:117-128; src/ui/session.ts:173]
- The session keeps one moment per simulated second for ten seconds. [src/ui/history.ts:7-8]
- openFirmware demands four exports and only checks that they are present, so a fifth, optional export needs no change there and firmware without it still opens. [src/host/firmware.ts:29-31]
- The fingerprint hashes rig channels only. Reading or writing ECU memory cannot change it. [src/host/sim.ts:138]
- Frames on the bus with the flat-six: WheelSpeeds 500/s, Imu, Driver and Powertrain 200/s each, Dash 20/s, TorqueCmd and BrakeCmd 500/s each, Status 100/s. That is 2220 frames/s, or 55.5 % of 500 kbit/s at the 125 bits a frame the host assumes. A frame has 52 payload bits. [crates/bus/src/lib.rs:22, 94, 115, 147, 183, 209, 280, 308, 341; src/host/bus.ts:74]
- The fast task runs every 2 ms from ECU power-up, the medium task every 5 ms and the slow task every 10 ms. [crates/ecu/src/lib.rs:100-114; crates/ecu/src/cal.rs:8-10]
- mutate.ts replaces exact source texts, each of which must occur exactly once, in abs.rs, vref.rs, wheels.rs, traction.rs, cal.rs, gears.rs, comms.rs, lib.rs, signals.rs, diagnosis.rs, coding.rs, ecu-wasm and bus. [src/bench/mutate.ts:24-203, 205-210]
- Traction control and ABS lose their dial when fewer than three wheels can be believed. Both functions express that as dial 0, so 'off by dial' and 'off by diagnosis' look the same further down. [crates/ecu/src/lib.rs:231-235, 306-307; crates/ecu/src/diagnosis.rs:118-120]
- The torque arbitration folds four limits plus the rev limiter and forgets whose limit won. [crates/ecu/src/torque.rs:31-47; crates/ecu/src/lib.rs:279-285]
- scripts/names.ts already generates TypeScript by matching regular expressions against crates/bus/src/lib.rs, so parsing one more Rust file follows house practice. [scripts/names.ts:16-18]
- The bench command wraps every run of every scenario and sees all logs including fingerprints, but reports/sil.json does not contain the fingerprints. No fingerprint is pinned anywhere in the repository. [src/bench/cli.ts:38-56; src/bench/scenario.ts:80]
- Run.script is called with the Sim before every tick, so a wrapper can sample the firmware without touching Player. [src/bench/scenario.ts:16-17, 66]
- Phase::Cancelled (a launch called off) needs the pedal below 0.2 when the button is released or while the clutch slips. I found no bench scenario that lifts the pedal during a launch; only Rust unit tests cover it. [crates/ecu/src/launch.rs:37-38, 176-184; src/bench/powertrain.ts:12-19]
- All text files are checked out with LF endings on every machine, so a hash over a source file is stable. [.gitattributes]
