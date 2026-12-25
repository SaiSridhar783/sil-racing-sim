// Belts, chains and covers that run around several discs.

import type { Point } from "./shapes.ts";

export interface Disc {
  at: Point;
  radius: number;
}

/** The convex outline around a set of points, counter-clockwise. */
export function hull(points: readonly Point[]): Point[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const half = (line: readonly Point[]) => {
    const kept: Point[] = [];
    for (const point of line) {
      const turnsLeft = ([ax, ay]: Point, [bx, by]: Point) => (bx - ax) * (point[1] - ay) - (by - ay) * (point[0] - ax) > 1e-12;
      while (kept.length > 1 && !turnsLeft(kept[kept.length - 2], kept[kept.length - 1])) kept.pop();
      kept.push(point);
    }
    return kept.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.toReversed())];
}

/** Points on a closed outline, about `spacing` apart. */
export function around(outline: readonly Point[], spacing: number): Point[] {
  const sides = outline.map((from, i) => {
    const to = outline[(i + 1) % outline.length];
    return { from, to, length: Math.hypot(to[0] - from[0], to[1] - from[1]) };
  });
  const total = sides.reduce((sum, { length }) => sum + length, 0);
  const count = Math.round(total / spacing);
  return Array.from({ length: count }, (_, i): Point => {
    let left = (i * total) / count;
    const side = sides.find(({ length }) => (left -= length) < 0) ?? sides[0];
    const share = 1 + left / side.length;
    return [side.from[0] + (side.to[0] - side.from[0]) * share, side.from[1] + (side.to[1] - side.from[1]) * share];
  });
}

/** A tight belt around discs, counter-clockwise. */
export class Loop {
  readonly length: number;
  private readonly pieces: { length: number; at: (distance: number) => { point: Point; heading: number } }[] = [];

  constructor(discs: readonly Disc[]) {
    const middle = [0, 1].map((axis) => discs.reduce((sum, { at }) => sum + at[axis], 0) / discs.length);
    const angleOf = ({ at }: Disc) => Math.atan2(at[1] - middle[1], at[0] - middle[0]);
    const ring = [...discs].sort((a, b) => angleOf(a) - angleOf(b));
    // Where the belt lies flat between two discs, both see it in the same direction.
    const spans = ring.map((a, i) => {
      const b = ring[(i + 1) % ring.length];
      const [dx, dy] = [b.at[0] - a.at[0], b.at[1] - a.at[1]];
      const gap = Math.hypot(dx, dy);
      const lean = Math.asin((a.radius - b.radius) / gap);
      return { a, b, outward: Math.atan2(dy, dx) - Math.PI / 2 + lean, length: gap * Math.cos(lean) };
    });
    spans.forEach(({ a, b, outward, length }, i) => {
      const heading = outward + Math.PI / 2;
      this.pieces.push({
        length,
        at: (s) => ({ point: [a.at[0] + a.radius * Math.cos(outward) + s * Math.cos(heading), a.at[1] + a.radius * Math.sin(outward) + s * Math.sin(heading)], heading }),
      });
      const turn = 2 * Math.PI;
      const sweep = (((spans[(i + 1) % spans.length].outward - outward) % turn) + turn) % turn;
      this.pieces.push({
        length: b.radius * sweep,
        at: (s) => {
          const angle = outward + s / b.radius;
          return { point: [b.at[0] + b.radius * Math.cos(angle), b.at[1] + b.radius * Math.sin(angle)], heading: angle + Math.PI / 2 };
        },
      });
    });
    this.length = this.pieces.reduce((sum, { length }) => sum + length, 0);
  }

  at(distance: number): { point: Point; heading: number } {
    let left = ((distance % this.length) + this.length) % this.length;
    for (const { length, at } of this.pieces) {
      if (left < length) return at(left);
      left -= length;
    }
    return this.pieces[0].at(0);
  }

  outline(points: number): Point[] {
    return Array.from({ length: points }, (_, i) => this.at((i * this.length) / points).point);
  }
}
