//! Numbers shared with the host. Each table is a flat run of `f64` in wasm memory plus a list of
//! names, so the host looks values up by name and the two sides cannot drift apart.

macro_rules! table {
    ($(#[$doc:meta])* $name:ident {
        $($(#[$sd:meta])* $s:ident = $sv:expr,)*
    } per_wheel {
        $($(#[$wd:meta])* $w:ident = $wv:expr,)*
    }) => {
        $(#[$doc])*
        #[repr(C)]
        #[derive(Clone, Copy, Debug)]
        pub struct $name {
            $($(#[$sd])* pub $s: f64,)*
            $($(#[$wd])* pub $w: [f64; 4],)*
        }

        impl $name {
            /// Newline-separated, in memory order. Wheel order is FL, FR, RL, RR.
            pub const NAMES: &'static str = concat!(
                $(stringify!($s), "\n",)*
                $(stringify!($w), "_fl\n", stringify!($w), "_fr\n", stringify!($w), "_rl\n", stringify!($w), "_rr\n",)*
            );
            /// A constant, so the table can be a static with an address before anything runs.
            pub const DEFAULT: Self = Self { $($s: $sv,)* $($w: [$wv; 4],)* };
        }
    };
}

const AUTO: f64 = f64::NAN;

table! {
    /// Written by the host. Fields marked (init) are read only by `rig_init`; the rest are live.
    Params {
        /// (init) Seeds sensor noise.
        seed = 1.0,
        /// (init) 0 = circuit, 1 = proving ground: a flat pad where the driver follows y = 0, or a
        /// left-hand circle of `pad_radius` through the origin.
        venue = 0.0,
        pad_radius = 0.0,
        /// (init) Metres along the circuit (negative = before the start line), or x on the pad.
        start_s = 0.0,
        /// (init) Metres left of the centreline. NaN = on the racing line plus `drv_lane`, or y = 0 on the pad.
        start_n = AUTO,
        /// (init) m/s. Zero is a standing start in first gear; otherwise the gear suits the speed.
        start_speed = 0.0,
        /// (init) degC
        tyre_temp = 85.0,
        /// (init) Index into `vehicle::ENGINES`: flat-six, V6, V8, V10, V12, straight-six, inline-four.
        engine = 0.0,
        /// Multiplies tyre-road friction everywhere. 1 = dry, 0.6 = wet.
        grip = 1.0,
        /// Two rectangles with their own friction multiplier: (s, n) on the circuit, (x, y) on the pad.
        patch1_from = 0.0, patch1_to = 0.0, patch1_right = 0.0, patch1_left = 0.0, patch1_mu = 1.0,
        patch2_from = 0.0, patch2_to = 0.0, patch2_right = 0.0, patch2_left = 0.0, patch2_mu = 1.0,
        /// Driver controls. NaN leaves the control to the driver model.
        /// Steer is -1..1 of full lock (0.42 rad at the road wheels), left positive, and passes through
        /// the driver's 60 ms lag and 1.3 rad/s limit. Pedals and buttons are 0..1.
        in_steer = AUTO, in_throttle = AUTO, in_brake = AUTO, in_up = AUTO, in_down = AUTO, in_launch = AUTO,
        /// A change from 0 to 1 puts the car back on the road now.
        in_recover = 0.0,
        /// Steering-wheel dials, sent to the ECU in the dash frame.
        dial_tc = 5.0, dial_abs = 5.0,
        /// Front share of hydraulic pressure, a mechanical balance bar the ECU cannot see.
        brake_bias = 0.57,
        /// Fraction of the car's theoretical cornering and braking speed the driver aims for.
        drv_push = 0.96,
        /// 0 = feeds the pedals in, 1 = stamps on them and leaves slip control to the firmware.
        drv_heavy = 1.0,
        /// Metres left of the racing line the driver aims for, kept inside the corridor. Lets two cars
        /// launch side by side without swerving.
        drv_lane = 0.0,
        /// 1 = marshals put a car back on the racing line once it has stood still for 2 s.
        marshal = 0.0,
        /// 1 = second accelerator-pedal sensor is stuck at its current reading.
        fault_pedal_b = 0.0,
        /// 1 = throttle plate jammed where it is.
        fault_plate = 0.0,
        /// Added to the accelerometer's x output.
        fault_ax_bias = 0.0,
        /// Share of the anti-roll bar that is lost. 1 = a drop link is broken.
        fault_link_front = 0.0, fault_link_rear = 0.0,
        /// Share of the rear downforce that is lost.
        fault_wing = 0.0,
        /// Share of its torque one cylinder no longer makes. 1 = it does not fire.
        fault_cylinder = 0.0,
        /// Share of the clutch's clamping force that is lost.
        fault_clutch = 0.0,
    } per_wheel {
        /// Wheel-speed sensor: 0 healthy, 1 dead (reads exactly 0), 2 frozen at its last reading,
        /// 3 erratic (true reading times a new random factor 0..2 in every frame),
        /// 4 loose (erratic while the wheel moves up or down faster than 0.05 m/s).
        fault_wss = 0.0,
        /// Pressure with which the pads still press when the brake is off, bar, 0..20.
        fault_drag = 0.0,
        /// Share of the brake pressure that does not reach the caliper.
        fault_leak = 0.0,
        /// Share of the friction between pads and disc that is lost.
        fault_pad = 0.0,
        /// Share of the tyre pressure that is lost, 0..0.8.
        fault_puncture = 0.0,
        /// How far the spring perch has unscrewed, m, 0..0.02.
        fault_perch = 0.0,
        /// Extra damping as a multiple of the healthy one, -1..9. 9 = the rod is bent and binds.
        fault_damper = 0.0,
        /// Angle by which a bent link turns the wheel to the right, rad, -0.02..0.02.
        fault_toe = 0.0,
    }
}

table! {
    /// Ground truth and logger data, refreshed by `rig_init` and `rig_step`. SI units, radians, bar.
    /// The firmware never sees any of this.
    Channels {
        time = 0.0,
        /// Centre of gravity, world frame, z up.
        x = 0.0, y = 0.0, z = 0.0,
        /// Z-Y-X Euler angles. Yaw left positive, pitch nose-down positive, roll right-side-down positive.
        yaw = 0.0, pitch = 0.0, roll = 0.0,
        /// Velocity in the body frame.
        vx = 0.0, vy = 0.0, vz = 0.0,
        speed = 0.0,
        /// Specific force in the body frame, what an ideal accelerometer reads. az is +9.81 at rest.
        ax = 0.0, ay = 0.0, az = 0.0,
        yaw_rate = 0.0,
        /// Body sideslip angle at the centre of gravity.
        beta = 0.0,
        /// Mean front road-wheel angle.
        steer = 0.0,
        /// Driver pedals, 0..1.
        throttle = 0.0, brake = 0.0,
        /// Front master-cylinder pressure.
        master_bar = 0.0,
        plate = 0.0, ign_cut = 0.0, clutch = 0.0,
        rpm = 0.0, engine_torque = 0.0,
        /// Highest speed the engine survives, rev/min, and intake pressure above the atmosphere, bar.
        redline = 0.0, boost = 0.0,
        /// Engaged gear; 0 while shifting.
        gear = 0.0,
        /// Position along the circuit and lateral offset from the centreline (left positive).
        s = 0.0, n = 0.0,
        /// Start-line crossings since init; 0 until the car first reaches the line.
        lap = 0.0,
        /// Time since the last crossing. `last_lap` and `best_lap` stay 0 until a full lap is done.
        lap_time = 0.0, last_lap = 0.0, best_lap = 0.0,
        /// 1 if `last_lap` stayed inside the track limits; `lap_valid` already belongs to the new lap.
        last_lap_valid = 0.0,
        /// Lap time of the racing line's speed profile at drv_push = 1.
        ideal_lap = 0.0,
        /// 1 while all four wheels are outside the white lines.
        off_track = 0.0,
        /// 0 once `off_track` has been set during this lap.
        lap_valid = 1.0,
        /// Times the car has been put back on the road since init.
        recoveries = 0.0,
        /// Driver model: speed it wants here and its distance from the line it aims for.
        target_speed = 0.0, line_error = 0.0,
        /// Decoded from the ECU's own frames.
        ecu_v_ref = 0.0, ecu_tc_cut = 0.0, ecu_abs = 0.0, ecu_launch = 0.0, ecu_mode = 0.0, ecu_dtc = 0.0,
        /// 0 when the actuators have stopped hearing from the ECU and gone to their safe state.
        ecu_alive = 0.0,
    } per_wheel {
        /// Spin rate, rad/s.
        omega = 0.0,
        /// Longitudinal slip normalised by the faster of road and rim speed, -1..1. Locked = -1.
        slip = 0.0,
        /// Slip angle.
        alpha = 0.0,
        fx = 0.0, fy = 0.0, fz = 0.0,
        /// Combined slip relative to the slip of peak grip. Above 1 the tyre is sliding.
        sat = 0.0,
        /// Largest friction force this tyre could give now (load, temperature, surface), N.
        f_max = 0.0,
        tyre_temp = 0.0, disc_temp = 0.0,
        /// Caliper pressure.
        bar = 0.0,
        /// Suspension travel from static ride height, bump positive.
        travel = 0.0,
        /// Friction multiplier of the surface under the wheel.
        mu = 1.0,
        /// 0 asphalt, 1 kerb, 2 grass, 3 gravel.
        surface = 0.0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_match_memory_layout() {
        for (names, bytes) in [
            (Params::NAMES, size_of::<Params>()),
            (Channels::NAMES, size_of::<Channels>()),
        ] {
            assert_eq!(names.lines().count(), bytes / 8);
        }
        assert!(Channels::NAMES.ends_with("surface_fl\nsurface_fr\nsurface_rl\nsurface_rr\n"));
    }
}
