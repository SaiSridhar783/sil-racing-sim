// Trees: upright cards that turn towards the camera. Their texture holds the shape of the crown, not its colour, so the
// sun lights each one from the right side whichever way it is seen.

import {
  Color,
  DataTexture,
  InstancedBufferAttribute,
  InstancedBufferGeometry,
  LinearFilter,
  LinearMipmapLinearFilter,
  MathUtils,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
} from "three";
import type { Land } from "./land.ts";
import { woodland } from "./land.ts";
import type { Site } from "./ground.ts";
import { SUN, SUNLIGHT } from "./light.ts";
import { randomiser } from "./noise.ts";

const CELL = 256;
const LEAVES = 11000;
interface Species {
  /** Height range, m. */
  height: [number, number];
  /** Width of the card over its height. */
  width: number;
  trunk: number;
  /** Radius of the crown at a height, both 0..1. */
  outline(up: number): number;
  /** Size of a clump of leaves, pixels. */
  leaf: number;
  /** Boughs that stand out of the crown, or 0 for a smooth one. */
  boughs: number;
}

const SPECIES: readonly Species[] = [
  // oak, ash, poplar, spruce, hedge
  { height: [11, 16], width: 1.05, trunk: 0.14, leaf: 6, boughs: 17, outline: (up) => 0.8 * Math.sqrt(Math.max(0, 1 - (2 * up - 0.95) ** 2)) },
  { height: [14, 21], width: 0.72, trunk: 0.17, leaf: 5, boughs: 24, outline: (up) => 0.82 * Math.sqrt(Math.max(0, 1 - (1.9 * up - 0.8) ** 2)) },
  { height: [15, 23], width: 0.36, trunk: 0.08, leaf: 5, boughs: 0, outline: (up) => 0.9 * Math.sqrt(Math.max(0, Math.sin(Math.PI * Math.min(1, up * 0.92 + 0.06)))) },
  { height: [13, 21], width: 0.46, trunk: 0.06, leaf: 5, boughs: 0, outline: (up) => 0.95 * (1 - up) ** 0.85 * (0.66 + 0.34 * Math.abs(Math.sin(up * 24))) },
  { height: [2.5, 5], width: 1.7, trunk: 0, leaf: 9, boughs: 12, outline: (up) => 0.85 * Math.sqrt(Math.max(0, 1 - up ** 2.4)) },
];

/** -1..1 as 0..255 */
const byte = (value: number) => MathUtils.clamp(127.5 + 127.5 * value, 0, 255);

/** Red, green: normal to the right and up. Blue: 0 bark .. 1 lit outer leaves. Alpha: coverage. */
function crowns(): DataTexture {
  const width = CELL * SPECIES.length;
  const texture = new DataTexture(new Uint8Array(width * CELL * 4), width, CELL);
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  return texture;
}

/** Fills the empty texture of a new tree material. Takes long, so it waits for a moment when nothing else could go on. */
export function paintCrowns({ uniforms }: ShaderMaterial): void {
  const texture: DataTexture = uniforms.crowns.value;
  const { width } = texture.image;
  const data = texture.image.data as Uint8Array;
  const depth = new Float32Array(width * CELL).fill(-1);
  const random = randomiser(17);
  SPECIES.forEach((species, k) => {
    const put = (x: number, y: number, z: number, right: number, up: number, tone: number) => {
      const column = Math.round(x);
      const row = Math.round(y);
      if (column < 2 || column >= CELL - 2 || row < 0 || row >= CELL - 2) return;
      const at = row * width + k * CELL + column;
      if (z <= depth[at]) return;
      depth[at] = z;
      data[at * 4] = byte(right);
      data[at * 4 + 1] = byte(up);
      data[at * 4 + 2] = byte(tone * 2 - 1);
      data[at * 4 + 3] = 255;
    };
    const floor = species.trunk * CELL;
    for (let y = 0; y < floor + CELL * 0.3; y++) {
      const half = species.trunk === 0 ? 0 : 5 - 2.5 * (y / CELL);
      for (let x = -half; x <= half; x++) put(CELL / 2 + x, y, 0, x / (half + 1), 0, 0.02);
    }
    // Points on the surface of a solid of revolution. Boughs are balls sitting there, with leaves all over them.
    const onCrown = (depth: number) => {
      const up = random();
      const around = random() * Math.PI;
      const radius = species.outline(up) * depth;
      return { up, across: Math.cos(around) * radius, towards: Math.sin(around) * radius };
    };
    const boughs = Array.from({ length: species.boughs }, () => ({ ...onCrown(0.8), size: 0.2 + 0.16 * random() }));
    const squash = 0.55 * Math.min(1, species.width);
    for (const bough of boughs) bough.up = MathUtils.clamp(bough.up, bough.size * squash, 0.97 - bough.size * squash);
    for (let i = 0; i < LEAVES; i++) {
      const spot = onCrown(0.6 + 0.4 * Math.sqrt(random()));
      const bough = boughs[i % (boughs.length + 1)];
      if (bough) {
        const [angle, height] = [random() * Math.PI, random() * 2 - 1];
        const loose = bough.size * (0.8 + 0.35 * random());
        const round = Math.sqrt(1 - height * height) * loose;
        spot.across = bough.across + Math.cos(angle) * round;
        spot.towards = bough.towards + Math.sin(angle) * round;
        spot.up = Math.max(0, bough.up + height * loose * squash);
      }
      const { up, across, towards } = spot;
      const cx = CELL / 2 + across * (CELL / 2 - 10);
      const cy = floor + up * (CELL - floor - 12);
      const size = species.leaf * (0.5 + random() * 0.7);
      // Leaves deep inside, and under a bough, are in the dark.
      const open = MathUtils.clamp(0.25 + 0.75 * towards + (bough ? (0.8 * (up - bough.up)) / bough.size : 0.1), 0, 1);
      for (let y = -size; y <= size; y++) {
        for (let x = -size; x <= size; x++) {
          const round = 1 - (x * x + y * y) / (size * size);
          if (round < 0.12 + 0.3 * random()) continue;
          const tone = 0.3 + 0.45 * open + 0.25 * Math.sqrt(round) * random();
          put(cx + x, cy + y, towards + 0.12 * round, across * 0.75 + (0.45 * x) / size, (up - 0.45) * 0.9 + (0.45 * y) / size, tone);
        }
      }
    }
  });
  // Neutral values around the crown, or its rim would turn dark in the smaller copies of the texture.
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] === 0) data.set([128, 128, 128], i);
  texture.needsUpdate = true;
}

const vertexShader = /* glsl */ `
attribute vec4 stem;
attribute vec4 look;
attribute vec3 leaves;
varying vec2 at;
varying vec3 tint, east;
#include <fog_pars_vertex>
void main() {
  vec2 towards = normalize(cameraPosition.xy - stem.xy);
  east = vec3(-towards.y, towards.x, 0.0);
  at = vec2((uv.x + look.y) / ${SPECIES.length}.0, uv.y);
  tint = leaves;
  vec3 world = stem.xyz + east * position.x * look.x * look.z + vec3(0.0, 0.0, (position.y + 0.5) * look.x - 0.15);
  vec4 mvPosition = viewMatrix * vec4(world, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;

const fragmentShader = /* glsl */ `
uniform sampler2D crowns;
uniform vec3 sun, sunlight;
varying vec2 at;
varying vec3 tint, east;
#include <fog_pars_fragment>
void main() {
  vec4 crown = texture2D(crowns, at);
  // Smaller copies of the texture lose thin parts, so the threshold drops with them.
  float level = clamp(log2(max(length(dFdx(at * vec2(${SPECIES.length * CELL}.0, ${CELL}.0))), 1.0)), 0.0, 4.0);
  float cover = (crown.a - 0.5 + 0.06 * level) / max(fwidth(crown.a), 0.02) + 0.5;
  if (cover < 0.05) discard;
  vec2 n = crown.rg * 2.0 - 1.0;
  vec3 towards = cross(east, vec3(0.0, 0.0, 1.0));
  vec3 normal = normalize(east * n.x + vec3(0.0, 0.0, n.y) + towards * sqrt(max(0.05, 1.0 - dot(n, n))));
  float facing = dot(normal, sun);
  vec3 albedo = mix(vec3(0.07, 0.055, 0.04), tint, smoothstep(0.1, 0.3, crown.b)) * (0.25 + 1.05 * crown.b * crown.b);
  // Leaves let some light through, which keeps the shaded side green.
  vec3 light = sunlight * (2.5 * max(facing * 0.8 + 0.2, 0.0) + 0.25) + vec3(0.34, 0.45, 0.6) * (0.8 + 0.5 * normal.z);
  gl_FragColor = vec4(albedo * light, clamp(cover, 0.0, 1.0));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

export function createTreeMaterial(): ShaderMaterial {
  const uniforms = {
    ...UniformsUtils.clone(UniformsLib.fog),
    crowns: { value: crowns() },
    sun: { value: SUN },
    sunlight: { value: SUNLIGHT },
  };
  return new ShaderMaterial({ uniforms, vertexShader, fragmentShader, fog: true, alphaToCoverage: true });
}

/** `shares` = running totals of oak, ash, poplar and spruce; the rest is hedge. */
const pickSpecies = (shares: readonly number[], roll: number) => shares.filter((share) => roll >= share).length;
const [SPRUCE, HEDGE] = [3, 4];

export interface Tree {
  x: number;
  y: number;
  z: number;
  height: number;
  species: number;
  radius: number;
}

const CANDIDATES = 34000;
const LIMIT = 4200;

/** Woods, copses and hedges around the site. `open` keeps places clear: buildings, and what the cameras look through. */
export function plantTrees(site: Site, land: Land, open: (x: number, y: number) => boolean): Tree[] {
  const random = randomiser(23);
  const { west, east, south, north } = site.bounds;
  const spread = 380;
  const trees: Tree[] = [];
  for (let i = 0; i < CANDIDATES && trees.length < LIMIT; i++) {
    const x = MathUtils.lerp(west - spread, east + spread, random());
    const y = MathUtils.lerp(south - spread, north + spread, random());
    const [chance, kind] = [random(), random()];
    const { away } = site.near(x, y);
    if (away < 1 || away > 420) continue;
    const wood = woodland(x, y);
    // Woods are thickest at the edge that can be seen; meadows have a tree here and there.
    if (chance > (wood > 0.5 ? 1 - away / 520 : 0.045) || open(x, y)) continue;
    const conifers = woodland(x + 900, y - 400) > 0.5;
    const species = away < 9 ? HEDGE : pickSpecies(conifers ? [0.1, 0.25, 0.3, 0.97] : [0.42, 0.78, 0.86, 0.93], kind);
    const [low, high] = SPECIES[species].height;
    const height = MathUtils.lerp(low, high, random());
    trees.push({ x, y, z: land.height(x, y), height, species, radius: (height * SPECIES[species].width) / 2 });
  }
  return trees;
}

export function createTrees(trees: readonly Tree[], material: ShaderMaterial): Mesh {
  const random = randomiser(29);
  const card = new PlaneGeometry(1, 1);
  const geometry = new InstancedBufferGeometry();
  geometry.setIndex(card.index);
  geometry.setAttribute("position", card.getAttribute("position"));
  geometry.setAttribute("uv", card.getAttribute("uv"));
  geometry.instanceCount = trees.length;
  const leaves = new Color();
  const tints = trees.flatMap(({ species }) => {
    const [hue, light] = [0.215 + 0.055 * random() - (random() < 0.06 ? 0.07 : 0), 0.075 + 0.05 * random()];
    if (species === SPRUCE) leaves.setHSL(0.31 + 0.06 * random(), 0.34, light * 0.72);
    else leaves.setHSL(hue, 0.5, light);
    return leaves.toArray();
  });
  const add = (name: string, values: number[], size: number) => geometry.setAttribute(name, new InstancedBufferAttribute(new Float32Array(values), size));
  add("stem", trees.flatMap((t) => [t.x, t.y, t.z, 0]), 4);
  add("look", trees.flatMap((t) => [t.height, t.species, SPECIES[t.species].width * (0.9 + 0.25 * random()), 0]), 4);
  add("leaves", tints, 3);
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  return mesh;
}
