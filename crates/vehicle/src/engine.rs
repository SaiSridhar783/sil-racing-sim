//! The engines that fit the car, in the order of the page's list. The rig parameter `engine` is the index.
//!
//! Known, as published for the race cars and rounded: capacity, peak power, the peak torque of the V6 (710 N m), the V12 (700)
//! and the inline-four (420). Estimates: where the other torque peaks lie, the shape of every curve in between, inertia, idle
//! speed, boost pressure and turbo lag. The rules trim the power by a few per cent from race to race anyway.

#[derive(Debug)]
pub struct Engine {
    pub cylinders: f64,
    /// Beyond this the valves no longer follow the cams, rev/min.
    pub redline: f64,
    /// Where the idle valve balances friction, rev/min.
    pub idle: f64,
    /// Full-throttle torque after friction with all the boost there is, rev/min to N m. The first and last rows only close the
    /// table: a stopped engine makes nothing, and at the end it has nothing left over for the clutch.
    pub torque: &'static [[f64; 2]],
    pub peak_torque_rpm: f64,
    /// Crankshaft, flywheel and clutch, kg m².
    pub inertia: f64,
    /// `None` for an engine that breathes by itself.
    pub turbo: Option<Turbo>,
    /// Chosen so that every engine runs out of revs at the same road speed in each gear.
    pub final_drive: f64,
}

#[derive(Debug)]
pub struct Turbo {
    /// Greatest pressure above the atmosphere, bar.
    pub boost: f64,
    /// The exhaust begins to drive the turbine at the first engine speed and gives full boost from the second, rev/min.
    pub spool: [f64; 2],
    /// Time constants of building boost and of losing it through the blow-off valve, s.
    pub lag: [f64; 2],
}

pub static ENGINES: [Engine; 7] = [FLAT_SIX, V6, V8, V10, V12, STRAIGHT_SIX, INLINE_FOUR];

/// 4.2 l, 370 kW at 8000.
const FLAT_SIX: Engine = Engine {
    cylinders: 6.0,
    redline: 9300.0,
    idle: 1263.0,
    torque: &[
        [0.0, 0.0],
        [1000.0, 250.0],
        [2000.0, 330.0],
        [3000.0, 390.0],
        [4000.0, 430.0],
        [5000.0, 460.0],
        [6000.0, 480.0],
        [6500.0, 485.0],
        [7000.0, 478.0],
        [7500.0, 462.0],
        [8000.0, 440.0],
        [8500.0, 408.0],
        [9000.0, 360.0],
        [9500.0, 280.0],
        [10000.0, 150.0],
        [10500.0, 0.0],
    ],
    peak_torque_rpm: 6500.0,
    inertia: 0.12,
    turbo: None,
    final_drive: 4.05,
};

/// 3.0 l, 440 kW at 7250. The turbos sit between the banks, so the exhaust has a short way to them.
const V6: Engine = Engine {
    cylinders: 6.0,
    redline: 8000.0,
    idle: 1250.0,
    torque: &[
        [0.0, 0.0],
        [1000.0, 90.0],
        [2000.0, 300.0],
        [3000.0, 540.0],
        [4000.0, 670.0],
        [5000.0, 704.0],
        [5500.0, 710.0],
        [6000.0, 692.0],
        [6500.0, 650.0],
        [7000.0, 600.0],
        [7250.0, 580.0],
        [7700.0, 530.0],
        [8000.0, 470.0],
        [8500.0, 300.0],
        [9000.0, 0.0],
    ],
    peak_torque_rpm: 5500.0,
    inertia: 0.11,
    turbo: Some(Turbo {
        boost: 1.3,
        spool: [1500.0, 3500.0],
        lag: [0.25, 0.10],
    }),
    final_drive: 3.465,
};

/// 6.2 l, 405 kW at 6800.
const V8: Engine = Engine {
    cylinders: 8.0,
    redline: 7500.0,
    idle: 1100.0,
    torque: &[
        [0.0, 0.0],
        [1000.0, 370.0],
        [2000.0, 470.0],
        [3000.0, 550.0],
        [4000.0, 605.0],
        [5000.0, 630.0],
        [5500.0, 626.0],
        [6000.0, 610.0],
        [6500.0, 585.0],
        [6800.0, 569.0],
        [7200.0, 530.0],
        [7500.0, 480.0],
        [8000.0, 320.0],
        [8600.0, 0.0],
    ],
    peak_torque_rpm: 5000.0,
    inertia: 0.17,
    turbo: None,
    final_drive: 3.24,
};

/// 5.2 l, 430 kW at 8000.
const V10: Engine = Engine {
    cylinders: 10.0,
    redline: 8500.0,
    idle: 1200.0,
    torque: &[
        [0.0, 0.0],
        [1000.0, 290.0],
        [2000.0, 380.0],
        [3000.0, 455.0],
        [4000.0, 510.0],
        [5000.0, 550.0],
        [6000.0, 572.0],
        [6500.0, 575.0],
        [7000.0, 566.0],
        [7500.0, 545.0],
        [8000.0, 513.0],
        [8200.0, 494.0],
        [8500.0, 445.0],
        [9000.0, 300.0],
        [9700.0, 0.0],
    ],
    peak_torque_rpm: 6500.0,
    inertia: 0.14,
    turbo: None,
    final_drive: 3.69,
};

/// 5.9 l, 440 kW at 6750.
const V12: Engine = Engine {
    cylinders: 12.0,
    redline: 7500.0,
    idle: 1050.0,
    torque: &[
        [0.0, 0.0],
        [1000.0, 390.0],
        [2000.0, 500.0],
        [3000.0, 590.0],
        [4000.0, 655.0],
        [5000.0, 694.0],
        [5500.0, 700.0],
        [6000.0, 680.0],
        [6500.0, 643.0],
        [6750.0, 622.0],
        [7200.0, 570.0],
        [7500.0, 510.0],
        [8000.0, 340.0],
        [8600.0, 0.0],
    ],
    peak_torque_rpm: 5500.0,
    inertia: 0.18,
    turbo: None,
    final_drive: 3.24,
};

/// 3.0 l, 430 kW at 6300.
const STRAIGHT_SIX: Engine = Engine {
    cylinders: 6.0,
    redline: 7000.0,
    idle: 1100.0,
    torque: &[
        [0.0, 0.0],
        [1000.0, 95.0],
        [2000.0, 390.0],
        [3000.0, 620.0],
        [4000.0, 685.0],
        [5000.0, 700.0],
        [5500.0, 694.0],
        [6000.0, 674.0],
        [6300.0, 652.0],
        [6700.0, 600.0],
        [7000.0, 530.0],
        [7500.0, 340.0],
        [8000.0, 0.0],
    ],
    peak_torque_rpm: 5000.0,
    inertia: 0.15,
    turbo: Some(Turbo {
        boost: 1.3,
        spool: [1300.0, 3000.0],
        lag: [0.32, 0.12],
    }),
    final_drive: 3.015,
};

/// 2.0 l, 255 kW at 6200. A single large turbo on a small engine takes longest.
const INLINE_FOUR: Engine = Engine {
    cylinders: 4.0,
    redline: 6800.0,
    idle: 1200.0,
    torque: &[
        [0.0, 0.0],
        [1000.0, 65.0],
        [2000.0, 200.0],
        [3000.0, 365.0],
        [4000.0, 412.0],
        [5000.0, 420.0],
        [5500.0, 415.0],
        [6000.0, 401.0],
        [6200.0, 393.0],
        [6500.0, 370.0],
        [6800.0, 330.0],
        [7300.0, 200.0],
        [7900.0, 0.0],
    ],
    peak_torque_rpm: 5000.0,
    inertia: 0.10,
    turbo: Some(Turbo {
        boost: 1.2,
        spool: [1500.0, 3300.0],
        lag: [0.40, 0.15],
    }),
    final_drive: 2.925,
};

impl Engine {
    /// N m after friction, with all the boost this speed gives.
    pub fn full_throttle_torque(&self, rpm: f64) -> f64 {
        let above = self.torque.partition_point(|row| row[0] <= rpm);
        if above == self.torque.len() {
            return 0.0;
        }
        let [[x0, y0], [x1, y1]] = [self.torque[above - 1], self.torque[above]];
        y0 + (y1 - y0) * (rpm - x0) / (x1 - x0)
    }

    /// Greatest boost at this speed, bar.
    pub fn full_boost(&self, rpm: f64) -> f64 {
        self.turbo.as_ref().map_or(0.0, |turbo| {
            let [begins, full] = turbo.spool;
            turbo.boost * ((rpm - begins) / (full - begins)).clamp(0.0, 1.0)
        })
    }
}
