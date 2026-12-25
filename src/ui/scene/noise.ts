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

const ease = (f: number) => f * f * (3 - 2 * f);

/**
 * Smooth noise, 0..1, one bump per unit.
 * Called millions of times while the page loads, so it makes no arrays.
 */
function bumps(x: number, y: number, seed: number): number {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const u = ease(x - i);
  const v = ease(y - j);
  const low = lattice(i, j, seed) * (1 - u) + lattice(i + 1, j, seed) * u;
  const high = lattice(i, j + 1, seed) * (1 - u) + lattice(i + 1, j + 1, seed) * u;
  return low * (1 - v) + high * v;
}

/** Octaves of smooth noise, 0..1 with a mean of 0.5: hills, clouds, patches of dry grass. */
export function clouds(x: number, y: number, seed: number, octaves: number): number {
  let sum = 0;
  let weight = 0;
  for (let octave = 0, size = 1; octave < octaves; octave++, size *= 2) {
    sum += bumps(x * size, y * size, seed + octave) / size;
    weight += 1 / size;
  }
  return sum / weight;
}

/** The value that this share of the others lies below. Sorts only the values close to it, because sorting all takes too long. */
function quantile(values: Float32Array, share: number): number {
  const groups = new Uint32Array(1025);
  const groupOf = (value: number) => Math.floor(value * 1024);
  for (const value of values) groups[groupOf(value)]++;
  let rest = Math.floor(values.length * share);
  let group = 0;
  while (rest >= groups[group]) rest -= groups[group++];
  return values.filter((value) => groupOf(value) === group).sort()[rest];
}

/** Spreads the values over 0..255 so that shaders can rely on their contrast. */
function stretched(values: Float32Array): Float32Array {
  const [low, high] = [quantile(values, 0.01), quantile(values, 0.99)];
  return values.map((v) => Math.min(255, Math.max(0, ((v - low) / (high - low)) * 255)));
}

const SIZE = 512;

/** lattice() for every whole coordinate of a square, row by row. */
const table = (cells: number, seed: number) => Float64Array.from({ length: cells * cells }, (_, i) => lattice(i % cells, Math.floor(i / cells), seed));

/** clouds() for a whole texture that is `period` units wide and repeats after that. Looks up what clouds() would work out again for every pixel. */
function paintClouds(period: number, seed: number, octaves: number): Float32Array {
  const sum = new Float64Array(SIZE * SIZE);
  let weight = 0;
  for (let octave = 0, size = 1; octave < octaves; octave++, size *= 2) {
    const cells = period * size;
    const heights = table(cells, seed + octave);
    const from = Uint32Array.from({ length: SIZE }, (_, i) => Math.floor((i * cells) / SIZE));
    const share = Float64Array.from(from, (cell, i) => ease((i * cells) / SIZE - cell));
    for (let y = 0; y < SIZE; y++) {
      const [south, north, v] = [from[y] * cells, ((from[y] + 1) % cells) * cells, share[y]];
      for (let x = 0; x < SIZE; x++) {
        const west = from[x];
        const east = west + 1 === cells ? 0 : west + 1;
        const u = share[x];
        const low = heights[south + west] * (1 - u) + heights[south + east] * u;
        const high = heights[north + west] * (1 - u) + heights[north + east] * u;
        sum[y * SIZE + x] += (low * (1 - v) + high * v) / size;
      }
    }
    weight += 1 / size;
  }
  return Float32Array.from(sum, (value) => value / weight);
}

/** Distance to the nearest of one random point per unit square, 0 at a point and about 1 far from any. */
function paintPebbles(cells: number, seed: number): Float32Array {
  const [across, up] = [table(cells, seed), table(cells, seed + 1)];
  const out = new Float32Array(SIZE * SIZE);
  for (let at = 0; at < out.length; at++) {
    const x = ((at % SIZE) * cells) / SIZE;
    const y = (Math.floor(at / SIZE) * cells) / SIZE;
    const i = Math.floor(x);
    const j = Math.floor(y);
    let nearest = 4;
    for (let b = j - 1; b <= j + 1; b++) {
      const row = ((b + cells) % cells) * cells;
      for (let a = i - 1; a <= i + 1; a++) {
        const point = row + ((a + cells) % cells);
        nearest = Math.min(nearest, (a + across[point] - x) ** 2 + (b + up[point] - y) ** 2);
      }
    }
    out[at] = Math.min(1, Math.sqrt(nearest));
  }
  return out;
}

/**
 * One texture feeds every natural surface. Red: grain. Green and alpha: two unrelated clouds. Blue: pebbles.
 * It repeats after one unit of texture coordinates; shaders mix several scales so that the eye does not find the repeat.
 */
function paintGrain(): DataTexture {
  const channels = [paintClouds(128, 1, 2), paintClouds(5, 11, 5), paintPebbles(44, 21), paintClouds(3, 31, 4)].map(stretched);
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
