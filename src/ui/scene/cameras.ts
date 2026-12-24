// The four cameras, the free orbit and the director's shots.

import { MathUtils, PerspectiveCamera, Vector3 } from "three";
import type { Camera, Shot } from "../stage.ts";
import type { Pose } from "./car.ts";
import type { Venue } from "./venue.ts";

const { clamp, degToRad, radToDeg } = MathUtils;

const CHASE = { behind: 5.9, up: 1.75, ahead: 5, aim: 0.85, lag: 0.12 };
/** Positions on the car: where the camera is and what it looks at. */
type Triple = readonly [number, number, number];
const MOUNTED: Record<"roof" | "wheel", { eye: Triple; aim: Triple; view: number }> = {
  roof: { eye: [0.18, 0, 1.24], aim: [12, 0, 0.75], view: 76 },
  wheel: { eye: [0.3, 1.75, 0.52], aim: [1.5, 0.86, 0.36], view: 58 },
};
/** Width by height from which a picture counts as low. */
const LOW_PICTURE = 1.9;
/** On the pad the television camera travels beside the cars, at this distance and height. */
const BESIDE = { away: 13, up: 2.6 };
const SHORTEST_SHOT = 3;
/** Beyond this gap a picture of both cars shows neither. */
const FAR_APART = 40;
/** Cars may run this far past a trackside camera before the next one takes over. */
const PAST = 35;

/** 0..1: how much of the way to go in `dt` when following with this lag. */
const follow = (dt: number, lag: number) => 1 - Math.exp(-dt / lag);
const turnTowards = (from: number, to: number, share: number) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * share;

/** Angles relative to the car, radians, and distance. */
interface Orbit {
  around: number;
  up: number;
  distance: number;
}

export class Cameras {
  readonly lens = new PerspectiveCamera(50, 1, 0.2, 9000);
  /** True while the camera stands beside the road. */
  trackside = false;
  /** Share of the picture, from its lower edge, that lies behind the dash. */
  covered = 0;
  private orbit: Orbit | null = null;
  private chosen: Camera = "tv";
  private readonly target = new Vector3();
  private direction = 0;
  private post = 0;
  private held = Infinity;
  /** Where the television camera points, from the followed car, and how many metres it shows. */
  private readonly aside = new Vector3();
  private width = 9;
  private settled = false;

  /** The next frame starts from the final position instead of moving there. */
  cut(): void {
    this.settled = false;
    this.held = Infinity;
  }

  /** The user drags by this many pixels: circle around the followed car, starting from the present view. */
  drag(dx: number, dy: number, car: Pose): void {
    if (!this.orbit) {
      const arm = this.lens.position.clone().sub(car.position);
      const distance = clamp(arm.length(), 4, 40);
      this.orbit = { around: Math.atan2(arm.y, arm.x) - car.yaw, up: Math.asin(clamp(arm.z / arm.length(), -1, 1)), distance };
      this.direction = car.yaw;
    }
    this.orbit.around -= dx * 0.006;
    this.orbit.up = clamp(this.orbit.up + dy * 0.005, 0.03, 1.45);
  }

  zoom(factor: number): void {
    if (this.orbit) this.orbit.distance = clamp(this.orbit.distance * factor, 3.2, 90);
  }

  update(camera: Camera, shot: Shot | null, followed: Pose, other: Pose | undefined, venue: Venue, dt: number): void {
    if (camera !== this.chosen) {
      this.chosen = camera;
      this.orbit = null;
      this.cut();
    }
    const elapsed = this.settled ? dt : Infinity;
    this.trackside = false;
    this.lens.clearViewOffset();
    if (shot) this.show(shot);
    else if (this.orbit) this.circle(this.orbit, followed, venue, dt);
    else if (camera === "roof" || camera === "wheel") this.mount(MOUNTED[camera], followed);
    else if (camera === "tv" && venue.posts.length > 0) this.televise(followed, other, venue, elapsed);
    else if (camera === "tv") this.travel(followed, other);
    else this.chase(followed, venue, elapsed);
    this.settled = true;
    this.lens.up.set(0, 0, 1);
    this.lens.lookAt(this.target);
    this.lens.updateMatrixWorld();
  }

  private show(shot: Shot): void {
    this.lens.position.set(...shot.position);
    this.target.set(...shot.target);
    this.zoomTo(shot.view, 0.3);
  }

  private mount({ eye, aim, view }: (typeof MOUNTED)["roof" | "wheel"], car: Pose): void {
    car.world(...eye, this.lens.position);
    car.world(...aim, this.target);
    this.zoomTo(view, 0.1);
  }

  private chase(car: Pose, venue: Venue, dt: number): void {
    // Part of the way between where the car points and where it goes, so that a slide shows.
    const forwards = car.speed > 3;
    const [along, across] = [Math.cos(car.yaw), Math.sin(car.yaw)];
    const travel = forwards ? car.velocity.clone().normalize() : new Vector3(along, across, 0);
    const aim = Math.atan2(0.4 * across + 0.6 * travel.y, 0.4 * along + 0.6 * travel.x);
    this.direction = turnTowards(this.direction, aim, follow(dt, CHASE.lag));
    const [cos, sin] = [Math.cos(this.direction), Math.sin(this.direction)];
    const { x, y } = car.position;
    this.place(x - CHASE.behind * cos, y - CHASE.behind * sin, CHASE.up, venue);
    const [tx, ty] = [x + CHASE.ahead * cos, y + CHASE.ahead * sin];
    this.target.set(tx, ty, venue.ground.height(tx, ty) + CHASE.aim);
    const { aspect } = this.lens;
    // In a low picture a car as wide as usual would fill the height and stand behind the dash.
    const low = Math.max(1, aspect / LOW_PICTURE);
    this.zoomTo(radToDeg(2 * Math.atan(Math.tan(degToRad(35 + 5 * clamp(car.speed / 75, 0, 1))) * low)), 0.2);
    // Moves the picture up, so that the car is not behind the dash that describes it.
    this.lens.setViewOffset(aspect, 1, 0, this.covered / 2, aspect, 1);
  }

  /** Side by side is how two runs on the pad compare: whoever stops sooner stays behind. */
  private travel(car: Pose, other: Pose | undefined): void {
    this.target.copy(car.position);
    if (other) this.target.lerp(other.position, 0.5);
    const { x, y } = this.target;
    this.lens.position.set(x + BESIDE.away * Math.sin(car.yaw), y - BESIDE.away * Math.cos(car.yaw), BESIDE.up);
    const gap = other ? other.position.distanceTo(car.position) : 0;
    this.zoomTo(Math.min(100, radToDeg(2 * Math.atan((gap + 10) / 2 / BESIDE.away))), 0.3);
  }

  private circle(orbit: Orbit, car: Pose, venue: Venue, dt: number): void {
    this.direction = turnTowards(this.direction, car.yaw, follow(dt, 0.25));
    const angle = this.direction + orbit.around;
    const flat = orbit.distance * Math.cos(orbit.up);
    const { x, y, z } = car.position;
    const eye = { x: x + flat * Math.cos(angle), y: y + flat * Math.sin(angle), z: z + orbit.distance * Math.sin(orbit.up) };
    // High above the barriers there is nothing to run into.
    if (orbit.distance * Math.sin(orbit.up) < 6) Object.assign(eye, venue.ground.confine(eye.x, eye.y, 1));
    this.lens.position.set(eye.x, eye.y, Math.max(eye.z, venue.ground.height(eye.x, eye.y) + 0.5));
    this.target.copy(car.position);
    this.zoomTo(55, 0.2);
  }

  private televise(car: Pose, other: Pose | undefined, venue: Venue, dt: number): void {
    this.choosePost(car, venue, dt);
    const { x, y, z } = venue.posts[this.post];
    this.lens.position.set(x, y, z);
    const gap = other ? other.position.distanceTo(car.position) : Infinity;
    const pair = other && gap < FAR_APART;
    const share = follow(dt, 0.35);
    const aside = pair ? other.position.clone().sub(car.position).multiplyScalar(0.5) : new Vector3();
    this.aside.lerp(aside, share);
    this.width += ((pair ? Math.max(9, gap + 7) : 9) - this.width) * share;
    this.target.copy(car.position).add(this.aside);
    const view = 2 * Math.atan(this.width / (2 * 0.6 * this.lens.position.distanceTo(this.target)));
    this.zoomTo(clamp(radToDeg(view), 8, 50), 1);
    this.trackside = true;
  }

  /** The camera the car is coming towards, but never a shot shorter than three seconds. */
  private choosePost(car: Pose, venue: Venue, dt: number): void {
    this.held += dt;
    if (this.held < SHORTEST_SHOT) return;
    const ahead = (i: number) => MathUtils.euclideanModulo(venue.posts[i].s - car.s + PAST, venue.lap);
    const best = venue.posts.reduce((nearest, _, i) => (ahead(i) < ahead(nearest) ? i : nearest), 0);
    if (best === this.post && this.held !== Infinity) return;
    this.post = best;
    this.held = 0;
  }

  /** Above the ground, and inside the barriers. */
  private place(x: number, y: number, up: number, { ground }: Venue): void {
    const free = ground.confine(x, y, 0.8);
    this.lens.position.set(free.x, free.y, ground.height(free.x, free.y) + up);
  }

  /** `view` = degrees across the width. */
  private zoomTo(view: number, near: number): void {
    this.lens.near = near;
    this.lens.fov = radToDeg(2 * Math.atan(Math.tan(degToRad(view) / 2) / this.lens.aspect));
    this.lens.updateProjectionMatrix();
  }
}
