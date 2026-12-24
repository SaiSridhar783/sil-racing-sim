//! Seeded randomness, the only kind there is here: the same seed gives the same run.

pub struct Noise(u64);

impl Noise {
    pub fn new(seed: f64) -> Self {
        Self(seed.to_bits())
    }

    /// Even over 0..1 (SplitMix64).
    pub fn uniform(&mut self) -> f64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        (z >> 11) as f64 / (1u64 << 53) as f64
    }

    /// Even over -size..size.
    pub fn within(&mut self, size: f64) -> f64 {
        size * (2.0 * self.uniform() - 1.0)
    }

    /// Bell-shaped, standard deviation `size` (Box-Muller).
    pub fn bell(&mut self, size: f64) -> f64 {
        let radius = (-2.0 * (1.0 - self.uniform()).ln()).sqrt();
        size * radius * (std::f64::consts::TAU * self.uniform()).cos()
    }
}
