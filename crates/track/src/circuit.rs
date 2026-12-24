//! "Circuit de la Boucle": the design, and the table of nodes made from it.

use crate::{Node, Track};

/// Just under 2 m apart.
const NODES: usize = 2048;

struct Corner {
    /// Straight road before the corner.
    straight: f64,
    radius: f64,
    /// Degrees, left positive, both transitions included.
    angle: f64,
    /// Length of the clothoid at either end of the arc.
    transition: f64,
    /// Degrees in the arc, positive when the left edge is higher.
    bank: f64,
}

const fn corner(straight: f64, radius: f64, angle: f64, transition: f64, bank: f64) -> Corner {
    Corner {
        straight,
        radius,
        angle,
        transition,
        bank,
    }
}

/// Two of the straights, before T5 and `LAST_STRAIGHT`, exist to close the loop: solve them again after any change.
const CORNERS: [Corner; 14] = [
    corner(330.0, 24.0, -110.0, 22.0, 2.0),
    corner(95.0, 105.0, 56.0, 45.0, -2.5),
    corner(0.0, 88.0, -85.0, 45.0, 3.0),
    corner(0.0, 125.0, 55.0, 45.0, -2.5),
    corner(236.4701, 80.0, -54.0, 35.0, 2.5),
    corner(30.0, 62.0, -48.0, 30.0, -2.0),
    corner(480.0, 46.0, -65.0, 25.0, 2.0),
    corner(0.0, 42.0, 60.0, 25.0, -2.0),
    corner(115.0, 56.0, -104.0, 32.0, 3.0),
    corner(140.0, 31.0, 108.0, 24.0, -2.0),
    corner(215.0, 34.0, -95.0, 25.0, 1.0),
    corner(130.0, 150.0, 19.0, 40.0, -1.0),
    corner(76.0, 60.0, -67.0, 32.0, 7.0),
    corner(60.0, 70.0, -30.0, 34.0, 2.5),
];
const LAST_STRAIGHT: f64 = 623.5017;

/// A value that holds from one place to another and eases to nothing over `fade` metres on either side.
struct Stretch {
    from: f64,
    to: f64,
    fade: f64,
    value: f64,
}

const fn stretch(from: f64, to: f64, fade: f64, value: f64) -> Stretch {
    Stretch {
        from,
        to,
        fade,
        value,
    }
}

/// Gradient, rise per metre. Where one stretch fades out while the next fades in, the road bends smoothly from
/// one gradient to the other; before T10 that takes 55 m, which makes the crest.
const GRADIENTS: [Stretch; 5] = [
    stretch(480.0, 900.0, 120.0, -0.028),
    stretch(1150.0, 1330.0, 100.0, 0.012),
    stretch(2060.0, 2412.0, 55.0, 0.060),
    stretch(2467.0, 2740.0, 55.0, -0.055),
    stretch(2960.0, 3300.0, 120.0, 0.020),
];

/// Added to `HALF_WIDTH` on both sides.
const WIDER: [Stretch; 4] = [
    stretch(3430.0, 4305.0, 80.0, 1.5),
    stretch(1200.0, 1960.0, 80.0, 0.5),
    stretch(2420.0, 2840.0, 60.0, 1.0),
    stretch(3120.0, 3350.0, 60.0, 0.5),
];
const HALF_WIDTH: f64 = 6.0;

/// Corners with a gravel bed on the outside: T1, T7 and T11.
const GRAVEL: [usize; 3] = [0, 6, 10];

impl Corner {
    fn length(&self) -> f64 {
        self.radius * self.angle.to_radians().abs() + self.transition
    }

    /// Curvature of the arc.
    fn kappa(&self) -> f64 {
        self.angle.signum() / self.radius
    }
}

impl Stretch {
    /// The value at `s` on a closed lap of this length.
    fn at(&self, s: f64, lap: f64) -> f64 {
        let middle = 0.5 * (self.from + self.to);
        let distance = (s - middle + 1.5 * lap).rem_euclid(lap) - 0.5 * lap;
        let outside = distance.abs() - 0.5 * (self.to - self.from);
        let t = (1.0 - outside / self.fade).clamp(0.0, 1.0);
        self.value * t * t * (3.0 - 2.0 * t)
    }
}

impl Track {
    pub fn circuit() -> Track {
        let corners: f64 = CORNERS.iter().map(|c| c.straight + c.length()).sum();
        let length = corners + LAST_STRAIGHT;
        let mut nodes = plan(length);
        raise(&mut nodes, length);
        furnish(&mut nodes, length);
        Track { nodes, length }
    }
}

/// Evenly spaced nodes along the corner list, with position, heading and curvature.
fn plan(length: f64) -> Vec<Node> {
    let mut pieces = vec![];
    for corner in &CORNERS {
        let (kappa, transition) = (corner.kappa(), corner.transition);
        let arc = corner.length() - 2.0 * transition;
        pieces.extend([
            (corner.straight, 0.0, 0.0),
            (transition, 0.0, kappa),
            (arc, kappa, kappa),
            (transition, kappa, 0.0),
        ]);
    }
    pieces.push((LAST_STRAIGHT, 0.0, 0.0));

    let spacing = length / NODES as f64;
    let mut nodes = Vec::with_capacity(NODES);
    let mut pen = Node::default();
    let mut end = 0.0;
    for (piece, from, to) in pieces {
        let start = end;
        end += piece;
        let kappa = |s: f64| from + (to - from) * (s - start) / piece;
        while nodes.len() < NODES && nodes.len() as f64 * spacing < end {
            let s = nodes.len() as f64 * spacing;
            draw(&mut pen, s, kappa(s));
            nodes.push(pen);
        }
        draw(&mut pen, end, to);
    }
    nodes
}

/// Moves the pen to `s` while its curvature changes linearly to `kappa`. Simpson's rule: over 2 m it is good to a nanometre.
fn draw(pen: &mut Node, s: f64, kappa: f64) {
    let step = s - pen.s;
    let start = pen.heading;
    let middle = start + step * (3.0 * pen.kappa + kappa) / 8.0;
    let end = start + step * (pen.kappa + kappa) / 2.0;
    pen.x += step / 6.0 * (start.cos() + 4.0 * middle.cos() + end.cos());
    pen.y += step / 6.0 * (start.sin() + 4.0 * middle.sin() + end.sin());
    (pen.s, pen.heading, pen.kappa) = (s, end, kappa);
}

fn raise(nodes: &mut [Node], length: f64) {
    let spacing = length / nodes.len() as f64;
    let gradient = |s: f64| GRADIENTS.iter().map(|g| g.at(s, length)).sum::<f64>();
    let gradients: Vec<f64> = nodes
        .iter()
        .map(|node| gradient(node.s + 0.5 * spacing))
        .collect();
    // What the design leaves over at the end of the lap becomes a tilt too small to notice.
    let tilt = gradients.iter().sum::<f64>() / nodes.len() as f64;
    let mut z = 0.0;
    for (node, gradient) in nodes.iter_mut().zip(gradients) {
        node.z = z;
        z += spacing * (gradient - tilt);
    }
}

/// Width, banking, kerbs and gravel.
fn furnish(nodes: &mut [Node], length: f64) {
    for node in nodes {
        let here = |from, to, fade, value| stretch(from, to, fade, value).at(node.s, length);
        let half = HALF_WIDTH + WIDER.iter().map(|w| w.at(node.s, length)).sum::<f64>();
        let (mut bank, mut kerbs, mut gravel) = (0.0, [0.0f64; 2], [0.0f64; 2]);
        let mut end = 0.0;
        for (i, corner) in CORNERS.iter().enumerate() {
            let start = end + corner.straight;
            end = start + corner.length();
            let arc = [start + corner.transition, end - corner.transition];
            let (inside, outside) = if corner.angle > 0.0 { (0, 1) } else { (1, 0) };
            bank += here(arc[0], arc[1], 60.0, corner.bank.to_radians());
            kerbs[inside] = kerbs[inside].max(here(arc[0], arc[1] + 6.0, 8.0, 1.2));
            kerbs[outside] = kerbs[outside].max(here(arc[1] + 10.0, end + 60.0, 8.0, 1.2));
            if GRAVEL.contains(&i) {
                gravel[outside] = gravel[outside].max(here(start - 60.0, end, 25.0, 14.0));
            }
        }
        node.bank = bank;
        (node.left, node.right) = (half, half);
        [node.kerb_left, node.kerb_right] = kerbs;
        [node.gravel_left, node.gravel_right] = gravel;
    }
}
