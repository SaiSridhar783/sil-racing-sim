//! Anti-lock brakes: holds each wheel at its slip target by lowering the driver's own brake pressure.
//!
//! Each wheel tells what pressure the road can hold at this moment: the modelled caliper pressure plus what the
//! wheel's acceleration adds to it. A wheel-speed error moves the request away from there.
use crate::cal;
use crate::reasons::Reason;
use crate::wheels::{Trust, Wheels};
use bus::BrakeCmd;

pub struct Abs {
    channels: [Channel; 4],
    pub why: [Reason; 4],
}

/// The car as every wheel sees it this cycle.
pub struct Motion {
    pub speed: f32,
    pub acceleration: f32,
    /// Left positive, m/s².
    pub lateral: f32,
    /// Rim speed at which each wheel would roll without slip.
    pub rolling: [f32; 4],
}

impl Abs {
    pub const fn new() -> Self {
        Self {
            channels: [Channel::NEW; 4],
            why: [Reason::Nothing; 4],
        }
    }

    /// Every fast task. `dial` 0 leaves the brakes to the driver; the pressure model runs on.
    pub fn update(
        &mut self,
        dial: u8,
        brake_bar: f32,
        motion: &Motion,
        wheels: &Wheels,
    ) -> BrakeCmd {
        let target = cal::slip_target(dial);
        let line = lines(brake_bar);
        let mut request = [0.0; 4];
        for i in 0..4 {
            let axle = &AXLE[i / 2];
            let channel = &mut self.channels[i];
            // The acceleration just measured was caused by the pressure before this cycle.
            let braked_with = channel.caliper_bar;
            channel.model_caliper(line[i]);
            if wheels.is_good(i) {
                let own_rate = wheels.rate[i] - (1.0 - target) * motion.acceleration;
                let error = wheels.speed[i] - (1.0 - target) * motion.rolling[i];
                request[i] = channel.slip_law(braked_with + own_rate / axle.braking_per_bar, error);
                self.why[i] = if error < 0.0 {
                    Reason::WheelTooSlow
                } else {
                    Reason::GripToSpare
                };
            } else {
                // Nothing to learn from this wheel; assume it stands what its caliper gives.
                channel.road_bar = channel.caliper_bar;
                (request[i], self.why[i]) = self.blind_request(i, wheels.trust[i]);
            }
        }
        // One pressure for both rear wheels keeps the car straight.
        let share = blind_rear_share(wheels, motion.lateral);
        let rear = request[2].min(request[3]) * share;
        if share < 1.0 {
            self.why[2..].fill(Reason::BlindRear);
        } else {
            self.why[2 + usize::from(request[2] < request[3])] = Reason::OtherRearDecides;
        }
        request[2] = rear;
        request[3] = rear;

        let allowed = dial > 0 && motion.speed > cal::ABS_MIN_SPEED;
        for i in 0..4 {
            self.channels[i].command(request[i], line[i], allowed);
            if !self.channels[i].active {
                self.why[i] = if allowed {
                    Reason::PedalDecides
                } else if dial == 0 {
                    Reason::AbsOff
                } else {
                    Reason::TooSlowForAbs
                };
            }
        }
        self.brake_cmd()
    }

    /// A wheel without a usable reading. The front follows the other front wheel; at the rear the healthy wheel
    /// decides for both, so a blind one asks for nothing.
    fn blind_request(&self, wheel: usize, trust: Trust) -> (f32, Reason) {
        let front = wheel < 2;
        match trust {
            Trust::Good | Trust::Doubtful => {
                (self.channels[wheel].ceiling_bar(), Reason::HoldsForDoubt)
            }
            Trust::FaultyMaybeLocked if front => (0.0, Reason::OpensAfterFreeze),
            _ if front => (
                cal::BLIND_SHARE * self.channels[wheel ^ 1].caliper_bar,
                Reason::FollowsOtherFront,
            ),
            _ => (f32::INFINITY, Reason::Nothing),
        }
    }

    /// Opens every valve: the wheels may have locked while the firmware was not running.
    pub fn release(&mut self, brake_bar: f32) -> BrakeCmd {
        for (channel, line) in self.channels.iter_mut().zip(lines(brake_bar)) {
            channel.model_caliper(line);
            channel.road_bar = channel.caliper_bar;
            channel.active = true;
            channel.limit_bar = 0.0;
        }
        self.why = [Reason::PowerUpRelease; 4];
        self.brake_cmd()
    }

    fn brake_cmd(&self) -> BrakeCmd {
        let mut cmd = BrakeCmd::default();
        for (i, channel) in self.channels.iter().enumerate() {
            cmd.limit_bar[i] = channel.limit_bar;
            cmd.active |= u8::from(channel.active) << i;
        }
        cmd
    }

    /// Wheels under control, one bit each.
    pub fn active(&self) -> u8 {
        self.brake_cmd().active
    }

    /// Modelled pressure in each caliper.
    pub fn caliper_bar(&self) -> [f32; 4] {
        self.channels.map(|channel| channel.caliper_bar)
    }

    pub fn limit_bar(&self) -> [f32; 4] {
        self.channels.map(|channel| channel.limit_bar)
    }

    /// Braking force the road takes from each wheel, N.
    pub fn road_n(&self) -> [f32; 4] {
        core::array::from_fn(|i| self.channels[i].road_bar * AXLE[i / 2].force_per_bar)
    }

    /// Modelled brake torque of each wheel, N m.
    pub fn caliper_nm(&self) -> [f32; 4] {
        core::array::from_fn(|i| self.channels[i].caliper_bar * AXLE[i / 2].brake_gain)
    }

    /// Deceleration the tyres must be producing for the wheels to turn as they do, m/s².
    pub fn tyre_deceleration(&self, speed: f32) -> f32 {
        let tyres: f32 = (0..4)
            .map(|i| self.channels[i].road_bar.max(0.0) * AXLE[i / 2].force_per_bar)
            .sum();
        (tyres + cal::DRAG * speed * speed + cal::ROLLING_RESISTANCE_N) / cal::MASS_KG
    }
}

struct Axle {
    brake_gain: f32,
    /// Braking force at the contact patch, N/bar.
    force_per_bar: f32,
    /// Rim deceleration of a wheel in the air, m/s² per bar.
    braking_per_bar: f32,
}

impl Axle {
    const fn new(brake_gain: f32, radius: f32, inertia: f32) -> Self {
        Self {
            brake_gain,
            force_per_bar: brake_gain / radius,
            braking_per_bar: brake_gain * radius / inertia,
        }
    }
}

const AXLE: [Axle; 2] = [
    Axle::new(
        cal::FRONT_BRAKE_GAIN,
        cal::FRONT_RADIUS_M,
        cal::FRONT_WHEEL_INERTIA,
    ),
    Axle::new(
        cal::REAR_BRAKE_GAIN,
        cal::REAR_RADIUS_M,
        cal::REAR_WHEEL_INERTIA,
    ),
];

/// Share of what the healthy rear wheel stands that a blind one takes without staying locked.
fn blind_rear_share(wheels: &Wheels, lateral: f32) -> f32 {
    let is_blind = |i: usize| matches!(wheels.trust[i], Trust::Faulty | Trust::FaultyMaybeLocked);
    // In a left bend the left wheel is the unloaded one.
    let unloading = match (is_blind(2), is_blind(3)) {
        (false, false) => return 1.0,
        (true, _) => lateral,
        (false, true) => -lateral,
    };
    (cal::BLIND_SHARE - cal::BLIND_REAR_UNLOADING * unloading)
        .clamp(cal::BLIND_REAR_LEAST, cal::BLIND_SHARE)
}

fn lines(brake_bar: f32) -> [f32; 4] {
    let rear = brake_bar * cal::REAR_LINE_SHARE;
    [brake_bar, brake_bar, rear, rear]
}

#[derive(Clone, Copy)]
struct Channel {
    /// Modelled caliper pressure.
    caliper_bar: f32,
    /// Pressure the road can hold at the present slip.
    road_bar: f32,
    limit_bar: f32,
    active: bool,
}

impl Channel {
    const NEW: Self = Self {
        caliper_bar: 0.0,
        road_bar: 0.0,
        limit_bar: 0.0,
        active: false,
    };

    /// Greatest pressure the valve lets through at the moment.
    fn ceiling_bar(&self) -> f32 {
        if self.active {
            self.limit_bar
        } else {
            f32::INFINITY
        }
    }

    fn model_caliper(&mut self, line_bar: f32) {
        let goal = line_bar.min(self.ceiling_bar());
        let share = if goal > self.caliper_bar {
            cal::CALIPER_FILL
        } else {
            cal::CALIPER_BLEED
        };
        self.caliper_bar += (goal - self.caliper_bar) * share;
    }

    fn slip_law(&mut self, road_bar: f32, speed_error: f32) -> f32 {
        const SHARE: f32 = cal::FAST_S / (cal::FAST_S + cal::ABS_ROAD_LAG_S);
        self.road_bar += (road_bar - self.road_bar) * SHARE;
        self.road_bar + cal::ABS_GAIN * speed_error
    }

    fn command(&mut self, request_bar: f32, line_bar: f32, allowed: bool) {
        let limit_bar = request_bar.max(0.0);
        self.active = allowed && limit_bar < line_bar - cal::ABS_ACTIVE_MARGIN_BAR;
        self.limit_bar = if self.active { limit_bar } else { line_bar };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SPEED: f32 = 40.0;

    /// Full brakes for 200 ms on a car at a steady speed whose wheels turn at these shares of it.
    fn brake(abs: &mut Abs, dial: u8, speed: f32, rim: [f32; 4]) -> BrakeCmd {
        let mut wheels = Wheels::new();
        let motion = Motion {
            speed,
            acceleration: 0.0,
            lateral: 0.0,
            rolling: [speed; 4],
        };
        for _ in 0..99 {
            wheels.update(Some(rim.map(|share| share * speed)));
            abs.update(dial, 110.0, &motion, &wheels);
        }
        abs.update(dial, 110.0, &motion, &wheels)
    }

    fn limits(dial: u8, rim: [f32; 4]) -> [f32; 4] {
        brake(&mut Abs::new(), dial, SPEED, rim).limit_bar
    }

    #[test]
    fn each_front_wheel_controls_its_own_valve() {
        let left = limits(5, [0.6, 0.95, 0.95, 0.95]);
        let right = limits(5, [0.95, 0.6, 0.95, 0.95]);
        assert!(left[0] < 10.0 && left[1] > 100.0);
        assert!(right[1] < 10.0 && right[0] > 100.0);
    }

    #[test]
    fn the_slower_rear_wheel_decides_for_both() {
        for rim in [[0.95, 0.95, 0.6, 0.95], [0.95, 0.95, 0.95, 0.6]] {
            let limit = limits(5, rim);
            assert!(limit[2] == limit[3] && limit[2] < 10.0 && limit[0] > 100.0);
        }
    }

    #[test]
    fn a_blind_rear_wheel_takes_less_the_more_it_is_unloaded() {
        let share = |blind: usize, lateral: f32| {
            let mut wheels = Wheels::new();
            wheels.trust[blind] = Trust::Faulty;
            blind_rear_share(&wheels, lateral)
        };
        assert_eq!(blind_rear_share(&Wheels::new(), 10.0), 1.0);
        assert_eq!((share(2, 0.0), share(3, 0.0)), (0.75, 0.75));
        // To the left the left wheel is on the inside.
        assert!(share(2, 10.0) < 0.3 && share(3, 10.0) == 0.75);
        assert!(share(3, -10.0) < 0.3 && share(2, -10.0) == 0.75);
        assert!(share(2, 30.0) > 0.0);
    }

    #[test]
    fn the_rear_line_carries_less_pressure() {
        let cmd = brake(&mut Abs::new(), 5, SPEED, [1.0; 4]);
        assert_eq!((cmd.active, cmd.limit_bar[0]), (0, 110.0));
        assert!((cmd.limit_bar[2] - 82.9).abs() < 0.1);
    }

    #[test]
    fn a_higher_dial_acts_at_less_slip_and_zero_does_nothing() {
        let rim = [0.9; 4];
        assert!(limits(10, rim)[0] < limits(2, rim)[0]);
        assert_eq!(brake(&mut Abs::new(), 0, SPEED, [0.1; 4]).active, 0);
    }

    #[test]
    fn it_is_idle_while_the_driver_does_not_brake() {
        let mut wheels = Wheels::new();
        wheels.update(Some([10.0; 4]));
        let motion = Motion {
            speed: SPEED,
            acceleration: 0.0,
            lateral: 0.0,
            rolling: [SPEED; 4],
        };
        assert_eq!(Abs::new().update(5, 0.0, &motion, &wheels).active, 0);
    }

    #[test]
    fn it_leaves_the_last_metres_to_the_driver() {
        assert_eq!(brake(&mut Abs::new(), 5, 2.9, [0.1; 4]).active, 0);
        assert_eq!(brake(&mut Abs::new(), 5, 3.5, [0.1; 4]).active, 0b1111);
    }

    #[test]
    fn grip_that_returns_gives_the_whole_pressure_back() {
        let mut abs = Abs::new();
        assert!(brake(&mut abs, 5, SPEED, [0.5; 4]).limit_bar[0] < 1.0);
        let cmd = brake(&mut abs, 5, SPEED, [1.0; 4]);
        assert_eq!((cmd.active, cmd.limit_bar[0]), (0, 110.0));
    }

    #[test]
    fn a_wheel_that_loses_speed_shows_that_the_road_holds_less() {
        let mut channel = Channel {
            caliper_bar: 50.0,
            road_bar: 50.0,
            ..Channel::NEW
        };
        let losing = channel.slip_law(50.0 - 100.0 / AXLE[0].braking_per_bar, 0.0);
        assert!(losing < 50.0);
    }

    #[test]
    fn steady_wheels_under_pressure_mean_a_braking_car() {
        let mut abs = Abs::new();
        brake(&mut abs, 0, SPEED, [1.0; 4]);
        // Four calipers at line pressure, 110 and 83 bar.
        let expected = (264.7 * 110.0 + 146.9 * 82.9 + 0.67 * 1600.0 + 160.0) / 1365.0;
        assert!((abs.tyre_deceleration(SPEED) - expected).abs() < 0.5);
    }
}
