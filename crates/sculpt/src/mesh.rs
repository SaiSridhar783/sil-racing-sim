//! Lays triangles over a body: sharp where faces meet, smooth where they blend. This is dual contouring on an octree: space
//! is cut into cells, small ones only where the surface bends or has edges, and every cell that the surface passes through
//! gets one point.

use std::collections::HashMap;
use std::collections::hash_map::Entry;

use crate::body::{
    Bodies, Id, Look, Point, along, dot, larger, length, minus, scaled, smaller, unit,
};
use crate::shade::{self, Shade};

/// Sizes are counted in the smallest cells there are, a quarter of the size asked for. These are the size asked for and
/// the largest.
const ASKED: i32 = 4;
const LARGEST: i32 = 32;
/// How far a point may lie outside its cell, in shares of the cell. Bodies are narrowed down for this much more.
const LEEWAY: f64 = 0.35;
/// More cells than this would fill the memory of a small computer.
const MOST_CELLS: usize = 3_000_000;

/// So many corners along each axis are remembered.
const LATELY: usize = 32;

/// Surfaces that lie on the border of what has been machined belong to it, metres.
const TOUCH: f64 = 2e-5;

const BRIGHT: u32 = 1;
const KEEP: u32 = 2;
/// Rims that bend tighter than this keep a point for each step of this angle, or small holes would end up with six corners.
const SMALL_HOLE: f64 = 0.015;
const RIM_STEP: f64 = std::f64::consts::PI / 10.0;

const EMPTY: u32 = u32::MAX;
const LEAF: u32 = 1 << 31;

pub struct Casting {
    pub points: Vec<[f32; 3]>,
    /// The direction each point faces, and how much of the sky it sees, 0..1. Points on an edge appear once for each face.
    pub light: Vec<[f32; 4]>,
    /// BRIGHT for points on machined faces, KEEP for those that the rim of a small hole cannot do without.
    pub marks: Vec<u32>,
    pub triangles: Vec<u32>,
}

/// What has to be known about a place: the body, what the cutter has been over, and the body as far as it takes light away.
type Near = [Id; 3];

struct Cell {
    corner: [i32; 3],
    size: i32,
    /// Distances at the corners. Bit 0 of a corner is its place along x, bit 1 along y, bit 2 along z.
    values: [f32; 8],
    near: Near,
}

/// A place where the surface crosses the edge of a cell.
struct Crossing {
    /// The edge starts here and runs along an axis.
    edge: ([i32; 3], usize),
    at: Point,
    normal: Point,
    /// The cells around it, in turn, seen from outside the body.
    cells: [u32; 4],
}

struct Vertex {
    at: Point,
    near: Near,
}

struct Sculptor<'a> {
    bodies: &'a mut Bodies,
    start: Point,
    /// Size of the smallest cell, metres.
    unit: f64,
    /// For every node of the tree: EMPTY, a cell marked with LEAF, or the first of its eight children.
    nodes: Vec<u32>,
    cells: Vec<Cell>,
    crossings: Vec<Crossing>,
    /// Corners of cells measured lately, and the distances there. Every corner belongs to several cells.
    measured: Vec<([i32; 3], f64)>,
}

/// Where corner `k` of a cell lies, in shares of the cell.
fn corner(k: usize) -> [i32; 3] {
    [0, 1, 2].map(|i| ((k >> i) & 1) as i32)
}

/// Whether the corners inside the body hang together, and those outside as well. Otherwise the surface passes twice.
fn one_sheet(values: &[f64; 8]) -> bool {
    let inside = (0..8).fold(0u8, |set, k| set | u8::from(values[k] < 0.0) << k);
    let joined = |set: u8| {
        let mut found = set.isolate_lowest_one();
        for _ in 0..4 {
            // Neighbours differ in one bit of their number.
            let x = (found & 0x55) << 1 | (found & 0xaa) >> 1;
            let y = (found & 0x33) << 2 | (found & 0xcc) >> 2;
            let z = found.rotate_left(4);
            found |= (x | y | z) & set;
        }
        found == set
    };
    joined(inside) && joined(!inside)
}

fn middle(a: Point, b: Point) -> Point {
    [0, 1, 2].map(|i| (a[i] + b[i]) / 2.0)
}

pub fn cross(u: Point, w: Point) -> Point {
    [
        u[1] * w[2] - u[2] * w[1],
        u[2] * w[0] - u[0] * w[2],
        u[0] * w[1] - u[1] * w[0],
    ]
}

/// Twice the area of a triangle, in the direction it faces.
fn area([a, b, c]: [Point; 3]) -> Point {
    cross(minus(b, a), minus(c, a))
}

/// The point closest to `about` that lies on all planes, or as near to them as it can, and in how many directions they hold
/// it. Planes are a point and a normal.
fn meeting(planes: &[(Point, Point)], about: Point) -> (Point, usize) {
    let mut m = [[0.0; 3]; 3];
    let mut pull = [0.0; 3];
    for (on, normal) in planes {
        for (row, n) in m.iter_mut().zip(normal) {
            *row = along(*row, *normal, *n);
        }
        pull = along(pull, *normal, dot(minus(*on, about), *normal));
    }
    // Turn until only the diagonal is left; its directions are then those in which the planes hold the point.
    let mut turn = [[1.0, 0.0, 0.0], [0.0, 1.0, 0.0], [0.0, 0.0, 1.0]];
    for (i, k) in [(0, 1), (0, 2), (1, 2)].repeat(5) {
        if m[i][k].abs() < 1e-14 {
            continue;
        }
        let half = (m[k][k] - m[i][i]) / (2.0 * m[i][k]);
        let t = 1.0_f64.copysign(half) / (half.abs() + (half * half + 1.0).sqrt());
        let c = 1.0 / (t * t + 1.0).sqrt();
        let s = t * c;
        for row in m.iter_mut().chain(turn.iter_mut()) {
            (row[i], row[k]) = (c * row[i] - s * row[k], s * row[i] + c * row[k]);
        }
        let (a, b) = (m[i], m[k]);
        m[i] = along(scaled(a, c), b, -s);
        m[k] = along(scaled(b, c), a, s);
    }
    let strongest = larger(larger(m[0][0], m[1][1]), m[2][2]);
    (0..3)
        .filter(|i| m[*i][*i] > 0.012 * strongest)
        .fold((about, 0), |(p, held), i| {
            let way = turn.map(|row| row[i]);
            (along(p, way, dot(way, pull) / m[i][i]), held + 1)
        })
}

impl Sculptor<'_> {
    fn place(&self, at: [i32; 3]) -> Point {
        [0, 1, 2].map(|i| self.start[i] + f64::from(at[i]) * self.unit)
    }

    fn measure(&mut self, body: Id, at: [i32; 3]) -> f64 {
        let [x, y, z] = at.map(|v| v as usize % LATELY);
        let place = x + LATELY * (y + LATELY * z);
        if self.measured[place].0 != at {
            self.measured[place] = (at, self.bodies.distance(body, self.place(at)));
        }
        self.measured[place].1
    }

    /// Cuts a cube into eight as long as there is more to see in it.
    fn grow(&mut self, node: usize, at: [i32; 3], size: i32, near: Near) -> Result<(), String> {
        let wide = f64::from(size) * self.unit;
        let centre = self.place(at).map(|v| v + wide / 2.0);
        let half = 0.866_03 * wide * self.bodies.steepest;
        let distance = if size > 1 {
            self.measure(near[0], at.map(|v| v + size / 2))
        } else {
            self.bodies.distance(near[0], centre)
        };
        if distance.abs() > half {
            self.nodes[node] = EMPTY;
            return Ok(());
        }
        // Smaller cells make do with what was found for the one around them.
        let mut near = near;
        if size >= ASKED {
            let reach = half * (1.0 + LEEWAY);
            near[0] = self.bodies.narrow(near[0], centre, reach, 0.0).0;
            near[1] = self.bodies.narrow(near[1], centre, reach, 0.0).0;
            if size >= 2 * ASKED {
                let reach = reach + shade::CLOSE * self.bodies.steepest;
                near[2] = self.bodies.narrow(near[2], centre, reach, shade::CLOSE).0;
            }
        }
        let mark = self.bodies.mark();
        let (body, _) = self.bodies.narrow(near[0], centre, half, 0.0);
        let look = self.bodies.look(body);
        let mut whole =
            size == 1 || size <= LARGEST && self.simple(body, look, near[1], centre, wide, size);
        let mut values = [0.0; 8];
        if whole {
            values = std::array::from_fn(|k| {
                self.measure(body, [0, 1, 2].map(|i| at[i] + corner(k)[i] * size))
            });
            whole = size == 1 || one_sheet(&values);
            if whole && size * 2 > ASKED && !look.sharp && !look.flat {
                // How far the corners are off a flat face tells how much the surface bends.
                let (distance, slope) = self.bodies.slope(body, centre);
                whole = (0..8).all(|k| {
                    let way = corner(k).map(|v| (f64::from(v) - 0.5) * wide);
                    let straight = |value: f64| {
                        (value - distance - dot(slope, way)).abs()
                            < f64::from(ASKED) * self.unit / 6.0
                    };
                    // A distance from a neighbour can be too large if what lies here was too far away to matter there.
                    straight(values[k])
                        || straight(self.bodies.distance(body, along(centre, way, 1.0)))
                });
            }
        }
        self.bodies.forget(mark);
        if whole {
            self.nodes[node] = LEAF | self.cells.len() as u32;
            self.cells.push(Cell {
                corner: at,
                size,
                // Whatever is inside has to stay there.
                values: values.map(|v| {
                    if v < 0.0 {
                        (v as f32).min(-f32::MIN_POSITIVE)
                    } else {
                        v as f32
                    }
                }),
                near,
            });
            return Ok(());
        }
        let first = self.nodes.len();
        if first > MOST_CELLS {
            return Err("the cells are too small for a body of this size".into());
        }
        self.nodes.resize(first + 8, EMPTY);
        self.nodes[node] = first as u32;
        for k in 0..8 {
            let next = [0, 1, 2].map(|i| at[i] + corner(k)[i] * size / 2);
            self.grow(first + k, next, size / 2, near)?;
        }
        Ok(())
    }

    /// Whether one point is enough for the surface in a cell.
    fn simple(&self, body: Id, look: Look, cut: Id, centre: Point, wide: f64, size: i32) -> bool {
        let touches = |(normal, distance): &(Point, f64)| {
            let reach = normal[0].abs() + normal[1].abs() + normal[2].abs();
            distance.abs() < smaller(0.87, 0.65 * reach) * wide
        };
        // The edge of a machined place has to be found as well, unless the cutter went along the surface.
        if size > ASKED && !self.bodies.is_nothing(cut) {
            let (_, slope) = self.bodies.slope(body, centre);
            let mut sides = vec![];
            self.bodies.faces(cut, centre, 2.0 * wide, &mut sides);
            sides.retain(touches);
            if sides.iter().any(|side| dot(side.0, slope).abs() < 0.99) {
                return false;
            }
        }
        if !look.sharp && look.flat {
            return true;
        }
        if wide > 1.5 * look.radius {
            return false;
        }
        if !look.sharp {
            return true;
        }
        // Round edges get more points later, but a cell must not hold half a hole.
        let bend = smaller(0.3 * wide, f64::from(ASKED) * self.unit / 4.0);
        if !look.flat && self.bodies.bend(body, centre, wide) > bend {
            return false;
        }
        let mut faces: Vec<(Point, f64)> = vec![];
        self.bodies.faces(body, centre, 1.8 * wide, &mut faces);
        // Only those that pass through the cell or close by.
        faces.retain(touches);
        if size > ASKED && faces.iter().any(|face| dot(face.0, faces[0].0) < 0.9) {
            return false;
        }
        if self.meet(&faces, centre, wide) {
            return true;
        }
        // Faces that lie under others here do not count, such as the raw surface next to where it has been milled down.
        faces.retain(|(normal, distance)| {
            let on = along(centre, *normal, -distance);
            let u = unit(cross(*normal, [normal[1], normal[2], -normal[0]]));
            let w = cross(*normal, u);
            let bare = |(x, y)| {
                let p = along(along(on, u, x * wide), w, y * wide);
                self.bodies.distance(body, p).abs() < 0.08 * wide
            };
            (0..9).any(|k| bare((0.45 * f64::from(k % 3 - 1), 0.45 * f64::from(k / 3 - 1))))
        });
        // Where there are edges as well, what was hidden may come out behind them.
        faces.iter().all(|face| dot(face.0, faces[0].0) > 0.9) && self.meet(&faces, centre, wide)
    }

    /// Whether all faces, given by their directions and distances from the centre, meet in one point of the cell.
    fn meet(&self, faces: &[(Point, f64)], centre: Point, wide: f64) -> bool {
        // Two walls closer to each other than the corners would be missed.
        let thin = |i: usize| {
            let opposite = |other: &(Point, f64)| {
                dot(other.0, faces[i].0) < -0.6 && (other.1 + faces[i].1).abs() < wide
            };
            faces[..i].iter().any(opposite)
        };
        if (1..faces.len()).any(thin) {
            return false;
        }
        // If they meet in a corner, that has to be here.
        let planes: Vec<(Point, Point)> = faces
            .iter()
            .map(|(normal, distance)| (along(centre, *normal, -distance), *normal))
            .collect();
        let (p, held) = meeting(&planes, centre);
        planes.iter().all(|(on, normal)| {
            dot(minus(p, *on), *normal).abs() < 0.1 * smaller(wide, f64::from(ASKED) * self.unit)
        }) && (held < 3 || (0..3).all(|i| (p[i] - centre[i]).abs() < 0.6 * wide))
    }

    /// The child of a node, or the node itself if it has none.
    fn child(&self, node: u32, way: [usize; 3]) -> u32 {
        let content = self.nodes[node as usize];
        if content >= LEAF {
            node
        } else {
            content + (way[0] | way[1] << 1 | way[2] << 2) as u32
        }
    }

    fn whole(&self, node: u32) -> bool {
        self.nodes[node as usize] >= LEAF
    }

    /// Finds all edges of cells inside a node that the surface crosses.
    fn within(&mut self, node: u32) {
        if self.whole(node) {
            return;
        }
        let first = self.nodes[node as usize];
        (0..8).for_each(|k| self.within(first + k));
        for axis in 0..3 {
            let place = |d, u, w| {
                let mut way = [0; 3];
                (way[axis], way[(axis + 1) % 3], way[(axis + 2) % 3]) = (d, u, w);
                way
            };
            for (u, w) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
                let pair = [0, 1].map(|d| self.child(node, place(d, u, w)));
                self.between(pair, axis);
            }
            for d in 0..2 {
                let four = [0, 1, 2, 3].map(|k| self.child(node, place(d, k & 1, k >> 1)));
                self.around(four, axis);
            }
        }
    }

    /// The same for the face between two neighbours along an axis.
    fn between(&mut self, pair: [u32; 2], axis: usize) {
        let empty = pair.iter().any(|node| self.nodes[*node as usize] == EMPTY);
        if empty || pair.iter().all(|node| self.whole(*node)) {
            return;
        }
        for (u, w) in [(0, 0), (1, 0), (0, 1), (1, 1)] {
            let next = [0, 1].map(|side| {
                let mut way = [0; 3];
                (way[axis], way[(axis + 1) % 3], way[(axis + 2) % 3]) = (1 - side, u, w);
                self.child(pair[side], way)
            });
            self.between(next, axis);
        }
        for turn in 1..3 {
            let edge = (axis + turn) % 3;
            for d in 0..2 {
                let four = [0, 1, 2, 3].map(|k| {
                    let mut place = [0; 3];
                    (place[(edge + 1) % 3], place[(edge + 2) % 3]) = (k & 1, k >> 1);
                    let side = place[axis];
                    place[axis] = 1 - side;
                    place[edge] = d;
                    self.child(pair[side], place)
                });
                self.around(four, edge);
            }
        }
    }

    /// The same for the edge between four neighbours, which runs along an axis.
    fn around(&mut self, four: [u32; 4], axis: usize) {
        if four.iter().any(|node| self.nodes[*node as usize] == EMPTY) {
            return;
        }
        let place = |k: usize, d: usize| {
            let mut way = [0; 3];
            (way[axis], way[(axis + 1) % 3], way[(axis + 2) % 3]) = (d, 1 - (k & 1), 1 - (k >> 1));
            way
        };
        if !four.iter().all(|node| self.whole(*node)) {
            for d in 0..2 {
                let next = [0, 1, 2, 3].map(|k| self.child(four[k], place(k, d)));
                self.around(next, axis);
            }
            return;
        }
        let cells = four.map(|node| self.nodes[node as usize] & !LEAF);
        let smallest = (0..4)
            .min_by_key(|k| self.cells[cells[*k] as usize].size)
            .unwrap_or(0);
        let cell = &self.cells[cells[smallest] as usize];
        let [low, high] = [0, 1].map(|d| {
            let way = place(smallest, d);
            let value = cell.values[way[0] | way[1] << 1 | way[2] << 2];
            let at = [0, 1, 2].map(|i| cell.corner[i] + way[i] as i32 * cell.size);
            (self.place(at), f64::from(value))
        });
        if (low.1 < 0.0) == (high.1 < 0.0) {
            return;
        }
        let (at, normal) = self.crossing(cell.near[0], low, high);
        let [a, b, c, d] = cells;
        let cells = if low.1 < 0.0 {
            [a, b, d, c]
        } else {
            [a, c, d, b]
        };
        let start = place(smallest, 0);
        let edge = [0, 1, 2].map(|i| cell.corner[i] + start[i] as i32 * cell.size);
        self.crossings.push(Crossing {
            edge: (edge, axis),
            at,
            normal,
            cells,
        });
    }

    /// Sorts the crossings of a cell by the sheets of the surface they lie on, if it passes through more than once. Both sides of a
    /// thin wall can do that in the smallest cells. Returns a number for each crossing.
    fn sheets(&self, cell: &Cell, crossed: &[u32]) -> Vec<usize> {
        let mut sheet: Vec<usize> = (0..crossed.len()).collect();
        if cell.size > 1 || one_sheet(&cell.values.map(f64::from)) {
            return vec![0; crossed.len()];
        }
        // The corners at the two ends of each edge, seen from the cell.
        let edges: Vec<[[i32; 3]; 2]> = crossed
            .iter()
            .map(|i| {
                let (start, axis) = self.crossings[*i as usize].edge;
                let from = [0, 1, 2].map(|k| start[k] - cell.corner[k]);
                let mut to = from;
                to[axis] += 1;
                [from, to]
            })
            .collect();
        let inside = |[x, y, z]: [i32; 3]| cell.values[(x | y << 1 | z << 2) as usize] < 0.0;
        for face in 0..6 {
            let (axis, side) = (face % 3, face as i32 / 3);
            let on: Vec<usize> = (0..edges.len())
                .filter(|i| edges[*i].iter().all(|corner| corner[axis] == side))
                .collect();
            // With four crossings on a face its middle decides which corners hang together. The neighbour behind it comes to
            // the same answer.
            let solid = on.len() == 4 && {
                let middle = [0, 1, 2].map(|i| {
                    let share = if i == axis { f64::from(side) } else { 0.5 };
                    self.start[i] + (f64::from(cell.corner[i]) + share) * self.unit
                });
                self.bodies.distance(cell.near[0], middle) < 0.0
            };
            let alone = |i: usize| edges[i].iter().find(|corner| inside(**corner) != solid);
            for (k, a) in on.iter().enumerate() {
                for b in &on[..k] {
                    if on.len() == 2 || alone(*a) == alone(*b) {
                        let (old, new) = (sheet[*a], sheet[*b]);
                        sheet
                            .iter_mut()
                            .filter(|v| **v == old)
                            .for_each(|v| *v = new);
                    }
                }
            }
        }
        sheet
    }

    /// Where the way between two places with their distances meets the surface, and the direction the surface faces there.
    fn crossing(&self, body: Id, a: (Point, f64), b: (Point, f64)) -> (Point, Point) {
        let way = minus(b.0, a.0);
        let (mut low, mut high) = (0.0, 1.0);
        let mut t = a.1 / (a.1 - b.1);
        for _ in 0..12 {
            let at = along(a.0, way, t);
            let (distance, slope) = self.bodies.slope(body, at);
            if distance.abs() < 1e-7 {
                return (at, unit(slope));
            }
            if (distance < 0.0) == (a.1 < 0.0) {
                low = t;
            } else {
                high = t;
            }
            // Follow the slope, unless it leads out of what is left.
            t -= distance / dot(slope, way);
            if !(t > low && t < high) {
                t = (low + high) / 2.0;
            }
        }
        let at = along(a.0, way, t);
        (at, unit(self.bodies.slope(body, at).1))
    }

    /// Moves a point to the surface.
    fn settle(&self, body: Id, mut p: Point) -> Point {
        for _ in 0..4 {
            let (distance, slope) = self.bodies.slope(body, p);
            if distance.abs() < 1e-8 {
                break;
            }
            p = along(p, slope, -distance / larger(dot(slope, slope), 0.2));
        }
        p
    }

    /// The point closest to `about` where faces meet, given roughly by a point and a normal each. `wide` is how far to look.
    fn edge(&self, body: Id, planes: &[(Point, Point)], about: Point, wide: f64) -> Option<Point> {
        let (mut p, _) = meeting(planes, about);
        if !self.bodies.look(body).sharp {
            return Some(self.settle(body, p));
        }
        let mut faces: Vec<(Point, f64)> = vec![];
        for _ in 0..6 {
            faces.clear();
            self.bodies.faces(body, p, 0.5 * wide, &mut faces);
            faces.retain(|face| planes.iter().any(|(_, normal)| dot(*normal, face.0) > 0.7));
            if faces.is_empty() {
                return None;
            }
            if faces.iter().all(|face| face.1.abs() < 1e-7) {
                break;
            }
            let closer: Vec<(Point, Point)> = faces
                .iter()
                .map(|(normal, distance)| (along(p, *normal, -distance), *normal))
                .collect();
            (p, _) = meeting(&closer, about);
        }
        (self.bodies.distance(body, p).abs() < 1e-3 * wide).then_some(p)
    }

    /// The point of a cell, given where the surface crosses its edges.
    fn point(&self, cell: &Cell, crossed: impl Iterator<Item = u32>) -> Point {
        let body = cell.near[0];
        let wide = f64::from(cell.size) * self.unit;
        let mut planes: Vec<(Point, Point)> = vec![];
        let (mut sum, mut count) = ([0.0; 3], 0.0);
        for i in crossed {
            let Crossing { at, normal, .. } = self.crossings[i as usize];
            sum = along(sum, at, 1.0);
            count += 1.0;
            planes.push((at, normal));
        }
        let mean = scaled(sum, 1.0 / count);
        let first = planes[0].1;
        if !planes.iter().all(|(_, normal)| dot(*normal, first) > 0.95) {
            let low = self.place(cell.corner);
            let inside = |p: &Point| {
                (0..3).all(|i| (p[i] - low[i] - wide / 2.0).abs() < (0.5 + LEEWAY) * wide)
            };
            let edge = self.edge(body, &planes, mean, wide).filter(inside);
            return edge.unwrap_or_else(|| self.settle(body, mean));
        }
        let p = self.settle(body, mean);
        if !self.bodies.look(body).sharp {
            return p;
        }
        // If an edge passes close by, the point belongs there, or thin triangles would run along it.
        let mut faces: Vec<(Point, f64)> = vec![];
        self.bodies.faces(body, p, 0.25 * wide, &mut faces);
        if faces.iter().all(|face| dot(face.0, first) > 0.9) {
            return p;
        }
        let planes: Vec<(Point, Point)> = faces
            .iter()
            .map(|(normal, distance)| (along(p, *normal, -distance), *normal))
            .collect();
        self.edge(body, &planes, p, wide)
            .filter(|edge| length(minus(*edge, p)) < 0.3 * wide)
            .unwrap_or(p)
    }
}

/// Triangles whose points still know the body around them.
struct Shell<'a> {
    sculptor: Sculptor<'a>,
    vertices: Vec<Vertex>,
    /// The faces that meet in each vertex, as a stretch of `normals`.
    faces: Vec<(u32, u32)>,
    normals: Vec<Point>,
    triangles: Vec<[u32; 3]>,
    /// The size of the cells asked for.
    cell: f64,
}

impl Shell<'_> {
    fn at(&self, vertex: u32) -> Point {
        self.vertices[vertex as usize].at
    }

    fn off(&self, vertex: u32, p: Point) -> f64 {
        let body = self.vertices[vertex as usize].near[0];
        self.sculptor.bodies.distance(body, p)
    }

    fn normals(&self, vertex: u32) -> &[Point] {
        let (from, to) = self.faces[vertex as usize];
        &self.normals[from as usize..to as usize]
    }

    fn add(&mut self, at: Point, near: Near) -> u32 {
        let start = self.normals.len();
        let mut found = vec![];
        let close = 0.004 * self.cell;
        self.sculptor.bodies.faces(near[0], at, close, &mut found);
        for (normal, _) in found {
            if self.normals[start..].iter().all(|n| dot(*n, normal) < 0.97) {
                self.normals.push(normal);
            }
        }
        // Where the surface shrinks to a line or a point there may be no face, but there is always a way out.
        if self.normals.len() == start {
            let (_, slope) = self.sculptor.bodies.slope(near[0], at);
            self.normals.push(unit(slope));
        }
        self.faces.push((start as u32, self.normals.len() as u32));
        self.vertices.push(Vertex { at, near });
        self.vertices.len() as u32 - 1
    }

    /// How well a triangle agrees with the faces its corners lie on: 1 for perfectly, -1 if it is turned over.
    fn fit(&self, triangle: [u32; 3]) -> f64 {
        let facing = unit(area(triangle.map(|i| self.at(i))));
        triangle.iter().fold(1.0, |least, i| {
            let normals = self.normals(*i).iter();
            smaller(
                least,
                normals.fold(-1.0, |most, n| larger(most, dot(*n, facing))),
            )
        })
    }

    /// Cuts four points into two triangles along the diagonal that fits the surface better.
    fn halve(&self, [a, b, c, d]: [u32; 4]) -> [[u32; 3]; 2] {
        let badness = |halves: [[u32; 3]; 2], [p, q]: [u32; 2]| {
            let (from, to) = (self.at(p), self.at(q));
            let turned = 1.0 - smaller(self.fit(halves[0]), self.fit(halves[1]));
            let wide = length(minus(from, to));
            self.off(a, middle(from, to)).abs() + (0.002 + 0.2 * turned) * wide
        };
        let one = [[a, b, c], [a, c, d]];
        let other = [[a, b, d], [b, c, d]];
        // Hardly any difference where all four look the same way.
        let first = self.normals(a).first().copied().unwrap_or_default();
        let level = |i: u32| matches!(self.normals(i), [n] if dot(*n, first) > 0.999);
        if [a, b, c, d].into_iter().all(level)
            && one
                .iter()
                .all(|triangle| dot(area(triangle.map(|i| self.at(i))), first) > 0.0)
        {
            return one;
        }
        if badness(one, [a, c]) <= badness(other, [b, d]) {
            one
        } else {
            other
        }
    }

    /// Triangles that are turned over or cut through an edge give the side they share with a neighbour another direction, if
    /// that makes the pair fit better. Returns those that may still be wrong; only those in `some` are looked at.
    fn unfold(&mut self, some: impl Iterator<Item = usize>) -> Vec<usize> {
        let poor: Vec<usize> = some
            .filter(|i| self.fit(self.triangles[*i]) < 0.5)
            .collect();
        // Who lies across each side of these. Sides run the other way there.
        let mut marked = vec![false; self.vertices.len()];
        let mut across: HashMap<(u32, u32), Option<usize>> = HashMap::new();
        for i in &poor {
            let [a, b, c] = self.triangles[*i];
            for vertex in [a, b, c] {
                marked[vertex as usize] = true;
            }
            across.extend([(b, a), (c, b), (a, c)].map(|side| (side, None)));
        }
        for (i, [a, b, c]) in self.triangles.iter().enumerate() {
            for side in [(*a, *b), (*b, *c), (*c, *a)] {
                if marked[side.0 as usize] && marked[side.1 as usize] {
                    across.entry(side).and_modify(|place| *place = Some(i));
                }
            }
        }
        let mut touched = vec![false; self.triangles.len()];
        let mut changed = vec![];
        for i in &poor {
            let i = *i;
            if touched[i] {
                continue;
            }
            let mut best = (0.05, None);
            for k in 0..3 {
                let [a, b, c] = [0, 1, 2].map(|step| self.triangles[i][(k + step) % 3]);
                let Some(j) = across[&(b, a)].filter(|j| !touched[*j]) else {
                    continue;
                };
                let old = [self.triangles[i], self.triangles[j]];
                let Some(d) = old[1].into_iter().find(|vertex| !old[0].contains(vertex)) else {
                    continue;
                };
                let new = [[a, d, c], [d, b, c]];
                let worse = |pair: [[u32; 3]; 2]| smaller(self.fit(pair[0]), self.fit(pair[1]));
                let gain = worse(new) - worse(old);
                let off = |p: u32, q: u32| self.off(p, middle(self.at(p), self.at(q))).abs();
                if gain > best.0 && off(c, d) < larger(off(a, b), 0.05 * self.cell) {
                    best = (gain, Some((j, new)));
                }
            }
            if let (_, Some((j, new))) = best {
                [self.triangles[i], self.triangles[j]] = new;
                [touched[i], touched[j]] = [true; 2];
                changed.push(j);
            }
        }
        if changed.is_empty() {
            return vec![];
        }
        changed.extend(poor);
        changed.sort_unstable();
        changed.dedup();
        changed
    }

    /// Two neighbours can lie on different faces with the edge between them in a cell of its own that has no point, so that
    /// their triangles cut the edge off. Returns the point on the edge that is missing between them.
    fn missing(&self, a: u32, b: u32) -> Option<(Point, Near)> {
        let (p, q) = (self.at(a), self.at(b));
        let way = minus(q, p);
        let wide = length(way);
        let lies_in = |normal: Point| dot(normal, way).abs() < 0.3 * wide;
        let shared = self.normals(a).iter().any(|n| {
            lies_in(*n)
                && self
                    .normals(b)
                    .iter()
                    .any(|m| dot(*n, *m) > 0.8 && lies_in(*m))
        });
        if shared || wide < 0.02 * self.cell {
            return None;
        }
        let near = self.vertices[a as usize].near;
        let centre = middle(p, q);
        let off = self.off(a, centre).abs();
        if off < 0.01 * self.cell {
            return None;
        }
        let mut best = (0.6 * wide, None);
        for n in self.normals(a) {
            for m in self.normals(b) {
                let planes = [(p, *n), (q, *m)];
                if let Some(found) = self.sculptor.edge(near[0], &planes, centre, wide) {
                    let far = length(minus(found, centre));
                    if far < best.0 {
                        best = (far, Some((found, near)));
                    }
                }
            }
        }
        best.1
    }

    /// The point halfway along an edge between two faces, if the straight line cuts into the bend of the edge.
    fn rounder(&self, a: u32, b: u32) -> Option<(Point, Near)> {
        let (one, other) = (self.normals(a), self.normals(b));
        if one.len() < 2 || other.len() < 2 {
            return None;
        }
        let (p, q) = (self.at(a), self.at(b));
        let centre = middle(p, q);
        if self.off(a, centre).abs() < 0.002 * self.cell {
            return None;
        }
        let wide = length(minus(q, p));
        let planes: Vec<(Point, Point)> = one
            .iter()
            .filter(|n| other.iter().any(|m| dot(**n, *m) > 0.7))
            .map(|n| (centre, *n))
            .collect();
        if planes.len() != 2 {
            return None;
        }
        let near = self.vertices[a as usize].near;
        let found = self.sculptor.edge(near[0], &planes, centre, wide)?;
        let far = length(minus(found, centre));
        (far > 0.008 * self.cell && far < 0.3 * wide).then_some((found, near))
    }

    /// Puts new points on sides of triangles.
    fn split(&mut self, find: impl Fn(&Self, u32, u32) -> Option<(Point, Near)>) -> bool {
        let mut added: HashMap<(u32, u32), u32> = HashMap::new();
        let mut touched = vec![false; self.vertices.len()];
        for i in 0..self.triangles.len() {
            let [a, b, c] = self.triangles[i];
            for (from, to) in [(a, b), (b, c), (c, a)]
                .into_iter()
                .filter(|side| side.0 < side.1)
            {
                if let Some((at, near)) = find(self, from, to)
                    && let Entry::Vacant(place) = added.entry((from, to))
                {
                    place.insert(self.add(at, near));
                    (touched[from as usize], touched[to as usize]) = (true, true);
                }
            }
        }
        if added.is_empty() {
            return false;
        }
        let old = std::mem::take(&mut self.triangles);
        for triangle in old {
            if triangle.iter().filter(|i| touched[**i as usize]).count() < 2 {
                self.triangles.push(triangle);
                continue;
            }
            let on = [0, 1, 2].map(|k| {
                let (from, to) = (triangle[k], triangle[(k + 1) % 3]);
                added.get(&(from.min(to), from.max(to))).copied()
            });
            // Turn it so that the sides with a new point come first.
            let turn = match on {
                [None, Some(_), _] => 1,
                [_, None, Some(_)] => 2,
                _ => 0,
            };
            let [a, b, c] = [0, 1, 2].map(|k| triangle[(k + turn) % 3]);
            match [0, 1, 2].map(|k| on[(k + turn) % 3]) {
                [Some(x), Some(y), Some(z)] => {
                    self.triangles
                        .extend([[a, x, z], [x, b, y], [z, y, c], [x, y, z]]);
                }
                [Some(x), Some(y), None] => {
                    self.triangles.push([x, b, y]);
                    self.triangles.extend(self.halve([a, x, y, c]));
                }
                [Some(x), None, _] => self.triangles.extend([[a, x, c], [x, b, c]]),
                _ => self.triangles.push(triangle),
            }
        }
        true
    }

    /// Splits triangles along the edge of what the cutter has been over. Returns how far each point is from there.
    fn machine(&mut self) -> Vec<f64> {
        let measure = |shell: &Self, from: usize| -> Vec<f64> {
            shell.vertices[from..]
                .iter()
                .map(|v| shell.sculptor.bodies.distance(v.near[1], v.at) - TOUCH)
                .collect()
        };
        let mut depth = measure(self, 0);
        // Points close to the edge count as lying on it, or slivers would remain.
        for triangle in &self.triangles {
            for k in 0..3 {
                let (a, b) = (triangle[k] as usize, triangle[(k + 1) % 3] as usize);
                if depth[a] * depth[b] < 0.0 {
                    let near = if depth[a].abs() < depth[b].abs() {
                        a
                    } else {
                        b
                    };
                    if depth[near].abs() < 0.1 * (depth[a] - depth[b]).abs() {
                        depth[near] = 0.0;
                    }
                }
            }
        }
        let count = self.vertices.len();
        self.split(|shell, a, b| {
            let (from, to) = (depth[a as usize], depth[b as usize]);
            if from * to >= 0.0 {
                return None;
            }
            let near = shell.vertices[if from.abs() < to.abs() { a } else { b } as usize].near;
            let (p, q) = (shell.at(a), shell.at(b));
            let bodies = &shell.sculptor.bodies;
            let (mut low, mut high) = ((0.0, from), (1.0, to));
            for _ in 0..4 {
                let t = low.0 + (high.0 - low.0) * low.1 / (low.1 - high.1);
                let next = (
                    t,
                    bodies.distance(near[1], along(p, minus(q, p), t)) - TOUCH,
                );
                if (next.1 < 0.0) == (low.1 < 0.0) {
                    low = next;
                } else {
                    high = next;
                }
            }
            let t = if low.1.abs() < high.1.abs() {
                low.0
            } else {
                high.0
            };
            Some((along(p, minus(q, p), t.clamp(0.05, 0.95)), near))
        });
        depth.resize(count, 0.0);
        depth.resize(self.vertices.len(), 0.0);
        depth
    }

    /// Gives every point one entry for each face it belongs to.
    fn finish(mut self, shade: &Shade) -> Casting {
        let depth = self.machine();
        let mut casting = Casting {
            points: vec![],
            light: vec![],
            marks: vec![],
            triangles: Vec::with_capacity(3 * self.triangles.len()),
        };
        // The entries of a point follow each other in a chain: normal, brightness and the next one.
        let mut first = vec![EMPTY; self.vertices.len()];
        let mut chain: Vec<(u32, u32, u32)> = vec![];
        for triangle in &self.triangles {
            let facing = area(triangle.map(|i| self.at(i)));
            let bright = u32::from(triangle.iter().map(|i| depth[*i as usize]).sum::<f64>() < 0.0);
            for vertex in *triangle {
                let agreement = |i: &u32| dot(self.normals[*i as usize], facing);
                let (from, to) = self.faces[vertex as usize];
                let normal = (from..to)
                    .max_by(|a, b| agreement(a).total_cmp(&agreement(b)))
                    .unwrap_or(from);
                let mut entry = first[vertex as usize];
                while entry != EMPTY
                    && (chain[entry as usize].0, chain[entry as usize].1) != (normal, bright)
                {
                    entry = chain[entry as usize].2;
                }
                if entry == EMPTY {
                    entry = chain.len() as u32;
                    chain.push((normal, bright, first[vertex as usize]));
                    first[vertex as usize] = entry;
                    let Vertex { at, near } = self.vertices[vertex as usize];
                    let n = self.normals[normal as usize];
                    let open = shade.open(self.sculptor.bodies, near[2], at, n);
                    casting.points.push(at.map(|v| v as f32));
                    casting
                        .light
                        .push([n[0] as f32, n[1] as f32, n[2] as f32, open as f32]);
                    casting.marks.push(bright * BRIGHT);
                }
                casting.triangles.push(entry);
            }
        }
        for vertex in self.rims(&casting.light, &casting.triangles) {
            let mut entry = first[vertex as usize];
            while entry != EMPTY {
                casting.marks[entry as usize] |= KEEP;
                entry = chain[entry as usize].2;
            }
        }
        casting
    }

    /// The points that give the rims of small holes and pins their shape. `light` and `corners` tell which faces the triangles
    /// belong to.
    fn rims(&self, light: &[[f32; 4]], corners: &[u32]) -> Vec<u32> {
        let mut sides: HashMap<(u32, u32), u32> = HashMap::new();
        // The neighbours of each point along a sharp edge, and how many there are.
        let mut next = vec![([0; 2], 0); self.vertices.len()];
        for (triangle, corners) in self.triangles.iter().zip(corners.as_chunks::<3>().0) {
            for k in 0..3 {
                let (a, b) = (triangle[k], triangle[(k + 1) % 3]);
                if self.normals(a).len() < 2 || self.normals(b).len() < 2 {
                    continue;
                }
                let own = if a < b {
                    corners[k]
                } else {
                    corners[(k + 1) % 3]
                };
                let Some(other) = sides.insert((a.min(b), a.max(b)), own) else {
                    continue;
                };
                let [[ux, uy, uz, _], [wx, wy, wz, _]] = [own, other].map(|i| light[i as usize]);
                if ux * wx + uy * wy + uz * wz > 0.8 {
                    continue;
                }
                for (from, to) in [(a, b), (b, a)] {
                    let (known, count) = &mut next[from as usize];
                    if *count < 2 {
                        known[*count] = to;
                    }
                    *count += 1;
                }
            }
        }
        let shapes = |(i, (known, count)): (usize, &([u32; 2], usize))| {
            let at = self.vertices[i].at;
            let [p, q] = known.map(|k| self.at(k));
            let (before, after) = (minus(at, p), minus(q, at));
            let axis = cross(unit(before), unit(after));
            let turn = length(axis);
            if *count != 2
                || turn < 0.02
                || length(before) + length(after) > 2.0 * turn * SMALL_HOLE
            {
                return None;
            }
            // Seen along the axis, the rim turns through all directions. One point is kept wherever it passes a step.
            let axis = scaled(unit(axis), axis[0].signum());
            let u = unit(cross(axis, [0.36, 0.48, 0.8]));
            let w = cross(axis, u);
            let step = |way: Point| (dot(way, w).atan2(dot(way, u)) / RIM_STEP).floor();
            (step(before) != step(after)).then_some(i as u32)
        };
        next.iter().enumerate().filter_map(shapes).collect()
    }
}

/// `cell` is the size of detail that is certain to be kept; edges and tight curves are looked at up to four times closer.
/// `machined` are the bodies whose inside has been cut to size.
pub fn pour(
    bodies: &mut Bodies,
    body: Id,
    machined: &[Id],
    low: Point,
    high: Point,
    cell: f64,
) -> Result<Casting, String> {
    let cut = bodies.join(0.0, machined);
    let shade = Shade::new(bodies, body, low, high);
    let unit = cell / f64::from(ASKED);
    // Room for what swells beyond the corners, in whole cells of the largest size, so that it does not shift the others. An odd
    // distance keeps faces off the borders between cells.
    let largest = f64::from(LARGEST) * unit;
    let room = (bodies.widest / largest).ceil() * largest;
    let start = [0, 1, 2].map(|i| low[i] - room - (1.371_928_4 + 0.013_7 * i as f64) * cell);
    let widest = (0..3).fold(0.0, |most, i| {
        larger(most, high[i] + room - start[i] + cell)
    });
    let mut size = LARGEST;
    while f64::from(size) * unit < widest {
        size = size
            .checked_mul(2)
            .filter(|size| *size < 1 << 24)
            .ok_or("the cells are too small for a body of this size")?;
    }
    let mut sculptor = Sculptor {
        bodies,
        start,
        unit,
        nodes: vec![EMPTY],
        cells: vec![],
        crossings: vec![],
        measured: vec![([-1; 3], 0.0); LATELY * LATELY * LATELY],
    };
    sculptor.grow(0, [0; 3], size, [body, cut, body])?;
    sculptor.within(0);

    // The crossings of every cell, one after the other.
    let mut ends = vec![0; sculptor.cells.len() + 1];
    let of = |crossing: &Crossing| {
        let mut cells = crossing.cells;
        cells.sort_unstable();
        cells
    };
    for crossing in &sculptor.crossings {
        let cells = of(crossing);
        for k in (0..4).filter(|k| *k == 0 || cells[*k] != cells[k - 1]) {
            ends[cells[k] as usize + 1] += 1;
        }
    }
    (1..ends.len()).for_each(|i| ends[i] += ends[i - 1]);
    let mut crossed = vec![0; ends[ends.len() - 1]];
    let mut next = ends.clone();
    for (i, crossing) in sculptor.crossings.iter().enumerate() {
        let cells = of(crossing);
        for k in (0..4).filter(|k| *k == 0 || cells[*k] != cells[k - 1]) {
            let place = &mut next[cells[k] as usize];
            crossed[*place] = i as u32;
            *place += 1;
        }
    }

    let mut shell = Shell {
        sculptor,
        vertices: vec![],
        faces: vec![],
        normals: vec![],
        triangles: vec![],
        cell,
    };
    // The points of the four cells around each crossing.
    let mut squares = vec![[EMPTY; 4]; shell.sculptor.crossings.len()];
    for i in 0..shell.sculptor.cells.len() {
        let own = &crossed[ends[i]..ends[i + 1]];
        if own.is_empty() {
            continue;
        }
        let sheets = shell.sculptor.sheets(&shell.sculptor.cells[i], own);
        for sheet in 0..own.len() {
            let on = || {
                own.iter()
                    .zip(&sheets)
                    .filter(|(_, own)| **own == sheet)
                    .map(|(i, _)| *i)
            };
            if on().next().is_none() {
                continue;
            }
            let cell = &shell.sculptor.cells[i];
            let at = shell.sculptor.point(cell, on());
            let vertex = shell.add(at, cell.near);
            for crossing in on() {
                let cells = shell.sculptor.crossings[crossing as usize].cells;
                for (place, _) in squares[crossing as usize]
                    .iter_mut()
                    .zip(cells)
                    .filter(|(_, cell)| *cell == i as u32)
                {
                    *place = vertex;
                }
            }
        }
    }
    for square in squares {
        match (0..4).find(|k| square[*k] == square[(k + 1) % 4]) {
            None => {
                let halves = shell.halve(square);
                shell.triangles.extend(halves);
            }
            Some(k) => {
                let triangle = [1, 2, 3].map(|step| square[(k + step) % 4]);
                if triangle[1] != triangle[2] && triangle[0] != triangle[2] {
                    shell.triangles.push(triangle);
                }
            }
        }
    }
    shell.split(Shell::missing);
    for _ in 0..3 {
        if !shell.split(Shell::rounder) {
            break;
        }
    }
    let mut poor = shell.unfold(0..shell.triangles.len());
    for _ in 0..3 {
        poor = shell.unfold(poor.into_iter());
    }
    let casting = shell.finish(&shade);

    Ok(casting)
}
