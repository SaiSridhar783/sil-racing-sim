// Written by scripts/names.ts. Do not edit.
/** Hash of crates/ecu/src/reasons.rs. A firmware built from another version of it has another table. */
export const REASONS_LAYOUT = 0xe7b127ed;
export const REASONS_BYTES = 132;
/** Index = the byte in the table. */
export const REASON = [
  "Nothing",
  "PedalDecides",
  "WheelTooSlow",
  "GripToSpare",
  "OtherRearDecides",
  "HoldsForDoubt",
  "OpensAfterFreeze",
  "FollowsOtherFront",
  "BlindRear",
  "TooSlowForAbs",
  "AbsOff",
  "TooFewWheels",
  "PowerUpRelease",
  "SensorInDoubt",
  "SensorDead",
  "SensorErratic",
  "SensorFrozen",
  "PedalRules",
  "WheelsSpin",
  "RevLimit",
  "Upshift",
  "IntakeFilling",
  "EngineFastEnough",
  "LaunchHold",
  "LaunchCalledOff",
  "PedalsLost",
  "PedalsDisagree",
  "ThrottleJammed",
  "EngineUnseen",
  "IntakeStillFull",
  "NoGearYet",
  "AntiStall",
  "ClutchDropped",
  "LaunchBlind",
  "LaunchSlips",
  "ShiftsDown",
  "WouldOverRev",
  "GearboxSilent",
  "FastestWheel",
  "FrontWheels",
  "Accelerometer",
  "BrakePressure",
  "WheelRolls",
  "StartsAgain",
  "Standing"
] as const;
/** From byte 4 on, one byte each. */
export const DECISIONS = ["brake_fl","brake_fr","brake_rl","brake_rr","sensor_fl","sensor_fr","sensor_rl","sensor_rr","torque","clutch","gear","speed"] as const;
/** After them, four bytes each. */
export const BELIEFS = [
  "car_speed",
  "wheel_speed_fl",
  "wheel_speed_fr",
  "wheel_speed_rl",
  "wheel_speed_rr",
  "slip_fl",
  "slip_fr",
  "slip_rl",
  "slip_rr",
  "slip_target",
  "caliper_bar_fl",
  "caliper_bar_fr",
  "caliper_bar_rl",
  "caliper_bar_rr",
  "limit_bar_fl",
  "limit_bar_fr",
  "limit_bar_rl",
  "limit_bar_rr",
  "road_n_fl",
  "road_n_fr",
  "road_n_rl",
  "road_n_rr",
  "rpm",
  "rev_limit",
  "asked_rpm",
  "engine_nm",
  "ignition_cut",
  "plate",
  "traction_dial"
] as const;
export type ReasonName = (typeof REASON)[number];
export type Decision = (typeof DECISIONS)[number];
export type Belief = (typeof BELIEFS)[number];
/** Where in crates/ecu/src each of them is decided. */
export const DECIDED_AT: Readonly<Record<Exclude<ReasonName, "Nothing">, { file: string; line: number; from: number; code: string }>> = {
  "PedalDecides": {
    "file": "abs.rs",
    "line": 81,
    "from": 77,
    "code": "for i in 0..4 {\n    self.channels[i].command(request[i], line[i], allowed);\n    if !self.channels[i].active {\n        self.why[i] = if allowed {\n            Reason::PedalDecides\n        } else if dial == 0 {\n            Reason::AbsOff"
  },
  "WheelTooSlow": {
    "file": "abs.rs",
    "line": 55,
    "from": 51,
    "code": "let own_rate = wheels.rate[i] - (1.0 - target) * motion.acceleration;\nlet error = wheels.speed[i] - (1.0 - target) * motion.rolling[i];\nrequest[i] = channel.slip_law(braked_with + own_rate / axle.braking_per_bar, error);\nself.why[i] = if error < 0.0 {\n    Reason::WheelTooSlow\n} else {\n    Reason::GripToSpare"
  },
  "GripToSpare": {
    "file": "abs.rs",
    "line": 57,
    "from": 53,
    "code": "    request[i] = channel.slip_law(braked_with + own_rate / axle.braking_per_bar, error);\n    self.why[i] = if error < 0.0 {\n        Reason::WheelTooSlow\n    } else {\n        Reason::GripToSpare\n    };\n} else {"
  },
  "OtherRearDecides": {
    "file": "abs.rs",
    "line": 71,
    "from": 67,
    "code": "let rear = request[2].min(request[3]) * share;\nif share < 1.0 {\n    self.why[2..].fill(Reason::BlindRear);\n} else {\n    self.why[2 + usize::from(request[2] < request[3])] = Reason::OtherRearDecides;\n}\nrequest[2] = rear;"
  },
  "HoldsForDoubt": {
    "file": "abs.rs",
    "line": 98,
    "from": 94,
    "code": "fn blind_request(&self, wheel: usize, trust: Trust) -> (f32, Reason) {\n    let front = wheel < 2;\n    match trust {\n        Trust::Good | Trust::Doubtful => {\n            (self.channels[wheel].ceiling_bar(), Reason::HoldsForDoubt)\n        }\n        Trust::FaultyMaybeLocked if front => (0.0, Reason::OpensAfterFreeze),"
  },
  "OpensAfterFreeze": {
    "file": "abs.rs",
    "line": 100,
    "from": 96,
    "code": "match trust {\n    Trust::Good | Trust::Doubtful => {\n        (self.channels[wheel].ceiling_bar(), Reason::HoldsForDoubt)\n    }\n    Trust::FaultyMaybeLocked if front => (0.0, Reason::OpensAfterFreeze),\n    _ if front => (\n        cal::BLIND_SHARE * self.channels[wheel ^ 1].caliper_bar,"
  },
  "FollowsOtherFront": {
    "file": "abs.rs",
    "line": 103,
    "from": 99,
    "code": "}\nTrust::FaultyMaybeLocked if front => (0.0, Reason::OpensAfterFreeze),\n_ if front => (\n    cal::BLIND_SHARE * self.channels[wheel ^ 1].caliper_bar,\n    Reason::FollowsOtherFront,\n),\n_ => (f32::INFINITY, Reason::Nothing),"
  },
  "BlindRear": {
    "file": "abs.rs",
    "line": 69,
    "from": 65,
    "code": "// One pressure for both rear wheels keeps the car straight.\nlet share = blind_rear_share(wheels, motion.lateral);\nlet rear = request[2].min(request[3]) * share;\nif share < 1.0 {\n    self.why[2..].fill(Reason::BlindRear);\n} else {\n    self.why[2 + usize::from(request[2] < request[3])] = Reason::OtherRearDecides;"
  },
  "TooSlowForAbs": {
    "file": "abs.rs",
    "line": 85,
    "from": 81,
    "code": "        Reason::PedalDecides\n    } else if dial == 0 {\n        Reason::AbsOff\n    } else {\n        Reason::TooSlowForAbs\n    };\n}"
  },
  "AbsOff": {
    "file": "abs.rs",
    "line": 83,
    "from": 79,
    "code": "if !self.channels[i].active {\n    self.why[i] = if allowed {\n        Reason::PedalDecides\n    } else if dial == 0 {\n        Reason::AbsOff\n    } else {\n        Reason::TooSlowForAbs"
  },
  "TooFewWheels": {
    "file": "lib.rs",
    "line": 304,
    "from": 300,
    "code": "    rolling: core::array::from_fn(|i| signals.turn.rolling_speed(i, speed)),\n};\nlet brakes = self.abs.update(dial, brake_bar, &motion, &self.wheels);\nif !possible {\n    self.abs.why = [Reason::TooFewWheels; 4];\n}\nbrakes"
  },
  "PowerUpRelease": {
    "file": "abs.rs",
    "line": 117,
    "from": 113,
    "code": "        channel.road_bar = channel.caliper_bar;\n        channel.active = true;\n        channel.limit_bar = 0.0;\n    }\n    self.why = [Reason::PowerUpRelease; 4];\n    self.brake_cmd()\n}"
  },
  "SensorInDoubt": {
    "file": "diagnosis.rs",
    "line": 309,
    "from": 305,
    "code": "} else {\n    self.recover(implied, car, elapsed_ms);\n    if !self.faulty {\n        self.why = if self.impossible {\n            Reason::SensorInDoubt\n        } else {\n            Reason::Nothing"
  },
  "SensorDead": {
    "file": "diagnosis.rs",
    "line": 299,
    "from": 295,
    "code": "if dead || erratic || frozen {\n    self.faulty = true;\n    self.plausible_ms = 0;\n    self.why = if dead {\n        Reason::SensorDead\n    } else if frozen {\n        Reason::SensorFrozen"
  },
  "SensorErratic": {
    "file": "diagnosis.rs",
    "line": 303,
    "from": 299,
    "code": "        Reason::SensorDead\n    } else if frozen {\n        Reason::SensorFrozen\n    } else {\n        Reason::SensorErratic\n    };\n} else {"
  },
  "SensorFrozen": {
    "file": "diagnosis.rs",
    "line": 301,
    "from": 297,
    "code": "self.plausible_ms = 0;\nself.why = if dead {\n    Reason::SensorDead\n} else if frozen {\n    Reason::SensorFrozen\n} else {\n    Reason::SensorErratic"
  },
  "PedalRules": {
    "file": "torque.rs",
    "line": 59,
    "from": 55,
    "code": "        Reason::IntakeStillFull\n    } else if lowest.ignition_cut > 0.0 || lowest.plate < demand {\n        lowest.why\n    } else {\n        Reason::PedalRules\n    },\n}"
  },
  "WheelsSpin": {
    "file": "traction.rs",
    "line": 78,
    "from": 74,
    "code": "    if dial > 0 {\n        let request = self.road_nm\n            + cal::TC_BANDWIDTH * inertia / cal::REAR_RADIUS_M\n                * slip_reserve(dial, motion, wheels);\n        self.limit = Limit::cut(engine.cut_for(request / gain, rpm), Reason::WheelsSpin);\n    }\n}"
  },
  "RevLimit": {
    "file": "torque.rs",
    "line": 38,
    "from": 34,
    "code": "\n/// The lowest limit wins. `demand` is the plate opening the driver, or a blip, asks for.\npub fn arbitrate(demand: f32, limits: [Limit; 4], engine: &Engine, rpm: f32) -> Limit {\n    let lowest = limits.into_iter().fold(\n        Limit::cut(rev_limiter(rpm, engine.data.rev_limit), Reason::RevLimit),\n        |a, b| Limit {\n            plate: a.plate.min(b.plate),"
  },
  "Upshift": {
    "file": "gears.rs",
    "line": 135,
    "from": 131,
    "code": "}\n\npub fn limit(&self, speed: f32, rpm: f32, engine: &EngineData) -> Limit {\n    match self.phase {\n        Phase::Up => Limit::cut(1.0, Reason::Upshift),\n        Phase::FillingForBlip { .. } => Limit::cut(1.0, Reason::IntakeFilling),\n        Phase::Down if rpm > engine.matching_rpm(speed, self.target) => {"
  },
  "IntakeFilling": {
    "file": "gears.rs",
    "line": 136,
    "from": 132,
    "code": "\npub fn limit(&self, speed: f32, rpm: f32, engine: &EngineData) -> Limit {\n    match self.phase {\n        Phase::Up => Limit::cut(1.0, Reason::Upshift),\n        Phase::FillingForBlip { .. } => Limit::cut(1.0, Reason::IntakeFilling),\n        Phase::Down if rpm > engine.matching_rpm(speed, self.target) => {\n            Limit::cut(1.0, Reason::EngineFastEnough)"
  },
  "EngineFastEnough": {
    "file": "gears.rs",
    "line": 138,
    "from": 134,
    "code": "match self.phase {\n    Phase::Up => Limit::cut(1.0, Reason::Upshift),\n    Phase::FillingForBlip { .. } => Limit::cut(1.0, Reason::IntakeFilling),\n    Phase::Down if rpm > engine.matching_rpm(speed, self.target) => {\n        Limit::cut(1.0, Reason::EngineFastEnough)\n    }\n    Phase::Settled | Phase::Down => Limit::NONE,"
  },
  "LaunchHold": {
    "file": "launch.rs",
    "line": 63,
    "from": 59,
    "code": "Phase::Armed => {\n    let error = rpm - engine.data.launch_rpm;\n    Limit::cut(\n        (engine.cut_for(0.0, rpm) + cal::LAUNCH_HOLD_GAIN * error).clamp(0.0, 1.0),\n        Reason::LaunchHold,\n    )\n}"
  },
  "LaunchCalledOff": {
    "file": "launch.rs",
    "line": 67,
    "from": 63,
    "code": "        Reason::LaunchHold,\n    )\n}\nPhase::Cancelled => Limit {\n    why: Reason::LaunchCalledOff,\n    ..Limit::NO_TORQUE\n},"
  },
  "PedalsLost": {
    "file": "diagnosis.rs",
    "line": 155,
    "from": 151,
    "code": "    why,\n    ..Limit::NO_TORQUE\n};\nif rx.driver.is_lost() {\n    no_torque(Reason::PedalsLost)\n} else if self.pedals_disagree {\n    no_torque(Reason::PedalsDisagree)"
  },
  "PedalsDisagree": {
    "file": "diagnosis.rs",
    "line": 157,
    "from": 153,
    "code": "};\nif rx.driver.is_lost() {\n    no_torque(Reason::PedalsLost)\n} else if self.pedals_disagree {\n    no_torque(Reason::PedalsDisagree)\n} else if self.plate_stuck() {\n    Limit::cut(1.0, Reason::ThrottleJammed)"
  },
  "ThrottleJammed": {
    "file": "diagnosis.rs",
    "line": 159,
    "from": 155,
    "code": "    no_torque(Reason::PedalsLost)\n} else if self.pedals_disagree {\n    no_torque(Reason::PedalsDisagree)\n} else if self.plate_stuck() {\n    Limit::cut(1.0, Reason::ThrottleJammed)\n} else if rx.powertrain.is_lost() {\n    // Engine speed is known through a closed clutch only; with an open one nothing would limit it."
  },
  "EngineUnseen": {
    "file": "diagnosis.rs",
    "line": 165,
    "from": 161,
    "code": "    // Engine speed is known through a closed clutch only; with an open one nothing would limit it.\n    Limit {\n        plate: cal::BLIND_ENGINE_PLATE * engagement(rpm),\n        ignition_cut: 0.0,\n        why: Reason::EngineUnseen,\n    }\n} else {"
  },
  "IntakeStillFull": {
    "file": "torque.rs",
    "line": 55,
    "from": 51,
    "code": "Limit {\n    plate,\n    ignition_cut: lowest.ignition_cut.max(excess).min(1.0),\n    why: if excess > lowest.ignition_cut {\n        Reason::IntakeStillFull\n    } else if lowest.ignition_cut > 0.0 || lowest.plate < demand {\n        lowest.why"
  },
  "NoGearYet": {
    "file": "lib.rs",
    "line": 134,
    "from": 130,
    "code": "    self.control_torque(&signals);\n    if self.gears.target().is_some() {\n        send(tx, &self.torque, &mut self.torque_counter);\n    } else {\n        self.torque_why = Reason::NoGearYet;\n    }\n}"
  },
  "AntiStall": {
    "file": "launch.rs",
    "line": 95,
    "from": 91,
    "code": "match self.phase {\n    Phase::Idle => {\n        let engaged = engagement(rpm);\n        if engaged < 1.0 {\n            self.why = Reason::AntiStall;\n        }\n        engaged"
  },
  "ClutchDropped": {
    "file": "launch.rs",
    "line": 101,
    "from": 97,
    "code": "    engaged\n}\nPhase::Armed | Phase::Cancelled => 0.0,\nPhase::Dumping { ms } => {\n    self.why = Reason::ClutchDropped;\n    ms as f32 / cal::CLUTCH_DUMP_MS\n}"
  },
  "LaunchBlind": {
    "file": "launch.rs",
    "line": 108,
    "from": 104,
    "code": "Phase::Slipping => {\n    let torque = engine_nm + cal::LAUNCH_CLUTCH_GAIN * (rpm - engine.launch_rpm);\n    let blind = rear_speed < cal::LAUNCH_BLIND_SPEED;\n    self.why = if blind {\n        Reason::LaunchBlind\n    } else {\n        Reason::LaunchSlips"
  },
  "LaunchSlips": {
    "file": "launch.rs",
    "line": 110,
    "from": 106,
    "code": "let blind = rear_speed < cal::LAUNCH_BLIND_SPEED;\nself.why = if blind {\n    Reason::LaunchBlind\n} else {\n    Reason::LaunchSlips\n};\nlet most = if blind {"
  },
  "ShiftsDown": {
    "file": "gears.rs",
    "line": 112,
    "from": 108,
    "code": "        self.refused_ms = cal::REFUSED_CODE_MS;\n        self.why = Reason::WouldOverRev;\n    } else {\n        self.phase = Phase::FillingForBlip { ms: 0 };\n        self.why = Reason::ShiftsDown;\n    }\n}"
  },
  "WouldOverRev": {
    "file": "gears.rs",
    "line": 109,
    "from": 105,
    "code": "let by_engine = rpm * engine.overall_ratio(lower) / engine.overall_ratio(self.target);\nself.asked_rpm = by_road.max(by_engine);\nif self.asked_rpm > engine.rev_limit - cal::DOWNSHIFT_MARGIN_RPM {\n    self.refused_ms = cal::REFUSED_CODE_MS;\n    self.why = Reason::WouldOverRev;\n} else {\n    self.phase = Phase::FillingForBlip { ms: 0 };"
  },
  "GearboxSilent": {
    "file": "gears.rs",
    "line": 72,
    "from": 68,
    "code": "}\n\nlet Some(engaged) = engaged else {\n    self.phase = Phase::Settled;\n    self.why = Reason::GearboxSilent;\n    return;\n};"
  },
  "FastestWheel": {
    "file": "vref.rs",
    "line": 70,
    "from": 66,
    "code": "let fastest = max(implied);\n\nself.acceleration = s.measured_ax.map_or(s.assumed_ax, |ax| ax - self.offset);\nif spinning_up || !self.started {\n    self.why = Reason::FastestWheel;\n    if let Some(fastest) = fastest {\n        self.speed = fastest;"
  },
  "FrontWheels": {
    "file": "vref.rs",
    "line": 88,
    "from": 84,
    "code": "// Driven wheels never read low off the brakes, so the slower one replaces a missing front axle.\nlet front = max([implied[0], implied[1]]).or(min(implied[2], implied[3]));\nlet coasting = self.since_braking_ms < cal::COAST_AFTER_RELEASE_MS;\nself.why = match (coasting || front.is_none(), s.measured_ax.is_some()) {\n    (false, _) => Reason::FrontWheels,\n    (true, true) => Reason::Accelerometer,\n    (true, false) => Reason::BrakePressure,"
  },
  "Accelerometer": {
    "file": "vref.rs",
    "line": 89,
    "from": 85,
    "code": "let front = max([implied[0], implied[1]]).or(min(implied[2], implied[3]));\nlet coasting = self.since_braking_ms < cal::COAST_AFTER_RELEASE_MS;\nself.why = match (coasting || front.is_none(), s.measured_ax.is_some()) {\n    (false, _) => Reason::FrontWheels,\n    (true, true) => Reason::Accelerometer,\n    (true, false) => Reason::BrakePressure,\n};"
  },
  "BrakePressure": {
    "file": "vref.rs",
    "line": 90,
    "from": 86,
    "code": "let coasting = self.since_braking_ms < cal::COAST_AFTER_RELEASE_MS;\nself.why = match (coasting || front.is_none(), s.measured_ax.is_some()) {\n    (false, _) => Reason::FrontWheels,\n    (true, true) => Reason::Accelerometer,\n    (true, false) => Reason::BrakePressure,\n};\nif coasting {"
  },
  "WheelRolls": {
    "file": "vref.rs",
    "line": 96,
    "from": 92,
    "code": "if coasting {\n    self.climb(fastest);\n    let rolling = self.rolling_wheels([implied[0], implied[1]], wheels, caliper_nm);\n    if rolling.is_some() {\n        self.why = Reason::WheelRolls;\n    }\n    self.speed = rolling.unwrap_or(self.speed);"
  },
  "StartsAgain": {
    "file": "vref.rs",
    "line": 133,
    "from": 129,
    "code": "};\nif self.lost_ms >= cal::OBSERVER_LOST_MS {\n    // The offset learnt on the way here is as wrong as the speed.\n    (self.speed, self.offset, self.lost_ms) = (front, 0.0, 0);\n    self.why = Reason::StartsAgain;\n    return;\n}"
  },
  "Standing": {
    "file": "vref.rs",
    "line": 111,
    "from": 107,
    "code": "        self.observe(front, s.measured_ax.is_some());\n    }\n}\nif self.is_standing(wheels) {\n    self.why = Reason::Standing;\n    self.speed = 0.0;\n}"
  }
};
