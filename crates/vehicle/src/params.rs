//! The numbers that make this car this car, and the geometry that follows from them.

use crate::GRAVITY;
use crate::engine::{ENGINES, Engine};
use crate::vector::Vector;

/// Representative of the GT3 class, not measurements of one car.
///
/// Arrays of four are per wheel, FL FR RL RR. Arrays of two are front and rear axle, or along and
/// across the wheel where the comment says so.
#[derive(Clone, Debug)]
pub struct CarParams {
    /// With driver and half a tank, kg.
    pub mass: f64,
    /// Share of the weight carried by the front axle.
    pub front_weight: f64,
    pub wheelbase: f64,
    pub track_width: [f64; 2],
    /// Height of the centre of gravity at static ride height, m.
    pub cg_height: f64,
    /// Roll, pitch and yaw, kg m². Roll and pitch are the sprung body's, yaw is the whole car's.
    pub inertia: [f64; 3],
    /// Drag coefficient times frontal area, m².
    pub drag_area: f64,
    /// Lift coefficient times area, m², positive down.
    pub downforce_area: [f64; 2],

    /// Hub, wheel, tyre and half the suspension links, kg.
    pub unsprung_mass: [f64; 4],
    /// Spring stiffness seen at the wheel, N/m.
    pub wheel_rate: [f64; 4],
    /// Mean of bump and rebound, N s/m.
    pub damping: [f64; 4],
    /// N per metre of difference in travel between left and right.
    pub anti_roll_bar: [f64; 2],

    /// Rolling radius, m.
    pub radius: [f64; 4],
    pub wheel_inertia: [f64; 4],
    /// Vertical, N/m.
    pub tyre_stiffness: [f64; 4],
    /// Load at which `peak_friction` was measured, N.
    pub nominal_load: [f64; 4],
    /// Share of the friction coefficient lost when the load doubles from nominal.
    pub load_sensitivity: f64,
    /// Greatest friction coefficient, along and across the wheel.
    pub peak_friction: [[f64; 2]; 4],
    /// Slip at which it is reached, along and across.
    pub peak_slip: [[f64; 2]; 4],
    /// How sharply grip falls beyond the peak: C of the force curve.
    pub tyre_shape: f64,
    /// Distance rolled while the carcass takes up most of a change in slip, along and across, m.
    pub relaxation: [f64; 2],

    /// Brake torque per caliper pressure, N m/bar.
    pub brake_gain: [f64; 4],
    /// Time constants of caliper pressure when it is applied and when it is released, s.
    pub brake_lag: [f64; 2],
    /// Steering stop, rad at the road wheels.
    pub full_lock: f64,

    pub engine: &'static Engine,
    /// Engine friction at standstill, N m, and its rise per rev/min.
    pub engine_friction: [f64; 2],
    pub clutch_capacity: f64,
    pub gear_ratios: [f64; 6],
    /// Share of the power that survives gearbox and final drive.
    pub efficiency: f64,
}

const fn axles<T: Copy>(front: T, rear: T) -> [T; 4] {
    [front, front, rear, rear]
}

impl Default for CarParams {
    fn default() -> Self {
        Self {
            mass: 1365.0,
            front_weight: 0.45,
            wheelbase: 2.66,
            track_width: [1.68, 1.66],
            cg_height: 0.44,
            inertia: [420.0, 1650.0, 1850.0],
            drag_area: 1.10,
            downforce_area: [1.25, 1.75],

            unsprung_mass: axles(38.0, 42.0),
            wheel_rate: axles(150e3, 170e3),
            damping: axles(8200.0, 9600.0),
            anti_roll_bar: [60e3, 40e3],

            radius: axles(0.340, 0.354),
            wheel_inertia: axles(1.5, 1.9),
            tyre_stiffness: axles(290e3, 310e3),
            nominal_load: axles(3500.0, 4200.0),
            load_sensitivity: 0.11,
            peak_friction: axles([1.72, 1.70], [1.74, 1.70]),
            peak_slip: axles([0.12, 0.115], [0.12, 0.105]),
            tyre_shape: 1.5,
            relaxation: [0.12, 0.30],

            brake_gain: axles(45.0, 26.0),
            brake_lag: [0.012, 0.008],
            full_lock: 0.42,

            engine: &ENGINES[0],
            engine_friction: [18.0, 0.0075],
            clutch_capacity: 900.0,
            gear_ratios: [3.20, 2.20, 1.70, 1.38, 1.16, 1.00],
            efficiency: 0.92,
        }
    }
}

impl CarParams {
    /// The same car with another of `ENGINES`. It weighs the same, because the rules of the class balance the cars.
    pub fn with_engine(index: usize) -> Self {
        Self {
            engine: &ENGINES[index],
            ..Self::default()
        }
    }

    /// Hub of a wheel at static ride height, from the centre of gravity, body axes.
    pub(crate) fn hub(&self, wheel: usize) -> Vector {
        let ahead = if wheel < 2 {
            1.0 - self.front_weight
        } else {
            -self.front_weight
        };
        let left = if wheel.is_multiple_of(2) { 0.5 } else { -0.5 };
        [
            ahead * self.wheelbase,
            left * self.track_width[wheel / 2],
            self.radius[wheel] - self.cg_height,
        ]
    }

    /// Tyre load at rest on level ground.
    pub(crate) fn static_load(&self, wheel: usize) -> f64 {
        let share = if wheel < 2 {
            self.front_weight
        } else {
            1.0 - self.front_weight
        };
        0.5 * share * self.mass * GRAVITY
    }

    pub(crate) fn sprung_mass(&self) -> f64 {
        self.mass - self.unsprung_mass.iter().sum::<f64>()
    }
}
