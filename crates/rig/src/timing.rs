//! Lap counter and stopwatch.

const TICK: f64 = 0.001;

pub struct Timing {
    /// Distance along the circuit, counting on from lap to lap and back when the car rolls back.
    travelled: f64,
    /// Where the next lap begins, in laps on the same scale.
    next_line: f64,
    lap_began: Option<f64>,
    pub lap: f64,
    pub last_lap: f64,
    pub best_lap: f64,
    pub last_lap_valid: bool,
    pub lap_valid: bool,
}

impl Timing {
    /// `start` is negative before the start line.
    pub fn new(start: f64) -> Self {
        Self {
            travelled: start,
            next_line: if start < 0.0 { 0.0 } else { 1.0 },
            lap_began: None,
            lap: 0.0,
            last_lap: 0.0,
            best_lap: 0.0,
            last_lap_valid: false,
            lap_valid: true,
        }
    }

    /// The car is at `s` at the time `now`, one tick after the last call.
    pub fn update(&mut self, now: f64, s: f64, length: f64, off_track: bool) {
        let ahead = s - self.travelled;
        let moved = ahead - length * (ahead / length).round();
        self.travelled += moved;
        self.lap_valid &= !off_track;
        if self.travelled >= self.next_line * length {
            let late = (self.travelled - self.next_line * length) / moved * TICK;
            self.cross_line(now - late);
            self.next_line += 1.0;
        }
    }

    fn cross_line(&mut self, now: f64) {
        if let Some(began) = self.lap_began {
            self.last_lap = now - began;
            self.last_lap_valid = self.lap_valid;
            if self.lap_valid && (self.best_lap == 0.0 || self.last_lap < self.best_lap) {
                self.best_lap = self.last_lap;
            }
        }
        self.lap += 1.0;
        self.lap_began = Some(now);
        self.lap_valid = true;
    }

    /// Since the last crossing; 0 until the first.
    pub fn lap_time(&self, now: f64) -> f64 {
        self.lap_began.map_or(0.0, |began| now - began)
    }
}
