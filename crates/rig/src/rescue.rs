//! Marshals, who put a stranded car back on the road.

use crate::pose::Pose;
use crate::tables::Params;

/// A car slower than this for this many ticks needs help, m/s.
const STRANDED: f64 = 2.0;
const WAIT: u32 = 2000;
/// A standing start is over by now, s.
const STARTED: f64 = 2.0;

#[derive(Default)]
pub struct Marshals {
    /// How long the car has been standing, ms.
    standing: u32,
    button: bool,
}

impl Marshals {
    /// Whether to put the car back now, because it stands or because the host asks for it.
    pub fn called(&mut self, now: f64, p: &Params, pose: &Pose) -> bool {
        let pressed = p.in_recover == 1.0 && !self.button;
        self.button = p.in_recover == 1.0;
        self.standing = if now > STARTED && pose.speed < STRANDED {
            self.standing + 1
        } else {
            0
        };
        let called = pressed || p.marshal == 1.0 && self.standing >= WAIT;
        if called {
            self.standing = 0;
        }
        called
    }
}
