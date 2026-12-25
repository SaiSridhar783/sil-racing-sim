//! Castings for the teardown view: takes a body described by src/ui/teardown/sculpt.ts and gives back triangles.

mod body;
mod mesh;
mod shade;

pub use body::{Bodies, Id, Point};
pub use mesh::{Casting, pour};

/// Exports for the host. Sound because an instance is single threaded and never calls out.
#[cfg(target_arch = "wasm32")]
mod abi {
    use crate::{Bodies, Casting, Id, pour};

    static mut WORDS: Vec<f64> = vec![];
    static mut ANSWER: Result<Casting, String> = Err(String::new());
    /// Addresses and lengths of what the last call produced.
    static mut RESULT: [usize; 7] = [0; 7];

    fn get<T>(place: *mut T) -> &'static mut T {
        unsafe { &mut *place }
    }

    /// Where the host writes bodies: `count` numbers.
    #[unsafe(no_mangle)]
    extern "C" fn words(count: usize) -> *mut f64 {
        let words = get(&raw mut WORDS);
        words.clear();
        words.resize(count, 0.0);
        words.as_mut_ptr()
    }

    /// Reads the lowest corner, the highest corner, the body and `machined` more bodies. Returns the number of points and
    /// where they are, their light and their brightness, then the number of triangle corners and where they are. If something is
    /// wrong the last number is the length of a complaint, which then lies in the place of the points.
    #[unsafe(no_mangle)]
    extern "C" fn cast(cell: f64, machined: usize) -> *const usize {
        let (corners, rest) = get(&raw mut WORDS).split_at(6);
        let corner = |from: usize| [corners[from], corners[from + 1], corners[from + 2]];
        let mut words = rest.iter();
        let mut bodies = Bodies::new();
        let body = bodies.read(&mut words);
        let machined: Vec<Id> = (0..machined).map(|_| bodies.read(&mut words)).collect();
        // What came out last time goes first, so that both never have to fit.
        let answer = get(&raw mut ANSWER);
        *answer = Err(String::new());
        *answer = pour(&mut bodies, body, &machined, corner(0), corner(3), cell);
        let result = get(&raw mut RESULT);
        *result = match answer {
            Ok(casting) => [
                casting.points.len(),
                casting.points.as_ptr() as usize,
                casting.light.as_ptr() as usize,
                casting.marks.as_ptr() as usize,
                casting.triangles.len(),
                casting.triangles.as_ptr() as usize,
                0,
            ],
            Err(complaint) => [0, complaint.as_ptr() as usize, 0, 0, 0, 0, complaint.len()],
        };
        result.as_ptr()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    /// 40 x 30 x 20 mm, edges rounded by 2 mm.
    const BLOCK: [f64; 8] = [0.0, 0.0, 0.0, 0.0, 0.018, 0.013, 0.008, 0.002];
    /// 100 x 60 x 40 mm with sharp edges and a hole of 20 mm radius down its middle, tilted by 45 degrees about x.
    const TILTED: [f64; 33] = {
        const HALF: f64 = std::f64::consts::FRAC_1_SQRT_2;
        [
            10.0, 1.0, 0.0, 0.0, 0.0, HALF, HALF, 0.0, -HALF, HALF, 0.0, 0.0, 0.0, // moved
            6.0, 0.0, 1.0, // carve
            0.0, 0.0, 0.0, 0.0, 0.05, 0.03, 0.02, 0.0, // block
            2.0, -0.06, 0.0, 0.0, 0.06, 0.0, 0.0, 0.01, 0.0, // drum
        ]
    };

    /// A body, and what came out when it was poured between -reach and reach. `machined` are bodies in the same form.
    struct Poured {
        bodies: Bodies,
        body: Id,
        casting: Casting,
    }

    fn pour_all(words: &[f64], machined: &[f64], reach: [f64; 3], cell: f64) -> Poured {
        let mut bodies = Bodies::new();
        let body = bodies.read(&mut words.iter());
        let cut: Vec<Id> = (!machined.is_empty())
            .then(|| bodies.read(&mut machined.iter()))
            .into_iter()
            .collect();
        let casting = pour(&mut bodies, body, &cut, reach.map(|v| -v), reach, cell).unwrap();
        let mut bodies = Bodies::new();
        let body = bodies.read(&mut words.iter());
        Poured {
            bodies,
            body,
            casting,
        }
    }

    fn drilled() -> Poured {
        // A carve without blend: the block, then one hole of 5 mm radius along z.
        let hole = [2.0, 0.0, 0.0, -0.02, 0.0, 0.0, 0.02, 0.005, 0.0];
        let words = [&[6.0, 0.0, 1.0], &BLOCK[..], &hole[..]].concat();
        pour_all(&words, &[], [0.02, 0.015, 0.01], 0.0021)
    }

    impl Poured {
        fn corners(&self) -> impl Iterator<Item = [Point; 3]> {
            let point = |i: u32| self.casting.points[i as usize].map(f64::from);
            let triangles = self.casting.triangles.as_chunks::<3>().0;
            triangles.iter().map(move |t| t.map(point))
        }

        fn volume(&self) -> f64 {
            self.corners()
                .map(|[a, b, c]| body::dot(a, mesh::cross(b, c)) / 6.0)
                .sum()
        }

        /// Whether every side of a triangle is shared with one that runs the other way.
        fn closed(&self) -> bool {
            let mut sides: HashMap<[[u64; 3]; 2], i32> = HashMap::new();
            for t in self.corners() {
                let [a, b, c] = t.map(|p| p.map(f64::to_bits));
                for (from, to) in [(a, b), (b, c), (c, a)] {
                    *sides.entry([from, to]).or_default() += 1;
                    *sides.entry([to, from]).or_default() -= 1;
                }
            }
            sides.values().all(|balance| *balance == 0)
        }

        /// The largest distance of any triangle from the surface, looked at in its corners, sides and middle.
        fn off(&self) -> f64 {
            let distance = |p: Point| self.bodies.distance(self.body, p).abs();
            let mix = |a: Point, b: Point| [0, 1, 2].map(|i| (a[i] + b[i]) / 2.0);
            self.corners()
                .flat_map(|[a, b, c]| [a, mix(a, b), mix(b, c), mix(c, a), mix(a, mix(b, c))])
                .map(distance)
                .fold(0.0, f64::max)
        }

        /// The share of the surface on triangles that look elsewhere than the light on one of their corners says.
        fn misled(&self) -> f64 {
            let (mut wrong, mut all) = (0.0, 0.0);
            let triangles = self.casting.triangles.as_chunks::<3>().0;
            for ([a, b, c], t) in self.corners().zip(triangles) {
                let facing = mesh::cross(body::minus(b, a), body::minus(c, a));
                let size = body::length(facing);
                all += size;
                let agrees = |i: &u32| {
                    let [x, y, z, _] = self.casting.light[*i as usize].map(f64::from);
                    body::dot([x, y, z], facing) > 0.8 * size
                };
                if !t.iter().all(agrees) {
                    wrong += size;
                }
            }
            wrong / all
        }
    }

    #[test]
    fn a_block_with_a_hole_has_the_right_volume() {
        let whole = pour_all(&BLOCK, &[], [0.02, 0.015, 0.01], 0.0021);
        // Rounding the twelve edges by r takes (1 - pi / 4) r^2 off each, less where they meet.
        let block = 40.0 * 30.0 * 20.0 - (1.0 - 0.785) * 4.0 * 4.0 * (36.0 + 26.0 + 16.0);
        assert!((whole.volume() * 1e9 / block - 1.0).abs() < 0.01);
        assert!((drilled().volume() * 1e9 / (block - 78.54 * 20.0) - 1.0).abs() < 0.01);
    }

    #[test]
    fn a_tilted_block_with_a_hole_is_closed_and_keeps_its_edges() {
        let cell = 0.0035;
        let casting = pour_all(&TILTED, &[], [0.05; 3], cell);
        assert!(casting.closed());
        // Cells are left whole while the surface stays within a ninth of one.
        assert!(casting.off() < cell / 9.0, "{}", casting.off() / cell);
        assert!(casting.misled() < 1e-3, "{}", casting.misled());
    }

    #[test]
    fn faces_keep_their_own_light_at_the_rim_of_a_hole() {
        let casting = drilled();
        assert!(casting.closed());
        assert!(casting.misled() < 0.01, "{}", casting.misled());
        // All corners of triangles on top look straight up, also those on the rim.
        let triangles = casting.casting.triangles.as_chunks::<3>().0;
        let on_top = |t: &[Point; 3]| {
            t.iter()
                .all(|p| p[2] > 0.009_999 && p[0].abs() < 0.0179 && p[1].abs() < 0.0129)
        };
        let up = |t: &[u32; 3]| {
            t.iter()
                .all(|i| casting.casting.light[*i as usize][2] > 0.9999)
        };
        let top = casting
            .corners()
            .zip(triangles)
            .filter(|(p, _)| on_top(p))
            .map(|(_, t)| t)
            .collect::<Vec<_>>();
        assert!(top.len() > 50);
        assert!(top.into_iter().all(up));
    }
    #[test]
    fn odd_bodies_are_closed_and_made_of_numbers() {
        let ball = [1.0, 0.01, 0.0, 0.0, 0.01, 0.0, 0.0, 0.008, 0.008];
        let spike = [1.0, 0.0, 0.0, 0.0, 0.03, 0.0, 0.0, 0.01, 0.0];
        let point = [2.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.01, 0.0];
        let skin = [&[8.0, 0.0002], &BLOCK[..]].concat();
        let swollen = [&[5.0, 0.02, 4.0], &BLOCK[..], &BLOCK, &BLOCK, &BLOCK].concat();
        let empty = [&[6.0, 0.0, 1.0], &BLOCK[..], &[5.0, 0.0, 0.0]].concat();
        for words in [&ball[..], &spike, &point, &BLOCK, &skin, &swollen, &empty] {
            for cell in [0.001, 0.004, 0.02] {
                let casting = pour_all(words, &[], [0.03, 0.015, 0.01], cell);
                assert!(casting.closed(), "{words:?} at {cell}");
                let numbers = casting
                    .casting
                    .light
                    .iter()
                    .flatten()
                    .chain(casting.casting.points.iter().flatten());
                assert!(
                    numbers.into_iter().all(|v| v.is_finite()),
                    "{words:?} at {cell}"
                );
            }
        }
    }

    #[test]
    fn cells_that_are_far_too_small_are_refused() {
        let mut bodies = Bodies::new();
        let body = bodies.read(&mut BLOCK.iter());
        assert!(pour(&mut bodies, body, &[], [-1.0; 3], [1.0; 3], 1e-8).is_err());
    }
}
