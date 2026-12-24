//! Engine torque: a model of what the engine makes, and the one place where torque requests are arbitrated.
use crate::cal;

/// An upper limit on engine torque through the slow path, the plate, and the fast one, ignition.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Limit {
    pub plate: f32,
    pub ignition_cut: f32,
}

impl Limit {
    pub const NONE: Self = Self {
        plate: 1.0,
        ignition_cut: 0.0,
    };
    pub const NO_TORQUE: Self = Self {
        plate: 0.0,
        ignition_cut: 1.0,
    };

    pub fn cut(ignition_cut: f32) -> Self {
        Self {
            ignition_cut,
            ..Self::NONE
        }
    }
}

/// The lowest limit wins. `demand` is the plate opening the driver, or a blip, asks for.
pub fn arbitrate(demand: f32, limits: [Limit; 4], engine: &Engine, rpm: f32) -> Limit {
    let lowest = limits
        .into_iter()
        .fold(Limit::cut(rev_limiter(rpm)), |a, b| Limit {
            plate: a.plate.min(b.plate),
            ignition_cut: a.ignition_cut.max(b.ignition_cut),
        });
    let plate = demand.min(lowest.plate).clamp(0.0, 1.0);
    Limit {
        plate,
        ignition_cut: lowest
            .ignition_cut
            .max(engine.excess_flow_cut(plate))
            .min(1.0),
    }
}

fn rev_limiter(rpm: f32) -> f32 {
    let over = rpm - cal::REV_LIMIT_START_RPM;
    (over / (cal::REV_LIMIT_FULL_RPM - cal::REV_LIMIT_START_RPM)).clamp(0.0, 1.0)
}

pub struct Engine {
    /// Cylinder charge as a share of full load; trails the plate by the intake lag.
    flow: f32,
}

impl Engine {
    pub const fn new() -> Self {
        Self { flow: 0.0 }
    }

    /// Every fast task.
    pub fn update(&mut self, plate: f32) {
        self.flow += (plate - self.flow) * cal::FAST_S / cal::INTAKE_LAG_S;
    }

    /// Net torque with this ignition cut, N m.
    pub fn torque(&self, rpm: f32, ignition_cut: f32) -> f32 {
        self.flow * (1.0 - ignition_cut) * firing_torque(rpm) - cal::engine_friction(rpm)
    }

    /// Ignition cut that leaves this net torque; 0 if the engine cannot make as much.
    pub fn cut_for(&self, torque: f32, rpm: f32) -> f32 {
        let available = (self.flow * firing_torque(rpm)).max(1.0);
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
}

/// Torque on the pistons at full load, before friction.
fn firing_torque(rpm: f32) -> f32 {
    full_load_torque(rpm) + cal::engine_friction(rpm)
}

fn full_load_torque(rpm: f32) -> f32 {
    for (low, high) in cal::TORQUE_MAP.iter().zip(&cal::TORQUE_MAP[1..]) {
        if rpm < high.0 {
            return low.1 + (high.1 - low.1) * (rpm - low.0) / (high.0 - low.0);
        }
    }
    0.0
}

#[cfg(test)]
mod tests {
    use super::*;

    fn running_at(flow: f32) -> Engine {
        Engine { flow }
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
                ignition_cut: 0.0
            }
        );
    }

    #[test]
    fn the_lowest_limit_wins() {
        let limits = [
            Limit::cut(0.3),
            Limit {
                plate: 0.5,
                ignition_cut: 0.0,
            },
            Limit::cut(0.9),
            Limit::NONE,
        ];
        let result = arbitrate(1.0, limits, &running_at(0.5), 6000.0);
        assert_eq!(
            result,
            Limit {
                plate: 0.5,
                ignition_cut: 0.9
            }
        );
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
    }

    #[test]
    fn the_cut_for_a_torque_leaves_that_torque() {
        let engine = running_at(0.8);
        let cut = engine.cut_for(150.0, 7000.0);
        assert!((engine.torque(7000.0, cut) - 150.0).abs() < 0.1);
        assert_eq!(engine.cut_for(1000.0, 7000.0), 0.0);
    }
}
