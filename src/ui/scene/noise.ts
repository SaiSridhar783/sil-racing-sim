// Repeatable randomness for everything procedural. The picture is the same on every visit.

import { DataTexture, LinearFilter, LinearMipmapLinearFilter, RepeatWrapping } from "three";

/** mulberry32 */
export function randomiser(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The same number for the same whole coordinates, 0..1. */
function lattice(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(seed, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const wrap = (k: number, period: number) => (period === 0 ? k : ((k % period) + period) % period);
const ease = (f: number) => f * f * (3 - 2 * f);

/**
 * Smooth noise, 0..1, one bump per unit. With `period`, it repeats after that many units.
 * Called millions of times while the page loads, so it makes no arrays.
 */
function bumps(x: number, y: number, seed: number, period = 0): number {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const u = ease(x - i);
  const v = ease(y - j);
  const west = wrap(i, period);
  const east = wrap(i + 1, period);
  const south = wrap(j, period);
  const north = wrap(j + 1, period);
  const low = lattice(west, south, seed) * (1 - u) + lattice(east, south, seed) * u;
  const high = lattice(west, north, seed) * (1 - u) + lattice(east, north, seed) * u;
  return low * (1 - v) + high * v;
}

/** Octaves of smooth noise, 0..1 with a mean of 0.5: hills, clouds, patches of dry grass. */
export function clouds(x: number, y: number, seed: number, octaves = 4, period = 0): number {
  let sum = 0;
  let weight = 0;
  for (let octave = 0, size = 1; octave < octaves; octave++, size *= 2) {
    sum += bumps(x * size, y * size, seed + octave, period * size) / size;
    weight += 1 / size;
  }
  return sum / weight;
}

/** Distance to the nearest of one random point per unit square, 0 at a point and about 1 far from any. */
function pebbles(x: number, y: number, seed: number, period: number): number {
  let nearest = 4;
  const [i, j] = [Math.floor(x), Math.floor(y)];
  for (let a = i - 1; a <= i + 1; a++) {
    for (let b = j - 1; b <= j + 1; b++) {
      const [c, d] = [(a + period) % period, (b + period) % period];
      nearest = Math.min(nearest, (a + lattice(c, d, seed) - x) ** 2 + (b + lattice(c, d, seed + 1) - y) ** 2);
    }
  }
  return Math.min(1, Math.sqrt(nearest));
}

/** Spreads the values over 0..255 so that shaders can rely on their contrast. */
function stretched(values: Float32Array): Float32Array {
  const sorted = values.slice().sort();
  const [low, high] = [sorted[Math.floor(sorted.length * 0.01)], sorted[Math.floor(sorted.length * 0.99)]];
  return values.map((v) => Math.min(255, Math.max(0, ((v - low) / (high - low)) * 255)));
}

const SIZE = 512;

/**
 * One texture feeds every natural surface. Red: grain. Green and alpha: two unrelated clouds. Blue: pebbles.
 * It repeats after one unit of texture coordinates; shaders mix several scales so that the eye does not find the repeat.
 */
function paintGrain(): DataTexture {
  const sample = (value: (u: number, v: number) => number) =>
    stretched(new Float32Array(SIZE * SIZE).map((_, i) => value((i % SIZE) / SIZE, Math.floor(i / SIZE) / SIZE)));
  const channels = [
    sample((u, v) => clouds(u * 128, v * 128, 1, 2, 128)),
    sample((u, v) => clouds(u * 5, v * 5, 11, 5, 5)),
    sample((u, v) => pebbles(u * 44, v * 44, 21, 44)),
    sample((u, v) => clouds(u * 3, v * 3, 31, 4, 3)),
  ];
  const data = new Uint8Array(SIZE * SIZE * 4);
  for (let i = 0; i < data.length; i++) data[i] = channels[i & 3][i >> 2];
  const texture = new DataTexture(data, SIZE, SIZE);
  texture.wrapS = texture.wrapT = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

export const grain = { value: paintGrain() };
