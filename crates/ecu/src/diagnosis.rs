//! The one place where faults are judged: which wheel-speed sensors, pedals and throttle plate can be believed,
//! what the engine may still do, and what the driver is told.
use crate::cal;
use crate::comms::Receivers;
use crate::launch::engagement;
use crate::misfire::Misfire;
use crate::reasons::Reason;
use crate::torque::Limit;
use crate::wheels::{Trust, Turn, Wheels};
use bus::{Driver, dtc};

pub struct Diagnosis {
    sensors: [SensorCheck; 4],
    /// Latched until both pedal sensors read released.
    pedals_disagree: bool,
    pedals_ms: u32,
    /// Where a healthy actuator has the plate by now; it trails the command.
    expected_plate: f32,
    plate_ms: u32,
    /// The last coding made no sense.
    coding_refused: bool,
    /// Latched until a coding is accepted.
    wrong_ratio: bool,
    wrong_ratio_ms: u32,
    /// Engine and wheels have turned at the right ratio, so it is the right engine: engines are not changed on the road.
    ratio_proven: bool,
    right_ratio_ms: u32,
    /// Latched until the next power-up.
    clutch_slips: bool,
    pub misfire: Misfire,
}

/// What a wheel-speed reading is judged against.
pub struct CarState {
    pub speed: f32,
    pub acceleration: f32,
    pub braking: bool,
    pub turn: Turn,
}

impl Diagnosis {
    pub const fn new() -> Self {
        Self {
            sensors: [SensorCheck::NEW; 4],
            pedals_disagree: false,
            pedals_ms: 0,
            expected_plate: 0.0,
            plate_ms: 0,
            coding_refused: false,
            wrong_ratio: false,
            wrong_ratio_ms: 0,
            ratio_proven: false,
            right_ratio_ms: 0,
            clutch_slips: false,
            misfire: Misfire::new(),
        }
    }

    /// On every wheel-speed frame, `elapsed_ms` after the last one.
    pub fn check_wheels(&mut self, wheels: &Wheels, car: &CarState, elapsed_ms: u32) {
        for i in 0..4 {
            let implied = car.turn.car_speed(i, wheels.speed[i]);
            self.sensors[i].update(
                wheels.speed[i],
                wheels.speed[i ^ 1],
                implied,
                car,
                elapsed_ms,
            );
        }
    }

    pub fn trust(&self, rx: &Receivers) -> [Trust; 4] {
        if rx.wheel_speeds.is_lost() {
            return [Trust::Doubtful; 4];
        }
        core::array::from_fn(|i| self.sensors[i].trust())
    }

    /// Every medium task.
    pub fn check_pedals(&mut self, driver: Option<&Driver>) {
        let Some(driver) = driver else {
            self.pedals_ms = 0;
            return;
        };
        let disagree = (driver.pedal_a - driver.pedal_b).abs() > cal::PEDAL_DIFFERENCE;
        self.pedals_ms = lasting(self.pedals_ms, disagree, cal::MEDIUM_MS);
        if self.pedals_ms >= cal::DISAGREEMENT_MS {
            self.pedals_disagree = true;
        } else if driver.pedal_a.max(driver.pedal_b) < cal::PEDAL_RELEASED {
            self.pedals_disagree = false;
        }
    }

    /// Every medium task. `measured` is `None` while the powertrain is silent.
    pub fn check_plate(&mut self, measured: Option<f32>, commanded: f32) {
        self.expected_plate += (commanded - self.expected_plate) * cal::MEDIUM_S / cal::PLATE_LAG_S;
        let highest = commanded.max(self.expected_plate) + cal::PLATE_EXCESS;
        let open = measured.is_some_and(|plate| plate > highest);
        self.plate_ms = lasting(self.plate_ms, open, cal::MEDIUM_MS);
    }

    /// On every coding until one is accepted.
    pub fn coding_heard(&mut self, accepted: bool) {
        self.coding_refused = !accepted;
        if accepted {
            self.wrong_ratio = false;
        }
    }

    /// Every medium task. `matching` is the engine speed the rear wheels stand for, `None` unless the clutch is closed.
    pub fn check_ratio(&mut self, rpm: f32, matching: Option<f32>) {
        let matching = matching.filter(|&matching| matching > cal::RATIO_CHECK_MIN_RPM);
        let off = matching
            .is_some_and(|matching| (rpm - matching).abs() > cal::RATIO_TOLERANCE * matching);
        let right = matching.is_some() && !off;
        self.right_ratio_ms = lasting(self.right_ratio_ms, right, cal::MEDIUM_MS);
        self.ratio_proven |= self.right_ratio_ms >= cal::WRONG_RATIO_MS;
        self.wrong_ratio_ms = lasting(self.wrong_ratio_ms, off, cal::MEDIUM_MS);
        let late = self.wrong_ratio_ms >= cal::WRONG_RATIO_MS;
        self.wrong_ratio |= late && !self.ratio_proven;
        self.clutch_slips |= late && self.ratio_proven;
    }

    /// A slipping clutch lets the engine speed jump, which says nothing about its cylinders.
    pub fn ratio_holds(&self) -> bool {
        self.wrong_ratio_ms == 0
    }

    pub fn engine_is_unknown(&self) -> bool {
        self.wrong_ratio
    }

    fn plate_stuck(&self) -> bool {
        self.plate_ms >= cal::DISAGREEMENT_MS
    }

    /// What is wrong with a wheel-speed sensor.
    pub fn sensor_why(&self) -> [Reason; 4] {
        core::array::from_fn(|i| self.sensors[i].why)
    }

    /// Slip can only be controlled with at least three wheels in view.
    pub fn slip_control_possible(&self, rx: &Receivers) -> bool {
        !rx.wheel_speeds.is_lost() && self.sensors.iter().filter(|s| s.faulty).count() < 2
    }

    /// What the engine may still do. `rpm` is the best available engine speed.
    pub fn engine_limit(&self, rx: &Receivers, rpm: f32) -> Limit {
        let no_torque = |why| Limit {
            why,
            ..Limit::NO_TORQUE
        };
        if rx.driver.is_lost() {
            no_torque(Reason::PedalsLost)
        } else if self.pedals_disagree {
            no_torque(Reason::PedalsDisagree)
        } else if self.plate_stuck() {
            Limit::cut(1.0, Reason::ThrottleJammed)
        } else if rx.powertrain.is_lost() {
            // Engine speed is known through a closed clutch only; with an open one nothing would limit it.
            Limit {
                plate: cal::BLIND_ENGINE_PLATE * engagement(rpm),
                ignition_cut: 0.0,
                why: Reason::EngineUnseen,
            }
        } else {
            Limit::NONE
        }
    }

    pub fn codes(&self, rx: &Receivers, downshift_refused: bool) -> u16 {
        [
            (self.sensors[0].faulty, dtc::WHEEL_FL),
            (self.sensors[1].faulty, dtc::WHEEL_FR),
            (self.sensors[2].faulty, dtc::WHEEL_RL),
            (self.sensors[3].faulty, dtc::WHEEL_RR),
            (rx.wheel_speeds.is_lost(), dtc::LOST_WHEEL_SPEEDS),
            (rx.imu.is_lost(), dtc::LOST_IMU),
            (rx.driver.is_lost(), dtc::LOST_DRIVER),
            (rx.powertrain.is_lost(), dtc::LOST_POWERTRAIN),
            (rx.dash.is_lost(), dtc::LOST_DASH),
            (self.pedals_disagree, dtc::PEDAL_MISMATCH),
            (downshift_refused, dtc::DOWNSHIFT_REFUSED),
            (self.plate_stuck(), dtc::THROTTLE_STUCK),
            (self.coding_refused || self.wrong_ratio, dtc::WRONG_ENGINE),
            (self.misfire.found, dtc::MISFIRE),
            (self.clutch_slips, dtc::CLUTCH_SLIPS),
        ]
        .into_iter()
        .filter(|(present, _)| *present)
        .fold(0, |codes, (_, code)| codes | code)
    }
}

/// 0 normal, 1 degraded, 2 limp.
pub fn mode(codes: u16) -> u8 {
    const LIMP: u16 = dtc::LOST_DRIVER | dtc::PEDAL_MISMATCH | dtc::THROTTLE_STUCK;
    // Worn parts are reported, but the driver keeps all the power that is left.
    const HARMLESS: u16 =
        dtc::LOST_DASH | dtc::DOWNSHIFT_REFUSED | dtc::MISFIRE | dtc::CLUTCH_SLIPS;
    if codes & LIMP != 0 {
        2
    } else {
        u8::from(codes & !HARMLESS != 0)
    }
}

/// Time a condition has held without a break.
fn lasting(so_far_ms: u32, holds: bool, elapsed_ms: u32) -> u32 {
    if holds {
        so_far_ms.saturating_add(elapsed_ms)
    } else {
        0
    }
}

/// Watches one wheel-speed sensor. A locking wheel is no fault and must not look like one: its reading falls
/// steadily and never reaches exactly zero.
struct SensorCheck {
    /// `None` until the first one: at power-up it may be anything.
    reading: Option<f32>,
    faulty: bool,
    impossible: bool,
    /// One bit per frame, newest first: the reading changed suspiciously fast.
    erratic_history: u32,
    zero_ms: u32,
    unchanged_ms: u32,
    /// Speed the car gained while the reading did not change.
    car_change: f32,
    release_ms: u32,
    plausible_ms: u32,
    why: Reason,
}

impl SensorCheck {
    const NEW: Self = Self {
        reading: None,
        faulty: false,
        impossible: false,
        erratic_history: 0,
        zero_ms: 0,
        unchanged_ms: 0,
        car_change: 0.0,
        release_ms: 0,
        plausible_ms: 0,
        why: Reason::Nothing,
    };

    /// `partner` is the reading of the other wheel on the axle, `implied` the car speed this one stands for.
    fn update(
        &mut self,
        reading: f32,
        partner: f32,
        implied: f32,
        car: &CarState,
        elapsed_ms: u32,
    ) {
        let step = (reading - self.reading.unwrap_or(reading)).abs();
        self.reading = Some(reading);
        self.release_ms = self.release_ms.saturating_sub(elapsed_ms);
        if car.speed.max(partner) <= cal::SENSOR_CHECK_MIN_SPEED {
            *self = Self {
                reading: self.reading,
                faulty: self.faulty,
                why: self.why,
                ..Self::NEW
            };
            return;
        }

        let zero = reading == 0.0;
        self.zero_ms = lasting(self.zero_ms, zero, elapsed_ms);
        self.unchanged_ms = lasting(self.unchanged_ms, step == 0.0, elapsed_ms);
        self.car_change = if step == 0.0 {
            self.car_change + car.acceleration * elapsed_ms as f32 * 0.001
        } else {
            0.0
        };
        let leap = u32::from(step > cal::ERRATIC_STEP);
        self.erratic_history = (self.erratic_history << 1 | leap) & cal::ERRATIC_WINDOW;
        self.impossible = zero || step > cal::IMPOSSIBLE_STEP;

        let dead = self.zero_ms >= cal::DEAD_MS;
        let erratic = self.erratic_history.count_ones() >= cal::ERRATIC_COUNT;
        // How far the wheel must have rolled since, if the reading is true.
        let travel = reading * self.unchanged_ms as f32 * 0.001;
        let frozen = self.unchanged_ms >= cal::FROZEN_MS
            && travel > cal::FROZEN_TRAVEL
            && reading >= cal::FROZEN_MIN_SPEED
            && self.car_change.abs() > cal::FROZEN_CAR_CHANGE;
        if frozen && !self.faulty {
            self.release_ms = cal::FROZEN_RELEASE_MS;
        }
        if dead || erratic || frozen {
            self.faulty = true;
            self.plausible_ms = 0;
            self.why = if dead {
                Reason::SensorDead
            } else if frozen {
                Reason::SensorFrozen
            } else {
                Reason::SensorErratic
            };
        } else {
            self.recover(implied, car, elapsed_ms);
            if !self.faulty {
                self.why = if self.impossible {
                    Reason::SensorInDoubt
                } else {
                    Reason::Nothing
                };
            }
        }
    }

    fn recover(&mut self, implied: f32, car: &CarState, elapsed_ms: u32) {
        let tolerance = cal::TRUST_TOLERANCE + cal::TRUST_TOLERANCE_SHARE * car.speed;
        // A frozen reading is plausible for as long as the car keeps its speed.
        let moving = self.unchanged_ms < cal::FROZEN_MS;
        let plausible = !car.braking && moving && (implied - car.speed).abs() < tolerance;
        self.plausible_ms = lasting(self.plausible_ms, plausible, elapsed_ms);
        if self.plausible_ms >= cal::TRUST_AGAIN_MS {
            self.faulty = false;
        }
    }

    fn trust(&self) -> Trust {
        match (self.faulty, self.release_ms > 0, self.impossible) {
            (true, true, _) => Trust::FaultyMaybeLocked,
            (true, false, _) => Trust::Faulty,
            (false, _, true) => Trust::Doubtful,
            (false, _, false) => Trust::Good,
        }
    }
}
