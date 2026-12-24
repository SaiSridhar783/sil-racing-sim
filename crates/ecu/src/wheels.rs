//! Wheel-speed readings and how they relate to the speed of the car.
use crate::cal;

/// How far a wheel-speed reading can be believed. `diagnosis` decides, the control functions react.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Trust {
    Good,
    /// Impossible at this moment, too early to call it a fault.
    Doubtful,
    Faulty,
    /// Faulty, found frozen a moment ago: the wheel may have locked behind the frozen reading.
    FaultyMaybeLocked,
}

pub struct Wheels {
    /// Rim speeds, m/s.
    pub speed: [f32; 4],
    /// Rim accelerations between the last two readings, m/s².
    pub rate: [f32; 4],
    /// The same, smoothed over a few teeth.
    trend: [f32; 4],
    pub trust: [Trust; 4],
    cycles_since_reading: u16,
    started: bool,
}

impl Wheels {
    pub const fn new() -> Self {
        Self {
            speed: [0.0; 4],
            rate: [0.0; 4],
            trend: [0.0; 4],
            trust: [Trust::Good; 4],
            cycles_since_reading: 0,
            started: false,
        }
    }

    /// Once per fast task, with the new readings if a frame came in. Returns the time since the last ones, ms.
    pub fn update(&mut self, readings: Option<[f32; 4]>) -> Option<u32> {
        self.cycles_since_reading = self.cycles_since_reading.saturating_add(1);
        let readings = readings?;
        let cycles = core::mem::take(&mut self.cycles_since_reading);
        if self.started {
            let elapsed_s = f32::from(cycles) * cal::FAST_S;
            for i in 0..4 {
                self.rate[i] = (readings[i] - self.speed[i]) / elapsed_s;
                self.trend[i] += (self.rate[i] - self.trend[i]) * elapsed_s
                    / (elapsed_s + cal::SPINNING_UP_LAG_S);
            }
        }
        self.speed = readings;
        self.started = true;
        Some(u32::from(cycles) * cal::FAST_MS)
    }

    pub fn started(&self) -> bool {
        self.started
    }

    pub fn is_good(&self, wheel: usize) -> bool {
        self.trust[wheel] == Trust::Good
    }

    /// Whether the wheel is on its way from a lock back to the speed of the car.
    pub fn spins_up(&self, wheel: usize) -> bool {
        self.is_good(wheel) && self.trend[wheel] > cal::SPINNING_UP_RATE
    }

    /// Whether a wheel is still locked or spinning up after the valves were opened. A dead sensor does not count.
    pub fn any_locked(&self) -> bool {
        let good = (0..4).filter(|i| self.is_good(*i));
        let fastest = good.clone().map(|i| self.speed[i]).fold(0.0, f32::max);
        // While the car stands every wheel reads next to nothing, and the ratio of two of them says nothing.
        let moving = fastest > cal::ABS_MIN_SPEED;
        let is_slow = |i: usize| moving && self.speed[i] < cal::POWER_UP_LOCKED_SHARE * fastest;
        good.into_iter().any(|i| self.spins_up(i) || is_slow(i))
    }

    /// The faster rear wheel with a good reading: (speed, rate).
    pub fn fastest_rear(&self) -> Option<(f32, f32)> {
        let left = self.is_good(2).then_some((self.speed[2], self.rate[2]));
        let right = self.is_good(3).then_some((self.speed[3], self.rate[3]));
        match (left, right) {
            (Some(l), Some(r)) => Some(if l.0 > r.0 { l } else { r }),
            (l, r) => l.or(r),
        }
    }
}

/// How the car turns: converts between the speed of the car and the rolling speed of each wheel.
#[derive(Clone, Copy)]
pub struct Turn {
    yaw_rate: f32,
    sin_steer: f32,
    cos_steer: f32,
}

impl Turn {
    pub fn new(yaw_rate: f32, steer: f32) -> Self {
        Self {
            yaw_rate,
            sin_steer: sine(steer),
            cos_steer: cosine(steer),
        }
    }

    /// Speed of the car if this wheel rolls without slip at `rim_speed`.
    pub fn car_speed(&self, wheel: usize, rim_speed: f32) -> f32 {
        let along_car = if wheel < 2 {
            let sideways = cal::FRONT_AXLE_X_M * self.yaw_rate;
            (rim_speed - sideways * self.sin_steer) / self.cos_steer
        } else {
            rim_speed
        };
        along_car + self.yaw_rate * cal::WHEEL_Y_M[wheel]
    }

    /// Rim speed at which this wheel rolls without slip.
    pub fn rolling_speed(&self, wheel: usize, car_speed: f32) -> f32 {
        let along_car = car_speed - self.yaw_rate * cal::WHEEL_Y_M[wheel];
        if wheel < 2 {
            let sideways = cal::FRONT_AXLE_X_M * self.yaw_rate;
            along_car * self.cos_steer + sideways * self.sin_steer
        } else {
            along_car
        }
    }
}

/// Good to 5e-7 up to full lock, a thousandth of the steering signal's own resolution. `libm` computes these in `f64`,
/// which a Cortex-M4 can only emulate.
fn sine(angle: f32) -> f32 {
    let square = angle * angle;
    angle * (1.0 - square / 6.0 * (1.0 - square / 20.0))
}

fn cosine(angle: f32) -> f32 {
    let square = angle * angle;
    1.0 - square / 2.0 * (1.0 - square / 12.0 * (1.0 - square / 30.0))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sine_and_cosine_are_exact_enough_for_steering() {
        for (angle, sin, cos) in [
            (0.0, 0.0, 1.0),
            (-0.2, -0.198_669_33, 0.980_066_6),
            (0.42, 0.407_760_45, 0.913_088_9),
        ] {
            assert!(
                (sine(angle) - sin).abs() < 1e-6 && (cosine(angle) - cos).abs() < 1e-6,
                "{angle}"
            );
        }
    }

    #[test]
    fn in_a_left_turn_the_right_wheels_roll_faster() {
        let turn = Turn::new(0.5, 0.09);
        let rolling: [f32; 4] = core::array::from_fn(|i| turn.rolling_speed(i, 15.0));
        assert!(rolling[1] > rolling[0] + 0.7 && rolling[3] > rolling[2] + 0.7);
        for (wheel, speed) in rolling.into_iter().enumerate() {
            assert!((turn.car_speed(wheel, speed) - 15.0).abs() < 1e-4);
        }
    }

    #[test]
    fn a_missing_frame_does_not_double_the_acceleration() {
        let mut wheels = Wheels::new();
        wheels.update(Some([20.0; 4]));
        wheels.update(None);
        assert_eq!(wheels.update(Some([19.9; 4])), Some(4));
        assert!((wheels.rate[0] + 25.0).abs() < 0.01);
    }

    #[test]
    fn a_wheel_between_two_teeth_is_still_spinning_up() {
        let mut wheels = Wheels::new();
        // 50 m/s², seen once every 8 ms.
        for cycle in 0..100 {
            wheels.update(Some([(cycle / 4) as f32 * 0.4, 20.0, 20.0, 20.0]));
            assert!(cycle < 20 || wheels.spins_up(0) && !wheels.spins_up(1));
        }
    }

    #[test]
    fn a_standing_car_has_no_locked_wheels_but_a_moving_one_does() {
        let mut wheels = Wheels::new();
        wheels.update(Some([0.0125, 0.0125, 0.0125, 0.1]));
        assert!(!wheels.any_locked());
        let mut wheels = Wheels::new();
        wheels.update(Some([0.0, 20.0, 20.0, 20.0]));
        assert!(wheels.any_locked());
        wheels.trust[0] = Trust::Faulty;
        assert!(!wheels.any_locked(), "that one is only a dead sensor");
    }
}
