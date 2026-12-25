//! A GT3-class race car with fourteen degrees of freedom: a rigid body (6), four hubs moving along
//! body z (4) and four spinning wheels (4), plus engine speed, boost, carcass stretch, caliper pressures
//! and temperatures.
//!
//! SI units, radians, bar. World x east, y north, z up. Body x forward, y left, z up. Left turns are
//! positive. Wheels are FL, FR, RL, RR = 0..3.
#![forbid(unsafe_code)]

mod body;
mod driveline;
mod engine;
mod faults;
mod params;
#[cfg(test)]
mod tests;
mod tyre;
mod vector;

pub use engine::{ENGINES, Engine};
pub use faults::Faults;
pub use params::CarParams;
use vector::{Quaternion, Rotation, Vector, then, turn};

const GRAVITY: f64 = 9.81;
const DISC_TEMPERATURE: f64 = 400.0;

/// What reaches the car's actuators.
#[derive(Clone, Copy, Debug, Default)]
pub struct Controls {
    /// Mean front road-wheel angle.
    pub steer: f64,
    /// Throttle plate target, 0..1.
    pub throttle: f64,
    /// Share of the combustion torque removed, 0..1.
    pub ign_cut: f64,
    /// 0 = open, 1 = fully clamped.
    pub clutch: f64,
    /// Target gear, 0 = neutral.
    pub gear: usize,
    /// Pressure on the way to each caliper.
    pub pressure: [f64; 4],
}

/// The ground at one point.
#[derive(Clone, Copy, Debug)]
pub struct Ground {
    pub z: f64,
    /// Unit vector, world axes.
    pub normal: [f64; 3],
    /// Multiplies the tyre's own friction coefficient.
    pub mu: f64,
    /// Complete rolling-resistance coefficient, tyre included.
    pub drag: f64,
    pub surface: u8,
}

pub trait Terrain {
    fn ground(&mut self, wheel: usize, x: f64, y: f64) -> Ground;
}

/// Same names, units and signs as the per-wheel rows of the rig's `Channels`.
#[derive(Clone, Copy, Debug, Default)]
pub struct Wheel {
    pub omega: f64,
    /// Longitudinal slip over the faster of road and rim speed. Locked = -1.
    pub slip: f64,
    /// Slip angle: where the wheel goes against where it points, left positive, as sideslip is.
    pub alpha: f64,
    pub fx: f64,
    pub fy: f64,
    pub fz: f64,
    /// Combined slip relative to the slip of peak grip.
    pub sat: f64,
    /// Largest friction force the tyre could give now.
    pub f_max: f64,
    pub tyre_temp: f64,
    pub disc_temp: f64,
    /// Caliper pressure.
    pub bar: f64,
    /// Suspension travel from static ride height, bump positive.
    pub travel: f64,
    /// Friction multiplier of the ground.
    pub mu: f64,
    pub surface: u8,
}

#[derive(Clone, Debug)]
pub struct Car {
    /// The healthy car.
    pub params: CarParams,
    pub faults: Faults,
    /// Centre of gravity, world.
    pub position: Vector,
    /// World.
    pub velocity: Vector,
    /// Unit quaternion w x y z, body to world.
    pub attitude: Quaternion,
    /// Body.
    pub rates: Vector,
    /// Body, mean over the last step; z is +9.81 at rest.
    pub specific_force: Vector,
    pub wheels: [Wheel; 4],
    /// rad/s
    pub engine_speed: f64,
    /// After friction, at the crankshaft.
    pub engine_torque: f64,
    /// Throttle plate, 0..1.
    pub plate: f64,
    /// Pressure in the intake above the atmosphere, bar. 0 without a turbocharger.
    pub boost: f64,
    /// Engaged, 0 while shifting.
    pub gear: usize,

    /// Along body z, against the ground and not against the body.
    hub_velocity: [f64; 4],
    /// Slip each carcass has taken up, along and across, relative to the slip of peak grip.
    stretch: [[f64; 2]; 4],
    /// Air behind the plate, 0..1.
    manifold: f64,
    target_gear: usize,
    /// Neutral time left, s.
    shifting: f64,
    /// Position in one turn of the camshaft, 0..1.
    cycle: f64,
}

impl Car {
    /// A car in the air at the origin; `place` puts it on the ground.
    pub fn new(params: CarParams) -> Self {
        Self {
            params,
            faults: Faults::default(),
            position: [0.0; 3],
            velocity: [0.0; 3],
            attitude: [1.0, 0.0, 0.0, 0.0],
            rates: [0.0; 3],
            specific_force: [0.0; 3],
            wheels: [Wheel::default(); 4],
            engine_speed: 0.0,
            engine_torque: 0.0,
            plate: 0.0,
            boost: 0.0,
            gear: 0,
            hub_velocity: [0.0; 4],
            stretch: [[0.0; 2]; 4],
            manifold: 0.0,
            target_gear: 0,
            shifting: 0.0,
            cycle: 0.0,
        }
    }

    /// Settled at static ride height, wheels rolling, engine matched to the gear, tyres at
    /// `tyre_temp`, discs at 400 degC. Nothing of the car's past survives.
    #[allow(clippy::too_many_arguments)]
    pub fn place(
        &mut self,
        x: f64,
        y: f64,
        yaw: f64,
        speed: f64,
        gear: usize,
        tyre_temp: f64,
        terrain: &mut impl Terrain,
    ) {
        let mut car = Self::new(self.params.clone());
        let p = &car.params;
        let (sin, cos) = yaw.sin_cos();
        let ground: [Ground; 4] = std::array::from_fn(|i| {
            let [ahead, left, _] = p.hub(i);
            terrain.ground(
                i,
                x + ahead * cos - left * sin,
                y + ahead * sin + left * cos,
            )
        });

        // The car stands parallel to the plane through its four contact patches.
        let [fl, fr, rl, rr] = ground.map(|g| g.z);
        let climb = (fl + fr - rl - rr) / (2.0 * p.wheelbase);
        let bank = (fl + rl - fr - rr) / (p.track_width[0] + p.track_width[1]);
        let pitch = -climb.atan();
        let roll = (bank * pitch.cos()).atan();
        car.attitude = then(then(turn(2, yaw), turn(1, pitch)), turn(0, roll));
        let rotation = Rotation::new(car.attitude);
        let under = 0.5 * (p.front_weight * (fl + fr) + (1.0 - p.front_weight) * (rl + rr));
        let up = rotation.to_world([0.0, 0.0, 1.0]);
        car.position = [x, y, under + p.cg_height / up[2]];
        car.velocity = rotation.to_world([speed, 0.0, 0.0]);
        car.specific_force = rotation.to_body([0.0, 0.0, GRAVITY]);

        car.engine_speed = p.matched_engine_speed(speed, gear);
        car.gear = gear;
        car.target_gear = gear;
        car.wheels = std::array::from_fn(|i| Wheel {
            omega: speed / p.radius[i],
            fz: p.static_load(i),
            tyre_temp,
            disc_temp: DISC_TEMPERATURE,
            mu: ground[i].mu,
            surface: ground[i].surface,
            ..Wheel::default()
        });
        *self = car;
    }

    pub fn step(&mut self, dt: f64, controls: &Controls, terrain: &mut impl Terrain) {
        let motion = self.motion();
        let suspension = std::array::from_fn(|i| self.suspension(i, &motion));
        let lock = self.params.full_lock;
        let steer = controls.steer.clamp(-lock, lock);
        let contacts = std::array::from_fn(|i| {
            let steer = if i < 2 { steer } else { 0.0 };
            let steer = steer - self.faults.toe[i];
            self.touch_ground(i, dt, steer, &motion, terrain)
        });
        self.turn_wheels(dt, controls, &contacts);
        self.move_body(dt, &motion, &suspension, &contacts);
    }
}
