// Where the ground is. The same surface as `Track::ground` in crates/track, continued into the countryside.

import { MathUtils } from "three";
import type { TrackTable } from "../../host/sim.ts";
import type { TrackField } from "../../host/names.gen.ts";

/** What cameras, marks and everything standing beside the road need to know. */
export interface Ground {
  /** Height of the ground. The road is smooth to a camera, but tyres feel the kerbs. */
  height(x: number, y: number, kerbs?: boolean): number;
  /** The nearest point inside the barriers, at least `margin` from them. */
  confine(x: number, y: number, margin: number): { x: number; y: number };
}

/** Position along the circuit and metres left of the centreline. */
export interface Spot {
  s: number;
  n: number;
}

/** The part of a venue that has a shape of its own, for the countryside to join on to. */
export interface Site {
  bounds: { west: number; east: number; south: number; north: number };
  /** `away` = metres outside the site, negative within. `height` = its surface, or that of its nearest edge. */
  near(x: number, y: number): { away: number; height: number };
  /** Height the countryside around here is built on, smooth everywhere. */
  base(x: number, y: number): number;
}

/** Distance from the white line to the barrier, set by the physics. */
export const BARRIER = 16;
/** Metres either side of the centreline that belong to the road mesh. */
const REACH = 32;
const KERB_SLOPE = 0.04 / 1.2;
/** Nodes between the ones tried first when looking for the nearest. */
const STRIDE = 16;

export class Course implements Ground, Site {
  readonly nodes: number;
  readonly length: number;
  readonly spacing: number;
  readonly bounds: Site["bounds"];
  private readonly columns: Record<TrackField, Float64Array>;
  /** Half-width of the road mesh per node: less inside tight corners, where it would fold over itself. */
  private readonly reaches: Record<"left" | "right", Float64Array>;

  constructor(track: TrackTable) {
    this.nodes = track.nodes;
    this.length = track.length;
    this.spacing = track.length / track.nodes;
    const fields = ["s", "x", "y", "z", "heading", "kappa", "bank", "left", "right", "kerb_left", "kerb_right"] as const;
    const more = ["gravel_left", "gravel_right", "line_n", "line_v", "line_limit"] as const;
    this.columns = Object.fromEntries([...fields, ...more].map((f) => [f, track.column(f)])) as Record<TrackField, Float64Array>;
    this.reaches = { left: this.findReach(1), right: this.findReach(-1) };
    const { x, y } = this.columns;
    this.bounds = { west: Math.min(...x), east: Math.max(...x), south: Math.min(...y), north: Math.max(...y) };
  }

  /** The table's value at a node; indices wrap. */
  node(field: TrackField, i: number): number {
    return this.columns[field][MathUtils.euclideanModulo(i, this.nodes)];
  }

  value(field: TrackField, s: number): number {
    const at = s / this.spacing;
    const i = Math.floor(at);
    const from = this.node(field, i);
    const step = this.node(field, i + 1) - from;
    return from + (at - i) * (field === "heading" ? Math.atan2(Math.sin(step), Math.cos(step)) : step);
  }

  /** Metres from the centreline to the white line on the side of `n`. */
  edge({ s, n }: Spot): number {
    return this.value(n > 0 ? "left" : "right", s);
  }

  reach({ s, n }: Spot): number {
    return this.reaches[n > 0 ? "left" : "right"][Math.round(MathUtils.euclideanModulo(s, this.length) / this.spacing) % this.nodes];
  }

  /** False inside the tightest corners, where the two sides of the barrier would meet. */
  hasBarrier(spot: Spot): boolean {
    return this.reach(spot) > this.edge(spot) + BARRIER + 4;
  }

  locate(x: number, y: number): Spot {
    // Called for every point of the land, hence the plain loops.
    const { x: xs, y: ys } = this.columns;
    let nearest = 0;
    let best = Infinity;
    for (let i = 0; i < this.nodes; i += STRIDE) {
      const distance = (xs[i] - x) ** 2 + (ys[i] - y) ** 2;
      if (distance < best) [best, nearest] = [distance, i];
    }
    const middle = nearest + this.nodes;
    for (let k = middle - STRIDE; k <= middle + STRIDE; k++) {
      const i = k % this.nodes;
      const distance = (xs[i] - x) ** 2 + (ys[i] - y) ** 2;
      if (distance < best) [best, nearest] = [distance, i];
    }
    const heading = this.node("heading", nearest);
    const ahead = (x - this.node("x", nearest)) * Math.cos(heading) + (y - this.node("y", nearest)) * Math.sin(heading);
    const s = nearest * this.spacing + MathUtils.clamp(ahead, -this.spacing, this.spacing);
    const direction = this.value("heading", s);
    const n = (y - this.value("y", s)) * Math.cos(direction) - (x - this.value("x", s)) * Math.sin(direction);
    return { s: MathUtils.euclideanModulo(s, this.length), n };
  }

  surface({ s, n }: Spot, kerbs = false): number {
    const flat = this.value("z", s) + n * Math.tan(this.value("bank", s));
    if (!kerbs) return flat;
    const kerb = this.value(n > 0 ? "kerb_left" : "kerb_right", s);
    return flat + KERB_SLOPE * MathUtils.clamp(Math.abs(n) - this.edge({ s, n }), 0, kerb);
  }

  point(s: number, n: number): { x: number; y: number; z: number; heading: number } {
    const heading = this.value("heading", s);
    return {
      x: this.value("x", s) - n * Math.sin(heading),
      y: this.value("y", s) + n * Math.cos(heading),
      z: this.surface({ s, n }, true),
      heading,
    };
  }

  near(x: number, y: number): { away: number; height: number } {
    const spot = this.locate(x, y);
    const reach = this.reach(spot);
    return { away: Math.abs(spot.n) - reach, height: this.surface({ s: spot.s, n: MathUtils.clamp(spot.n, -reach, reach) }, true) };
  }

  base(x: number, y: number): number {
    // The mean height of the road, dominated by the parts close by.
    let sum = 0;
    let weights = 0;
    const { x: xs, y: ys, z: zs } = this.columns;
    for (let i = 0; i < this.nodes; i += STRIDE) {
      const weight = 1 / ((xs[i] - x) ** 2 + (ys[i] - y) ** 2 + 1) ** 2;
      sum += weight * zs[i];
      weights += weight;
    }
    return sum / weights;
  }

  height(x: number, y: number, kerbs = false): number {
    return this.surface(this.locate(x, y), kerbs);
  }

  confine(x: number, y: number, margin: number): { x: number; y: number } {
    const spot = this.locate(x, y);
    const limit = this.edge(spot) + BARRIER - margin;
    return Math.abs(spot.n) <= limit ? { x, y } : this.point(spot.s, Math.sign(spot.n) * limit);
  }

  private findReach(side: 1 | -1): Float64Array {
    const window = Math.ceil(24 / this.spacing);
    return Float64Array.from({ length: this.nodes }, (_, i) => {
      let tightest = 0;
      for (let k = i - window; k <= i + window; k++) tightest = Math.max(tightest, side * this.node("kappa", k));
      return Math.min(REACH, 0.92 / tightest);
    });
  }
}

/** The proving ground: a flat sheet of asphalt. */
export const pad: Ground & Site = {
  bounds: { west: -500, east: 1700, south: -500, north: 500 },
  height: () => 0,
  base: () => 0,
  confine: (x, y) => ({ x, y }),
  near(x, y) {
    const { west, east, south, north } = pad.bounds;
    return { away: Math.max(west - x, x - east, south - y, y - north), height: -0.03 };
  },
};
