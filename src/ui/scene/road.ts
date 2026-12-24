// The road and its verges: one ribbon following the centreline, with real kerbs.

import { BufferAttribute, BufferGeometry, MathUtils } from "three";
import { BARRIER, type Course } from "./ground.ts";

/** Corner entries where cars shed at least this much of their speed leave rubber behind, m/s per metre. */
const HARD_BRAKING = 0.22;

/** How far the outermost edge dips below the ground, so that no gap opens where the coarser land takes over. */
const RIM = 2;

/** Metres from the centreline of the vertices on one side. */
function offsets(course: Course, s: number, side: 1 | -1): number[] {
  const edge = course.edge({ s, n: side });
  const kerb = edge + course.value(side > 0 ? "kerb_left" : "kerb_right", s);
  const reach = course.reach({ s, n: side });
  return [edge, kerb, Math.min(kerb + 7, reach - 4), Math.min(edge + BARRIER, reach - 3), reach - 2.5, reach];
}

export function buildRoad(course: Course): BufferGeometry {
  const position: number[] = [];
  const alongAcross: number[] = [];
  const borders: number[] = [];
  const gravel: number[] = [];
  const index: number[] = [];
  const rubber = layRubber(course);

  // One row more than there are nodes, so that s runs on to the full length at the seam.
  for (let i = 0; i <= course.nodes; i++) {
    const s = i * course.spacing;
    const across = [...offsets(course, s, -1).map((n) => -n).reverse(), 0, ...offsets(course, s, 1)];
    const width = across.length;
    across.forEach((n, j) => {
      const { x, y, z } = course.point(s, n);
      position.push(x, y, j === 0 || j === width - 1 ? z - RIM : z);
      alongAcross.push(s, n, course.node("line_n", i), rubber[i % course.nodes]);
      borders.push(course.node("left", i), course.node("right", i), course.node("kerb_left", i), course.node("kerb_right", i));
      gravel.push(course.node("gravel_left", i), course.node("gravel_right", i));
      if (i === 0 || j === 0) return;
      const at = i * width + j;
      index.push(at - width - 1, at - 1, at, at - width - 1, at, at - width);
    });
  }

  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new BufferAttribute(new Float32Array(position), 3));
  geometry.setAttribute("alongAcross", new BufferAttribute(new Float32Array(alongAcross), 4));
  geometry.setAttribute("borders", new BufferAttribute(new Float32Array(borders), 4));
  geometry.setAttribute("gravel", new BufferAttribute(new Float32Array(gravel), 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

/** 0..1 per node: how hard cars brake here, spread over the metres before and after. */
function layRubber(course: Course): number[] {
  const braking = Array.from({ length: course.nodes }, (_, i) => {
    const lost = (course.node("line_v", i) - course.node("line_v", i + 1)) / course.spacing;
    return MathUtils.clamp(lost / HARD_BRAKING, 0, 1);
  });
  const reach = Math.round(20 / course.spacing);
  return braking.map((_, i) => {
    let sum = 0;
    for (let k = -reach; k <= reach; k++) sum += braking[MathUtils.euclideanModulo(i + k, course.nodes)];
    return sum / (2 * reach + 1);
  });
}
