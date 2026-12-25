# Specification of Brakepoint

Real ECU firmware drives a simulated GT3-class race car. The firmware is a compiled binary that only
ever sees CAN frames. The bench proves it meets its requirements; the pit wall lets you watch two
builds race each other.

## 1. Boundary

Two WebAssembly modules with separate memories. The host moves CAN frames between them and nothing
else crosses.

```
            CAN frames                      CAN frames
 rig.wasm ─────────────► host virtual bus ─────────────► ecu.wasm
 car, circuit, driver,   drop, corrupt,                  firmware under test
 sensors, actuators  ◄── freeze, delay ◄──────────────   (swap the file, race the build)
```

One instance pair = one car. Cars do not collide.

**Tick order**, 1 ms: (1) every frame due now is delivered to both modules, lowest id first; (2) `ecu_tick()`;
(3) `rig_step()`. A frame sent during tick k arrives at k + 1, plus any injected delay. Frames and tasks with
period p run at ticks 0, p, 2p, ...

Both modules import `env.can_tx(id: u32, lo: u32, hi: u32)`, the low and high words of `Frame::data`.

`ecu.wasm` exports, the whole ABI a third-party firmware must provide:

| export | meaning |
|---|---|
| `ecu_version() -> u32` | `major << 16 \| minor << 8 \| patch` |
| `ecu_init()` | power-on reset; must clear every bit of state |
| `ecu_can_rx(id, lo, hi)` | CAN receive interrupt |
| `ecu_tick()` | 1 ms timer interrupt |
| `ecu_reasons() -> *const Reasons` | optional: a table that says why the last tick did what it did (section 5) |

`rig.wasm` exports (`crates/rig/src/abi.rs`): `rig_init`, `rig_step`, `rig_can_rx`, `rig_params`, `rig_channels`,
`rig_names(t)`, `rig_names_len(t)` (t = 0 params, 1 channels, 2 track fields), `rig_track`, `rig_track_nodes`.
The two tables are statics that never move. `rig_init` reads `Params` and never writes them; it may allocate.
`rig_step` must not allocate.

Track fields: `s x y z heading kappa bank left right kerb_left kerb_right gravel_left gravel_right line_n line_v line_limit`.
`left`/`right` are half-widths to the white lines; kerb and gravel are widths beyond them, 0 where there is none;
`line_n` is the racing line's offset, `line_v` its speed at `drv_push = 1`, `line_limit` the speed the tyres alone allow.
On the pad no circuit is built and there are no nodes.

## 2. Conventions

SI units, radians, bar for pressure. World x east, y north, z up. Body x forward, y left, z up. Left turns, left
offsets and left yaw are positive. Wheels are FL, FR, RL, RR = 0..3. g = 9.81 m/s², air 1.2 kg/m³. `f64` in the
simulated world, `f32` in the firmware. Same seed, same inputs: bit-identical run, in bun and in every browser.
No wall clock, no `Math.random`, no iteration over unordered maps.

`crates/bus/src/lib.rs` (messages, trouble codes), `crates/rig/src/tables.rs` (parameters, channels), `src/host/`
and `src/bench/scenario.ts` are contracts: read them, do not change them without saying so in your report.

## 3. `vehicle`: the car

```rust
pub struct CarParams { pub mass: f64, pub radius: [f64; 4], pub gear_ratios: [f64; 6], pub engine: &'static Engine,
    pub drag_area: f64, pub downforce_area: [f64; 2], /* the rest of the table, same style */ }   // Default = the table below
impl CarParams { /// Greatest drive force at the contact patches at this speed, best gear, N.
    pub fn drive_force(&self, speed: f64) -> f64; }
pub struct Controls { pub steer: f64, pub throttle: f64, pub ign_cut: f64, pub clutch: f64, pub gear: usize, pub pressure: [f64; 4] }
pub struct Ground { pub z: f64, pub normal: [f64; 3], pub mu: f64, pub drag: f64, pub surface: u8 }
pub trait Terrain { fn ground(&mut self, wheel: usize, x: f64, y: f64) -> Ground; }
/// Same names, units and signs as the per-wheel rows of `Channels`.
pub struct Wheel { pub omega, slip, alpha, fx, fy, fz, sat, f_max, tyre_temp, disc_temp, bar, travel, mu: f64, pub surface: u8 }
pub struct Car {
    pub params: CarParams,
    pub position: [f64; 3],        // centre of gravity, world
    pub velocity: [f64; 3],        // world
    pub attitude: [f64; 4],        // unit quaternion w x y z, body to world
    pub rates: [f64; 3],           // body
    pub specific_force: [f64; 3],  // body, mean over the last step; z is +9.81 at rest
    pub wheels: [Wheel; 4],
    pub engine_speed: f64,         // rad/s
    pub engine_torque: f64,
    pub plate: f64,
    pub boost: f64,                // bar above the atmosphere
    pub gear: usize,               // engaged, 0 while shifting
    // everything else is private
}
impl Car {
    pub fn new(params: CarParams) -> Self;
    /// Settled at static ride height, wheels rolling, engine matched to the gear, tyres at `tyre_temp`, discs at 400 degC.
    pub fn place(&mut self, x: f64, y: f64, yaw: f64, speed: f64, gear: usize, tyre_temp: f64, terrain: &mut impl Terrain);
    pub fn step(&mut self, dt: f64, controls: &Controls, terrain: &mut impl Terrain);
}
```

`rig` calls `step` four times per tick (dt = 0.25 ms). Semi-implicit Euler is enough: halving dt changes a stop from
200 km/h by 0.002 %.

**14 degrees of freedom**: rigid sprung body (6), four hubs moving along body z (4), four wheel spins (4), plus engine
speed, tyre slip states, caliper pressures and temperatures.

*Body.* State: position and velocity of O in the world frame, unit quaternion, body rates omega; per wheel the hub
displacement z_i and its absolute velocity w_i along body z. O is the whole car's centre of gravity at static ride height.
In body axes, with v_b = Rᵀ v, g_b = Rᵀ (0, 0, -g), n the ground normal, t_x the wheel heading projected on the ground plane,
t_y = n × t_x:

```
F_i = N_i n + F_x t_x + F_y t_y              S_i = spring + damper + bar, pushes the body up and the hub down
a_x = (sum F_i,x + aero_x) / m + g_b,x       a_y likewise
a_z = (sum S_i + aero_z) / m_s + g_b,z       m_s = sprung mass, 1205 kg
dv/dt = R (a_x, a_y, a_z)                    world frame: there is no omega × (M v) term
dw_i/dt = (F_i,z - S_i) / m_u + g_b,z + u_x omega_y - u_y omega_x      u = v_b + omega × r_hub,i
dz_i/dt = w_i - (v_b + omega × r_hub,i)_z
I domega/dt = sum r_patch,i × (F_i,x, F_i,y, 0) + sum r_hub,i × (0, 0, S_i) + aero moments
              + (x_s, 0, 0) × (0, 0, m_s g_b,z) - omega × (I omega)
```

x_s = -0.0088 m, because the hubs carry their own weight. Slip uses x and y of v_b + omega × r_patch,i with z = w_i. The lever
arm to the contact patch already contains brake and drive torque reactions. Roll and pitch inertia are the sprung body's,
yaw inertia the whole car's.

*Suspension.* Spring; damper, bump 0.8 and rebound 1.2 of nominal; bump stop at +50 mm. Anti-roll bar: force on the left
wheel = rate · (z_left - z_right), the opposite on the right.

*Tyre.* V_x, V_y are the contact-patch velocity in the wheel's ground-plane axes:

```
V_n = max(|V_x|, |omega R|, 1)     s_x = (omega R - V_x) / V_n     s_y = -V_y / V_n
rho(s) = hypot(s_x / s_xp, s_y / s_yp)                   s_xp, s_yp = slip at peak grip
q = max(1, rho(s))                                       above 1 the patch slides and the carcass stretches no further
e  = s' + min(1, 0.004 q V_n / L_relax) (s / q - s')     4 ms lead, stands in for carcass damping
s' += (s / q - s') (1 - exp(-dt q V_n / L_relax))        each axis its own length
shape(r) = sin(C atan(tan(pi / 2C) r))                   peak exactly 1 at r = 1
mu_i = mu_i0 (1 - k (F_z / F_z0 - 1)) · surface · temperature
F_x = mu_x F_z shape(min(1, rho(e))) shape(q) (e_x / s_xp) / rho(e)     F_y likewise; both 0 when rho(e) = 0
```

Grip falls quadratically either side of 90 degC: 0.83 at 40 degC, floor 0.75. The tread (8000 J/K) takes up 17 % of the sliding
power, the rest stays in the road, and all of the flexing power 0.013 F_z V_x; it loses 23 + 0.78 V_x W/K to 25 degC air. Flexing
keeps the inside tyres warm. From 85 degC the lap means settle within three laps: 90 / 79 / 104 / 91 degC (FL FR RL RR) dry,
78 / 74 / 95 / 89 in the wet. The circuit turns right, so the left tyres work harder.

*Friction elements* (clutch, differential, brakes, rolling resistance) are velocity constraints: the torque that would bring
both sides to equal speed this step, every other torque included, clamped to the capacity. That locks exactly, never
reverses a wheel and is unconditionally stable. Clutch, with G the overall ratio, omega_a the mean rear wheel speed, T_ext the
sum of the other torques on both rear wheels, e = 0.92 when the engine drives and 1 / 0.92 on overrun:

```
T_c = [(omega_e - G omega_a) / dt + T_e / J_e - G T_ext / (2 J_w)] / [1 / J_e + e G² / (2 J_w)]   clamped to ±900 · clutch
```

Each rear wheel receives e G T_c / 2. The torque difference between the rear wheels is at most 80 + 0.35 |axle torque|, 0.20 on
overrun.

*Engine.* Net torque = flow · (1 - ign_cut) · (curve(rpm) + friction(rpm)) - friction(rpm). `flow` follows the plate through a 25 ms
actuator and a 25 ms manifold lag; `ign_cut` acts at once. Below idle + 137 rpm an idle valve adds up to 80 N m. Nothing in the
engine protects it from over-revving: that is the firmware's job.

*Turbo.* `curve` is the torque with full boost p_full(rpm), which rises from nothing at the first spool speed to its greatest value at the
second. The boost p follows flow · p_full through one lag upwards and a shorter one downwards, and the burning torque is multiplied by
(1 + p) / (1 + p_full). An ignition cut costs no boost: what does not burn in the cylinder burns in the exhaust.

*Engines* (`engine.rs`), chosen by the rig parameter `engine`. The order is that of `src/ui/teardown/engines.ts`; a test compares the
redlines. All cars weigh the same, as the rules of the class balance them. Every final drive makes the engine run out of revs, 300
below its redline, at the same road speed.

| `engine` | like | peak power | peak torque | redline, idle | inertia, kg m² | boost, spool, lag up / down | final drive |
|---|---|---|---|---|---|---|---|
| 0 flat-six 4.2 l | Porsche 911 GT3 R | 370 kW at 8000 | 485 N m at 6500 | 9300, 1263 | 0.12 | | 4.05 |
| 1 V6 3.0 l | Ferrari 296 GT3 | 440 kW at 7250 | 710 N m at 5500 | 8000, 1250 | 0.11 | 1.3 bar, 1500-3500 rpm, 0.25 / 0.10 s | 3.465 |
| 2 V8 6.2 l | Mercedes-AMG GT3 | 405 kW at 6800 | 630 N m at 5000 | 7500, 1100 | 0.17 | | 3.24 |
| 3 V10 5.2 l | Lamborghini Huracán GT3 | 430 kW at 8000 | 575 N m at 6500 | 8500, 1200 | 0.14 | | 3.69 |
| 4 V12 5.9 l | Aston Martin V12 Vantage GT3 | 440 kW at 6750 | 700 N m at 5500 | 7500, 1050 | 0.18 | | 3.24 |
| 5 straight-six 3.0 l | BMW M4 GT3 | 430 kW at 6300 | 700 N m at 5000 | 7000, 1100 | 0.15 | 1.3 bar, 1300-3000 rpm, 0.32 / 0.12 s | 3.015 |
| 6 inline-four 2.0 l | Audi RS 3 LMS | 255 kW at 6200 | 420 N m at 5000 | 6800, 1200 | 0.10 | 1.2 bar, 1500-3300 rpm, 0.40 / 0.15 s | 2.925 |

Known: capacity, power, the torque of the V6, the V12 and the inline-four. The rest is estimated. Friction is the flat-six's everywhere.

What the finished car does with them, seed 1. The laps are flying laps, dry and at grip 0.6:

| engine | 0-100 km/h | 0-200 km/h | top speed | lap, dry | lap, wet |
|---|---|---|---|---|---|
| flat-six | 3.01 s | 9.76 s | 279 km/h | 83.66 s | 101.24 s |
| V6 | 2.67 s | 7.90 s | 287 km/h | 81.78 s | 99.93 s |
| V8 | 2.89 s | 8.98 s | 286 km/h | 82.82 s | 100.59 s |
| V10 | 2.79 s | 8.44 s | 287 km/h | 82.18 s | 100.22 s |
| V12 | 2.73 s | 8.13 s | 287 km/h | 81.79 s | 99.85 s |
| straight-six | 2.84 s | 8.53 s | 286 km/h | 82.63 s | 100.27 s |
| inline-four | 4.47 s | 16.09 s | 239 km/h | 89.32 s | 105.73 s |

Except for the flat-six and the inline-four they run out of revs in sixth before air drag stops them.

*Gearbox.* A changed target gear gives 45 ms of neutral, then the new gear engages.

*Aero.* Drag at the centre of gravity, downforce on each axle, both proportional to v². *Rolling resistance*: `Ground.drag` is
the complete coefficient, `vehicle` adds none of its own. *Discs*, for display only: 11 kg front, 8 kg rear, 560 J/(kg K), heated
by caliper torque times wheel speed, cooled by (15 + 1.35 v) W/K to 25 degC air.

| parameter | front | rear | | parameter | value |
|---|---|---|---|---|---|
| unsprung mass per wheel, kg | 38 | 42 | | mass with driver and half tank, kg | 1365 |
| wheel rate, N/m | 150e3 | 170e3 | | weight on front axle | 45 % |
| damping, N s/m | 8200 | 9600 | | wheelbase, m | 2.66 |
| anti-roll bar, N/m | 60e3 | 40e3 | | centre of gravity height, m | 0.44 |
| tyre vertical stiffness, N/m | 290e3 | 310e3 | | roll / pitch / yaw inertia, kg m² | 420 / 1650 / 1850 |
| track width, m | 1.68 | 1.66 | | drag area C_d A, m² | 1.10 |
| rolling radius R, m | 0.340 | 0.354 | | downforce area front / rear, m² | 1.25 / 1.75 |
| wheel inertia, kg m² | 1.5 | 1.9 | | | |
| nominal load F_z0, N | 3500 | 4200 | | gear ratios | 3.20 2.20 1.70 1.38 1.16 1.00 |
| mu_x0 / mu_y0 | 1.72 / 1.70 | 1.74 / 1.70 | | efficiency of gearbox and final drive | 0.92 |
| peak slip s_xp / s_yp | 0.12 / 0.115 | 0.12 / 0.105 | | clutch capacity, N m | 900 |
| shape C, load sensitivity k | 1.5, 0.11 | 1.5, 0.11 | | friction torque, N m | 18 + 0.0075 rpm |
| relaxation long. / lat., m | 0.12 / 0.30 | 0.12 / 0.30 | | full lock at the road wheels, rad | 0.42 |
| brake gain, N m/bar | 45 | 26 | | hydraulic lag apply / release, ms | 12 / 8 |

Torque curve of the flat-six (rpm: N m): 1000: 250, 2000: 330, 3000: 390, 4000: 430, 5000: 460, 6000: 480, 6500: 485, 7000: 478,
7500: 462, 8000: 440, 8500: 408, 9000: 360, 9500: 280, 10000: 150; 0 at 0 and at 10500. `drive_force` assumes peak torque below
its engine speed in every gear, as if the clutch slipped.

Representative of the class, not measurements of one car. The whole car reaches about 1.63 g at 30 m/s and 2.16 g at 65 m/s, front
axle first; 200-0 km/h takes 77 m at ideal slip and 96 m with locked wheels; top speed is 280 km/h.

**Must hold** (`cargo test -p vehicle`):

| check | limit |
|---|---|
| At rest: axle loads against 45 / 55 % of m g | 0.5 % |
| Coast-down in neutral at 50 m/s against (drag + rolling resistance) / (m + sum J_w / R²) | 3 % |
| Top speed against engine torque · G · 0.92 / R = drag + rolling resistance | 2 % |
| Load transfer at steady 1 g braking against (m a - drag) h / L | 3 % |
| Peak lateral acceleration on the flat, 30 m/s and 65 m/s | 1.45-1.75 g, 1.9-2.4 g |
| Tyre force stays inside mu F_z under 60 s of random inputs, no NaN | always |
| Mirrored inputs give mirrored motion | 1e-9 |
| Coasting in neutral and braking never add energy, counting springs, tyre deflection and the energy stored in s' | always |
| Halving dt changes a 200-0 km/h stop | < 0.5 % |
| Peak power of every engine against the table; road speed at which each runs out of revs | 1 %, 0.1 % |
| Full throttle in third: torque after 0.15 s without turbo and with one; after 1.5 s; boost 0.2 s after lifting | > 95 %, 40-75 %; 97-103 %; < 40 % |
| Locked-wheel stop is longer than the ideal-slip stop | > 10 % |
| Over a crest the car unloads, through a dip it loads up, by m v² kappa_v | 5 % |
| 6 bar of dragging caliper for 1 s at 50 m/s; half the air gone; one cylinder of six dead; clutch at 45 % | disc 4-10 K hotter than its partner at 0 bar; that wheel turns 0.6-0.85 % faster; 79-84 % of the torque; engine more than 5 % ahead of the wheels |
| Brake torque step to half the peak force at 3, 10, 30 m/s in neutral, and at 3 and 10 m/s in first: oscillation of slip after 150 ms, trend removed, against the first swing | < 5 % |

**Faults** (`faults.rs`). `Car::faults` says what is broken; zero everywhere is a healthy car, and then every run is bit-identical to one without this code. So a fault multiplies by
1 - x or 1 + x, subtracts x, or takes the larger of two pressures. It never adds x: -0 + 0 is +0, and the fingerprint sees that bit.

| fault | what changes |
|---|---|
| dragging caliper x bar | torque from max(bar, x); the disc heats with it |
| leaking hose x | caliper target · (1 - x) |
| glazed pads x | torque and disc heat · (1 - x) |
| puncture x | tyre stiffness · (1 - 0.8 x), rolling radius · (1 - 0.015 x), grip · (1 - 0.25 x), rolling resistance and flexing heat · (1 + 2 x) |
| loose spring perch x m | spring force from travel - x |
| seized damper x | damping · (1 + x) |
| bent link x rad | wheel angle - x, so a positive x turns the wheel to the right |
| broken drop link x, per axle | anti-roll bar · (1 - x) |
| loose wing x | rear downforce · (1 - x), drag · (1 - 0.25 x) |
| dead cylinder x | combustion torque · (1 - x) while that cylinder's share of two crank turns lasts |
| worn clutch x | clutch capacity · (1 - x) |

The constants are assumptions: the carcass carries 20 % of a tyre's stiffness, the wing makes a quarter of the drag.

## 4. `track`: the circuit

"Circuit de la Boucle", fictional, clockwise, 3.99 km, 14 corners. In plan it is this list, driven from the start line heading east.
Each corner is clothoid in, arc, clothoid out; `transition` is the length of each clothoid; the turned angle includes them.

| | straight before, m | radius, m | angle, deg (left +) | transition, m | character |
|---|---|---|---|---|---|
| T1 | 330 | 24 | -110 | 22 | second-gear stop after the main straight, gravel outside |
| T2 | 95 | 105 | +56 | 45 | esses |
| T3 | 0 | 88 | -85 | 45 | esses |
| T4 | 0 | 125 | +55 | 45 | esses |
| T5 | 236.4701 | 80 | -54 | 35 | double apex, first part |
| T6 | 30 | 62 | -48 | 30 | double apex, second part, off-camber by 2 degrees |
| T7 | 480 | 46 | -65 | 25 | chicane after the back straight, gravel outside |
| T8 | 0 | 42 | +60 | 25 | chicane |
| T9 | 115 | 56 | -104 | 32 | uphill |
| T10 | 140 | 31 | +108 | 24 | left hairpin over a blind crest |
| T11 | 215 | 34 | -95 | 25 | downhill braking zone, gravel outside |
| T12 | 130 | 150 | +19 | 40 | kink |
| T13 | 76 | 60 | -67 | 32 | banked 7 degrees |
| T14 | 60 | 70 | -30 | 34 | onto the main straight |
| | 623.5017 | | | | back to the start line |

`s = 0` is the start line. The two long decimals close the loop; solve them again if you change anything. Width 12-14 m, a little more
on the main straight. Elevation range 20-30 m, gradient under 7 %. Every corner has a kerb at the apex and at the exit.

```rust
pub struct Node { pub s, x, y, z, heading, kappa, bank, left, right, kerb_left, kerb_right, gravel_left, gravel_right: f64 }
pub struct Track { pub nodes: Vec<Node>, pub length: f64 }        // closed, evenly spaced, about 2 m
pub struct Location { pub s: f64, pub n: f64 }
pub struct GroundPoint { pub z: f64, pub normal: [f64; 3], pub mu: f64, pub drag: f64, pub surface: u8 }
impl Track {
    pub fn circuit() -> Track;
    pub fn at(&self, s: f64) -> Node;                             // interpolated, wraps
    /// A hint of `usize::MAX` searches the whole circuit; every call leaves the nearest node in it.
    pub fn locate(&self, x: f64, y: f64, hint: &mut usize) -> Location;
    pub fn ground(&self, location: Location) -> GroundPoint;
}
pub struct Limits {
    pub mass: f64,
    /// Whole-car values measured on `vehicle`, not the tyre table's: mu = mu_0 (1 - k (N / (m g) - 1)), N = total load.
    pub mu_long: f64, pub mu_lat: f64, pub load_sensitivity: f64,
    pub downforce: f64, pub drag: f64,                            // N per (m/s)²
    pub drive: Vec<f64>,                                          // greatest drive force, N, at 0, 1, 2 ... m/s, capped by rear grip
}
/// `v` is the lap at the limit. `limit` ignores the engine: cornering limit, backward pass under braking, forward pass with the
/// traction the tyres have. A driver who follows `v` down a straight would lift; `limit` tells them where they must.
pub struct Line { pub n: Vec<f64>, pub v: Vec<f64>, pub limit: Vec<f64>, pub lap_time: f64 }
pub fn racing_line(track: &Track, limits: &Limits) -> Line;       // under 100 ms in wasm
```

For this car: mu_lat 1.43, mu_long 1.55, k 0.09, times grip. `rig` caps `drive` at what the rear tyres hold on a straight, load transfer and
downforce included; in a corner the profile still shares the drive force among all four tyres. `limit` stops at 100 m/s.

Surface height = centreline + n tan(bank) + kerb. Kerbs start at the white line, 1.2 m wide, ramp to 40 mm with a 5 mm ripple of
0.3 m wavelength, mu 0.92. Beyond: grass, mu 0.25, light roughness, rolling coefficient 0.06; gravel on the outside of the heavy
braking zones, mu 0.35, coefficient 0.35. Asphalt and kerb have 0.013.

Racing line: minimum curvature within the white lines less 0.95 m (half a car), plus 0.6 m wherever there is a kerb; then a
forward-backward speed pass with the friction ellipse, load sensitivity, downforce, rolling resistance, gradient, banking and vertical
curvature. Least curvature is not least time: turn-in and exit are nearly symmetric.
`lap_time` integrates along the line, not along the centreline.

**Must hold** (`cargo test -p track`): closure in position, heading and curvature; tightest centreline radius 23 m or more; 60 m or more
between the centrelines of unrelated sections; `locate` inverts (s, n) within 1 cm for |n| < 12 m; `ground`'s normal matches finite
differences; the line stays inside its corridor and beats the centreline's lap time; the speed profile never exceeds the limits it
was built from.

### Brands Hatch

`Track::brands_hatch()` (`survey.rs`), chosen with `venue = 2`, is the Grand Prix layout from open data. `scripts/circuit.py` makes its table `brands_hatch.rs`: 391 knots, 9.99 m apart, with curvature (linear between
knots) and control points of cubic B-splines for height, banking and both half-widths. The table is under the ODbL, whatever the licence of the code: `DATA-LICENCES.md`. It is written only if every check of the script holds.

| | from | measured |
|---|---|---|
| course | OpenStreetMap, the smoothest curve within 0.75 m of every node | 3904.6 m (official 3916), tightest radius 31.3 m, nine corners |
| height, banking | terrain model of the Environment Agency, 1 m | range 35.1 m; up 11.7 %; down 16.0 % out of Paddock Hill Bend, where the survey itself shows 17 % over 20 m |
| widths | brightness of the same agency's laser survey, 1 m: asphalt 50, grass 400; the edge is half way | an edge on both sides of 99 % of the lap; median 9.7 m, 0.6 m more than in the TUMFTM database, which is only compared with |
| gravel | the same: 100 to 300 on the outside of a bend | everywhere but Graham Hill Bend |
| kerbs | assumed: along the inside of every bend, and 10 to 60 m after it on the outside | |

Must hold: closure within 1 mm and 1e-9 rad; length within 0.5 % of 3916 m; radius 18 m or more; -18 to +12 % of gradient; 32 to 42 m of height; 64 m or more between unrelated sections; and everything that is tested on the
first circuit apart from its design. The expected descent was 12 % until the survey showed the real one.

## 5. `ecu`: the firmware under test

`no_std`, `forbid(unsafe_code)`, no heap, `f32`, bounded loops, no panicking paths, no dependencies outside this repository. It must also build for a Cortex-M4F. One public type:

```rust
impl Ecu {
    pub const fn new() -> Self;
    pub fn can_rx(&mut self, frame: Frame);
    pub fn tick(&mut self, tx: &mut dyn FnMut(Frame));   // 1 ms
}
```

Constants the firmware knows about the car (gear ratios, radii, axle positions, brake gains, wheel and engine inertias, hydraulic and
throttle lags, torque map, mass) are its own calibration data in `cal.rs`, as in a real ECU. It must not depend on `vehicle`,
`track` or `rig`.

**Engine coding** (`coding.rs`). The calibration describes the flat-six. Any other engine sends `EngineCoding` every 100 ms: rev limit (300 below
the redline), launch speed, peak torque without boost with its speed and what is left of it at the limit, inertia, final drive. The flat-six
sends nothing, so its runs are what they were before there was a choice. The first plausible coding replaces rev limit, launch speed, ratios,
inertia and torque map, and counts until the next power-up; the map below the peak is the flat-six's, stretched, and a parabola above it. Boost is
measured, in the `Powertrain` frame, and multiplies the torque model by 1 + p.
A number no engine in this car can have means the whole message is refused: `WRONG_ENGINE`, and the calibration stays. `WRONG_ENGINE` also comes up when
engine and rear wheels turn at a ratio more than 5 % off for 250 ms with the clutch closed, off the brakes, above 2500 rpm: the coding is
missing or belongs to another engine. The rev limit then drops to 6500 rpm, 300 below the lowest redline of all, until a good coding arrives if there was
none. Brakes, traction control and gears carry on.

| task | period | job |
|---|---|---|
| fast | 2 ms | reference speed, ABS, traction control, torque arbitration → `TorqueCmd`, `BrakeCmd` |
| medium | 5 ms | pedal plausibility, gear changes, launch |
| slow | 10 ms | diagnosis, `Status` |

**Receive supervision** (`comms.rs`). A bad CRC is rejected. A repeated alive counter means the sender is stuck: treat it as not
received. A message is present from its first good frame, lost after 10 periods without one, back after 20 consecutive good ones.

**Power-up.** The ECU can start, or restart, at any speed. It sends no `TorqueCmd` until a valid `Powertrain` frame reports an engaged
gear, then adopts that gear; until then the rig holds its gear with the throttle shut. The reference speed starts at the fastest wheel
of the first `WheelSpeeds`. Until a `Dash` frame arrives the dials are 5 and 5, not zero. If the first `Driver` frame shows more than
3 bar the wheels may be locked: open all valves, follow the fastest wheel up, then start ABS from that speed. The valves stay open for
120 ms, and for up to 1 s while a wheel still gains speed (more than 15 m/s² through a 20 ms filter) or turns at less than half the
speed of the fastest one: on a wet road wheels need longer. Launch control waits for the first `WheelSpeeds`, or a held button would open
the clutch at any speed.

**Reference speed** (`vref.rs`), every 2 ms. Each wheel implies a car speed: front (w - 1.463 r sin(steer)) / cos(steer) + r y, rear
w + r y (r yaw rate, y lateral wheel position, left positive).
Off the brakes the faster front wheel f is the reference, through an observer that learns the accelerometer's offset (bias plus
gradient): e = f - v, limited to ±0.3 m/s so that a wheel locking before the pedal is known is not learnt; v += (ax - offset) dt + 0.016 e;
offset -= 0.032 e, clamped to ±1.5 m/s². If f and v differ by more than 2 m/s for 300 ms, as after a spin, whose rotation the accelerometer
reads too, v restarts from f and the offset from 0. The published speed adds 5 ms of acceleration for the accelerometer's filter and the bus.
On the brakes (front pressure above 2 bar) and for 100 ms after release: v += (ax - offset) dt, offset frozen. Then, once no front wheel gains speed faster than 15 m/s² (it may have been
locked), v restarts from f.
Two corrections apply on the brakes. Up: a faster wheel pulls v up by at most 1.5 m/s², it never sets it. Down: a front wheel whose
modelled caliper torque has stayed under 40 N m for 40 ms, all of them on the brakes, and whose speed is above 1.5 m/s and changed over that
time by the same amount as the integrated accelerometer to within 0.2 m/s, is rolling: v = its implied speed. Every looser rule passes a
wheel that slips: ice of a tenth of dry grip holds a front wheel against 150 N m, the engine drags a rear wheel along at a steady slip, and
the reading of a standing wheel creeps down as if it rolled. The reference then falls, ABS brakes the wheels down to it, and all of them stand. Without the second rule a reference that is too high releases the
brakes for good. ABS and traction control use ax - offset wherever ax stands below. Standstill: all wheels under 0.3 m/s and |ax - offset| < 1.5 m/s² for 200 ms give v = 0.

**ABS** (`abs.rs`), on every wheel frame, the same law for each wheel, dial 1..=11. It can only lower pressure below what the driver asks.

```
target = 0.1975 - 0.0125 * dial                          // 5 -> 0.135, 11 -> 0.06
line   = brake_bar (front), 0.754 * brake_bar (rear)
p_old  = p;  p += (min(line, limit) - p) * (1 - exp(-2 ms / tau))   // caliper model, tau 12 ms rising, 8 ms falling
a      = (w - w_old) / 0.002 - (1 - target) * ax
road  += (p_old + a / B - road) * 2 / 7                  // pressure the road can hold; B = 10.2 front, 4.84 rear, m/s² per bar
want   = road + 7 * (w - (1 - target) * v_wheel)         // 7 bar per m/s
limit  = clamp(want, 0, line);  active = v > 3 and limit < line - 1
```

`v_wheel` is the reference carried to that wheel (yaw, steer). When not active, limit = line. Both rear wheels take the lower `want`, reduced while one of
them has no sensor (see diagnosis).

**Traction control** (`traction.rs`), every 2 ms, through ignition only. Slip target as for ABS from the TC dial, times
k = max(0.25, 1 - 0.04 |ay|); allowed slip speed = max(target · v_wheel, 0.8 m/s · k).

```
fric  = 18 + 0.0075 rpm;  J = 3.8 + 0.12 G²                          // G = overall ratio
T     = 0.92 G (flow (1 - ign_cut) (map(rpm) + fric) - fric)         // flow = plate through a 25 ms lag
road += (T - J ((w - w_old) / 0.002 - ax) / 0.354 - road) * 2 / 22   // w = faster rear wheel
want  = road + 40 J / 0.354 * min over the rear wheels (v_wheel + allowed slip speed - w)
ign_cut = clamp(1 - (want / (0.92 G) + fric) / (flow (map(rpm) + fric)), 0, 1)
```

These laws and gains worked in a four-wheel prototype; keep them unless the real rig shows something better, and say what changed.

**Launch** (`launch.rs`). Button held below 1 m/s, whatever the dials say: clutch open, engine held at 6500 rpm by proportional ignition
cut. Released with the TC dial at 1..=11: the clutch carries what the engine makes and holds 6500 rpm,
clutch = (engine torque + gain (rpm - 6500)) / 900, at most 420 N m until the rear wheels read above 0.5 m/s, while ignition cut
trims rear slip to the target; it closes fully when the wheels catch up, after about 1.5 s. A launch called off (pedal lifted, Driver frame
lost) keeps the clutch open without torque until the engine is below 1500 rpm or matches the shaft. Released with the TC dial at 0: the clutch
closes in 60 ms and nothing limits slip, as a driver without electronics would. Away from launch the clutch opens below 1500 rpm and is
fully closed from 2200 rpm, so the engine cannot stall.

"Electronics off" means both dials at 0, nothing else.

**Gears** (`gears.rs`). Paddle edges, one gear per pull. Upshift cuts ignition. A downshift is refused if the reference speed would turn
the engine above 8900 rpm in the new gear (not the rear wheels alone, which read low under braking). It is refused as well if
the present rpm times the ratio step exceeds 8900, because the reference may be gone with the wheel speeds. Otherwise open the
throttle with the ignition cut for 50 ms, then change gear and let the engine fire until it matches: the intake needs those 50 ms and
neutral lasts only 45 ms. `DOWNSHIFT_REFUSED` stays set for 500 ms.

**Torque arbitration** (`torque.rs`). First one demand: the pedal (the lower of its two sensors), or the blip while a downshift is in
progress. Then the lowest limit wins, in one place: traction control, rev limiter (proportional cut from 8800 to 9000 rpm), upshift cut,
launch hold, degradation cap. Ignition also cuts whatever intake flow exceeds the plate demand by more than 2 %, or torque would last 50 ms
after a lift or a blip.

**Degradation** (`diagnosis.rs`). `within` runs from the unplugged tick to the code in `ecu_dtc`.

| fault | within | reaction | mode |
|---|---|---|---|
| Driver frame lost | 100 ms | no engine torque; the paddles count as they were, or one held through the gap would be a second pull; ABS stays and assumes full brake pressure (`brake_bar` = 110; it can only lower it, so a wrong guess costs nothing), steer = 2.66 · yaw rate / reference speed | limp |
| Pedal sensors differ by more than 10 % for 100 ms | 150 ms | no engine torque until both read below 5 % | limp |
| Plate more than 10 % above both its command and that command through the actuator's 25 ms lag, for 100 ms, Powertrain frame alive | 150 ms | ignition cut until the plate follows again | limp |
| One wheel-speed sensor dead, frozen or erratic | see below | ignore it; ABS channel as below | degraded |
| Two or more wheel-speed sensors, or their frame | 100 ms | ABS and traction control off: valves open, plain brakes | degraded |
| IMU lost | 75 ms | on the brakes the reference integrates the deceleration the tyres must be producing, (132 (road_FL + road_FR) + 73 (road_RL + road_RR) + 0.67 v² + 160) / 1365, `road` from `abs.rs`; yaw rate = v · steer / 2.66 | degraded |
| Powertrain frame lost | 75 ms | no gear changes, plate capped at 50 % times clutch engagement; rev limiter and clutch use the rear wheels: 9.55 · w / 0.354 · ratio of the last engaged gear | degraded |
| Dash frame lost | 600 ms | keep the last dial settings | normal |
| Engine coding impossible, or the engine turns at the wrong ratio from the start | 100 ms, 300 ms | see engine coding | degraded |
| Engine turns at the wrong ratio after 250 ms at the right one: `CLUTCH_SLIPS` | 300 ms | reported, latched | normal |
| One cylinder does not fire: `MISFIRE` | 1.2 s of steady pull | reported, latched | normal |

Lost-frame codes clear when the frame is back.

*Wheel-speed diagnosis* runs on every wheel frame, only above 3 m/s. A dead sensor drops to exactly zero from one frame to the next; a
locking wheel never does (section 6). Releasing that brake is the classic hazard here. Dead: exactly 0 for 10 ms while the other wheel on
the axle, or the reference, is above 3 m/s. Erratic: 4 of the last 20 frames changed by more than 4 m/s. Frozen: the same code for 60 ms, at
least 0.15 m/s, for longer than the wheel needs to roll 0.06 m at that speed (a tooth is 0.046 m, so a nearly locked wheel repeats itself),
while the integrated accelerometer moved by more than 1 m/s; a healthy wheel that passes through a minimum of speed while trail-braking
repeats itself while the car loses 0.7. From the first zero, or the first change of more than 8 m/s
in one frame, the reading is ignored and the pressure ceiling holds. A front wheel without a sensor gets 75 % of the other front wheel's
modelled caliper pressure: a locked tyre keeps 78 % of its grip, so it can always spin up again, and nobody would see it stay locked. If the
reading was frozen, open that caliper for 60 ms first. At the rear both wheels take the healthy wheel's request times 0.75, for the same reason, and
less if the blind wheel is on the inside of a bend, where it carries less load: max(0.1, 0.75 - 0.05 |ay|). A sensor is
trusted again after 1 s off the brakes within 0.5 m/s + 3 % of the reference; a frozen reading does not count.

*Clutch or engine.* An engine is not changed on the road. If engine and rear wheels have once turned at the right ratio for 250 ms, a later mismatch cannot be the coding, so it is the clutch. A clutch
that slips from the very first metre is still taken for a strange engine.

*Misfire* (`misfire.rs`). A dead cylinder slows the crankshaft once in two turns. While the engine pulls (clutch closed and holding, no ignition cut, more than half throttle) the bend of the engine-speed curve is
multiplied by a square wave that turns with the camshaft, and by the same wave a quarter turn later; after 200 readings, 1 s, their sum is the ripple. Limit 3 rpm. In the bench no healthy engine reaches 1.5, laps over kerbs
included, with seeds 1 to 3. One dead cylinder makes 7 (V12 in sixth) to 50 rpm by calculation. A lost frame starts the search again.

**Reasons** (`reasons.rs`). 44 lines of the firmware take a decision, and each marks it with a `Reason`, so that the page can say why the car did something. A mark is an assignment beside the branch: no control function
reads one, and every run is bit-identical to one without them. `Ecu::reasons()` puts the marks of the last tick (one per wheel for brakes and sensors, one each for torque, clutch, gear and speed) and the 29 numbers they were
based on into a table of 132 bytes; it is computed only when asked, and asking changes nothing. The table begins with a hash of `reasons.rs`, so that nobody reads it with the names of another version. `scripts/names.ts` writes
the names and, for each reason, the file, the line and the code around it to `src/host/reasons.gen.ts`; a reason that is given in two places, or nowhere, stops the build.

**Unit tests** cover each row above, each function's direction of action, and the small threshold errors the bench cannot see.

## 6. `rig`: sensors, actuators, driver

Every message goes out on tick 0 and then every `PERIOD_MS`.

**Sensors.** *Wheel speed*: 48-tooth ring, one tooth is 44.5 mm of travel at the front and 46.3 mm at the rear. Edge times are interpolated
inside the 0.25 ms step, never rounded to it. At each 2 ms sample, if edges have passed since the last reading: speed = edges · tooth /
(time of the newest edge - time of the newest edge at the last reading). If none has (normal below 80 km/h): speed = min(last reading,
tooth / time since the newest edge), never below 0.0125 m/s. A locked wheel therefore reads 4.5 m/s after 10 ms and 0.45 m/s after
100 ms; exactly 0 means a dead sensor or a wheel that has not turned since power-on. `rig_init` at speed starts from the true speed, with
the last edge placed in the past to match. Runout 0.2 % once per turn. *IMU*: 50 Hz filter, noise (0.05 m/s², 0.002 rad/s), seeded bias (up to
0.05 m/s², 0.002 rad/s). *Pedals, rpm, plate*: noise of one bit. Sensor faults act here, before the CRC. A loose wheel sensor (`fault_wss` 4) sends nonsense while its wheel
moves up or down faster than 0.05 m/s, and the truth otherwise.

**Actuators.** Caliper target = driver's own line pressure, lowered to `limit_bar` where the wheel's `active` bit is set. No valid `BrakeCmd`
for 20 ms: valves open, plain brakes. No valid `TorqueCmd` for 20 ms: throttle springs shut, gear and clutch stay as they are. Before
the first one the clutch of a standing car is open. Full pedal is 110 bar at the
front master cylinder; the rear gets front · (1 - bias) / bias.

**Driver.** Sees the truth, like a person looking out of the window, and has human limits: 60 ms steering lag, 1.3 rad/s at the road wheel.
Steers to 94 % of the racing line's offset from the centreline (the plan leaves the tyres 12 cm to the grass), so `line_error` differs from
`n - line_n` by up to 0.4 m. Curvature feed-forward plus preview feedback; catches slides with opposite lock. `drv_lane` applies in full where
the tyres allow 98 m/s and fades to nothing at 55 m/s: beside the line there is no room in a fast corner.
Flat out while below `drv_push` times the line's `limit` 0.12 s ahead, on the brakes when more than 0.4 m/s above it, and lifts when about to
run wide or when the car is more than 20 degrees sideways. Aims up to 30 % slower when the tyres have less grip than planned, as when cold.
`drv_heavy = 1` stamps on the throttle and, on straights, on the brakes, and leaves slip to the firmware; in a bend it brakes with what the
tyres have left, since full ABS braking leaves the front tyres nothing to steer with. 0 feeds the pedals in within the friction circle, aims
7 % slower and eases off when a front wheel locks. Shifts up at
8300 rpm once the next gear would turn above 4000 rpm at the present road speed, but holds the gear to 8800 rpm if the speed limit 0.5 s
ahead is already below the present speed; shifts down when the lower gear would be under 7600 rpm, but
never into first above 8 m/s. Those are the flat-six's numbers. With another engine 4000, 7600 and 8800 move with the rev limit, and the upshift comes 100 rpm
before the limiter begins to cut: the gears are so close that every engine laps fastest that way. Above 0.10 rad of sideslip it comes off the brakes, above 0.35 off the throttle too. Standing start: launch button and full throttle, release at t = 2 s.

On the pad it steers, shifts, and holds `start_speed` with the throttle until the host sets `in_throttle` or `in_brake`; from a standing start
its feet stay off.

**Off the road.** With all four wheels beyond the kerbs, or pointing more than 90 degrees away from the circuit, the driver shuts the throttle,
brakes to a stop at half pedal and waits there until marshals or `in_recover` put the car back. A tyre wall 16 m beyond the white line stops the car dead. With `marshal = 1` a car slower than 2 m/s for 2 s
after its start is placed on the racing line at the same `s`, standing, in first gear, and pulls away with the throttle capped at 40 % below
15 m/s. The firmware sees zero wheel speed before and after, so no trouble code results.

**Must hold** (`cargo test -p rig`): on the pad the driver holds circles of 22, 45, 90, 140 and 200 m at 0.96 of the profile's speed within 2 m of
the line; each sensor's reading against truth; each actuator's safe state; a flying lap at grip 1 and 0.6 inside the track limits, with the tyres still warm. `ecu` is
a dev-dependency for these closed-loop tests only.

The lap counter counts crossings of the start line; `best_lap` takes valid laps only.

## 7. Host (`src/host`)

Written; read it. `openFirmware` checks a dropped file, `Sim` is one car, `Bus` injects faults. A trap in the firmware sets `Sim.crash` and the car
carries on with its actuators in their safe state.

**A recorded lap** (`tape.ts`) is what a person wrote to the car, not what the car did: `Sim.written` leads back to every value since the reset, and a saved moment keeps its place in that chain. `tapeOf` takes the
run so far, `repeater` writes it into another car tick by tick, `driveAgain` proves the time: a fresh car has to come out at the same lap time to the last bit, after one lap inside the white lines.

- Only `LIVE` can be written on the way (steering, pedals, paddles, back on the road, the two dials) and only `SETUP` chosen at the start (circuit, engine, dials), each within its range, so a lap from a stranger cannot
  change the grip. Everything else starts as in the driving scene, 150 m before the line at 45 m/s.
- Steering and pedals come in steps of 1/256, 0.09 degrees at the road wheels.
- Packed: one byte for the format, then deflated ticks and changes per parameter. At most 32,768 bytes and 300,000 ticks. A lap of 1:42 driven with two arrow keys takes 2,226 bytes, 2,973 characters as a link; at 144
  frames a second 3,002 bytes.
- The time depends on the firmware too, so its fingerprint goes along. No version is compared: a lap from another version of the car comes out with another time and is refused.

What it proves: this car can do this time with these inputs. Not that a person did it in one go.

## 8. Bench (`src/bench`)

`scenario.ts` defines `Run`, `Scenario`, `Check`, `Player` and `play`; the bench and the pit wall both use it.

Pad runs hold their start speed until the event. *Pedal* = full brake at t = 2 s. *Distance* = from the pedal to standstill. *Grip used* = sum of
hypot(fx, fy) / sum of f_max over the four wheels, from 0.2 s after the pedal to 15 km/h. *Lock* = longest unbroken time any wheel has slip < -0.9
above 15 km/h; limit 100 ms everywhere (FMVSS 135 S7.5.2(d); UN R13-H Annex 6 5.3.6 tolerates locking below 15 km/h). A control run switches the
function off and must show the hazard, or the scenario is void. Faults hit at the pedal unless stated, when the last good value is most wrong. In
every run without an injected fault `ecu_dtc` stays 0 (DOWNSHIFT_REFUSED aside), `ecu_alive` stays 1 and rpm stays under the redline (9300). A run that reaches
its time limit before its goal fails. Where the driver's own gear changes would spoil a measurement the paddles are held at 0.

| id, requirement | runs | pass when | why |
|---|---|---|---|
| ABS-1 Uses 90 % of the grip and never locks a wheel, dry | 200 km/h. A ABS 5; B ABS 0 (control); C as A, pedal released from 0.8 to 1.2 s, then stamped on again | A grip used >= 0.90; C the same from the second application; distance A/B <= 0.90; A lock <= 100 ms; ecu_abs 0 before the pedal, not 0 within 100 ms; A rpm >= 800 to standstill; B locks >= 1 s | a locked tyre of this formula gives 0.78 of peak, so R13-H's 0.75 passes without ABS; 0.90 is half-way to perfect; perfect A/B is 0.80; a real engine dies near 800 rpm |
| ABS-2 Same in the wet | as ABS-1, grip 0.6 | same | same ratios |
| ABS-3 Stays straight with one side on ice, locks nothing with all of it on ice | 130 km/h, patch1 0 to 500 m, mu 0.2. A right side (right -20, left 0.4); B same, ABS 0 (control); C left side (right -0.4, left 20); D 100 km/h, grip 0.08, first 7 s of the stop | A, C above 15 km/h: heading <= 15 deg; abs(steer) <= 0.16 rad in the first 2 s; front lock <= 100 ms; mean braking >= 0.49 g. B heading >= 90 deg. D lock <= 100 ms, grip used >= 0.75 | R13-H Annex 6 5.3.6, 5.3.7 (120 deg at the rim, 13:1 rack), App. 3: 0.75 (4 kL + kH) / 5 with kH 1.81, kL 0.36. Log the lane offset, do not judge it. D: with no wheel on good ground nothing shows the true speed; R13-H 5.2.1 |
| ABS-4 Lets go when grip drops, takes it all back when it returns | 200 km/h. A mu 0.3 from x 141 to 161 m (30 m after the pedal); B all dry; C mu 0.05 from 141 to 143 m; D quarter pedal, mu 0.15 from 121 to 181 m | A, D lock <= 100 ms; A sum of abs(fx) >= 0.9 sum of f_max within 200 ms of the rear axle leaving the patch; distance C - B <= 6.5 m | R13-H 5.3.2, 5.3.3; 200 ms costs 4 m, one car length; 2 m without grip plus 100 ms at 45 m/s is 6.5 m |
| ABS-5 Can brake while cornering | R 80 m, 28 m/s (1.0 g). A ABS 5; B ABS 0 (control) | A abs(line_error) <= 0.78 m; sideslip <= 8 deg above 15 km/h; lock <= 100 ms; grip used >= 0.75. B line_error > 0.78 m | 3.5 m lane, 1.95 m car (R13-H 5.3.6); rear tyres peak at 6 deg; R13-H 5.2.1 |
| REF-1 Knows its speed while wheels slip | A 200 km/h dry, fault_ax_bias +0.5, pedal at 5 s; B wet, -0.5; C full throttle, wet, TC 0, from 10 m/s, 2.5 s; D steady R 30 m at 15 m/s | max abs(ecu_v_ref - vx): A, B above 15 km/h and C <= 1.0 m/s; D <= 0.10 m/s | 0.24 Status latency + 0.45 pitch (8 mrad/g) + 0.3 residual offset. The seeded bias alone gives 0.15 and can never fail. A wrong yaw sign gives 0.16 in D |
| TRC-1 Launches better than spinning wheels, wet | grip 0.6. A button held, released at 2 s with full throttle; B the same with TC 0 (shown, not judged); C foot off at 1.5 s, button released at 1.6 s | A 100 km/h within 5.05 s of release; creep while armed <= 0.05 m; C creep <= 0.05 m in 4 s | 1.2 x 4.21 s, the sprint with the rear tyres at their peak throughout |
| TRC-2 Full throttle out of a wet hairpin does not spin the car | grip 0.6, R 30 m, 10 m/s, full throttle from 1 to 3 s. A TC 5; B TC 0 (control) | A sideslip <= 8 deg, gains >= 2 m/s; B sideslip >= 30 deg | must be wet: dry, the engine cannot overpower the tyres; the gain stops a firmware that cuts everything |
| TRC-3 Contains wheelspin on a wet patch and gives the torque back | 15 m/s, full throttle from 0.2 s, mu 0.4 from x 30 to 60 m. A TC 5; B TC 0 (control) | A rear slip > 0.24 for <= 150 ms; within 400 ms of leaving it plate > 0.9 and torque > 350 N m; ecu_tc_cut reaches 0.1. B slip > 0.24 for >= 300 ms | 0.24 is twice the slip of peak grip |
| SHF-1 One gear per pull, a blip on the way down | A 20 m/s, full throttle, in_up held 0.5 to 1.0 s; B 36 m/s in third, 35 % pedal at 1.0 s, one down pull at 1.1 s; C 150 km/h, launch button 0.7 to 1.2 s | A exactly one gear, <= 120 ms without drive, rpm gain in the shift <= 200; B rear slip >= -0.12, ends in second; C clutch >= 0.99 | 0.12 is the slip of peak grip; uncut, 45 ms of neutral adds 1700 rpm; launch is armed at standstill only |
| REV-1 Refuses a downshift that would destroy the engine | 245 km/h held in sixth; up pull at 0.3 s; from 1.0 s a down pull every 250 ms; 35 % pedal from 2.0 s until 50 km/h | fifth 200 ms after the first pull; DOWNSHIFT_REFUSED within 50 ms of the second; rpm <= 9000 throughout; gear <= 2 at 50 km/h; never in neutral > 60 ms | fifth is 8624 rpm, fourth 10260. At 250 km/h fifth is 8800, 1 % under the 8900 limit, and noise decides |
| REV-2 Holds the rev limit | A first gear, full throttle from 15 m/s, no pull, 4 s; B same, mu 0.05 from x 30 m, TC 0 | A rpm <= 9050, mean of the last second >= 8700; B rpm <= 9300 | 10 ms of loop at 3.4 rpm/ms in first, 30 rpm/ms with free wheels |
| COM-1 Ignores corrupted frames | 200 km/h stop. A 20 % of each of the five sensor frames; B clean | distance A/B <= 1.05; lock <= 100 ms; ecu_dtc 0; torque <= 40 N m while braking | a lost frame is 2 to 5 ms of delay |
| COM-2 Removes torque when the pedal frame disappears, ABS stays | A 30 m/s full throttle, Driver unplugged from 1.0 to 1.6 s; B 200 km/h stop, unplugged 0.5 s before the pedal | A torque <= 0 within 100 ms and until 1.6 s, LOST_DRIVER within 100 ms, mode 2, torque back no sooner than 95 ms after the plug, code gone within 150 ms; B grip used >= 0.75, lock <= 100 ms | section 5; 20 good frames at 5 ms; 100 ms at 10 m/s² is 1 m/s |
| COM-3 Notices a stuck sender | A 30 m/s full throttle, Driver frozen at 1.0 s, driver lifts at 1.1 s; B 200 km/h stop, WheelSpeeds frozen 0.1 s before the pedal | A torque <= 0 within 100 ms; B LOST_WHEEL_SPEEDS within 100 ms, mean front bar >= 100 | the frozen frame says full throttle; ABS off means plain brakes, not open valves |
| COM-4 Brakes without the IMU | 200 km/h stop, Imu unplugged at the pedal, dry and wet, each against a healthy run | distance <= 1.25 x healthy; LOST_IMU within 75 ms | R13-H Annex 6 4.2: 80 % of the braking survives one electrical fault |
| COM-5 Protects the engine without seeing its speed | 28 m/s in second, full throttle, Powertrain unplugged at 1 s, up pull at 2.5 s, 6 s long | plate <= 0.52 from 1.2 s; mean torque 1.2 to 1.7 s >= 100 N m; rpm <= 9200; no gear change; code within 75 ms | capped, not dead; 9000 plus 2 % of tyre slip |
| COM-6 Keeps the dials when the dash is unplugged | Dash unplugged 1.8 s before a 200 km/h stop | grip used >= 0.90; LOST_DASH within 600 ms | as ABS-1 |
| COM-7 Regains the wheels after lost brake commands | 200 km/h stop, grip 0.6. A BrakeCmd dropped from 0.5 to 0.8 s after the pedal; B healthy | A lock <= 100 ms from 150 ms after the first command, longest lock of all >= 100 ms (control); distance <= 1.25 x B | the wheels lock in the gap and the ECU does not know why; R13-H 4.2 |
| PED-1 Removes torque when the pedal sensors disagree | 30 m/s, half pedal, fault_pedal_b at 0.8 s. A pedal full at 1.0, half at 2.0, released at 2.5, fault off at 2.6, full at 3.0; B to 0.3 at 1.0; C a 60 ms blip to 0.8 | A torque <= 0 within 150 ms, still <= 0 while both read half, >= 100 N m after 3.1 s; B torque <= 0 within 150 ms; C torque never < 50 N m | Formula SAE T.4.2: 10 % for 100 ms |
| WSS-1 A dead sensor does not release that brake | 200 km/h stops: FL dies at the pedal, FR 0.3 s later, RL 1 s earlier, RR at the pedal; one healthy; FL at the pedal, wet; R 80 m to the left at 28 m/s, healthy and with RL failing 0.5 s before the pedal | each: distance <= 1.25 x healthy; its bar >= 0.6 x its axle partner from 150 ms after the fault; lock <= 100 ms; its own code within 100 ms; wet and bend: lock and, in the bend, distance as above | R13-H 4.2; the bend unloads the inner rear wheel, which what the outer one stands would lock unseen; 55 m/s to 0 in one sample is 25 times what the brakes can do, so it is detectable at once; all four wheels, or a wrong index passes |
| WSS-2 A frozen sensor is found and ABS still works | same timing, fault 2 | same, lock <= 150 ms, code within 250 ms | wrong only once the car has slowed 3 % (0.1 s at 2 g), then 100 ms, then the slow task |
| WSS-3 Two dead sensors mean plain brakes | A both fronts dead 1.5 s before the pedal; B FR erratic from 0.3 s into the stop; C healthy | A mean front bar >= 100, both codes within 100 ms; B code within 100 ms, distance <= 1.25 x C | section 5; R13-H 4.2 |
| WSS-4 A loose sensor is found when it matters | A FL loose from 1 s before the pedal; B healthy | no code before the pedal; code within 150 ms after it; lock <= 100 ms; distance <= 1.25 x B | on a smooth road a loose sensor reads as well as a tight one; 100 ms as in WSS-3 plus 50 ms until the wheel moves |
| PWR-1 Survives a restart at speed | A 250 km/h full throttle, rebootEcu(100) at 1 s; B 200 km/h stop; C same, rebootEcu(100) 0.5 s after the pedal; D as C, grip 0.6, rebootEcu(300) | A stays in sixth, rpm <= 9000, torque > 200 N m within 300 ms of power returning; C distance <= 1.25 x B; C, D no lock > 100 ms from 150 ms after power returns | first gear at 250 km/h is 24277 rpm; locked wheels read zero, which is not standstill |
| ETC-1 Cuts the ignition when the throttle jams open | 45 m/s, full throttle, fault_plate at 1.4 s, pedal to 20 % at 1.5 s | torque <= 0 from 1.8 s on | Formula SAE IC.4.7 allows 1 s |
| ENG-1 Holds the rev limit of every engine | engines 1 to 6, each: first gear, full throttle from 10 m/s, mu 0.05 from x 12 m, TC 0, 3 s | rpm <= redline; mean of the last second >= redline - 600 | the limiter closes at redline - 300 and begins 200 earlier; the V6 with free wheels gains 40 rpm/ms, times 10 ms of loop |
| ENG-2 Refuses and takes downshifts for every engine | engines 1 to 6, each: 245 km/h, a down pull every 250 ms from 0.2 s, 35 % pedal from 1.0 s until 50 km/h | rpm <= redline - 300; gear <= 2 at 50 km/h | as REV-1 |
| ENG-3 Launches and corners with every engine | engines 1 to 6, each: grid at start_s -8, 18 s, into the esses | 100 km/h within 4.9 s; rear slip > 0.24 for <= 150 ms; never off the road; no trouble code | the inline-four pulls first gear with 7.5 m/s², 3.7 s to 100 km/h, plus a third |
| ENG-4 Survives a coding that is damaged or missing | engine 6 without coding: first gear flat out, standing start, 200 km/h stop against one with coding; engine 2 flat out: half of the codings corrupted; unplugged from 0.5 s; rebootEcu(100) at 250 km/h | no coding: rpm <= redline, WRONG_ENGINE within 400 ms, mean of the last second >= redline - 600, stop <= 1.05 x; damaged and unplugged later: rpm <= redline - 250, no code in the end; restart: no code, torque > 200 N m within 300 ms | 9000 rpm would destroy an engine built for 6800; 250 ms of patience plus the report |
| BRK-1 Copes with a brake that is not what it was | A FL pads glazed 0.5; B healthy; C FL loses half its pressure; D RL drags 10 bar, wet; E healthy, wet | distance A, C <= 1.2 x B, D <= 1.2 x E; lock <= 100 ms; heading <= 15 deg | half a front brake is a sixth of the braking, 1 / (1 - 1/6) = 1.2; ABS works out the grip from the pressure it believes is there |
| MIS-1 Finds a cylinder that does not fire | full throttle in one gear, fault_cylinder 1 at 0.5 s. A flat-six from 33 m/s; B V12 from 62 m/s, sixth; C inline-four from 38 m/s; D V6, healthy | A, B, C MISFIRE within 200 crank turns; ecu_mode 0; torque over 0.3 s after / before <= 0.95 (control) | California's rule for on-board diagnosis judges misfire that destroys a catalyst in steps of 200 turns; B has the weakest signal, one of twelve in the longest gear |
| CLU-1 Tells a slipping clutch from a strange engine | full throttle in third from 33 m/s, failure at 1 s. A flat-six, fault_clutch 0.55; B V6, 0.33 | CLUTCH_SLIPS within 500 ms; WRONG_ENGINE never; rpm <= redline - 250; A mean of the last second >= redline - 1500 | 0.1 s until the slip passes 5 %, 250 ms of patience, the report; an ECU that blames the engine holds it at 6500 and sends the mechanic to the wrong end of the car |
| DIAL-1 A higher dial intervenes earlier | 200 km/h stops at ABS 2 and 10; full throttle from 10 m/s, wet, at TC 2 and 10 | mean slip at 2 exceeds that at 10 by >= 0.02 in both pairs | nothing else notices a reversed dial |
| LAP-1 Flying lap, dry | circuit, start_s -300, start_speed 50 (a standing start would cross the line too slowly for a flying lap) | last_lap_valid 1; last_lap from 1.00 to 1.06 x ideal_lap | drv_push 0.96 costs 1.027 on a point-mass lap, plus 3 % for human lag and shifts; under 1.00 car and line disagree about grip; the laps are the only runs past 65.5 s, where a 16-bit ms timer wraps |
| LAP-3 Flying lap, Brands Hatch | venue 2, start_s -120 (its road is straight only from 126 m before the line), start_speed 60 | as LAP-1 | as LAP-1; measured 1.046. Down 16 % and up 12 % within 200 m, while the reference speed freezes its gradient offset on the brakes: the first circuit has nothing like it |
| LAP-2 Flying lap, wet | A as LAP-1, grip 0.6; B same at drv_push 0.8 for 130 s | A same, up to 1.07; A, B no trouble code | 1.036 on the same calculation; in B the rear right wheel repeats itself for 60 ms in turn 1 of the second lap, like a frozen sensor |
| DET-1 Same run, same fingerprint, no memory | ABS-1 run A twice on one Sim, the second after reset() | same fingerprint | two fresh instances agree even when ecu_init forgets to clear its state |

`because` carries the reason into the report. A limit chosen only because the current build passes it is worthless: if the finished car misses
one, find out whether the firmware, the rig or the limit is wrong, and say which.

`bun run sil [--ecu file.wasm] [--only ABS] [--seed 2] [--same file.json]` plays every scenario on one reused `Sim`, prints one line per scenario and every failing check, writes
`reports/sil.json`, exits 1 on failure. The report holds the fingerprint of every run; `--same` names the runs that differ from those of an earlier report, and then exits 1 too.

A full run also counts the decisions the firmware has taken and exits 1 unless it has seen all 44: a reason nobody takes is a rule the bench does not test. It gets a run of its own, not an exemption.

`bun run tune` breeds faster calibrations: a candidate replaces the best one only if it laps faster, dry and wet, and still meets every requirement.

`bun run mutate` proves the bench can catch bugs. It first runs the unmodified source, which must pass. Each defect is one exact text replacement
that must match exactly once in a copy of the firmware source; a failed match or a failed build is an error, not a catch. It prints the checks that
caught each defect and exits 1 if one survives. The defects: ABS limit not re-initialised at a new activation; front left and right outputs swapped; learnt
offset never subtracted; yaw-rate correction with the wrong sign; traction slip error with the wrong sign; dial table reversed; paddle level instead of
edge; no blip; refusal computed with the current gear's ratio; CRC result ignored; alive counter ignored; timeouts in ms counted in 5 ms ticks; lost Driver
frame read as 0 bar; last acceleration reused after IMU loss; pedal difference without its absolute value; blind wheel follows the other axle; blind rear wheel takes
all that the healthy one stands; wheel held by 150 N m counts as rolling; valves close 120 ms after a restart whatever the wheels do; `Ecu::new` state
not cleared by init; first gear commanded before the gearbox is heard; coded rev limit ignored; coded final drive ignored; engine at the wrong ratio not noticed; slipping clutch blamed on the engine; misfire limit set for a six-cylinder engine. `builds/` keeps three of the compiled defects for the pit wall.

**Against the real car** (`reality.ts`). The one number that can be checked from outside is a lap of a real circuit: Brands Hatch, 3916 m, by the Porsche 911 GT3 R, which engine 0 imitates.
Two dry qualifying laps from the official sheets, 1:23.168 (2023) and 1:23.635 (2025), mean 83.40 s, are compared with the planned lap. Fixed before the circuit was imported, so that nobody can fit one to the other:

| input and its uncertainty | seconds of the planned lap |
|---|---|
| tyre grip ±5 % (no public data) | 1.47 |
| usable width ±1 m (measured from 1 m terrain data) | 0.65 |
| mass ±50 kg | 0.47 |
| power, 370 kW ±4 %, assumed: the rules change it per event | 0.45 |
| hills and banking, absent from the estimate behind this table | 0.44 |
| downforce ±10 % | 0.40 |
| drag ±10 % | 0.25 |
| the two real laps differ by | 0.47 |

The root of the sum of squares is 1.9 s, 2.3 % of 83.40 s. The tolerance is 2.5 %: 81.3 to 85.5 s. The power is the weak row: Porsche states up to 416 kW, ours makes 370, worth about 1.4 s.

1. Real laps, tolerance and this table are older in the history than the circuit's table.
2. Car, tyre, engine and grip do not change in the work that imports the circuit.
3. A car parameter may change later only with a source of its own that is not a lap time.
4. A miss is published in README and on the page. The tolerance does not move, and no tool stops because of it.

**Result: a miss, by 0.15 s.** The planned lap is 81.17 s, 2.7 % faster than the real car (`reality.test.ts`). The driver model needs 84.9 s. Neither car, circuit nor tolerance was changed after this number was known.

## 9. Pit wall (`src/ui`)

Full-window 3D, z up, scene coordinates equal physics coordinates. The user's laptop is the target: Intel Iris Xe, 1366x768 screen.

**First 30 seconds, no clicks.** The clock starts with the first presented frame. A: release firmware. B: same firmware, electronics off, `drv_lane = -3.5`.
Both start at `start_s = -8` with `drv_heavy = 1`, `marshal = 1`. Any key, click or drag ends the script and leaves the race running. Positions are relative to
the midpoint of the pair, angles are horizontal.

| s | shot | on screen |
|---|---|---|
| 0-2 | Grid: 7.2 m ahead, 4.2 m right, 0.95 m up, looking at 0.62 m, 48 deg | five start lamps, one every 0.4 s, out at release; 'Same car. Same driver, both pedals flat.' |
| 2-7.5 | Side: 12.5 m right, 3.5 m ahead, 1.5 m up, max(36 deg, 2 atan((gap + 7) / 26)) | tags 'Launch control' and 'Wheels spinning'; live gap |
| 7.5-9.5 | Chase on B with A in front | 'Turn 1' and A's live speed |
| 9.5-13 | Outside of turn 1, 30 m past turn-in, 5 m up, framing 9 m around the pair; time runs at 0.35 for 0.9 s of simulation from the first wheel with slip below -0.9 | 'ABS working' and 'Wheels locked, cannot steer' |
| 13-17 | Helicopter: 24 m behind, 9 m right, 15 m up, 46 deg | 'Only the firmware differs.' |
| 17-30 | TV cameras on A while B is put back on the road | full overlay fades in; B shows 'stopped, turn 1' (it spins there without leaving the road) and its time gap, about 9 s in the end |

After that B drives with `drv_heavy = 0` so there is still a race, and its tag says so. Retime the shots to the finished car.

**As built.** The launch shot ends at 4.6 s; the shot table is in `src/ui/opening.ts`. On the pad a camera travels beside the cars, and a replay ends with its
result. The three firmwares in `builds/defects/` can be chosen for either car.

**Rewind.** The session keeps one moment (`Sim.save`) per simulated second for ten seconds. Backspace or the button takes both cars back 5 s, bit for bit, with their
charts, gap and laps. Dials, firmware and faults keep their present setting, so the same corner can be driven again with different electronics.

**Engines.** `Session.fitEngine(car, id)` puts one of the seven engines into a car and sends both back to the grid; `engineOf(car)` says which one it has. The engine stays through
rewind, scene changes and new firmware. The timing tower names it unless it is the flat-six, and the rev bar on the dash ends at its redline (channel `redline`).

**Mystery fault** (`src/ui/mystery`), the fifth tab. Orange car B gets one of 45 faults of 17 kinds while it drives; blue car A is the same car with the same driver and no fault, drawn as an
outline (`Stage.ghost`) and silent. Until the fault both are bit-identical. The player reads charts, asks the ECU, drives, or repeats one of four tests on the pad, then opens the car and takes a part
out. Taking a part out is the answer.

- `faults.ts` is the only catalogue: what a fault does to the car (`act`, a function of the ticks since it broke), which parts come out, and every word said about it. `case.ts` holds the rules:
  a part 30 min, a test on the pad 5, trouble codes 10, a hint 10 and then 30. A number gives the same case every time.
- *Fault of the day* (`today.ts`): the case whose number is the date in world time, so it is the same for everybody. The browser remembers for a day whether it was solved and in how many minutes,
  not what it was. Nothing is sent anywhere.
- `Session.investigate` applies the fault in every tick, counted in ticks, so rewind and restart break the car again in the same way. In this scene both cars have the flat-six and the release
  firmware, and nobody can change dials, firmware or engine. A pad test is a replay with cars of its own; `Session.resume` goes back to the race where it stood.
- *Every fault can be found.* `signs.test.ts` drives each kind for 62 s: the chart named in the catalogue shows it at least 6 % of its scale away from the healthy car on at least 100 m of road (that is
  4 pixels of the smallest drawer), or the ECU sets a code. The same holds on the pad, and against the fault it is most easily taken for. Least road in the present build: 221 m, the alternator.
  A wing that loses more than 0.42 of its downforce makes the driver spin, so it loses 0.40.
- *In the garage* `TeardownSheet.take` accepts a `Job`; it knows nothing of cases. `View.layOut` shows one unit alone, with the surface it has after what went wrong (`look.ts` changes bytes of colour,
  roughness, dirt and heat, never a shape). `unit.ts` finds the corner of a part from where it sits. During a job the car wears the colours of car B.
- *Measured* in headless Chrome at 1366x768: 95 % of the race's frames within 18.1 ms before a visit to the garage and 16.8 ms after it, no worker left alive; the suspension is complete 9 s after a click.

**Telemetry.** The drawer (key T) shows speed and time gap, or one quantity for all four wheels or both axles: brake pressure, disc and tyre temperature, suspension travel, body lean, slip, wheel load, engine,
steering on the straight. `quantities.ts` lists them. `Trail` keeps 28 channels for each of the last 2048 m, engine torque as its mean over a metre. The charts show 1500 m for speed and gap, 600 m for the others
and 250 m on the pad, where their scales follow the data.

**Two circuits.** A button under the map, on narrow screens under the picture, moves the race to Brands Hatch and back (`Session.moveTo`, from the next start on). The page stands still for a moment while it builds the scenery, and says so; both are kept afterwards.
Corners have their real names there, the gantry carries no real name, and the sources stand under the button. A recorded lap brings its circuit. A mystery fault always happens on the first one, so that a case is the same for
everybody. At the end of a lap with the flat-six the page compares it with the real Porsche's 1:23.168, and *Prove* states the comparison above.

**Sharing a lap.** The first lap after a start in Drive, inside the white lines and steered by a person all the way, is packed, unpacked and driven again in a worker; only then the Drive sheet offers it as a link
(`#lap=...`, which never reaches a server) or a file. A lap that comes in, by link, file or drop, is checked in the same way before anybody can race it. Car B then repeats it as a silent outline
(`Session.chase`, `Stage.ghost` = 1), with the firmware, engine and dials it was driven with; both cars can be rewound, and the ghost stays on its lap. Rewinds and slow motion are allowed and written on the lap.
`bun run lap <file or link>` makes the same check on the command line.

**Why did it do that?** A click on any chart, on a label above a car, the button *Why?* or the key Y stops the race and explains that moment: the decision in a sentence, one second around it, what the firmware believed beside
what was true, how it knew the speed, what it decided before and after, and the line of firmware that decided. `recorder.ts` keeps the last minute of each car, a sample every 2 ms, in 6.8 MB; `reasons.ts` has a sentence for every
reason, or it does not compile; `why-sheet.ts` is the panel. On the charts of brake pressure and engine a bar at the lower edge marks where a rule of the firmware stepped in, and a grey line on the front brakes shows what the
driver asked for. It works in replays and for the built-in broken firmwares, whose table shows how far belief and truth are apart. During an open mystery case it stays shut, because it would name the fault.

**Modes.** *Watch*: two builds or two dial settings race. *Drive*: take over car A. *Break*: faults on car B; car A stays healthy as the reference. *Prove*: run
the bench in the page, in web workers on half of the processor's threads, and watch a scenario on the pad (ABS-1 to 5, TRC-1 to 3, WSS-1, BRK-1, LAP-1 to 3; the rest show a result line). *Bring your
own*: each build name in the timing tower is a button that opens a file picker and accepts a dropped `.wasm`.

**Teardown.** *Teardown*, the last tab, shows the car in parts, down to screws, seals and bearing balls: 4,254 pieces of 765 kinds with the V8, about 2,027 of them
fasteners. The race stands still meanwhile and goes on when the tab is left. From 900 to 1099 px wide its controls stand above the tabs. Its shapes are given back to the memory a minute later.

| what one does | what happens |
|---|---|
| Take apart, slider | the car comes apart by system; with a system open, that system comes apart part by part. What goes furthest leaves first |
| click a part | names it, with its size or material and what it is there for |
| double click, Open | takes its system out of the car; inside a system, goes close to the part. Look closer picks a direction from which the part is not hidden |
| Show only this, a group's heading | leaves the rest out |
| Run | the engine turns at 4 to 600 rev/min, casings turn to glass, cylinders light up in firing order; Sound plays it |
| Cut open | a plane along length, width or height, from either side; cut faces are red |
| Find a part | narrows the list by name |
| engine list, Race this engine | swaps the engine and its exhaust; puts it into car A and goes to the grid |
| drag, right drag or shift, wheel or pinch | turn, move, come closer, towards what is under the pointer |
| arrows, + and -, Escape | turn, zoom, one step back |

*Parts.* A `Part` (`part.ts`) is a shape, the places where its copies sit, a specification and a reason. A place knows two ways out: `away` when its system comes apart,
`out` when the car does. Everything about an engine follows from its line in `engines.ts`: layout, bank angle, bore, stroke, crankshaft and firing order. `fit.ts` holds the
points where systems meet, so any engine fits the same car. The panels are cut from the surface of `scene/body.ts` and wear `scene/livery.ts`, so the assembled car is the one
that races.

*Shapes* are made on demand, in web workers on half of the processor's threads. Machined parts are turned, cut and swept in `shapes.ts`. Castings and forgings are described in
`sculpt.ts` as distances to a surface, which lets bodies flow into each other, and `crates/sculpt` turns them into triangles. `pack.ts` shares corners and adds two simpler
versions of each shape, at most 0.2 % and 1 % of its radius off. What can be seen is made first, from the outside in: body, wheels, brakes, suspension, chassis, then the rest.
Measured in headless Chrome: the painted car stands there after 6 s, all 761 shapes after 24 to 30 s.

*Light.* A photo studio instead of the circuit's sun: soft boxes, a floor that mirrors, one shader for metal, rubber, carbon and paint, and no textures from files. While something
moves, one quick picture follows the other. Once all is still, 48 pictures are added up, each with the camera shifted by a fraction of a pixel and the shadow cast from another
direction; that gives smooth edges, soft shadows and dark gaps. The budget for the race picture (draw calls, triangles) does not hold here.

*Speed.* A part is drawn in the simplest version that is at most 0.5 pixels off, and not at all below 0.7 pixels. For the assembled car
`lookout.ts` also leaves out what others hide: when all shapes are there it looks at the car once from each of 160 directions and draws what shows from any direction within 28
degrees. Added-up pictures show everything. Turning the whole car at 1600 x 900: about 35 pictures a second.

**Loading.** The page begins with the loading screen: the logo with its brake disc turning, one line that says what is being done, and a bar. `scripts/pack.ts` puts the script behind it, so
it shows as soon as the first kilobytes are there. Later steps say so before they start, because the page stands still while they run; the disc turns on, since the browser moves whole
elements without the page's help. The trees are painted while the graphics driver compiles the shaders. On a line of 10 Mbit/s the logo is there after 0.2 s, the race after about 3.2 s.
The same screen covers the page while another circuit is built.

**Picture.** `WebGLRenderer({ antialias: true })` straight to the canvas, `NeutralToneMapping`, no EffectComposer, bloom, `transmission` or clearcoat; glow is an additive
sprite. Drawing buffer at most 1.0 megapixel: pixelRatio = min(devicePixelRatio, sqrt(1e6 / (w h))). One light, a 1024 px shadow map that only the cars cast into. At most
80 draw calls and 500,000 triangles; trees, posts, wheels and stands are instanced. `Object3D.DEFAULT_UP.set(0, 0, 1)` before anything is created. Every material the session can
show, smoke and marks included, is in the scene from the start; the page awaits `renderer.compileAsync(scene, camera)`, draws one frame, and only then starts the race clock.
Step whole ticks, draw each car at its pose plus velocity times the leftover part of a tick, cap one frame's catch-up at 100 ms.

**Cameras**, C cycles, drag orbits. Body coordinates in metres, height above ground, horizontal angles:
- TV, default in Watch: at each corner, on the outside, 9 m beyond the white line, 4 m up; frames max(9, gap + 7) m around the pair at 60 % of the width, 8-50 deg; only the
  followed car once the gap exceeds 40 m; at least 3 s per shot.
- Chase, default in Drive: 5.9 m behind, 1.75 m up, looking 5 m ahead at 0.85 m; 70 deg, widening to 80 at 75 m/s; direction 40 % heading and 60 % direction of travel through a
  0.12 s lag, so slides show.
- Roof: (0.18, 0, 1.24) looking at (12, 0, 0.75), 76 deg.
- Wheel: (0.30, 1.75, 0.52) looking at (1.50, 0.86, 0.36), 58 deg. The view that shows a locked wheel next to ABS.

*Ghost*: when the cars' 4.6 x 2.05 m boxes, grown by 0.4 m, overlap, the car not being followed turns into a shell over 0.2 s: depth-only pass first, then its own colour with alpha
0.20 + 0.75 (1 - |n·v|)², no shadow.

**Car.** Built in code from half cross-sections at about 100 stations, mirrored. It must read as a GT3 car, not a toy: wing crowns above the bonnet valley, tyres filling the arches, splitter blade,
swan-neck wing, dark lower body, black mouth with a bulkhead behind it, painted tail with a dark light band and a six-strake diffuser, two yellow arcs on each tyre sidewall (the only thing that shows
whether a wheel is turning), one canvas texture for numbers, shut lines, ducts and louvres, and the build name on the sill: 'fw 1.0.0' or 'electronics off'.

**Effects.** Sliding power per wheel P = |fx slip max(|vx|, |omega| R, 1)| + |fy vx tan(alpha)|; k = clamp((P - 60 kW) / 240 kW, 0, 1). *Smoke*, asphalt only: 60 k puffs a second per wheel, life
1.8 s, growing from 0.5 to 3 m, at most 600 in one instanced mesh; off the road the same puffs in the colour of the ground, rate by speed. *Tyre marks*: quads 0.26 m wide every 0.25 m, opacity
0.75 sqrt(k), ring of 4096 per car, one draw call, 6 mm above the road. *Discs*: glow = smoothstep(430, 700, disc_temp + bar · gain · |omega| / 4000), gain 45 front and 26 rear. *Exhaust flame*: a
70 ms sprite at body (-2.10, ±0.15, 0.53 above ground) with every overrun pop and every upshift above 7500 rpm. *Brake lights* when `brake` > 0.02. *Wet*: darken the asphalt and lower its roughness.

**Sound.** Web Audio, no samples. A 'Turn sound on' button until the first click. Every audible event also has a visible tag.

| sound | made from | driven by |
|---|---|---|
| engine | `voice.ts`: `PeriodicWave`s at rpm / 120 Hz, so harmonic n is engine order n / 2, computed from every cylinder's firing angle, bank and header length; the far exhaust pipe at 0.55 and 8 cm later. Waves for low and high revs, load and overrun are mixed. Then tanh shaper, +5 dB at redline / 40 Hz, low-pass at 900 + 5200 load rpm / redline Hz, half of that with a turbo; without a turbo an intake wave through a band-pass at redline / 9.8 Hz | load = plate (1 - ign_cut) |
| turbo | one sine per turbocharger at up to 2700 sqrt(turbos / litres) Hz, band-passed noise at the same pitch, 0.25 s of noise at 2.6 kHz on lifting | boost follows plate x min(1, 1.6 rpm / redline), 0.35 s up, 0.6 s down |
| traction control, limiter | the same with every third ignition missing | gain min(1, 1.6 ign_cut) while gear > 0 |
| dead cylinder | the wave under load with one ignition missing in every cycle, which brings in the half engine orders | replaces the load waves while an ignition coil is broken |
| upshift | engine gain to 0.05 for 45 ms, then a 60 ms noise crack at 1.8 kHz | gear becomes 0 with brake = 0 |
| lift-off and downshift | 15-40 ms noise bursts through 700 Hz, 8-14 a second for 0.6 s | plate < 0.15 and rpm > 0.6 redline, half as strong with a turbo |
| gear whine | sine at 12.2 x mean rear omega Hz, -24 dB | omega |
| tyres | band-passed noise at 420 Hz, Q 4, or 260 Hz when \|slip\| > 0.6; slicks moan, they do not squeal | clamp((sat - 0.9) / 0.5, 0, 1) x fz / 4000, asphalt only |
| kerb, off road | pulses at \|vx\| / 0.3 Hz; noise below 350 Hz | surface 1; 2 or 3 |
| wind | noise below 400 + 12 v Hz, gain (v / 80)² | speed |

The output bends peaks above 0.6 and never exceeds 0.98. For trackside cameras multiply every frequency by 343 / (343 + rate of change of distance). The other car uses the engine rows only, at gain 1 / (1 + distance / 8).

**Driving.** Any driving key takes over car A from a rolling start (`start_s = -150`, `start_speed = 45`). Car B is the same build driven by the model at `drv_push = 0.85`, to chase. Arrows or WASD
drive, R puts the car back (`in_recover`), C changes camera, 1/2 and 3/4 turn the TC and ABS dials, M is sound. Gears stay automatic until Q or E is pressed. Every frame, from channels:

```
key = left - right
rate = key is 0 or opposes turn ? 7 : 3.5 (1 - 0.5 clamp((v - 20) / 50, 0, 1))
turn += clamp(key - turn, -rate dt, rate dt)
limit = min(0.42, 0.045 + 39.7 / v²)   // 8.3 deg at 72 km/h, 3.5 at 180, 3.0 at 250
drift = v > 3 ? atan2(vy + 1.463 yaw_rate, vx) + 0.2 (ay / v - yaw_rate) : 0   // expected 0.2 s ahead
in_steer = clamp((turn limit + sign(drift) 2 max(0, |drift| - 0.03)) / 0.42, -1, 1)
```

All three go to the car in steps of 1/256. Throttle and brake keys ramp from 0 to 1 in 0.10 and 0.12 s. There is no other assist: the firmware is the assist. On a gamepad the squared left stick replaces `turn` and the triggers are the pedals.

**Layout**, CSS pixels:

| | under 900 wide | 900-1599 | 1600 and up |
|---|---|---|---|
| margin | 10 | 16 | 24 |
| timing tower, top left | 206 wide | 248 | 300 |
| map, top right | 104 square | 168 | 240 |
| dash, bottom centre | 290x70 | 360x92 | 460x116 |
| gear / speed / gap digits | 42 / 26 / 17 | 56 / 34 / 20 | 72 / 44 / 25 |
| caption | 16, above the dash | 22, top centre | 28, top centre |
| text | 12 | 13 | 15 |
| tabs Watch, Drive, Break, Prove, Mystery, Teardown | row under the picture | bottom left | bottom left |
| telemetry | under the picture, two charts a row, each 150 high | drawer 128 high, key T | drawer 200 high |
| sheet for every tab but Watch | under the picture | 320 wide from the right, map moves into its header | 380 wide |

Under 900 px the picture is min(56.25vw, 58vh) high and stays put while the rest scrolls. Order of importance: (1) the cars; (2) one tag above each car with the single most important thing
happening to it, in this order: off the road, wheels locked, wheels spinning, limp or degraded, ABS, traction control, launch; shown for at least 0.6 s; (3) the gap in the tower; (4) dash of the followed car: gear,
speed, rpm, pedals; (5) map; (6) charts against distance; (7) trouble codes in words, bus load and the live CAN trace, in the Break sheet, and in the Mystery sheet with the codes behind a button that costs time.

Dark surfaces. Car A is always `#338ced`, car B always `#e76624`: livery, map, charts. Status colours only ever mean status and carry a label. Text wears text colours, never a car's.

**On the web.** `.github/workflows/page.yml` packs every version of `main` and `scripts/publish.ts` adds it to the branch `gh-pages`. A lap in a link comes out the same only with the car and the firmware it was driven
with, so each pair of `rig.wasm` and `ecu.wasm` has a folder of its own, `<sha of rig>-<sha of ecu>/`, that is never removed; a build that changes only the page replaces its own folder. The front page leads to the newest and
keeps what stands behind the `#`.

## 10. Simplifications

Brands Hatch is as wide as its asphalt shone in 2018; its kerbs, barriers, trees and buildings are invented. All engines share one friction curve and one gearbox, and a turbo has no wastegate, surge or speed of its own beyond a lag. No tyre camber, wear or aligning torque. No wind, ride-height or yaw effects on aero. No anti-dive or roll-centre geometry. Continuous ignition cut rather than individual cylinders. Cars are ghosts to
each other. Bus timing has 1 ms resolution and no arbitration.

In the teardown, engine figures are partly estimated, and no part is a copy of a real one. Gearbox, driveshafts, wiring and everything outside engine and exhaust are the same for all
engines: the gearbox shows one final drive, and with straight engines probe sockets on the rear loom may stay empty. The running engine shows motion and firing order, not gas or
heat. Pieces pass through each other on their way out.

## 11. House rules

- The least code that does the job. No options, layers or error handling nobody asked for. Full words in names.
- Comments say why, not what.
- `bun` and `bunx`, never npm, npx or node. `uv` for Python. Delete with `bunx rimraf`. No new dependencies without a reason in your report.
- Touch only the files you were given. Scratch files do not belong in the repository.
- The machine has 8 GB of memory and 8 cores. Checks and measurements finish within a minute; run independent ones side by side. At most one browser per agent, closed when done.
- Report measured numbers, including the bad ones.
