//! One wheel on the ground: contact patch, slip, force and tread temperature.

use crate::body::Motion;
use crate::vector::{Vector, add, cross, dot, length, scale};
use crate::{Car, Ground, Terrain};
use std::f64::consts::FRAC_PI_2;

/// Slip divides by speed. Below 1 m/s it divides by this instead, so a car can stand still.
const SLOWEST: f64 = 1.0;
/// Force answers a change of slip this many seconds ahead of the carcass. It stands in for carcass
/// damping: without it a braked wheel rings on its tyre at walking pace.
const LEAD: f64 = 0.004;

/// Tread rubber, J/K.
const TREAD_HEAT_CAPACITY: f64 = 8000.0;
/// Share of the sliding power that warms the tread. The road and the air in the contact patch carry off the rest.
const HEAT_INTO_TREAD: f64 = 0.17;
/// Rolling resistance on a hard road, as a share of the load. It is work done on the rubber, so all of it turns into heat there;
/// that keeps the lightly loaded inside tyres warm.
const FLEXING: f64 = 0.013;
/// W/K at standstill, and its rise per m/s.
const COOLING: [f64; 2] = [23.0, 0.78];
const AIR_TEMPERATURE: f64 = 25.0;

/// What the ground does to a wheel during one step, body axes.
pub(crate) struct Contact {
    /// Contact patch, from the centre of gravity.
    pub patch: Vector,
    pub force: Vector,
    /// Rolling resistance, N m.
    pub rolling_torque: f64,
}

impl Car {
    /// Finds the ground under a wheel and lets the tyre push against it for `dt`.
    pub(crate) fn touch_ground(
        &mut self,
        wheel: usize,
        dt: f64,
        steer: f64,
        motion: &Motion,
        terrain: &mut impl Terrain,
    ) -> Contact {
        let p = &self.params;
        let hub = self.hub(wheel);
        let hub_in_world = add(self.position, motion.rotation.to_world(hub));
        let ground = terrain.ground(wheel, hub_in_world[0], hub_in_world[1]);

        // One contact patch is small enough to treat the ground under it as a plane.
        let normal = motion.rotation.to_body(ground.normal);
        let height = (hub_in_world[2] - ground.z) * ground.normal[2];
        let squash = p.radius[wheel] - height;
        let load =
            (p.static_load(wheel) + p.tyre_stiffness[wheel] * squash) * self.faults.firmness(wheel);
        let load = load.max(0.0);
        let patch = add(hub, scale(normal, -height));

        let heading = [steer.cos(), steer.sin(), 0.0];
        let along = add(heading, scale(normal, -dot(heading, normal)));
        let along = scale(along, 1.0 / length(along));
        let across = cross(normal, along);

        let mut velocity = add(motion.velocity, cross(self.rates, patch));
        velocity[2] = self.hub_velocity[wheel];
        let velocity = [dot(velocity, along), dot(velocity, across)];

        let rolling_torque = ground.drag * load * p.radius[wheel] * self.faults.flexing(wheel);
        let [fx, fy] = self.push(wheel, dt, velocity, load, &ground);
        let grip = add(scale(along, fx), scale(across, fy));
        Contact {
            patch,
            force: add(scale(normal, load), grip),
            rolling_torque,
        }
    }

    /// Force along and across a wheel whose patch moves at `velocity` in the same two directions.
    fn push(
        &mut self,
        wheel: usize,
        dt: f64,
        velocity: [f64; 2],
        load: f64,
        ground: &Ground,
    ) -> [f64; 2] {
        let (p, faults) = (&self.params, &self.faults);
        let row = &mut self.wheels[wheel];
        let rim = row.omega * faults.rolling_radius(wheel, p.radius[wheel]);
        let pace = velocity[0].abs().max(rim.abs()).max(SLOWEST);
        let slip = [(rim - velocity[0]) / pace, -velocity[1] / pace];
        let peak = p.peak_slip[wheel];
        let relative = [slip[0] / peak[0], slip[1] / peak[1]];

        let share = grip_share(
            p.tyre_shape,
            relative,
            p.relaxation.map(|distance| pace / distance),
            &mut self.stretch[wheel],
            dt,
        );
        let sensitivity = 1.0 - p.load_sensitivity * (load / p.nominal_load[wheel] - 1.0);
        let friction = sensitivity * ground.mu * warmth(row.tyre_temp) * faults.tyre_grip(wheel);
        let most = p.peak_friction[wheel].map(|peak| peak * friction * load);
        let force = [most[0] * share[0], most[1] * share[1]];

        let sliding_power = (force[0] * (rim - velocity[0]) - force[1] * velocity[1]).abs();
        let cooling = COOLING[0] + COOLING[1] * velocity[0].abs();
        let flexing_power = FLEXING * load * velocity[0].abs() * faults.flexing(wheel);
        let heat = HEAT_INTO_TREAD * sliding_power + flexing_power
            - cooling * (row.tyre_temp - AIR_TEMPERATURE);
        row.tyre_temp += dt * heat / TREAD_HEAT_CAPACITY;

        row.slip = slip[0];
        row.alpha = velocity[1].atan2(velocity[0].abs().max(SLOWEST));
        [row.fx, row.fy] = force;
        row.fz = load;
        row.sat = relative[0].hypot(relative[1]);
        row.f_max = most[0].max(most[1]);
        row.mu = ground.mu;
        row.surface = ground.surface;
        force
    }
}

/// Force against slip, both relative to the peak: 1 at 1, 0.78 for a locked wheel.
pub(crate) fn curve(shape: f64, slip: f64) -> f64 {
    (shape * ((FRAC_PI_2 / shape).tan() * slip).atan()).sin()
}

/// Grip against tread temperature: best at 90 degC, 0.83 of it at 40 degC.
fn warmth(temperature: f64) -> f64 {
    (1.0 - 6.8e-5 * (temperature - 90.0).powi(2)).max(0.75)
}

/// Share of the available grip a tyre delivers along and across the wheel.
///
/// `slip` is relative to the slip of peak grip and `rate` is the speed over the relaxation length.
/// `stretch` is the slip the carcass has already taken up. Beyond the peak the patch slides and the
/// carcass stretches no further, so a sliding tyre does not store a slingshot.
fn grip_share(
    shape: f64,
    slip: [f64; 2],
    rate: [f64; 2],
    stretch: &mut [f64; 2],
    dt: f64,
) -> [f64; 2] {
    let sliding = slip[0].hypot(slip[1]).max(1.0);
    let felt: [f64; 2] = std::array::from_fn(|axis| {
        let gap = slip[axis] / sliding - stretch[axis];
        let rate = sliding * rate[axis];
        let felt = stretch[axis] + (LEAD * rate).min(1.0) * gap;
        stretch[axis] += gap * (1.0 - (-dt * rate).exp());
        felt
    });
    let size = felt[0].hypot(felt[1]).max(f64::MIN_POSITIVE);
    let share = curve(shape, size.min(1.0)) * curve(shape, sliding) / size;
    felt.map(|f| f * share)
}
