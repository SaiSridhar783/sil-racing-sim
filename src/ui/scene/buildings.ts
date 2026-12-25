// Everything built from boxes: gantry, grandstand, pits, marshal posts, braking boards and cones. One mesh, one texture.

import { BufferAttribute, BufferGeometry, CanvasTexture, Color, Mesh, MeshLambertMaterial, SRGBColorSpace, Vector3 } from "three";
import type { Corner } from "../circuit.ts";
import { BARRIER, type Course } from "./ground.ts";
import { randomiser } from "./noise.ts";
import { underTheSky } from "./shader.ts";

/** Areas of the texture: left, bottom, right, top, 0..1. */
type Area = readonly [number, number, number, number];
const PLAIN: Area = [0.97, 0.03, 0.98, 0.04];
const CROWD: Area = [0, 0.5, 1, 1];
const BANNER: Area = [0, 0.27, 0.9, 0.48];
const BOARDS: Record<number, Area> = { 150: [0, 0.01, 0.25, 0.25], 100: [0.25, 0.01, 0.5, 0.25], 50: [0.5, 0.01, 0.75, 0.25] };

const STEEL = "#b9bec2";
const DARK = "#2a2e33";
const CONCRETE = "#9a968c";
const ORANGE = "#e2641c";

function paintSigns(): CanvasTexture {
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [1024, 512];
  const g = canvas.getContext("2d")!;
  g.fillStyle = "#ffffff";
  g.fillRect(0, 0, 1024, 512);

  // Four rows of people in the upper half, each drawn over the one behind.
  const random = randomiser(9);
  g.fillStyle = "#33363b";
  g.fillRect(0, 0, 1024, 256);
  const shirts = ["#c8ccd2", "#d8d4c8", "#33588f", "#a8322a", "#2d3138", "#d9a531", "#4f7a55", "#8b9099", "#e07a35", "#4b8ed1"];
  const skin = ["#c79a78", "#a87552", "#d8b092", "#7a5138"];
  const pick = (list: string[]) => list[Math.floor(random() * list.length)];
  for (let row = 0; row < 4; row++) {
    for (let x = 6; x < 1020; x += 13) {
      if (random() < 0.13) continue;
      const [at, top] = [x + random() * 4, row * 64 + 18 + random() * 8];
      g.fillStyle = pick(shirts);
      g.beginPath();
      g.roundRect(at - 6, top + 8, 12, 40, 4);
      g.fill();
      g.fillStyle = pick(skin);
      g.beginPath();
      g.arc(at, top + 4, 4.4, 0, 7);
      g.fill();
    }
    g.fillStyle = "#6a6d70";
    g.fillRect(0, row * 64 + 58, 1024, 6);
  }

  const text = (words: string, x: number, y: number, size: number, colour: string) => {
    g.fillStyle = colour;
    g.font = `900 ${size}px Arial`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(words, x, y);
  };
  [150, 100, 50].forEach((metres, i) => {
    g.fillStyle = "#f4f4f0";
    g.fillRect(i * 256, 384, 256, 123);
    text(String(metres), i * 256 + 128, 450, 112, "#121212");
  });
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/** A place to build: x runs along the road, y to the left of it. */
interface Plot {
  x: number;
  y: number;
  z: number;
  heading: number;
}

class Builder {
  private readonly position: number[] = [];
  private readonly normal: number[] = [];
  private readonly colour: number[] = [];
  private readonly uv: number[] = [];

  /** A box by its centre and size. `front` paints the area on the faces across x, or across y with `aside`. */
  box(plot: Plot, at: [number, number, number], size: [number, number, number], colour: string, area?: Area, aside = false): void {
    const [cos, sin] = [Math.cos(plot.heading), Math.sin(plot.heading)];
    const tint = new Color(colour);
    for (const axis of [0, 1, 2]) {
      for (const sign of [1, -1]) {
        const [u, v] = axis === 2 ? [0, 1] : [1 - axis, 2];
        const right = axis === 1 ? -sign : sign;
        const painted = area !== undefined && axis === (aside ? 1 : 0);
        const [west, south, east, north] = painted ? area : PLAIN;
        const corner = (a: number, b: number) => {
          const local = new Vector3();
          local.setComponent(axis, sign * size[axis]);
          local.setComponent(u, a * right * size[u]);
          local.setComponent(v, b * size[v]);
          local.multiplyScalar(0.5).add(new Vector3(...at));
          this.position.push(plot.x + local.x * cos - local.y * sin, plot.y + local.x * sin + local.y * cos, plot.z + local.z);
          const face = [axis === 0 ? sign : 0, axis === 1 ? sign : 0];
          this.normal.push(face[0] * cos - face[1] * sin, face[0] * sin + face[1] * cos, axis === 2 ? sign : 0);
          if (painted) this.colour.push(1, 1, 1);
          else this.colour.push(tint.r, tint.g, tint.b);
          this.uv.push(a > 0 ? east : west, b > 0 ? north : south);
        };
        for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]]) corner(a, b);
      }
    }
  }

  build(): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(new Float32Array(this.position), 3));
    geometry.setAttribute("normal", new BufferAttribute(new Float32Array(this.normal), 3));
    geometry.setAttribute("color", new BufferAttribute(new Float32Array(this.colour), 3));
    geometry.setAttribute("uv", new BufferAttribute(new Float32Array(this.uv), 2));
    return geometry;
  }
}

/** Something tall enough to throw a shadow worth drawing: centre, footprint along and across, height. */
export interface Block extends Plot {
  length: number;
  depth: number;
  height: number;
}

const STAND = { length: 132, rows: 11, front: BARRIER + 5 };
const PITS = { length: 110, depth: 11, front: BARRIER + 4 };

function addGantry(builder: Builder, course: Course): void {
  const plot = course.point(0, 0);
  const [left, right] = [course.node("left", 0) + 2.6, -course.node("right", 0) - 2.6];
  const middle = (left + right) / 2;
  for (const y of [left, right]) {
    for (const x of [-0.45, 0.45]) builder.box(plot, [x, y, 3.5], [0.16, 0.16, 7], STEEL);
    for (let z = 0.7; z < 7; z += 0.9) builder.box(plot, [0, y, z], [0.9, 0.07, 0.07], STEEL);
  }
  for (const [x, z] of [[-0.45, 5.6], [0.45, 5.6], [-0.45, 7], [0.45, 7]]) builder.box(plot, [x, middle, z], [0.14, left - right, 0.14], STEEL);
  builder.box(plot, [0, middle, 6.3], [1.1, 12, 1.25], DARK, BANNER);
}

function addStand(builder: Builder, course: Course): Block {
  const plot = course.point(0, course.node("left", 0) + STAND.front);
  const { length, rows } = STAND;
  const module = 11;
  for (let row = 0; row < rows; row++) {
    const [y, z] = [row * 0.95, 1.1 + row * 0.55];
    builder.box(plot, [0, y + 0.5, z / 2], [length, 1, z], CONCRETE);
    for (let x = -length / 2; x < length / 2; x += module) {
      // Each stretch of seats shows another row of the painted crowd.
      const line = (row * 3 + Math.round(x / module) * 5 + 200) % 4;
      const area: Area = [CROWD[0], 0.5 + line / 8, 1, 0.5 + (line + 0.98) / 8];
      builder.box(plot, [x + module / 2, y + 0.62, z + 0.5], [module - 1.1, 0.05, 1.0], DARK, area, true);
    }
  }
  const back = rows * 0.95 + 0.4;
  builder.box(plot, [0, back, 5.2], [length, 0.3, 10.4], "#d9dcd8");
  builder.box(plot, [0, back / 2 - 0.6, 10.6], [length + 2, back + 2.6, 0.28], "#e8eaea");
  builder.box(plot, [0, -1.9, 10.55], [length + 2, 0.12, 0.7], "#1d4f8c");
  for (let x = -length / 2; x <= length / 2; x += module * 1.5) builder.box(plot, [x, back - 0.6, 5.3], [0.35, 0.5, 10.6], STEEL);
  return { ...plot, ...course.point(0, course.node("left", 0) + STAND.front + 5), length, depth: 12, height: 10.6 };
}

function addPits(builder: Builder, course: Course): Block {
  const middle = -course.node("right", 0) - PITS.front - PITS.depth / 2;
  const plot = course.point(0, middle);
  const { length, depth } = PITS;
  builder.box(plot, [0, 0, 2], [length, depth, 4], "#dfe1de");
  builder.box(plot, [0, 0.6, 5.2], [length, depth - 1.2, 2.4], "#30363d");
  builder.box(plot, [0, 0.8, 6.6], [length + 1.5, depth + 1.6, 0.35], "#eceeec");
  for (let x = -length / 2 + 3.7; x < length / 2; x += 7.3) {
    builder.box(plot, [x, depth / 2, 1.6], [5.8, 0.12, 3.1], "#23272c");
    builder.box(plot, [x + 3.65, depth / 2 + 0.1, 5.2], [0.25, 0.25, 2.4], "#dfe1de");
  }
  // Race control.
  builder.box(plot, [length / 2 - 8, 0, 9], [11, 8, 5], "#dfe1de");
  builder.box(plot, [length / 2 - 8, 0, 10], [11.3, 8.3, 1.7], "#2a333c");
  return { ...plot, length, depth, height: 7 };
}

function addMarshalPost(builder: Builder, course: Course, s: number, side: 1 | -1): void {
  const plot = course.point(s, side * (course.edge({ s, n: side }) + BARRIER + 3.2));
  builder.box(plot, [0, 0, 0.5], [2.2, 1.9, 1.4], "#d7d9d6");
  builder.box(plot, [0, 0, 2.5], [2.5, 2.3, 0.12], ORANGE);
  for (const [x, y] of [[-1, -0.85], [1, -0.85], [-1, 0.85], [1, 0.85]]) builder.box(plot, [x, y, 1.85], [0.08, 0.08, 1.3], STEEL);
  for (const x of [-0.45, 0.35]) {
    builder.box(plot, [x, 0.1, 1.45], [0.42, 0.3, 0.7], ORANGE);
    builder.box(plot, [x, 0.1, 1.93], [0.22, 0.22, 0.24], "#e9e9e5");
  }
  builder.box(plot, [1.5, -side * 0.9, 1.9], [0.06, 0.06, 3.8], STEEL);
  builder.box(plot, [1.5, -side * 0.9, 3.4], [0.08, 0.75, 0.75], "#17191b");
}

function addBrakingBoards(builder: Builder, course: Course, corner: Corner): void {
  const outside = course.value("kappa", corner.apex) > 0 ? -1 : 1;
  for (const metres of [150, 100, 50]) {
    const s = corner.from - metres;
    const kerb = course.value(outside > 0 ? "kerb_left" : "kerb_right", s);
    const plot = course.point(s, outside * (course.edge({ s, n: outside }) + kerb + 2.4));
    for (const y of [-0.4, 0.4]) builder.box(plot, [0.05, y, 0.6], [0.06, 0.06, 1.2], STEEL);
    builder.box(plot, [0, 0, 1.45], [0.05, 1.5, 0.85], DARK, BOARDS[metres]);
  }
}

/** Corners that cost at least 90 km/h. */
function heavyStops(course: Course, corners: readonly Corner[]): Corner[] {
  return corners.filter((corner) => {
    const before = Math.max(...[60, 100, 150].map((back) => course.value("line_v", corner.from - back)));
    return before - course.value("line_v", corner.apex) > 25;
  });
}

export function buildFacilities(course: Course, corners: readonly Corner[]): { geometry: BufferGeometry; blocks: Block[] } {
  const builder = new Builder();
  addGantry(builder, course);
  const blocks = [addStand(builder, course), addPits(builder, course)];
  for (const corner of corners) {
    const outside = course.value("kappa", corner.apex) > 0 ? -1 : 1;
    addMarshalPost(builder, course, corner.from - 12, outside);
  }
  for (const corner of heavyStops(course, corners)) addBrakingBoards(builder, course, corner);
  return { geometry: builder.build(), blocks };
}

/** Cones every 25 m beside the lane of the proving ground, and around its circle. */
export function buildCones(radius: number): BufferGeometry {
  const builder = new Builder();
  const count = radius > 0 ? Math.round((radius * 2 * Math.PI) / 12) : 60;
  for (let i = 0; i < count; i++) {
    for (const side of [1, -1]) {
      const angle = (i / count) * 2 * Math.PI;
      const plot =
        radius > 0
          ? { x: (radius + side * 6.6) * Math.sin(angle), y: radius - (radius + side * 6.6) * Math.cos(angle), z: 0, heading: angle }
          : { x: -400 + i * 25, y: side * 6.6, z: 0, heading: 0 };
      builder.box(plot, [0, 0, 0.02], [0.36, 0.36, 0.04], "#1b1b1b");
      builder.box(plot, [0, 0, 0.14], [0.24, 0.24, 0.2], ORANGE);
      builder.box(plot, [0, 0, 0.29], [0.17, 0.17, 0.12], "#efefea");
      builder.box(plot, [0, 0, 0.42], [0.1, 0.1, 0.16], ORANGE);
    }
  }
  return builder.build();
}

export const createBuildingMaterial = () => underTheSky(new MeshLambertMaterial({ map: paintSigns(), vertexColors: true }));

/** Writes on the gantry over the start line. */
export function nameGantry({ map }: MeshLambertMaterial, words: string): void {
  const g = (map!.image as HTMLCanvasElement).getContext("2d")!;
  g.fillStyle = "#12243a";
  g.fillRect(0, 266, 922, 108);
  g.fillStyle = "#f4f5f6";
  g.font = "900 66px Arial";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(words, 461, 324);
  map!.needsUpdate = true;
}

export const createBuildings = (geometry: BufferGeometry, material: MeshLambertMaterial) => new Mesh(geometry, material);
