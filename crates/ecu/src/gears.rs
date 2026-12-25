//! Gear changes: one gear per paddle pull, matched to the road on the way down.
use crate::cal;
use crate::coding::EngineData;
use crate::reasons::Reason;
use crate::torque::Limit;

#[derive(Clone, Copy, Debug, PartialEq)]
enum Phase {
    Settled,
    /// Waiting for the higher gear with the ignition cut.
    Up,
    /// Throttle open, ignition still cut: the intake fills before the gear is released.
    FillingForBlip {
        ms: u32,
    },
    /// Waiting for the lower gear while the engine speeds up to it.
    Down,
}

pub struct Gears {
    /// Commanded gear; 0 until the gearbox has reported one.
    target: u8,
    phase: Phase,
    up_was_pulled: bool,
    down_was_pulled: bool,
    refused_ms: u32,
    /// Engine speed the last downshift asked for would have given.
    pub asked_rpm: f32,
    pub why: Reason,
}

impl Gears {
    pub const fn new() -> Self {
        Self {
            target: 0,
            phase: Phase::Settled,
            // A paddle already held at power-up is not a pull.
            up_was_pulled: true,
            down_was_pulled: true,
            refused_ms: 0,
            asked_rpm: 0.0,
            why: Reason::Nothing,
        }
    }

    /// The gear to command, once the gearbox has been heard. Any other gear could destroy the engine.
    pub fn target(&self) -> Option<u8> {
        (self.target > 0).then_some(self.target)
    }

    /// Every medium task. `engaged` is the reported gear, `None` while the powertrain is silent.
    pub fn step(
        &mut self,
        up: bool,
        down: bool,
        engaged: Option<u8>,
        speed: f32,
        rpm: f32,
        engine: &EngineData,
    ) {
        let up_pull = up && !self.up_was_pulled;
        let down_pull = down && !self.down_was_pulled;
        self.up_was_pulled = up;
        self.down_was_pulled = down;
        self.refused_ms = self.refused_ms.saturating_sub(cal::MEDIUM_MS);
        if self.phase == Phase::Settled && self.refused_ms == 0 {
            self.why = Reason::Nothing;
        }

        let Some(engaged) = engaged else {
            self.phase = Phase::Settled;
            self.why = Reason::GearboxSilent;
            return;
        };
        if self.target == 0 {
            self.target = engaged.min(cal::TOP_GEAR);
            return;
        }
        match self.phase {
            Phase::Settled if up_pull && self.target < cal::TOP_GEAR => {
                self.target += 1;
                self.phase = Phase::Up;
            }
            Phase::Settled if down_pull && self.target > 1 => {
                self.request_downshift(speed, rpm, engine)
            }
            Phase::Up | Phase::Down if engaged == self.target => self.phase = Phase::Settled,
            Phase::FillingForBlip { ms } if ms + cal::MEDIUM_MS >= cal::BLIP_FILL_MS => {
                self.target -= 1;
                self.phase = Phase::Down;
            }
            Phase::FillingForBlip { ms } => {
                self.phase = Phase::FillingForBlip {
                    ms: ms + cal::MEDIUM_MS,
                }
            }
            _ => {}
        }
    }

    fn request_downshift(&mut self, speed: f32, rpm: f32, engine: &EngineData) {
        let lower = self.target - 1;
        let by_road = engine.matching_rpm(speed, lower);
        // Under braking this reads low, but it is all there is when the wheel speeds are gone.
        let by_engine = rpm * engine.overall_ratio(lower) / engine.overall_ratio(self.target);
        self.asked_rpm = by_road.max(by_engine);
        if self.asked_rpm > engine.rev_limit - cal::DOWNSHIFT_MARGIN_RPM {
            self.refused_ms = cal::REFUSED_CODE_MS;
            self.why = Reason::WouldOverRev;
        } else {
            self.phase = Phase::FillingForBlip { ms: 0 };
            self.why = Reason::ShiftsDown;
        }
    }

    pub fn is_shifting(&self) -> bool {
        self.phase != Phase::Settled
    }

    /// A downshift was refused a moment ago.
    pub fn refused(&self) -> bool {
        self.refused_ms > 0
    }

    /// Plate opening: the pedal, or the blip.
    pub fn demand(&self, pedal: f32) -> f32 {
        match self.phase {
            Phase::FillingForBlip { .. } | Phase::Down => 1.0,
            Phase::Settled | Phase::Up => pedal,
        }
    }

    pub fn limit(&self, speed: f32, rpm: f32, engine: &EngineData) -> Limit {
        match self.phase {
            Phase::Up => Limit::cut(1.0, Reason::Upshift),
            Phase::FillingForBlip { .. } => Limit::cut(1.0, Reason::IntakeFilling),
            Phase::Down if rpm > engine.matching_rpm(speed, self.target) => {
                Limit::cut(1.0, Reason::EngineFastEnough)
            }
            Phase::Settled | Phase::Down => Limit::NONE,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const ENGINE: EngineData = EngineData::CALIBRATED;

    /// A gearbox in `gear` whose paddles have been seen released.
    fn gears_in(gear: u8) -> Gears {
        let mut gears = Gears::new();
        gears.step(false, false, Some(gear), 0.0, 0.0, &ENGINE);
        gears
    }

    fn pull_down(gears: &mut Gears, gear: u8, speed: f32) {
        let rpm = ENGINE.matching_rpm(speed, gear);
        gears.step(false, true, Some(gear), speed, rpm, &ENGINE);
    }

    #[test]
    fn commands_nothing_until_the_gearbox_reports_a_gear() {
        let mut gears = Gears::new();
        assert_eq!(gears.target(), None);
        gears.step(true, false, None, 60.0, 0.0, &ENGINE);
        gears.step(true, false, Some(0), 60.0, 7000.0, &ENGINE);
        assert_eq!(gears.target(), None);
        gears.step(true, false, Some(5), 60.0, 7000.0, &ENGINE);
        gears.step(true, false, Some(5), 60.0, 7000.0, &ENGINE);
        assert_eq!(
            gears.target(),
            Some(5),
            "a paddle held since power-up is not a pull"
        );
    }

    #[test]
    fn one_gear_per_pull_with_the_ignition_cut() {
        let mut gears = gears_in(2);
        for _ in 0..100 {
            gears.step(true, false, Some(2), 20.0, 5000.0, &ENGINE);
        }
        assert_eq!(gears.target(), Some(3));
        let shifting = Limit::cut(1.0, Reason::Upshift);
        assert_eq!(gears.limit(20.0, 5000.0, &ENGINE), shifting);
        gears.step(true, false, Some(3), 20.0, 4000.0, &ENGINE);
        assert_eq!(gears.limit(20.0, 4000.0, &ENGINE), Limit::NONE);
    }

    #[test]
    fn the_next_pull_counts_as_soon_as_a_gear_is_engaged() {
        let mut gears = gears_in(2);
        gears.step(true, false, Some(2), 20.0, 5000.0, &ENGINE);
        gears.step(false, false, Some(3), 20.0, 4000.0, &ENGINE);
        gears.step(true, false, Some(3), 20.0, 4000.0, &ENGINE);
        assert_eq!(gears.target(), Some(4));
    }

    #[test]
    fn never_past_the_first_or_the_last_gear() {
        let mut gears = gears_in(6);
        gears.step(true, false, Some(6), 40.0, 5000.0, &ENGINE);
        assert_eq!((gears.target(), gears.is_shifting()), (Some(6), false));
        let mut gears = gears_in(1);
        pull_down(&mut gears, 1, 5.0);
        assert_eq!((gears.target(), gears.is_shifting()), (Some(1), false));
    }

    #[test]
    fn a_downshift_fills_the_intake_then_fires_until_the_engine_matches() {
        let mut gears = gears_in(3);
        pull_down(&mut gears, 3, 30.0);
        assert_eq!((gears.target(), gears.demand(0.0)), (Some(3), 1.0));
        let filling = Limit::cut(1.0, Reason::IntakeFilling);
        assert_eq!(gears.limit(30.0, 5000.0, &ENGINE), filling);
        assert_eq!(gears.why, Reason::ShiftsDown);
        for _ in 0..10 {
            gears.step(false, false, Some(3), 30.0, 5000.0, &ENGINE);
        }
        assert_eq!((gears.target(), gears.demand(0.0)), (Some(2), 1.0));
        let matching = ENGINE.matching_rpm(30.0, 2);
        assert_eq!(gears.limit(30.0, matching - 100.0, &ENGINE), Limit::NONE);
        assert_eq!(
            gears.limit(30.0, matching + 100.0, &ENGINE),
            Limit::cut(1.0, Reason::EngineFastEnough)
        );
        gears.step(false, false, Some(2), 30.0, matching, &ENGINE);
        assert_eq!(gears.demand(0.0), 0.0);
    }

    /// 58.7 m/s is 8850 rpm in fourth and 59.4 m/s 8955 rpm. With the front wheel radius both would be refused, with the
    /// ratio of the present gear neither.
    #[test]
    fn the_refusal_uses_the_rear_wheel_radius_and_the_lower_gear() {
        let mut gears = gears_in(5);
        pull_down(&mut gears, 5, 58.7);
        assert!(gears.is_shifting() && !gears.refused());
        let mut gears = gears_in(5);
        pull_down(&mut gears, 5, 59.4);
        assert!(!gears.is_shifting() && gears.refused());
        assert_eq!(gears.why, Reason::WouldOverRev);
        assert!((gears.asked_rpm - 8955.0).abs() < 10.0);
    }

    #[test]
    fn a_locked_axle_cannot_hide_the_road_speed() {
        let mut gears = gears_in(5);
        gears.step(false, true, Some(5), 68.0, 2000.0, &ENGINE);
        assert!(gears.refused());
    }

    #[test]
    fn the_refusal_is_reported_for_half_a_second() {
        let mut gears = gears_in(5);
        pull_down(&mut gears, 5, 68.0);
        (0..99).for_each(|_| gears.step(false, false, Some(5), 68.0, 8800.0, &ENGINE));
        assert!(gears.refused());
        gears.step(false, false, Some(5), 68.0, 8800.0, &ENGINE);
        assert!(!gears.refused());
    }

    #[test]
    fn no_gear_changes_while_the_powertrain_is_silent() {
        let mut gears = gears_in(3);
        gears.step(true, false, None, 30.0, 5000.0, &ENGINE);
        assert_eq!((gears.target(), gears.is_shifting()), (Some(3), false));
    }
}
