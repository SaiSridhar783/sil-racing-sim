//! What the firmware is told about an engine it was not calibrated for.

use bus::EngineCoding;
use vehicle::{CarParams, ENGINES, Engine};

/// The limiter closes this far below the redline, rev/min, because the engine gains some more before the cut takes hold.
const BELOW_REDLINE: f64 = 300.0;

pub fn rev_limit(engine: &Engine) -> f64 {
    engine.redline - BELOW_REDLINE
}

/// `None` for the engine the firmware knows.
pub fn coding(car: &CarParams) -> Option<EngineCoding> {
    let engine = car.engine;
    if std::ptr::eq(engine, &ENGINES[0]) {
        return None;
    }
    let limit = rev_limit(engine);
    let [standstill, rise] = car.engine_friction;
    let without_boost = |rpm: f64| {
        let friction = standstill + rise * rpm;
        (engine.full_throttle_torque(rpm) + friction) / (1.0 + engine.full_boost(rpm)) - friction
    };
    let peak = without_boost(engine.peak_torque_rpm);
    Some(EngineCoding {
        rev_limit: limit as f32,
        launch_rpm: engine.peak_torque_rpm as f32,
        peak_torque: peak as f32,
        peak_torque_rpm: engine.peak_torque_rpm as f32,
        share_at_limit: (without_boost(limit) / peak) as f32,
        inertia: engine.inertia as f32,
        final_drive: engine.final_drive as f32,
    })
}
