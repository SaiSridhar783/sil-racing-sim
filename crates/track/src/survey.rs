//! A circuit that exists: nodes from a measured table instead of a design.

use crate::Track;
use crate::brands_hatch::{BENDS, HEADING, KNOTS, SPACING};
use crate::circuit::{Bend, lay, verge};

impl Track {
    /// The Grand Prix layout of Brands Hatch.
    pub fn brands_hatch() -> Track {
        survey(&KNOTS, SPACING, HEADING, &BENDS)
    }
}

/// Each knot holds curvature, height, banking and the half-widths to the left and right. Between knots the curvature is
/// linear; the others are control points of a cubic B-spline, so that neither the road nor its slope has a kink.
fn survey(knots: &[[f64; 5]], spacing: f64, heading: f64, bends: &[Bend]) -> Track {
    let count = knots.len();
    let length = spacing * count as f64;
    let pieces = (0..count)
        .map(|i| (spacing, knots[i][0], knots[(i + 1) % count][0]))
        .collect();
    let mut nodes = lay(pieces, length, heading);
    for node in &mut nodes {
        let place = node.s / spacing;
        let near = [count - 1, 0, 1, 2].map(|k| knots[(place as usize + k) % count]);
        [node.z, node.bank, node.left, node.right] =
            std::array::from_fn(|column| spline(near.map(|knot| knot[column + 1]), place.fract()));
        for bend in bends {
            verge(node, length, bend);
        }
    }
    Track { nodes, length }
}

/// Uniform cubic B-spline, a share `t` of the way from the second control point to the third.
fn spline([a, b, c, d]: [f64; 4], t: f64) -> f64 {
    let (t2, t3) = (t * t, t * t * t);
    ((1.0 - 3.0 * t + 3.0 * t2 - t3) * a
        + (4.0 - 6.0 * t2 + 3.0 * t3) * b
        + (1.0 + 3.0 * t + 3.0 * t2 - 3.0 * t3) * c
        + t3 * d)
        / 6.0
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::TAU;

    #[test]
    fn a_round_table_gives_a_round_circuit() {
        const COUNT: usize = 40;
        let radius = 100.0;
        let spacing = TAU * radius / COUNT as f64;
        // Clockwise from north, on a slope that a B-spline has to follow without a step where the lap ends.
        let knots: Vec<[f64; 5]> = (0..COUNT)
            .map(|i| {
                let angle = TAU * i as f64 / COUNT as f64;
                [-1.0 / radius, 10.0 * angle.sin(), 0.03, 6.0, 7.0]
            })
            .collect();
        let bend = Bend {
            start: 100.0,
            arc: [100.0, 200.0],
            end: 200.0,
            left: false,
            gravel: true,
        };
        let Track { nodes, length } = survey(&knots, spacing, 0.25 * TAU, &[bend]);
        assert!((length - TAU * radius).abs() < 1e-9);
        for (i, node) in nodes.iter().enumerate() {
            let next = &nodes[(i + 1) % nodes.len()];
            let step = (next.x - node.x).hypot(next.y - node.y);
            assert!((step - length / nodes.len() as f64).abs() < 1e-4, "{step}");
            // The circle's centre lies to the right of a car that starts northwards.
            assert!(((node.x - radius).hypot(node.y) - radius).abs() < 1e-6);
            let slope = (next.z - node.z) / step;
            assert!((slope - 0.1 * (TAU * node.s / length).cos()).abs() < 2e-3);
            assert!((node.bank - 0.03).abs() < 1e-12);
            assert!((node.left - 6.0).abs() < 1e-12 && (node.right - 7.0).abs() < 1e-12);
        }
        let middle = &nodes[(150.0 / length * nodes.len() as f64) as usize];
        assert_eq!((middle.kerb_right, middle.gravel_left), (1.2, 14.0));
        assert_eq!((middle.kerb_left, middle.gravel_right), (0.0, 0.0));
    }
}
