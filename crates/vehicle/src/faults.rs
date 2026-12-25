//! What is broken. Zero everywhere is a healthy car, and then every formula gives what it gave before, to the last bit:
//! a fault only multiplies by 1 - 0 or 1 + 0, subtracts 0, or takes the larger of a pressure and 0. It never adds 0,
//! because -0 + 0 is +0.

/// Share of a tyre's stiffness that its air provides; the carcass does the rest.
const AIR: f64 = 0.8;
/// Without air a tyre rolls on a radius smaller by this share, has this much less grip and flexes this much more.
const SHRINK: f64 = 0.015;
const GRIP: f64 = 0.25;
const FLEX: f64 = 2.0;
/// The rear wing's share of the drag.
const WING_DRAG: f64 = 0.25;

/// Per wheel where there are four. Units and ranges are those of the rig's `fault_` parameters.
#[derive(Clone, Copy, Debug, Default)]
pub struct Faults {
    /// Pressure with which the pads still press when the brake is off, bar.
    pub drag: [f64; 4],
    /// Share of the brake pressure that does not reach the caliper.
    pub leak: [f64; 4],
    /// Share of the friction between pads and disc that is lost.
    pub pad: [f64; 4],
    /// Share of the tyre pressure that is lost.
    pub puncture: [f64; 4],
    /// How far the spring perch has unscrewed, m.
    pub perch: [f64; 4],
    /// Extra damping as a multiple of the healthy one.
    pub damper: [f64; 4],
    /// Angle by which a bent link turns the wheel to the right, rad.
    pub toe: [f64; 4],
    /// Share of the anti-roll bar that is lost, front and rear.
    pub roll_bar: [f64; 2],
    /// Share of the rear downforce that is lost.
    pub wing: f64,
    /// Share of its torque that one cylinder no longer makes.
    pub cylinder: f64,
    /// Share of the clamping force of the clutch that is lost.
    pub clutch: f64,
}

impl Faults {
    /// Torque with which the pads hold a disc, N m.
    pub(crate) fn brake_torque(&self, wheel: usize, gain: f64, bar: f64) -> f64 {
        gain * (1.0 - self.pad[wheel]) * bar.max(self.drag[wheel])
    }

    pub(crate) fn firmness(&self, wheel: usize) -> f64 {
        1.0 - AIR * self.puncture[wheel]
    }

    pub(crate) fn rolling_radius(&self, wheel: usize, nominal: f64) -> f64 {
        nominal * (1.0 - SHRINK * self.puncture[wheel])
    }

    pub(crate) fn tyre_grip(&self, wheel: usize) -> f64 {
        1.0 - GRIP * self.puncture[wheel]
    }

    pub(crate) fn flexing(&self, wheel: usize) -> f64 {
        1.0 + FLEX * self.puncture[wheel]
    }

    pub(crate) fn drag_share(&self) -> f64 {
        1.0 - WING_DRAG * self.wing
    }
}
