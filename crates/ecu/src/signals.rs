//! What the control functions work with: the last value of every message, or a substitute while it is lost.
use crate::cal;
use crate::coding::EngineData;
use crate::comms::Receivers;
use crate::wheels::{Turn, Wheels};
use bus::Driver;

pub struct Signals {
    /// While the frame is lost: released pedals, but full brake pressure. The paddles stay as they were, or one held
    /// through the gap would count as a second pull.
    pub driver: Driver,
    /// Accelerometer; `None` without the IMU, then `assumed_ax` takes its place.
    pub measured_ax: Option<f32>,
    pub assumed_ax: f32,
    pub ay: f32,
    pub turn: Turn,
    pub rpm: f32,
    /// Throttle plate position; the last command while it is not measured.
    pub plate: f32,
    /// Last measured boost, bar.
    pub boost: f32,
}

/// The firmware's own estimates from the last cycle, from which missing signals are replaced.
pub struct Estimates {
    pub speed: f32,
    /// Deceleration the tyres must be producing under the present brake pressures, m/s².
    pub tyre_deceleration: f32,
    pub gear: u8,
    pub throttle: f32,
}

impl Signals {
    pub fn gather(rx: &Receivers, wheels: &Wheels, last: &Estimates, engine: &EngineData) -> Self {
        let imu = rx.imu.get();
        let before = rx.driver.last();
        let mut driver = rx.driver.get().copied().unwrap_or(Driver {
            paddle_up: before.paddle_up,
            paddle_down: before.paddle_down,
            ..Driver::default()
        });
        if rx.driver.is_lost() {
            // ABS can only lower the pressure, so assuming too much costs nothing.
            driver.brake_bar = cal::FULL_PEDAL_BAR;
            driver.steer = imu.map_or(0.0, |imu| steer_from_yaw(imu.yaw_rate, last.speed));
        }
        let yaw_rate = imu.map_or(last.speed * driver.steer / cal::WHEELBASE_M, |imu| {
            imu.yaw_rate
        });
        let braking = driver.brake_bar > cal::BRAKING_BAR;
        let powertrain = rx.powertrain.get();
        Self {
            driver,
            measured_ax: imu.map(|imu| imu.ax),
            assumed_ax: if braking {
                -last.tyre_deceleration
            } else {
                0.0
            },
            ay: imu.map_or(last.speed * yaw_rate, |imu| imu.ay),
            turn: Turn::new(yaw_rate, driver.steer),
            rpm: powertrain.map_or_else(|| shaft_rpm(wheels, last, engine), |p| p.rpm),
            plate: powertrain.map_or(last.throttle, |p| p.plate),
            boost: rx.powertrain.last().boost,
        }
    }
}

fn steer_from_yaw(yaw_rate: f32, speed: f32) -> f32 {
    let steer = cal::WHEELBASE_M * yaw_rate / speed.max(1.0);
    steer.clamp(-cal::FULL_LOCK_RAD, cal::FULL_LOCK_RAD)
}

/// Engine speed if the clutch is closed.
fn shaft_rpm(wheels: &Wheels, last: &Estimates, engine: &EngineData) -> f32 {
    let rear = wheels.fastest_rear().map_or(last.speed, |(speed, _)| speed);
    engine.matching_rpm(rear, last.gear)
}
