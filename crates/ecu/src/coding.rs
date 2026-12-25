//! The engine and gearing the firmware works for: the calibration it was built with, or what the coding message says.
use crate::cal;
use bus::EngineCoding;

pub struct EngineData {
    /// Every cylinder is cut here; the limiter begins a little earlier.
    pub rev_limit: f32,
    pub launch_rpm: f32,
    /// Clutch torque of a launch until the rear wheels give a usable reading, N m.
    pub launch_blind_nm: f32,
    pub inertia: f32,
    /// Engine turns per wheel turn, first to sixth.
    ratios: [f32; 6],
    /// Net full-load torque without boost, rpm to N m.
    torque_map: [(f32, f32); 15],
}

impl EngineData {
    pub const CALIBRATED: Self = Self {
        rev_limit: cal::REV_LIMIT_RPM,
        launch_rpm: cal::LAUNCH_RPM,
        launch_blind_nm: cal::LAUNCH_BLIND_NM,
        inertia: cal::ENGINE_INERTIA,
        ratios: cal::OVERALL_RATIO,
        torque_map: cal::TORQUE_MAP,
    };

    /// `None` for numbers that no engine in this car can have.
    pub fn from_coding(coding: &EngineCoding) -> Option<Self> {
        let plausible = cal::CODED_REV_LIMIT.contains(&coding.rev_limit)
            && cal::CODED_LAUNCH_RPM.contains(&coding.launch_rpm)
            && cal::CODED_PEAK_TORQUE.contains(&coding.peak_torque)
            && cal::CODED_PEAK_TORQUE_RPM.contains(&coding.peak_torque_rpm)
            && cal::CODED_SHARE_AT_LIMIT.contains(&coding.share_at_limit)
            && cal::CODED_INERTIA.contains(&coding.inertia)
            && cal::CODED_FINAL_DRIVE.contains(&coding.final_drive)
            && coding.launch_rpm.max(coding.peak_torque_rpm) < coding.rev_limit;
        if !plausible {
            return None;
        }
        let ratio = coding.final_drive / cal::FINAL_DRIVE;
        Some(Self {
            rev_limit: coding.rev_limit,
            launch_rpm: coding.launch_rpm,
            // The same pull at the wheels.
            launch_blind_nm: cal::LAUNCH_BLIND_NM / ratio,
            inertia: coding.inertia,
            ratios: cal::OVERALL_RATIO.map(|overall| overall * ratio),
            torque_map: torque_map(coding),
        })
    }

    /// Engine turns per wheel turn; 0 in neutral.
    pub fn overall_ratio(&self, gear: u8) -> f32 {
        let index = usize::from(gear).wrapping_sub(1);
        self.ratios.get(index).copied().unwrap_or(0.0)
    }

    /// Engine speed that matches a rear rim speed, m/s, in a gear.
    pub fn matching_rpm(&self, rear_speed: f32, gear: u8) -> f32 {
        rear_speed / cal::REAR_RADIUS_M * self.overall_ratio(gear) * cal::RPM_PER_RAD_S
    }

    pub fn full_load_torque(&self, rpm: f32) -> f32 {
        for (low, high) in self.torque_map.iter().zip(&self.torque_map[1..]) {
            if rpm < high.0 {
                return low.1 + (high.1 - low.1) * (rpm - low.0) / (high.0 - low.0);
            }
        }
        0.0
    }
}

/// Below its peak every engine is taken to breathe like the calibrated one. Above, torque falls with the square of the distance.
fn torque_map(coding: &EngineCoding) -> [(f32, f32); 15] {
    let (own_peak_rpm, own_peak) = cal::TORQUE_MAP[cal::TORQUE_PEAK];
    core::array::from_fn(|i| {
        if i <= cal::TORQUE_PEAK {
            let (rpm, torque) = cal::TORQUE_MAP[i];
            return (
                rpm / own_peak_rpm * coding.peak_torque_rpm,
                torque / own_peak * coding.peak_torque,
            );
        }
        let beyond = (i - cal::TORQUE_PEAK) as f32 * 0.2;
        (
            coding.peak_torque_rpm + (coding.rev_limit - coding.peak_torque_rpm) * beyond,
            coding.peak_torque * (1.0 - (1.0 - coding.share_at_limit) * beyond * beyond),
        )
    })
}

/// A V8 that turns slower and pulls harder than the calibrated engine.
#[cfg(test)]
pub const V8: EngineCoding = EngineCoding {
    rev_limit: 7200.0,
    launch_rpm: 5000.0,
    peak_torque: 630.0,
    peak_torque_rpm: 5000.0,
    share_at_limit: 0.84,
    inertia: 0.17,
    final_drive: 3.24,
};

#[cfg(test)]
mod tests {
    use super::*;

    fn near(value: f32, expected: f32) {
        assert!((value / expected - 1.0).abs() < 1e-3, "{value} {expected}");
    }

    #[test]
    fn a_coding_replaces_every_number_of_the_calibration() {
        let data = EngineData::from_coding(&V8).unwrap();
        assert_eq!((data.rev_limit, data.launch_rpm), (7200.0, 5000.0));
        assert_eq!(data.inertia, 0.17);
        near(data.overall_ratio(1), 3.20 * 3.24);
        near(data.overall_ratio(6), 3.24);
        assert_eq!(data.overall_ratio(0), 0.0);
        near(data.full_load_torque(5000.0), 630.0);
        near(data.full_load_torque(7200.0), 0.84 * 630.0);
        near(data.launch_blind_nm * data.overall_ratio(1), 420.0 * 12.96);
    }

    #[test]
    fn a_coding_that_no_engine_can_have_is_refused() {
        let refused = |change: fn(&mut EngineCoding)| {
            let mut coding = V8;
            change(&mut coding);
            assert!(EngineData::from_coding(&coding).is_none(), "{coding:?}");
        };
        refused(|c| *c = EngineCoding::default());
        refused(|c| c.rev_limit = 12_700.0);
        refused(|c| c.launch_rpm = 7300.0);
        refused(|c| c.peak_torque_rpm = 7200.0);
        refused(|c| c.peak_torque = 1275.0);
        refused(|c| c.share_at_limit = 0.1);
        refused(|c| c.inertia = 0.0);
        refused(|c| c.final_drive = 0.0);
        refused(|c| c.final_drive = f32::NAN);
    }
}
