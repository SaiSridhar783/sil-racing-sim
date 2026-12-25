// Guard rail, tyre walls and catch fencing: ribbons along the barrier line, painted once on a canvas.

import { BufferAttribute, BufferGeometry, CanvasTexture, DoubleSide, Group, Mesh, MeshLambertMaterial, RepeatWrapping, SRGBColorSpace } from "three";
import type { Corner } from "../circuit.ts";
import { BARRIER, type Course } from "./ground.ts";
import { randomiser } from "./noise.ts";
import { underTheSky } from "./shader.ts";

/** Metres of barrier on one repeat of the texture. */
const REPEAT = 12;
const SCALE = 1024 / REPEAT;
/** Rows of the texture from the bottom up, metres: tyre wall, guard rail, sponsors' boards. */
const ROW = 1.0;
const ROWS = 3;

function paintBarriers(): CanvasTexture {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [1024, 256];
  const g = canvas.getContext("2d")!;
  g.scale(SCALE, 256 / ROWS);
  const row = (i: number, paint: () => void) => {
    g.save();
    g.translate(0, ROWS - 1 - i);
    paint();
    g.restore();
  };
  row(0, () => {
    const random = randomiser(5);
    g.fillStyle = "#08090a";
    g.fillRect(0, 0, REPEAT, 1);
    // Stacks of tyres with a conveyor belt strapped across them.
    for (let x = 0; x < REPEAT; x += 0.6) {
      for (let y = 0.02; y < 1; y += 0.195) {
        const light = 26 + random() * 14;
        const round = g.createLinearGradient(0, y, 0, y + 0.18);
        round.addColorStop(0, `rgb(${light * 1.7},${light * 1.7},${light * 1.8})`);
        round.addColorStop(1, `rgb(${light * 0.5},${light * 0.5},${light * 0.55})`);
        g.fillStyle = round;
        g.beginPath();
        g.roundRect(x + 0.015, y, 0.57, 0.175, 0.07);
        g.fill();
      }
    }
    for (let x = 0; x < REPEAT; x += 3) {
      g.fillStyle = "#c22a22";
      g.fillRect(x, 0.24, 1.5, 0.4);
      g.fillStyle = "#e9e8e2";
      g.fillRect(x + 1.5, 0.24, 1.5, 0.4);
    }
  });
  row(1, () => {
    g.fillStyle = "#3d4538";
    g.fillRect(0, 0, REPEAT, 1);
    g.fillStyle = "#6d7275";
    for (let x = 0; x < REPEAT; x += 2) g.fillRect(x + 0.95, 0, 0.1, 1);
    for (const y of [0.03, 0.36, 0.69]) {
      const beam = g.createLinearGradient(0, y, 0, y + 0.3);
      ["#d5d9dc", "#8e9498", "#5f656a", "#c3c8cc", "#777d82"].forEach((colour, i) => beam.addColorStop(i / 4, colour));
      g.fillStyle = beam;
      g.fillRect(0, y, REPEAT, 0.29);
    }
  });
  row(2, () => {
    const boards = [
      ["#13283f", "#f1f3f5", "BOUCLE"],
      ["#e9e6dc", "#b3261e", "RUSTACEAN OIL"],
      ["#1f6b4a", "#f1f3f5", "CAN BUS CAFE"],
      ["#d8a21b", "#141414", "WASM TYRES"],
    ];
    boards.forEach(([back, ink, text], i) => {
      g.fillStyle = back;
      g.fillRect(i * 3, 0, 3, 1);
      g.fillStyle = "#1a1a1a";
      g.fillRect(i * 3, 0, 0.03, 1);
      g.save();
      g.translate(i * 3 + 1.5, 0.54);
      g.scale(0.01, 0.01);
      g.fillStyle = ink;
      g.font = "italic 900 46px Arial";
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText(text, 0, 0, 270);
      g.restore();
    });
  });
  const texture = new CanvasTexture(canvas);
  texture.wrapS = RepeatWrapping;
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** Diamond mesh on posts, 3 m high. */
function paintFence(): CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const g = canvas.getContext("2d")!;
  g.strokeStyle = "rgba(196,202,206,0.75)";
  g.lineWidth = 1.6;
  for (let i = -512; i < 1024; i += 16) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i + 512, 512);
    g.moveTo(i + 512, 0);
    g.lineTo(i, 512);
    g.stroke();
  }
  g.fillStyle = "#9aa1a5";
  g.fillRect(0, 0, 14, 512);
  g.fillRect(498, 0, 14, 512);
  for (const y of [0, 168, 336]) g.fillRect(0, y, 512, 6);
  const texture = new CanvasTexture(canvas);
  texture.wrapS = RepeatWrapping;
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** Collects the strips of one mesh. */
class Ribbon {
  private readonly position: number[] = [];
  private readonly uv: number[] = [];
  private readonly index: number[] = [];

  /** A strip between two heights at two offsets; `v` are the texture rows of its lower and upper rim. */
  add(course: Course, nodes: readonly number[], [n0, up0, v0]: number[], [n1, up1, v1]: number[], side: 1 | -1, repeat: number): void {
    nodes.forEach((i, row) => {
      const s = i * course.spacing;
      const edge = course.edge({ s, n: side });
      for (const [n, up, v] of [
        [n0, up0, v0],
        [n1, up1, v1],
      ]) {
        const { x, y, z } = course.point(s, side * (edge + n));
        this.position.push(x, y, z + up);
        // Read from the road, so the other way round on the right.
        this.uv.push((side * s) / repeat, v);
      }
      if (row === 0) return;
      const at = this.position.length / 3 - 1;
      this.index.push(at - 3, at - 1, at, at - 3, at, at - 2);
    });
  }

  build(): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(new Float32Array(this.position), 3));
    geometry.setAttribute("uv", new BufferAttribute(new Float32Array(this.uv), 2));
    geometry.setIndex(this.index);
    geometry.computeVertexNormals();
    return geometry;
  }
}

type Kind = "tyres" | "rail" | "boards" | "none";

/** What stands at the barrier line here. */
function kindAt(course: Course, corners: readonly Corner[], s: number, side: 1 | -1): Kind {
  if (!course.hasBarrier({ s, n: side })) return "none";
  // The way out of the last corner and into the first one stays open.
  const alongStart = s > Math.max(course.length - 260, corners.at(-1)!.to + 60) || s < Math.min(260, corners[0].from - 40);
  if (alongStart) return "boards";
  // Tyres where a car that cannot turn ends up: outside a corner and some way past it.
  const corner = corners.find((c) => s > c.from - 40 && s < c.to + 60);
  const outside = corner && course.value("kappa", corner.apex) * side < 0;
  return outside ? "tyres" : "rail";
}

function hasFence(kind: Kind, course: Course, s: number, side: 1 | -1): boolean {
  if (kind === "none") return false;
  return kind === "boards" ? side > 0 : kind === "tyres" && course.value(side > 0 ? "gravel_left" : "gravel_right", s) > 5;
}

export function createBarriers(course: Course, corners: readonly Corner[], materials: ReturnType<typeof createBarrierMaterials>): Group {
  const solid = new Ribbon();
  const mesh = new Ribbon();
  for (const side of [1, -1] as const) {
    const kinds = Array.from({ length: course.nodes + 1 }, (_, i) => kindAt(course, corners, i * course.spacing, side));
    const fenced = kinds.map((kind, i) => hasFence(kind, course, i * course.spacing, side));
    for (const [from, to] of runs(kinds)) {
      const nodes = Array.from({ length: to - from + 1 }, (_, i) => from + i);
      const kind = kinds[from];
      if (kind === "none" || nodes.length < 2) continue;
      const row = { tyres: 0, rail: 1, boards: 2 }[kind];
      const [low, high] = [row / ROWS + 0.004, (row + 1) / ROWS - 0.004];
      solid.add(course, nodes, [BARRIER, -0.1, low], [BARRIER, ROW, high], side, REPEAT);
      if (kind === "tyres") solid.add(course, nodes, [BARRIER, ROW, high - 0.06], [BARRIER + 1.1, ROW, high], side, REPEAT);
    }
    for (const [from, to] of runs(fenced)) {
      const nodes = Array.from({ length: to - from + 1 }, (_, i) => from + i);
      if (fenced[from] && nodes.length > 1) mesh.add(course, nodes, [BARRIER + 1.3, 0.2, 0], [BARRIER + 1.3, 3.8, 1], side, 3.6);
    }
  }
  const fence = new Mesh(mesh.build(), materials.fence);
  fence.renderOrder = 2;
  return new Group().add(new Mesh(solid.build(), materials.solid), fence);
}

/** First and last index of each stretch of equal values, overlapping by one so that no gap is left between them. */
function runs<T>(values: readonly T[]): [number, number][] {
  const found: [number, number][] = [];
  let from = 0;
  for (let i = 1; i <= values.length; i++) {
    if (i < values.length && values[i] === values[from]) continue;
    found.push([from, Math.min(i, values.length - 1)]);
    from = i;
  }
  return found;
}

export function createBarrierMaterials() {
  return {
    solid: underTheSky(new MeshLambertMaterial({ map: paintBarriers(), side: DoubleSide })),
    fence: underTheSky(new MeshLambertMaterial({ map: paintFence(), side: DoubleSide, transparent: true, depthWrite: false })),
  };
}
