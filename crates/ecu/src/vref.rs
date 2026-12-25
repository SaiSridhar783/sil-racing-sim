//! Reference speed: how fast the car itself moves while its wheels slip.
//!
//! Off the brakes the front wheels roll freely and show it; an observer follows them and learns what the
//! accelerometer adds to the truth. On the brakes every wheel slips, so the reference integrates the corrected
//! accelerometer and the wheels may only correct it in two ways that slip cannot fake.
use crate::cal;
use crate::reasons::Reason;
use crate::signals::Signals;
use crate::wheels::Wheels;

pub struct ReferenceSpeed {
    speed: f32,
    /// What the accelerometer reads too much: bias plus gradient, m/s².
    offset: f32,
    acceleration: f32,
    started: bool,
    since_braking_ms: u32,
    /// Time the front wheels have contradicted the reference off the brakes.
    lost_ms: u32,
    /// Of the front wheels. The engine can drag a rear wheel along at a steady slip, which looks like rolling.
    rolling: [RollingCheck; 2],
    standing_ms: u32,
    /// Where the speed comes from.
    pub why: Reason,
}

impl ReferenceSpeed {
    pub const fn new() -> Self {
        Self {
            speed: 0.0,
            offset: 0.0,
            acceleration: 0.0,
            started: false,
            since_braking_ms: cal::COAST_AFTER_RELEASE_MS + cal::FAST_MS,
            lost_ms: 0,
            rolling: [RollingCheck::NEW; 2],
            standing_ms: 0,
            why: Reason::Nothing,
        }
    }

    /// Speed of the car now, m/s. The integral trails the car by the age of the acceleration it is fed with.
    pub fn speed(&self) -> f32 {
        (self.speed + self.acceleration * cal::ACCELEROMETER_LAG_S).max(0.0)
    }

    /// Rate of change of the car's speed, m/s²: the accelerometer without its offset.
    pub fn acceleration(&self) -> f32 {
        self.acceleration
    }

    /// Every fast task once a wheel-speed frame has been received. `caliper_nm` is the modelled brake torque;
    /// `spinning_up` means the valves were opened at power-up and the wheels are regaining speed.
    pub fn update(
        &mut self,
        s: &Signals,
        wheels: &Wheels,
        caliper_nm: [f32; 4],
        spinning_up: bool,
    ) {
        let implied: [Option<f32>; 4] = core::array::from_fn(|i| {
            wheels
                .is_good(i)
                .then(|| s.turn.car_speed(i, wheels.speed[i]))
        });
        let fastest = max(implied);

        self.acceleration = s.measured_ax.map_or(s.assumed_ax, |ax| ax - self.offset);
        if spinning_up || !self.started {
            self.why = Reason::FastestWheel;
            if let Some(fastest) = fastest {
                self.speed = fastest;
                self.started = true;
            }
            return;
        }

        self.speed += self.acceleration * cal::FAST_S;
        if s.driver.brake_bar > cal::BRAKING_BAR {
            self.since_braking_ms = 0;
        } else if !self.waits_for_front(wheels) {
            self.since_braking_ms = self.since_braking_ms.saturating_add(cal::FAST_MS);
        }
        // Driven wheels never read low off the brakes, so the slower one replaces a missing front axle.
        let front = max([implied[0], implied[1]]).or(min(implied[2], implied[3]));
        let coasting = self.since_braking_ms < cal::COAST_AFTER_RELEASE_MS;
        self.why = match (coasting || front.is_none(), s.measured_ax.is_some()) {
            (false, _) => Reason::FrontWheels,
            (true, true) => Reason::Accelerometer,
            (true, false) => Reason::BrakePressure,
        };
        if coasting {
            self.climb(fastest);
            let rolling = self.rolling_wheels([implied[0], implied[1]], wheels, caliper_nm);
            if rolling.is_some() {
                self.why = Reason::WheelRolls;
            }
            self.speed = rolling.unwrap_or(self.speed);
        } else {
            // A window must not reach back to the time before the brakes.
            for (check, speed) in self.rolling.iter_mut().zip(wheels.speed) {
                check.restart(speed);
            }
            if self.since_braking_ms < cal::COAST_AFTER_RELEASE_MS + cal::FAST_MS {
                self.speed = front.unwrap_or(self.speed);
            } else if let Some(front) = front {
                self.observe(front, s.measured_ax.is_some());
            }
        }
        if self.is_standing(wheels) {
            self.why = Reason::Standing;
            self.speed = 0.0;
        }
        self.speed = self.speed.max(0.0);
    }

    /// The coast is over, but a front wheel that the driver had locked is still spinning up.
    fn waits_for_front(&self, wheels: &Wheels) -> bool {
        self.since_braking_ms + cal::FAST_MS == cal::COAST_AFTER_RELEASE_MS
            && (wheels.spins_up(0) || wheels.spins_up(1))
    }

    fn observe(&mut self, front: f32, learn: bool) {
        let error = front - self.speed;
        self.lost_ms = if error.abs() > cal::OBSERVER_LOST_ERROR {
            self.lost_ms + cal::FAST_MS
        } else {
            0
        };
        if self.lost_ms >= cal::OBSERVER_LOST_MS {
            // The offset learnt on the way here is as wrong as the speed.
            (self.speed, self.offset, self.lost_ms) = (front, 0.0, 0);
            self.why = Reason::StartsAgain;
            return;
        }
        let error = error.clamp(-cal::OBSERVER_ERROR_LIMIT, cal::OBSERVER_ERROR_LIMIT);
        self.speed += cal::OBSERVER_SPEED_GAIN * error;
        if learn {
            self.offset = (self.offset - cal::OBSERVER_OFFSET_GAIN * error)
                .clamp(-cal::OFFSET_LIMIT, cal::OFFSET_LIMIT);
        }
    }

    /// No braked wheel can outrun the car for long, so a faster wheel means the reference is too low.
    fn climb(&mut self, fastest: Option<f32>) {
        let missing = fastest.map_or(0.0, |fastest| fastest - self.speed);
        self.speed += missing.clamp(0.0, cal::CLIMB_LIMIT * cal::FAST_S);
    }

    /// Without this a reference that is too high would keep the brakes released for good.
    fn rolling_wheels(
        &mut self,
        implied: [Option<f32>; 2],
        wheels: &Wheels,
        caliper_nm: [f32; 4],
    ) -> Option<f32> {
        let change = self.acceleration * cal::FAST_S;
        max::<2>(core::array::from_fn(|i| {
            let rolling = self.rolling[i].update(wheels.speed[i], caliper_nm[i], change);
            implied[i].filter(|_| rolling)
        }))
    }

    fn is_standing(&mut self, wheels: &Wheels) -> bool {
        let quiet = wheels
            .speed
            .iter()
            .all(|w| *w < cal::STANDSTILL_WHEEL_SPEED)
            && self.acceleration.abs() < cal::STANDSTILL_ACCELERATION;
        self.standing_ms = if quiet {
            self.standing_ms.saturating_add(cal::FAST_MS)
        } else {
            0
        };
        self.standing_ms >= cal::STANDSTILL_MS
    }
}

/// Finds a wheel that rolls freely although the driver brakes: its caliper has been almost open for a whole
/// window and it changed speed exactly as the car did.
#[derive(Clone, Copy)]
struct RollingCheck {
    window_ms: u32,
    speed_at_start: f32,
    car_change: f32,
}

impl RollingCheck {
    const NEW: Self = Self {
        window_ms: 0,
        speed_at_start: 0.0,
        car_change: 0.0,
    };

    fn update(&mut self, speed: f32, caliper_nm: f32, car_change: f32) -> bool {
        if caliper_nm > cal::ROLLING_TORQUE_NM || speed < cal::ROLLING_MIN_SPEED {
            self.restart(speed);
            return false;
        }
        self.window_ms += cal::FAST_MS;
        self.car_change += car_change;
        if self.window_ms < cal::ROLLING_WINDOW_MS {
            return false;
        }
        let wheel_change = speed - self.speed_at_start;
        let rolling = (wheel_change - self.car_change).abs() < cal::ROLLING_TOLERANCE;
        self.restart(speed);
        rolling
    }

    fn restart(&mut self, speed: f32) {
        *self = Self {
            speed_at_start: speed,
            ..Self::NEW
        };
    }
}

fn max<const N: usize>(values: [Option<f32>; N]) -> Option<f32> {
    values.into_iter().flatten().reduce(f32::max)
}

fn min(a: Option<f32>, b: Option<f32>) -> Option<f32> {
    [a, b].into_iter().flatten().reduce(f32::min)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::wheels::Turn;
    use bus::Driver;

    const OPEN: [f32; 4] = [0.0; 4];
    const CLOSED: [f32; 4] = [2000.0; 4];

    struct Drive {
        reference: ReferenceSpeed,
        wheels: Wheels,
    }

    impl Drive {
        /// After two seconds of rolling at `speed` with an accelerometer that reads `offset` too much.
        fn rolling(speed: f32, offset: f32) -> Self {
            let mut drive = Self {
                reference: ReferenceSpeed::new(),
                wheels: Wheels::new(),
            };
            (0..1000).for_each(|_| drive.step([speed; 4], offset, 0.0, OPEN));
            drive
        }

        fn step(&mut self, wheels: [f32; 4], ax: f32, brake_bar: f32, caliper_nm: [f32; 4]) {
            self.turn(wheels, ax, brake_bar, caliper_nm, 0.0);
        }

        fn turn(
            &mut self,
            wheels: [f32; 4],
            ax: f32,
            brake_bar: f32,
            caliper_nm: [f32; 4],
            yaw_rate: f32,
        ) {
            let signals = Signals {
                boost: 0.0,
                driver: Driver {
                    brake_bar,
                    ..Driver::default()
                },
                measured_ax: Some(ax),
                assumed_ax: 0.0,
                ay: 0.0,
                turn: Turn::new(yaw_rate, 0.0),
                rpm: 0.0,
                plate: 0.0,
            };
            self.wheels.update(Some(wheels));
            self.reference
                .update(&signals, &self.wheels, caliper_nm, false);
        }
    }

    #[test]
    fn learns_the_accelerometer_offset_and_subtracts_it_on_the_brakes() {
        for offset in [-0.5, 0.5] {
            let mut drive = Drive::rolling(50.0, offset);
            assert!((drive.reference.offset - offset).abs() < 0.02);
            for _ in 0..500 {
                drive.step([20.0; 4], offset - 10.0, 100.0, CLOSED);
            }
            assert!((drive.reference.speed() - 40.0).abs() < 0.15);
        }
    }

    /// The brakes count from 2 bar on: at 10 bar on ice the wheels lock, and following them would be fatal.
    #[test]
    fn a_light_brake_is_enough_to_stop_following_the_wheels() {
        let mut drive = Drive::rolling(30.0, 0.0);
        for _ in 0..250 {
            drive.step([1.0; 4], -1.0, 10.0, [450.0; 4]);
        }
        assert!((drive.reference.speed() - 29.5).abs() < 0.1);
    }

    /// The accelerometer passes a 50 Hz filter, is sampled every 5 ms and arrives 1 ms later. With the lag ignored
    /// the reference is 0.13 m/s off at 2 g; compensated with the wrong sign, 0.23.
    #[test]
    fn makes_up_for_the_lag_of_the_accelerometer() {
        let mut drive = Drive::rolling(50.0, 0.0);
        let (mut truth, mut filtered, mut sampled) = (50.0, 0.0, 0.0);
        for ms in 0..400 {
            if ms % 2 == 0 {
                drive.step([20.0; 4], sampled, 100.0, CLOSED);
            }
            if ms % 5 == 0 {
                sampled = filtered;
            }
            truth -= 20.0 * 0.001;
            filtered += (-20.0 - filtered) * 0.269_48;
        }
        assert!((drive.reference.speed() - truth).abs() < 0.08);
    }

    #[test]
    fn in_a_left_turn_the_faster_right_wheel_is_not_a_faster_car() {
        let mut drive = Drive::rolling(15.0, 0.0);
        let yaw_rate = 0.5;
        let rolling = [14.58, 15.42, 14.585, 15.415];
        (0..500).for_each(|_| drive.turn(rolling, 0.0, 0.0, OPEN, yaw_rate));
        assert!((drive.reference.speed() - 15.0).abs() < 0.02);
    }

    #[test]
    fn a_faster_wheel_pulls_the_reference_up_slowly() {
        let mut drive = Drive::rolling(30.0, 0.0);
        for _ in 0..50 {
            drive.step([40.0, 25.0, 25.0, 25.0], 0.0, 100.0, CLOSED);
        }
        assert!((drive.reference.speed() - 30.15).abs() < 0.02);
    }

    #[test]
    fn a_wheel_rolling_with_an_open_caliper_corrects_a_reference_that_is_too_high() {
        let mut drive = Drive::rolling(30.0, 0.0);
        for ms in (0..100).step_by(2) {
            let speed = 25.0 - 0.003 * ms as f32;
            drive.step([speed; 4], -3.0, 100.0, OPEN);
        }
        assert!(drive.reference.speed() < 25.0);
    }

    #[test]
    fn on_ice_a_slipping_wheel_is_not_taken_for_a_rolling_one() {
        // A front wheel held by 100 N m, and rear wheels dragged along by the engine with open calipers.
        let mut drive = Drive::rolling(30.0, 0.0);
        for _ in 0..500 {
            let car = drive.reference.speed;
            let caliper = [100.0, 100.0, 0.0, 0.0];
            drive.step(
                [car - 5.0, car - 5.0, car - 3.0, car - 3.0],
                -1.0,
                100.0,
                caliper,
            );
        }
        assert!((drive.reference.speed() - 29.0).abs() < 0.1);
    }

    /// The reading of a standing wheel is one tooth over the time since the last one.
    #[test]
    fn a_standing_wheel_is_not_taken_for_a_rolling_one() {
        let mut drive = Drive::rolling(30.0, 0.0);
        for cycle in 1..=250 {
            let reading = (0.046 / (cycle as f32 * 0.002)).clamp(0.0125, 23.0);
            drive.step([reading; 4], -10.0, 100.0, OPEN);
        }
        assert!((drive.reference.speed() - 25.0).abs() < 0.1);
    }

    #[test]
    fn wheels_spinning_before_the_brakes_do_not_raise_the_reference() {
        for cycles_before in 0..20 {
            let mut drive = Drive::rolling(30.0, 0.0);
            let spinning = [30.0, 30.0, 36.0, 36.0];
            (0..cycles_before).for_each(|_| drive.step(spinning, 0.0, 0.0, OPEN));
            (0..25).for_each(|_| drive.step(spinning, 0.0, 100.0, OPEN));
            assert!(drive.reference.speed() < 30.1);
        }
    }

    #[test]
    fn after_the_driver_locked_the_wheels_it_waits_until_they_roll() {
        let mut drive = Drive::rolling(40.0, 0.0);
        (0..50).for_each(|_| drive.step([0.0125; 4], 0.0, 100.0, CLOSED));
        for cycle in 0..150 {
            let rim = (cycle as f32 * 0.3).min(40.0);
            drive.step([rim; 4], 0.0, 0.0, OPEN);
            assert!((drive.reference.speed() - 40.0).abs() < 0.7);
        }
    }

    #[test]
    fn a_reference_lost_in_a_spin_starts_again_from_the_front_wheels() {
        let mut drive = Drive::rolling(20.0, 0.0);
        (0..140).for_each(|_| drive.step([10.0; 4], 0.0, 0.0, OPEN));
        assert!(
            drive.reference.speed() > 18.0,
            "it may still be a wheel locking"
        );
        (0..20).for_each(|_| drive.step([10.0; 4], 0.0, 0.0, OPEN));
        assert!((drive.reference.speed() - 10.0).abs() < 0.1);
    }

    #[test]
    fn a_wheel_that_locks_before_the_brake_is_seen_teaches_no_offset() {
        let mut drive = Drive::rolling(50.0, 0.0);
        for _ in 0..25 {
            drive.step([20.0; 4], -10.0, 0.0, OPEN);
        }
        assert!(drive.reference.offset < 0.3 && drive.reference.speed() > 49.0);
    }

    #[test]
    fn standing_still_is_zero() {
        let mut drive = Drive::rolling(5.0, 0.0);
        (0..101).for_each(|_| drive.step([0.0125; 4], 0.0, 50.0, CLOSED));
        assert_eq!(drive.reference.speed(), 0.0);
    }
}
