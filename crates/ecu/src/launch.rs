//! Clutch and launch control.
use crate::cal;
use crate::coding::EngineData;
use crate::reasons::Reason;
use crate::torque::{Engine, Limit};

#[derive(Clone, Copy, Debug, PartialEq)]
enum Phase {
    /// The clutch follows engine speed, so the engine cannot stall.
    Idle,
    /// Button held: clutch open, engine at launch speed.
    Armed,
    /// The clutch slips and passes on what the engine makes.
    Slipping,
    /// Traction control is off: the clutch simply closes.
    Dumping { ms: u32 },
    /// Called off: the clutch stays open until the engine has slowed down, or the car would jump.
    Cancelled,
}

pub struct Launch {
    phase: Phase,
    /// Why the clutch is not simply closed.
    pub why: Reason,
}

impl Launch {
    pub const fn new() -> Self {
        Self {
            phase: Phase::Idle,
            why: Reason::Nothing,
        }
    }

    /// Every medium task.
    pub fn step(&mut self, button: bool, pedal: f32, speed: f32, traction_dial: u8) {
        let away = pedal >= cal::LAUNCH_MIN_PEDAL;
        self.phase = match self.phase {
            _ if button && speed < cal::LAUNCH_MAX_SPEED => Phase::Armed,
            Phase::Armed if button => Phase::Armed,
            Phase::Armed if away && traction_dial > 0 => Phase::Slipping,
            Phase::Armed if away => Phase::Dumping { ms: 0 },
            Phase::Armed => Phase::Cancelled,
            Phase::Slipping if !away => Phase::Cancelled,
            Phase::Dumping { ms } => Phase::Dumping {
                ms: ms + cal::MEDIUM_MS,
            },
            other => other,
        };
    }

    /// The engine speed is unknown, so it cannot be held.
    pub fn abandon(&mut self) {
        self.phase = Phase::Idle;
    }

    pub fn limit(&self, engine: &Engine, rpm: f32) -> Limit {
        match self.phase {
            Phase::Armed => {
                let error = rpm - engine.data.launch_rpm;
                Limit::cut(
                    (engine.cut_for(0.0, rpm) + cal::LAUNCH_HOLD_GAIN * error).clamp(0.0, 1.0),
                    Reason::LaunchHold,
                )
            }
            Phase::Cancelled => Limit {
                why: Reason::LaunchCalledOff,
                ..Limit::NO_TORQUE
            },
            _ => Limit::NONE,
        }
    }

    /// Clutch command, 0 open to 1 clamped. `engine_nm` is what the engine makes, `rear_speed` the rear rim speed
    /// and `shaft_rpm` the engine speed that matches it.
    pub fn clutch(
        &mut self,
        engine: &EngineData,
        rpm: f32,
        engine_nm: f32,
        rear_speed: f32,
        shaft_rpm: f32,
    ) -> f32 {
        let matched = rpm < shaft_rpm + cal::CLUTCH_MATCHED_RPM || rpm < cal::CLUTCH_OPEN_RPM;
        match self.phase {
            Phase::Slipping | Phase::Cancelled if matched => self.phase = Phase::Idle,
            Phase::Dumping { ms } if ms as f32 >= cal::CLUTCH_DUMP_MS => self.phase = Phase::Idle,
            _ => {}
        }
        self.why = Reason::Nothing;
        match self.phase {
            Phase::Idle => {
                let engaged = engagement(rpm);
                if engaged < 1.0 {
                    self.why = Reason::AntiStall;
                }
                engaged
            }
            Phase::Armed | Phase::Cancelled => 0.0,
            Phase::Dumping { ms } => {
                self.why = Reason::ClutchDropped;
                ms as f32 / cal::CLUTCH_DUMP_MS
            }
            Phase::Slipping => {
                let torque = engine_nm + cal::LAUNCH_CLUTCH_GAIN * (rpm - engine.launch_rpm);
                let blind = rear_speed < cal::LAUNCH_BLIND_SPEED;
                self.why = if blind {
                    Reason::LaunchBlind
                } else {
                    Reason::LaunchSlips
                };
                let most = if blind {
                    engine.launch_blind_nm
                } else {
                    cal::CLUTCH_CAPACITY_NM
                };
                torque.min(most).max(0.0) / cal::CLUTCH_CAPACITY_NM
            }
        }
    }

    pub fn is_slipping(&self) -> bool {
        self.phase == Phase::Slipping
    }

    pub fn is_armed(&self) -> bool {
        self.phase == Phase::Armed
    }

    /// As reported in `Status`: 0 idle, 1 armed, 2 launching.
    pub fn status(&self) -> u8 {
        match self.phase {
            Phase::Idle | Phase::Cancelled => 0,
            Phase::Armed => 1,
            Phase::Slipping | Phase::Dumping { .. } => 2,
        }
    }
}

/// Clutch position that keeps the engine from stalling.
pub fn engagement(rpm: f32) -> f32 {
    let range = cal::CLUTCH_CLOSED_RPM - cal::CLUTCH_OPEN_RPM;
    ((rpm - cal::CLUTCH_OPEN_RPM) / range).clamp(0.0, 1.0)
}

#[cfg(test)]
mod tests {
    use super::*;

    const ENGINE: EngineData = EngineData::CALIBRATED;

    fn armed() -> Launch {
        let mut launch = Launch::new();
        launch.step(true, 1.0, 0.0, 5);
        launch
    }

    #[test]
    fn arms_at_standstill_only() {
        assert!(armed().is_armed());
        let mut launch = Launch::new();
        launch.step(true, 1.0, 40.0, 5);
        assert!(!launch.is_armed());
    }

    #[test]
    fn armed_opens_the_clutch_and_cuts_more_above_the_launch_speed() {
        let mut launch = armed();
        let mut engine = Engine::new();
        (0..200).for_each(|_| engine.update(1.0, 0.0));
        assert_eq!(launch.clutch(&ENGINE, 6500.0, 0.0, 0.0, 0.0), 0.0);
        let cut = |rpm| launch.limit(&engine, rpm).ignition_cut;
        assert!(cut(6600.0) > cut(6500.0) && cut(6500.0) > cut(6400.0));
        assert!(engine.torque(6500.0, cut(6500.0)).abs() < 1.0);
    }

    #[test]
    fn slipping_passes_on_the_engine_torque_until_the_shafts_match() {
        let mut launch = armed();
        launch.step(false, 1.0, 0.0, 5);
        assert_eq!(
            launch.clutch(&ENGINE, 6500.0, 480.0, 0.0, 0.0),
            420.0 / 900.0
        );
        assert_eq!(
            launch.clutch(&ENGINE, 6500.0, 480.0, 2.0, 700.0),
            480.0 / 900.0
        );
        assert!(launch.clutch(&ENGINE, 6700.0, 480.0, 2.0, 700.0) > 480.0 / 900.0);
        assert_eq!(launch.clutch(&ENGINE, 6500.0, 480.0, 18.4, 6400.0), 1.0);
        assert_eq!(launch.status(), 0);
    }

    #[test]
    fn without_traction_control_the_clutch_closes_in_60_ms() {
        let mut launch = armed();
        (0..=12).for_each(|_| launch.step(false, 1.0, 0.0, 0));
        assert_eq!(launch.clutch(&ENGINE, 6000.0, 480.0, 2.0, 700.0), 1.0);
    }

    #[test]
    fn a_launch_called_off_does_not_drop_the_clutch_on_a_fast_engine() {
        let mut launch = armed();
        launch.step(false, 0.0, 0.0, 5);
        let called_off = Limit {
            why: Reason::LaunchCalledOff,
            ..Limit::NO_TORQUE
        };
        assert_eq!(launch.limit(&Engine::new(), 6500.0), called_off);
        assert_eq!(launch.clutch(&ENGINE, 6500.0, 0.0, 0.0, 0.0), 0.0);
        assert_eq!(launch.clutch(&ENGINE, 1400.0, 0.0, 0.0, 0.0), 0.0);
        assert_eq!(launch.limit(&Engine::new(), 1400.0), Limit::NONE);
    }

    #[test]
    fn the_clutch_opens_before_the_engine_stalls() {
        let mut launch = Launch::new();
        let mut at = |rpm| launch.clutch(&ENGINE, rpm, 0.0, 0.0, 0.0);
        assert_eq!((at(1500.0), at(1850.0), at(2200.0)), (0.0, 0.5, 1.0));
    }
}
