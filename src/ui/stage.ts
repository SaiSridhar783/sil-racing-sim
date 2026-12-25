// The 3D picture: venue, cars, effects and cameras.

import { type Object3D, DirectionalLight, MathUtils, NeutralToneMapping, PCFShadowMap, Scene, Vector3, WebGLRenderer } from "three";
import type { Setup, Sim } from "../host/sim.ts";
import { Cameras } from "./scene/cameras.ts";
import { CarModel, type Pose, type Source } from "./scene/car.ts";
import { Effects } from "./scene/effects.ts";
import { createSky, haze, reflections, SUN, SUNLIGHT } from "./scene/light.ts";
import { COLOURS } from "./scene/livery.ts";
import { type Venue, VenueBuilder } from "./scene/venue.ts";
import type { Circuit } from "./session.ts";

export type Camera = "tv" | "chase" | "roof" | "wheel";

/** World coordinates in metres, field of view in degrees across the width. */
export interface Shot {
  position: readonly [number, number, number];
  target: readonly [number, number, number];
  view: number;
}

/** What the microphone at the camera needs to know about each car. */
export interface Hearing {
  distance: number;
  /** Rate of change of the distance, m/s. */
  opening: number;
}

/** More than this and the target laptop drops frames. */
const MOST_PIXELS = 1e6;
/** Half the length and width of a car's box, with the clearance at which it counts as overlapping. */
const BOX = [4.6 / 2 + 0.2, 2.05 / 2 + 0.2] as const;
const ROOF = 1.32;
const SUN_DISTANCE = 60;

export class Stage {
  camera: Camera = "tv";
  followed: 0 | 1 = 0;
  /** While set, replaces the chosen camera. */
  shot: Shot | null = null;
  /** This car is only an outline all the time, for comparison. */
  ghost: 0 | 1 | null = null;

  /** The teardown view borrows it while the race stands still. */
  readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly sun = new DirectionalLight(SUNLIGHT, 3.6);
  private readonly cars: readonly [CarModel, CarModel];
  private readonly effects = new Effects();
  private readonly cameras = new Cameras();
  private readonly builder = new VenueBuilder();
  /** Circuits are worth keeping while something else is shown. */
  private readonly venues = new Map<string, Venue>();
  private venue: Venue | null = null;
  private shown = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.toneMapping = NeutralToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.scene.fog = haze;
    const sky = reflections(this.renderer);
    this.cars = [new CarModel(...COLOURS[0], sky), new CarModel(...COLOURS[1], sky)];
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(1024, 1024);
    this.sun.shadow.normalBias = 0.02;
    this.scene.add(createSky(), this.sun, this.sun.target, this.effects.scenery, ...this.cars.map((car) => car.root));
    this.listenForDrags();
    this.resize();
  }

  /** Whether this circuit needs no building, which takes a moment. The pad never needs any worth mentioning. */
  has(params: NonNullable<Setup["params"]>): boolean {
    return params.venue === 1 || this.venues.has(nameOf(params));
  }

  /** Builds the circuit from the car's track table, or the pad with its friction patches when there is none. */
  setVenue(sim: Sim, params: NonNullable<Setup["params"]>): void {
    this.builder.setGrip(params);
    const radius = params.pad_radius ?? 0;
    const name = nameOf(params);
    if (!this.venues.has(name)) this.venues.set(name, sim.track.nodes > 0 ? this.builder.circuit(sim.track, (params.venue ?? 0) as Circuit) : this.builder.provingGround(radius));
    const venue = this.venues.get(name)!;
    if (venue === this.venue) return;
    if (this.venue) this.scene.remove(this.venue.scenery);
    this.scene.add(venue.scenery);
    venue.enter();
    this.venue = venue;
    this.cut();
  }

  /** The short text on the car's sill. */
  setSill(car: 0 | 1, text: string): void {
    this.cars[car].setSill(text);
  }

  /** Compiles every material the session can show and draws one frame. */
  async prepare(): Promise<void> {
    const samples = this.builder.samples();
    this.scene.add(samples);
    const compiled = this.renderer.compileAsync(this.scene, this.cameras.lens);
    // The graphics driver compiles beside this thread, which paints meanwhile.
    this.builder.paint();
    await compiled;
    this.cars.forEach((car) => car.showAll(true));
    // Whatever is out of view now would be sent to the GPU in the middle of the race.
    const culled: Object3D[] = [];
    this.scene.traverse((object) => object.frustumCulled && culled.push(object));
    culled.forEach((object) => (object.frustumCulled = false));
    this.renderer.render(this.scene, this.cameras.lens);
    culled.forEach((object) => (object.frustumCulled = true));
    // Reading a pixel waits for the GPU, which would otherwise still be busy with all this when the race starts.
    const gl = this.renderer.getContext();
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    this.cars.forEach((car) => car.showAll(false));
    this.scene.remove(samples);
  }

  /** Share of the picture, from its lower edge, that lies behind the dash. */
  set covered(share: number) {
    this.cameras.covered = share;
  }

  /** Cars have jumped (reset, recovery): clear smoke and marks, settle the camera. */
  cut(): void {
    this.effects.clear();
    this.cameras.cut();
    if (this.ghost !== null) this.cars[this.ghost].turnToGlass();
  }

  /** `dt` = simulated seconds since the last call, `lead` = seconds of real time not yet simulated. */
  draw(cars: readonly Sim[], dt: number, lead: number): void {
    if (!this.venue) throw new Error("setVenue comes before draw");
    this.shown = cars.length;
    const overlap = cars.length > 1 && overlapping(this.cars[0].pose, this.cars[1].pose);
    this.cars.forEach((model, i) => {
      const car: Source | undefined = cars[i];
      model.root.visible = car !== undefined;
      if (car) model.update(car, dt, lead, this.ghost === null ? overlap && i !== this.followed : i === this.ghost);
    });
    const poses = this.cars.slice(0, cars.length).map((model) => model.pose);
    const followed = this.cars[this.followed].pose;
    this.cameras.update(this.camera, this.shot, followed, poses[1 - this.followed], this.venue, dt);
    this.effects.update(cars, poses, this.venue.ground, this.cameras.lens.position, dt);
    this.aimSun(followed, poses[1 - this.followed]);
    this.renderer.render(this.scene, this.cameras.lens);
  }

  /** CSS pixels just above the car's roof, or null when it is out of the picture. */
  tag(car: 0 | 1): { x: number; y: number } | null {
    if (car >= this.shown) return null;
    const { x, y, z } = this.cars[car].pose.world(-0.2, 0, ROOF).project(this.cameras.lens);
    if (Math.abs(x) > 1 || Math.abs(y) > 1 || z > 1) return null;
    return { x: ((x + 1) / 2) * this.canvas.clientWidth, y: ((1 - y) / 2) * this.canvas.clientHeight };
  }

  hearing(car: 0 | 1): Hearing {
    const { position, velocity } = this.cars[car].pose;
    const away = position.clone().sub(this.cameras.lens.position);
    const distance = away.length();
    // Cameras that are not beside the road travel with the followed car.
    const ears = this.cameras.trackside ? new Vector3() : this.cars[this.followed].pose.velocity;
    return { distance, opening: velocity.clone().sub(ears).dot(away) / Math.max(distance, 1) };
  }

  resize(): void {
    const { clientWidth: width, clientHeight: height } = this.canvas;
    if (width === 0 || height === 0) return;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, Math.sqrt(MOST_PIXELS / (width * height))));
    this.renderer.setSize(width, height, false);
    this.cameras.lens.aspect = width / height;
  }

  /** The shadow map covers the followed car, and the other one while it is near. */
  private aimSun(followed: Pose, other: Pose | undefined): void {
    const gap = other ? other.position.distanceTo(followed.position) : Infinity;
    const both = gap < 24;
    const target = this.sun.target as Object3D;
    target.position.copy(followed.position);
    if (other && both) target.position.lerp(other.position, 0.5);
    this.sun.position.copy(target.position).addScaledVector(SUN, SUN_DISTANCE);
    const half = 4 + (both ? gap / 2 : 0);
    Object.assign(this.sun.shadow.camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: SUN_DISTANCE + 30 });
    this.sun.shadow.camera.updateProjectionMatrix();
  }

  private listenForDrags(): void {
    const { canvas } = this;
    canvas.addEventListener("pointerdown", (event) => canvas.setPointerCapture(event.pointerId));
    canvas.addEventListener("pointermove", (event) => {
      const dragging = event.buttons & 1 && canvas.hasPointerCapture(event.pointerId);
      if (dragging) this.cameras.drag(event.movementX, event.movementY, this.cars[this.followed].pose);
    });
    canvas.addEventListener("wheel", (event) => this.cameras.zoom(MathUtils.clamp(1 + event.deltaY * 0.001, 0.7, 1.4)), { passive: true });
  }
}

const nameOf = ({ venue = 0, pad_radius = 0 }: NonNullable<Setup["params"]>) => (venue === 1 ? `pad ${pad_radius}` : `circuit ${venue}`);

/** True while the two boxes touch, seen from above: no axis of either box separates them. */
function overlapping(a: Pose, b: Pose): boolean {
  const between = b.position.clone().sub(a.position);
  if (between.length() > 7) return false;
  return [a.yaw, a.yaw + Math.PI / 2, b.yaw, b.yaw + Math.PI / 2].every((angle) => {
    const reach = (pose: Pose) => BOX[0] * Math.abs(Math.cos(pose.yaw - angle)) + BOX[1] * Math.abs(Math.sin(pose.yaw - angle));
    return Math.abs(between.x * Math.cos(angle) + between.y * Math.sin(angle)) < reach(a) + reach(b);
  });
}
