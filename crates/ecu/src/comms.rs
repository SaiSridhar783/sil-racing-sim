//! Receive supervision: which messages can be believed.
use crate::cal;
use bus::{Dash, Driver, EngineCoding, Frame, Imu, Message, Powertrain, WheelSpeeds, decode};

#[derive(Clone, Copy, PartialEq)]
enum State {
    /// Nothing received since power-on, and not yet overdue.
    Waiting,
    Present,
    Lost,
}

pub struct Receiver<M> {
    value: M,
    state: State,
    counter: Option<u8>,
    age_ms: u32,
    good_frames: u32,
    fresh: bool,
}

impl<M: Message> Receiver<M> {
    const fn new(value: M) -> Self {
        Self {
            value,
            state: State::Waiting,
            counter: None,
            age_ms: 0,
            good_frames: 0,
            fresh: false,
        }
    }

    pub fn receive(&mut self, frame: &Frame) {
        let Some((value, counter)) = decode::<M>(frame) else {
            self.good_frames = 0;
            return;
        };
        // A repeated counter comes from a sender that is stuck: its data is old.
        if self.counter == Some(counter) {
            self.good_frames = 0;
            return;
        }
        let gap = self.age_ms * 2 > M::PERIOD_MS * 3;
        self.good_frames = if gap {
            1
        } else {
            self.good_frames.saturating_add(1)
        };
        self.counter = Some(counter);
        self.value = value;
        self.age_ms = 0;
        self.fresh = true;
        if self.state == State::Waiting || self.good_frames >= cal::BACK_AFTER_FRAMES {
            self.state = State::Present;
        }
    }

    /// Once per millisecond.
    fn supervise(&mut self) {
        self.age_ms = self.age_ms.saturating_add(1);
        if self.age_ms > cal::LOST_AFTER_PERIODS * M::PERIOD_MS {
            self.state = State::Lost;
        }
    }

    /// The last good value while the message is present.
    pub fn get(&self) -> Option<&M> {
        (self.state == State::Present).then_some(&self.value)
    }

    /// The last good value, however old.
    pub fn last(&self) -> &M {
        &self.value
    }

    /// Like `get`, but every frame is handed out once.
    pub fn take_new(&mut self) -> Option<M> {
        let fresh = core::mem::take(&mut self.fresh);
        self.get().filter(|_| fresh).copied()
    }

    pub fn is_lost(&self) -> bool {
        self.state == State::Lost
    }

    /// Heard, or overdue: there is nothing left to wait for.
    pub fn is_settled(&self) -> bool {
        self.state != State::Waiting
    }
}

pub struct Receivers {
    pub wheel_speeds: Receiver<WheelSpeeds>,
    pub imu: Receiver<Imu>,
    pub driver: Receiver<Driver>,
    pub powertrain: Receiver<Powertrain>,
    pub dash: Receiver<Dash>,
    /// Silent if the engine is the one the firmware is calibrated for, so nobody asks whether it is lost.
    pub coding: Receiver<EngineCoding>,
}

impl Receivers {
    pub const fn new() -> Self {
        Self {
            wheel_speeds: Receiver::new(WheelSpeeds { mps: [0.0; 4] }),
            imu: Receiver::new(Imu {
                ax: 0.0,
                ay: 0.0,
                yaw_rate: 0.0,
            }),
            driver: Receiver::new(Driver {
                pedal_a: 0.0,
                pedal_b: 0.0,
                brake_bar: 0.0,
                steer: 0.0,
                paddle_up: false,
                paddle_down: false,
                launch: false,
            }),
            powertrain: Receiver::new(Powertrain {
                rpm: 0.0,
                gear: 0,
                plate: 0.0,
                boost: 0.0,
            }),
            dash: Receiver::new(Dash {
                tc: cal::DEFAULT_DIAL,
                abs: cal::DEFAULT_DIAL,
            }),
            coding: Receiver::new(EngineCoding {
                rev_limit: 0.0,
                launch_rpm: 0.0,
                peak_torque: 0.0,
                peak_torque_rpm: 0.0,
                share_at_limit: 0.0,
                inertia: 0.0,
                final_drive: 0.0,
            }),
        }
    }

    pub fn receive(&mut self, frame: &Frame) {
        match frame.id {
            WheelSpeeds::ID => self.wheel_speeds.receive(frame),
            Imu::ID => self.imu.receive(frame),
            Driver::ID => self.driver.receive(frame),
            Powertrain::ID => self.powertrain.receive(frame),
            Dash::ID => self.dash.receive(frame),
            EngineCoding::ID => self.coding.receive(frame),
            _ => {}
        }
    }

    pub fn supervise(&mut self) {
        self.wheel_speeds.supervise();
        self.imu.supervise();
        self.driver.supervise();
        self.powertrain.supervise();
        self.dash.supervise();
        self.coding.supervise();
    }

    /// The dials keep their last setting, or the default, whatever happens to their frame.
    pub fn dials(&self) -> Dash {
        self.dash.value
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bus::encode;

    fn receiver() -> Receiver<Powertrain> {
        Receiver::new(Powertrain::default())
    }

    fn send(receiver: &mut Receiver<Powertrain>, counter: u32) {
        let message = Powertrain {
            rpm: counter as f32,
            gear: 1,
            ..Powertrain::default()
        };
        receiver.receive(&encode(&message, (counter % 16) as u8));
    }

    fn wait(receiver: &mut Receiver<Powertrain>, ms: u32) {
        (0..ms).for_each(|_| receiver.supervise());
    }

    #[test]
    fn present_from_the_first_good_frame() {
        let mut rx = receiver();
        assert!(rx.get().is_none() && !rx.is_lost());
        send(&mut rx, 1);
        assert!(rx.get().is_some());
    }

    #[test]
    fn lost_after_ten_periods_and_not_before() {
        let mut rx = receiver();
        send(&mut rx, 1);
        wait(&mut rx, 50);
        assert!(!rx.is_lost());
        wait(&mut rx, 1);
        assert!(rx.is_lost() && rx.get().is_none());
    }

    #[test]
    fn a_frame_that_never_comes_is_lost_too() {
        let mut rx = receiver();
        wait(&mut rx, 51);
        assert!(rx.is_lost());
    }

    #[test]
    fn back_after_twenty_consecutive_frames() {
        let mut rx = receiver();
        send(&mut rx, 0);
        wait(&mut rx, 100);
        for n in 1..=19 {
            send(&mut rx, n);
            wait(&mut rx, 5);
        }
        assert!(rx.is_lost());
        // One frame goes missing, so the count starts again.
        wait(&mut rx, 5);
        for n in 21..=39 {
            send(&mut rx, n);
            wait(&mut rx, 5);
        }
        assert!(rx.is_lost());
        send(&mut rx, 40);
        assert!(!rx.is_lost());
    }

    #[test]
    fn a_repeated_counter_does_not_keep_a_message_alive() {
        let mut rx = receiver();
        for _ in 0..12 {
            send(&mut rx, 3);
            wait(&mut rx, 5);
        }
        assert!(rx.is_lost());
    }

    #[test]
    fn a_corrupt_frame_changes_nothing() {
        let mut rx = receiver();
        send(&mut rx, 1);
        let mut frame = encode(&Powertrain::default(), 2);
        frame.data ^= 1 << 20;
        rx.receive(&frame);
        assert_eq!(rx.get().unwrap().rpm, 1.0);
        wait(&mut rx, 51);
        assert!(rx.is_lost());
    }

    #[test]
    fn the_dials_outlive_their_frame() {
        let mut rx = Receivers::new();
        assert_eq!(rx.dials(), Dash { tc: 5, abs: 5 });
        rx.receive(&encode(&Dash { tc: 2, abs: 9 }, 0));
        (0..600).for_each(|_| rx.supervise());
        assert!(rx.dash.is_lost());
        assert_eq!(rx.dials(), Dash { tc: 2, abs: 9 });
    }
}
