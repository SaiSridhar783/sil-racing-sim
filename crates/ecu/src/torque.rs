//! Engine torque: a model of what the engine makes, and the one place where torque requests are arbitrated.
use crate::cal;
use crate::coding::EngineData;
use crate::reasons::Reason;

/// An upper limit on engine torque through the slow path, the plate, and the fast one, ignition.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Limit {
    pub plate: f32,
    pub ignition_cut: f32,
    pub why: Reason,
}

impl Limit {
    pub const NONE: Self = Self {
        plate: 1.0,
        ignition_cut: 0.0,
        why: Reason::Nothing,
    };
    pub const NO_TORQUE: Self = Self {
        plate: 0.0,
        ignition_cut: 1.0,
        why: Reason::Nothing,
    };

    pub fn cut(ignition_cut: f32, why: Reason) -> Self {
        Self {
            ignition_cut,
            why,
            ..Self::NONE
        }
    }
}

/// The lowest limit wins. `demand` is the plate opening the driver, or a blip, asks for.
pub fn arbitrate(demand: f32, limits: [Limit; 4], engine: &Engine, rpm: f32) -> Limit {
    let lowest = limits.into_iter().fold(
        Limit::cut(rev_limiter(rpm, engine.data.rev_limit), Reason::RevLimit),
        |a, b| Limit {
            plate: a.plate.min(b.plate),
            ignition_cut: a.ignition_cut.max(b.ignition_cut),
            why: if b.ignition_cut > a.ignition_cut || b.plate < a.plate {
                b.why
            } else {
                a.why
            },
        },
    );
    let plate = demand.min(lowest.plate).clamp(0.0, 1.0);
    let excess = engine.excess_flow_cut(plate);
    Limit {
        plate,
        ignition_cut: lowest.ignition_cut.max(excess).min(1.0),
        why: if excess > lowest.ignition_cut {
            Reason::IntakeStillFull
        } else if lowest.ignition_cut > 0.0 || lowest.plate < demand {
            lowest.why
        } else {
            Reason::PedalRules
        },
    }
}

fn rev_limiter(rpm: f32, limit: f32) -> f32 {
    let over = rpm - (limit - cal::REV_LIMIT_RANGE);
    (over / cal::REV_LIMIT_RANGE).clamp(0.0, 1.0)
}

pub struct Engine {
    /// Cylinder charge as a share of full load; trails the plate by the intake lag.
    flow: f32,
    /// Bar above the atmosphere.
    boost: f32,
    pub data: EngineData,
}

impl Engine {
    pub const fn new() -> Self {
        Self {
            flow: 0.0,
            boost: 0.0,
            data: EngineData::CALIBRATED,
        }
    }

    /// Every fast task.
    pub fn update(&mut self, plate: f32, boost: f32) {
        self.boost = boost;
        self.flow += (plate - self.flow) * cal::FAST_S / cal::INTAKE_LAG_S;
    }

    /// Net torque with this ignition cut, N m.
    pub fn torque(&self, rpm: f32, ignition_cut: f32) -> f32 {
        self.flow * (1.0 - ignition_cut) * self.firing_torque(rpm) - cal::engine_friction(rpm)
    }

    /// Ignition cut that leaves this net torque; 0 if the engine cannot make as much.
    pub fn cut_for(&self, torque: f32, rpm: f32) -> f32 {
        let available = (self.flow * self.firing_torque(rpm)).max(1.0);
        (1.0 - (torque + cal::engine_friction(rpm)) / available).clamp(0.0, 1.0)
    }

    /// The intake empties slowly, so ignition takes back what the plate no longer asks for.
    fn excess_flow_cut(&self, plate: f32) -> f32 {
        let excess = self.flow - plate - cal::FLOW_TOLERANCE;
        if excess > 0.0 {
            excess / self.flow
        } else {
            0.0
        }
    }

    /// Torque on the pistons with the plate open, before friction. The cylinders fill in proportion to the pressure outside.
    fn firing_torque(&self, rpm: f32) -> f32 {
        (self.data.full_load_torque(rpm) + cal::engine_friction(rpm)) * (1.0 + self.boost)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn running_at(flow: f32) -> Engine {
        Engine {
            flow,
            ..Engine::new()
        }
    }

    fn decide(demand: f32, limit: Limit, rpm: f32) -> Limit {
        let limits = [Limit::NONE, limit, Limit::NONE, Limit::NONE];
        arbitrate(demand, limits, &running_at(demand), rpm)
    }

    #[test]
    fn without_limits_the_pedal_decides() {
        assert_eq!(
            decide(0.7, Limit::NONE, 6000.0),
            Limit {
                plate: 0.7,
                ignition_cut: 0.0,
                why: Reason::PedalRules,
            }
        );
    }

    #[test]
    fn the_lowest_limit_wins() {
        let limits = [
            Limit::cut(0.3, Reason::WheelsSpin),
            Limit {
                plate: 0.5,
                ignition_cut: 0.0,
                why: Reason::EngineUnseen,
            },
            Limit::cut(0.9, Reason::Upshift),
            Limit::NONE,
        ];
        let result = arbitrate(1.0, limits, &running_at(0.5), 6000.0);
        assert_eq!(
            result,
            Limit {
                plate: 0.5,
                ignition_cut: 0.9,
                why: Reason::Upshift,
            }
        );
        // The engine still sucks air, but the ignition is off already.
        assert_eq!(decide(1.0, Limit::NO_TORQUE, 6000.0), Limit::NO_TORQUE);
    }

    #[test]
    fn the_rev_limiter_is_proportional_from_8800_to_9000() {
        for (rpm, cut) in [(8790.0, 0.0), (8900.0, 0.5), (9000.0, 1.0), (9500.0, 1.0)] {
            assert!(
                (decide(1.0, Limit::NONE, rpm).ignition_cut - cut).abs() < 1e-3,
                "{rpm}"
            );
        }
    }

    #[test]
    fn a_lifted_pedal_takes_the_torque_away_before_the_intake_is_empty() {
        let engine = running_at(1.0);
        let result = arbitrate(0.0, [Limit::NONE; 4], &engine, 6000.0);
        assert!(engine.torque(6000.0, result.ignition_cut) < 0.0);
        assert_eq!(result.why, Reason::IntakeStillFull);
    }

    #[test]
    fn the_cut_for_a_torque_leaves_that_torque() {
        let engine = running_at(0.8);
        let cut = engine.cut_for(150.0, 7000.0);
        assert!((engine.torque(7000.0, cut) - 150.0).abs() < 0.1);
        assert_eq!(engine.cut_for(1000.0, 7000.0), 0.0);
    }

    #[test]
    fn boost_adds_torque_in_proportion_to_the_pressure() {
        let mut boosted = running_at(1.0);
        boosted.boost = 1.0;
        let friction = cal::engine_friction(5000.0);
        let on_the_pistons = |engine: &Engine| engine.torque(5000.0, 0.0) + friction;
        let share = on_the_pistons(&boosted) / on_the_pistons(&running_at(1.0));
        assert!((share - 2.0).abs() < 1e-5);
        let cut = boosted.cut_for(150.0, 5000.0);
        assert!((boosted.torque(5000.0, cut) - 150.0).abs() < 0.1);
    }

    #[test]
    fn the_rev_limiter_moves_with_the_coded_limit() {
        let mut engine = running_at(1.0);
        engine.data.rev_limit = 7200.0;
        let cut = |rpm| arbitrate(1.0, [Limit::NONE; 4], &engine, rpm).ignition_cut;
        assert_eq!((cut(7000.0), cut(7100.0), cut(7200.0)), (0.0, 0.5, 1.0));
    }
}
