//! Bodies described by the distance to their surface, which lets them flow into each other like molten metal.

use std::ops::Range;
use std::slice::Iter;

pub type Point = [f64; 3];

pub fn dot(a: Point, b: Point) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

pub fn length(a: Point) -> f64 {
    dot(a, a).sqrt()
}

pub fn minus(a: Point, b: Point) -> Point {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}

/// The point `by` metres from `a` in the direction of `n`.
pub fn along(a: Point, n: Point, by: f64) -> Point {
    [a[0] + n[0] * by, a[1] + n[1] * by, a[2] + n[2] * by]
}

pub fn scaled(a: Point, by: f64) -> Point {
    a.map(|v| v * by)
}

/// Length 1 in the direction of `a`, or up if `a` has no direction.
pub fn unit(a: Point) -> Point {
    let size = length(a);
    if size > 1e-12 {
        a.map(|v| v / size)
    } else {
        [0.0, 0.0, 1.0]
    }
}

/// `f64::max` and `f64::min` also handle values that are not numbers, for which WebAssembly has to call a function.
pub fn larger(a: f64, b: f64) -> f64 {
    if a > b { a } else { b }
}

pub fn smaller(a: f64, b: f64) -> f64 {
    if a < b { a } else { b }
}

/// Sides of an outline that meet at a smaller angle than this stand for a curve: the cosine of 35 degrees.
const SMOOTH: f64 = 0.82;
/// Distance where there is nothing.
const FAR: f64 = 1e3;
/// The sphere around bodies that go on for ever.
const NOWHERE: (Point, f64) = ([0.0; 3], FAR);

/// One side of an outline.
#[derive(Clone, Copy)]
struct Side {
    from: [f64; 2],
    to: [f64; 2],
    run: [f64; 2],
    /// One over the square of its length.
    scale: f64,
    /// Outwards.
    normal: [f64; 2],
    /// What the light should see at its two ends. Differs from `normal` where the outline stands for a curve.
    shade: [[f64; 2]; 2],
    /// Whether the outline turns sharply at its two ends, and otherwise how tightly it bends there.
    sharp: [bool; 2],
    radius: [f64; 2],
}

impl Side {
    /// The square of the distance, and the share of the side where it is reached.
    fn reach(&self, x: f64, y: f64) -> (f64, f64) {
        let (px, py) = (x - self.from[0], y - self.from[1]);
        let t = ((px * self.run[0] + py * self.run[1]) * self.scale).clamp(0.0, 1.0);
        let (dx, dy) = (px - self.run[0] * t, py - self.run[1] * t);
        (dx * dx + dy * dy, t)
    }

    /// Whether the way from a to b crosses this side.
    fn crosses(&self, a: [f64; 2], b: [f64; 2]) -> bool {
        let right = |from: [f64; 2], to: [f64; 2], p: [f64; 2]| {
            (to[0] - from[0]) * (p[1] - from[1]) - (to[1] - from[1]) * (p[0] - from[0]) < 0.0
        };
        right(a, b, self.from) != right(a, b, self.to)
            && right(self.from, self.to, a) != right(self.from, self.to, b)
    }
}

/// Some sides of a closed line in a plane, and a place for which it is known whether it lies inside.
#[derive(Clone, Copy)]
struct Outline {
    sides: Span,
    seen: [f64; 2],
    inside: bool,
}

#[derive(Clone, Copy, PartialEq)]
struct Span(u32, u32);

impl Span {
    fn range(self) -> Range<usize> {
        self.0 as usize..self.1 as usize
    }

    fn len(self) -> usize {
        self.range().len()
    }
}

/// The number of a body in `Bodies`.
pub type Id = u32;

#[derive(Clone, Copy)]
enum Shape {
    /// The same distance everywhere, because whatever is here lies too far away to matter.
    Nothing(f64),
    /// Solid below `height` along `normal`.
    Plane { normal: Point, height: f64 },
    /// `half` is measured without the rounding.
    Block { at: Point, half: Point, round: f64 },
    /// Ball ends; the radius grows by `taper` towards the second. `scale` is one over the square of its length.
    Bar {
        from: Point,
        run: Point,
        scale: f64,
        radius: f64,
        taper: f64,
    },
    /// Flat ends, `half` its length to either side of `from`.
    Drum {
        from: Point,
        axis: Point,
        half: f64,
        radius: f64,
        round: f64,
    },
    /// A drum whose ends are out of sight.
    Rod {
        from: Point,
        axis: Point,
        radius: f64,
    },
    /// An outline in x and y between two heights.
    Extrusion {
        outline: Outline,
        middle: f64,
        half: f64,
        round: f64,
    },
    /// An outline of radius and height, spun about z.
    Spun(Outline),
    /// Everything that is solid in one of them.
    Join { blend: f64, parts: Span },
    /// Thinner by this much all around.
    Shrunk { by: f64, body: Id },
    /// Empty where the body is solid.
    Inverse(Id),
    Moved {
        axes: [Point; 3],
        origin: Point,
        body: Id,
    },
}

/// What the surface of a body is like in a place.
#[derive(Clone, Copy, Debug)]
pub struct Look {
    /// It may have a sharp edge.
    pub sharp: bool,
    /// It consists of planes only.
    pub flat: bool,
    /// The tightest bend of its faces and edges; the rounding of edges does not count.
    pub radius: f64,
}

/// A store of bodies. A body can be narrowed down to what matters in one place, which adds a simpler one.
pub struct Bodies {
    shapes: Vec<Shape>,
    lists: Vec<Id>,
    sides: Vec<Side>,
    /// The middle and radius of a sphere around each body that has been read, to pass over it quickly.
    around: Vec<(Point, f64)>,
    /// Parts of joins that are being narrowed.
    narrowed: Vec<(Id, f64)>,
    /// The largest slope of any distance in here.
    pub steepest: f64,
    /// The widest fillet. Bodies that melt together can swell by this much.
    pub widest: f64,
}

/// Distance to a shape known by how far a point is outside in each direction.
fn corner(outside: Point) -> f64 {
    let most = larger(larger(outside[0], outside[1]), outside[2]);
    if most > 0.0 {
        length(outside.map(|v| larger(v, 0.0)))
    } else {
        most
    }
}

/// How the distance to such a shape grows in each direction.
fn corner_slope(outside: Point) -> Point {
    let most = larger(larger(outside[0], outside[1]), outside[2]);
    if most > 0.0 {
        unit(outside.map(|v| larger(v, 0.0)))
    } else {
        let main = (0..3).position(|i| outside[i] == most).unwrap_or(0);
        [0, 1, 2].map(|i| f64::from(u8::from(i == main)))
    }
}

/// How much two surfaces that come closer than `blend` pull on each other, and the share of the farther one in the result.
fn fillet(blend: f64, a: f64, b: f64) -> (f64, f64) {
    let overlap = blend - (a - b).abs();
    if overlap > 0.0 {
        (overlap * overlap / (4.0 * blend), overlap / (2.0 * blend))
    } else {
        (0.0, 0.0)
    }
}

/// From the directions of a moved body to those outside.
fn turned_back(axes: &[Point; 3], v: Point) -> Point {
    [0, 1, 2].map(|i| axes[0][i] * v[0] + axes[1][i] * v[1] + axes[2][i] * v[2])
}

fn blended(a: [f64; 2], b: [f64; 2], share: f64) -> [f64; 2] {
    let mix = [0, 1].map(|k| a[k] * (1.0 - share) + b[k] * share);
    let size = larger(mix[0].hypot(mix[1]), 1e-12);
    mix.map(|v| v / size)
}

type Words<'a> = Iter<'a, f64>;

fn number(words: &mut Words) -> f64 {
    *words.next().expect("the body ends too early")
}

fn point(words: &mut Words) -> Point {
    [number(words), number(words), number(words)]
}

impl Default for Bodies {
    fn default() -> Bodies {
        Bodies::new()
    }
}

impl Bodies {
    pub fn new() -> Bodies {
        Bodies {
            shapes: vec![],
            lists: vec![],
            sides: vec![],
            around: vec![],
            narrowed: vec![],
            steepest: 1.0,
            widest: 0.0,
        }
    }

    fn put(&mut self, shape: Shape) -> Id {
        self.shapes.push(shape);
        self.shapes.len() as Id - 1
    }

    /// Everything that is solid in one of `parts`, with a fillet of width `blend` between them.
    pub fn join(&mut self, blend: f64, parts: &[Id]) -> Id {
        let start = self.lists.len() as u32;
        self.lists.extend(parts);
        self.widest = larger(self.widest, blend);
        let parts = Span(start, self.lists.len() as u32);
        self.put(Shape::Join { blend, parts })
    }

    /// Reads the form that src/ui/teardown/sculpt.ts writes: a kind, its numbers, then the bodies inside.
    pub fn read(&mut self, words: &mut Words) -> Id {
        let id = self.shape(words);
        let around = self.sphere(id);
        self.around.resize(id as usize, NOWHERE);
        self.around.push(around);
        id
    }

    /// A sphere that holds a body.
    fn sphere(&self, id: Id) -> (Point, f64) {
        if let Some(known) = self.around.get(id as usize).filter(|known| known.1 < FAR) {
            return *known;
        }
        match self.shapes[id as usize] {
            Shape::Block { at, half, round } => (at, length(half) + round),
            Shape::Bar {
                from,
                run,
                radius,
                taper,
                ..
            } => (
                along(from, run, 0.5),
                length(run) / 2.0 + larger(radius, radius + taper),
            ),
            Shape::Drum {
                from, half, radius, ..
            } => (from, half.hypot(radius)),
            Shape::Extrusion {
                outline,
                middle,
                half,
                ..
            } => {
                let sides = self.sides[outline.sides.range()].iter();
                let count = outline.sides.len() as f64;
                let sum = sides.clone().fold([0.0; 2], |sum, side| {
                    [sum[0] + side.from[0], sum[1] + side.from[1]]
                });
                let [x, y] = sum.map(|v| v / count);
                let wide = sides.map(|side| (side.from[0] - x).hypot(side.from[1] - y));
                ([x, y, middle], wide.fold(0.0, larger).hypot(half))
            }
            Shape::Join { blend, parts } => {
                let all = || {
                    self.lists[parts.range()]
                        .iter()
                        .map(|part| self.sphere(*part))
                };
                let sum = all().fold([0.0; 3], |sum, (at, _)| along(sum, at, 1.0));
                let at = scaled(sum, 1.0 / larger(parts.len() as f64, 1.0));
                let wide = all().map(|(p, radius)| length(minus(p, at)) + radius);
                (at, wide.fold(0.0, larger) + blend)
            }
            Shape::Shrunk { by, body } => {
                let (at, radius) = self.sphere(body);
                (at, radius + larger(-by, 0.0))
            }
            // A body with something taken away lies within the sphere around the body.
            Shape::Inverse(outside) => match self.shapes[outside as usize] {
                Shape::Join { blend, parts } => {
                    let left = self.lists[parts.range()].iter().map(|part| {
                        match self.shapes[*part as usize] {
                            Shape::Inverse(body) => self.sphere(body),
                            _ => NOWHERE,
                        }
                    });
                    let least = left.fold(NOWHERE, |a, b| if b.1 < a.1 { b } else { a });
                    (least.0, least.1 + blend)
                }
                Shape::Inverse(body) => self.sphere(body),
                _ => NOWHERE,
            },
            Shape::Moved { axes, origin, body } => {
                let (at, radius) = self.sphere(body);
                (along(origin, turned_back(&axes, at), 1.0), radius)
            }
            _ => NOWHERE,
        }
    }

    fn shape(&mut self, words: &mut Words) -> Id {
        let shape = match number(words) as u32 {
            0 => {
                let (at, half, round) = (point(words), point(words), number(words));
                // An edge cannot be rounder than the body is thick.
                let excess = half.into_iter().fold(0.0, smaller);
                Shape::Block {
                    at,
                    half: half.map(|v| v - excess),
                    round: round + excess,
                }
            }
            1 => {
                let (from, to) = (point(words), point(words));
                let (radius, tip) = (number(words), number(words));
                let run = minus(to, from);
                let square = dot(run, run);
                let scale = if square > 1e-18 { 1.0 / square } else { 0.0 };
                let taper = tip - radius;
                self.steepest = larger(self.steepest, (1.0 + taper * taper * scale).sqrt());
                Shape::Bar {
                    from,
                    run,
                    scale,
                    radius,
                    taper,
                }
            }
            2 => {
                let (from, to) = (point(words), point(words));
                let (radius, round) = (number(words), number(words));
                let run = minus(to, from);
                let half = length(run) / 2.0;
                Shape::Drum {
                    from: along(from, run, 0.5),
                    axis: unit(run),
                    half,
                    radius,
                    round: smaller(round, smaller(half, radius)),
                }
            }
            3 => {
                let (from, to, round) = (number(words), number(words), number(words));
                let half = (to - from).abs() / 2.0;
                Shape::Extrusion {
                    outline: self.outline(words, false),
                    middle: (from + to) / 2.0,
                    half,
                    round: smaller(round, half),
                }
            }
            4 => Shape::Spun(self.outline(words, true)),
            5 => {
                let (blend, count) = (number(words), number(words) as usize);
                let parts: Vec<Id> = (0..count).map(|_| self.read(words)).collect();
                return self.join(blend, &parts);
            }
            // What is solid in the body and outside the holes is the inverse of what is outside the body or in a hole.
            6 => {
                let (blend, count) = (number(words), number(words) as usize);
                let body = self.read(words);
                let mut parts = vec![self.put(Shape::Inverse(body))];
                parts.extend((0..count).map(|_| self.read(words)).collect::<Vec<Id>>());
                Shape::Inverse(self.join(blend, &parts))
            }
            7 => {
                let parts = [0, 1].map(|_| {
                    let body = self.read(words);
                    self.put(Shape::Inverse(body))
                });
                Shape::Inverse(self.join(0.0, &parts))
            }
            8 => {
                let (wall, body) = (number(words), self.read(words));
                let core = self.put(Shape::Shrunk { by: wall, body });
                let outside = self.put(Shape::Inverse(body));
                Shape::Inverse(self.join(0.0, &[outside, core]))
            }
            9 => Shape::Shrunk {
                by: -number(words),
                body: self.read(words),
            },
            10 => Shape::Moved {
                axes: [point(words), point(words), point(words)],
                origin: point(words),
                body: self.read(words),
            },
            kind => panic!("no body of kind {kind}"),
        };
        self.put(shape)
    }

    fn outline(&mut self, words: &mut Words, spun: bool) -> Outline {
        let count = number(words) as usize;
        let mut corners: Vec<[f64; 2]> =
            (0..count).map(|_| [number(words), number(words)]).collect();
        let same = |a: [f64; 2], b: [f64; 2]| (a[0] - b[0]).hypot(a[1] - b[1]) < 1e-9;
        corners.dedup_by(|a, b| same(*a, *b));
        while corners.len() > 1 && same(corners[0], corners[corners.len() - 1]) {
            corners.pop();
        }
        let pairs = || corners.iter().zip(corners.iter().cycle().skip(1));
        let area: f64 = pairs().map(|(a, b)| a[0] * b[1] - a[1] * b[0]).sum();
        let mut sides: Vec<Side> = pairs()
            .map(|(&from, &to)| {
                let run = [to[0] - from[0], to[1] - from[1]];
                let square = larger(run[0] * run[0] + run[1] * run[1], 1e-18);
                let out = area.signum() / square.sqrt();
                let normal = [run[1] * out, -run[0] * out];
                Side {
                    from,
                    to,
                    run,
                    scale: 1.0 / square,
                    normal,
                    shade: [normal; 2],
                    sharp: [true; 2],
                    radius: [f64::INFINITY; 2],
                }
            })
            .collect();
        for i in 0..sides.len() {
            let next = (i + 1) % sides.len();
            let (a, b) = (sides[i], sides[next]);
            let agree = a.normal[0] * b.normal[0] + a.normal[1] * b.normal[1];
            if agree < SMOOTH {
                continue;
            }
            // The curve is best known where the sides are short, so a long straight side keeps its direction.
            let shade = blended(a.normal, b.normal, a.scale / (a.scale + b.scale));
            let bend = larger(1.0 - agree, 1e-15).sqrt() * std::f64::consts::SQRT_2;
            let radius = 1.0 / (larger(a.scale, b.scale).sqrt() * bend);
            let radius = if bend < 1e-4 { f64::INFINITY } else { radius };
            (sides[i].shade[1], sides[i].sharp[1], sides[i].radius[1]) = (shade, false, radius);
            (
                sides[next].shade[0],
                sides[next].sharp[0],
                sides[next].radius[0],
            ) = (shade, false, radius);
        }
        // Sides on the axis are not part of the surface of a spun outline.
        sides.retain(|side| !spun || side.from[0].abs() > 1e-9 || side.to[0].abs() > 1e-9);
        let start = self.sides.len() as u32;
        self.sides.extend(&sides);
        let far = |axis: usize| corners.iter().map(|c| c[axis].abs()).fold(1.0, larger);
        Outline {
            sides: Span(start, self.sides.len() as u32),
            seen: [2.1 * far(0), 1.7 * far(1)],
            inside: false,
        }
    }

    fn across(&self, outline: Outline, x: f64, y: f64) -> f64 {
        let (mut best, mut inside) = (FAR * FAR, outline.inside);
        for side in &self.sides[outline.sides.range()] {
            best = smaller(best, side.reach(x, y).0);
            inside ^= side.crosses(outline.seen, [x, y]);
        }
        if inside { -best.sqrt() } else { best.sqrt() }
    }

    fn across_slope(&self, outline: Outline, x: f64, y: f64) -> (f64, [f64; 2]) {
        let distance = self.across(outline, x, y);
        let nearest = self.sides[outline.sides.range()]
            .iter()
            .map(|side| (side, side.reach(x, y)))
            .min_by(|a, b| a.1.0.total_cmp(&b.1.0));
        let Some((side, (_, t))) = nearest else {
            return (distance, [1.0, 0.0]);
        };
        if distance.abs() < 1e-9 || (t > 0.0 && t < 1.0) {
            return (distance, side.normal);
        }
        let away = [
            x - side.from[0] - side.run[0] * t,
            y - side.from[1] - side.run[1] * t,
        ];
        (distance, away.map(|v| v / distance))
    }

    /// The directions of all sides within `near` of the closest, as the light should see them, and the distance.
    fn across_faces(&self, outline: Outline, x: f64, y: f64, near: f64) -> (f64, Vec<[f64; 2]>) {
        let distance = self.across(outline, x, y);
        let faces = self.sides[outline.sides.range()]
            .iter()
            .map(|side| (side, side.reach(x, y)))
            .filter(|(_, (square, _))| square.sqrt() <= distance.abs() + near)
            .map(|(side, (_, t))| blended(side.shade[0], side.shade[1], t))
            .collect();
        (distance, faces)
    }

    /// Metres to the surface, negative inside.
    pub fn distance(&self, id: Id, p: Point) -> f64 {
        match self.shapes[id as usize] {
            Shape::Nothing(distance) => distance,
            Shape::Plane { normal, height } => dot(normal, p) - height,
            Shape::Block { at, half, round } => {
                corner([0, 1, 2].map(|i| (p[i] - at[i]).abs() - half[i])) - round
            }
            Shape::Bar {
                from,
                run,
                scale,
                radius,
                taper,
            } => {
                let q = minus(p, from);
                let t = (dot(q, run) * scale).clamp(0.0, 1.0);
                length(along(q, run, -t)) - radius - t * taper
            }
            Shape::Drum {
                from,
                axis,
                half,
                radius,
                round,
            } => {
                let q = minus(p, from);
                let up = dot(q, axis);
                let out = length(along(q, axis, -up));
                corner([out - radius + round, up.abs() - half + round, -1.0]) - round
            }
            Shape::Rod { from, axis, radius } => {
                let q = minus(p, from);
                length(along(q, axis, -dot(q, axis))) - radius
            }
            Shape::Extrusion {
                outline,
                middle,
                half,
                round,
            } => {
                let side = self.across(outline, p[0], p[1]);
                corner([side + round, (p[2] - middle).abs() - half + round, -1.0]) - round
            }
            Shape::Spun(outline) => self.across(outline, (p[0] * p[0] + p[1] * p[1]).sqrt(), p[2]),
            Shape::Join { blend, parts } => {
                let list = &self.lists[parts.range()];
                if blend == 0.0 {
                    list.iter()
                        .fold(FAR, |best, part| smaller(best, self.distance(*part, p)))
                } else {
                    list.iter().fold(FAR, |best, part| {
                        let next = self.distance(*part, p);
                        smaller(best, next) - fillet(blend, best, next).0
                    })
                }
            }
            Shape::Shrunk { by, body } => self.distance(body, p) + by,
            Shape::Inverse(body) => -self.distance(body, p),
            Shape::Moved { axes, origin, body } => {
                let q = minus(p, origin);
                self.distance(body, axes.map(|axis| dot(axis, q)))
            }
        }
    }

    /// The distance and how it grows. On an edge that is the direction of one of the faces.
    pub fn slope(&self, id: Id, p: Point) -> (f64, Point) {
        match self.shapes[id as usize] {
            Shape::Nothing(distance) => (distance, [0.0, 0.0, 1.0]),
            Shape::Plane { normal, height } => (dot(normal, p) - height, normal),
            Shape::Block { at, half, round } => {
                let q = minus(p, at);
                let outside = [0, 1, 2].map(|i| q[i].abs() - half[i]);
                let steep = corner_slope(outside);
                let slope = [0, 1, 2].map(|i| steep[i] * q[i].signum());
                (corner(outside) - round, slope)
            }
            Shape::Bar {
                from,
                run,
                scale,
                radius,
                taper,
            } => {
                let q = minus(p, from);
                let share = dot(q, run) * scale;
                let t = share.clamp(0.0, 1.0);
                let away = along(q, run, -t);
                let lean = if share == t { -taper * scale } else { 0.0 };
                let distance = length(away) - radius - t * taper;
                (distance, along(unit(away), run, lean))
            }
            Shape::Drum {
                from,
                axis,
                half,
                radius,
                round,
            } => {
                let q = minus(p, from);
                let up = dot(q, axis);
                let away = along(q, axis, -up);
                let outside = [length(away) - radius + round, up.abs() - half + round, -1.0];
                let [side, end, _] = corner_slope(outside);
                let slope = along(scaled(unit(away), side), axis, end * up.signum());
                (corner(outside) - round, slope)
            }
            Shape::Rod { from, axis, radius } => {
                let q = minus(p, from);
                let away = along(q, axis, -dot(q, axis));
                (length(away) - radius, unit(away))
            }
            Shape::Extrusion {
                outline,
                middle,
                half,
                round,
            } => {
                let up = p[2] - middle;
                let (across, [x, y]) = self.across_slope(outline, p[0], p[1]);
                let outside = [across + round, up.abs() - half + round, -1.0];
                let [side, end, _] = corner_slope(outside);
                (
                    corner(outside) - round,
                    [side * x, side * y, end * up.signum()],
                )
            }
            Shape::Spun(outline) => {
                let radius = (p[0] * p[0] + p[1] * p[1]).sqrt();
                let (distance, [out, up]) = self.across_slope(outline, radius, p[2]);
                let share = out / larger(radius, 1e-12);
                (distance, [share * p[0], share * p[1], up])
            }
            Shape::Join { blend, parts } => {
                let mut best = (FAR, [0.0, 0.0, 1.0]);
                for part in &self.lists[parts.range()] {
                    let next = self.slope(*part, p);
                    let (near, far) = if next.0 < best.0 {
                        (next, best)
                    } else {
                        (best, next)
                    };
                    best = if blend == 0.0 {
                        near
                    } else {
                        let (pull, share) = fillet(blend, near.0, far.0);
                        (
                            near.0 - pull,
                            along(scaled(near.1, 1.0 - share), far.1, share),
                        )
                    };
                }
                best
            }
            Shape::Shrunk { by, body } => {
                let (distance, slope) = self.slope(body, p);
                (distance + by, slope)
            }
            Shape::Inverse(body) => {
                let (distance, slope) = self.slope(body, p);
                (-distance, scaled(slope, -1.0))
            }
            Shape::Moved { axes, origin, body } => {
                let q = minus(p, origin);
                let (distance, slope) = self.slope(body, axes.map(|axis| dot(axis, q)));
                (distance, turned_back(&axes, slope))
            }
        }
    }

    /// Adds all faces that come within `near` of being the closest one: the direction each looks, as the light should see it,
    /// and its distance.
    pub fn faces(&self, id: Id, p: Point, near: f64, out: &mut Vec<(Point, f64)>) {
        let start = out.len();
        match self.shapes[id as usize] {
            Shape::Block {
                at,
                half,
                round: 0.0,
            } => {
                let q = minus(p, at);
                let least = corner([0, 1, 2].map(|i| q[i].abs() - half[i])) - near;
                for (i, way) in (0..6).map(|k| (k / 2, if k % 2 == 0 { 1.0 } else { -1.0 })) {
                    let distance = q[i] * way - half[i];
                    if distance >= least {
                        out.push(([0, 1, 2].map(|k| if k == i { way } else { 0.0 }), distance));
                    }
                }
            }
            Shape::Drum {
                from,
                axis,
                half,
                radius,
                round: 0.0,
            } => {
                let q = minus(p, from);
                let up = dot(q, axis);
                let away = along(q, axis, -up);
                let side = length(away) - radius;
                out.extend(
                    ends(side, up, half, near).map(|end| (scaled(axis, end), up * end - half)),
                );
                if side >= up.abs() - half - near {
                    out.push((unit(away), side));
                }
            }
            Shape::Extrusion {
                outline,
                middle,
                half,
                round,
            } => {
                let up = p[2] - middle;
                let (across, sides) = self.across_faces(outline, p[0], p[1], near);
                let outside = [across + round, up.abs() - half + round, -1.0];
                let [side, end, _] = corner_slope(outside);
                if round == 0.0 {
                    let end = |end: f64| ([0.0, 0.0, end], up * end - half);
                    out.extend(ends(across, up, half, near).map(end));
                    if across >= up.abs() - half - near {
                        out.extend(sides.iter().map(|[x, y]| ([*x, *y, 0.0], across)));
                    }
                    return;
                }
                let distance = corner(outside) - round;
                if side == 0.0 {
                    out.push(([0.0, 0.0, up.signum()], distance));
                } else {
                    // The sides can still meet at an edge, and each rolls into the ends.
                    let lean = |[x, y]: &[f64; 2]| [side * x, side * y, end * up.signum()];
                    out.extend(sides.iter().map(|side| (lean(side), distance)));
                }
            }
            Shape::Spun(outline) => {
                let radius = (p[0] * p[0] + p[1] * p[1]).sqrt();
                let away = [p[0], p[1]].map(|v| v / larger(radius, 1e-12));
                let (distance, sides) = self.across_faces(outline, radius, p[2], near);
                let spun = |[x, y]: &[f64; 2]| ([x * away[0], x * away[1], *y], distance);
                out.extend(sides.iter().map(spun));
            }
            Shape::Join { blend, parts } => {
                let list = &self.lists[parts.range()];
                if blend == 0.0 {
                    let limit = self.distance(id, p) + near;
                    for part in list {
                        if self.distance(*part, p) <= limit {
                            self.faces(*part, p, near, out);
                        }
                    }
                    return;
                }
                // In a fillet the farther part leans on each face of the closer one.
                let mut best = FAR;
                for part in list {
                    let next = self.distance(*part, p);
                    let (pull, share) = fillet(blend, best, next);
                    let farther = if next < best {
                        let farther = out.get(start).copied();
                        out.truncate(start);
                        self.faces(*part, p, near, out);
                        farther
                    } else {
                        let end = out.len();
                        if share > 0.0 {
                            self.faces(*part, p, 0.0, out);
                        }
                        let farther = out.get(end).copied();
                        out.truncate(end);
                        farther
                    };
                    best = smaller(best, next) - pull;
                    for (normal, distance) in &mut out[start..] {
                        if let Some((other, _)) = farther.filter(|_| share > 0.0) {
                            *normal = unit(along(scaled(*normal, 1.0 - share), other, share));
                        }
                        *distance = best;
                    }
                }
            }
            Shape::Shrunk { by, body } => {
                self.faces(body, p, near, out);
                out[start..].iter_mut().for_each(|face| face.1 += by);
            }
            Shape::Inverse(body) => {
                self.faces(body, p, near, out);
                let flip = |face: &mut (Point, f64)| *face = (scaled(face.0, -1.0), -face.1);
                out[start..].iter_mut().for_each(flip);
            }
            Shape::Moved { axes, origin, body } => {
                let q = minus(p, origin);
                self.faces(body, axes.map(|axis| dot(axis, q)), near, out);
                let back = |face: &mut (Point, f64)| face.0 = turned_back(&axes, face.0);
                out[start..].iter_mut().for_each(back);
            }
            _ => {
                let (distance, slope) = self.slope(id, p);
                out.push((unit(slope), distance));
            }
        }
    }

    /// Leaves out of a body what cannot matter within `radius` of `centre`: distances up to `band` stay as they are, larger
    /// ones only stay larger. Returns the simpler body and the distance at the centre.
    pub fn narrow(&mut self, id: Id, centre: Point, radius: f64, band: f64) -> (Id, f64) {
        // A direction in which a rounded shape reaches this far beyond the place does not count.
        let hidden = |round: f64| smaller(0.0, round - band) - radius;
        let (simpler, distance) = match self.shapes[id as usize] {
            Shape::Nothing(distance) => return (id, distance),
            Shape::Block { at, half, round } => {
                let q = minus(centre, at);
                let outside = [0, 1, 2].map(|i| q[i].abs() - half[i]);
                let main = (0..3).fold(0, |a, b| if outside[b] > outside[a] { b } else { a });
                let alone = (0..3).all(|i| i == main || outside[i] < hidden(round))
                    && -outside[main] - 2.0 * half[main] < hidden(round);
                let way = q[main].signum();
                let plane = Shape::Plane {
                    normal: [0, 1, 2].map(|i| if i == main { way } else { 0.0 }),
                    height: way * at[main] + half[main] + round,
                };
                (alone.then_some(plane), corner(outside) - round)
            }
            Shape::Drum {
                from,
                axis,
                half,
                radius: wide,
                round,
            } => {
                let q = minus(centre, from);
                let up = dot(q, axis);
                let side = length(along(q, axis, -up)) - wide + round;
                let end = up.abs() - half + round;
                let simpler = if end < hidden(round) {
                    Some(Shape::Rod {
                        from,
                        axis,
                        radius: wide,
                    })
                } else if side < hidden(round) && -end - 2.0 * (half - round) < hidden(round) {
                    let normal = scaled(axis, up.signum());
                    Some(Shape::Plane {
                        normal,
                        height: dot(normal, from) + half,
                    })
                } else {
                    None
                };
                (simpler, corner([side, end, -1.0]) - round)
            }
            Shape::Extrusion {
                outline,
                middle,
                half,
                round,
            } => {
                let up = centre[2] - middle;
                // The rounding of the ends begins this far inside.
                let deep = band + round;
                let (kept, across) = self.keep(outline, [centre[0], centre[1]], radius, deep);
                let (side, end) = (across + round, up.abs() - half + round);
                let simpler = if side < hidden(round) && -end - 2.0 * (half - round) < hidden(round)
                {
                    Some(Shape::Plane {
                        normal: [0.0, 0.0, up.signum()],
                        height: up.signum() * middle + half,
                    })
                } else if kept.sides.len() == 1 && end < hidden(round) {
                    let side = self.sides[kept.sides.0 as usize];
                    let [x, y] = side.normal;
                    Some(Shape::Plane {
                        normal: [x, y, 0.0],
                        height: x * side.from[0] + y * side.from[1],
                    })
                } else {
                    (kept.sides != outline.sides).then_some(Shape::Extrusion {
                        outline: kept,
                        middle,
                        half,
                        round,
                    })
                };
                (simpler, corner([side, end, -1.0]) - round)
            }
            Shape::Spun(outline) => {
                let place = [centre[0].hypot(centre[1]), centre[2]];
                let (kept, distance) = self.keep(outline, place, radius, band);
                let only = (kept.sides.len() == 1).then(|| self.sides[kept.sides.0 as usize]);
                let simpler = match only {
                    Some(side) if side.normal[0].abs() < 1e-9 => Some(Shape::Plane {
                        normal: [0.0, 0.0, side.normal[1]],
                        height: side.normal[1] * side.from[1],
                    }),
                    Some(side) if side.normal[0] > 1.0 - 1e-15 => Some(Shape::Rod {
                        from: [0.0; 3],
                        axis: [0.0, 0.0, 1.0],
                        radius: side.from[0],
                    }),
                    _ => (kept.sides != outline.sides).then_some(Shape::Spun(kept)),
                };
                (simpler, distance)
            }
            Shape::Join { blend, parts } => {
                // Several parts can add up their pull, but to less than one more blend.
                let slack = 2.0 * blend;
                let first = self.narrowed.len();
                let (mut nearest, mut distance) = (FAR, FAR);
                for i in parts.range() {
                    let id = self.lists[i];
                    if let Some((middle, size)) = self.around.get(id as usize) {
                        let far = length(minus(centre, *middle)) - size;
                        if far > band + slack + 2.0 * radius {
                            nearest = smaller(nearest, far);
                            distance = smaller(distance, far);
                            continue;
                        }
                    }
                    let part = self.narrow(id, centre, radius, band + slack);
                    self.narrowed.push(part);
                    let pull = if blend > 0.0 {
                        fillet(blend, distance, part.1).0
                    } else {
                        0.0
                    };
                    distance = smaller(distance, part.1) - pull;
                    nearest = smaller(nearest, part.1);
                }
                let limit = smaller(nearest + radius, band) + slack + radius;
                let start = self.lists.len();
                let kept = self.narrowed[first..].iter().filter(|part| part.1 <= limit);
                self.lists.extend(kept.map(|part| part.0));
                self.narrowed.truncate(first);
                let kept = Span(start as u32, self.lists.len() as u32);
                if distance.abs() > band + radius {
                    (None, distance)
                } else if kept.len() == 0 {
                    let beyond = larger(nearest - radius, band);
                    (Some(Shape::Nothing(beyond)), distance)
                } else if kept.len() == 1 {
                    return (self.lists[start], distance);
                } else if self.lists[kept.range()] == self.lists[parts.range()] {
                    self.lists.truncate(start);
                    (None, distance)
                } else {
                    (Some(Shape::Join { blend, parts: kept }), distance)
                }
            }
            Shape::Shrunk { by, body } => {
                let (inner, distance) = self.narrow(body, centre, radius, band + by.abs());
                let simpler = match self.shapes[inner as usize] {
                    Shape::Plane { normal, height } => Some(Shape::Plane {
                        normal,
                        height: height - by,
                    }),
                    Shape::Nothing(value) => Some(Shape::Nothing(value + by)),
                    _ => (inner != body).then_some(Shape::Shrunk { by, body: inner }),
                };
                (simpler, distance + by)
            }
            Shape::Inverse(body) => {
                let (inner, distance) = self.narrow(body, centre, radius, band);
                let simpler = match self.shapes[inner as usize] {
                    Shape::Plane { normal, height } => Some(Shape::Plane {
                        normal: scaled(normal, -1.0),
                        height: -height,
                    }),
                    Shape::Nothing(value) => Some(Shape::Nothing(-value)),
                    Shape::Inverse(body) => return (body, -distance),
                    _ => (inner != body).then_some(Shape::Inverse(inner)),
                };
                (simpler, -distance)
            }
            Shape::Moved { axes, origin, body } => {
                let q = minus(centre, origin);
                let (inner, distance) =
                    self.narrow(body, axes.map(|axis| dot(axis, q)), radius, band);
                let simpler = match self.shapes[inner as usize] {
                    Shape::Plane { normal, height } => {
                        let normal = turned_back(&axes, normal);
                        Some(Shape::Plane {
                            normal,
                            height: height + dot(normal, origin),
                        })
                    }
                    Shape::Rod { from, axis, radius } => Some(Shape::Rod {
                        from: along(origin, turned_back(&axes, from), 1.0),
                        axis: turned_back(&axes, axis),
                        radius,
                    }),
                    Shape::Nothing(value) => Some(Shape::Nothing(value)),
                    _ => (inner != body).then_some(Shape::Moved {
                        axes,
                        origin,
                        body: inner,
                    }),
                };
                (simpler, distance)
            }
            _ => (None, self.distance(id, centre)),
        };
        if distance.abs() > band + radius {
            // Deep inside or far outside.
            let least = larger(distance.abs() - radius, band + 1e-9);
            return (self.put(Shape::Nothing(least.copysign(distance))), distance);
        }
        (simpler.map_or(id, |shape| self.put(shape)), distance)
    }

    /// The sides of an outline that matter near a place, and the distance there.
    fn keep(&mut self, outline: Outline, seen: [f64; 2], radius: f64, band: f64) -> (Outline, f64) {
        let distance = self.across(outline, seen[0], seen[1]);
        let limit = smaller(distance.abs() + radius, band) + radius;
        let start = self.sides.len();
        for i in outline.sides.range() {
            let side = self.sides[i];
            if side.reach(seen[0], seen[1]).0 <= limit * limit {
                self.sides.push(side);
            }
        }
        let sides = Span(start as u32, self.sides.len() as u32);
        if sides.len() == outline.sides.len() {
            self.sides.truncate(start);
            return (outline, distance);
        }
        let inside = distance < 0.0;
        (
            Outline {
                sides,
                seen,
                inside,
            },
            distance,
        )
    }

    pub fn look(&self, id: Id) -> Look {
        let smooth = |radius: f64| Look {
            sharp: false,
            flat: false,
            radius,
        };
        let edged = |edged: bool, look: Look| Look {
            sharp: look.sharp || edged,
            flat: look.flat && edged,
            ..look
        };
        let flat = Look {
            sharp: false,
            flat: true,
            radius: f64::INFINITY,
        };
        match self.shapes[id as usize] {
            Shape::Nothing(_) | Shape::Plane { .. } => flat,
            Shape::Block { half, round, .. } => {
                let thinnest = smaller(smaller(half[0], half[1]), half[2]) + round;
                Look {
                    radius: thinnest,
                    ..edged(round == 0.0, flat)
                }
            }
            Shape::Bar { radius, taper, .. } => smooth(smaller(radius, radius + taper)),
            Shape::Rod { radius, .. } => smooth(radius),
            Shape::Drum {
                half,
                radius,
                round,
                ..
            } => edged(round == 0.0, smooth(smaller(half, radius))),
            Shape::Extrusion {
                outline,
                half,
                round,
                ..
            } => {
                let look = edged(round == 0.0, self.bends(outline));
                Look {
                    radius: smaller(look.radius, half),
                    ..look
                }
            }
            Shape::Spun(outline) => {
                let sides = self.sides[outline.sides.range()].iter();
                let wide = sides.map(|side| larger(side.from[0], side.to[0]));
                let look = self.bends(outline);
                Look {
                    flat: false,
                    radius: wide.fold(look.radius, smaller),
                    ..look
                }
            }
            Shape::Join { blend, parts } => {
                // The bend of a fillet between two faces at a right angle.
                let radius = 0.7 * blend;
                let first = if blend == 0.0 {
                    edged(true, flat)
                } else {
                    smooth(radius)
                };
                let list = &self.lists[parts.range()];
                list.iter()
                    .map(|part| self.look(*part))
                    .fold(first, |a, b| Look {
                        sharp: a.sharp || b.sharp,
                        flat: a.flat && b.flat,
                        radius: smaller(a.radius, b.radius),
                    })
            }
            Shape::Shrunk { body, .. } | Shape::Inverse(body) | Shape::Moved { body, .. } => {
                self.look(body)
            }
        }
    }

    /// How far any face is from being flat between a place and the corners of the cell around it. The rounding of edges does
    /// not count.
    pub fn bend(&self, id: Id, centre: Point, wide: f64) -> f64 {
        match self.shapes[id as usize] {
            Shape::Nothing(_) | Shape::Plane { .. } | Shape::Block { .. } => 0.0,
            Shape::Join { blend: 0.0, parts } => {
                self.lists[parts.range()].iter().fold(0.0, |most, part| {
                    larger(most, self.bend(*part, centre, wide))
                })
            }
            Shape::Shrunk { body, .. } | Shape::Inverse(body) => self.bend(body, centre, wide),
            Shape::Moved { axes, origin, body } => {
                let q = minus(centre, origin);
                self.bend(body, axes.map(|axis| dot(axis, q)), wide)
            }
            Shape::Rod { .. } | Shape::Drum { .. } | Shape::Extrusion { .. } | Shape::Spun(_) => {
                0.375 * wide * wide / self.look(id).radius
            }
            _ => {
                let (distance, slope) = self.slope(id, centre);
                (0..8).fold(0.0, |most, k| {
                    let way = [0, 1, 2].map(|i| (((k >> i) & 1) as f64 - 0.5) * wide);
                    let there = self.distance(id, along(centre, way, 1.0));
                    larger(most, (there - distance - dot(slope, way)).abs())
                })
            }
        }
    }

    fn bends(&self, outline: Outline) -> Look {
        let sides = &self.sides[outline.sides.range()];
        let radius = sides
            .iter()
            .map(|side| smaller(side.radius[0], side.radius[1]))
            .fold(f64::INFINITY, smaller);
        let radius = if sides.len() > 1 {
            radius
        } else {
            f64::INFINITY
        };
        Look {
            sharp: sides.len() > 1 && sides.iter().any(|side| side.sharp[0] || side.sharp[1]),
            flat: radius == f64::INFINITY,
            radius,
        }
    }

    pub fn is_nothing(&self, id: Id) -> bool {
        matches!(self.shapes[id as usize], Shape::Nothing(_))
    }

    /// How much is stored, to be given to `forget` later.
    pub fn mark(&self) -> [usize; 3] {
        [self.shapes.len(), self.lists.len(), self.sides.len()]
    }

    /// Drops everything stored since then.
    pub fn forget(&mut self, [shapes, lists, sides]: [usize; 3]) {
        self.shapes.truncate(shapes);
        self.lists.truncate(lists);
        self.sides.truncate(sides);
    }
}

/// Which of the two flat ends pass by a point that is `up` from the middle: 1, -1 or both.
fn ends(side: f64, up: f64, half: f64, near: f64) -> impl Iterator<Item = f64> {
    let least = larger(side, up.abs() - half) - near;
    [1.0, -1.0]
        .into_iter()
        .filter(move |way| up * way - half >= least)
}
