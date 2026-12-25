//! Why the firmware acts as it does. A reason is set at the line that takes the decision. No control function reads one:
//! they are for whoever asks afterwards.

/// Every reason but `Nothing` is given at exactly one place, which is how `scripts/names.ts` finds the line for the page.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u8)]
pub enum Reason {
    Nothing,

    // Brakes, one per wheel
    PedalDecides,
    WheelTooSlow,
    GripToSpare,
    OtherRearDecides,
    HoldsForDoubt,
    OpensAfterFreeze,
    FollowsOtherFront,
    BlindRear,
    TooSlowForAbs,
    AbsOff,
    TooFewWheels,
    PowerUpRelease,

    // Wheel-speed sensors, one per wheel
    SensorInDoubt,
    SensorDead,
    SensorErratic,
    SensorFrozen,

    // Engine torque
    PedalRules,
    WheelsSpin,
    RevLimit,
    Upshift,
    IntakeFilling,
    EngineFastEnough,
    LaunchHold,
    LaunchCalledOff,
    PedalsLost,
    PedalsDisagree,
    ThrottleJammed,
    EngineUnseen,
    IntakeStillFull,
    NoGearYet,

    // Clutch
    AntiStall,
    ClutchDropped,
    LaunchBlind,
    LaunchSlips,

    // Gearbox
    ShiftsDown,
    WouldOverRev,
    GearboxSilent,

    // Speed of the car
    FastestWheel,
    FrontWheels,
    Accelerometer,
    BrakePressure,
    WheelRolls,
    StartsAgain,
    Standing,
}

/// Differs whenever this file does, so nobody reads the table of another build with the names of this one: FNV-1a.
pub const LAYOUT: u32 = {
    let source = include_bytes!("reasons.rs");
    let mut hash: u32 = 0x811c_9dc5;
    let mut i = 0;
    while i < source.len() {
        hash = (hash ^ source[i] as u32).wrapping_mul(0x0100_0193);
        i += 1;
    }
    hash
};

/// Decisions of the last tick and what they were based on. SI units, bar, rev/min.
#[derive(Clone, Copy)]
#[repr(C)]
pub struct Reasons {
    pub layout: u32,
    pub brake: [Reason; 4],
    pub sensor: [Reason; 4],
    pub torque: Reason,
    pub clutch: Reason,
    pub gear: Reason,
    pub speed: Reason,
    pub car_speed: f32,
    pub wheel_speed: [f32; 4],
    /// Against the rolling speed of this wheel, as a share of the faster of the two, as in the rig's `slip`.
    pub slip: [f32; 4],
    pub slip_target: f32,
    pub caliper_bar: [f32; 4],
    pub limit_bar: [f32; 4],
    /// Braking force the road takes from each wheel, N.
    pub road_n: [f32; 4],
    pub rpm: f32,
    pub rev_limit: f32,
    /// Engine speed the last downshift asked for would have given.
    pub asked_rpm: f32,
    pub engine_nm: f32,
    pub ignition_cut: f32,
    pub plate: f32,
    /// 0 also when too few wheels can be believed.
    pub traction_dial: f32,
}
