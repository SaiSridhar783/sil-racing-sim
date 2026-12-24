//! The fastest speed along a given path, for a car that is a point with the friction of four tyres.

use crate::ROLLING_RESISTANCE;

const G: f64 = 9.81;
/// Where the search for the cornering speed stops, m/s. The car tops out at 78.
const FASTEST: f64 = 100.0;

pub struct Limits {
    pub mass: f64,
    /// Whole-car friction: mu = mu_0 (1 - k (N / (m g) - 1)), N = total load.
    pub mu_long: f64,
    pub mu_lat: f64,
    pub load_sensitivity: f64,
    /// N per (m/s)².
    pub downforce: f64,
    pub drag: f64,
    /// Greatest drive force, N, at 0, 1, 2 ... m/s.
    pub drive: Vec<f64>,
}

/// The driven line at one node.
pub(crate) struct PathPoint {
    /// Metres to the next point.
    pub step: f64,
    /// Curvature in plan, left positive, and in the vertical, positive in a dip.
    pub kappa: f64,
    pub kappa_vertical: f64,
    /// Rise per metre.
    pub gradient: f64,
    /// Radians, positive when the left side is higher.
    pub bank: f64,
}

/// Speeds at the limit of car and tyres, and at the limit of the tyres alone.
pub(crate) fn fastest(path: &[PathPoint], limits: &Limits) -> (Vec<f64>, Vec<f64>) {
    let mut limit: Vec<f64> = path
        .iter()
        .map(|point| limits.cornering_speed(point))
        .collect();
    brake(path, limits, &mut limit);
    accelerate(path, limits, &mut limit, |_| f64::INFINITY);
    let mut v = limit.clone();
    accelerate(path, limits, &mut v, |v| limits.drive_force(v));
    (v, limit)
}

impl Limits {
    /// Load on the tyres at this speed, and the lateral force the corner asks of them.
    pub(crate) fn forces(&self, point: &PathPoint, v: f64) -> (f64, f64) {
        let (sin, cos) = point.bank.sin_cos();
        let sideways = v * v * point.kappa;
        let upwards = G + v * v * point.kappa_vertical;
        let load = self.mass * (upwards * cos - sideways * sin) + self.downforce * v * v;
        (load.max(0.0), self.mass * (sideways * cos + upwards * sin))
    }

    pub(crate) fn friction(&self, mu: f64, load: f64) -> f64 {
        mu * (1.0 - self.load_sensitivity * (load / (self.mass * G) - 1.0)) * load
    }

    /// Longitudinal force the tyres have left beside cornering, by the friction ellipse.
    fn grip(&self, point: &PathPoint, v: f64) -> f64 {
        let (load, lateral) = self.forces(point, v);
        let used = lateral / self.friction(self.mu_lat, load);
        let left = (1.0 - used * used).max(0.0).sqrt();
        left * self.friction(self.mu_long, load)
    }

    fn drive_force(&self, v: f64) -> f64 {
        let last = self.drive.len() - 1;
        let i = (v as usize).min(last);
        let next = (i + 1).min(last);
        self.drive[i] + (self.drive[next] - self.drive[i]) * v.fract()
    }

    /// What slows the car without the brakes: air, rolling resistance and the hill.
    fn resistance(&self, point: &PathPoint, v: f64) -> f64 {
        let (load, _) = self.forces(point, v);
        self.drag * v * v + ROLLING_RESISTANCE * load + self.mass * G * point.gradient
    }

    fn cornering_speed(&self, point: &PathPoint) -> f64 {
        let holds = |v: f64| {
            let (load, lateral) = self.forces(point, v);
            lateral.abs() <= self.friction(self.mu_lat, load)
        };
        if holds(FASTEST) {
            return FASTEST;
        }
        let (mut low, mut high) = (0.0, FASTEST);
        for _ in 0..30 {
            let middle = 0.5 * (low + high);
            *(if holds(middle) { &mut low } else { &mut high }) = middle;
        }
        low
    }
}

/// Lowers speeds until the brakes can reach each one from the one before.
fn brake(path: &[PathPoint], limits: &Limits, v: &mut [f64]) {
    let count = path.len();
    // Twice round, because the lap has no beginning to start from.
    for i in (0..2 * count).rev() {
        let (here, next) = (i % count, (i + 1) % count);
        let force = limits.grip(&path[next], v[next]) + limits.resistance(&path[next], v[next]);
        let reachable = v[next] * v[next] + 2.0 * path[here].step * force / limits.mass;
        v[here] = v[here].min(reachable.sqrt());
    }
}

/// Lowers speeds until the car can reach each one from the one before with this much engine.
fn accelerate(path: &[PathPoint], limits: &Limits, v: &mut [f64], engine: impl Fn(f64) -> f64) {
    let count = path.len();
    for i in 0..2 * count {
        let (here, next) = (i % count, (i + 1) % count);
        let force = limits.grip(&path[here], v[here]).min(engine(v[here]))
            - limits.resistance(&path[here], v[here]);
        let reachable = v[here] * v[here] + 2.0 * path[here].step * force / limits.mass;
        v[next] = v[next].min(reachable.sqrt());
    }
}
