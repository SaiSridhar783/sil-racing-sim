//! Traction control: keeps the rear wheels at their slip target through ignition.
//!
//! The same idea as in `abs`: the modelled drive torque, less what accelerates the wheels, is what the road takes.
//! A wheel-speed error moves the request away from there.
use crate::cal;
use crate::reasons::Reason;
use crate::torque::{Engine, Limit};
use crate::wheels::Wheels;

pub struct Traction {
    /// Torque the road takes from both rear wheels, N m.
    road_nm: f32,
    limit: Limit,
}

pub struct Drive {
    /// Engine turns per wheel turn.
    pub ratio: f32,
    /// Torque coming through the clutch, N m.
    pub clutch_nm: f32,
    /// A slipping clutch keeps the engine's inertia away from the wheels.
    pub clutch_slips: bool,
}

pub struct Motion {
    pub acceleration: f32,
    pub lateral: f32,
    /// Rim speeds at which the rear wheels would roll without slip.
    pub rolling: [f32; 2],
}

impl Traction {
    pub const fn new() -> Self {
        Self {
            road_nm: 0.0,
            limit: Limit::NONE,
        }
    }

    /// Ignition cut taken by the last `update`.
    pub fn cut(&self) -> f32 {
        self.limit.ignition_cut
    }

    pub fn limit(&self) -> Limit {
        self.limit
    }

    /// Every fast task with a gear engaged. `dial` 0 cuts nothing and only follows the road.
    pub fn update(
        &mut self,
        dial: u8,
        drive: &Drive,
        motion: &Motion,
        wheels: &Wheels,
        engine: &Engine,
        rpm: f32,
    ) {
        const SHARE: f32 = cal::FAST_S / (cal::FAST_S + cal::TC_ROAD_LAG_S);
        if dial == 0 {
            self.pause();
        }
        // With both readings in doubt the last cut stands.
        let Some((_, rate)) = wheels.fastest_rear() else {
            return;
        };
        let gain = cal::DRIVELINE_EFFICIENCY * drive.ratio;
        let mut inertia = 2.0 * cal::REAR_WHEEL_INERTIA;
        if !drive.clutch_slips {
            inertia += engine.data.inertia * drive.ratio * drive.ratio;
        }
        let spinning_up = inertia * (rate - motion.acceleration) / cal::REAR_RADIUS_M;
        self.road_nm += (gain * drive.clutch_nm - spinning_up - self.road_nm) * SHARE;
        if dial > 0 {
            let request = self.road_nm
                + cal::TC_BANDWIDTH * inertia / cal::REAR_RADIUS_M
                    * slip_reserve(dial, motion, wheels);
            self.limit = Limit::cut(engine.cut_for(request / gain, rpm), Reason::WheelsSpin);
        }
    }

    /// No engine torque reaches the wheels, or it must not be touched.
    pub fn pause(&mut self) {
        self.limit = Limit::NONE;
    }
}

/// How much faster the rear wheels may still turn, m/s: the smaller of the two; negative if one spins too fast.
fn slip_reserve(dial: u8, motion: &Motion, wheels: &Wheels) -> f32 {
    let tightening =
        (1.0 - cal::TC_LATERAL_TIGHTENING * motion.lateral.abs()).max(cal::TC_LATERAL_FLOOR);
    let reserve = |rear: usize| {
        let rolling = motion.rolling[rear];
        let allowed = (cal::slip_target(dial) * rolling).max(cal::TC_MIN_SLIP_SPEED) * tightening;
        rolling + allowed - wheels.speed[rear + 2]
    };
    [0, 1]
        .into_iter()
        .filter(|rear| wheels.is_good(rear + 2))
        .map(reserve)
        .fold(f32::INFINITY, f32::min)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Cut after 100 ms of full throttle in second gear with the rear wheels at a steady speed.
    fn cut(dial: u8, rear: [f32; 2], lateral: f32) -> f32 {
        let mut engine = Engine::new();
        let mut wheels = Wheels::new();
        let mut traction = Traction::new();
        for _ in 0..50 {
            engine.update(1.0, 0.0);
            wheels.update(Some([20.0, 20.0, rear[0], rear[1]]));
            let drive = Drive {
                ratio: engine.data.overall_ratio(2),
                clutch_nm: engine.torque(6000.0, traction.cut()),
                clutch_slips: false,
            };
            let motion = Motion {
                acceleration: 0.0,
                lateral,
                rolling: [20.0; 2],
            };
            traction.update(dial, &drive, &motion, &wheels, &engine, 6000.0);
        }
        traction.cut()
    }

    #[test]
    fn cuts_when_the_wheels_spin_and_not_when_they_grip() {
        assert_eq!(cut(5, [20.5; 2], 0.0), 0.0);
        assert!(cut(5, [26.0; 2], 0.0) > 0.5);
    }

    #[test]
    fn one_spinning_wheel_is_enough() {
        assert!(cut(5, [20.0, 26.0], 0.0) > 0.5);
        assert!(cut(5, [26.0, 20.0], 0.0) > 0.5);
    }

    #[test]
    fn a_higher_dial_and_a_corner_make_it_act_earlier_and_zero_switches_it_off() {
        let slipping = [22.0; 2];
        assert_eq!(cut(2, slipping, 0.0), 0.0);
        assert!(cut(11, slipping, 0.0) > 0.1);
        assert!(cut(2, slipping, 15.0) > 0.1);
        assert_eq!(cut(0, [40.0; 2], 0.0), 0.0);
    }
}
