//! The sprung body on its suspension.

use crate::tyre::Contact;
use crate::vector::{Rotation, Vector, add, cross, integrate, length, scale};
use crate::{Car, GRAVITY};

const AIR_DENSITY: f64 = 1.2;

/// Dampers are softer in bump, so a kerb does not throw the car, and stiffer in rebound.
const BUMP: f64 = 0.8;
const REBOUND: f64 = 1.2;
/// Travel left before the bump stop, m, and its stiffness, N/m.
pub(crate) const BUMP_STOP: [f64; 2] = [0.050, 500e3];

/// The car's motion in its own axes at the start of a step.
pub(crate) struct Motion {
    pub rotation: Rotation,
    pub velocity: Vector,
    pub gravity: Vector,
}

impl Car {
    pub(crate) fn motion(&self) -> Motion {
        let rotation = Rotation::new(self.attitude);
        Motion {
            rotation,
            velocity: rotation.to_body(self.velocity),
            gravity: rotation.to_body([0.0, 0.0, -GRAVITY]),
        }
    }

    /// Hub position from the centre of gravity, body axes.
    pub(crate) fn hub(&self, wheel: usize) -> Vector {
        let mut hub = self.params.hub(wheel);
        hub[2] += self.wheels[wheel].travel;
        hub
    }

    fn travel_rate(&self, wheel: usize, velocity: Vector) -> f64 {
        let body_there = add(velocity, cross(self.rates, self.hub(wheel)));
        self.hub_velocity[wheel] - body_there[2]
    }

    /// Spring, damper and anti-roll bar: pushes the body up and the hub down.
    pub(crate) fn suspension(&self, wheel: usize, motion: &Motion) -> f64 {
        let p = &self.params;
        let travel = self.wheels[wheel].travel;
        let other_side = self.wheels[wheel ^ 1].travel;
        let rate = self.travel_rate(wheel, motion.velocity);
        let direction = if rate > 0.0 { BUMP } else { REBOUND };
        let damping = p.damping[wheel] * direction * (1.0 + self.faults.damper[wheel]);
        let roll_bar = p.anti_roll_bar[wheel / 2] * (1.0 - self.faults.roll_bar[wheel / 2]);
        p.static_load(wheel) - p.unsprung_mass[wheel] * GRAVITY
            + p.wheel_rate[wheel] * (travel - self.faults.perch[wheel])
            + damping * rate
            + roll_bar * (travel - other_side)
            + BUMP_STOP[1] * (travel - BUMP_STOP[0]).max(0.0)
    }

    /// Moves body and hubs by one step, velocities first.
    pub(crate) fn move_body(
        &mut self,
        dt: f64,
        motion: &Motion,
        suspension: &[f64; 4],
        contacts: &[Contact; 4],
    ) {
        let p = &self.params;
        let speed = length(motion.velocity);
        let drag = -0.5 * AIR_DENSITY * p.drag_area * self.faults.drag_share() * speed;
        let mut force = scale(motion.velocity, drag);
        let mut moment = [0.0; 3];
        for (axle, area) in p.downforce_area.iter().enumerate() {
            let lost = [0.0, self.faults.wing][axle];
            let downforce = 0.5 * AIR_DENSITY * area * speed * speed * (1.0 - lost);
            force[2] -= downforce;
            moment[1] += downforce * p.hub(2 * axle)[0];
        }

        for (i, contact) in contacts.iter().enumerate() {
            let hub = self.hub(i);
            let [x, y, z] = contact.force;
            force = add(force, [x, y, suspension[i]]);
            moment = add(moment, cross(contact.patch, [x, y, 0.0]));
            moment = add(moment, cross(hub, [0.0, 0.0, suspension[i]]));
            // The hubs carry their own weight, so the sprung mass balances a little further back.
            moment[1] += p.unsprung_mass[i] * hub[0] * motion.gravity[2];

            let [u_x, u_y, _] = add(motion.velocity, cross(self.rates, hub));
            // A hub's velocity is kept along body z, an axis that turns under it.
            let turning = u_x * self.rates[1] - u_y * self.rates[0];
            self.hub_velocity[i] +=
                dt * ((z - suspension[i]) / p.unsprung_mass[i] + motion.gravity[2] + turning);
        }

        self.specific_force = [
            force[0] / p.mass,
            force[1] / p.mass,
            force[2] / p.sprung_mass(),
        ];
        let mut acceleration = motion.rotation.to_world(self.specific_force);
        acceleration[2] -= GRAVITY;
        self.velocity = add(self.velocity, scale(acceleration, dt));

        let spin = std::array::from_fn(|axis| p.inertia[axis] * self.rates[axis]);
        let moment = add(moment, cross(spin, self.rates));
        for axis in 0..3 {
            self.rates[axis] += dt * moment[axis] / p.inertia[axis];
        }

        self.position = add(self.position, scale(self.velocity, dt));
        self.attitude = integrate(self.attitude, self.rates, dt);
        let velocity = self.motion().velocity;
        for i in 0..4 {
            self.wheels[i].travel += dt * self.travel_rate(i, velocity);
        }
    }
}
