//! Engine, gearbox, clutch, differential and brakes.
//!
//! Everything that rubs is a velocity constraint: the torque that brings both sides to the same
//! speed within this step, limited by what the element can hold. It locks exactly, never turns a
//! wheel backwards and is stable at any stiffness.

use crate::tyre::Contact;
use crate::{Car, CarParams, Controls};
use std::f64::consts::TAU;

/// rad/s to rev/min.
const RPM: f64 = 60.0 / TAU;

/// The idle valve starts to open this far above idle speed, is open after the second number, rev/min, and then adds so much, N m.
const IDLE_VALVE_ABOVE: f64 = 137.0;
const IDLE_VALVE_RANGE: f64 = 400.0;
const IDLE_VALVE_TORQUE: f64 = 80.0;

/// Time constants of the throttle actuator and of the intake manifold behind it, s.
const PLATE_LAG: f64 = 0.025;
const MANIFOLD_LAG: f64 = 0.025;
const SHIFT_TIME: f64 = 0.045;

/// Greatest torque difference between the rear wheels: a preload, N m, plus a share of the axle
/// torque under power and on overrun.
const LOCK_PRELOAD: f64 = 80.0;
const LOCK_POWER: f64 = 0.35;
const LOCK_OVERRUN: f64 = 0.20;

/// Discs, front and rear, J/K: 11 and 8 kg of iron.
const DISC_HEAT_CAPACITY: [f64; 2] = [11.0 * 560.0, 8.0 * 560.0];
/// W/K at standstill, and its rise per m/s.
const DISC_COOLING: [f64; 2] = [15.0, 1.35];
const AIR_TEMPERATURE: f64 = 25.0;

/// Share of a first-order lag covered in `dt`.
fn follow(dt: f64, time_constant: f64) -> f64 {
    1.0 - (-dt / time_constant).exp()
}

impl CarParams {
    /// Engine revolutions per turn of the rear wheels.
    fn overall_ratio(&self, gear: usize) -> f64 {
        self.gear_ratios[gear - 1] * self.engine.final_drive
    }

    /// Engine speed for a car rolling at `speed`: matched to the gear, but never below idle.
    pub(crate) fn matched_engine_speed(&self, speed: f64, gear: usize) -> f64 {
        let turning = match gear {
            0 => 0.0,
            _ => speed / self.radius[2] * self.overall_ratio(gear),
        };
        turning.max(self.engine.idle / RPM)
    }

    /// Greatest drive force at the contact patches at this speed, best gear, N.
    ///
    /// Below peak torque in first the clutch may slip, as it does in a launch.
    pub fn drive_force(&self, speed: f64) -> f64 {
        let force = |gear: usize| {
            let ratio = self.overall_ratio(gear);
            let rpm = speed / self.radius[2] * ratio * RPM;
            let torque = self
                .engine
                .full_throttle_torque(rpm.max(self.engine.peak_torque_rpm));
            torque * ratio * self.efficiency / self.radius[2]
        };
        (1..=self.gear_ratios.len()).map(force).fold(0.0, f64::max)
    }
}

impl Car {
    /// Turns the four wheels and the engine by one step.
    pub(crate) fn turn_wheels(&mut self, dt: f64, controls: &Controls, contacts: &[Contact; 4]) {
        self.press_calipers(dt, &controls.pressure);
        self.change_gear(dt, controls.gear);
        self.run_engine(dt, controls);

        let (p, faults) = (&self.params, &self.faults);
        let wheels = &self.wheels;
        // Torques here are per wheel and include `momentum`, what it would take to stop it now.
        let momentum = |i: usize| wheels[i].omega * p.wheel_inertia[i] / dt;
        let road = |i: usize| -wheels[i].fx * faults.rolling_radius(i, p.radius[i]);
        let rub = |i: usize, torque: f64| {
            let capacity =
                faults.brake_torque(i, p.brake_gain[i], wheels[i].bar) + contacts[i].rolling_torque;
            torque - torque.clamp(-capacity, capacity)
        };

        // Clutch and differential have to know what the brakes are about to do.
        let rear = [2, 3].map(|i| rub(i, momentum(i) + road(i)));
        let (clutch, axle) = self.clutch_torque(dt, controls.clutch, rear);
        let [left, right] = self.split(axle, rear);

        let drive = [0.0, 0.0, left, right];
        let next = std::array::from_fn::<_, 4, _>(|i| {
            rub(i, momentum(i) + road(i) + drive[i]) * dt / p.wheel_inertia[i]
        });
        let engine = self.engine_speed + dt * (self.engine_torque - clutch) / p.engine.inertia;
        self.engine_speed = engine.max(0.0);
        for (wheel, omega) in self.wheels.iter_mut().zip(next) {
            wheel.omega = omega;
        }
    }

    fn press_calipers(&mut self, dt: f64, pressure: &[f64; 4]) {
        let speed = crate::vector::length(self.velocity);
        for (i, wheel) in self.wheels.iter_mut().enumerate() {
            let [apply, release] = self.params.brake_lag;
            let target = pressure[i] * (1.0 - self.faults.leak[i]);
            let lag = if target > wheel.bar { apply } else { release };
            wheel.bar += (target - wheel.bar) * follow(dt, lag);

            let gain = self.params.brake_gain[i];
            let power = self.faults.brake_torque(i, gain, wheel.bar) * wheel.omega.abs();
            let cooling = DISC_COOLING[0] + DISC_COOLING[1] * speed;
            let heat = power - cooling * (wheel.disc_temp - AIR_TEMPERATURE);
            wheel.disc_temp += dt * heat / DISC_HEAT_CAPACITY[i / 2];
        }
    }

    fn change_gear(&mut self, dt: f64, target: usize) {
        if target != self.target_gear {
            self.target_gear = target;
            self.gear = 0;
            self.shifting = SHIFT_TIME;
        }
        self.shifting -= dt;
        if self.shifting <= 0.0 {
            self.gear = self.target_gear;
        }
    }

    fn run_engine(&mut self, dt: f64, controls: &Controls) {
        self.plate += (controls.throttle - self.plate) * follow(dt, PLATE_LAG);
        self.manifold += (self.plate - self.manifold) * follow(dt, MANIFOLD_LAG);

        let engine = self.params.engine;
        let rpm = self.engine_speed * RPM;
        let full_boost = engine.full_boost(rpm);
        if let Some(turbo) = &engine.turbo {
            // Charge that does not burn in the cylinder burns in the exhaust, so an ignition cut costs no boost.
            let goal = self.manifold * full_boost;
            let [building, losing] = turbo.lag;
            let lag = if goal > self.boost { building } else { losing };
            self.boost += (goal - self.boost) * follow(dt, lag);
        }
        // A cylinder burns as much as the pressure in front of it fills in.
        let charge = (1.0 + self.boost) / (1.0 + full_boost);

        let [standstill, rise] = self.params.engine_friction;
        let friction = standstill + rise * rpm;
        // Each cylinder fires once in a turn of the camshaft. The bad one comes first; which one it is the car cannot tell.
        self.cycle = (self.cycle + dt * self.engine_speed / (2.0 * TAU)).fract();
        let firing = if self.cycle * engine.cylinders < 1.0 {
            1.0 - self.faults.cylinder
        } else {
            1.0
        };
        let burning = self.manifold * (1.0 - controls.ign_cut) * charge * firing;
        let closed = engine.idle + IDLE_VALVE_ABOVE;
        let idle = IDLE_VALVE_TORQUE * ((closed - rpm) / IDLE_VALVE_RANGE).clamp(0.0, 1.0);
        self.engine_torque =
            burning * (engine.full_throttle_torque(rpm) + friction) + idle - friction;
    }

    /// Torque the clutch takes from the engine, and what reaches the rear axle. `rear` is the torque
    /// that would stop each rear wheel within this step if the clutch were open.
    fn clutch_torque(&self, dt: f64, engagement: f64, rear: [f64; 2]) -> (f64, f64) {
        if self.gear == 0 {
            return (0.0, 0.0);
        }
        let p = &self.params;
        let ratio = p.overall_ratio(self.gear);
        let axle_inertia = p.wheel_inertia[2] + p.wheel_inertia[3];
        let gap = self.engine_speed / dt + self.engine_torque / p.engine.inertia
            - ratio * (rear[0] + rear[1]) / axle_inertia;
        // Losses always work against whoever is driving.
        let efficiency = if gap > 0.0 {
            p.efficiency
        } else {
            1.0 / p.efficiency
        };
        let compliance = 1.0 / p.engine.inertia + efficiency * ratio * ratio / axle_inertia;
        let capacity = p.clutch_capacity * engagement * (1.0 - self.faults.clutch);
        let torque = (gap / compliance).clamp(-capacity, capacity);
        (torque, efficiency * ratio * torque)
    }

    /// Axle torque for the left and the right rear wheel.
    fn split(&self, axle: f64, rear: [f64; 2]) -> [f64; 2] {
        let lock = if axle > 0.0 { LOCK_POWER } else { LOCK_OVERRUN };
        let capacity = LOCK_PRELOAD + lock * axle.abs();
        let difference = (rear[0] - rear[1]).clamp(-capacity, capacity);
        [0.5 * (axle - difference), 0.5 * (axle + difference)]
    }
}
