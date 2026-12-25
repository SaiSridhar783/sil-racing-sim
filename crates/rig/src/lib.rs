//! The simulated world around the ECU: car, circuit, driver, sensors and actuators.
//!
//! `Rig::step` is one millisecond and the place to start reading. The only way in or out for the firmware is a CAN frame.

#[cfg(target_arch = "wasm32")]
mod abi;
mod actuators;
mod coding;
mod driver;
mod grip;
mod noise;
mod pose;
mod rescue;
mod sensors;
pub mod tables;
#[cfg(test)]
mod tests;
mod timing;
mod world;

use actuators::Actuators;
use bus::Frame;
use driver::{Driver, Shifts, rpm_in};
use pose::Pose;
use rescue::Marshals;
use sensors::{Inputs, Sensors, rpm};
use tables::{Channels, Params};
use timing::Timing;
use vehicle::{Car, CarParams, Controls, Faults};
use world::{Venue, World};

pub use world::TRACK_NAMES;

const TICK: f64 = 0.001;
/// Physics steps per tick.
const STEPS: u32 = 4;

pub struct Rig {
    world: World,
    car: Car,
    pose: Pose,
    /// Circuit node nearest to the car.
    hint: usize,
    driver: Driver,
    inputs: Inputs,
    sensors: Sensors,
    actuators: Actuators,
    controls: Controls,
    marshals: Marshals,
    recoveries: f64,
    timing: Timing,
    tick: u32,
    /// Circuit data for the host, one row of `TRACK_NAMES` per node.
    pub table: Vec<f64>,
}

impl Rig {
    pub fn new(p: &Params) -> Self {
        let mut car = Car::new(CarParams::with_engine(p.engine as usize));
        let mut world = World::new(p, &car.params);
        let bend = place_at_start(p, &mut car, &mut world);
        let mut hint = usize::MAX;
        Self {
            pose: Pose::new(&car, &world, &mut hint),
            driver: Driver::new(p, &car, bend),
            inputs: Inputs::default(),
            sensors: Sensors::new(p.seed, &car),
            actuators: Actuators::new(car.gear, p.start_speed > 0.0),
            controls: Controls::default(),
            marshals: Marshals::default(),
            recoveries: 0.0,
            timing: Timing::new(p.start_s),
            tick: 0,
            table: world.table(),
            world,
            car,
            hint,
        }
    }

    pub fn can_rx(&mut self, frame: Frame) {
        self.actuators.can_rx(&frame);
    }

    /// One millisecond.
    pub fn step(&mut self, p: &Params, out: &mut Channels, tx: &mut impl FnMut(Frame)) {
        let before = self.now();
        self.world.read(p);
        self.inputs = self
            .driver
            .step(before, p, &self.car, &self.pose, &self.world);
        self.controls = self.actuators.controls(p, &self.inputs, &self.car);
        self.actuators.tick();
        self.car.faults = faults(p);
        let dt = TICK / f64::from(STEPS);
        for step in 1..=STEPS {
            self.car.step(dt, &self.controls, &mut self.world);
            self.sensors
                .follow(before + dt * f64::from(step), dt, &self.car);
        }
        let tick = self.tick;
        self.tick += 1;
        let now = self.now();
        self.sensors.send(tick, now, p, &self.car, &self.inputs, tx);

        self.look();
        if self.marshals.called(now, p, &self.pose) {
            self.put_back(p.drv_lane);
        } else if self.world.hits_wall(&self.pose) {
            let [x, y, _] = self.pose.position;
            self.stand(x, y, self.pose.yaw);
        }
        if let Venue::Circuit { track, .. } = &self.world.venue {
            self.timing
                .update(now, self.pose.place.s, track.length, self.pose.off_track);
        }
        self.log(out);
    }

    fn now(&self) -> f64 {
        f64::from(self.tick) * TICK
    }

    fn look(&mut self) {
        self.pose = Pose::new(&self.car, &self.world, &mut self.hint);
    }

    fn put_back(&mut self, lane: f64) {
        let aim = self.world.aim(self.pose.place.s, lane);
        self.stand(aim.x, aim.y, aim.heading);
        self.driver.gentle = true;
        self.recoveries += 1.0;
    }

    /// The car stands here from one moment to the next, in first gear and as hot as it was.
    fn stand(&mut self, x: f64, y: f64, yaw: f64) {
        let hot = self.car.wheels;
        self.car.place(x, y, yaw, 0.0, 1, 0.0, &mut self.world);
        for (wheel, hot) in self.car.wheels.iter_mut().zip(hot) {
            (wheel.tyre_temp, wheel.disc_temp) = (hot.tyre_temp, hot.disc_temp);
        }
        self.look();
    }

    /// Writes down the state of everything.
    pub fn log(&self, out: &mut Channels) {
        let (car, pose, timing, driver) = (&self.car, &self.pose, &self.timing, &self.driver);
        out.time = self.now();
        [out.x, out.y, out.z] = pose.position;
        [out.yaw, out.pitch, out.roll] = [pose.yaw, pose.pitch, pose.roll];
        [out.vx, out.vy, out.vz] = pose.velocity;
        out.speed = pose.speed;
        [out.ax, out.ay, out.az] = car.specific_force;
        out.yaw_rate = pose.yaw_rate;
        out.beta = pose.beta;

        out.steer = self.inputs.steer;
        out.throttle = self.inputs.throttle;
        out.brake = self.inputs.brake;
        out.master_bar = self.inputs.master_bar;
        out.target_speed = driver.target_speed;
        out.line_error = driver.line_error;

        out.plate = car.plate;
        out.ign_cut = self.controls.ign_cut;
        out.clutch = self.controls.clutch;
        out.rpm = rpm(car);
        out.engine_torque = car.engine_torque;
        out.redline = car.params.engine.redline;
        out.boost = car.boost;
        out.gear = car.gear as f64;

        out.s = pose.place.s;
        out.n = pose.place.n;
        out.lap = timing.lap;
        out.lap_time = timing.lap_time(self.now());
        out.last_lap = timing.last_lap;
        out.best_lap = timing.best_lap;
        out.last_lap_valid = timing.last_lap_valid.into();
        out.lap_valid = timing.lap_valid.into();
        out.off_track = pose.off_track.into();
        out.recoveries = self.recoveries;
        if let Venue::Circuit { line, .. } = &self.world.venue {
            out.ideal_lap = line.lap_time;
        }

        let status = self.actuators.status();
        out.ecu_v_ref = status.v_ref.into();
        out.ecu_tc_cut = status.tc_cut.into();
        out.ecu_abs = status.abs_active.into();
        out.ecu_launch = status.launch.into();
        out.ecu_mode = status.mode.into();
        out.ecu_dtc = status.dtc.into();
        out.ecu_alive = self.actuators.is_alive().into();

        for (i, wheel) in car.wheels.iter().enumerate() {
            out.omega[i] = wheel.omega;
            out.slip[i] = wheel.slip;
            out.alpha[i] = wheel.alpha;
            [out.fx[i], out.fy[i], out.fz[i]] = [wheel.fx, wheel.fy, wheel.fz];
            out.sat[i] = wheel.sat;
            out.f_max[i] = wheel.f_max;
            out.tyre_temp[i] = wheel.tyre_temp;
            out.disc_temp[i] = wheel.disc_temp;
            out.bar[i] = wheel.bar;
            out.travel[i] = wheel.travel;
            out.mu[i] = wheel.mu;
            out.surface[i] = wheel.surface.into();
        }
    }
}

fn faults(p: &Params) -> Faults {
    Faults {
        drag: p.fault_drag,
        leak: p.fault_leak,
        pad: p.fault_pad,
        puncture: p.fault_puncture,
        perch: p.fault_perch,
        damper: p.fault_damper,
        toe: p.fault_toe,
        roll_bar: [p.fault_link_front, p.fault_link_rear],
        wing: p.fault_wing,
        cylinder: p.fault_cylinder,
        clutch: p.fault_clutch,
    }
}

/// Puts the car where the parameters say, already turning if the road bends. Returns the bend.
fn place_at_start(p: &Params, car: &mut Car, world: &mut World) -> f64 {
    let aim = world.aim(p.start_s, p.drv_lane);
    let (x, y) = if p.start_n.is_nan() {
        (aim.x, aim.y)
    } else {
        world.point(p.start_s, p.start_n)
    };
    let shifts = Shifts::new(p);
    let suits = |gear: &usize| rpm_in(car, *gear, p.start_speed) < shifts.down;
    let highest = car.params.gear_ratios.len();
    let gear = (1..highest).find(suits).unwrap_or(highest);
    car.place(x, y, aim.heading, p.start_speed, gear, p.tyre_temp, world);
    car.rates[2] = p.start_speed * aim.kappa;
    aim.kappa
}
