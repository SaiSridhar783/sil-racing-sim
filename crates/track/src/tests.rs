//! What section 4 of the specification says must hold.

use crate::line::{corridor, drive_along, path};
use crate::{Limits, Line, Node, Track, racing_line};
use std::f64::consts::TAU;

/// The car of the specification, with an engine of 340 kW at the wheels.
fn car(grip: f64) -> Limits {
    Limits {
        mass: 1365.0,
        mu_long: 1.55 * grip,
        mu_lat: 1.43 * grip,
        load_sensitivity: 0.09,
        downforce: 1.8,
        drag: 0.66,
        drive: (0..90).map(|v| 340e3 / f64::from(v.max(20))).collect(),
    }
}

fn circuits() -> [Track; 2] {
    [Track::circuit(), Track::brands_hatch()]
}

/// The point of the plan at (s, n).
fn plan(track: &Track, s: f64, n: f64) -> [f64; 2] {
    let Node { x, y, heading, .. } = track.at(s);
    [x - n * heading.sin(), y + n * heading.cos()]
}

#[test]
fn the_circuit_closes() {
    let track = Track::circuit();
    let spacing = track.length / track.nodes.len() as f64;
    let (first, last) = (track.nodes[0], track.nodes[track.nodes.len() - 1]);
    // Both ends lie on the main straight, so one more step straight ahead leads back to the start.
    let x = last.x + spacing * last.heading.cos();
    let y = last.y + spacing * last.heading.sin();
    assert!((x - first.x).hypot(y - first.y) < 1e-3, "gap of ({x}, {y})");
    assert!((last.heading + TAU - first.heading).abs() < 1e-9);
    assert_eq!((first.kappa, last.kappa), (0.0, 0.0));
    assert!((last.z - first.z).abs() < 0.07 * spacing);
}

#[test]
fn no_corner_is_tighter_than_23_m() {
    let tightest = Track::circuit()
        .nodes
        .iter()
        .map(|node| node.kappa.abs())
        .fold(0.0, f64::max);
    assert!(tightest <= 1.0 / 23.0, "radius {}", 1.0 / tightest);
}

/// How close the road comes to a place that is far away along the lap.
fn nearest_sections(track: &Track) -> f64 {
    /// Closer than this along the road, two places belong to the same section.
    const SAME_SECTION: f64 = 150.0;
    let mut nearest = f64::MAX;
    for a in &track.nodes {
        for b in &track.nodes {
            let along = (a.s - b.s).abs();
            if along.min(track.length - along) > SAME_SECTION {
                nearest = nearest.min((a.x - b.x).hypot(a.y - b.y));
            }
        }
    }
    nearest
}

#[test]
fn unrelated_sections_are_apart() {
    assert!(nearest_sections(&Track::circuit()) >= 60.0);
    // The page paints 64 m of verge.
    let apart = nearest_sections(&Track::brands_hatch());
    assert!(apart >= 64.0, "{apart} m");
}

#[test]
fn brands_hatch_is_the_real_one() {
    let track = Track::brands_hatch();
    assert!(
        (track.length / 3916.0 - 1.0).abs() < 0.005,
        "{} m long",
        track.length
    );
    let spacing = track.length / track.nodes.len() as f64;
    let (mut lowest, mut highest) = (f64::MAX, f64::MIN);
    for (i, node) in track.nodes.iter().enumerate() {
        let next = &track.nodes[(i + 1) % track.nodes.len()];
        // One step along the chord leads to the next node, also from the last to the first.
        let ahead = node.heading + 0.5 * spacing * node.kappa;
        let gap = (node.x + spacing * ahead.cos() - next.x)
            .hypot(node.y + spacing * ahead.sin() - next.y);
        // Where the curvature changes fast, the chord is off by a few millimetres. At the start line it does not.
        let limit = if next.s == 0.0 { 1e-3 } else { 5e-3 };
        assert!(gap < limit, "{gap} m at {}", node.s);
        assert!(node.kappa.abs() < 1.0 / 18.0, "too tight at {}", node.s);
        let gradient = (next.z - node.z) / spacing;
        // Down the way out of Paddock Hill Bend, up to Druids.
        assert!(
            (-0.18..0.12).contains(&gradient),
            "{gradient} at {}",
            node.s
        );
        (lowest, highest) = (lowest.min(node.z), highest.max(node.z));
    }
    let last = track.nodes[track.nodes.len() - 1];
    let turned = last.heading + spacing * 0.5 * (last.kappa + track.nodes[0].kappa);
    assert!((turned + TAU - track.nodes[0].heading).abs() < 1e-9);
    assert!((32.0..42.0).contains(&(highest - lowest)));
}

#[test]
fn elevation_and_width_are_as_specified() {
    let track = Track::circuit();
    let range = |field: fn(&Node) -> f64| {
        let values = track.nodes.iter().map(field);
        values.fold((f64::MAX, f64::MIN), |(low, high), value| {
            (low.min(value), high.max(value))
        })
    };
    let (lowest, highest) = range(|node| node.z);
    assert!((20.0..30.0).contains(&(highest - lowest)));
    let (narrowest, widest) = range(|node| node.left + node.right);
    assert!(narrowest >= 12.0 && widest <= 15.0);
    let spacing = track.length / track.nodes.len() as f64;
    for pair in track.nodes.windows(2) {
        assert!(
            (pair[1].z - pair[0].z).abs() < 0.07 * spacing,
            "steep at {}",
            pair[0].s
        );
    }
}

#[test]
fn locate_inverts_s_and_n() {
    for track in circuits() {
        let mut following = 0;
        for i in 0..4000 {
            let s = f64::from(i) * track.length / 4000.0;
            let n = 11.99 * (f64::from(i) * 0.7).sin();
            let [x, y] = plan(&track, s, n);
            for hint in [&mut following, &mut usize::MAX.clone()] {
                let found = track.locate(x, y, hint);
                let along = (found.s - s + 0.5 * track.length).rem_euclid(track.length)
                    - 0.5 * track.length;
                assert!(
                    along.abs() < 0.01 && (found.n - n).abs() < 0.01,
                    "({s}, {n}) became {found:?}"
                );
            }
        }
    }
}

#[test]
fn the_normal_matches_finite_differences() {
    const STEP: f64 = 1e-3;
    for track in circuits() {
        let spacing = track.length / track.nodes.len() as f64;
        let mut seen = [0; 4];
        for i in 0..20 * track.nodes.len() {
            // Off the nodes, where the edges of the road have a kink and a difference across it means nothing.
            let s = spacing * ((i / 20) as f64 + 0.01 + 0.049 * (i % 20) as f64);
            let [x, y] = plan(&track, s, 11.0 * (i as f64 * 0.37).sin());
            let ground = |dx: f64, dy: f64| {
                let mut hint = i / 20;
                track.ground(track.locate(x + dx, y + dy, &mut hint))
            };
            let here = ground(0.0, 0.0);
            let around = [(STEP, 0.0), (-STEP, 0.0), (0.0, STEP), (0.0, -STEP)]
                .map(|(dx, dy)| ground(dx, dy));
            if around.iter().any(|point| point.surface != here.surface) {
                continue;
            }
            seen[usize::from(here.surface)] += 1;
            let [east, west, north, south] = around.map(|point| point.z);
            let slopes = [(east - west) / (2.0 * STEP), (north - south) / (2.0 * STEP)];
            for (slope, k) in slopes.into_iter().zip([0, 1]) {
                let expected = -here.normal[k] / here.normal[2];
                assert!(
                    (slope - expected).abs() < 1e-3,
                    "{slope}, not {expected}, at {s} on {}",
                    here.surface
                );
            }
        }
        assert!(
            seen.iter().all(|&count| count > 100),
            "surfaces seen: {seen:?}"
        );
    }
}

#[test]
fn the_line_stays_inside_its_corridor_and_beats_the_centreline() {
    for track in circuits() {
        let line = racing_line(&track, &car(1.0));
        for (node, &n) in track.nodes.iter().zip(&line.n) {
            let (low, high) = corridor(node);
            assert!((low..=high).contains(&n), "{n} at {}", node.s);
        }
        let centreline = drive_along(&track, &car(1.0), vec![0.0; track.nodes.len()]);
        assert!(line.lap_time < 0.97 * centreline.lap_time);
    }
}

/// The largest share of the friction ellipse the profile uses, and of the engine.
fn effort(track: &Track, limits: &Limits, line: &Line) -> (f64, f64) {
    let path = path(&track.nodes, &line.n);
    let (mut tyres, mut engine) = (0.0f64, 0.0f64);
    for i in 0..path.len() {
        let next = (i + 1) % path.len();
        let (v, after) = (line.v[i], line.v[next]);
        let acceleration = (after * after - v * v) / (2.0 * path[i].step);
        // The profile applies the forces of the slower end over the whole step.
        let (point, v) = if acceleration > 0.0 {
            (&path[i], v)
        } else {
            (&path[next], after)
        };
        let (load, lateral) = limits.forces(point, v);
        let resistance = limits.drag * v * v + 0.013 * load + limits.mass * 9.81 * point.gradient;
        let force = limits.mass * acceleration + resistance;
        let along = force / limits.friction(limits.mu_long, load);
        let across = lateral / limits.friction(limits.mu_lat, load);
        tyres = tyres.max(along.hypot(across));
        engine = engine.max(force * v.max(20.0) / 340e3);
    }
    (tyres, engine)
}

#[test]
fn the_speed_profile_respects_its_limits() {
    for track in circuits() {
        for grip in [1.0, 0.6] {
            let line = racing_line(&track, &car(grip));
            let (tyres, engine) = effort(&track, &car(grip), &line);
            assert!(
                tyres < 1.005 && engine < 1.005,
                "{tyres} of the tyres, {engine} of the engine"
            );
            assert!(line.v.iter().zip(&line.limit).all(|(v, limit)| v <= limit));
        }
    }
}
