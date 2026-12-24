// The long shadows of trees and buildings, painted once into a map seen from above. Only the cars need real-time shadows.

import { DataTexture, LinearFilter, RedFormat, Vector4 } from "three";
import type { Block } from "./buildings.ts";
import type { Site } from "./ground.ts";
import { SUN } from "./light.ts";
import type { Tree } from "./trees.ts";

const SIZE = 1024;
const MARGIN = 150;
/** Shadow length per metre of height, west to east and south to north. */
const SLANT = [-SUN.x / SUN.z, -SUN.y / SUN.z] as const;

export interface Shade {
  map: DataTexture;
  /** West, south, width and height of the map. */
  area: Vector4;
}

export function paintShade(site: Site, trees: readonly Tree[], blocks: readonly Block[]): Shade {
  const { west, east, south, north } = site.bounds;
  const area = new Vector4(west - MARGIN, south - MARGIN, east - west + 2 * MARGIN, north - south + 2 * MARGIN);
  const light = new Float32Array(SIZE * SIZE).fill(1);

  /** A round spot with a soft rim. */
  const darken = (x: number, y: number, radius: number, depth: number) => {
    const [cx, cy] = [((x - area.x) / area.z) * SIZE, ((y - area.y) / area.w) * SIZE];
    const [rx, ry] = [(radius / area.z) * SIZE + 0.7, (radius / area.w) * SIZE + 0.7];
    for (let j = Math.max(0, Math.ceil(cy - ry)); j <= Math.min(SIZE - 1, cy + ry); j++) {
      for (let i = Math.max(0, Math.ceil(cx - rx)); i <= Math.min(SIZE - 1, cx + rx); i++) {
        const inside = 1 - ((i - cx) / rx) ** 2 - ((j - cy) / ry) ** 2;
        if (inside > 0) light[j * SIZE + i] = Math.min(light[j * SIZE + i], 1 - depth * Math.min(1, inside * 2.2));
      }
    }
  };

  for (const { x, y, height, radius } of trees) {
    for (let up = 0.12; up <= 0.95; up += 0.12) {
      darken(x + SLANT[0] * height * up, y + SLANT[1] * height * up, radius * (1.05 - 0.75 * Math.abs(up - 0.5)), 0.82);
    }
  }
  for (const { x, y, heading, length, depth, height } of blocks) {
    const [cos, sin] = [Math.cos(heading), Math.sin(heading)];
    for (let a = -length / 2; a <= length / 2; a += 1.2) {
      for (let b = -depth / 2; b <= depth / 2; b += 1.5) {
        for (let up = 0; up <= height; up += 0.8) darken(x + a * cos - b * sin + SLANT[0] * up, y + a * sin + b * cos + SLANT[1] * up, 1.4, 0.9);
      }
    }
  }
  // The rim of the map stretches to the horizon, so it has to be clear.
  for (let i = 0; i < SIZE; i++) for (const at of [i, (SIZE - 1) * SIZE + i, i * SIZE, i * SIZE + SIZE - 1]) light[at] = 1;
  const map = new DataTexture(Uint8Array.from(light, (v) => v * 255), SIZE, SIZE, RedFormat);
  map.magFilter = map.minFilter = LinearFilter;
  map.needsUpdate = true;
  return { map, area };
}
