//! The racing line: the path of least curvature the road has room for.

use crate::speed::{Limits, PathPoint, fastest};
use crate::{Node, Track};

/// Half a car, kept inside the white line.
const CAR_MARGIN: f64 = 0.95;
/// How far the car may reach over the white line where there is a kerb to carry it.
const KERB_USE: f64 = 0.6;

/// One value per node of the track.
pub struct Line {
    /// Offset from the centreline, left positive.
    pub n: Vec<f64>,
    /// The lap at the limit.
    pub v: Vec<f64>,
    /// The same without regard to the engine: how fast the tyres alone allow the car to be. A driver who followed `v` down a
    /// straight would lift; this tells them where they must.
    pub limit: Vec<f64>,
    pub lap_time: f64,
}

pub fn racing_line(track: &Track, limits: &Limits) -> Line {
    drive_along(track, limits, least_curvature(&track.nodes))
}

/// The fastest lap on the line with these offsets.
pub(crate) fn drive_along(track: &Track, limits: &Limits, n: Vec<f64>) -> Line {
    let path = path(&track.nodes, &n);
    let (v, limit) = fastest(&path, limits);
    let next = |i: usize| (i + 1) % path.len();
    let lap_time = (0..path.len())
        .map(|i| 2.0 * path[i].step / (v[i] + v[next(i)]))
        .sum();
    Line {
        n,
        v,
        limit,
        lap_time,
    }
}

/// How far the car's centre may go to the right (negative) and to the left of the centreline.
pub(crate) fn corridor(node: &Node) -> (f64, f64) {
    let side = |half: f64, kerb: f64| half - CAR_MARGIN + kerb.min(KERB_USE);
    (
        -side(node.right, node.kerb_right),
        side(node.left, node.kerb_left),
    )
}

/// A steel strip laid round the circuit, free to slide along the normal of each node: it settles where the squared curvature,
/// summed along its length, is least.
struct Strip {
    joints: Vec<Joint>,
}

struct Joint {
    centre: [f64; 2],
    /// Unit vector to the left.
    normal: [f64; 2],
    low: f64,
    high: f64,
    n: f64,
}

/// Offsets of the line of least curvature.
///
/// Newton's method on the energy of the strip plus walls, which are the logarithm of the distance to either edge of the corridor.
/// Their weight fades, so in the end the line may come as close to an edge as it likes. Relaxing one joint at a time is
/// simpler, but takes thousands of sweeps to pull the main straight straight.
fn least_curvature(nodes: &[Node]) -> Vec<f64> {
    const STEPS: i32 = 36;
    const FIRST_WALL: f64 = 1e-5;
    const FADE: f64 = 0.7;
    let mut strip = Strip::new(nodes);
    for step in 0..STEPS {
        let mut balance = strip.bend();
        strip.push_off_walls(&mut balance, FIRST_WALL * FADE.powi(step));
        strip.shift(&solve(balance));
    }
    strip.joints.iter().map(|joint| joint.n).collect()
}

impl Joint {
    fn at(&self, n: f64) -> [f64; 2] {
        [
            self.centre[0] + n * self.normal[0],
            self.centre[1] + n * self.normal[1],
        ]
    }
}

impl Strip {
    /// Along the centreline.
    fn new(nodes: &[Node]) -> Self {
        let joint = |node: &Node| {
            let (low, high) = corridor(node);
            Joint {
                centre: [node.x, node.y],
                normal: [-node.heading.sin(), node.heading.cos()],
                low,
                high,
                n: 0.0,
            }
        };
        Self {
            joints: nodes.iter().map(joint).collect(),
        }
    }

    /// The force of the bent strip on every joint, and how it changes when joints move.
    fn bend(&self) -> Vec<Row> {
        let count = self.joints.len();
        let mut rows = vec![Row::default(); count];
        for b in 0..count {
            let (a, c) = ((b + count - 1) % count, (b + 1) % count);
            let (bending, [da, db, dc]) = bending([a, b, c].map(|i| &self.joints[i]));
            rows[a].own += da * da;
            rows[b].own += db * db;
            rows[c].own += dc * dc;
            rows[a].next += da * db;
            rows[b].next += db * dc;
            rows[a].second += da * dc;
            rows[a].force -= da * bending;
            rows[b].force -= db * bending;
            rows[c].force -= dc * bending;
        }
        rows
    }

    fn push_off_walls(&self, rows: &mut [Row], weight: f64) {
        for (row, joint) in rows.iter_mut().zip(&self.joints) {
            let (from_low, from_high) = (1.0 / (joint.n - joint.low), 1.0 / (joint.high - joint.n));
            row.own += weight * (from_low * from_low + from_high * from_high);
            row.force += weight * (from_low - from_high);
        }
    }

    /// Moves the joints, all by the same share if one of them would otherwise reach a wall.
    fn shift(&mut self, moves: &[f64]) {
        const CLOSEST: f64 = 0.9;
        let share = |(joint, by): (&Joint, &f64)| {
            let room = if *by > 0.0 { joint.high } else { joint.low } - joint.n;
            CLOSEST * room / by
        };
        let share = self.joints.iter().zip(moves).map(share).fold(1.0, f64::min);
        for (joint, by) in self.joints.iter_mut().zip(moves) {
            joint.n += share * by;
        }
    }
}

/// Curvature at the middle one of three neighbours, times the square root of the length it acts on, and the change of that per
/// metre of offset of each.
fn bending(joints: [&Joint; 3]) -> (f64, [f64; 3]) {
    const NUDGE: f64 = 1e-4;
    let points = joints.map(|joint| joint.at(joint.n));
    let value = |points: [[f64; 2]; 3]| {
        let (kappa, length) = curvature(points);
        kappa * length.sqrt()
    };
    let now = value(points);
    let slope = |k: usize| {
        let mut nudged = points;
        nudged[k] = joints[k].at(joints[k].n + NUDGE);
        (value(nudged) - now) / NUDGE
    };
    (now, [0, 1, 2].map(slope))
}

/// Curvature of the circle through three points, left positive, and the length of path the middle one stands for.
fn curvature([a, b, c]: [[f64; 2]; 3]) -> (f64, f64) {
    let (x1, y1, x2, y2) = (b[0] - a[0], b[1] - a[1], c[0] - b[0], c[1] - b[1]);
    let (step1, step2) = (distance(a, b), distance(b, c));
    let kappa = 2.0 * (x1 * y2 - y1 * x2) / (step1 * step2 * distance(a, c));
    (kappa, 0.5 * (step1 + step2))
}

fn distance(a: [f64; 2], b: [f64; 2]) -> f64 {
    ((b[0] - a[0]).powi(2) + (b[1] - a[1]).powi(2)).sqrt()
}

/// One equation: `own` times this unknown, plus `next` and `second` times the two after it, plus the same ties seen from the two
/// before it, equals `force`. The unknowns form a ring.
#[derive(Clone, Copy, Default)]
struct Row {
    own: f64,
    next: f64,
    second: f64,
    force: f64,
}

/// Elimination along the ring. The last two unknowns, y and z, are tied to both ends of the rest, so the rest is first found as a
/// constant plus shares of y and z, and those two come last.
fn solve(mut rows: Vec<Row>) -> Vec<f64> {
    let y = rows.len() - 2;
    let z = y + 1;
    let mut ties = vec![[0.0; 2]; rows.len()];
    ties[0] = [rows[y].second, rows[z].next];
    ties[1] = [0.0, rows[z].second];
    ties[y - 2] = [rows[y - 2].second, 0.0];
    ties[y - 1] = [rows[y - 1].next, rows[y - 1].second];
    rows[y - 2].second = 0.0;
    (rows[y - 1].next, rows[y - 1].second) = (0.0, 0.0);

    // Constant, share of y, share of z.
    let mut parts: Vec<[f64; 3]> = rows
        .iter()
        .zip(&ties)
        .map(|(row, tie)| [row.force, -tie[0], -tie[1]])
        .collect();
    for i in 0..y {
        let Row {
            own, next, second, ..
        } = rows[i];
        rows[i + 1].own -= next / own * next;
        rows[i + 1].next -= next / own * second;
        rows[i + 2].own -= second / own * second;
        for k in 0..3 {
            parts[i + 1][k] -= next / own * parts[i][k];
            parts[i + 2][k] -= second / own * parts[i][k];
        }
    }
    for i in (0..y).rev() {
        let Row {
            own, next, second, ..
        } = rows[i];
        for k in 0..3 {
            parts[i][k] = (parts[i][k] - next * parts[i + 1][k] - second * parts[i + 2][k]) / own;
        }
    }

    let felt =
        |end: usize, part: usize| -> f64 { (0..y).map(|i| ties[i][end] * parts[i][part]).sum() };
    let (own_y, own_z) = (rows[y].own + felt(0, 1), rows[z].own + felt(1, 2));
    let tie = rows[y].next + felt(0, 2);
    let (force_y, force_z) = (rows[y].force - felt(0, 0), rows[z].force - felt(1, 0));
    let determinant = own_y * own_z - tie * tie;
    let at_y = (own_z * force_y - tie * force_z) / determinant;
    let at_z = (own_y * force_z - tie * force_y) / determinant;
    let rest = parts[..y]
        .iter()
        .map(|part| part[0] + part[1] * at_y + part[2] * at_z);
    rest.chain([at_y, at_z]).collect()
}

/// The line in space, as the car feels it.
pub(crate) fn path(nodes: &[Node], n: &[f64]) -> Vec<PathPoint> {
    let count = nodes.len();
    let point = |i: usize| {
        let (sin, cos) = nodes[i].heading.sin_cos();
        [nodes[i].x - n[i] * sin, nodes[i].y + n[i] * cos]
    };
    let height = |i: usize| nodes[i].z + n[i] * nodes[i].bank.tan();
    (0..count)
        .map(|i| {
            let (before, after) = ((i + count - 1) % count, (i + 1) % count);
            let points = [before, i, after].map(point);
            let (kappa, length) = curvature(points);
            let step = distance(points[1], points[2]);
            let gradient_in = (height(i) - height(before)) / distance(points[0], points[1]);
            let gradient_out = (height(after) - height(i)) / step;
            PathPoint {
                step,
                kappa,
                kappa_vertical: (gradient_out - gradient_in) / length,
                gradient: 0.5 * (gradient_in + gradient_out),
                bank: nodes[i].bank,
            }
        })
        .collect()
}
