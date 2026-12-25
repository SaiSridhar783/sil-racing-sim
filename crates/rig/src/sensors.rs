//! What the ECU is told about the car: sensors with their physics, noise and faults, packed into CAN frames.

use crate::coding::coding;
use crate::noise::Noise;
use crate::tables::Params;
use bus::{Dash, Driver, EngineCoding, Frame, Imu, Message, Powertrain, WheelSpeeds, encode};
use std::f64::consts::TAU;
use vehicle::Car;

const TOOTH: f64 = TAU / 48.0;
/// The ring is not quite round.
const RUNOUT: f64 = 0.002;
/// Smallest speed the message can carry. A wheel that has turned never reads exactly 0.
const SLOWEST_READING: f64 = 0.0125;

/// A loose sensor loses its tooth when the wheel moves up or down further than this between two readings, m: 0.05 m/s.
const SHAKEN: f64 = 0.0001;

const IMU_BANDWIDTH: f64 = 50.0;
/// Noise and greatest offset of acceleration, m/s², and yaw rate, rad/s.
const IMU_NOISE: [f64; 3] = [0.05, 0.05, 0.002];
const IMU_BIAS: [f64; 3] = [0.05, 0.05, 0.002];

/// Times the teeth of a ring as they pass.
pub struct WheelSpeedSensor {
    /// Angle turned since power-on, either way: the sensor cannot tell.
    angle: f64,
    /// The same, counted in teeth.
    teeth: f64,
    /// Teeth since the last reading, the time of the newest, and its time at the last reading.
    edges: f64,
    newest: f64,
    newest_at_reading: f64,
    /// m/s at the rolling radius.
    reading: f64,
    /// Last value sent.
    sent: f64,
    /// Suspension travel at the last reading.
    travel: f64,
}

/// Teeth that have passed when a ring with its runout has turned by `angle`.
fn teeth(angle: f64) -> f64 {
    (angle + RUNOUT * angle.sin()) / TOOTH
}

impl WheelSpeedSensor {
    /// `phase` 0..1 is how much of a tooth has already passed.
    pub fn new(omega: f64, radius: f64, phase: f64) -> Self {
        let angle = phase * TOOTH;
        let last_edge = if omega > 0.0 { -angle / omega } else { 0.0 };
        Self {
            angle,
            teeth: teeth(angle),
            edges: 0.0,
            newest: last_edge,
            newest_at_reading: last_edge,
            reading: omega * radius,
            sent: omega * radius,
            travel: 0.0,
        }
    }

    /// Turns the ring for `dt` up to `now`.
    pub fn turn(&mut self, now: f64, dt: f64, omega: f64) {
        let before = self.teeth;
        self.angle += omega.abs() * dt;
        self.teeth = teeth(self.angle);
        let after = self.teeth;
        let passed = after.floor() - before.floor();
        if passed > 0.0 {
            self.edges += passed;
            self.newest = now - dt * (after - after.floor()) / (after - before);
        }
    }

    /// Between two teeth all it knows is that the wheel must be slower than one tooth in the time waited.
    pub fn read(&mut self, now: f64, radius: f64) -> f64 {
        let travel = TOOTH * radius;
        if self.edges > 0.0 {
            self.reading = self.edges * travel / (self.newest - self.newest_at_reading);
            self.newest_at_reading = self.newest;
            self.edges = 0.0;
        } else if self.reading > 0.0 {
            let waited = now - self.newest;
            self.reading = self.reading.min(travel / waited).max(SLOWEST_READING);
        }
        self.reading
    }

    /// The reading as it leaves a sensor with this `fault_wss`, on a wheel with this suspension `travel`.
    fn send(&mut self, now: f64, radius: f64, travel: f64, fault: f64, noise: &mut Noise) -> f64 {
        let reading = self.read(now, radius);
        let shaken = (travel - self.travel).abs() > SHAKEN;
        self.travel = travel;
        self.sent = match fault as u8 {
            1 => 0.0,
            2 => self.sent,
            3 => reading * 2.0 * noise.uniform(),
            4 if shaken => reading * 2.0 * noise.uniform(),
            _ => reading,
        };
        self.sent
    }
}

/// The driver's controls as their sensors see them.
#[derive(Clone, Copy, Default)]
pub struct Inputs {
    /// Mean front road-wheel angle.
    pub steer: f64,
    pub throttle: f64,
    pub brake: f64,
    /// Front master cylinder.
    pub master_bar: f64,
    pub up: bool,
    pub down: bool,
    pub launch: bool,
}

pub struct Sensors {
    wheels: [WheelSpeedSensor; 4],
    /// Acceleration forward and left, yaw rate: filtered.
    imu: [f64; 3],
    imu_bias: [f64; 3],
    second_pedal: f64,
    noise: Noise,
    coding: Option<EngineCoding>,
    counters: [u8; 6],
}

fn motion(car: &Car) -> [f64; 3] {
    [car.specific_force[0], car.specific_force[1], car.rates[2]]
}

impl Sensors {
    pub fn new(seed: f64, car: &Car) -> Self {
        let mut noise = Noise::new(seed);
        Self {
            wheels: std::array::from_fn(|i| {
                WheelSpeedSensor::new(car.wheels[i].omega, car.params.radius[i], noise.uniform())
            }),
            imu: motion(car),
            imu_bias: IMU_BIAS.map(|bias| noise.within(bias)),
            second_pedal: 0.0,
            noise,
            coding: coding(&car.params),
            counters: [0; 6],
        }
    }

    /// Follows the car through one physics step of length `dt` that ended at `now`.
    pub fn follow(&mut self, now: f64, dt: f64, car: &Car) {
        for (sensor, wheel) in self.wheels.iter_mut().zip(&car.wheels) {
            sensor.turn(now, dt, wheel.omega);
        }
        let share = 1.0 - (-dt * TAU * IMU_BANDWIDTH).exp();
        for (filtered, truth) in self.imu.iter_mut().zip(motion(car)) {
            *filtered += share * (truth - *filtered);
        }
    }

    /// Sends the frames due at `tick`, which ends at `now`.
    pub fn send(
        &mut self,
        tick: u32,
        now: f64,
        params: &Params,
        car: &Car,
        inputs: &Inputs,
        tx: &mut impl FnMut(Frame),
    ) {
        let due = |period: u32| tick.is_multiple_of(period);
        if params.fault_pedal_b != 1.0 {
            self.second_pedal = inputs.throttle;
        }
        if due(WheelSpeeds::PERIOD_MS) {
            let mps = std::array::from_fn(|i| {
                let fault = params.fault_wss[i];
                let travel = car.wheels[i].travel;
                self.wheels[i].send(now, car.params.radius[i], travel, fault, &mut self.noise)
                    as f32
            });
            tx(encode(&WheelSpeeds { mps }, count(&mut self.counters[0])));
        }
        if due(Imu::PERIOD_MS) {
            let message = self.imu(params.fault_ax_bias);
            tx(encode(&message, count(&mut self.counters[1])));
        }
        if due(Driver::PERIOD_MS) {
            let message = self.driver(inputs);
            tx(encode(&message, count(&mut self.counters[2])));
        }
        if due(Powertrain::PERIOD_MS) {
            let message = Powertrain {
                rpm: self.one_bit(rpm(car), 1.0),
                gear: car.gear as u8,
                plate: self.one_bit(car.plate, 0.004),
                boost: car.boost as f32,
            };
            tx(encode(&message, count(&mut self.counters[3])));
        }
        if due(Dash::PERIOD_MS) {
            let message = Dash {
                tc: params.dial_tc as u8,
                abs: params.dial_abs as u8,
            };
            tx(encode(&message, count(&mut self.counters[4])));
        }
        if let Some(message) = self.coding.filter(|_| due(EngineCoding::PERIOD_MS)) {
            tx(encode(&message, count(&mut self.counters[5])));
        }
    }

    fn imu(&mut self, fault: f64) -> Imu {
        let [ax, ay, yaw_rate] = std::array::from_fn(|axis| {
            self.imu[axis] + self.imu_bias[axis] + self.noise.bell(IMU_NOISE[axis])
        });
        Imu {
            ax: (ax + fault) as f32,
            ay: ay as f32,
            yaw_rate: yaw_rate as f32,
        }
    }

    fn driver(&mut self, inputs: &Inputs) -> Driver {
        Driver {
            pedal_a: self.one_bit(inputs.throttle, 0.001),
            pedal_b: self.one_bit(self.second_pedal, 0.001),
            brake_bar: self.one_bit(inputs.master_bar, 0.2),
            steer: self.one_bit(inputs.steer, 0.0005),
            paddle_up: inputs.up,
            paddle_down: inputs.down,
            launch: inputs.launch,
        }
    }

    /// Adds up to half a bit either way, so the message's last bit flickers.
    fn one_bit(&mut self, value: f64, bit: f64) -> f32 {
        (value + self.noise.within(0.5 * bit)) as f32
    }
}

fn count(counter: &mut u8) -> u8 {
    *counter = (*counter + 1) & 0xF;
    *counter
}

pub fn rpm(car: &Car) -> f64 {
    car.engine_speed * 60.0 / TAU
}
