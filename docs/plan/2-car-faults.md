# Faults in the car: physics, firmware, bench

Used by milestones 1 and 2 of [PLAN.md](PLAN.md). Tasks, order and checks are there. Where this file and PLAN.md differ, PLAN.md wins.

Rules behind the design:
- Faults live in one struct, `vehicle::Faults`, a public field of `Car` that the rig fills from its parameters before each tick. `CarParams` stays the healthy car. Scaling `CarParams` instead would hide a puncture from the wheel-speed sensors and let the driver model compensate for a bad pad.
- No new channel: every channel word goes into the fingerprint.
- A fault multiplies by (1 - x) or (1 + x), subtracts x, or takes the larger of a pressure and x. It never adds x to a signed value, because -0 + 0 is +0 and the fingerprint sees that bit.
- Failures are a pure function of the ticks since they began, so rewind needs no extra state.
- The damper is a seized one, not a worn one: on this smooth road nobody would find a worn one.

## 1. How a fault enters

```
mystery/faults.ts    Params            vehicle::Faults        Car::step
one failure,   ──►   fault_* numbers ► copied every tick  ──► forces, temperatures, speeds
one part             bus faults, rebootEcu                       │
                                                                 ▼
                                              CAN frames ──► firmware ──► trouble codes
```

The firmware sees a fault only through its frames. No channel is added. Zero everywhere is a healthy car.

**Where the numbers come from.** Values marked *port* come from a rewrite of the formulas of `crates/vehicle` in Python, on flat ground, without ECU, ABS or traction control. They are right for the model's equations, not yet for the finished build. `src/ui/mystery/signs.test.ts` repeats them in the real one. Values marked *assumption* are chosen, not measured or sourced.

## 2. Parameters (`crates/rig/src/tables.rs`)

Scalars, after `fault_ax_bias`; defaults all 0:

| name | unit, range | meaning |
|---|---|---|
| `fault_link_front`, `fault_link_rear` | share, 0..1 | share of the anti-roll bar that is lost; 1 = a drop link is broken |
| `fault_wing` | share, 0..1 | share of the rear downforce that is lost |
| `fault_cylinder` | share, 0..1 | share of its torque one cylinder no longer makes; 1 = it does not fire |
| `fault_clutch` | share, 0..1 | share of the clamping force that is lost |

Per wheel, after `fault_wss`; defaults all 0:

| name | unit, range | meaning |
|---|---|---|
| `fault_drag` | bar, 0..20 | pressure with which the pads still press when the brake is off |
| `fault_leak` | share, 0..1 | share of the brake pressure that does not reach the caliper |
| `fault_pad` | share, 0..1 | share of the friction between pads and disc that is lost |
| `fault_puncture` | share, 0..0.8 | share of the tyre pressure that is lost |
| `fault_perch` | m, 0..0.02 | how far the spring perch has unscrewed |
| `fault_damper` | multiple, -1..9 | extra damping as a multiple of the healthy one; 9 = the rod is bent and binds |
| `fault_toe` | rad, -0.02..0.02 | angle by which a bent link turns the wheel to the right |

`fault_wss` gets a fifth value: **4 = loose**, as 3 (erratic), but only while the wheel moves up or down faster than 0.05 m/s.

## 3. Physics (`crates/vehicle`)

New file `faults.rs`:

```rust
//! What is broken. Zero everywhere is a healthy car, and then every formula gives what it gave before, to the last bit:
//! a fault only multiplies by 1 - 0 or 1 + 0, subtracts 0, or takes the larger of a pressure and 0. It never adds 0,
//! because -0 + 0 is +0.

/// Share of a tyre's stiffness that its air provides; the carcass does the rest.
const AIR: f64 = 0.8;
/// Without air a tyre rolls on a radius smaller by this share, has this much less grip and flexes this much more.
const SHRINK: f64 = 0.015;
const GRIP: f64 = 0.25;
const FLEX: f64 = 2.0;
/// The rear wing's share of the drag.
const WING_DRAG: f64 = 0.25;

#[derive(Clone, Copy, Debug, Default)]
pub struct Faults {
    pub drag: [f64; 4],
    pub leak: [f64; 4],
    pub pad: [f64; 4],
    pub puncture: [f64; 4],
    pub perch: [f64; 4],
    pub damper: [f64; 4],
    pub toe: [f64; 4],
    /// Front and rear.
    pub roll_bar: [f64; 2],
    pub wing: f64,
    pub cylinder: f64,
    pub clutch: f64,
}

impl Faults {
    /// Torque with which the pads hold a disc, N m.
    pub(crate) fn brake_torque(&self, wheel: usize, gain: f64, bar: f64) -> f64 {
        gain * (1.0 - self.pad[wheel]) * bar.max(self.drag[wheel])
    }
    pub(crate) fn firmness(&self, wheel: usize) -> f64 { 1.0 - AIR * self.puncture[wheel] }
    pub(crate) fn rolling_radius(&self, wheel: usize, nominal: f64) -> f64 {
        nominal * (1.0 - SHRINK * self.puncture[wheel])
    }
    pub(crate) fn tyre_grip(&self, wheel: usize) -> f64 { 1.0 - GRIP * self.puncture[wheel] }
    pub(crate) fn flexing(&self, wheel: usize) -> f64 { 1.0 + FLEX * self.puncture[wheel] }
    pub(crate) fn drag_share(&self) -> f64 { 1.0 - WING_DRAG * self.wing }
}
```

`Car` gets `pub faults: Faults` (default in `Car::new`) and a private `cycle: f64`, the position in one turn of the camshaft, 0..1. `Engine` gets `pub cylinders: f64`: 6, 6, 8, 10, 12, 6, 4 in the order of `ENGINES`.

Every edit:

| file, place | now | becomes |
|---|---|---|
| `body.rs`, `suspension`, spring | `p.wheel_rate[wheel] * travel` | `p.wheel_rate[wheel] * (travel - self.faults.perch[wheel])` |
| same, damper | `p.damping[wheel] * if rate > 0.0 { BUMP } else { REBOUND }` | the same `* (1.0 + self.faults.damper[wheel])` |
| same, roll bar | `p.anti_roll_bar[wheel / 2] * (travel - other_side)` | `p.anti_roll_bar[wheel / 2] * (1.0 - self.faults.roll_bar[wheel / 2]) * (travel - other_side)` |
| `body.rs`, `move_body`, drag | `-0.5 * AIR_DENSITY * p.drag_area * speed` | `-0.5 * AIR_DENSITY * p.drag_area * self.faults.drag_share() * speed` |
| same, downforce | `0.5 * AIR_DENSITY * area * speed * speed` | the same `* (1.0 - [0.0, self.faults.wing][axle])` |
| `lib.rs`, `step` | `let steer = if i < 2 { steer } else { 0.0 };` | plus the line `let steer = steer - self.faults.toe[i];` |
| `tyre.rs`, `touch_ground`, load | `(p.static_load(wheel) + p.tyre_stiffness[wheel] * squash).max(0.0)` | `((…) * self.faults.firmness(wheel)).max(0.0)` |
| same, rolling torque | `ground.drag * load * p.radius[wheel]` | the same `* self.faults.flexing(wheel)` |
| `tyre.rs`, `push`, rim | `row.omega * p.radius[wheel]` | `row.omega * self.faults.rolling_radius(wheel, p.radius[wheel])` |
| same, friction | `sensitivity * ground.mu * warmth(…)` | the same `* self.faults.tyre_grip(wheel)` |
| same, flexing power | `FLEXING * load * velocity[0].abs()` | the same `* self.faults.flexing(wheel)` |
| `driveline.rs`, `turn_wheels`, `road` | `-wheels[i].fx * p.radius[i]` | `-wheels[i].fx * faults.rolling_radius(i, p.radius[i])` |
| same, `rub` | `p.brake_gain[i] * wheels[i].bar + …` | `faults.brake_torque(i, p.brake_gain[i], wheels[i].bar) + …` |
| `driveline.rs`, `press_calipers` | uses `pressure[i]` | `let target = pressure[i] * (1.0 - self.faults.leak[i]);` and uses `target` |
| same, disc heat | `brake_gain[i] * wheel.bar * wheel.omega.abs()` | `self.faults.brake_torque(i, self.params.brake_gain[i], wheel.bar) * wheel.omega.abs()` |
| `driveline.rs`, `run_engine`, burning | `self.manifold * (1.0 - controls.ign_cut) * charge` | the same `* firing`, see below |
| `driveline.rs`, `clutch_torque` | `p.clutch_capacity * engagement` | the same `* (1.0 - self.faults.clutch)` |

```rust
// Each cylinder fires once in a turn of the camshaft. The bad one has the first slot; which one it is the car cannot tell.
self.cycle = (self.cycle + dt * self.engine_speed / (2.0 * TAU)).fract();
let firing = if self.cycle * engine.cylinders < 1.0 { 1.0 - self.faults.cylinder } else { 1.0 };
```

Notes on the physics:
- `bar` stays the hydraulic pressure. With a dragging caliper it reads 0 while the disc heats, as on a real car.
- A soft tyre: scaling the whole load by `firmness` is the same as a spring of stiffness k q that also sinks by F0 / k · (1/q - 1). At half pressure q = 0.6 and a front tyre sinks 6.9 mm. A rolling tyre's radius falls by about a third of that, 2.3 mm of 340 or 0.7 %; `SHRINK` gives 0.75 %. The one-third rule, `AIR`, `GRIP` and `FLEX` are *assumptions*.
- `WING_DRAG` 0.25 is an *assumption*.
- Seized damper: dt · c / m = 0.65 front, 0.69 rear at 9 times extra damping. Below 1 the explicit step does not overshoot.

**Rig.** In `rig/src/lib.rs`, a function `faults(p: &Params) -> Faults` that copies the fields, and `self.car.faults = faults(p);` in `Rig::step` directly before the loop over `STEPS`. `Car::place` may forget the faults: the next tick writes them again, so a car put back by the marshals is still broken. Nothing allocates.

**Loose sensor.** `WheelSpeedSensor` gets `travel: f64`, the wheel's travel at the last reading. `send` takes `car.wheels[i].travel`:

```rust
/// A loose sensor loses its tooth when the wheel moves further than this between two readings, m: 0.05 m/s.
const SHAKEN: f64 = 0.0001;
let shaken = (travel - self.travel).abs() > SHAKEN;
self.travel = travel;
self.sent = match fault as u8 {
    1 => 0.0,
    2 => self.sent,
    3 => reading * 2.0 * noise.uniform(),
    4 if shaken => reading * 2.0 * noise.uniform(),
    _ => reading,
};
```

A healthy sensor draws no random number, as today, so the noise of all other sensors is unchanged.

## 4. Why the fingerprint stays

1. The hash covers channels only, and none is added, renamed or reordered.
2. With all faults 0, each changed term is x · (1 - 0), x · (1 + 0), x - 0 or max(bar, 0) with bar never negative. All return x exactly, for every x including -0. The constants are multiplied by 0 first: 1 - 0.8 · 0 is 1.
3. The factors stand at the end of a product or directly after the coefficient they scale, so the order of the other operations does not change. Rust does not reorder or fuse floating-point operations for wasm.
4. `cycle` is new state that only `firing` reads, and `firing` is 1 for a healthy engine.
5. The noise sequence is unchanged.
6. The two new diagnoses of milestone 2 write only trouble-code bits. They stay 0 in every healthy run, and `mode` ignores them.

`bun run sil --same reports/before.json` (task WY-1) compares every run of every scenario with the state before the first edit. That includes the six coded engines and the runs with the old faults: **every line must be identical**.

## 5. Firmware: two new diagnoses (milestone 2)

Codes in `crates/bus/src/lib.rs`: `MISFIRE = 1 << 13`, `CLUTCH_SLIPS = 1 << 14`. Bit 15 stays free. Both join `HARMLESS` in `diagnosis::mode`.

Words in `src/ui/words.ts`: "One cylinder does not fire", "The clutch slips".

### 5.1 MISFIRE (`crates/ecu/src/misfire.rs`, new)

A dead cylinder slows the crankshaft once in two turns. The detector multiplies the bend of the engine-speed curve by a square wave that runs with the camshaft, and by the same wave a quarter turn later. Kerbs, bumps and gear changes have another rhythm and average out.

```rust
pub struct Misfire {
    /// The two readings before this one, older first.
    last: [f32; 2],
    readings: u32,
    /// Position in one turn of the camshaft, 0..1.
    phase: f32,
    sums: [f32; 2],
    /// Latched: a cylinder that fires again still needs a mechanic.
    pub found: bool,
}

/// On every medium task. `rpm` is a new reading while the engine pulls through a closed clutch and nothing cuts the ignition.
pub fn update(&mut self, rpm: Option<f32>) {
    let Some(rpm) = rpm else {
        *self = Self { found: self.found, ..Self::new() };
        return;
    };
    let [before, last] = self.last;
    self.last = [last, rpm];
    self.readings += 1;
    if self.readings <= cal::MISFIRE_SETTLE {
        return;
    }
    self.phase += rpm * cal::MEDIUM_S / 120.0;
    if self.phase >= 1.0 {
        self.phase -= 1.0;
    }
    let bend = rpm - 2.0 * last + before;
    self.sums[0] += if self.phase < 0.5 { bend } else { -bend };
    self.sums[1] += if (0.25..0.75).contains(&self.phase) { bend } else { -bend };
    if self.readings == cal::MISFIRE_SETTLE + cal::MISFIRE_WINDOW {
        let ripple = (self.sums[0].abs() + self.sums[1].abs()) / cal::MISFIRE_WINDOW as f32;
        self.found |= ripple > cal::MISFIRE_RIPPLE_RPM;
        (self.sums, self.readings) = ([0.0; 2], cal::MISFIRE_SETTLE);
    }
}
```

`Diagnosis` owns it. It is fed at the start of `Ecu::check_engine`: gear engaged as commanded, not shifting, clutch exactly 1, brake below 2 bar, `self.torque.ign_cut == 0.0`, `self.torque.throttle > MISFIRE_MIN_PLATE`. The reading comes from `self.rx.powertrain.take_new()`, so a lost frame resets the detector instead of faking a jump.

| constant in `cal.rs` | value | reason |
|---|---|---|
| `MISFIRE_SETTLE` | 20 readings, 100 ms | a gear change still rings |
| `MISFIRE_WINDOW` | 200 readings, 1 s | about 60 to 130 crank turns |
| `MISFIRE_RIPPLE_RPM` | 3 rpm | see the table |
| `MISFIRE_MIN_PLATE` | 0.5 | below half throttle a cylinder is worth too little |

*Port*, ripple in rpm:

| | healthy | healthy, on a kerb all the time | one cylinder dead |
|---|---|---|---|
| flat-six, 2nd to 6th | 0.2 | 0.3 | 24.8 to 50.5 |
| V6 | 0.1 | 1.1 | 25.4 to 62.0 |
| V10 | 0.1 | 0.3 | 11.8 to 17.5 |
| V12 | 0.1 | 0.5 | 6.7 (6th) to 14.1 |
| inline-four | 0.2 | 0.2 | 11.6 to 32.1 |

The limit is 2.7 times the worst healthy case and less than half of the weakest real one. A cylinder that died in the middle of a window was found within 1.11 s and 130 crank turns.

### 5.2 CLUTCH_SLIPS (`diagnosis.rs`, `check_ratio`)

An engine is not changed on the road. If engine and wheels have once turned at the right ratio, a later mismatch cannot be the coding: it is the clutch.

```rust
let right = matching.is_some_and(|matching| matching > cal::RATIO_CHECK_MIN_RPM) && !off;
self.right_ratio_ms = lasting(self.right_ratio_ms, right, cal::MEDIUM_MS);
self.ratio_proven |= self.right_ratio_ms >= cal::WRONG_RATIO_MS;
self.wrong_ratio_ms = lasting(self.wrong_ratio_ms, off, cal::MEDIUM_MS);
let late = self.wrong_ratio_ms >= cal::WRONG_RATIO_MS;
self.wrong_ratio |= late && !self.ratio_proven;
self.clutch_slips |= late && self.ratio_proven;
```

False alarms: the condition is the one that has run in all 33 scenarios without one; only the name of the code changes. A missing coding is never taken for a clutch, because the nearest other engine is 8.9 % off (V10: final drive 3.69 against 4.05) and the tolerance is 5 %. Limit of the method: a clutch that slips from the very first metre is still reported as WRONG_ENGINE.

### 5.3 What the firmware cannot know

- **Damper, spring, roll bar, wing:** no signal. It gets no travel, no wheel load and no vertical acceleration. A travel message only for a warning light is not worth it.
- **Bent links:** steering against yaw rate would show them, as stability systems do, but this is the best failure to find by hand.
- **Boost leak:** it measures boost but is never told how much to expect, and the coding message has 2 bits left.
- **Brake leak and glazed pads:** no pressure sensor at the caliper is on the bus.

## 6. The catalogue

The ids below are the physicist's names; the game's names and texts are in [1-mystery-fault.md](1-mystery-fault.md), section 4. "Shows" names the channel. Numbers are *port* values unless another source is named. ABS and traction control will change some of the limit-handling numbers.

### Brakes and wheels (each can sit at any of the four wheels)

| id | part (system, name) | cause | enters as | driver feels | shows | code |
|---|---|---|---|---|---|---|
| `caliper-drags` | brakes, **"Piston seal"** | heat has hardened the seal; it no longer pulls the piston back | `fault_drag` 6 bar front, 10 bar rear | front: pulls to that side, 1.4 mrad of steering to hold it; 1.4 m/s slower after 3 s in fifth. Rear: only slower, the differential hides the pull | `disc_temp` of that wheel gains 37 K (front) or 47 K (rear) on its partner in 5 s at 60 m/s while `bar` is 0; the disc glows in the race view | none |
| `caliper-leaks` | brakes, **"Copper sealing washer"** | a washer used twice does not seal; fluid escapes under pressure | `fault_leak` 0.5 | pulls to the other side on the brakes; half pedal from 55 to 20 m/s takes 2.78 s instead of 2.27 s | `bar` 27 against 55 on the partner | none |
| `pads-glazed` | brakes, **"Front brake pad"** or **"Rear brake pad"** | overheated once, the surface has turned to glass | `fault_pad` 0.5 | the same as a leak | `bar` equal, that disc cooler: +42 K against +67 K in one stop; `fx` half | none |
| `puncture` | wheels, **"Valve core"** | the core does not close and air escapes slowly | `fault_puncture` 0.5, growing over 25 s | less grip in the bends that load it: 1.57 instead of 1.65 g at 30 m/s; that wheel locks first | `omega` +0.71 % against its partner; `travel` 2.2 mm less | none |
| `perch-loose` | suspension, **"Spring perch and lock ring"** | the lock ring came loose and the perch has turned down six turns | `fault_perch` 0.012, growing over 15 s | 1.60 g one way, 1.70 g the other; that front wheel locks first | `travel` 5.0 mm more than its partner on a straight, always | none |
| `damper-seized` | suspension, **"Damper rod"** | bent on a kerb; it binds in the gland | `fault_damper` 9 | kerbs throw the car; at 40 m/s the wheel leaves the ground; the car rocks across a corner when the brakes bite | `travel` 6.6 mm behind its partner in the first 0.3 s of braking, then level; on a kerb it moves 3.7 mm instead of 14.6 | none |
| `sensor-loose` | brakes, **"Sensor bolt"** | the bolt has worked loose; the gap to the teeth changes when the wheel shakes | `fault_wss` 4 | ABS light and code come and go | nonsense while the wheel moves faster than 0.05 m/s: about 0.2 s after a full pedal, on kerbs, in gear changes | WHEEL_xx, gone after about 1 s of smooth road |
| `sensor-dead` | brakes, **"Wheel speed sensor"** | its cable is broken inside | `fault_wss` 1 | almost nothing; the light is on | reads exactly 0 | WHEEL_xx, all the time |

### Axles and wing

| id | part | cause | enters as | driver feels | shows | code |
|---|---|---|---|---|---|---|
| `link-front`, `link-rear` | suspension, **"Drop link"** | a rod end has pulled out, so the bar does nothing | `fault_link_front` or `_rear` 1 | front: more lean, the tail gets loose (rear tyres at 0.90 of their peak slip at the limit instead of 0.56). Rear: pushes wide, 1.59 instead of 1.65 g | left-right difference of `travel` in a 100 m bend at 35 m/s, front / rear: healthy 14.6 / 15.4 mm; front broken 21.0 / 17.4; rear broken 16.8 / 20.8 | none |
| `tie-rod-bent` (left, right) | suspension, **"Tie rod"** | a touch with the wall | `fault_toe_fl` -0.006 or `fault_toe_fr` +0.006 (0.34 deg, toe-out) | the steering wheel is off centre; hands off, the car curves with about 0.23 g **towards** the side of the bent rod | `steer` 3.0 mrad on a straight, `beta` 0 | none |
| `toe-link-bent` (left, right) | suspension, **"Toe link"** | bent on a kerb | `fault_toe_rl` -0.006 or `fault_toe_rr` +0.006 | off centre too, and the car runs slightly sideways; hands off, it curves **away** from the side of the bent link | `steer` 3.0 mrad **and** `beta` 3.0 mrad | none |
| `wing-loose` | body, **"Wing angle bolt"** | the rear bolt is gone and the wing has swung flat | `fault_wing` 0.5 | tail steps out in fast bends (60 m/s: rear first at 2.06 g, healthy pushes wide at 2.11); nothing at 30 m/s; faster on straights | rear `travel` at 60 m/s 6.5 instead of 12.2 mm | none |

**Why left and right are mirrored.** In the teardown both arms sit behind the axle (`ARM` in suspension.ts, x = -0.13). A bent rod is shorter, so it pulls the back of the wheel inwards and the wheel points outwards. A front wheel turned to the left pulls the car to the left. A *rear* wheel turned to the left pushes the tail to the left, so the car curves to the right. A linear single-track calculation with the values of params.rs gives, 4 s after the hands come off at 50 m/s: left tie rod 17 m to the left, right tie rod 17 m to the right, left toe link 17 m to the right, right toe link 17 m to the left; steering offset 3.0 mrad in all four, drift 0 for the tie rods and 3.0 mrad for the toe links. A fuller port with driver and suspension gives the same directions and 13.5 to 15.4 m. The designers had given both sides the same sign, and left and right could then not be told apart.

The two ends of one bar cannot be told apart by driving: a bar with one broken link does nothing. **Accept either side of the right axle.**

### Engine and electrics

| id | part | cause | enters as | driver feels | shows | code |
|---|---|---|---|---|---|---|
| `coil-dead` | engine, **"Ignition coil"** | its winding has burnt through | `fault_cylinder` 1 | rough and weak: -18 % torque in the flat-six, -9 % in the V12, -28 % in the inline-four | `engine_torque` mean 388 instead of 476 N m in third | none in milestone 1; from milestone 2 MISFIRE after 1 to 1.2 s of steady pull |
| `clutch-weak` | engine, **"Diaphragm spring"** | cooked in bad starts, it has lost its force | `fault_clutch` 0.55 (leaves about 84 % of peak torque) | revs shoot up, the car does not | flat-six in third: 8530 rpm while the wheels ask for 6464 | CLUTCH_SLIPS. Joins the game in milestone 2: until then the firmware blames the engine coding |
| `throttle-stuck` | engine, **"Throttle shaft"** | grit in its bearing; it jams where it is | `fault_plate` 1 (exists) | engine works like a switch: full, or cut on lifting | `plate` stays up when `throttle` falls | THROTTLE_STUCK while lifted, limp |
| `engine-connector` | electronics, **"Engine connector"** | the red ring never clicked; the contacts bounce | bus: drop Powertrain, rate 0.8 | half power, no gear changes | `plate` capped at 0.5; the frame flickers in the CAN trace | LOST_POWERTRAIN |
| `voltage-regulator` | engine, **"Voltage regulator"** | a worn brush lets the voltage collapse | `rebootEcu(300)` every 7 s | the engine cuts out for about 0.35 s, again and again (PWR-1 measured 49 ms from the return of power to 200 N m); no ABS meanwhile | `ecu_alive` 0 for about 0.28 s | none, each restart wipes the memory |

`throttle-stuck` must jam while `plate` > 0.9: `act: (sim) => sim.set("fault_plate", Number(sim.get("plate") > 0.9))`. Once jammed there it stays there by itself. Jammed shut it only looks like a dead engine, and the firmware sets no code, because `check_plate` looks only for a plate that is too far open.

### Look-alikes, and the one observation that separates them

| these feel alike | look at | result |
|---|---|---|
| leak / glazed pads | brake pressure left and right | unequal: leak. Equal: pads |
| puncture / loose perch | travel on a straight against the other side | less: tyre. More: perch |
| puncture / dragging caliper | disc temperature with the brakes off | one disc hot: caliper. Both alike: tyre |
| loose perch / seized damper | the same travel after 1 s of braking | the difference stays: perch. It has gone: damper |
| tie rod / toe link | `beta` on the straight | 0: tie rod. Not 0: toe link |
| bent link / dragging caliper | hands off, brakes cold | disc cool: link. Hot: caliper |
| front drop link / wing | a slow bend | loose there too: link. Only fast: wing |
| front / rear drop link | which axle leans more | that axle |
| dead coil / dragging caliper | disc temperature with the brakes off | one disc hot: caliper. All alike: coil |
| left / right bent rod | which way the car goes with the hands off | tie rod: towards the bent side. Toe link: away from it |
| loose / dead sensor | the code on a smooth straight | gone: bolt. Still there: sensor |
| connector / regulator | do the codes stay | yes: connector. None at all: regulator |

Most of these set no trouble code. The ECU names the part outright only for the wheel-speed sensors, the throttle and the engine connector, and from milestone 2 for the coil and the clutch. That is what makes it a mystery and not a lookup, and why reading the codes costs workshop time.

The brake balance bar joins the list without new physics: `brake_bias` 0.80 instead of 0.57 leaves the rear brakes 25 % of the front pressure instead of 75 %.

### Considered and dropped

| candidate | why not |
|---|---|
| worn damper | barely visible on this smooth road, see the rules at the top |
| dead injector | the same as a dead coil in this model |
| blocked radiator | needs a water temperature, a channel (new fingerprint), a message and a derating, for a failure that shows itself as one number rising |
| accelerometer offset | the firmware learns it; the driver notices nothing |
| second pedal sensor | the engine is dead until the pedal is released, then again at once: not drivable, and the code names the part |
| cracked disc, clogged air filter, splitter, open differential | good second-version material, one line of physics each; the present list covers the same skills |
| split charge hose | only turbo engines have one, and every case runs on the flat-six |
| a code for front wheels that roll at different speeds | its margin was 1.15, and it would say only that one of two wheels has one of two faults |

## 7. Where the catalogue lives

In one file, `src/ui/mystery/faults.ts`, with physics and texts side by side: [1-mystery-fault.md](1-mystery-fault.md), section 4. The bench uses the raw parameters. Do not use the Break sheet on the same car: its `apply()` overwrites `sim.bus.faults`.

## 8. Bench

Four new scenarios: BRK-1 and WSS-4 in milestone 1, MIS-1 and CLU-1 in milestone 2. BRK-1, MIS-1 and CLU-1 go into a new file `src/bench/mechanical.ts`, WSS-4 beside WSS-3 in `faults.ts`. Every run without a `fault` also gets the usual check for zero codes.

| id, requirement | runs | pass when | because |
|---|---|---|---|
| MIS-1 Finds a cylinder that does not fire | pad, `NO_PADDLES` (the gear stays), full throttle, `fault_cylinder` 1 at 0.5 s. A flat-six from 33 m/s, 3 s; B V12 from 62 m/s (sixth), 4 s; C inline-four from 38 m/s, 3 s; D healthy V6 from 33 m/s, 3 s | A, B, C: at most 200 crank turns from the failure to MISFIRE; `ecu_mode` 0; mean torque after / before at most 0.95 (control) | California's OBD rule judges misfire that destroys a catalyst in steps of 200 crank turns. B has the weakest signal: one of twelve, in the longest gear. Reported, not acted on: the driver needs the power that is left |
| CLU-1 Tells a slipping clutch from a strange engine | pad, `NO_PADDLES` (the gear stays), full throttle from 33 m/s, failure at 1 s, 4 s. A flat-six `fault_clutch` 0.55; B V6 0.33 | CLUTCH_SLIPS within 500 ms; WRONG_ENGINE never; rpm at most redline - 250; A: mean rpm of the last second at least redline - 1500 | 0.1 s until the slip passes 5 %, 250 ms of patience, 10 ms to report. The limiter closes 300 below the redline, plus 50 as in REV-2. An ECU that blames the engine holds it at 6500, 2800 below this redline, and sends the mechanic to the wrong end of the car |
| WSS-4 Copes with a loose wheel-speed sensor | 200 km/h stop. A `fault_wss_fl` 4 from 1 s; B healthy | WHEEL_FL within 150 ms of the pedal and not before; lock at most 100 ms; distance at most 1.25 x healthy | the sensor fails when the car dives, the moment ABS needs it. Limits as WSS-3. 1.25 x healthy is our own and stricter than the rule: R13-H Annex 6, 4.2 asks for 80 % of the prescribed braking, 5.15 m/s², after one electrical failure |
| BRK-1 ABS copes with a brake that is not what it was | 200 km/h stops. A `fault_pad_fl` 0.5; B `fault_leak_fl` 0.5; C `fault_drag_rl` 10, grip 0.6; D healthy; E healthy, grip 0.6 | each: lock at most 100 ms, heading at most 15 deg; A, B distance at most 1.2 x D; C at most 1.2 x E | a front wheel does about a third of the braking; half of it lost costs a sixth, 1 / (1 - 1/6) = 1.2. The ABS law works out what the road holds from the pressure it believes is there, and here that is wrong |

If a new scenario fails, find out whether the firmware, the rig or the limit is wrong. Do not move the limit.

**Planted defects** (milestone 2), 24 become 26, and one existing entry changes:

| defect | file | original → defective | suspect |
|---|---|---|---|
| engine that turns at the wrong ratio not noticed (exists) | `ecu/src/diagnosis.rs` | `self.wrong_ratio \|= late && !self.ratio_proven;` → nothing | ENG-4 |
| slipping clutch blamed on the engine | `ecu/src/diagnosis.rs` | `late && !self.ratio_proven;` → `late;` | CLU-1 |
| misfire limit set for a six-cylinder engine | `ecu/src/cal.rs` | `MISFIRE_RIPPLE_RPM: f32 = 3.0;` → `MISFIRE_RIPPLE_RPM: f32 = 20.0;` | MIS-1 |

The limit defect is caught by run B: the V12 reaches at most 14 rpm with a dead cylinder, the flat-six at least 24. Do not drop run B. (A defect in the rhythm itself was tried in a second port of the driveline and would have survived at 64 m/s.)

## 9. Second version

Hard mode (values times 0.6), two failures at once, then a cracked disc that judders, an open differential, a splitter that sags, a clogged air filter. Each is one term in `vehicle` and one catalogue entry.

## Sources: what the design rests on

- The fingerprint hashes every word of every channel at every tick, so adding any channel changes the fingerprint of every run. Parameters are not hashed. [src/host/sim.ts, Sim.step and Sim.fingerprint (hash over this.words)]
- Sim.save copies the whole memory of both modules, parameters included, and Bus.save copies the bus fault list. New state inside the rig or the firmware is therefore saved without extra work. [src/host/sim.ts, Sim.save / memories(); src/host/bus.ts, Bus.save]
- Existing hooks: fault_pedal_b, fault_plate, fault_ax_bias, fault_wss per wheel (0 to 3), bus faults drop / corrupt / freeze / delay, rebootEcu(ms). [crates/rig/src/tables.rs:75-84; src/host/bus.ts BusFault; src/host/sim.ts rebootEcu]
- The wheel-speed sensor converts to m/s with car.params.radius. A puncture that changed CarParams.radius would hide itself from the firmware. [crates/rig/src/sensors.rs:169-172]
- The driver model reads car.params.brake_gain[0] to choose its pedal. A pad fault written into CarParams would make it compensate for the front left wheel only. [crates/rig/src/driver.rs:162-172]
- A slipping clutch is reported today as WRONG_ENGINE: engine and rear wheels more than 5 % off the ratio for 250 ms with the clutch commanded closed latches the code and caps the rev limit at 6500 rpm. Only an accepted coding clears it, and the flat-six never sends one. [crates/ecu/src/diagnosis.rs:100-107; crates/ecu/src/lib.rs:174-188; crates/ecu/src/cal.rs:234-238]
- The flat-six driver shifts up only above 8300 rpm (8800 before a braking point), so with that false code it never leaves the gear it is in. [crates/rig/src/driver.rs:88 and 393-401]
- Trouble codes are a u16 with bits 0 to 12 used, so three are free. Status has 8 more unused payload bits, but the type and scripts/names.ts expect u16 = 1 << n. [crates/bus/src/lib.rs:339-378; scripts/names.ts (regex for troubles)]
- The Powertrain frame comes every 5 ms with engine speed to 1 rpm, plate and boost. The Imu frame carries ax, ay and yaw rate only: no vertical acceleration and no suspension travel, so nothing about a damper reaches the firmware. [crates/bus/src/lib.rs:105-128 and 170-198]
- The engine model is continuous: no crank angle, no single cylinders. The Engine table has no cylinder count. [crates/vehicle/src/driveline.rs:135-159; crates/vehicle/src/engine.rs:8-23]
- The differential holds the rear wheels together with 80 N m plus 35 % of the axle torque (20 % on overrun), so two different rear wheels are hidden from the wheel speeds most of the time. [crates/vehicle/src/driveline.rs:24-28 and 185-190]
- Every healthy bench run is checked for zero trouble codes, so each new diagnosis is tested for false alarms by the whole bench at once. [src/bench/runs.ts:119-131, staysHealthy]
- mutate replaces exact text that must occur once. The defect 'engine that turns at the wrong ratio not noticed' matches the very line that task 2.1 changes. [src/bench/mutate.ts, DEFECTS (last entry) and plant()]
- The asphalt is perfectly smooth. Only kerbs (40 mm high over 1.2 m, 5 mm ripple every 0.3 m) and grass move the wheels. [crates/track/src/lib.rs:72-82 and 219-260]
- All 18 culprit parts exist by name in the teardown sources: Piston seal, Copper sealing washer, Front / Rear brake pad, Sensor bolt, Wheel speed sensor (brakes.ts); Valve core (wheels.ts); Spring perch and lock ring, Damper rod, Drop link, Tie rod, Toe link (suspension.ts); Wing angle bolt (panels.ts); Ignition coil (top-end.ts); Charge hose, Throttle shaft (breathing.ts); Diaphragm spring, Voltage regulator (accessories.ts); Engine connector (services.ts). [src/ui/teardown/*.ts, the name strings of the part lists]
- Names are not unique: 'Sensor bolt' is in the brakes and in the engine, 'Friction plate' in the clutch and in the differential. A part must be addressed by system id plus name. [src/ui/teardown/brakes.ts and top-end.ts; accessories.ts and driveline.ts]
- When this was read, car.ts listed only the engine: FIXED was empty and accessories() was not joined yet. Suspension, brakes, wheels, body and electronics existed as files but were not in the car. [src/ui/teardown/car.ts, FIXED and FITTED; src/ui/teardown/engine.ts, comment on accessories]
- Per-wheel parts are listed FL, FR, RL, RR, and the car's axes are x to the front and y to the left, so the sign of a copy's position says which corner it belongs to. [CORNERS in src/ui/teardown/wheels.ts and suspension.ts; CAR in part.ts; AXLES in src/ui/scene/body.ts]
- California's OBD II rule has misfire that would damage the catalyst evaluated in steps of 200 crankshaft revolutions, and lists rough road among the monitoring conditions. [https://ww2.arb.ca.gov/sites/default/files/barcu/regact/obdii06/fro_19682.pdf]
