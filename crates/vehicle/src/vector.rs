//! Just enough algebra for one rigid body.

pub type Vector = [f64; 3];
/// w x y z, body to world.
pub type Quaternion = [f64; 4];

pub fn add(a: Vector, b: Vector) -> Vector {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}

pub fn scale(a: Vector, k: f64) -> Vector {
    a.map(|component| component * k)
}

pub fn dot(a: Vector, b: Vector) -> f64 {
    a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
}

pub fn cross(a: Vector, b: Vector) -> Vector {
    [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    ]
}

pub fn length(a: Vector) -> f64 {
    dot(a, a).sqrt()
}

/// Turn by `angle` about body axis 0, 1 or 2.
pub fn turn(axis: usize, angle: f64) -> Quaternion {
    let (sin, cos) = (0.5 * angle).sin_cos();
    let mut turned = [cos, 0.0, 0.0, 0.0];
    turned[axis + 1] = sin;
    turned
}

/// `a` followed by `b`, where `b` is expressed in the axes `a` has already turned.
pub fn then([w, x, y, z]: Quaternion, b: Quaternion) -> Quaternion {
    [
        w * b[0] - x * b[1] - y * b[2] - z * b[3],
        w * b[1] + x * b[0] + y * b[3] - z * b[2],
        w * b[2] - x * b[3] + y * b[0] + z * b[1],
        w * b[3] + x * b[2] - y * b[1] + z * b[0],
    ]
}

/// Attitude after turning at body rates `rates` for `dt`.
pub fn integrate(attitude: Quaternion, rates: Vector, dt: f64) -> Quaternion {
    let [x, y, z] = scale(rates, 0.5 * dt);
    let turned = then(attitude, [1.0, x, y, z]);
    let size = turned.iter().map(|q| q * q).sum::<f64>().sqrt();
    turned.map(|q| q / size)
}

/// Rows of the matrix that takes body components to world components.
#[derive(Clone, Copy)]
pub struct Rotation([Vector; 3]);

impl Rotation {
    pub fn new([w, x, y, z]: Quaternion) -> Self {
        Self([
            [
                1.0 - 2.0 * (y * y + z * z),
                2.0 * (x * y - w * z),
                2.0 * (x * z + w * y),
            ],
            [
                2.0 * (x * y + w * z),
                1.0 - 2.0 * (x * x + z * z),
                2.0 * (y * z - w * x),
            ],
            [
                2.0 * (x * z - w * y),
                2.0 * (y * z + w * x),
                1.0 - 2.0 * (x * x + y * y),
            ],
        ])
    }

    pub fn to_world(self, v: Vector) -> Vector {
        self.0.map(|row| dot(row, v))
    }

    pub fn to_body(self, v: Vector) -> Vector {
        let [a, b, c] = self.0;
        add(add(scale(a, v[0]), scale(b, v[1])), scale(c, v[2]))
    }
}
