//! Calibration: everything the firmware knows about the car, and every tuning value. SI units, pressure in bar.
//! What belongs to the engine can be replaced by a coding message, see `coding`.
//! Wheels are FL, FR, RL, RR = 0..3.
use core::ops::RangeInclusive;

// ---- Tasks ---------------------------------------------------------------------------------

pub const FAST_MS: u32 = 2;
pub const MEDIUM_MS: u32 = 5;
pub const SLOW_MS: u32 = 10;
/// Fast and medium task periods, s.
pub const FAST_S: f32 = 0.002;
pub const MEDIUM_S: f32 = 0.005;

// ---- Car -----------------------------------------------------------------------------------

pub const MASS_KG: f32 = 1365.0;
pub const WHEELBASE_M: f32 = 2.66;
/// Front axle ahead of the centre of gravity, m.
pub const FRONT_AXLE_X_M: f32 = 1.463;
/// Lateral wheel position, m, left positive.
pub const WHEEL_Y_M: [f32; 4] = [0.84, -0.84, 0.83, -0.83];
/// Aerodynamic drag, N per (m/s)².
pub const DRAG: f32 = 0.67;
pub const ROLLING_RESISTANCE_N: f32 = 160.0;
/// Full lock at the road wheels, rad.
pub const FULL_LOCK_RAD: f32 = 0.42;

pub const FRONT_RADIUS_M: f32 = 0.340;
pub const REAR_RADIUS_M: f32 = 0.354;
pub const FRONT_WHEEL_INERTIA: f32 = 1.5; // kg m²
pub const REAR_WHEEL_INERTIA: f32 = 1.9; // kg m²

// ---- Brakes --------------------------------------------------------------------------------

/// Brake torque per caliper pressure, N m/bar.
pub const FRONT_BRAKE_GAIN: f32 = 45.0;
pub const REAR_BRAKE_GAIN: f32 = 26.0;
/// Rear line pressure as a share of the front.
pub const REAR_LINE_SHARE: f32 = 0.754;
/// Front line pressure at full pedal, bar.
pub const FULL_PEDAL_BAR: f32 = 110.0;
/// Share of a pressure change the hydraulics complete in one fast task: 1 - exp(-2 ms / lag).
pub const CALIPER_FILL: f32 = 0.153_5; // 12 ms rising
pub const CALIPER_BLEED: f32 = 0.221_2; // 8 ms falling

// ---- Engine and driveline ------------------------------------------------------------------

pub const ENGINE_INERTIA: f32 = 0.12; // kg m²
pub const DRIVELINE_EFFICIENCY: f32 = 0.92;
pub const CLUTCH_CAPACITY_NM: f32 = 900.0;
pub const FINAL_DRIVE: f32 = 4.05;
/// Engine turns per wheel turn, final drive included, first to sixth.
pub const OVERALL_RATIO: [f32; 6] = [12.96, 8.91, 6.885, 5.589, 4.698, 4.05];
pub const TOP_GEAR: u8 = 6;
pub const RPM_PER_RAD_S: f32 = 9.549_297;
/// Throttle actuator, command to plate, s.
pub const PLATE_LAG_S: f32 = 0.025;
/// Plate to cylinder charge, s.
pub const INTAKE_LAG_S: f32 = 0.025;
/// Net full-load torque, N m, over engine speed, rpm.
pub const TORQUE_MAP: [(f32, f32); 15] = [
    (0.0, 0.0),
    (1000.0, 250.0),
    (2000.0, 330.0),
    (3000.0, 390.0),
    (4000.0, 430.0),
    (5000.0, 460.0),
    (6000.0, 480.0),
    (6500.0, 485.0),
    (7000.0, 478.0),
    (7500.0, 462.0),
    (8000.0, 440.0),
    (8500.0, 408.0),
    (9000.0, 360.0),
    (9500.0, 280.0),
    (10000.0, 150.0),
];

/// Index of the greatest torque in the map.
pub const TORQUE_PEAK: usize = 7;

/// Friction torque of the engine, N m.
pub fn engine_friction(rpm: f32) -> f32 {
    18.0 + 0.0075 * rpm
}

/// What a coding message may ask for. Wide enough for any engine that fits, narrow enough to refuse nonsense.
pub const CODED_REV_LIMIT: RangeInclusive<f32> = 5000.0..=10_000.0;
pub const CODED_LAUNCH_RPM: RangeInclusive<f32> = 3000.0..=8000.0;
/// Without boost, N m.
pub const CODED_PEAK_TORQUE: RangeInclusive<f32> = 100.0..=CLUTCH_CAPACITY_NM;
pub const CODED_PEAK_TORQUE_RPM: RangeInclusive<f32> = 2000.0..=9000.0;
pub const CODED_SHARE_AT_LIMIT: RangeInclusive<f32> = 0.4..=1.0;
pub const CODED_INERTIA: RangeInclusive<f32> = 0.05..=0.30;
pub const CODED_FINAL_DRIVE: RangeInclusive<f32> = 2.5..=5.0;

// ---- Receive supervision -------------------------------------------------------------------

pub const LOST_AFTER_PERIODS: u32 = 10;
pub const BACK_AFTER_FRAMES: u32 = 20;

// ---- Reference speed -----------------------------------------------------------------------

/// A wheel that gains speed faster than this is spinning up from a lock, m/s²: the car itself cannot.
/// Measured through a filter, s, because a slow wheel's reading stands still between two teeth.
pub const SPINNING_UP_RATE: f32 = 15.0;
pub const SPINNING_UP_LAG_S: f32 = 0.020;
/// Front line pressure above which the wheels may slip and the reference coasts, bar.
pub const BRAKING_BAR: f32 = 2.0;
/// The tyres need this long after the brakes let go before the wheels are a reference again.
pub const COAST_AFTER_RELEASE_MS: u32 = 100;
/// Observer gains per fast task: 4 rad/s, critically damped.
pub const OBSERVER_SPEED_GAIN: f32 = 0.016;
pub const OBSERVER_OFFSET_GAIN: f32 = 0.032; // 1/s
/// Rolling wheels stay this close to the reference, m/s. More is a wheel locking before the brake signal says so,
/// and must not be learnt as an accelerometer offset.
pub const OBSERVER_ERROR_LIMIT: f32 = 0.3;
/// Off the brakes the front wheels are right in the end. If the reference is this far away, m/s, for so long, ms, it
/// starts again from them: in a spin the accelerometer reads the rotation as well.
pub const OBSERVER_LOST_ERROR: f32 = 2.0;
pub const OBSERVER_LOST_MS: u32 = 300;
/// Largest accelerometer offset worth believing (bias plus a 15 % gradient), m/s².
pub const OFFSET_LIMIT: f32 = 1.5;
/// How fast a faster wheel may pull the reference up on the brakes, m/s². A wheel overshoots as it spins up.
pub const CLIMB_LIMIT: f32 = 1.5;
/// Accelerometer filter, sampling and bus delay, less the age of the wheel speeds it is compared with, s.
pub const ACCELEROMETER_LAG_S: f32 = 0.005;
/// A front wheel is rolling freely if its brake torque stayed below this, N m, for the window, ms, ...
/// Ice at a tenth of dry grip holds a front wheel against 150 N m, so that much would pass a slipping wheel.
pub const ROLLING_TORQUE_NM: f32 = 40.0;
pub const ROLLING_WINDOW_MS: u32 = 40;
/// ... and it changed speed as the car did to within this, m/s.
pub const ROLLING_TOLERANCE: f32 = 0.2;
/// Slower than this a wheel may be standing, m/s: its reading creeps down until the next tooth passes, as if it rolled.
pub const ROLLING_MIN_SPEED: f32 = 1.5;
pub const STANDSTILL_WHEEL_SPEED: f32 = 0.3; // m/s
pub const STANDSTILL_ACCELERATION: f32 = 1.5; // m/s²
pub const STANDSTILL_MS: u32 = 200;

// ---- Power-up ------------------------------------------------------------------------------

/// First brake pressure above which the wheels may already be locked, bar.
pub const POWER_UP_BRAKED_BAR: f32 = 3.0;
/// Time a locked wheel needs to spin up with its valve open where there is grip, and the longest wait where there is not.
pub const POWER_UP_RELEASE_MS: u32 = 120;
pub const POWER_UP_RELEASE_LIMIT_MS: u32 = 1000;
/// A wheel slower than this share of the fastest one is still locked.
pub const POWER_UP_LOCKED_SHARE: f32 = 0.5;

// ---- ABS -----------------------------------------------------------------------------------

/// Dial position until the first `Dash` frame, for ABS and traction control.
pub const DEFAULT_DIAL: u8 = 5;

/// Slip both controllers aim for at a dial position of 1..=11.
pub fn slip_target(dial: u8) -> f32 {
    0.1975 - 0.0125 * f32::from(dial.min(11))
}

pub const ABS_MIN_SPEED: f32 = 3.0; // m/s
/// Pressure per wheel-speed error, bar per m/s.
pub const ABS_GAIN: f32 = 7.0;
/// Filter time constant of the pressure the road can hold, s.
pub const ABS_ROAD_LAG_S: f32 = 0.005;
/// The valves act once they would hold the caliper this far below the line, bar.
pub const ABS_ACTIVE_MARGIN_BAR: f32 = 1.0;
/// Pressure of a wheel without a sensor as a share of what the other one on its axle stands. A locked tyre keeps
/// 78 % of its grip, so below that it always spins up again.
pub const BLIND_SHARE: f32 = 0.75;
/// On the inside of a bend a blind rear wheel is unloaded and stands less, by this share per m/s² of lateral
/// acceleration, down to the least share.
pub const BLIND_REAR_UNLOADING: f32 = 0.05;
pub const BLIND_REAR_LEAST: f32 = 0.1;

// ---- Traction control ----------------------------------------------------------------------

pub const TC_BANDWIDTH: f32 = 40.0; // rad/s
pub const TC_ROAD_LAG_S: f32 = 0.020;
/// Slip speed always allowed, m/s: the wheel-speed signal is too coarse for less.
pub const TC_MIN_SLIP_SPEED: f32 = 0.8;
/// The target shrinks with lateral acceleration, because the tyre has one grip for both directions, 1/(m/s²).
pub const TC_LATERAL_TIGHTENING: f32 = 0.04;
pub const TC_LATERAL_FLOOR: f32 = 0.25;

// ---- Launch and clutch ---------------------------------------------------------------------

pub const LAUNCH_RPM: f32 = 6500.0;
pub const LAUNCH_MAX_SPEED: f32 = 1.0; // m/s
/// Ignition cut per engine-speed error while armed, 1/rpm.
pub const LAUNCH_HOLD_GAIN: f32 = 1.0 / 600.0;
/// Clutch torque per engine-speed error while slipping, N m/rpm.
pub const LAUNCH_CLUTCH_GAIN: f32 = 0.35;
/// Clutch torque until the rear wheels give a usable reading, N m.
pub const LAUNCH_BLIND_NM: f32 = 420.0;
pub const LAUNCH_BLIND_SPEED: f32 = 0.5; // m/s
/// The clutch closes once the engine is this close to the shaft, rpm.
pub const CLUTCH_MATCHED_RPM: f32 = 150.0;
/// A launch with the accelerator below this is called off.
pub const LAUNCH_MIN_PEDAL: f32 = 0.2;
/// Clutch closing time with traction control switched off, ms.
pub const CLUTCH_DUMP_MS: f32 = 60.0;
pub const CLUTCH_OPEN_RPM: f32 = 1500.0;
pub const CLUTCH_CLOSED_RPM: f32 = 2200.0;

// ---- Gears ---------------------------------------------------------------------------------

/// A downshift may bring the engine this close to the rev limit, rpm.
pub const DOWNSHIFT_MARGIN_RPM: f32 = 100.0;
/// The intake needs this long to fill; neutral alone lasts only 45 ms.
pub const BLIP_FILL_MS: u32 = 50;
pub const REFUSED_CODE_MS: u32 = 500;

// ---- Torque arbitration --------------------------------------------------------------------

pub const REV_LIMIT_RPM: f32 = 9000.0;
/// The limiter cuts more and more over this range below the limit, rpm.
pub const REV_LIMIT_RANGE: f32 = 200.0;
/// Intake flow above the demand that ignition leaves alone; hides the noise of the plate sensor.
pub const FLOW_TOLERANCE: f32 = 0.02;
/// Plate opening allowed without a `Powertrain` frame.
pub const BLIND_ENGINE_PLATE: f32 = 0.5;

// ---- Diagnosis -----------------------------------------------------------------------------

pub const PEDAL_DIFFERENCE: f32 = 0.10;
pub const PEDAL_RELEASED: f32 = 0.05;
pub const PLATE_EXCESS: f32 = 0.10;
/// Time a pedal or plate disagreement must last.
pub const DISAGREEMENT_MS: u32 = 100;

/// Engine and rear wheels turn at a fixed ratio while the clutch is closed. If it differs from the known one by more than this
/// share for so long, the engine is not the one the firmware works for. A coding would have come twice in that time.
pub const RATIO_TOLERANCE: f32 = 0.05;
pub const WRONG_RATIO_MS: u32 = 250;
pub const RATIO_CHECK_MIN_RPM: f32 = 2500.0;

/// Readings of the engine speed, one every 5 ms, before the search for a dead cylinder begins: a gear change still rings.
pub const MISFIRE_SETTLE: u32 = 20;
/// Readings in one search, 1 s: 60 to 130 turns of the crankshaft.
pub const MISFIRE_WINDOW: u32 = 200;
/// Ripple once per camshaft turn that no healthy engine makes, rpm. Healthy engines stay below half of it, also on kerbs; one dead
/// cylinder of twelve in the longest gear makes more than twice as much.
pub const MISFIRE_RIPPLE_RPM: f32 = 3.0;
/// Below this throttle a cylinder is worth too little to tell.
pub const MISFIRE_MIN_PLATE: f32 = 0.5;

/// Rev limit for an engine of which nothing is known: 300 below the lowest redline of all that fit the car, rpm.
pub const UNKNOWN_ENGINE_RPM: f32 = 6500.0;

pub const SENSOR_CHECK_MIN_SPEED: f32 = 3.0; // m/s
pub const DEAD_MS: u32 = 10;
pub const FROZEN_MS: u32 = 60;
/// A healthy sensor repeats itself until the next tooth passes, 46 mm of travel at the speed it reports; plus a margin, m.
pub const FROZEN_TRAVEL: f32 = 0.06;
/// A standing wheel's reading creeps down so slowly below this that it repeats itself, m/s.
pub const FROZEN_MIN_SPEED: f32 = 0.15;
/// Speed the car must have gained or lost while a reading stood still, m/s.
/// Trail-braking takes a healthy wheel through a minimum of speed, where it repeats itself while the car loses 0.7.
pub const FROZEN_CAR_CHANGE: f32 = 1.0;
/// Change in one frame that no brake or engine torque can cause, m/s. Spinning up after a lock can read 7.
pub const IMPOSSIBLE_STEP: f32 = 8.0;
/// Change in one frame that is suspicious when it repeats, m/s.
pub const ERRATIC_STEP: f32 = 4.0;
pub const ERRATIC_COUNT: u32 = 4;
/// Frames looked back on, one bit each.
pub const ERRATIC_WINDOW: u32 = (1 << 20) - 1;
/// A wheel whose sensor froze may have locked unseen: open its caliper this long.
pub const FROZEN_RELEASE_MS: u32 = 60;
/// Time off the brakes a reading must agree with the reference to be trusted again.
pub const TRUST_AGAIN_MS: u32 = 1000;
pub const TRUST_TOLERANCE: f32 = 0.5; // m/s, plus
pub const TRUST_TOLERANCE_SHARE: f32 = 0.03;
