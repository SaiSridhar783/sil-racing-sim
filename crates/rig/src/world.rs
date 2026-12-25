//! Where the car drives: the circuit or the proving ground, and the line the driver aims for.

use crate::grip;
use crate::pose::Pose;
use crate::tables::Params;
use std::f64::consts::TAU;
use track::{Line, Location, Node, Track, racing_line};
use vehicle::{CarParams, Ground, Terrain};

pub const TRACK_NAMES: &str = "s\nx\ny\nz\nheading\nkappa\nbank\nleft\nright\nkerb_left\nkerb_right\n\
    gravel_left\ngravel_right\nline_n\nline_v\nline_limit\n";

const ROLLING_RESISTANCE: f64 = 0.013;
/// Half a car inside the white line, or this much over it where a kerb carries the car. As the racing line does.
const CAR_MARGIN: f64 = 0.95;
const KERB_USE: f64 = 0.6;
/// The driver uses this share of the planned line's way out from the centreline. The plan leaves the tyres 12 cm to the grass.
const NERVE: f64 = 0.94;
/// A lane beside the racing line is for straights. Where the tyres allow less than the first speed it closes in on the line, and
/// at the second it is there, m/s.
const LANE_BEGINS: f64 = 98.0;
const LANE_ENDS: f64 = 55.0;
/// From the white line to the tyre wall, m.
const RUN_OFF: f64 = 16.0;
/// Half the length over which the bend of the aimed line is measured, m.
const BEND_SPAN: f64 = 5.0;

pub enum Venue {
    Circuit {
        track: Track,
        line: Line,
    },
    /// Flat, with a line along y = 0, or a left-hand circle through the origin if the radius is not 0.
    Pad {
        radius: f64,
    },
}

/// A point of the line the driver aims for.
pub struct Aim {
    pub x: f64,
    pub y: f64,
    /// Offset from the centreline.
    pub n: f64,
    pub heading: f64,
    pub kappa: f64,
}

pub struct World {
    pub venue: Venue,
    grip: f64,
    /// From, to, right, left, friction.
    patches: [[f64; 5]; 2],
    wheels: [Footing; 4],
}

/// Where a wheel was found on the circuit. Searching costs more than all the rest of a physics step, and until the wheel has rolled
/// `Footing::REACH` it is as good to go straight on from there: the road bends away by 0.2 mm at most.
#[derive(Clone, Copy)]
struct Footing {
    /// Nearest node.
    hint: usize,
    x: f64,
    y: f64,
    place: Location,
    /// Direction of the road, and how much `s` advances per metre at this offset.
    sin: f64,
    cos: f64,
    stretch: f64,
}

impl Footing {
    const REACH: f64 = 0.1;
    const UNKNOWN: Self = Self {
        hint: usize::MAX,
        x: f64::INFINITY,
        y: f64::INFINITY,
        place: Location { s: 0.0, n: 0.0 },
        sin: 0.0,
        cos: 1.0,
        stretch: 1.0,
    };

    fn follow(&mut self, track: &Track, x: f64, y: f64) -> Location {
        let (dx, dy) = (x - self.x, y - self.y);
        if dx * dx + dy * dy < Self::REACH * Self::REACH {
            return Location {
                s: self.place.s + self.stretch * (dx * self.cos + dy * self.sin),
                n: self.place.n + dy * self.cos - dx * self.sin,
            };
        }
        self.place = track.locate(x, y, &mut self.hint);
        let node = track.at(self.place.s);
        (self.x, self.y) = (x, y);
        (self.sin, self.cos) = node.heading.sin_cos();
        self.stretch = 1.0 / (1.0 - node.kappa * self.place.n).max(0.1);
        self.place
    }
}

/// Into -π..π.
pub fn wrap(angle: f64) -> f64 {
    angle - TAU * (angle / TAU).round()
}

impl World {
    pub fn new(params: &Params, car: &CarParams) -> Self {
        let venue = if params.venue == 1.0 {
            Venue::Pad {
                radius: params.pad_radius,
            }
        } else {
            let track = if params.venue == 2.0 {
                Track::brands_hatch()
            } else {
                Track::circuit()
            };
            let line = racing_line(&track, &grip::limits(car, params.grip));
            Venue::Circuit { track, line }
        };
        let mut world = Self {
            venue,
            grip: 1.0,
            patches: [[0.0; 5]; 2],
            wheels: [Footing::UNKNOWN; 4],
        };
        world.read(params);
        world
    }

    /// Takes over the parameters that may change during a run.
    pub fn read(&mut self, p: &Params) {
        self.grip = p.grip;
        self.patches = [
            [
                p.patch1_from,
                p.patch1_to,
                p.patch1_right,
                p.patch1_left,
                p.patch1_mu,
            ],
            [
                p.patch2_from,
                p.patch2_to,
                p.patch2_right,
                p.patch2_left,
                p.patch2_mu,
            ],
        ];
    }

    /// Circuit data for the host, one row of `TRACK_NAMES` per node.
    pub fn table(&self) -> Vec<f64> {
        let Venue::Circuit { track, line } = &self.venue else {
            return Vec::new();
        };
        let row = |(i, node): (usize, &Node)| {
            let Node {
                s,
                x,
                y,
                z,
                heading,
                kappa,
                bank,
                left,
                right,
                ..
            } = *node;
            let Node {
                kerb_left,
                kerb_right,
                gravel_left,
                gravel_right,
                ..
            } = *node;
            [
                s,
                x,
                y,
                z,
                heading,
                kappa,
                bank,
                left,
                right,
                kerb_left,
                kerb_right,
                gravel_left,
                gravel_right,
                line.n[i],
                line.v[i],
                line.limit[i],
            ]
        };
        track.nodes.iter().enumerate().flat_map(row).collect()
    }

    pub fn locate(&self, x: f64, y: f64, hint: &mut usize) -> Location {
        match &self.venue {
            Venue::Circuit { track, .. } => track.locate(x, y, hint),
            Venue::Pad { radius: 0.0 } => Location { s: x, n: y },
            Venue::Pad { radius } => Location {
                s: radius * x.atan2(radius - y),
                n: radius - x.hypot(radius - y),
            },
        }
    }

    /// The driver's line at `s`, `lane` metres to its left as far as the road allows.
    pub fn aim(&self, s: f64, lane: f64) -> Aim {
        let [(x0, y0, _), (x, y, n), (x1, y1, _)] =
            [s - BEND_SPAN, s, s + BEND_SPAN].map(|s| self.aimed_point(s, lane));
        let (before, after) = ((y - y0).atan2(x - x0), (y1 - y).atan2(x1 - x));
        let turn = wrap(after - before);
        let length = 0.5 * ((x - x0).hypot(y - y0) + (x1 - x).hypot(y1 - y));
        Aim {
            x,
            y,
            n,
            heading: before + 0.5 * turn,
            kappa: turn / length,
        }
    }

    /// World position and offset.
    fn aimed_point(&self, s: f64, lane: f64) -> (f64, f64, f64) {
        let centre = self.centre(s);
        let n = match &self.venue {
            Venue::Circuit { track, line } => {
                let share = (along(track, &line.limit, s) - LANE_ENDS) / (LANE_BEGINS - LANE_ENDS);
                let share = share.clamp(0.0, 1.0);
                let side = |half: f64, kerb: f64| half - CAR_MARGIN + kerb.min(KERB_USE);
                (NERVE * along(track, &line.n, s) + lane * share).clamp(
                    -side(centre.right, centre.kerb_right),
                    side(centre.left, centre.kerb_left),
                )
            }
            Venue::Pad { .. } => lane,
        };
        let (x, y) = beside(&centre, n);
        (x, y, n)
    }

    pub fn point(&self, s: f64, n: f64) -> (f64, f64) {
        beside(&self.centre(s), n)
    }

    /// The road at `s`. On the pad only place and direction mean anything.
    fn centre(&self, s: f64) -> Node {
        let (x, y, heading) = match &self.venue {
            Venue::Circuit { track, .. } => return track.at(s),
            Venue::Pad { radius: 0.0 } => (s, 0.0, 0.0),
            Venue::Pad { radius } => {
                let (sin, cos) = (s / radius).sin_cos();
                (radius * sin, radius * (1.0 - cos), s / radius)
            }
        };
        Node {
            x,
            y,
            heading,
            ..Node::default()
        }
    }

    /// Direction of the road.
    pub fn heading(&self, s: f64) -> f64 {
        self.centre(s).heading
    }

    /// How fast the tyres allow the car to be on the racing line; no limit is known on the pad.
    pub fn limit(&self, s: f64) -> Option<f64> {
        match &self.venue {
            Venue::Circuit { track, line } => Some(along(track, &line.limit, s)),
            Venue::Pad { .. } => None,
        }
    }

    /// Whether the car is driving into the tyre wall. One that points back at the road may leave.
    pub fn hits_wall(&self, pose: &Pose) -> bool {
        let Venue::Circuit { track, .. } = &self.venue else {
            return false;
        };
        let (node, n) = (track.at(pose.place.s), pose.place.n);
        let half = if n > 0.0 { node.left } else { node.right };
        let sideways = pose.speed * (pose.course - node.heading).sin();
        n.abs() > half + RUN_OFF && sideways * n > 0.0
    }
}

/// The point `n` metres to the left of the centreline.
fn beside(centre: &Node, n: f64) -> (f64, f64) {
    let (sin, cos) = centre.heading.sin_cos();
    (centre.x - n * sin, centre.y + n * cos)
}

/// Interpolates a value given at every node.
fn along(track: &Track, values: &[f64], s: f64) -> f64 {
    let position = (s / track.length).rem_euclid(1.0) * values.len() as f64;
    let i = position as usize % values.len();
    let next = values[(i + 1) % values.len()];
    values[i] + (next - values[i]) * position.fract()
}

impl Terrain for World {
    fn ground(&mut self, wheel: usize, x: f64, y: f64) -> Ground {
        let (place, mut ground) = match &self.venue {
            Venue::Circuit { track, .. } => {
                let place = self.wheels[wheel].follow(track, x, y);
                let point = track.ground(place);
                let ground = Ground {
                    z: point.z,
                    normal: point.normal,
                    mu: point.mu,
                    drag: point.drag,
                    surface: point.surface,
                };
                (place, ground)
            }
            Venue::Pad { .. } => {
                let ground = Ground {
                    z: 0.0,
                    normal: [0.0, 0.0, 1.0],
                    mu: 1.0,
                    drag: ROLLING_RESISTANCE,
                    surface: 0,
                };
                (Location { s: x, n: y }, ground)
            }
        };
        ground.mu *= self.grip;
        for [from, to, right, left, mu] in self.patches {
            if (from..to).contains(&place.s) && (right..left).contains(&place.n) {
                ground.mu *= mu;
            }
        }
        ground
    }
}
