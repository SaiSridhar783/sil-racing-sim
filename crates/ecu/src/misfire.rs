//! Finds a cylinder that does not fire. It slows the crankshaft once in two turns, so the bend of the engine-speed curve is
//! compared with a square wave that turns with the camshaft, and with the same wave a quarter turn later. Kerbs, bumps and
//! gear changes have another rhythm and average out.
use crate::cal;

pub struct Misfire {
    /// The two readings before this one, older first.
    last: [f32; 2],
    readings: u32,
    /// Position in one turn of the camshaft, 0..1.
    phase: f32,
    sums: [f32; 2],
    /// Latched: a cylinder that fires again still needs a mechanic.
    pub found: bool,
}

impl Misfire {
    pub const fn new() -> Self {
        Self {
            last: [0.0; 2],
            readings: 0,
            phase: 0.0,
            sums: [0.0; 2],
            found: false,
        }
    }

    /// Every medium task. `rpm` is a new reading while the engine pulls through a closed clutch and nothing cuts the ignition.
    pub fn update(&mut self, rpm: Option<f32>) {
        let Some(rpm) = rpm else {
            *self = Self {
                found: self.found,
                ..Self::new()
            };
            return;
        };
        let [before, last] = self.last;
        self.last = [last, rpm];
        self.readings += 1;
        if self.readings <= cal::MISFIRE_SETTLE {
            return;
        }
        self.phase += rpm * cal::MEDIUM_S / 120.0;
        if self.phase >= 1.0 {
            self.phase -= 1.0;
        }
        let bend = rpm - 2.0 * last + before;
        self.sums[0] += if self.phase < 0.5 { bend } else { -bend };
        self.sums[1] += if (0.25..0.75).contains(&self.phase) {
            bend
        } else {
            -bend
        };
        if self.readings == cal::MISFIRE_SETTLE + cal::MISFIRE_WINDOW {
            let ripple = (self.sums[0].abs() + self.sums[1].abs()) / cal::MISFIRE_WINDOW as f32;
            self.found |= ripple > cal::MISFIRE_RIPPLE_RPM;
            self.sums = [0.0; 2];
            self.readings = cal::MISFIRE_SETTLE;
        }
    }
}

#[cfg(test)]
mod tests {
    extern crate std;
    use super::*;
    use std::f32::consts::TAU;

    /// Readings until something is found, or `None` after ten windows.
    fn search(rpm: impl Fn(u32) -> Option<f32>) -> Option<u32> {
        let mut misfire = Misfire::new();
        (0..10 * cal::MISFIRE_WINDOW).find(|&reading| {
            misfire.update(rpm(reading));
            misfire.found
        })
    }

    /// 10 rpm of ripple around 5300 rpm, so many times a second.
    fn ripple(reading: u32, hertz: f32) -> f32 {
        5300.0 + 5.0 * (TAU * hertz * reading as f32 * cal::MEDIUM_S).sin()
    }

    #[test]
    fn a_ripple_in_step_with_the_camshaft_is_found_in_the_first_window() {
        let found = search(|reading| Some(ripple(reading, 5300.0 / 120.0)));
        assert_eq!(found, Some(cal::MISFIRE_SETTLE + cal::MISFIRE_WINDOW - 1));
    }

    #[test]
    fn another_rhythm_a_steady_speed_and_a_steady_pull_are_no_misfire() {
        assert_eq!(search(|reading| Some(ripple(reading, 12.0))), None);
        assert_eq!(search(|_| Some(5300.0)), None);
        assert_eq!(search(|reading| Some(3000.0 + 2.0 * reading as f32)), None);
    }

    #[test]
    fn a_missing_reading_starts_the_search_again_and_forgives_nothing() {
        let gaps = |every: u32| {
            search(move |reading| (reading % every != 0).then(|| ripple(reading, 5300.0 / 120.0)))
        };
        assert_eq!(gaps(150), None);
        let mut misfire = Misfire::new();
        misfire.found = true;
        misfire.update(None);
        assert!(misfire.found);
    }
}
