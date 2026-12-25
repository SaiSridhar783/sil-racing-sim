//! CAN contract between the firmware (`ecu`) and the simulated car (`rig`).
//!
//! This is the only code both sides share. Every frame is 8 bytes, little-endian:
//! bits 0..52 payload, bits 52..56 alive counter, bits 56..64 CRC-8 over bytes 0..7 and the id.
#![no_std]
#![forbid(unsafe_code)]

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Frame {
    pub id: u16,
    pub data: u64,
}

pub trait Message: Copy + Default {
    const ID: u16;
    /// Nominal transmit period.
    const PERIOD_MS: u32;
    fn pack(&self) -> u64;
    fn unpack(bits: u64) -> Self;
}

const PAYLOAD: u64 = (1 << 52) - 1;

pub fn encode<M: Message>(msg: &M, counter: u8) -> Frame {
    let body = (msg.pack() & PAYLOAD) | (u64::from(counter & 0xF) << 52);
    Frame {
        id: M::ID,
        data: body | (u64::from(crc8(body, M::ID)) << 56),
    }
}

/// Returns the message and its alive counter, or `None` if the id or CRC is wrong.
pub fn decode<M: Message>(frame: &Frame) -> Option<(M, u8)> {
    let body = frame.data & ((1 << 56) - 1);
    let intact = frame.id == M::ID && (frame.data >> 56) as u8 == crc8(body, frame.id);
    intact.then(|| (M::unpack(body & PAYLOAD), ((body >> 52) & 0xF) as u8))
}

/// CRC-8 SAE J1850 over the seven body bytes followed by the two id bytes.
fn crc8(body: u64, id: u16) -> u8 {
    let mut crc = 0xFFu8;
    let bytes = body.to_le_bytes();
    for byte in bytes[..7].iter().copied().chain(id.to_le_bytes()) {
        crc ^= byte;
        for _ in 0..8 {
            crc = if crc & 0x80 != 0 {
                (crc << 1) ^ 0x1D
            } else {
                crc << 1
            };
        }
    }
    crc ^ 0xFF
}

/// Quantise to an unsigned field; saturates, and NaN becomes 0.
fn put(x: f32, lsb: f32, pos: u32, len: u32) -> u64 {
    let max = (1u64 << len) - 1;
    ((x / lsb + 0.5) as u64).min(max) << pos
}

fn get(bits: u64, lsb: f32, pos: u32, len: u32) -> f32 {
    ((bits >> pos) & ((1 << len) - 1)) as f32 * lsb
}

/// Signed fields are stored offset-binary, so zero is exactly representable.
fn put_signed(x: f32, lsb: f32, pos: u32, len: u32) -> u64 {
    put(x + lsb * (1u32 << (len - 1)) as f32, lsb, pos, len)
}

fn get_signed(bits: u64, lsb: f32, pos: u32, len: u32) -> f32 {
    get(bits, lsb, pos, len) - lsb * (1u32 << (len - 1)) as f32
}

fn flag(on: bool, pos: u32) -> u64 {
    u64::from(on) << pos
}

fn is_set(bits: u64, pos: u32) -> bool {
    (bits >> pos) & 1 == 1
}

// ---- Sensors to ECU ------------------------------------------------------------------------

/// Wheel rim speed, m/s at the nominal rolling radius. Order: FL, FR, RL, RR.
/// A healthy sensor never reads exactly 0 once its wheel has turned; a dead one does.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct WheelSpeeds {
    pub mps: [f32; 4],
}

impl Message for WheelSpeeds {
    const ID: u16 = 0x0A0;
    const PERIOD_MS: u32 = 2;
    fn pack(&self) -> u64 {
        (0..4).fold(0, |b, i| b | put(self.mps[i], 0.0125, 13 * i as u32, 13))
    }
    fn unpack(b: u64) -> Self {
        Self {
            mps: core::array::from_fn(|i| get(b, 0.0125, 13 * i as u32, 13)),
        }
    }
}

/// Accelerometer (specific force, m/s^2; x forward, y left) and yaw rate (rad/s, left positive).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Imu {
    pub ax: f32,
    pub ay: f32,
    pub yaw_rate: f32,
}

impl Message for Imu {
    const ID: u16 = 0x0A1;
    const PERIOD_MS: u32 = 5;
    fn pack(&self) -> u64 {
        put_signed(self.ax, 0.01, 0, 16)
            | put_signed(self.ay, 0.01, 16, 16)
            | put_signed(self.yaw_rate, 0.001, 32, 16)
    }
    fn unpack(b: u64) -> Self {
        Self {
            ax: get_signed(b, 0.01, 0, 16),
            ay: get_signed(b, 0.01, 16, 16),
            yaw_rate: get_signed(b, 0.001, 32, 16),
        }
    }
}

/// Driver controls. The accelerator pedal has two independent sensors.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Driver {
    /// Accelerator pedal, 0..1.
    pub pedal_a: f32,
    pub pedal_b: f32,
    /// Front master-cylinder pressure, bar.
    pub brake_bar: f32,
    /// Mean front road-wheel angle, rad, left positive.
    pub steer: f32,
    pub paddle_up: bool,
    pub paddle_down: bool,
    pub launch: bool,
}

impl Message for Driver {
    const ID: u16 = 0x0B0;
    const PERIOD_MS: u32 = 5;
    fn pack(&self) -> u64 {
        put(self.pedal_a, 0.001, 0, 10)
            | put(self.pedal_b, 0.001, 10, 10)
            | put(self.brake_bar, 0.2, 20, 10)
            | put_signed(self.steer, 0.0005, 30, 12)
            | flag(self.paddle_up, 42)
            | flag(self.paddle_down, 43)
            | flag(self.launch, 44)
    }
    fn unpack(b: u64) -> Self {
        Self {
            pedal_a: get(b, 0.001, 0, 10),
            pedal_b: get(b, 0.001, 10, 10),
            brake_bar: get(b, 0.2, 20, 10),
            steer: get_signed(b, 0.0005, 30, 12),
            paddle_up: is_set(b, 42),
            paddle_down: is_set(b, 43),
            launch: is_set(b, 44),
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Powertrain {
    pub rpm: f32,
    /// Engaged gear, 0 = neutral or mid-shift.
    pub gear: u8,
    /// Measured throttle plate position, 0..1.
    pub plate: f32,
    /// Intake pressure above the atmosphere, bar; 0 without a turbocharger.
    pub boost: f32,
}

impl Message for Powertrain {
    const ID: u16 = 0x0C0;
    const PERIOD_MS: u32 = 5;
    fn pack(&self) -> u64 {
        put(self.rpm, 1.0, 0, 14)
            | put(self.gear.into(), 1.0, 14, 3)
            | put(self.plate, 0.004, 17, 8)
            | put(self.boost, 0.02, 25, 7)
    }
    fn unpack(b: u64) -> Self {
        Self {
            rpm: get(b, 1.0, 0, 14),
            gear: get(b, 1.0, 14, 3) as u8,
            plate: get(b, 0.004, 17, 8),
            boost: get(b, 0.02, 25, 7),
        }
    }
}

/// Steering-wheel dials, 0..=11. 0 switches the function off; higher means earlier intervention.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Dash {
    pub tc: u8,
    pub abs: u8,
}

impl Message for Dash {
    const ID: u16 = 0x0D0;
    const PERIOD_MS: u32 = 50;
    fn pack(&self) -> u64 {
        put(self.tc.into(), 1.0, 0, 4) | put(self.abs.into(), 1.0, 4, 4)
    }
    fn unpack(b: u64) -> Self {
        Self {
            tc: get(b, 1.0, 0, 4) as u8,
            abs: get(b, 1.0, 4, 4) as u8,
        }
    }
}

/// What the control unit is told about the engine it sits on.
/// Sent by the engine's own data plate, and only by an engine other than the one the firmware is calibrated for.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct EngineCoding {
    /// Engine speed at which every cylinder is cut, rev/min.
    pub rev_limit: f32,
    /// Speed at which launch control holds the engine, rev/min.
    pub launch_rpm: f32,
    /// Greatest net torque without boost, N m, the speed that belongs to it, rev/min, and what is left of it at the rev limit.
    pub peak_torque: f32,
    pub peak_torque_rpm: f32,
    pub share_at_limit: f32,
    /// Crankshaft, flywheel and clutch, kg m².
    pub inertia: f32,
    /// Pinion turns per turn of the rear wheels.
    pub final_drive: f32,
}

impl Message for EngineCoding {
    const ID: u16 = 0x0D8;
    const PERIOD_MS: u32 = 100;
    fn pack(&self) -> u64 {
        put(self.rev_limit, 100.0, 0, 7)
            | put(self.launch_rpm, 100.0, 7, 7)
            | put(self.peak_torque, 5.0, 14, 8)
            | put(self.peak_torque_rpm, 100.0, 22, 7)
            | put(self.share_at_limit, 0.02, 29, 6)
            | put(self.inertia, 0.01, 35, 5)
            | put(self.final_drive, 0.005, 40, 10)
    }
    fn unpack(b: u64) -> Self {
        Self {
            rev_limit: get(b, 100.0, 0, 7),
            launch_rpm: get(b, 100.0, 7, 7),
            peak_torque: get(b, 5.0, 14, 8),
            peak_torque_rpm: get(b, 100.0, 22, 7),
            share_at_limit: get(b, 0.02, 29, 6),
            inertia: get(b, 0.01, 35, 5),
            final_drive: get(b, 0.005, 40, 10),
        }
    }
}

// ---- ECU to actuators ----------------------------------------------------------------------

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct TorqueCmd {
    /// Throttle plate target, 0..1. Slow path (about 40 ms).
    pub throttle: f32,
    /// Fraction of cylinders cut, 0..1. Fast path (next firing event).
    pub ign_cut: f32,
    /// Clutch engagement, 0 = open, 1 = fully clamped.
    pub clutch: f32,
    /// Target gear, 0 = neutral, 1..=6.
    pub gear: u8,
}

impl Message for TorqueCmd {
    const ID: u16 = 0x120;
    const PERIOD_MS: u32 = 2;
    fn pack(&self) -> u64 {
        put(self.throttle, 0.001, 0, 10)
            | put(self.ign_cut, 0.004, 10, 8)
            | put(self.clutch, 0.004, 18, 8)
            | put(self.gear.into(), 1.0, 26, 3)
    }
    fn unpack(b: u64) -> Self {
        Self {
            throttle: get(b, 0.001, 0, 10),
            ign_cut: get(b, 0.004, 10, 8),
            clutch: get(b, 0.004, 18, 8),
            gear: get(b, 1.0, 26, 3) as u8,
        }
    }
}

/// ABS valve command. A wheel whose bit in `active` is clear sees the driver's own pressure.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct BrakeCmd {
    /// Caliper pressure ceiling, bar. The valves can only hold or bleed, never add.
    pub limit_bar: [f32; 4],
    /// Bit i set = wheel i is under ABS control.
    pub active: u8,
}

impl Message for BrakeCmd {
    const ID: u16 = 0x121;
    const PERIOD_MS: u32 = 2;
    fn pack(&self) -> u64 {
        (0..4).fold(put(self.active.into(), 1.0, 48, 4), |b, i| {
            b | put(self.limit_bar[i], 0.05, 12 * i as u32, 12)
        })
    }
    fn unpack(b: u64) -> Self {
        Self {
            limit_bar: core::array::from_fn(|i| get(b, 0.05, 12 * i as u32, 12)),
            active: get(b, 1.0, 48, 4) as u8,
        }
    }
}

/// What the ECU believes and is doing. Read by the dash and the data logger.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Status {
    /// Estimated vehicle speed, m/s.
    pub v_ref: f32,
    /// Torque currently removed by traction control, 0..1.
    pub tc_cut: f32,
    /// Bit i set = ABS is modulating wheel i.
    pub abs_active: u8,
    /// 0 idle, 1 armed (holding rpm), 2 launching.
    pub launch: u8,
    /// 0 normal, 1 degraded, 2 limp.
    pub mode: u8,
    /// Active trouble codes, one bit each; see `dtc`.
    pub dtc: u16,
}

impl Message for Status {
    const ID: u16 = 0x300;
    const PERIOD_MS: u32 = 10;
    fn pack(&self) -> u64 {
        put(self.v_ref, 0.0125, 0, 13)
            | put(self.tc_cut, 0.01, 13, 7)
            | put(self.abs_active.into(), 1.0, 20, 4)
            | put(self.launch.into(), 1.0, 24, 2)
            | put(self.mode.into(), 1.0, 26, 2)
            | (u64::from(self.dtc) << 28)
    }
    fn unpack(b: u64) -> Self {
        Self {
            v_ref: get(b, 0.0125, 0, 13),
            tc_cut: get(b, 0.01, 13, 7),
            abs_active: get(b, 1.0, 20, 4) as u8,
            launch: get(b, 1.0, 24, 2) as u8,
            mode: get(b, 1.0, 26, 2) as u8,
            dtc: (b >> 28) as u16,
        }
    }
}

/// Trouble-code bits in `Status::dtc`.
pub mod dtc {
    pub const WHEEL_FL: u16 = 1 << 0;
    pub const WHEEL_FR: u16 = 1 << 1;
    pub const WHEEL_RL: u16 = 1 << 2;
    pub const WHEEL_RR: u16 = 1 << 3;
    pub const LOST_WHEEL_SPEEDS: u16 = 1 << 4;
    pub const LOST_IMU: u16 = 1 << 5;
    pub const LOST_DRIVER: u16 = 1 << 6;
    pub const LOST_POWERTRAIN: u16 = 1 << 7;
    pub const LOST_DASH: u16 = 1 << 8;
    pub const PEDAL_MISMATCH: u16 = 1 << 9;
    pub const DOWNSHIFT_REFUSED: u16 = 1 << 10;
    pub const THROTTLE_STUCK: u16 = 1 << 11;
    /// The coding makes no sense, or the engine is not the one the firmware works for.
    pub const WRONG_ENGINE: u16 = 1 << 12;
    /// One cylinder does not fire.
    pub const MISFIRE: u16 = 1 << 13;
    /// The clutch is closed and the engine runs ahead of the wheels.
    pub const CLUTCH_SLIPS: u16 = 1 << 14;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn round_trip<M: Message + PartialEq + core::fmt::Debug>(m: M) {
        for counter in 0..16 {
            let (back, c) = decode::<M>(&encode(&m, counter)).expect("crc");
            assert_eq!((back, c), (M::unpack(m.pack()), counter));
            // Quantisation must be idempotent, or values would creep each hop.
            assert_eq!(back.pack(), m.pack());
        }
    }

    #[test]
    fn every_message_round_trips() {
        round_trip(WheelSpeeds {
            mps: [0.0, 12.5, 83.2, 102.3],
        });
        round_trip(Imu {
            ax: -24.37,
            ay: 19.02,
            yaw_rate: -1.234,
        });
        round_trip(Driver {
            pedal_a: 0.731,
            pedal_b: 0.729,
            brake_bar: 96.4,
            steer: -0.21,
            paddle_up: true,
            paddle_down: false,
            launch: true,
        });
        round_trip(Powertrain {
            rpm: 8731.0,
            gear: 6,
            plate: 0.52,
            boost: 1.3,
        });
        round_trip(Dash { tc: 11, abs: 7 });
        round_trip(EngineCoding {
            rev_limit: 7700.0,
            launch_rpm: 5500.0,
            peak_torque: 275.0,
            peak_torque_rpm: 5500.0,
            share_at_limit: 0.7,
            inertia: 0.11,
            final_drive: 3.465,
        });
        round_trip(TorqueCmd {
            throttle: 0.999,
            ign_cut: 0.5,
            clutch: 1.0,
            gear: 4,
        });
        round_trip(BrakeCmd {
            limit_bar: [0.0, 55.05, 120.0, 204.7],
            active: 0b1010,
        });
        round_trip(Status {
            v_ref: 71.3,
            tc_cut: 0.37,
            abs_active: 0b0110,
            launch: 2,
            mode: 1,
            dtc: 0xBEEF,
        });
    }

    #[test]
    fn values_survive_within_one_lsb() {
        let (m, _) = decode::<Imu>(&encode(
            &Imu {
                ax: -24.373,
                ay: 19.021,
                yaw_rate: -1.2344,
            },
            0,
        ))
        .unwrap();
        assert!(
            (m.ax + 24.373).abs() < 0.011
                && (m.ay - 19.021).abs() < 0.011
                && (m.yaw_rate + 1.2344).abs() < 0.0011
        );
        let (z, _) = decode::<Imu>(&encode(&Imu::default(), 0)).unwrap();
        assert!(
            z.ax.abs() < 1e-3 && z.yaw_rate.abs() < 1e-4,
            "zero must stay zero"
        );
    }

    #[test]
    fn out_of_range_saturates() {
        let m = WheelSpeeds::unpack(
            WheelSpeeds {
                mps: [-5.0, 1e9, f32::NAN, 1.0],
            }
            .pack(),
        );
        assert_eq!(m.mps[0], 0.0);
        assert!((m.mps[1] - 102.3875).abs() < 1e-3);
        assert_eq!(m.mps[2], 0.0);
    }

    #[test]
    fn any_single_bit_error_is_caught() {
        let good = encode(
            &WheelSpeeds {
                mps: [30.0, 30.1, 29.9, 30.0],
            },
            7,
        );
        for bit in 0..64 {
            assert!(
                decode::<WheelSpeeds>(&Frame {
                    data: good.data ^ (1 << bit),
                    ..good
                })
                .is_none(),
                "bit {bit}"
            );
        }
        assert!(decode::<Imu>(&good).is_none(), "wrong id");
    }
}
