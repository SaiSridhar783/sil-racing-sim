//! The degradation table and power-up, tested from the outside: CAN frames in, CAN frames out.
extern crate std;
use super::*;
use bus::{Dash, Driver, EngineCoding, Imu, Powertrain, WheelSpeeds, decode, dtc};
use coding::V8;
use std::vec::Vec;

/// A car on rails: the test sets its motion, slip and faults, and reads what the firmware sends.
struct TestCar {
    ecu: Ecu,
    ms: u32,
    counters: [u8; 6],
    unplugged: Vec<u16>,
    speed: f32,
    acceleration: f32,
    /// Rim speed of each wheel as a share of the car's.
    rim: [f32; 4],
    /// What a broken sensor reads instead.
    sensor: [Option<f32>; 4],
    driver: Driver,
    powertrain: Powertrain,
    plate_stuck: bool,
    coding: Option<EngineCoding>,
    torque: Option<TorqueCmd>,
    brakes: BrakeCmd,
    status: Status,
}

impl TestCar {
    fn new(speed: f32, gear: u8) -> Self {
        Self {
            ecu: Ecu::new(),
            ms: 0,
            counters: [0; 6],
            unplugged: Vec::new(),
            speed,
            acceleration: 0.0,
            rim: [1.0; 4],
            sensor: [None; 4],
            driver: Driver::default(),
            powertrain: Powertrain {
                rpm: EngineData::CALIBRATED.matching_rpm(speed, gear),
                gear,
                ..Powertrain::default()
            },
            plate_stuck: false,
            coding: None,
            torque: None,
            brakes: BrakeCmd::default(),
            status: Status::default(),
        }
    }

    /// Full throttle for half a second in fourth gear.
    fn at_full_throttle() -> Self {
        let mut car = Self::new(40.0, 4);
        car.pedals(1.0, 1.0);
        car.run(500);
        assert_eq!(car.torque().ign_cut, 0.0);
        assert_eq!((car.status.dtc, car.status.mode), (0, 0));
        car
    }

    /// Coasting at 50 m/s, then full brakes with every wheel at a steady 10 % slip.
    fn braking() -> Self {
        let mut car = Self::new(50.0, 5);
        car.run(1000);
        car.brake();
        car.run(100);
        car
    }

    fn brake(&mut self) {
        self.driver.brake_bar = 110.0;
        self.acceleration = -18.0;
        self.rim = [0.9; 4];
    }

    fn pedals(&mut self, a: f32, b: f32) {
        self.driver.pedal_a = a;
        self.driver.pedal_b = b;
    }

    fn torque(&self) -> TorqueCmd {
        self.torque.expect("no TorqueCmd yet")
    }

    fn has_no_torque(&self) -> bool {
        self.torque().ign_cut == 1.0
    }

    fn run(&mut self, ms: u32) {
        (0..ms).for_each(|_| self.step());
    }

    /// Runs until a trouble code shows and returns the time it took.
    fn time_to_code(&mut self, code: u16) -> u32 {
        for ms in 0..2000 {
            if self.status.dtc & code != 0 {
                return ms;
            }
            self.step();
        }
        panic!("code {code:#x} never came");
    }

    fn step(&mut self) {
        self.speed = (self.speed + self.acceleration * 0.001).max(0.0);
        let wheel = |i: usize| self.sensor[i].unwrap_or((self.speed * self.rim[i]).max(0.0125));
        let wheel_speeds = WheelSpeeds {
            mps: core::array::from_fn(wheel),
        };
        let imu = Imu {
            ax: self.acceleration,
            ay: 0.0,
            yaw_rate: 0.0,
        };
        let commanded = self.torque.unwrap_or_default();
        if !self.plate_stuck {
            self.powertrain.plate += (commanded.throttle - self.powertrain.plate) / 25.0;
        }
        if commanded.gear > 0 {
            self.powertrain.gear = commanded.gear;
        }
        let (driver, powertrain) = (self.driver, self.powertrain);
        self.send(0, &wheel_speeds);
        self.send(1, &imu);
        self.send(2, &driver);
        self.send(3, &powertrain);
        self.send(4, &Dash { tc: 5, abs: 5 });
        if let Some(coding) = self.coding {
            self.send(5, &coding);
        }

        let (torque, brakes, status) = (&mut self.torque, &mut self.brakes, &mut self.status);
        self.ecu.tick(&mut |frame| {
            *torque = decode(&frame).map(|(message, _)| message).or(*torque);
            *brakes = decode(&frame).map_or(*brakes, |(message, _)| message);
            *status = decode(&frame).map_or(*status, |(message, _)| message);
        });
        self.ms += 1;
    }

    fn send<M: Message>(&mut self, sender: usize, message: &M) {
        if self.ms.is_multiple_of(M::PERIOD_MS) && !self.unplugged.contains(&M::ID) {
            self.counters[sender] = (self.counters[sender] + 1) % 16;
            self.ecu.can_rx(encode(message, self.counters[sender]));
        }
    }
}

// ---- Degradation table ---------------------------------------------------------------------

#[test]
fn driver_frame_lost_removes_torque_until_it_is_back() {
    let mut car = TestCar::at_full_throttle();
    car.unplugged.push(Driver::ID);
    assert!(car.time_to_code(dtc::LOST_DRIVER) <= 100);
    assert!(car.has_no_torque() && car.torque().throttle == 0.0);
    assert_eq!(car.status.mode, 2);
    car.unplugged.clear();
    car.run(90);
    assert!(car.has_no_torque());
    car.run(20);
    assert!(!car.has_no_torque());
}

#[test]
fn driver_frame_lost_keeps_abs_working() {
    let mut car = TestCar::new(50.0, 5);
    car.run(1000);
    car.unplugged.push(Driver::ID);
    car.run(100);
    car.brake();
    car.rim = [0.5; 4];
    car.run(50);
    assert_eq!(car.brakes.active, 0b1111);
}

#[test]
fn a_paddle_held_while_the_driver_frame_is_gone_is_one_pull() {
    let mut car = TestCar::new(25.0, 2);
    car.run(500);
    car.driver.paddle_up = true;
    car.run(200);
    assert_eq!(car.torque().gear, 3);
    car.unplugged.push(Driver::ID);
    car.run(300);
    car.unplugged.clear();
    car.run(500);
    assert_eq!(car.torque().gear, 3);
}

#[test]
fn disagreeing_pedal_sensors_remove_torque_until_both_are_released() {
    for (a, b) in [(1.0, 0.8), (0.8, 1.0)] {
        let mut car = TestCar::at_full_throttle();
        car.pedals(a, b);
        assert!(car.time_to_code(dtc::PEDAL_MISMATCH) <= 150);
        assert!(car.has_no_torque() && car.status.mode == 2);
        car.pedals(0.5, 0.5);
        car.run(300);
        assert!(car.has_no_torque(), "agreeing again is not enough");
        car.pedals(0.0, 0.0);
        car.run(50);
        car.pedals(1.0, 1.0);
        car.run(100);
        assert!(!car.has_no_torque() && car.status.dtc == 0);
    }
}

#[test]
fn a_short_or_small_pedal_difference_is_no_fault() {
    let mut car = TestCar::at_full_throttle();
    car.pedals(1.0, 0.8);
    car.run(60);
    car.pedals(1.0, 0.92);
    car.run(500);
    assert_eq!(car.status.dtc, 0);
    assert!(car.torque().throttle < 0.93, "the lower sensor counts");
}

#[test]
fn a_plate_that_stays_open_is_answered_with_an_ignition_cut() {
    let mut car = TestCar::at_full_throttle();
    car.plate_stuck = true;
    car.pedals(0.2, 0.2);
    assert!(car.time_to_code(dtc::THROTTLE_STUCK) <= 150);
    assert!(car.has_no_torque() && car.status.mode == 2);
    car.plate_stuck = false;
    car.run(200);
    assert!(!car.has_no_torque() && car.status.dtc == 0);
}

#[test]
fn a_plate_that_trails_a_foot_easing_off_is_not_stuck() {
    let mut car = TestCar::at_full_throttle();
    for ms in 0..200 {
        let pedal = 1.0 - ms as f32 / 200.0;
        car.pedals(pedal, pedal);
        car.step();
        assert_eq!(car.status.dtc, 0);
    }
}

#[test]
fn a_nearly_locked_wheel_between_two_teeth_is_not_frozen() {
    let mut car = TestCar::braking();
    car.sensor[2] = Some(0.26);
    car.run(170);
    assert_eq!(car.status.dtc, 0);
    car.run(100);
    assert_eq!(car.status.dtc, dtc::WHEEL_RL);
}

/// Trail-braking on a wet lap: the wheel is slowest for a moment while the car slows at 11 m/s².
#[test]
fn a_healthy_wheel_that_repeats_itself_for_a_moment_is_not_frozen() {
    let mut car = TestCar::new(26.0, 3);
    car.run(500);
    car.driver.brake_bar = 30.0;
    car.acceleration = -11.0;
    car.sensor[3] = Some(25.4);
    for _ in 0..75 {
        car.step();
        assert_eq!(car.status.dtc, 0);
    }
}

#[test]
fn a_dead_front_sensor_does_not_release_its_brake() {
    for (dead, code) in [(0, dtc::WHEEL_FL), (1, dtc::WHEEL_FR)] {
        let mut car = TestCar::braking();
        let before = car.brakes.limit_bar[dead];
        car.sensor[dead] = Some(0.0);
        car.run(6);
        assert!(
            (car.brakes.limit_bar[dead] - before).abs() < 0.1,
            "the ceiling holds at first"
        );
        assert!(car.time_to_code(code) <= 100);
        car.run(50);
        assert_eq!((car.status.dtc, car.status.mode), (code, 1));
        let share = car.brakes.limit_bar[dead] / car.brakes.limit_bar[dead ^ 1];
        assert!(share > 0.6 && share < 0.8, "{share}");
    }
}

#[test]
fn at_the_rear_the_healthy_sensor_decides_for_both_wheels() {
    for (dead, code) in [(2, dtc::WHEEL_RL), (3, dtc::WHEEL_RR)] {
        let mut car = TestCar::braking();
        let before = car.brakes.limit_bar[dead];
        car.sensor[dead] = Some(0.0);
        assert!(car.time_to_code(code) <= 100);
        car.run(50);
        assert_eq!(car.brakes.limit_bar[2], car.brakes.limit_bar[3]);
        let share = car.brakes.limit_bar[dead] / before;
        assert!(share > 0.6 && share < 0.8, "{share}");
        car.rim[dead ^ 1] = 0.3;
        car.run(20);
        assert!(car.brakes.limit_bar[dead] < 0.5 * before);
    }
}

#[test]
fn a_frozen_front_sensor_is_found_and_its_caliper_opened_once() {
    let mut car = TestCar::braking();
    car.sensor[0] = Some(car.speed * 0.9);
    assert!(car.time_to_code(dtc::WHEEL_FL) <= 100);
    assert_eq!(
        car.brakes.limit_bar[0], 0.0,
        "the wheel may have locked unseen"
    );
    car.run(80);
    assert!(car.brakes.limit_bar[0] > 0.6 * car.brakes.limit_bar[1]);
}

#[test]
fn an_erratic_sensor_is_found() {
    let mut car = TestCar::new(50.0, 5);
    car.run(500);
    for n in 0..10 {
        car.sensor[3] = Some(if n % 2 == 0 { 57.0 } else { 45.0 });
        car.run(2);
    }
    assert!(car.time_to_code(dtc::WHEEL_RR) <= 80);
}

#[test]
fn a_locking_wheel_is_no_sensor_fault() {
    let mut car = TestCar::braking();
    car.rim[0] = 0.0;
    // What a standing 48-tooth ring reads: one tooth over the time since the last edge.
    let mut since_edge = 0.002;
    while car.speed > 10.0 {
        car.sensor[0] = Some((0.0445_f32 / since_edge).clamp(0.0125, 22.0));
        since_edge += 0.001;
        car.run(1);
    }
    assert_eq!(car.status.dtc & dtc::WHEEL_FL, 0);
}

#[test]
fn a_repaired_sensor_is_trusted_after_a_second_off_the_brakes() {
    let mut car = TestCar::new(40.0, 4);
    car.run(500);
    car.sensor[1] = Some(0.0);
    car.time_to_code(dtc::WHEEL_FR);
    car.sensor[1] = None;
    // A little brake keeps the reference from being compared.
    car.driver.brake_bar = 5.0;
    car.run(1500);
    assert_eq!(car.status.dtc, dtc::WHEEL_FR);
    car.driver.brake_bar = 0.0;
    // A real wheel's reading never repeats itself for long.
    for n in 0..100 {
        assert!(n > 90 || car.status.dtc == dtc::WHEEL_FR);
        car.rim[1] = if n % 2 == 0 { 1.0 } else { 1.001 };
        car.run(11);
    }
    assert_eq!(car.status.dtc, 0);
}

#[test]
fn two_blind_wheels_mean_plain_brakes_and_no_traction_control() {
    let mut car = TestCar::braking();
    assert_eq!(car.brakes.active, 0b1111);
    car.sensor[0] = Some(0.0);
    car.sensor[1] = Some(0.0);
    car.run(100);
    assert_eq!(car.brakes.active, 0);
    assert_eq!(
        (car.status.dtc, car.status.mode),
        (dtc::WHEEL_FL | dtc::WHEEL_FR, 1)
    );
}

#[test]
fn wheel_speed_frame_lost_means_plain_brakes_and_no_traction_control() {
    let mut car = TestCar::braking();
    car.unplugged.push(WheelSpeeds::ID);
    assert!(car.time_to_code(dtc::LOST_WHEEL_SPEEDS) <= 100);
    assert_eq!((car.brakes.active, car.status.mode), (0, 1));

    let mut car = TestCar::at_full_throttle();
    car.rim = [1.0, 1.0, 1.5, 1.5];
    car.run(100);
    assert!(car.torque().ign_cut > 0.3);
    car.unplugged.push(WheelSpeeds::ID);
    car.run(100);
    assert_eq!(car.torque().ign_cut, 0.0);
}

#[test]
fn without_the_imu_the_reference_follows_the_brake_pressure() {
    let mut car = TestCar::braking();
    car.unplugged.push(Imu::ID);
    assert!(car.time_to_code(dtc::LOST_IMU) <= 75);
    assert_eq!(car.status.mode, 1);
    // 20 bar make 6.6 m/s². The last accelerometer value said 18.
    let (speed, reference) = (car.speed, car.status.v_ref);
    car.driver.brake_bar = 20.0;
    car.acceleration = -6.6;
    car.run(300);
    let (lost, believed) = (speed - car.speed, reference - car.status.v_ref);
    assert!(
        (believed - lost).abs() < 1.5,
        "lost {lost} m/s, believed {believed}"
    );
}

#[test]
fn powertrain_frame_lost_caps_torque_and_holds_the_gear() {
    let mut car = TestCar::at_full_throttle();
    car.unplugged.push(Powertrain::ID);
    assert!(car.time_to_code(dtc::LOST_POWERTRAIN) <= 75);
    car.driver.paddle_up = true;
    car.run(100);
    assert_eq!(
        (car.torque().throttle, car.torque().gear, car.status.mode),
        (0.5, 4, 1)
    );
    // The rear wheels now stand for engine speed: 9100 rpm.
    car.speed = 9100.0 / EngineData::CALIBRATED.matching_rpm(1.0, 4);
    car.run(200);
    assert!(car.has_no_torque());
}

#[test]
fn without_engine_speed_an_open_clutch_gets_no_throttle() {
    let mut car = TestCar::new(0.0, 1);
    car.pedals(1.0, 1.0);
    car.unplugged.push(Powertrain::ID);
    car.run(100);
    assert!(car.torque.is_none(), "no gear was ever reported");
    car.unplugged.clear();
    car.run(300);
    car.unplugged.push(Powertrain::ID);
    car.run(100);
    assert_eq!((car.torque().throttle, car.torque().clutch), (0.0, 0.0));
}

#[test]
fn dash_frame_lost_is_reported_and_nothing_else() {
    let mut car = TestCar::at_full_throttle();
    car.unplugged.push(Dash::ID);
    assert!(car.time_to_code(dtc::LOST_DASH) <= 600);
    assert_eq!((car.status.mode, car.torque().ign_cut), (0, 0.0));
}

// ---- Reasons ------------------------------------------------------------------------------

#[test]
fn it_can_say_why_it_does_what_it_does() {
    let mut car = TestCar::at_full_throttle();
    let why = car.ecu.reasons();
    assert_eq!(
        (why.torque, why.speed),
        (Reason::PedalRules, Reason::FrontWheels)
    );
    assert_eq!(why.brake, [Reason::PedalDecides; 4]);

    car.pedals(0.0, 0.0);
    car.brake();
    car.rim[0] = 0.6;
    car.rim[2] = 0.95;
    car.run(300);
    let why = car.ecu.reasons();
    assert_eq!(why.brake[0], Reason::WheelTooSlow);
    assert_eq!(why.speed, Reason::Accelerometer);
    assert!((why.slip[0] + 0.4).abs() < 0.03 && why.limit_bar[0] < 10.0);
    assert!((why.car_speed - car.speed).abs() < 1.0);

    car.sensor[1] = Some(0.0);
    car.run(100);
    let why = car.ecu.reasons();
    assert_eq!(
        (why.sensor[1], why.brake[1]),
        (Reason::SensorDead, Reason::FollowsOtherFront)
    );
    car.sensor[0] = Some(0.0);
    car.run(100);
    assert_eq!(car.ecu.reasons().brake, [Reason::TooFewWheels; 4]);
}

// ---- Engine coding -------------------------------------------------------------------------

/// Third gear at 36 m/s: 6686 rpm for the calibrated engine and 5349 for the V8.
fn with_v8_on_board(coding: Option<EngineCoding>) -> TestCar {
    let mut car = TestCar::new(36.0, 3);
    car.powertrain.rpm *= 3.24 / 4.05;
    car.coding = coding;
    car.pedals(1.0, 1.0);
    car
}

#[test]
fn a_coded_engine_is_cut_at_its_own_limit() {
    let mut car = with_v8_on_board(Some(V8));
    car.run(1000);
    assert_eq!((car.status.dtc, car.torque().ign_cut), (0, 0.0));
    car.powertrain.rpm = 7200.0;
    car.run(20);
    assert!(car.has_no_torque());
}

#[test]
fn a_coded_engine_refuses_and_takes_downshifts_by_its_own_gearing() {
    // Second gear means 7056 rpm at 36.7 m/s and 7151 at 37.2, on either side of 7100.
    for (speed, gear) in [(36.7, 2), (37.2, 3)] {
        let mut car = with_v8_on_board(Some(V8));
        car.speed = speed;
        car.powertrain.rpm *= speed / 36.0;
        car.run(200);
        car.driver.paddle_down = true;
        car.run(200);
        assert_eq!(car.torque().gear, gear);
        assert_eq!(car.status.dtc & dtc::DOWNSHIFT_REFUSED != 0, gear == 3);
    }
}

/// One coding, then silence; and later one of another engine.
#[test]
fn a_coding_lasts_until_the_power_goes() {
    let mut car = with_v8_on_board(Some(V8));
    car.run(50);
    car.unplugged.push(EngineCoding::ID);
    car.run(3000);
    car.unplugged.clear();
    car.coding = Some(EngineCoding {
        rev_limit: 9000.0,
        ..V8
    });
    car.run(3000);
    assert_eq!((car.status.dtc, car.torque().ign_cut), (0, 0.0));
    car.powertrain.rpm = 7200.0;
    car.run(20);
    assert!(car.has_no_torque());
}

#[test]
fn an_unknown_engine_is_noticed_and_kept_at_low_speed() {
    let mut car = with_v8_on_board(None);
    assert!(car.time_to_code(dtc::WRONG_ENGINE) <= 300);
    assert_eq!((car.status.mode, car.torque().ign_cut), (1, 0.0));
    car.powertrain.rpm = 6500.0;
    car.run(20);
    assert!(car.has_no_torque());
}

/// After half a second at the right ratio it cannot be the wrong engine.
#[test]
fn an_engine_that_runs_ahead_later_on_means_a_slipping_clutch() {
    let mut car = TestCar::at_full_throttle();
    car.powertrain.rpm *= 1.1;
    assert!(car.time_to_code(dtc::CLUTCH_SLIPS) <= 300);
    car.run(1000);
    assert_eq!((car.status.dtc, car.status.mode), (dtc::CLUTCH_SLIPS, 0));
    assert_eq!(car.torque().ign_cut, 0.0);
}

#[test]
fn a_coding_that_comes_late_makes_the_car_whole() {
    let mut car = with_v8_on_board(None);
    car.time_to_code(dtc::WRONG_ENGINE);
    car.coding = Some(V8);
    car.run(200);
    car.powertrain.rpm = 6900.0;
    car.run(20);
    assert_eq!((car.status.dtc, car.torque().ign_cut), (0, 0.0));
}

#[test]
fn an_impossible_coding_is_reported_and_not_used() {
    let mut car = TestCar::at_full_throttle();
    car.coding = Some(EngineCoding {
        final_drive: 0.5,
        ..V8
    });
    car.run(200);
    assert_eq!((car.status.dtc, car.status.mode), (dtc::WRONG_ENGINE, 1));
    assert_eq!(car.torque().ign_cut, 0.0);
    car.powertrain.rpm = 8700.0;
    car.run(20);
    assert_eq!(car.torque().ign_cut, 0.0, "the calibration still holds");
}

// ---- Power-up ------------------------------------------------------------------------------

#[test]
fn powered_up_at_speed_it_knows_speed_and_gear_at_once() {
    let mut car = TestCar::new(69.0, 6);
    car.pedals(1.0, 1.0);
    car.run(11);
    assert!(
        (car.status.v_ref - 69.0).abs() < 0.2,
        "{}",
        car.status.v_ref
    );
    assert_eq!((car.torque().gear, car.torque().ign_cut), (6, 0.0));
}

#[test]
fn it_stays_silent_until_the_gearbox_reports_a_gear() {
    let mut car = TestCar::new(69.0, 0);
    car.run(200);
    assert!(car.torque.is_none());
}

#[test]
fn powered_up_on_the_brakes_it_frees_the_wheels_first() {
    let mut car = TestCar::new(50.0, 5);
    car.brake();
    car.rim = [0.01; 4];
    car.run(20);
    assert_eq!(
        car.brakes,
        BrakeCmd {
            limit_bar: [0.0; 4],
            active: 0b1111
        }
    );
    car.rim = [1.0; 4];
    car.run(90);
    assert!((car.status.v_ref - car.speed).abs() < 0.5);
    assert_eq!(car.brakes.active, 0b1111);
    car.rim = [0.9; 4];
    car.run(60);
    assert!(car.brakes.limit_bar[0] > 20.0, "ABS has taken over");
}

/// Valves stay open as long as the wheels need, but a wheel that never turns cannot hold them open for good.
#[test]
fn powered_up_on_a_slippery_road_it_waits_for_the_wheels() {
    let mut car = TestCar::new(50.0, 5);
    car.brake();
    car.acceleration = -1.0;
    for ms in 0..900 {
        let turning = (ms as f32 / 600.0).min(1.0);
        car.rim = [0.0, turning, turning, turning];
        car.step();
        assert!(ms < 10 || car.brakes.limit_bar == [0.0; 4]);
    }
    car.run(200);
    assert!(car.brakes.limit_bar[1] > 20.0);
}

#[test]
fn powered_up_at_speed_with_the_launch_button_held_it_keeps_the_clutch_closed() {
    for ms_before_first_frame in 0..10 {
        let mut car = TestCar::new(60.0, 6);
        car.driver.launch = true;
        car.pedals(1.0, 1.0);
        car.unplugged.push(WheelSpeeds::ID);
        car.run(ms_before_first_frame);
        car.unplugged.clear();
        car.run(200);
        assert_eq!(car.torque().clutch, 1.0);
    }
}
