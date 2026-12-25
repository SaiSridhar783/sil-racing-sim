//! What the car can do with the grip there is. The racing line is planned with this and the driver knows it by feel.

use track::Limits;
use vehicle::CarParams;

pub const GRAVITY: f64 = 9.81;
const AIR_DENSITY: f64 = 1.2;

/// Whole-car friction in the dry, measured on `vehicle`; below the tyre table because the load is never spread evenly.
const MU_LONG: f64 = 1.55;
const MU_LAT: f64 = 1.43;
const LOAD_SENSITIVITY: f64 = 0.09;
/// Fastest entry of the drive table, m/s. The quickest engine takes the car to 80.
const FASTEST: usize = 90;

/// The car as the racing line sees it.
pub fn limits(car: &CarParams, grip: f64) -> Limits {
    let drive = |speed: usize| {
        let speed = speed as f64;
        car.drive_force(speed).min(traction(car, speed, grip))
    };
    Limits {
        mass: car.mass,
        mu_long: MU_LONG * grip,
        mu_lat: MU_LAT * grip,
        load_sensitivity: LOAD_SENSITIVITY,
        downforce: 0.5 * AIR_DENSITY * (car.downforce_area[0] + car.downforce_area[1]),
        drag: 0.5 * AIR_DENSITY * car.drag_area,
        drive: (0..=FASTEST).map(drive).collect(),
    }
}

/// Greatest force the driven tyres can put down on a straight, where accelerating loads them by pitching the car.
fn traction(car: &CarParams, speed: f64, grip: f64) -> f64 {
    const REAR: usize = 2;
    let weight = (1.0 - car.front_weight) * car.mass * GRAVITY;
    let standing = weight + 0.5 * AIR_DENSITY * car.downforce_area[1] * speed * speed;
    let mut force = 0.0;
    // Force shifts load and load makes force. Every round shrinks the error to less than a third.
    for _ in 0..20 {
        let load = standing + force * car.cg_height / car.wheelbase;
        let excess = 0.5 * load / car.nominal_load[REAR] - 1.0;
        let friction = car.peak_friction[REAR][0] * (1.0 - car.load_sensitivity * excess);
        force = grip * friction * load;
    }
    force
}

/// Friction the whole car has for cornering at this speed, as an acceleration on the flat.
pub fn cornering(limits: &Limits, speed: f64) -> f64 {
    let weight = limits.mass * GRAVITY;
    let load = weight + limits.downforce * speed * speed;
    let friction = limits.mu_lat * (1.0 - limits.load_sensitivity * (load / weight - 1.0));
    friction * load / limits.mass
}
