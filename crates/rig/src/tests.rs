//! Sensors and actuators on their own, then the whole rig driven through the real firmware.

use crate::Rig;
use crate::actuators::Actuators;
use crate::grip;
use crate::sensors::{Inputs, WheelSpeedSensor};
use crate::tables::{Channels, Params};
use bus::{
    BrakeCmd, Driver, EngineCoding, Frame, Imu, Message, Powertrain, TorqueCmd, WheelSpeeds,
    decode, encode,
};
use ecu::Ecu;
use vehicle::{Car, CarParams, ENGINES};

const DEFAULT: Params = Params::DEFAULT;
/// The pad, from a standstill unless told otherwise.
const PAD: Params = Params {
    venue: 1.0,
    ..DEFAULT
};
const FRONT_RADIUS: f64 = 0.340;

/// Rig and firmware on one bus, as the host runs them.
struct Sim {
    params: Params,
    channels: Channels,
    rig: Rig,
    ecu: Ecu,
    wire: Vec<Frame>,
}

impl Sim {
    fn new(params: Params) -> Self {
        Self {
            rig: Rig::new(&params),
            params,
            channels: Channels::DEFAULT,
            ecu: Ecu::new(),
            wire: Vec::new(),
        }
    }

    fn step(&mut self) -> &Channels {
        let mut frames = std::mem::take(&mut self.wire);
        frames.sort_by_key(|frame| frame.id);
        for frame in frames {
            self.rig.can_rx(frame);
            self.ecu.can_rx(frame);
        }
        self.ecu.tick(&mut |frame| self.wire.push(frame));
        let tx = &mut |frame| self.wire.push(frame);
        self.rig.step(&self.params, &mut self.channels, tx);
        &self.channels
    }

    /// Runs until the condition holds, at most `seconds`.
    fn until(&mut self, seconds: f64, condition: impl Fn(&Channels) -> bool) -> Channels {
        for _ in 0..(seconds * 1000.0) as u32 {
            if condition(self.step()) {
                return self.channels;
            }
        }
        panic!("still waiting after {seconds} s: {:#?}", self.channels);
    }

    fn run(&mut self, seconds: f64) -> Channels {
        (0..(seconds * 1000.0) as u32).for_each(|_| _ = self.step());
        self.channels
    }

    /// The last frame of this kind on the wire.
    fn heard<M: Message>(&self) -> Option<M> {
        self.wire
            .iter()
            .find_map(decode)
            .map(|(message, _)| message)
    }
}

// ---- Sensors -------------------------------------------------------------------------------

/// Turns a front wheel's ring at `omega` for `ticks`, reading every 2 ms.
fn turn(sensor: &mut WheelSpeedSensor, from: u32, ticks: u32, omega: f64) -> Vec<f64> {
    let mut readings = Vec::new();
    for tick in from..from + ticks {
        for quarter in 1..=4 {
            let now = (f64::from(tick) + 0.25 * f64::from(quarter)) * 1e-3;
            sensor.turn(now, 0.25e-3, omega);
        }
        if tick.is_multiple_of(2) {
            readings.push(sensor.read(f64::from(tick + 1) * 1e-3, FRONT_RADIUS));
        }
    }
    readings
}

#[test]
fn wheel_speed_matches_a_steady_wheel() {
    for speed in [2.0, 10.0, 30.0, 75.0] {
        let omega = speed / FRONT_RADIUS;
        let mut sensor = WheelSpeedSensor::new(omega, FRONT_RADIUS, 0.4);
        for reading in turn(&mut sensor, 0, 2000, omega) {
            assert!(
                (reading / speed - 1.0).abs() < 0.0025,
                "{reading} at {speed}"
            );
        }
    }
}

#[test]
fn a_locked_wheel_reads_ever_less_but_never_zero() {
    let omega = 40.0 / FRONT_RADIUS;
    let mut sensor = WheelSpeedSensor::new(omega, FRONT_RADIUS, 0.0);
    turn(&mut sensor, 0, 100, omega);
    let locked = turn(&mut sensor, 100, 10_000, 0.0);
    // The last tooth passed up to 1.1 ms before the wheel locked.
    assert!((3.6..4.5).contains(&locked[5]), "{} after 10 ms", locked[5]);
    assert!(
        (locked[50] - 0.445).abs() < 0.01,
        "{} after 100 ms",
        locked[50]
    );
    assert!(locked.is_sorted_by(|a, b| a >= b));
    assert_eq!(*locked.last().unwrap(), 0.0125);
}

#[test]
fn a_wheel_that_never_turned_reads_zero() {
    let mut sensor = WheelSpeedSensor::new(0.0, FRONT_RADIUS, 0.9);
    assert!(
        turn(&mut sensor, 0, 1000, 0.0)
            .iter()
            .all(|&reading| reading == 0.0)
    );
}

#[test]
fn frames_tell_the_truth_within_noise_and_bias() {
    let mut sim = Sim::new(Params {
        start_speed: 28.0,
        pad_radius: 80.0,
        ..PAD
    });
    sim.run(4.0);
    let (mut frames, mut sum) = (0.0, [0.0; 3]);
    for _ in 0..1000 {
        let truth = *sim.step();
        if let Some(wheels) = sim.heard::<WheelSpeeds>() {
            for i in 0..4 {
                let rim = truth.omega[i] * CarParams::default().radius[i];
                assert!((f64::from(wheels.mps[i]) - rim).abs() < 0.15);
            }
        }
        if let Some(imu) = sim.heard::<Imu>() {
            frames += 1.0;
            sum[0] += f64::from(imu.ax) - truth.ax;
            sum[1] += f64::from(imu.ay) - truth.ay;
            sum[2] += f64::from(imu.yaw_rate) - truth.yaw_rate;
        }
        if let Some(driver) = sim.heard::<Driver>() {
            assert!((f64::from(driver.steer) - truth.steer).abs() <= 0.0005);
            assert!((f64::from(driver.pedal_a) - truth.throttle).abs() <= 0.0011);
            assert!((driver.pedal_a - driver.pedal_b).abs() <= 0.0011);
        }
        if let Some(powertrain) = sim.heard::<Powertrain>() {
            assert!((f64::from(powertrain.rpm) - truth.rpm).abs() <= 1.0);
            assert_eq!(f64::from(powertrain.gear), truth.gear);
            assert!((f64::from(powertrain.plate) - truth.plate).abs() <= 0.0041);
        }
    }
    let [ax, ay, yaw_rate] = sum.map(|sum| (sum / frames).abs());
    assert!(
        ax < 0.07 && ay < 0.07 && yaw_rate < 0.0025,
        "{ax} {ay} {yaw_rate}"
    );
}

#[test]
fn a_loose_sensor_fails_only_while_the_wheel_shakes() {
    let mut sim = Sim::new(Params {
        start_speed: 50.0,
        ..PAD
    });
    sim.params.fault_wss = [4.0, 0.0, 0.0, 0.0];
    sim.run(3.0);
    let radius = CarParams::default().radius[0];
    for _ in 0..500 {
        let rim = sim.step().omega[0] * radius;
        if let Some(wheels) = sim.heard::<WheelSpeeds>() {
            assert!((f64::from(wheels.mps[0]) - rim).abs() < 0.15);
        }
    }
    (sim.params.in_throttle, sim.params.in_brake) = (0.0, 1.0);
    let mut wrong = 0;
    for _ in 0..100 {
        let rim = sim.step().omega[0] * radius;
        if let Some(wheels) = sim.heard::<WheelSpeeds>() {
            wrong += u32::from((f64::from(wheels.mps[0]) - rim).abs() > 4.0);
        }
    }
    assert!(wrong >= 4, "{wrong} of 50 readings are nonsense");
}

#[test]
fn sensor_faults_act_before_the_frame_is_packed() {
    let mut sim = Sim::new(Params {
        start_speed: 30.0,
        ..PAD
    });
    sim.run(0.5);
    sim.params.fault_wss = [1.0, 2.0, 0.0, 0.0];
    sim.params.fault_ax_bias = 2.0;
    sim.params.fault_pedal_b = 1.0;
    sim.params.in_throttle = 1.0;
    sim.run(0.201);
    let wheels = sim.heard::<WheelSpeeds>().unwrap().mps;
    assert_eq!(wheels[0], 0.0);
    assert!(
        (wheels[1] - 30.0).abs() < 0.2 && wheels[2] < 29.6,
        "{wheels:?}"
    );
    let driver = sim.heard::<Driver>().unwrap();
    assert!(driver.pedal_a > 0.99 && driver.pedal_b < 0.5);
    assert!(f64::from(sim.heard::<Imu>().unwrap().ax) - sim.channels.ax > 1.7);
}

#[test]
fn only_an_engine_the_firmware_does_not_know_sends_a_coding() {
    for (index, engine) in ENGINES.iter().enumerate() {
        let mut sim = Sim::new(Params {
            engine: index as f64,
            ..PAD
        });
        let codings: Vec<EngineCoding> = (0..1000)
            .filter_map(|_| {
                sim.step();
                sim.heard()
            })
            .collect();
        assert_eq!(codings.len(), if index == 0 { 0 } else { 10 });
        for coding in codings {
            let limit = engine.redline - 300.0;
            assert_eq!(f64::from(coding.rev_limit), limit);
            let final_drive = f64::from(coding.final_drive);
            assert!((final_drive - engine.final_drive).abs() < 1e-3);
        }
    }
}

#[test]
fn boost_is_measured_where_there_is_any() {
    let full_throttle = |engine| {
        let mut sim = Sim::new(Params {
            engine,
            start_speed: 30.0,
            in_throttle: 1.0,
            ..PAD
        });
        let truth = sim.run(1.501);
        (truth.boost, sim.heard::<Powertrain>().unwrap().boost)
    };
    assert_eq!(full_throttle(0.0), (0.0, 0.0));
    let (truth, measured) = full_throttle(1.0);
    assert!(truth > 1.2 && (f64::from(measured) - truth).abs() < 0.02);
}

// ---- Actuators -----------------------------------------------------------------------------

const COMMAND: TorqueCmd = TorqueCmd {
    throttle: 0.8,
    ign_cut: 0.2,
    clutch: 1.0,
    gear: 3,
};
const VALVES: BrakeCmd = BrakeCmd {
    limit_bar: [40.0; 4],
    active: 0b0011,
};

fn controls(actuators: &Actuators) -> vehicle::Controls {
    let inputs = Inputs {
        master_bar: 110.0,
        ..Inputs::default()
    };
    actuators.controls(&DEFAULT, &inputs, &Car::new(CarParams::default()))
}

#[test]
fn actuators_obey_valid_commands() {
    let mut actuators = Actuators::new(3, true);
    actuators.can_rx(&encode(&COMMAND, 1));
    actuators.can_rx(&encode(&VALVES, 1));
    let now = controls(&actuators);
    assert!((now.throttle - 0.8).abs() < 1e-6 && (now.ign_cut - 0.2).abs() < 1e-6);
    // The balance bar gives the rear 43/57 of the front, and a valve that is not active does nothing.
    let rear = 110.0 * 0.43 / 0.57;
    for (bar, expected) in now.pressure.iter().zip([40.0, 40.0, rear, rear]) {
        assert!((bar - expected).abs() < 1e-3, "{:?}", now.pressure);
    }
}

#[test]
fn silent_corrupted_and_stuck_senders_all_lead_to_the_safe_state() {
    let nothing = |_: u8| None;
    let corrupted = |n: u8| {
        Some(Frame {
            data: encode(&COMMAND, n).data ^ 1,
            ..encode(&COMMAND, n)
        })
    };
    let stuck = |_: u8| Some(encode(&COMMAND, 1));
    for sender in [nothing as fn(u8) -> Option<Frame>, corrupted, stuck] {
        let mut actuators = Actuators::new(3, true);
        actuators.can_rx(&encode(&COMMAND, 1));
        actuators.can_rx(&encode(&VALVES, 1));
        for tick in 1..=20 {
            assert!(actuators.is_alive(), "gave up after {tick} ms");
            actuators.tick();
            if let Some(frame) = sender(tick & 0xF) {
                actuators.can_rx(&frame);
            }
        }
        assert!(!actuators.is_alive());
        let safe = controls(&actuators);
        assert_eq!((safe.throttle, safe.ign_cut, safe.gear), (0.0, 0.0, 3));
        assert_eq!(safe.pressure[0], 110.0);
    }
}

#[test]
fn a_jammed_plate_stays_where_it_is() {
    let mut sim = Sim::new(Params {
        start_speed: 30.0,
        in_throttle: 1.0,
        ..PAD
    });
    let plate = sim.run(0.5).plate;
    assert!(plate > 0.99);
    sim.params.fault_plate = 1.0;
    sim.params.in_throttle = 0.0;
    assert_eq!(sim.run(0.5).plate, plate);
}

// ---- Driver --------------------------------------------------------------------------------

/// Speed at which a point with the whole car's grip only just holds this radius.
fn profile_speed(radius: f64) -> f64 {
    let limits = grip::limits(&CarParams::default(), 1.0);
    (1..10_000)
        .map(|centimetres| f64::from(centimetres) * 0.01)
        .find(|v| v * v / radius > grip::cornering(&limits, *v))
        .unwrap()
}

#[test]
fn holds_circles_near_the_limit() {
    for radius in [22.0, 45.0, 90.0, 140.0, 200.0] {
        let start_speed = 0.96 * profile_speed(radius);
        let mut sim = Sim::new(Params {
            start_speed,
            pad_radius: radius,
            ..PAD
        });
        let mut worst: f64 = 0.0;
        for _ in 0..12_000 {
            worst = worst.max(sim.step().line_error.abs());
        }
        let end = sim.channels;
        println!(
            "R {radius}: {worst:.2} m, {:.2} of {start_speed:.2} m/s",
            end.speed
        );
        assert!(worst < 2.0, "{worst} m off a circle of {radius} m");
        assert!(
            end.speed > 0.97 * start_speed,
            "{} m/s of {start_speed}",
            end.speed
        );
    }
}

#[test]
fn on_the_pad_the_feet_stay_off_after_a_standing_start_and_once_the_host_takes_a_pedal() {
    assert_eq!(Sim::new(PAD).run(3.0).throttle, 0.0);
    let mut sim = Sim::new(Params {
        start_speed: 40.0,
        ..PAD
    });
    assert!((sim.run(2.0).speed - 40.0).abs() < 0.3);
    sim.params.in_brake = 0.5;
    let braking = sim.run(0.1);
    assert_eq!(
        (braking.throttle, braking.brake, braking.master_bar),
        (0.0, 0.5, 55.0)
    );
}

/// A lap from a flying start, inside the track limits and close to the pace of the plan.
fn fly(grip: f64, slowest: f64) {
    let mut sim = Sim::new(Params {
        start_s: -300.0,
        start_speed: 50.0,
        grip,
        ..DEFAULT
    });
    let (mut worst, mut codes) = (0.0_f64, 0);
    // Throttle released on a straight although the car may still go faster.
    let (mut lifts, mut earlier) = (0, sim.channels);
    for _ in 0..130_000 {
        let now = sim.step();
        worst = worst.max(now.line_error.abs());
        codes |= now.ecu_dtc as u16;
        let may_go_faster = now.ay.abs() < 4.0 && now.speed + 2.0 < now.target_speed;
        lifts += u32::from(may_go_faster && now.throttle < earlier.throttle);
        earlier = *now;
        if now.last_lap > 0.0 {
            break;
        }
    }
    let end = sim.channels;
    let pace = end.last_lap / end.ideal_lap;
    println!(
        "{:.2} s, {pace:.4} x ideal, {worst:.2} m off the line",
        end.last_lap
    );
    assert!(pace > 1.0 && pace < slowest, "{pace}");
    assert_eq!(end.last_lap_valid, 1.0);
    assert!(worst < 1.2, "{worst}");
    let warm = |temperature| (75.0..110.0).contains(&temperature);
    assert!(end.tyre_temp.into_iter().all(warm), "{:?}", end.tyre_temp);
    assert_eq!(lifts, 0);
    assert_eq!(codes & !bus::dtc::DOWNSHIFT_REFUSED, 0, "{codes:#x}");
}

#[test]
fn flies_a_dry_lap() {
    fly(1.0, 1.06);
}

#[test]
fn flies_a_wet_lap() {
    fly(0.6, 1.07);
}

#[test]
fn drives_on_light_feet_without_abs_and_traction_control() {
    for grip in [1.0, 0.6] {
        let off = Params {
            drv_heavy: 0.0,
            dial_tc: 0.0,
            dial_abs: 0.0,
            ..DEFAULT
        };
        let mut sim = Sim::new(Params {
            start_s: -300.0,
            start_speed: 50.0,
            grip,
            ..off
        });
        let end = sim.until(130.0, |now| now.last_lap > 0.0);
        println!(
            "{:.4} x ideal without electronics",
            end.last_lap / end.ideal_lap
        );
        assert_eq!(end.last_lap_valid, 1.0);
    }
}

#[test]
fn starts_from_the_grid_and_never_outruns_the_plan() {
    let car = CarParams::default();
    for grip in [1.0, 0.6] {
        let limits = grip::limits(&car, grip);
        let mut sim = Sim::new(Params {
            start_s: -8.0,
            grip,
            ..DEFAULT
        });
        let armed = sim.run(1.9);
        assert_eq!((armed.ecu_launch, armed.throttle), (1.0, 1.0));
        assert!(armed.s > 3977.0 && armed.lap == 0.0);
        let mut earlier = armed.speed;
        // Half a second at a time, which evens out gear changes and pitching.
        for _ in 0..10 {
            let now = sim.run(0.5);
            let most = limits.drive[earlier as usize] / car.mass;
            assert!(
                (now.speed - earlier) / 0.5 < most,
                "{earlier} to {}",
                now.speed
            );
            earlier = now.speed;
        }
        assert!(sim.channels.lap == 1.0 && sim.channels.line_error.abs() < 0.3);
        assert!(earlier > 100.0 / 3.6, "{earlier} m/s after 4.9 s");
    }
}

// ---- Off the road --------------------------------------------------------------------------

/// Turn 14 with a fifth of the grip gone. Braking on while the tail steps out would spin the car.
#[test]
fn comes_off_the_brakes_when_the_tail_steps_out() {
    let mut sim = Sim::new(Params {
        start_s: 2830.0,
        start_speed: 30.0,
        patch1_from: 3190.0,
        patch1_to: 3260.0,
        patch1_right: -20.0,
        patch1_left: 20.0,
        patch1_mu: 0.8,
        ..DEFAULT
    });
    for _ in 0..20_000 {
        let c = sim.step();
        assert!(c.beta.abs() < 0.35 && c.off_track == 0.0, "s {}", c.s);
    }
}

/// On the way to the braking point at s 3101 fourth gear passes 8300 rpm. Fifth would last a second.
#[test]
fn holds_the_gear_up_to_a_braking_point() {
    let mut sim = Sim::new(Params {
        start_s: 2620.0,
        start_speed: 40.0,
        ..DEFAULT
    });
    let mut highest_gear = 0.0_f64;
    while sim.step().s < 3130.0 {
        let c = &sim.channels;
        assert!(c.time < 30.0);
        if c.s > 3000.0 {
            highest_gear = highest_gear.max(c.gear);
        }
    }
    assert_eq!(highest_gear, 4.0);
}

/// Straight on at turn 1 into the gravel.
fn miss_turn_1(marshal: f64) -> Sim {
    let mut sim = Sim::new(Params {
        start_s: 250.0,
        start_speed: 50.0,
        marshal,
        ..DEFAULT
    });
    sim.params.in_steer = 0.0;
    sim.until(10.0, |now| {
        now.surface.iter().all(|&surface| surface >= 2.0)
    });
    sim.params.in_steer = f64::NAN;
    sim
}

#[test]
fn stops_off_the_road_and_waits() {
    let mut sim = miss_turn_1(0.0);
    let now = sim.run(0.1);
    assert_eq!((now.throttle, now.brake), (0.0, 0.5));
    assert_eq!((now.off_track, now.lap_valid), (1.0, 0.0));
    let end = sim.run(10.0);
    assert!(end.speed < 0.1 && end.recoveries == 0.0);
}

#[test]
fn marshals_put_the_car_back_and_it_drives_on() {
    let mut sim = miss_turn_1(1.0);
    let stranded = sim.until(15.0, |now| now.speed < 2.0);
    let back = sim.until(3.0, |now| now.recoveries == 1.0);
    assert!((back.time - stranded.time - 2.0).abs() < 0.1);
    assert!((back.s - stranded.s).abs() < 1.0 && back.speed == 0.0 && back.off_track == 0.0);
    let away = sim.until(12.0, |now| now.speed > 14.0);
    assert!(away.throttle <= 0.4 && away.gear == 1.0);
    let later = sim.run(20.0);
    assert!(later.speed > 20.0 && later.recoveries == 1.0);
    assert_eq!(later.ecu_dtc, 0.0);
}

#[test]
fn the_tyre_wall_stops_the_car_dead() {
    let mut sim = Sim::new(Params {
        start_s: 100.0,
        start_speed: 40.0,
        in_steer: 0.1,
        ..DEFAULT
    });
    let furthest = (0..6000).map(|_| sim.step().n.abs()).fold(0.0, f64::max);
    assert!(furthest > 23.0 && furthest < 24.0, "{furthest}");
    assert!(sim.channels.speed < 0.5);
}

#[test]
fn the_recover_button_works_once_per_press() {
    let mut sim = Sim::new(Params {
        start_s: 100.0,
        start_speed: 30.0,
        ..DEFAULT
    });
    sim.run(1.0);
    sim.params.in_recover = 1.0;
    assert_eq!(sim.run(0.001).speed, 0.0);
    assert_eq!(sim.run(1.0).recoveries, 1.0);
}

#[test]
fn the_same_seed_repeats_the_run_to_the_last_bit() {
    let end = |seed| {
        let mut sim = Sim::new(Params {
            start_s: 200.0,
            start_speed: 50.0,
            seed,
            ..DEFAULT
        });
        let end = sim.run(5.0);
        (end.x.to_bits(), end.rpm.to_bits(), end.ecu_v_ref.to_bits())
    };
    assert_eq!(end(1.0), end(1.0));
    assert_ne!(end(1.0), end(2.0));
}
