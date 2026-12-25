// Puts a venue together: the circuit from the car's track table, or the proving ground.

import { type BufferGeometry, Group, MathUtils, Mesh, PlaneGeometry, Vector4 } from "three";
import type { Setup, TrackTable } from "../../host/sim.ts";
import { findCorners, type Corner } from "../circuit.ts";
import type { Circuit } from "../session.ts";
import { createBarrierMaterials, createBarriers } from "./barriers.ts";
import { type Block, buildCones, buildFacilities, createBuildingMaterial, createBuildings, nameGantry } from "./buildings.ts";
import { Course, type Ground, pad, type Site } from "./ground.ts";
import { Land } from "./land.ts";
import { paintShade, type Shade } from "./shade.ts";
import { createGroundMaterials, type GroundUniforms, noShade } from "./surface.ts";
import { createTreeMaterial, createTrees, paintCrowns, plantTrees } from "./trees.ts";
import { buildRoad } from "./road.ts";

type Params = NonNullable<Setup["params"]>;

/** A place for a television camera. */
export interface Post {
  s: number;
  x: number;
  y: number;
  z: number;
}

export interface Venue {
  scenery: Group;
  ground: Ground;
  /** In order of distance along the circuit; none on the pad. */
  posts: Post[];
  lap: number;
  /** Sets the materials up for this venue. */
  enter(): void;
}

const POST_BEYOND_LINE = 9;
const POST_HEIGHT = 4;
const HIGHEST_POST = 12;
const CAR_HEIGHT = 1;
/** On straights longer than this between two corners, more cameras stand beside the road. */
const POST_SPACING = 270;
/** The road each camera has to see without a tree in the way. */
const COVERAGE = 300;

/** One on the outside of every corner, and along the straights with the sun behind them. */
function placePosts(course: Course, corners: readonly Corner[]): Post[] {
  const post = (s: number, side: number): Post => {
    const { x, y, z } = course.point(s, side * (course.edge({ s, n: side }) + POST_BEYOND_LINE));
    return { s: ((s % course.length) + course.length) % course.length, x, y, z: z + POST_HEIGHT };
  };
  const posts = corners.map(({ apex }) => post(apex, course.value("kappa", apex) > 0 ? -1 : 1));
  corners.forEach(({ to }, i) => {
    const next = i + 1 < corners.length ? corners[i + 1].from : corners[0].from + course.length;
    const extra = Math.floor((next - to) / POST_SPACING);
    for (let k = 1; k <= extra; k++) {
      // The sun stands in the south: right of a road that runs east.
      const s = to + ((next - to) * k) / (extra + 1);
      posts.push(post(s, Math.cos(course.value("heading", s)) > 0 ? -1 : 1));
    }
  });
  posts.sort((a, b) => a.s - b.s);
  posts.forEach((post, i) => raise(course, post, posts.at(i - 1)!));
  return posts;
}

/** Raises a camera until no crest hides a car from it on the way from the previous camera. */
function raise(course: Course, post: Post, previous: Post): void {
  const stretch = MathUtils.euclideanModulo(post.s - previous.s, course.length);
  const cars = Array.from({ length: Math.ceil(stretch / 10) }, (_, i) => course.point(post.s - i * 10, 0));
  const hidden = (car: { x: number; y: number; z: number }) => {
    const samples = Math.ceil(Math.hypot(car.x - post.x, car.y - post.y) / 8);
    return Array.from({ length: samples }, (_, i) => i / samples).some((share) => {
      const at = (axis: "x" | "y" | "z") => MathUtils.lerp(car[axis], post[axis], share);
      return course.near(at("x"), at("y")).height > at("z") + CAR_HEIGHT * (1 - share);
    });
  };
  for (let metres = 0; metres < HIGHEST_POST - POST_HEIGHT && cars.some(hidden); metres++) post.z++;
}

/** True near a line of sight from a camera to its stretch of road. */
function viewTester(course: Course, posts: readonly Post[]): (x: number, y: number) => boolean {
  const sights = posts.map((post) => ({ post, ends: Array.from({ length: COVERAGE / 12 }, (_, i) => course.point(post.s + 40 - i * 12, 0)) }));
  return (x, y) =>
    sights.some(({ post, ends }) => {
      const [px, py] = [x - post.x, y - post.y];
      if (px * px + py * py > COVERAGE ** 2) return false;
      return ends.some((end) => {
        const [dx, dy] = [end.x - post.x, end.y - post.y];
        const along = Math.min(1, Math.max(0, (px * dx + py * dy) / (dx * dx + dy * dy)));
        return (along * dx - px) ** 2 + (along * dy - py) ** 2 < 11 ** 2;
      });
    });
}

function insideBlock(blocks: readonly Block[], x: number, y: number): boolean {
  return blocks.some((block) => {
    const [dx, dy] = [x - block.x, y - block.y];
    const [cos, sin] = [Math.cos(block.heading), Math.sin(block.heading)];
    return Math.abs(dx * cos + dy * sin) < block.length / 2 + 6 && Math.abs(dy * cos - dx * sin) < block.depth / 2 + 9;
  });
}

/** Builds venues out of one set of materials, so that changing venue compiles nothing. */
export class VenueBuilder {
  private readonly uniforms: GroundUniforms = {
    wet: { value: 0 },
    patches: { value: [new Vector4(), new Vector4()] },
    patchGrip: { value: [1, 1] },
    padRadius: { value: 0 },
    shade: { value: noShade() },
    shadeArea: { value: new Vector4(0, 0, 1, 1) },
    gridLine: { value: 0 },
    circuitLength: { value: 0 },
  };
  private readonly surfaces = createGroundMaterials(this.uniforms);
  private readonly barriers = createBarrierMaterials();
  private readonly buildings = createBuildingMaterial();
  private readonly trees = createTreeMaterial();
  private painted = false;

  /** A mesh per material of the venues, for compiling them all before the first frame. */
  samples(): Group {
    const plane = new PlaneGeometry(0.01, 0.01);
    return new Group().add(...Object.values(this.surfaces).map((material) => receiving(plane, material)));
  }

  /** Paints what the trees look like, the first time it is asked. */
  paint(): void {
    if (this.painted) return;
    this.painted = true;
    paintCrowns(this.trees);
  }

  /** Friction, in place: the circuit does not have to be built again for a shower. */
  setGrip(params: Params): void {
    this.uniforms.wet.value = (params.grip ?? 1) < 0.85 ? 1 : 0;
    this.uniforms.patches.value[0].set(params.patch1_from ?? 0, params.patch1_to ?? 0, params.patch1_right ?? 0, params.patch1_left ?? 0);
    this.uniforms.patches.value[1].set(params.patch2_from ?? 0, params.patch2_to ?? 0, params.patch2_right ?? 0, params.patch2_left ?? 0);
    this.uniforms.patchGrip.value = [params.patch1_mu ?? 1, params.patch2_mu ?? 1];
  }

  circuit(track: TrackTable, circuit: Circuit): Venue {
    const course = new Course(track);
    const corners = findCorners(track, circuit);
    const posts = placePosts(course, corners);
    const { geometry, blocks } = buildFacilities(course, corners);
    const inView = viewTester(course, posts);
    const { scenery, shade } = this.countryside(course, blocks, (x, y) => insideBlock(blocks, x, y) || inView(x, y));
    scenery.add(receiving(buildRoad(course), this.surfaces.circuit), createBarriers(course, corners, this.barriers), createBuildings(geometry, this.buildings));
    const enter = () => {
      this.uniforms.gridLine.value = course.value("line_n", -8);
      this.uniforms.circuitLength.value = course.length;
      // No name of a real place on a sign that its owner did not put up.
      nameGantry(this.buildings, circuit === 0 ? "CIRCUIT DE LA BOUCLE" : "GRAND PRIX LAYOUT");
      this.castShade(shade);
    };
    return { scenery, ground: course, posts, lap: course.length, enter };
  }

  provingGround(radius: number): Venue {
    const { west, east, south, north } = pad.bounds;
    const sheet = new PlaneGeometry(east - west, north - south).translate((east + west) / 2, (north + south) / 2, 0);
    const { scenery, shade } = this.countryside(pad, [], () => false);
    scenery.add(receiving(sheet, this.surfaces.pad), createBuildings(buildCones(radius), this.buildings));
    const enter = () => {
      this.uniforms.padRadius.value = radius;
      this.castShade(shade);
    };
    return { scenery, ground: pad, posts: [], lap: 0, enter };
  }

  private countryside(site: Site, blocks: readonly Block[], open: (x: number, y: number) => boolean): { scenery: Group; shade: Shade } {
    const land = new Land(site);
    const trees = plantTrees(site, land, open);
    const meadows = receiving(land.geometry, this.surfaces.land);
    // After the road, which hides most of what lies under it, and before the sky.
    meadows.renderOrder = 0.5;
    const scenery = new Group().add(meadows, createTrees(trees, this.trees));
    return { scenery, shade: paintShade(site, trees, blocks) };
  }

  private castShade({ map, area }: Shade): void {
    this.uniforms.shade.value = map;
    this.uniforms.shadeArea.value = area;
  }
}

function receiving(geometry: BufferGeometry, material: Mesh["material"]): Mesh {
  const mesh = new Mesh(geometry, material);
  mesh.receiveShadow = true;
  return mesh;
}
