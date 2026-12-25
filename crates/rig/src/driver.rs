//! The driver: sees where the car really is, like a person looking out of the window, but has human hands and feet.

use crate::actuators::master_bar;
use crate::coding::rev_limit;
use crate::grip::{self, GRAVITY};
use crate::pose::Pose;
use crate::sensors::{Inputs, rpm};
use crate::tables::Params;
use crate::world::{Aim, World, wrap};
use std::f64::consts::{FRAC_PI_2, TAU};
use track::Limits;
use vehicle::{Car, ENGINES};

const TICK: f64 = 0.001;

/// Steering: lag of the hands, s, and their greatest speed at the road wheels, rad/s.
const HAND_LAG: f64 = 0.060;
const HAND_SPEED: f64 = 1.3;
/// The driver judges the car by where it will be this much later, s: the lag of hands and tyres together.
const PREVIEW: f64 = 0.13;
/// How quickly the driver closes a gap to the line, rad/s, as a critically damped spring would.
const EAGERNESS: f64 = 2.6;
/// Formulas that divide by speed use at least this, m/s.
const WALKING: f64 = 5.0;
/// From here on steering is all about slip angles, m/s.
const DRIVING: f64 = 15.0;
/// Share of the front tyres' grip the driver steers for. Beyond the peak more steering turns the car less.
const FRONT_TYRE_USE: f64 = 0.97;
/// Slip angle for a correction that takes all the grip there is, relative to the angle of peak grip.
const CORRECTION: f64 = 0.7;

/// Pedals follow the speed limit this far ahead, s.
const FOOT_LAG: f64 = 0.12;
/// Above the target by this much the driver brakes, m/s.
const TOLERANCE: f64 = 0.4;
/// ... and stays on the brakes until the car is this much below it, easing off.
const EASED: f64 = 0.3;
/// A look this far ahead, s, tells whether the car is about to run wide: by more than this, m, while cornering harder than this,
/// m/s². The driver then wants to be slower by so much per metre, 1/s, up to a limit, m/s.
const WIDE_PREVIEW: f64 = 0.55;
const WIDE: f64 = 0.45;
const BENDING: f64 = 4.0;
const WIDE_GAIN: f64 = 6.0;
const MOST_LIFT: f64 = 6.0;
/// Pedal travel per second, throttle and brake: stamped on, fed in, and let go.
const STAMP: [f64; 2] = [25.0, 25.0];
const FEED: [f64; 2] = [4.0, 7.0];
const LIFT: f64 = 40.0;
/// Share of the grip a driver with light feet dares to use.
const FEEL: f64 = 0.9;
/// Speed of such a driver, against one who leaves slip to the firmware.
const CARE: f64 = 0.93;
/// Most brake at the limit of cornering, relative to what the tyres have left, and how much more on a straight.
const TRAIL_BRAKING: f64 = 0.8;
const STAMPED: f64 = 5.0;
/// Grip felt with warm tyres, against the plan, and how much slower the driver goes when there is less.
const WARM: f64 = 1.1;
const CAUTION: f64 = 1.5;
const LEAST_CONFIDENCE: f64 = 0.7;
/// Bumps shorter than this do not count as a crest, s.
const SEAT_LAG: f64 = 0.05;
/// Light feet ease off to this share of the pedal when a front wheel slips more than this.
const UNLOCK: f64 = 0.4;
const LOCKING: f64 = -0.3;

/// Sideslip at which the driver comes off the brakes, rad: rear tyres that slow the car cannot hold its tail as well.
const TAIL_OUT: f64 = 0.10;
/// Sideslip at which any driver lifts, rad: the car is spinning and power would only push it round.
const SIDEWAYS: f64 = 0.35;

const LAUNCH_AT: f64 = 2.0;
/// Pulling away after a rescue or a spin: throttle until this speed, m/s.
const GENTLE_THROTTLE: f64 = 0.4;
const GENTLE_UNTIL: f64 = 15.0;
const OFF_ROAD_BRAKE: f64 = 0.5;

/// With a braking point this close ahead, s, the driver holds the gear up to the limiter.
const BRAKING_SOON: f64 = 0.5;
/// No first gear above this, m/s.
const FIRST_GEAR: f64 = 8.0;
/// A pull on a paddle, and the shortest time from one pull to the next, ms.
const PULL: u32 = 80;
const BETWEEN_PULLS: u32 = 220;

/// Upshift for each of `ENGINES`, rev/min. The gears are so close that every one of them is quickest when it is held until just
/// before the limiter cuts, 200 below the limit; the driver is 100 earlier. The flat-six could be held longer too, for 0.1 s a lap,
/// but every lap time and every requirement of its firmware was measured like this.
const UPSHIFT_RPM: [f64; ENGINES.len()] = [8300.0, 7400.0, 6900.0, 7900.0, 6900.0, 6400.0, 6200.0];

/// Engine speeds at which the driver changes gear, rev/min.
pub struct Shifts {
    up: f64,
    /// Before a braking point.
    held: f64,
    /// The next gear must turn above this at the present road speed, or the wheels are merely spinning.
    road: f64,
    /// The lower gear must turn below this.
    pub down: f64,
}

impl Shifts {
    pub fn new(p: &Params) -> Self {
        let engine = p.engine as usize;
        let limit = rev_limit(&ENGINES[engine]);
        Self {
            up: UPSHIFT_RPM[engine],
            held: limit - 200.0,
            road: limit * 40.0 / 90.0,
            down: limit * 76.0 / 90.0,
        }
    }
}

pub struct Driver {
    steer: f64,
    /// Where the hands are going, before the limit on their speed.
    intent: f64,
    throttle: f64,
    brake: f64,
    /// Paddle being pulled, up or down, and time since the pull began, ms.
    paddles: [bool; 2],
    since_pull: u32,
    /// Integral part of the speed control on the pad.
    holding: f64,
    standing_start: bool,
    pub gentle: bool,
    pub target_speed: f64,
    braking_soon: bool,
    /// Distance from the line, left positive.
    pub line_error: f64,
    /// Curvature of the line just ahead.
    bend: f64,
    /// How heavy the car feels, against the same speed on a flat road: less over a crest.
    heaviness: f64,
    /// Grip of the tyres against what the plan counts on, as felt over the last second.
    warmth: f64,
    hint: usize,
    /// The car's grip and engine as the driver knows them.
    limits: Limits,
    shifts: Shifts,
}

/// Engine speed in this gear at this road speed.
pub fn rpm_in(car: &Car, gear: usize, speed: f64) -> f64 {
    let p = &car.params;
    speed / p.radius[2] * p.gear_ratios[gear - 1] * p.engine.final_drive * 60.0 / TAU
}

/// `now` moved towards `goal` by at most `step`.
fn towards(now: f64, goal: f64, step: f64) -> f64 {
    now + (goal - now).clamp(-step, step)
}

/// A foot moves a pedal: down at `push` per second, up as fast as it can.
fn press(now: f64, goal: f64, push: f64) -> f64 {
    let speed = if goal > now { push } else { LIFT };
    towards(now, goal, speed * TICK)
}

/// Throttle and brake that use up what the tyres have left beside `cornering`, a share of their grip. Above 1 the pedal cannot
/// reach it.
fn pedals_at_the_limit(car: &Car, speed: f64, cornering: f64) -> [f64; 2] {
    // However tight the bend, a car that is too fast has to be slowed down.
    let room = (1.0 - cornering * cornering).max(0.2).sqrt();
    let [fl, fr, rl, rr] = car.wheels.map(|wheel| wheel.f_max);
    let full_throttle = car.params.drive_force(speed);
    let full_brake = 2.0 * car.params.brake_gain[0] * master_bar(1.0) / car.params.radius[0];
    [
        room * (rl + rr) / full_throttle,
        room * (fl + fr) / full_brake,
    ]
}

impl Driver {
    /// `kappa` is the bend the car is already in.
    pub fn new(params: &Params, car: &Car, kappa: f64) -> Self {
        let mut driver = Self {
            steer: 0.0,
            intent: 0.0,
            throttle: 0.0,
            brake: 0.0,
            paddles: [false; 2],
            since_pull: BETWEEN_PULLS,
            holding: 0.0,
            standing_start: params.start_speed == 0.0,
            gentle: false,
            target_speed: params.start_speed,
            braking_soon: false,
            line_error: 0.0,
            bend: kappa,
            heaviness: 1.0,
            warmth: 1.0,
            hint: usize::MAX,
            limits: grip::limits(&car.params, params.grip),
            shifts: Shifts::new(params),
        };
        driver.steer =
            driver.front_slip(car, params.start_speed, kappa) + car.params.wheelbase * kappa;
        driver.intent = driver.steer;
        driver
    }

    pub fn step(&mut self, now: f64, p: &Params, car: &Car, pose: &Pose, world: &World) -> Inputs {
        let place = pose.place;
        self.feel_grip(car, pose);
        self.line_error = place.n - world.aim(place.s, p.drv_lane).n;
        let own = |input: f64, model: f64| if input.is_nan() { model } else { input };

        let wish = if p.in_steer.is_nan() {
            self.steering(p, car, pose, world)
        } else {
            p.in_steer * car.params.full_lock
        };
        self.turn_wheel(wish, car.params.full_lock);

        let on_pad = world.limit(place.s).is_none();
        let armed = self.standing_start && !on_pad && now < LAUNCH_AT;
        if on_pad {
            self.hold_speed(p, pose);
        } else if armed {
            self.throttle = 1.0;
        } else {
            self.drive(p, car, pose, world);
        }

        let brake = own(p.in_brake, self.brake);
        self.shift(car, pose, brake);
        Inputs {
            steer: self.steer,
            throttle: own(p.in_throttle, self.throttle),
            brake,
            master_bar: master_bar(brake),
            up: own(p.in_up, self.paddles[0].into()) > 0.5,
            down: own(p.in_down, self.paddles[1].into()) > 0.5,
            launch: own(p.in_launch, armed.into()) > 0.5,
        }
    }

    /// What the seat of the pants says.
    fn feel_grip(&mut self, car: &Car, pose: &Pose) {
        let downforce = self.limits.downforce * pose.speed.powi(2) / self.limits.mass;
        let now = (car.specific_force[2] + downforce) / (GRAVITY + downforce);
        self.heaviness += TICK / SEAT_LAG * (now - self.heaviness);
        let planned = self.heaviness * grip::cornering(&self.limits, pose.speed) * self.limits.mass;
        let grip = car.wheels.iter().map(|wheel| wheel.f_max).sum::<f64>() / planned;
        self.warmth += TICK * (grip - self.warmth);
    }

    fn turn_wheel(&mut self, wish: f64, full_lock: f64) {
        let wish = wish.clamp(-full_lock, full_lock);
        self.intent += TICK / HAND_LAG * (wish - self.intent);
        self.steer = towards(self.steer, self.intent, HAND_SPEED * TICK);
    }

    /// Points the front wheels where the front axle is going, plus the slip angle that bends the path as needed. That is
    /// opposite lock in a slide without any special case.
    fn steering(&mut self, p: &Params, car: &Car, pose: &Pose, world: &World) -> f64 {
        let v = pose.speed.max(WALKING);
        let drift = pose.speed / v * pose.beta;
        let ahead = (1.0 - car.params.front_weight) * car.params.wheelbase;
        let axle_course = drift + ahead * pose.yaw_rate / v;

        let (seen, off_line) = self.look_ahead(p, pose, world, PREVIEW);
        self.bend = seen.kappa;
        let course = pose.course + pose.yaw_rate * PREVIEW;
        let correction =
            -(EAGERNESS / v).powi(2) * off_line - 2.0 * EAGERNESS / v * wrap(course - seen.heading);
        // Close to the limit the tyre curve is so flat that reading it backwards would turn a small correction into a jerk.
        let peak = car.params.peak_slip[0][1];
        let slip = self.front_slip(car, v, seen.kappa)
            + CORRECTION * peak * self.share_of_grip(v, correction);
        let at_speed = axle_course + slip.clamp(-peak, peak);
        // At walking pace tyres hardly slip, and the angle follows from the geometry alone.
        let walking = car.params.wheelbase * (seen.kappa + correction);
        let share = ((v - WALKING) / (DRIVING - WALKING)).min(1.0);
        walking + share * (at_speed - walking)
    }

    /// Lateral acceleration on a path that bends by `kappa`, relative to the most there is.
    fn share_of_grip(&self, speed: f64, kappa: f64) -> f64 {
        speed * speed * kappa / (self.heaviness * grip::cornering(&self.limits, speed))
    }

    /// The driver's line where the car will be after `time`, and how far left of it that is.
    fn look_ahead(&mut self, p: &Params, pose: &Pose, world: &World, time: f64) -> (Aim, f64) {
        let course = pose.course + 0.5 * pose.yaw_rate * time;
        let distance = pose.speed * time;
        let [x, y] = [
            pose.position[0] + distance * course.cos(),
            pose.position[1] + distance * course.sin(),
        ];
        let place = world.locate(x, y, &mut self.hint);
        let aim = world.aim(place.s, p.drv_lane);
        let off_line = place.n - aim.n;
        (aim, off_line)
    }

    /// Slip angle at which the front tyres bend the path by `kappa`: the tyre curve read backwards.
    fn front_slip(&self, car: &Car, speed: f64, kappa: f64) -> f64 {
        let need = self.share_of_grip(speed, kappa);
        let need = need.clamp(-FRONT_TYRE_USE, FRONT_TYRE_USE);
        let shape = car.params.tyre_shape;
        car.params.peak_slip[0][1] * (need.asin() / shape).tan() / (FRAC_PI_2 / shape).tan()
    }

    fn drive(&mut self, p: &Params, car: &Car, pose: &Pose, world: &World) {
        let v = pose.speed;
        let heavy = p.drv_heavy == 1.0;
        let limit = world.limit(pose.place.s + v * FOOT_LAG).unwrap_or(v);
        let confidence = (1.0 - CAUTION * (WARM - self.warmth)).clamp(LEAST_CONFIDENCE, 1.0);
        let nerve = p.drv_push * confidence * if heavy { 1.0 } else { CARE };
        self.target_speed = nerve * limit;
        let soon = world.limit(pose.place.s + v * BRAKING_SOON);
        self.braking_soon = soon.is_some_and(|limit| nerve * limit < v);
        if pose.off_road || pose.wrong_way {
            (self.throttle, self.brake) = (0.0, OFF_ROAD_BRAKE);
            self.gentle = true;
            return;
        }
        let spare = self.target_speed - v;
        let spare_for_throttle = spare - self.wide(p, pose, world);
        let slides = |angle: f64| v > WALKING && pose.beta.abs() > angle;
        let braking =
            !slides(TAIL_OUT) && spare < if self.brake > 0.0 { EASED } else { -TOLERANCE };
        // In between the foot stays where it is: a driver lifts or does not, but never flutters.
        let enough = if self.throttle > 0.0 { 0.0 } else { TOLERANCE };
        let pushing = !braking && !slides(SIDEWAYS) && spare_for_throttle > enough;

        let [most_throttle, wanted_brake] = self.pedals(car, v, heavy);
        let throttle = if pushing { most_throttle } else { 0.0 };
        let brake = if braking { wanted_brake } else { 0.0 };
        let push = if heavy { STAMP } else { FEED };
        self.throttle = press(self.throttle, throttle, push[0]);
        self.brake = press(self.brake, brake, push[1]);
    }

    /// How far down the pedals would go now, throttle to gain speed or brake to lose it.
    fn pedals(&mut self, car: &Car, v: f64, heavy: bool) -> [f64; 2] {
        // What the bend will take once the car is slow enough for it.
        let cornering = self.share_of_grip(v.min(self.target_speed), self.bend);
        let cornering = cornering.abs().min(1.0);
        let [throttle, brake] = pedals_at_the_limit(car, v, cornering);
        // The further the car is above the target, the harder the foot.
        let urgency = (1.0 + v - self.target_speed).max(0.0);
        let [throttle, brake] = if heavy {
            // Leaves the driven wheels to the firmware, and on a straight the braked ones too.
            let hardest = TRAIL_BRAKING + STAMPED * (1.0 - cornering).powi(4);
            [1.0, brake * urgency.min(hardest)]
        } else {
            let locked = car.wheels[..2].iter().any(|wheel| wheel.slip < LOCKING);
            let ease = if locked { UNLOCK } else { 1.0 };
            [FEEL * throttle, FEEL * brake * urgency.min(1.0) * ease]
        };
        self.gentle &= v < GENTLE_UNTIL;
        let most_throttle = if self.gentle { GENTLE_THROTTLE } else { 1.0 };
        [throttle.min(most_throttle), brake.min(1.0)]
    }

    /// Speed to take off because the car is about to leave the line on the outside of the bend.
    fn wide(&mut self, p: &Params, pose: &Pose, world: &World) -> f64 {
        let (aim, off_line) = self.look_ahead(p, pose, world, WIDE_PREVIEW);
        let outside = -off_line * aim.kappa.signum();
        let cornering = (pose.yaw_rate * pose.speed).abs() > BENDING;
        if cornering && outside > WIDE {
            (WIDE_GAIN * (outside - WIDE)).min(MOST_LIFT)
        } else {
            0.0
        }
    }

    /// On the pad: keeps the start speed until the host takes a pedal.
    fn hold_speed(&mut self, p: &Params, pose: &Pose) {
        self.brake = 0.0;
        if self.standing_start || !p.in_throttle.is_nan() || !p.in_brake.is_nan() {
            self.throttle = 0.0;
            return;
        }
        let missing = self.target_speed - pose.speed;
        self.holding = (self.holding + missing * TICK).clamp(0.0, 1.0);
        self.throttle = (missing + self.holding).clamp(0.0, 1.0);
    }

    fn shift(&mut self, car: &Car, pose: &Pose, brake: f64) {
        self.since_pull += 1;
        if self.since_pull >= PULL {
            self.paddles = [false; 2];
        }
        if self.since_pull < BETWEEN_PULLS || car.gear == 0 {
            return;
        }
        let gear = car.gear;
        let highest = car.params.gear_ratios.len();
        let enough = if self.braking_soon {
            self.shifts.held
        } else {
            self.shifts.up
        };
        let up = gear < highest
            && brake == 0.0
            && rpm(car) > enough
            && rpm_in(car, gear + 1, pose.speed) > self.shifts.road;
        let down = (gear > 2 || gear == 2 && pose.speed < FIRST_GEAR)
            && rpm_in(car, gear - 1, pose.speed) < self.shifts.down;
        if up || down {
            self.paddles = [up, down && !up];
            self.since_pull = 0;
        }
    }
}
