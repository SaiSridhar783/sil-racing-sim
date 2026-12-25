//! The circuit: its geometry, the ground under a wheel, and the fastest way round.
//!
//! A place on it is (s, n): metres along the centreline from the start line, metres to the left of it.

mod brands_hatch;
mod circuit;
mod line;
mod speed;
mod survey;
#[cfg(test)]
mod tests;

pub use line::{Line, racing_line};
pub use speed::Limits;

use std::f64::consts::TAU;

/// A cross-section of the road. From the centreline outwards: asphalt up to the white line at `left` or `right`,
/// then that much kerb, then that much gravel, then grass.
#[derive(Clone, Copy, Debug, Default)]
pub struct Node {
    pub s: f64,
    pub x: f64,
    pub y: f64,
    pub z: f64,
    /// Counts on through the lap instead of wrapping: it starts at 0 and ends near -2π.
    pub heading: f64,
    /// Left positive.
    pub kappa: f64,
    /// Positive when the left edge is higher.
    pub bank: f64,
    pub left: f64,
    pub right: f64,
    pub kerb_left: f64,
    pub kerb_right: f64,
    pub gravel_left: f64,
    pub gravel_right: f64,
}

/// A closed loop of evenly spaced nodes.
#[derive(Clone, Debug)]
pub struct Track {
    pub nodes: Vec<Node>,
    pub length: f64,
}

#[derive(Clone, Copy, Debug)]
pub struct Location {
    pub s: f64,
    pub n: f64,
}

#[derive(Clone, Copy, Debug)]
pub struct GroundPoint {
    pub z: f64,
    pub normal: [f64; 3],
    pub mu: f64,
    /// Rolling resistance as a share of the load.
    pub drag: f64,
    /// 0 asphalt, 1 kerb, 2 grass, 3 gravel.
    pub surface: u8,
}

/// On asphalt and kerbs, as a share of the load.
const ROLLING_RESISTANCE: f64 = 0.013;
/// Friction and rolling resistance by surface code.
const SURFACES: [(f64, f64); 4] = [
    (1.0, ROLLING_RESISTANCE),
    (0.92, ROLLING_RESISTANCE),
    (0.25, 0.06),
    (0.35, 0.35),
];

/// The kerb rises 40 mm over its 1.2 m.
const KERB_WIDTH: f64 = 1.2;
const KERB_SLOPE: f64 = 0.040 / KERB_WIDTH;
/// Half of 5 mm, crest to trough.
const KERB_RIPPLE: f64 = 0.0025;
const GRASS_BUMPS: f64 = 0.005;
/// Whole waves per lap, or the ground would jump at the start line: 0.3 m on the kerbs, 4 m on the grass.
const KERB_WAVES: f64 = 13_286.0;
const GRASS_WAVES: f64 = 996.0;
/// Across the road, rad/m.
const GRASS_WAVE_NUMBER: f64 = 2.1;

/// The stretch between two nodes, with their neighbours for the slopes.
struct Cell<'a> {
    nodes: [&'a Node; 4],
    spacing: f64,
    /// 0 at the second node, 1 at the third.
    t: f64,
}

/// The cubic from `a` to `b` with these slopes at its ends, all per cell: value and slope at `t`.
fn cubic(a: f64, slope_a: f64, b: f64, slope_b: f64, t: f64) -> (f64, f64) {
    let square = 3.0 * (b - a) - 2.0 * slope_a - slope_b;
    let cube = slope_a + slope_b - 2.0 * (b - a);
    (
        a + t * (slope_a + t * (square + t * cube)),
        slope_a + t * (2.0 * square + t * 3.0 * cube),
    )
}

impl Cell<'_> {
    /// Value and change per metre.
    fn linear(&self, field: fn(&Node) -> f64) -> (f64, f64) {
        let [_, a, b, _] = self.nodes.map(field);
        (a + self.t * (b - a), (b - a) / self.spacing)
    }

    /// As `linear`, but without a kink at each node, which a car would feel as a bump every 2 m.
    fn smooth(&self, field: fn(&Node) -> f64) -> (f64, f64) {
        let [before, a, b, after] = self.nodes.map(field);
        let (value, slope) = cubic(a, (b - before) / 2.0, b, (after - a) / 2.0, self.t);
        (value, slope / self.spacing)
    }

    /// Point on the centreline and the unit tangent there.
    fn centre(&self) -> ([f64; 2], [f64; 2]) {
        let [_, a, b, _] = self.nodes;
        let (from, to) = (a.heading.sin_cos(), b.heading.sin_cos());
        let (x, dx) = cubic(a.x, self.spacing * from.1, b.x, self.spacing * to.1, self.t);
        let (y, dy) = cubic(a.y, self.spacing * from.0, b.y, self.spacing * to.0, self.t);
        ([x, y], [dx / self.spacing, dy / self.spacing])
    }
}

impl Track {
    fn cell(&self, s: f64) -> Cell<'_> {
        let count = self.nodes.len();
        let spacing = self.length / count as f64;
        let position = (s / spacing).rem_euclid(count as f64);
        let i = position as usize;
        Cell {
            nodes: [count - 1, 0, 1, 2].map(|k| &self.nodes[(i + k) % count]),
            spacing,
            t: position.fract(),
        }
    }

    /// Interpolated; `s` wraps.
    pub fn at(&self, s: f64) -> Node {
        let cell = self.cell(s);
        let ([x, y], [tx, ty]) = cell.centre();
        let from = cell.nodes[1].heading;
        Node {
            s: s.rem_euclid(self.length),
            x,
            y,
            z: cell.smooth(|node| node.z).0,
            heading: from + (from.cos() * ty - from.sin() * tx).asin(),
            kappa: cell.linear(|node| node.kappa).0,
            bank: cell.smooth(|node| node.bank).0,
            left: cell.linear(|node| node.left).0,
            right: cell.linear(|node| node.right).0,
            kerb_left: cell.linear(|node| node.kerb_left).0,
            kerb_right: cell.linear(|node| node.kerb_right).0,
            gravel_left: cell.linear(|node| node.gravel_left).0,
            gravel_right: cell.linear(|node| node.gravel_right).0,
        }
    }

    /// Where a point of the plan lies on the circuit. The search walks downhill from the node in `hint`; a hint of
    /// `usize::MAX` searches the whole circuit. Every call leaves the nearest node in it.
    pub fn locate(&self, x: f64, y: f64, hint: &mut usize) -> Location {
        let count = self.nodes.len();
        let distance = |i: usize| (self.nodes[i].x - x).powi(2) + (self.nodes[i].y - y).powi(2);
        if *hint >= count {
            let nearest = (0..count).min_by(|&a, &b| distance(a).total_cmp(&distance(b)));
            *hint = nearest.expect("a circuit has nodes");
        }
        for step in [1, count - 1] {
            while distance((*hint + step) % count) < distance(*hint) {
                *hint = (*hint + step) % count;
            }
        }

        // Newton's method for the foot of the perpendicular. The nodes are 1 m away at most, so three steps suffice.
        let mut place = Location {
            s: self.nodes[*hint].s,
            n: 0.0,
        };
        for _ in 0..3 {
            let cell = self.cell(place.s);
            let ([cx, cy], [tx, ty]) = cell.centre();
            let along = (x - cx) * tx + (y - cy) * ty;
            place.n = (y - cy) * tx - (x - cx) * ty;
            place.s += along / stretching(cell.linear(|node| node.kappa).0, place.n);
        }
        place.s = place.s.rem_euclid(self.length);
        place
    }

    pub fn ground(&self, location: Location) -> GroundPoint {
        let n = location.n;
        let cell = self.cell(location.s);
        let (centre, gradient) = cell.smooth(|node| node.z);
        let (bank, twist) = cell.smooth(|node| node.bank);
        let tilt = bank.tan();

        let (verge, surface) = self.verge(&cell, location);
        let outwards = n.signum();
        let along = gradient + n * twist * (1.0 + tilt * tilt) + verge.along;
        let across = tilt + outwards * verge.outwards;

        let (_, [tx, ty]) = cell.centre();
        let along = along / stretching(cell.linear(|node| node.kappa).0, n);
        let slope = [along * tx - across * ty, along * ty + across * tx];
        let up = 1.0 / (1.0 + slope[0] * slope[0] + slope[1] * slope[1]).sqrt();
        let (mu, drag) = SURFACES[surface];
        GroundPoint {
            z: centre + n * tilt + verge.height,
            normal: [-slope[0] * up, -slope[1] * up, up],
            mu,
            drag,
            surface: surface as u8,
        }
    }

    /// Relief beyond the white line and the code of the surface.
    fn verge(&self, cell: &Cell, location: Location) -> (Relief, usize) {
        let [(edge, edge_slope), (kerb, kerb_slope), (gravel, _)] = if location.n > 0.0 {
            [
                |a: &Node| a.left,
                |a: &Node| a.kerb_left,
                |a: &Node| a.gravel_left,
            ]
            .map(|f| cell.linear(f))
        } else {
            [
                |a: &Node| a.right,
                |a: &Node| a.kerb_right,
                |a: &Node| a.gravel_right,
            ]
            .map(|f| cell.linear(f))
        };
        let beyond = location.n.abs() - edge;
        if beyond <= 0.0 {
            return (Relief::default(), 0);
        }
        let angle = TAU * location.s / self.length;
        if beyond <= kerb {
            let (wave, cos) = (KERB_WAVES * angle).sin_cos();
            let ripple = 4.0 * KERB_RIPPLE / (KERB_WIDTH * KERB_WIDTH);
            let outwards = KERB_SLOPE + ripple * (kerb - 2.0 * beyond) * wave;
            let relief = Relief {
                height: KERB_SLOPE * beyond + ripple * beyond * (kerb - beyond) * wave,
                outwards,
                along: ripple
                    * beyond
                    * (kerb_slope * wave + (kerb - beyond) * cos * KERB_WAVES * TAU / self.length)
                    - outwards * edge_slope,
            };
            return (relief, 1);
        }
        let (wave, cos) = (GRASS_WAVES * angle).sin_cos();
        let (bump, bump_cos) = (GRASS_WAVE_NUMBER * (beyond - kerb)).sin_cos();
        let outwards = GRASS_BUMPS * wave * GRASS_WAVE_NUMBER * bump_cos;
        let relief = Relief {
            height: KERB_SLOPE * kerb + GRASS_BUMPS * wave * bump,
            outwards,
            along: KERB_SLOPE * kerb_slope
                + GRASS_BUMPS * cos * GRASS_WAVES * TAU / self.length * bump
                - outwards * (edge_slope + kerb_slope),
        };
        (relief, if beyond <= kerb + gravel { 3 } else { 2 })
    }
}

/// Height added beyond the white line, and its slope outwards and along the road.
#[derive(Default)]
struct Relief {
    height: f64,
    outwards: f64,
    along: f64,
}

/// Metres covered at offset `n` per metre of centreline. Held away from zero at the centre of a corner, where every `s` is the
/// same place.
fn stretching(kappa: f64, n: f64) -> f64 {
    (1.0 - kappa * n).max(0.1)
}
