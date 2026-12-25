//! The "Must hold" table of docs/SPEC.md section 3, one test per row, plus `place` and `drive_force`.

use crate::body::BUMP_STOP;
use crate::tyre::curve;
use crate::vector::{Vector, add, length};
use crate::{Car, CarParams, Controls, ENGINES, GRAVITY, Ground, Terrain};
use std::f64::consts::TAU;

const DT: f64 = 0.00025;
const ROLLING: f64 = 0.013;
const BEST_TEMPERATURE: f64 = 90.0;
const KMH_200: f64 = 200.0 / 3.6;

/// Height and slopes along x and y of a dry road.
struct Road<F: Fn(f64, f64) -> [f64; 3]>(F);

impl<F: Fn(f64, f64) -> [f64; 3]> Terrain for Road<F> {
    fn ground(&mut self, _wheel: usize, x: f64, y: f64) -> Ground {
        let [z, along, across] = (self.0)(x, y);
        let size = length([along, across, 1.0]);
        Ground {
            z,
            normal: [-along / size, -across / size, 1.0 / size],
            mu: 1.0,
            drag: ROLLING,
            surface: 0,
        }
    }
}

fn flat() -> impl Terrain {
    Road(|_, _| [0.0; 3])
}

fn placed(speed: f64, gear: usize) -> Car {
    let mut car = Car::new(CarParams::default());
    car.place(0.0, 0.0, 0.0, speed, gear, BEST_TEMPERATURE, &mut flat());
    car
}

/// Calipers that follow at once, so that a test can ask for a torque.
fn placed_with_instant_brakes(speed: f64, gear: usize) -> Car {
    let mut car = placed(speed, gear);
    car.params.brake_lag = [1e-9; 2];
    car
}

fn pressure_for(car: &Car, torque: [f64; 4]) -> [f64; 4] {
    std::array::from_fn(|i| torque[i] / car.params.brake_gain[i])
}

fn drag(params: &CarParams, speed: f64) -> f64 {
    0.6 * params.drag_area * speed * speed
}

fn downforce(params: &CarParams, speed: f64) -> f64 {
    0.6 * params.downforce_area.iter().sum::<f64>() * speed * speed
}

fn resistance(params: &CarParams, speed: f64) -> f64 {
    drag(params, speed) + ROLLING * (params.mass * GRAVITY + downforce(params, speed))
}

fn load(car: &Car) -> f64 {
    car.wheels.iter().map(|wheel| wheel.fz).sum()
}

#[track_caller]
fn assert_near(value: f64, expected: f64, tolerance: f64) {
    let error = value / expected - 1.0;
    assert!(
        error.abs() < tolerance,
        "{value} against {expected}: {:+.2} %",
        100.0 * error
    );
}

/// Repeatable numbers in 0..1.
struct Random(u64);

impl Random {
    fn next(&mut self) -> f64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 >> 11) as f64 / (1u64 << 53) as f64
    }

    fn controls(&mut self) -> Controls {
        let braking = self.next() > 0.6;
        let bar = if braking { 110.0 * self.next() } else { 0.0 };
        Controls {
            steer: self.next() - 0.5,
            throttle: self.next(),
            ign_cut: 0.0,
            clutch: self.next(),
            gear: 1 + (6.0 * self.next()) as usize,
            pressure: [bar, bar, 0.75 * bar, 0.75 * bar],
        }
    }
}

#[test]
fn place_settles_the_car_on_a_slope_and_forgets_its_past() {
    let (climb, bank) = (0.05, 0.08);
    let mut slope = Road(|x, y| [climb * x + bank * y, climb, bank]);
    let mut car = Car::new(CarParams::default());
    car.place(3.0, -2.0, 0.7, 30.0, 3, 80.0, &mut slope);
    let first = format!("{car:?}");

    let above = car.position[2] - (climb * 3.0 - bank * 2.0);
    let upright = 1.0 / length([climb, bank, 1.0]);
    assert_near(above * upright, car.params.cg_height, 1e-3);
    assert_near(length(car.velocity), 30.0, 1e-9);
    assert_near(car.engine_speed, 30.0 / 0.354 * 1.70 * 4.05, 1e-9);
    assert!(
        car.wheels
            .iter()
            .all(|w| w.tyre_temp == 80.0 && w.disc_temp == 400.0)
    );

    car.step(DT, &Controls::default(), &mut slope);
    for (i, wheel) in car.wheels.iter().enumerate() {
        assert_near(wheel.fz, car.params.static_load(i), 0.01);
        assert!(wheel.slip.abs() < 1e-3, "slip {}", wheel.slip);
    }

    let controls = Controls {
        steer: 0.1,
        throttle: 1.0,
        clutch: 1.0,
        gear: 4,
        ..Controls::default()
    };
    for _ in 0..4000 {
        car.step(DT, &controls, &mut slope);
    }
    car.place(3.0, -2.0, 0.7, 30.0, 3, 80.0, &mut slope);
    assert_eq!(format!("{car:?}"), first);
}

#[test]
fn drive_force_is_that_of_the_best_gear() {
    let params = CarParams::default();
    let at = |torque: f64, ratio: f64| torque * ratio * 4.05 * 0.92 / 0.354;
    assert_near(params.drive_force(0.0), at(485.0, 3.20), 1e-9);
    // 7000 rev/min in sixth, 8120 in fifth: fifth still pulls harder.
    let speed = 7000.0 * TAU / 60.0 / 4.05 * 0.354;
    assert_near(
        params.drive_force(speed),
        at(440.0 - 32.0 * 0.24, 1.16),
        1e-9,
    );
    let falling = (0..100)
        .map(f64::from)
        .all(|v| params.drive_force(v + 1.0) <= params.drive_force(v));
    assert!(falling);
}

#[test]
fn axle_loads_at_rest() {
    let mut car = placed(0.0, 0);
    // Dropped, so that the car has to find its ride height itself.
    car.position[2] += 0.01;
    for _ in 0..16_000 {
        car.step(DT, &Controls::default(), &mut flat());
    }
    let weight = car.params.mass * GRAVITY;
    assert_near(car.wheels[0].fz + car.wheels[1].fz, 0.45 * weight, 0.005);
    assert_near(car.wheels[2].fz + car.wheels[3].fz, 0.55 * weight, 0.005);
    assert_near(car.specific_force[2], GRAVITY, 0.005);
}

#[test]
fn coast_down() {
    let mut car = placed(50.5, 0);
    for _ in 0..2000 {
        car.step(DT, &Controls::default(), &mut flat());
    }
    let before = length(car.velocity);
    for _ in 0..4000 {
        car.step(DT, &Controls::default(), &mut flat());
    }
    let after = length(car.velocity);
    let p = &car.params;
    let spinning: f64 = (0..4)
        .map(|i| p.wheel_inertia[i] / p.radius[i].powi(2))
        .sum();
    let expected = resistance(p, 0.5 * (before + after)) / (p.mass + spinning);
    assert_near(before - after, expected, 0.03);
}

#[test]
fn top_speed() {
    let mut car = placed(74.0, 6);
    let flat_out = Controls {
        throttle: 1.0,
        clutch: 1.0,
        gear: 6,
        ..Controls::default()
    };
    for _ in 0..360_000 {
        car.step(DT, &flat_out, &mut flat());
    }
    let (mut slower, mut faster) = (40.0, 100.0);
    while faster - slower > 1e-6 {
        let speed = 0.5 * (slower + faster);
        if car.params.drive_force(speed) > resistance(&car.params, speed) {
            slower = speed;
        } else {
            faster = speed;
        }
    }
    assert_near(length(car.velocity), slower, 0.02);
}

#[test]
fn load_transfer_under_steady_braking() {
    let mut car = placed_with_instant_brakes(40.0, 0);
    let weight = car.params.mass * GRAVITY;
    let (mut effort, mut transferred, mut expected) = (0.0, 0.0, 0.0);
    for tick in 0..8000 {
        effort += 40.0 * DT * (1.0 + car.specific_force[0] / GRAVITY);
        let torque = weight * 0.34 * effort;
        let pressure = pressure_for(&car, [0.35, 0.35, 0.15, 0.15].map(|share| share * torque));
        car.step(
            DT,
            &Controls {
                pressure,
                ..Controls::default()
            },
            &mut flat(),
        );
        if tick >= 6000 {
            let p = &car.params;
            let speed = length(car.velocity);
            let on_front = car.wheels[0].fz + car.wheels[1].fz;
            transferred += on_front - 0.45 * weight - 0.6 * p.downforce_area[0] * speed * speed;
            let tyres = -p.mass * car.specific_force[0] - drag(p, speed);
            expected += tyres * p.cg_height / p.wheelbase;
        }
    }
    assert_near(-car.specific_force[0], GRAVITY, 0.01);
    assert_near(transferred, expected, 0.03);
}

/// Greatest lateral acceleration, g, over a slow steering ramp at held speed.
fn cornering_limit(speed: f64, gear: usize) -> f64 {
    const WINDOW: usize = 800;
    let mut car = placed(speed, gear);
    let mut controls = Controls {
        clutch: 1.0,
        gear,
        ..Controls::default()
    };
    let ramp = (0.010 * (30.0 / speed).powi(2)).max(0.0025);
    let mut recent = [0.0; WINDOW];
    let (mut sum, mut best, mut held) = (0.0, 0.0_f64, 0.0_f64);
    for tick in 0..240_000 {
        controls.steer += ramp * DT;
        let missing = speed - length(car.velocity);
        held = (held + 0.3 * DT * missing).clamp(0.0, 1.0);
        controls.throttle = (0.4 * missing + held).clamp(0.0, 1.0);
        car.step(DT, &controls, &mut flat());
        // Speed times yaw rate: an accelerometer would add the gravity it sees when the body rolls.
        let acceleration = length(car.velocity) * car.rates[2];
        sum += acceleration - recent[tick % WINDOW];
        recent[tick % WINDOW] = acceleration;
        best = best.max(sum / WINDOW as f64 / GRAVITY);
        if length(car.velocity) < 0.75 * speed || controls.steer > 0.35 {
            break;
        }
    }
    best
}

#[test]
fn peak_lateral_acceleration() {
    let slow = cornering_limit(30.0, 2);
    let fast = cornering_limit(65.0, 5);
    println!("{slow:.3} g at 30 m/s, {fast:.3} g at 65 m/s");
    assert!((1.45..1.75).contains(&slow), "{slow} g at 30 m/s");
    assert!((1.9..2.4).contains(&fast), "{fast} g at 65 m/s");
}

#[test]
fn tyre_force_stays_inside_the_friction_limit() {
    let mut car = placed(40.0, 3);
    let mut random = Random(12345);
    let mut controls = random.controls();
    for tick in 0..240_000 {
        if tick % 800 == 0 {
            controls = random.controls();
            if length(car.velocity) < 5.0 {
                controls = Controls {
                    throttle: 1.0,
                    gear: 1,
                    pressure: [0.0; 4],
                    ..controls
                };
            }
        }
        car.step(DT, &controls, &mut flat());
        for wheel in &car.wheels {
            let force = wheel.fx.hypot(wheel.fy);
            assert!(
                force <= wheel.f_max * (1.0 + 1e-12),
                "{force} N of {}",
                wheel.f_max
            );
        }
        let finite = car
            .position
            .iter()
            .chain(&car.rates)
            .all(|value| value.is_finite());
        assert!(finite, "tick {tick}: {car:?}");
    }
}

#[test]
fn mirrored_inputs_give_mirrored_motion() {
    let (mut car, mut mirrored) = (placed(35.0, 3), placed(35.0, 3));
    let mut random = Random(99);
    let mut controls = random.controls();
    for tick in 0..20_000 {
        if tick % 800 == 0 {
            controls = Controls {
                gear: 3,
                ..random.controls()
            };
            controls.pressure[0] *= 0.8;
        }
        car.step(DT, &controls, &mut flat());
        let [fl, fr, rl, rr] = controls.pressure;
        let steer = -controls.steer;
        let other = Controls {
            steer,
            pressure: [fr, fl, rr, rl],
            ..controls
        };
        mirrored.step(DT, &other, &mut flat());
    }
    assert!(
        car.rates[2].abs() > 1e-3 && car.position[1].abs() > 1.0,
        "drove straight"
    );
    let near = |a: f64, b: f64| assert!((a - b).abs() < 1e-9, "{a} against {b}");
    near(car.position[0], mirrored.position[0]);
    near(car.position[1], -mirrored.position[1]);
    near(car.position[2], mirrored.position[2]);
    near(car.rates[0], -mirrored.rates[0]);
    near(car.rates[1], mirrored.rates[1]);
    near(car.rates[2], -mirrored.rates[2]);
    for i in 0..4 {
        near(car.wheels[i].omega, mirrored.wheels[i ^ 1].omega);
        near(car.wheels[i].travel, mirrored.wheels[i ^ 1].travel);
    }
}

#[test]
fn engines_make_the_power_of_the_race_cars() {
    let known = [370.0, 440.0, 405.0, 430.0, 440.0, 430.0, 255.0];
    for (engine, known) in ENGINES.iter().zip(known) {
        let power = |rpm: u32| {
            let rpm = f64::from(rpm);
            engine.full_throttle_torque(rpm) * rpm * TAU / 60_000.0
        };
        let most = (1000..engine.redline as u32).map(power).fold(0.0, f64::max);
        assert_near(most, known, 0.01);
        let peak = engine.full_throttle_torque(engine.peak_torque_rpm);
        assert!(engine.torque.iter().all(|row| row[1] <= peak));
    }
}

/// The firmware's limiter closes 300 below the redline.
#[test]
fn every_engine_runs_out_of_revs_at_the_same_road_speed() {
    for engine in &ENGINES {
        assert_near(
            (engine.redline - 300.0) / engine.final_drive,
            9000.0 / 4.05,
            1e-3,
        );
    }
}

/// Torque in third gear, 0.15 s, 1.5 s and, with the foot off again, 1.7 s after full throttle; as a share of what the curve says.
#[test]
fn boost_comes_late_and_goes_quickly() {
    for (index, engine) in ENGINES.iter().enumerate().skip(1) {
        let mut car = Car::new(CarParams::with_engine(index));
        car.place(0.0, 0.0, 0.0, 35.0, 3, BEST_TEMPERATURE, &mut flat());
        let mut run = |seconds: f64, throttle: f64| {
            let controls = Controls {
                throttle,
                clutch: 1.0,
                gear: 3,
                ..Controls::default()
            };
            for _ in 0..(seconds / DT) as u32 {
                car.step(DT, &controls, &mut flat());
            }
            let rpm = car.engine_speed * 60.0 / TAU;
            (
                car.engine_torque / engine.full_throttle_torque(rpm),
                car.boost,
            )
        };
        let (early, _) = run(0.15, 1.0);
        let (late, full) = run(1.35, 1.0);
        let (_, after) = run(0.2, 0.0);
        assert_near(late, 1.0, 0.03);
        if engine.turbo.is_some() {
            assert!(early > 0.4 && early < 0.75, "{index}: {early}");
            assert!(after < 0.4 * full, "{index}: {after} of {full}");
        } else {
            assert!(early > 0.95, "{index}: {early}");
            assert_eq!(full, 0.0);
        }
    }
}

/// Mechanical energy on flat ground, J, without the engine.
fn energy(car: &Car) -> f64 {
    let p = &car.params;
    let motion = car.motion();
    let height = |point: Vector| add(car.position, motion.rotation.to_world(point))[2];
    let [x, y, z] = motion.velocity;
    let hubs_ahead: f64 = (0..4).map(|i| p.unsprung_mass[i] * p.hub(i)[0]).sum();
    let sprung_centre = [-hubs_ahead / p.sprung_mass(), 0.0, 0.0];

    let mut energy = 0.5 * p.mass * (x * x + y * y) + 0.5 * p.sprung_mass() * z * z;
    energy += (0..3)
        .map(|k| 0.5 * p.inertia[k] * car.rates[k].powi(2))
        .sum::<f64>();
    energy += p.sprung_mass() * GRAVITY * height(sprung_centre);
    for (axle, bar) in p.anti_roll_bar.iter().enumerate() {
        let twist = car.wheels[2 * axle].travel - car.wheels[2 * axle + 1].travel;
        energy += 0.5 * bar * twist * twist;
    }
    for (i, wheel) in car.wheels.iter().enumerate() {
        let hub_height = height(car.hub(i));
        let hub_weight = p.unsprung_mass[i] * GRAVITY;
        let squash = p.static_load(i) / p.tyre_stiffness[i] + p.radius[i] - hub_height;
        let past_stop = (wheel.travel - BUMP_STOP[0]).max(0.0);
        energy += 0.5 * p.unsprung_mass[i] * car.hub_velocity[i].powi(2)
            + 0.5 * p.wheel_inertia[i] * wheel.omega.powi(2)
            + hub_weight * hub_height
            + (p.static_load(i) - hub_weight) * wheel.travel
            + 0.5 * p.wheel_rate[i] * wheel.travel.powi(2)
            + 0.5 * BUMP_STOP[1] * past_stop.powi(2)
            + 0.5 * p.tyre_stiffness[i] * squash.max(0.0).powi(2)
            + carcass_energy(car, i);
    }
    energy
}

/// Work done on the way to the present carcass stretch along the static force curve.
fn carcass_energy(car: &Car, wheel: usize) -> f64 {
    const SLICES: usize = 20;
    let p = &car.params;
    let stretch = car.stretch[wheel];
    let size = stretch[0].hypot(stretch[1]);
    if size == 0.0 {
        return 0.0;
    }
    let width = size / SLICES as f64;
    let area: f64 = (0..SLICES)
        .map(|k| width * curve(p.tyre_shape, width * (k as f64 + 0.5)))
        .sum();
    let peak = p.peak_friction[wheel];
    let grip = car.wheels[wheel].f_max / peak[0].max(peak[1]);
    let work = |axis: usize| {
        let distance = p.relaxation[axis] * p.peak_slip[wheel][axis];
        peak[axis] * distance * (stretch[axis] / size).powi(2)
    };
    grip * area * (work(0) + work(1))
}

/// Largest rise of the energy above any earlier value over eight seconds, J.
fn energy_gained(mut car: Car, bar: f64) -> f64 {
    let controls = Controls {
        pressure: [bar; 4],
        ..Controls::default()
    };
    let (mut lowest, mut gained) = (energy(&car), 0.0_f64);
    for _ in 0..32_000 {
        car.step(DT, &controls, &mut flat());
        let now = energy(&car);
        lowest = lowest.min(now);
        gained = gained.max(now - lowest);
    }
    gained
}

#[test]
fn coasting_and_braking_never_add_energy() {
    let mut upset = placed(30.0, 0);
    upset.position[2] += 0.03;
    upset.velocity[1] = 3.0;
    upset.rates = [0.3, 0.2, 0.5];
    let mut sideways = placed(0.0, 0);
    sideways.velocity = [0.0, 10.0, 0.0];
    let runs = [
        ("coasting", placed(50.0, 0), 0.0),
        ("coasting after an upset", upset, 0.0),
        ("braking", placed(30.0, 0), 40.0),
        ("locked", placed(15.0, 0), 400.0),
        ("locked, sideways", sideways, 400.0),
    ];
    for (name, car, bar) in runs {
        let gained = energy_gained(car, bar);
        println!("{name}: {gained:.3} J");
        assert!(gained < 1.0, "{name}: {gained} J");
    }
}

/// Distance from 200 km/h to standstill, m.
fn stopping_distance(dt: f64, pressure: impl Fn(&Car) -> [f64; 4]) -> f64 {
    let mut car = placed_with_instant_brakes(KMH_200, 0);
    while car.velocity[0] > 0.05 {
        let pressure = pressure(&car);
        car.step(
            dt,
            &Controls {
                pressure,
                ..Controls::default()
            },
            &mut flat(),
        );
    }
    car.position[0]
}

/// Holds every wheel at the slip of peak grip, as no real ABS can.
fn ideal_slip(car: &Car) -> [f64; 4] {
    let p = &car.params;
    let torque = std::array::from_fn(|i| {
        let wheel = &car.wheels[i];
        let target = car.velocity[0] * (1.0 - p.peak_slip[i][0]) / p.radius[i];
        (60.0 * (wheel.omega - target) - wheel.fx * p.radius[i]).max(0.0)
    });
    pressure_for(car, torque)
}

fn locked(_: &Car) -> [f64; 4] {
    [2000.0; 4]
}

#[test]
fn halving_the_step_does_not_change_a_stop() {
    let distance = stopping_distance(DT, ideal_slip);
    assert_near(stopping_distance(0.5 * DT, ideal_slip), distance, 0.005);
    let distance = stopping_distance(DT, locked);
    assert_near(stopping_distance(0.5 * DT, locked), distance, 0.005);
}

#[test]
fn locked_wheels_stop_later() {
    let ideal = stopping_distance(DT, ideal_slip);
    let locked = stopping_distance(DT, locked);
    println!("{ideal:.1} m at ideal slip, {locked:.1} m locked");
    assert!(locked > 1.10 * ideal, "{locked} m against {ideal} m");
}

#[test]
fn crests_unload_and_dips_load_the_car() {
    const START: f64 = 100.0;
    const LENGTH: f64 = 300.0;
    const AMPLITUDE: f64 = 3.65;
    let rate = TAU / LENGTH;
    let mut hill = Road(|x: f64, _| {
        let phase = rate * (x - START).max(0.0);
        [
            AMPLITUDE * (1.0 - phase.cos()),
            AMPLITUDE * rate * phase.sin(),
            0.0,
        ]
    });
    let mut car = placed(50.0, 0);
    let curvature = AMPLITUDE * rate * rate;
    for (place, curvature) in [
        (START + 0.5 * LENGTH, -curvature),
        (START + LENGTH, curvature),
    ] {
        while car.position[0] < place {
            car.step(DT, &Controls::default(), &mut hill);
        }
        let speed = length(car.velocity);
        let level = car.params.mass * GRAVITY + downforce(&car.params, speed);
        let expected = car.params.mass * speed * speed * curvature;
        assert_near(load(&car) - level, expected, 0.05);
    }
}

/// What is left of `samples` after removing their best quadratic fit, largest value.
fn ripple(samples: &[f64]) -> f64 {
    // Legendre polynomials are close enough to orthogonal over this many samples.
    let polynomials: [fn(f64) -> f64; 3] = [|_| 1.0, |t| t, |t| 1.5 * t * t - 0.5];
    let count = samples.len() as f64;
    let at = |k: usize| (2 * k + 1) as f64 / count - 1.0;
    let mut rest = samples.to_vec();
    for (order, polynomial) in polynomials.iter().enumerate() {
        let product: f64 = rest
            .iter()
            .enumerate()
            .map(|(k, y)| y * polynomial(at(k)))
            .sum();
        let amount = product * (2 * order + 1) as f64 / count;
        for (k, y) in rest.iter_mut().enumerate() {
            *y -= amount * polynomial(at(k));
        }
    }
    rest.iter().fold(0.0, |largest, y| largest.max(y.abs()))
}

#[test]
fn slip_settles_after_a_brake_step() {
    for (speed, gear) in [(3.0, 0), (10.0, 0), (30.0, 0), (3.0, 1), (10.0, 1)] {
        let mut car = placed_with_instant_brakes(speed, gear);
        let p = &car.params;
        let half_peak =
            std::array::from_fn(|i| 0.5 * p.peak_friction[i][0] * p.static_load(i) * p.radius[i]);
        let pressure = pressure_for(&car, half_peak);
        let controls = Controls {
            clutch: 1.0,
            gear,
            pressure,
            ..Controls::default()
        };
        let mut slip = [Vec::new(), Vec::new()];
        for _ in 0..1000 {
            car.step(DT, &controls, &mut flat());
            slip[0].push(car.wheels[0].slip);
            slip[1].push(car.wheels[2].slip);
        }
        for (axle, slip) in ["front", "rear"].iter().zip(&slip) {
            let swing = slip.iter().fold(0.0_f64, |largest, s| largest.max(s.abs()));
            let left = ripple(&slip[600..]) / swing;
            println!("{speed} m/s, gear {gear}, {axle}: {:.2} %", 100.0 * left);
            assert!(left < 0.05, "{speed} m/s, gear {gear}, {axle}: {left}");
        }
    }
}

/// The same drive with a broken and with a healthy car.
fn compare(
    fault: impl Fn(&mut Car),
    speed: f64,
    gear: usize,
    controls: Controls,
    seconds: f64,
) -> [Car; 2] {
    let mut cars = [placed(speed, gear), placed(speed, gear)];
    fault(&mut cars[0]);
    for car in &mut cars {
        for _ in 0..(seconds / DT) as u32 {
            car.step(DT, &controls, &mut flat());
        }
    }
    cars
}

#[test]
fn a_dragging_caliper_heats_its_disc_without_pressure() {
    let [broken, _] = compare(
        |car| car.faults.drag[0] = 6.0,
        50.0,
        0,
        Controls::default(),
        1.0,
    );
    let [left, right] = [broken.wheels[0], broken.wheels[1]];
    assert_eq!(left.bar, 0.0);
    let hotter = left.disc_temp - right.disc_temp;
    assert!((4.0..10.0).contains(&hotter), "{hotter}");
}

#[test]
fn a_soft_tyre_turns_faster_than_its_partner() {
    let [broken, _] = compare(
        |car| car.faults.puncture[0] = 0.5,
        50.0,
        0,
        Controls::default(),
        2.0,
    );
    let faster = broken.wheels[0].omega / broken.wheels[1].omega - 1.0;
    assert!((0.006..0.0085).contains(&faster), "{faster}");
}

const PULL: Controls = Controls {
    steer: 0.0,
    throttle: 1.0,
    ign_cut: 0.0,
    clutch: 1.0,
    gear: 3,
    pressure: [0.0; 4],
};

#[test]
fn a_dead_cylinder_costs_a_sixth_of_the_torque() {
    let mut cars = [placed(25.0, 3), placed(25.0, 3)];
    cars[0].faults.cylinder = 1.0;
    let mean = cars.map(|mut car| {
        let mut sum = 0.0;
        for step in 0..12_000 {
            car.step(DT, &PULL, &mut flat());
            sum += if step >= 4000 { car.engine_torque } else { 0.0 };
        }
        sum
    });
    let left = mean[0] / mean[1];
    assert!((0.79..0.84).contains(&left), "{left}");
}

#[test]
fn a_worn_clutch_lets_the_engine_run_ahead() {
    let ahead = compare(|car| car.faults.clutch = 0.55, 25.0, 3, PULL, 0.5).map(|car| {
        let wheels = 0.5 * (car.wheels[2].omega + car.wheels[3].omega);
        car.engine_speed / (wheels * car.params.gear_ratios[2] * car.params.engine.final_drive)
            - 1.0
    });
    assert!(ahead[0] > 0.05, "{ahead:?}");
    assert!(ahead[1].abs() < 0.001, "{ahead:?}");
}
