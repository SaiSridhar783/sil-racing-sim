//! How much light reaches a point, judged by how close other surfaces are above it.

use crate::body::{Bodies, Id, Point, along};

/// How far to look for things that keep the light away, metres, and how much each distance counts. The first look is exact,
/// the others read a coarse map.
pub const CLOSE: f64 = 0.006;
const CLOSE_WEIGHT: f64 = 0.4;
const FAR: [(f64, f64); 2] = [(0.018, 0.32), (0.045, 0.28)];
/// The map is measured in blocks of so many cells of this size.
const BLOCK: usize = 8;
const MAP_CELL: f64 = 0.009;

pub struct Shade {
    size: [usize; 3],
    start: Point,
    values: Vec<f32>,
}

impl Shade {
    pub fn new(bodies: &mut Bodies, body: Id, low: Point, high: Point) -> Shade {
        let margin = FAR[1].0;
        let cells = |i: usize| ((high[i] - low[i] + 2.0 * margin) / MAP_CELL) as usize + 2;
        let size = [0, 1, 2].map(cells);
        let mut shade = Shade {
            size,
            start: low.map(|v| v - margin),
            values: vec![0.0; size[0] * size[1] * size[2]],
        };
        for z in (0..size[2]).step_by(BLOCK) {
            for y in (0..size[1]).step_by(BLOCK) {
                for x in (0..size[0]).step_by(BLOCK) {
                    shade.measure(bodies, body, [x, y, z], BLOCK);
                }
            }
        }
        shade
    }

    fn measure(&mut self, bodies: &mut Bodies, body: Id, at: [usize; 3], size: usize) {
        let half = (size - 1) as f64 / 2.0;
        let centre = [0, 1, 2].map(|i| self.start[i] + (at[i] as f64 + half) * MAP_CELL);
        let mark = bodies.mark();
        let radius = 0.8661 * (size - 1) as f64 * MAP_CELL * bodies.steepest;
        let (body, _) = bodies.narrow(body, centre, radius, FAR[1].0);
        if size > 2 && !bodies.is_nothing(body) {
            for k in 0..8 {
                let next = [0, 1, 2].map(|i| at[i] + ((k >> i) & 1) * size / 2);
                if (0..3).all(|i| next[i] < self.size[i]) {
                    self.measure(bodies, body, next, size / 2);
                }
            }
        } else {
            let end = [0, 1, 2].map(|i| (at[i] + size).min(self.size[i]));
            for z in at[2]..end[2] {
                for y in at[1]..end[1] {
                    for x in at[0]..end[0] {
                        let place = [x, y, z];
                        let p = [0, 1, 2].map(|i| self.start[i] + place[i] as f64 * MAP_CELL);
                        let index = x + self.size[0] * (y + self.size[1] * z);
                        self.values[index] = bodies.distance(body, p) as f32;
                    }
                }
            }
        }
        bodies.forget(mark);
    }

    /// The distance at any place, between the points of the map around it.
    fn read(&self, p: Point) -> f64 {
        let at = [0, 1, 2]
            .map(|i| ((p[i] - self.start[i]) / MAP_CELL).clamp(0.0, (self.size[i] - 2) as f64));
        let [x, y, z] = at.map(|v| v as usize);
        let share = at.map(|v| v.fract());
        let (row, layer) = (self.size[0], self.size[0] * self.size[1]);
        let index = x + row * y + layer * z;
        let mix = |a: f64, b: f64, t: f64| a + (b - a) * t;
        let line = |from: usize| {
            mix(
                f64::from(self.values[from]),
                f64::from(self.values[from + 1]),
                share[0],
            )
        };
        let sheet = |from: usize| mix(line(from), line(from + row), share[1]);
        mix(sheet(index), sheet(index + layer), share[2])
    }

    /// The share of the sky that a point on the surface sees. `body` has to be exact up to CLOSE around it.
    pub fn open(&self, bodies: &Bodies, body: Id, p: Point, normal: Point) -> f64 {
        let share = |distance: f64, reach: f64| (distance / reach).clamp(0.0, 1.0);
        let close = bodies.distance(body, along(p, normal, CLOSE));
        FAR.iter().fold(
            CLOSE_WEIGHT * share(close, CLOSE),
            |sum, (reach, weight)| {
                sum + weight * share(self.read(along(p, normal, *reach)), *reach)
            },
        )
    }
}
