// The countryside: one height map from the edge of the road to the hills on the horizon.

import { BufferAttribute, BufferGeometry, MathUtils } from "three";
import type { Site } from "./ground.ts";
import { clouds } from "./noise.ts";

const CELL = 10;
/** Even cells reach this far beyond the site, then they grow towards the horizon. */
const MARGIN = 120;
const HORIZON = 5200;
const GROWTH = 1.16;

function gridLines(from: number, to: number): number[] {
  const count = Math.ceil((to - from) / CELL);
  const lines = Array.from({ length: count + 1 }, (_, i) => from + ((to - from) * i) / count);
  for (let step = CELL, out = 0; out < HORIZON; step *= GROWTH) {
    out += step;
    lines.unshift(from - out);
    lines.push(to + out);
  }
  return lines;
}

/** Index of the last line at or below `value`, by bisection. */
function lineBelow(lines: readonly number[], value: number): number {
  let [low, high] = [0, lines.length - 1];
  while (high - low > 1) {
    const middle = (low + high) >> 1;
    if (lines[middle] <= value) low = middle;
    else high = middle;
  }
  return low;
}

/** Woods stand where this is above 0.5. */
export function woodland(x: number, y: number): number {
  return MathUtils.smoothstep(clouds(x / 260, y / 260, 71, 3), 0.46, 0.56);
}

export class Land {
  readonly geometry = new BufferGeometry();
  private readonly columns: number[];
  private readonly rows: number[];
  private readonly heights: Float32Array;

  constructor(private readonly site: Site) {
    const { west, east, south, north } = site.bounds;
    this.columns = gridLines(west - MARGIN, east + MARGIN);
    this.rows = gridLines(south - MARGIN, north + MARGIN);
    this.heights = new Float32Array(this.columns.length * this.rows.length);
    this.build();
  }

  /** Height of the mesh itself, so that nothing on it floats. */
  height(x: number, y: number): number {
    const [i, j] = [lineBelow(this.columns, x), lineBelow(this.rows, y)];
    const u = (x - this.columns[i]) / (this.columns[i + 1] - this.columns[i]);
    const v = (y - this.rows[j]) / (this.rows[j + 1] - this.rows[j]);
    const at = (a: number, b: number) => this.heights[(j + b) * this.columns.length + i + a];
    // The two triangles of a cell share the edge from its south-east to its north-west corner.
    if (u + v <= 1) return at(0, 0) + u * (at(1, 0) - at(0, 0)) + v * (at(0, 1) - at(0, 0));
    return at(1, 1) + (1 - u) * (at(0, 1) - at(1, 1)) + (1 - v) * (at(1, 0) - at(1, 1));
  }

  private build(): void {
    const width = this.columns.length;
    const position = new Float32Array(this.heights.length * 3);
    const wood = new Float32Array(this.heights.length * 2);
    const index: number[] = [];
    this.rows.forEach((y, j) =>
      this.columns.forEach((x, i) => {
        const at = j * width + i;
        const { away, height } = this.site.near(x, y);
        this.heights[at] = away < 0 ? height - sink(away) : MathUtils.lerp(height, this.site.base(x, y) + relief(x, y, away), MathUtils.smoothstep(away, 0, 16));
        position.set([x, y, this.heights[at]], at * 3);
        // Woods as planted near the site; beyond it the cells grow too large to hold them.
        wood.set([woodland(x, y) * MathUtils.smoothstep(away, 8, 40), MathUtils.smoothstep(away, 200, 420)], at * 2);
        if (i + 1 < width && j + 1 < this.rows.length) index.push(at, at + 1, at + width, at + 1, at + width + 1, at + width);
      }),
    );
    this.geometry.setAttribute("position", new BufferAttribute(position, 3));
    this.geometry.setAttribute("wood", new BufferAttribute(wood, 2));
    this.geometry.setIndex(index);
    this.geometry.computeVertexNormals();
  }
}

/** The land dives under the road mesh, whose own rim dips below the land. They cross where both are grass. */
function sink(away: number): number {
  return 1.4 * (1 - MathUtils.smoothstep(away, -15, -3));
}

/** Rolling meadows close by, wooded hills in the distance. */
function relief(x: number, y: number, away: number): number {
  // Fine detail ends where the cells grow longer than it, or it would turn into ribs.
  const meadow = 9 * (clouds(x / 240, y / 240, 41, 3) - 0.45) * (1 - MathUtils.smoothstep(away, 100, 400));
  const hills = MathUtils.smoothstep(away, 250, 3600) * 420 * Math.max(0, clouds(x / 1900, y / 1900, 51, 2) - 0.22);
  return meadow * MathUtils.smoothstep(away, 0, 100) + hills;
}
