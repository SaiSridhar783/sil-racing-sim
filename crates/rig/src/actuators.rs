//! What the ECU's commands do to the car, and what happens when they stop coming.

use crate::sensors::Inputs;
use crate::tables::Params;
use bus::{BrakeCmd, Frame, Message, Status, TorqueCmd, decode};
use vehicle::{Car, Controls};

/// Full pedal at the front master cylinder, bar.
const FULL_PEDAL: f64 = 110.0;
/// Valves and throttle go to their safe state after this long without a command, ms.
const PATIENCE: u32 = 20;

/// The last good command of one kind.
struct Inbox<M> {
    message: M,
    counter: Option<u8>,
    age: u32,
}

impl<M: Message> Inbox<M> {
    fn new(message: M) -> Self {
        Self {
            message,
            counter: None,
            age: 0,
        }
    }

    /// A repeated counter comes from a sender that is stuck, not from one that is alive.
    fn receive(&mut self, frame: &Frame) {
        if let Some((message, counter)) = decode(frame)
            && self.counter != Some(counter)
        {
            *self = Self {
                message,
                counter: Some(counter),
                age: 0,
            };
        }
    }

    fn is_fresh(&self) -> bool {
        self.age < PATIENCE
    }
}

pub struct Actuators {
    torque: Inbox<TorqueCmd>,
    brakes: Inbox<BrakeCmd>,
    status: Inbox<Status>,
}

impl Actuators {
    /// Until the ECU speaks the car stays in the gear it was placed in, with the clutch open if it stands.
    pub fn new(gear: usize, rolling: bool) -> Self {
        Self {
            torque: Inbox::new(TorqueCmd {
                gear: gear as u8,
                clutch: if rolling { 1.0 } else { 0.0 },
                ..TorqueCmd::default()
            }),
            brakes: Inbox::new(BrakeCmd::default()),
            status: Inbox::new(Status::default()),
        }
    }

    pub fn can_rx(&mut self, frame: &Frame) {
        self.torque.receive(frame);
        self.brakes.receive(frame);
        self.status.receive(frame);
    }

    pub fn tick(&mut self) {
        self.torque.age += 1;
        self.brakes.age += 1;
    }

    pub fn is_alive(&self) -> bool {
        self.torque.is_fresh() && self.brakes.is_fresh()
    }

    pub fn status(&self) -> Status {
        self.status.message
    }

    /// Commands as the actuators carry them out.
    pub fn controls(&self, params: &Params, inputs: &Inputs, car: &Car) -> Controls {
        let torque = self.torque.message;
        let (mut throttle, ign_cut) = if self.torque.is_fresh() {
            (torque.throttle.into(), torque.ign_cut.into())
        } else {
            (0.0, 0.0)
        };
        if params.fault_plate == 1.0 {
            throttle = car.plate;
        }
        Controls {
            steer: inputs.steer,
            throttle,
            ign_cut,
            clutch: torque.clutch.into(),
            gear: torque.gear.into(),
            pressure: self.pressure(params.brake_bias, inputs.master_bar),
        }
    }

    fn pressure(&self, bias: f64, front: f64) -> [f64; 4] {
        let rear = front * (1.0 - bias) / bias;
        let BrakeCmd { limit_bar, active } = self.brakes.message;
        std::array::from_fn(|i| {
            let line = if i < 2 { front } else { rear };
            if self.brakes.is_fresh() && active >> i & 1 == 1 {
                line.min(limit_bar[i].into())
            } else {
                line
            }
        })
    }
}

/// Front master-cylinder pressure for a pedal at 0..1.
pub fn master_bar(brake: f64) -> f64 {
    FULL_PEDAL * brake
}
