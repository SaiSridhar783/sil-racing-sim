//! Firmware of the race car's electronic control unit: ABS, traction and launch control, gear changes, torque
//! arbitration and diagnosis.
//!
//! It sees the car only through CAN frames. `Ecu::new` is the power-on reset, `Ecu::can_rx` the receive interrupt,
//! `Ecu::tick` the 1 ms timer. Start reading at `Ecu::tick`, the scheduler; the control functions have one file each.
#![no_std]
#![forbid(unsafe_code)]

mod abs;
mod cal;
mod coding;
mod comms;
mod diagnosis;
mod gears;
mod launch;
mod misfire;
mod reasons;
mod signals;
#[cfg(test)]
mod tests;
mod torque;
mod traction;
mod vref;
mod wheels;

use abs::Abs;
use bus::{BrakeCmd, Frame, Message, Status, TorqueCmd, encode};
use coding::EngineData;
use comms::Receivers;
use diagnosis::{CarState, Diagnosis};
use gears::Gears;
use launch::Launch;
pub use reasons::Reasons;
use reasons::{LAYOUT, Reason};
use signals::{Estimates, Signals};
use torque::Engine;
use traction::{Drive, Traction};
use vref::ReferenceSpeed;
use wheels::Wheels;

pub struct Ecu {
    /// Position in the task cycle, ms.
    phase: u32,
    rx: Receivers,
    wheels: Wheels,
    diagnosis: Diagnosis,
    reference: ReferenceSpeed,
    abs: Abs,
    traction: Traction,
    launch: Launch,
    gears: Gears,
    engine: Engine,
    /// The first good coding counts until the next power-up: engines are not changed on the road.
    coded: bool,
    /// Last command sent, or what it would have been.
    torque: TorqueCmd,
    torque_why: Reason,
    /// Whether the brakes were found applied at power-up is still open.
    brakes_unknown: bool,
    /// Time since the valves were opened because of that; `None` when they are not.
    power_up_release_ms: Option<u32>,
    brake_counter: u8,
    torque_counter: u8,
    status_counter: u8,
}

impl Default for Ecu {
    fn default() -> Self {
        Self::new()
    }
}

impl Ecu {
    pub const fn new() -> Self {
        Self {
            phase: 0,
            rx: Receivers::new(),
            wheels: Wheels::new(),
            diagnosis: Diagnosis::new(),
            reference: ReferenceSpeed::new(),
            abs: Abs::new(),
            traction: Traction::new(),
            launch: Launch::new(),
            gears: Gears::new(),
            engine: Engine::new(),
            coded: false,
            torque: TorqueCmd {
                throttle: 0.0,
                ign_cut: 0.0,
                clutch: 0.0,
                gear: 0,
            },
            torque_why: Reason::Nothing,
            brakes_unknown: true,
            power_up_release_ms: None,
            brake_counter: 0,
            torque_counter: 0,
            status_counter: 0,
        }
    }

    pub fn can_rx(&mut self, frame: Frame) {
        self.rx.receive(&frame);
    }

    pub fn tick(&mut self, tx: &mut dyn FnMut(Frame)) {
        self.rx.supervise();
        let due = |period_ms: u32| self.phase.is_multiple_of(period_ms);
        let (fast, medium, slow) = (due(cal::FAST_MS), due(cal::MEDIUM_MS), due(cal::SLOW_MS));
        if medium {
            self.medium_task();
        }
        if fast {
            self.fast_task(tx);
        }
        if slow {
            self.slow_task(tx);
        }
        self.phase = (self.phase + 1) % cal::SLOW_MS;
    }

    /// Slip control and torque arbitration.
    fn fast_task(&mut self, tx: &mut dyn FnMut(Frame)) {
        let signals = self.gather_signals();
        self.read_wheels(&signals);
        if self.wheels.started() {
            let brakes = self.control_brakes(&signals);
            send(tx, &brakes, &mut self.brake_counter);
        }
        self.control_torque(&signals);
        if self.gears.target().is_some() {
            send(tx, &self.torque, &mut self.torque_counter);
        } else {
            self.torque_why = Reason::NoGearYet;
        }
    }

    /// Engine coding, pedal plausibility, gear changes, launch.
    fn medium_task(&mut self) {
        self.read_coding();
        let signals = self.gather_signals();
        let driver = &signals.driver;
        let powertrain = self.rx.powertrain.get();
        let speed = self.reference.speed();

        self.diagnosis.check_pedals(self.rx.driver.get());
        self.diagnosis
            .check_plate(powertrain.map(|p| p.plate), self.torque.throttle);
        let engaged = powertrain.map(|p| p.gear);
        self.gears.step(
            driver.paddle_up,
            driver.paddle_down,
            engaged,
            speed,
            signals.rpm,
            &self.engine.data,
        );
        self.check_engine(engaged, &signals);
        // Before the first wheel speed the car seems to stand, and a held button would open the clutch at any speed.
        if engaged.is_some() && self.wheels.started() {
            let pedal = driver.pedal_a.min(driver.pedal_b);
            self.launch
                .step(driver.launch, pedal, speed, self.rx.dials().tc);
        } else {
            self.launch.abandon();
        }
    }

    fn read_coding(&mut self) {
        let Some(coding) = self.rx.coding.take_new().filter(|_| !self.coded) else {
            return;
        };
        let data = EngineData::from_coding(&coding);
        self.coded = data.is_some();
        self.diagnosis.coding_heard(self.coded);
        if let Some(data) = data {
            self.engine.data = data;
        }
    }

    /// Whether the engine turns as fast as the gearing says it should, and as evenly as all its cylinders together make it.
    fn check_engine(&mut self, engaged: Option<u8>, signals: &Signals) {
        let closed = engaged.is_some_and(|gear| gear > 0 && gear == self.torque.gear)
            && !self.gears.is_shifting()
            && self.torque.clutch == 1.0
            && signals.driver.brake_bar < cal::BRAKING_BAR
            && self.wheels.is_good(2)
            && self.wheels.is_good(3);
        let rear = 0.5 * (self.wheels.speed[2] + self.wheels.speed[3]);
        let data = &mut self.engine.data;
        let matching = closed.then(|| data.matching_rpm(rear, self.torque.gear));
        self.diagnosis.check_ratio(signals.rpm, matching);
        let pulling = closed
            && self.diagnosis.ratio_holds()
            && self.torque.ign_cut == 0.0
            && self.torque.throttle > cal::MISFIRE_MIN_PLATE;
        let reading = self.rx.powertrain.take_new().filter(|_| pulling);
        self.diagnosis.misfire.update(reading.map(|new| new.rpm));
        if self.diagnosis.engine_is_unknown() {
            data.rev_limit = data.rev_limit.min(cal::UNKNOWN_ENGINE_RPM);
        }
    }

    /// Diagnosis report.
    fn slow_task(&mut self, tx: &mut dyn FnMut(Frame)) {
        let codes = self.diagnosis.codes(&self.rx, self.gears.refused());
        let status = Status {
            v_ref: self.reference.speed(),
            tc_cut: self.traction.cut(),
            abs_active: self.abs.active(),
            launch: self.launch.status(),
            mode: diagnosis::mode(codes),
            dtc: codes,
        };
        send(tx, &status, &mut self.status_counter);
    }

    /// Why the last tick did what it did. Only reads: asking changes nothing.
    pub fn reasons(&self) -> Reasons {
        let signals = self.gather_signals();
        let speed = self.reference.speed();
        let possible = self.diagnosis.slip_control_possible(&self.rx);
        let dials = self.rx.dials();
        Reasons {
            layout: LAYOUT,
            brake: self.abs.why,
            sensor: self.diagnosis.sensor_why(),
            torque: self.torque_why,
            clutch: self.launch.why,
            gear: self.gears.why,
            speed: self.reference.why,
            car_speed: speed,
            wheel_speed: self.wheels.speed,
            slip: core::array::from_fn(|i| {
                let rolling = signals.turn.rolling_speed(i, speed);
                (self.wheels.speed[i] - rolling) / self.wheels.speed[i].max(rolling).max(1.0)
            }),
            slip_target: cal::slip_target(dials.abs),
            caliper_bar: self.abs.caliper_bar(),
            limit_bar: self.abs.limit_bar(),
            road_n: self.abs.road_n(),
            rpm: signals.rpm,
            rev_limit: self.engine.data.rev_limit,
            asked_rpm: self.gears.asked_rpm,
            engine_nm: self.engine.torque(signals.rpm, self.torque.ign_cut),
            ignition_cut: self.torque.ign_cut,
            plate: signals.plate,
            traction_dial: if possible { f32::from(dials.tc) } else { 0.0 },
        }
    }

    fn gather_signals(&self) -> Signals {
        let speed = self.reference.speed();
        let last = Estimates {
            speed,
            tyre_deceleration: self.abs.tyre_deceleration(speed),
            gear: self.torque.gear,
            throttle: self.torque.throttle,
        };
        Signals::gather(&self.rx, &self.wheels, &last, &self.engine.data)
    }

    fn read_wheels(&mut self, signals: &Signals) {
        let readings = self.rx.wheel_speeds.take_new().map(|message| message.mps);
        if let Some(elapsed_ms) = self.wheels.update(readings) {
            let car = CarState {
                speed: self.reference.speed(),
                acceleration: self.reference.acceleration(),
                braking: signals.driver.brake_bar > cal::BRAKING_BAR,
                turn: signals.turn,
            };
            self.diagnosis.check_wheels(&self.wheels, &car, elapsed_ms);
        }
        self.wheels.trust = self.diagnosis.trust(&self.rx);
    }

    fn control_brakes(&mut self, signals: &Signals) -> BrakeCmd {
        let brake_bar = signals.driver.brake_bar;
        let possible = self.diagnosis.slip_control_possible(&self.rx);
        let dial = if possible { self.rx.dials().abs } else { 0 };
        if self.brakes_unknown && self.rx.driver.is_settled() {
            self.brakes_unknown = false;
            if brake_bar > cal::POWER_UP_BRAKED_BAR {
                self.power_up_release_ms = Some(0);
            }
        }
        self.power_up_release_ms = self.power_up_release_ms.and_then(|ms| self.keep_open(ms));
        let release = dial > 0 && self.power_up_release_ms.is_some();

        self.reference
            .update(signals, &self.wheels, self.abs.caliper_nm(), release);
        if release {
            return self.abs.release(brake_bar);
        }
        let speed = self.reference.speed();
        let motion = abs::Motion {
            speed,
            acceleration: self.reference.acceleration(),
            lateral: signals.ay,
            rolling: core::array::from_fn(|i| signals.turn.rolling_speed(i, speed)),
        };
        let brakes = self.abs.update(dial, brake_bar, &motion, &self.wheels);
        if !possible {
            self.abs.why = [Reason::TooFewWheels; 4];
        }
        brakes
    }

    /// `None` once the valves have been open long enough for every wheel to turn with the car.
    fn keep_open(&self, open_ms: u32) -> Option<u32> {
        let wait_ms = if self.wheels.any_locked() {
            cal::POWER_UP_RELEASE_LIMIT_MS
        } else {
            cal::POWER_UP_RELEASE_MS
        };
        (open_ms < wait_ms).then_some(open_ms + cal::FAST_MS)
    }

    fn control_torque(&mut self, signals: &Signals) {
        let rpm = signals.rpm;
        let speed = self.reference.speed();
        let gear = self.gears.target().unwrap_or(0);
        self.engine.update(signals.plate, signals.boost);
        self.control_traction(signals, gear);

        let driver = &signals.driver;
        let demand = self.gears.demand(driver.pedal_a.min(driver.pedal_b));
        let limits = [
            self.traction.limit(),
            self.gears.limit(speed, rpm, &self.engine.data),
            self.launch.limit(&self.engine, rpm),
            self.diagnosis.engine_limit(&self.rx, rpm),
        ];
        let result = torque::arbitrate(demand, limits, &self.engine, rpm);
        self.torque_why = result.why;

        let engine_nm = self.engine.torque(rpm, result.ignition_cut);
        let rear_speed = self.wheels.fastest_rear().map_or(speed, |(rear, _)| rear);
        let data = &self.engine.data;
        let shaft_rpm = data.matching_rpm(rear_speed, gear);
        self.torque = TorqueCmd {
            throttle: result.plate,
            ign_cut: result.ignition_cut,
            clutch: self
                .launch
                .clutch(data, rpm, engine_nm, rear_speed, shaft_rpm),
            gear,
        };
    }

    fn control_traction(&mut self, signals: &Signals, gear: u8) {
        if gear == 0 || self.gears.is_shifting() || self.launch.is_armed() {
            self.traction.pause();
            return;
        }
        let possible = self.diagnosis.slip_control_possible(&self.rx);
        let dial = if possible { self.rx.dials().tc } else { 0 };
        let clutch_slips = self.launch.is_slipping();
        let clutch_nm = self.torque.clutch * cal::CLUTCH_CAPACITY_NM;
        let engine_nm = self.engine.torque(signals.rpm, self.torque.ign_cut);
        let drive = Drive {
            ratio: self.engine.data.overall_ratio(gear),
            clutch_nm: if clutch_slips {
                clutch_nm
            } else {
                engine_nm.min(clutch_nm)
            },
            clutch_slips,
        };
        let speed = self.reference.speed();
        let motion = traction::Motion {
            acceleration: self.reference.acceleration(),
            lateral: signals.ay,
            rolling: core::array::from_fn(|rear| signals.turn.rolling_speed(rear + 2, speed)),
        };
        self.traction.update(
            dial,
            &drive,
            &motion,
            &self.wheels,
            &self.engine,
            signals.rpm,
        );
    }
}

fn send<M: Message>(tx: &mut dyn FnMut(Frame), message: &M, counter: &mut u8) {
    *counter = (*counter + 1) % 16;
    tx(encode(message, *counter));
}
