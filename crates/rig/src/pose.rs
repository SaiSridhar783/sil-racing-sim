//! Where the car is and how it moves, in the terms of driver and data logger.

use crate::world::{World, wrap};
use track::Location;
use vehicle::Car;

/// Below this a direction of travel means nothing, m/s.
const STANDING: f64 = 1.0;

pub struct Pose {
    pub position: [f64; 3],
    pub yaw: f64,
    /// Nose-down positive.
    pub pitch: f64,
    /// Right side down positive.
    pub roll: f64,
    /// Body axes.
    pub velocity: [f64; 3],
    pub speed: f64,
    pub yaw_rate: f64,
    /// Angle between where the car goes and where it points.
    pub beta: f64,
    /// Direction of travel, world.
    pub course: f64,
    pub place: Location,
    /// All four wheels beyond the white line.
    pub off_track: bool,
    /// All four wheels beyond the kerbs.
    pub off_road: bool,
    pub wrong_way: bool,
}

impl Pose {
    pub fn new(car: &Car, world: &World, hint: &mut usize) -> Self {
        let [forward, left, up] = axes(car.attitude);
        let velocity = [forward, left, up].map(|axis| dot(axis, car.velocity));
        let speed = car.velocity[0].hypot(car.velocity[1]);
        let yaw = forward[1].atan2(forward[0]);
        let beta = if speed > STANDING {
            velocity[1].atan2(velocity[0])
        } else {
            0.0
        };
        let place = world.locate(car.position[0], car.position[1], hint);
        let every_wheel = |surface: u8| car.wheels.iter().all(|wheel| wheel.surface >= surface);
        Self {
            position: car.position,
            yaw,
            pitch: -forward[2].asin(),
            roll: left[2].atan2(up[2]),
            velocity,
            speed,
            yaw_rate: car.rates[2],
            beta,
            course: yaw + beta,
            place,
            off_track: every_wheel(1),
            off_road: every_wheel(2),
            wrong_way: wrap(yaw - world.heading(place.s)).cos() < 0.0,
        }
    }
}

/// Body axes in the world: forward, left, up.
fn axes([w, x, y, z]: [f64; 4]) -> [[f64; 3]; 3] {
    [
        [
            1.0 - 2.0 * (y * y + z * z),
            2.0 * (x * y + w * z),
            2.0 * (x * z - w * y),
        ],
        [
            2.0 * (x * y - w * z),
            1.0 - 2.0 * (x * x + z * z),
            2.0 * (y * z + w * x),
        ],
        [
            2.0 * (x * z + w * y),
            2.0 * (y * z - w * x),
            1.0 - 2.0 * (x * x + y * y),
        ],
    ]
}

fn dot(a: [f64; 3], b: [f64; 3]) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}
