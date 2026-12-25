// The camera of the teardown view: turns around a point, glides instead of jumping and keeps its framing while parts move apart.

import { MathUtils, PerspectiveCamera, type Sphere, Vector3 } from "three";

const VIEW = 26;
/** The closest look, metres: a thread fills the screen. */
const NEAREST = 0.012;
/** Seconds in which most of a movement is done: under the visitor's hand, and when the camera flies by itself. */
const HAND = 0.07;
const FLIGHT = 0.3;
/** What is looked at fills this much of the picture. */
const FILL = 1.12;

interface Pose {
  target: Vector3;
  distance: number;
  /** Radians: 0 looks at the car from the front, a quarter turn from its left. */
  azimuth: number;
  elevation: number;
}

export class Orbit {
  readonly camera = new PerspectiveCamera(VIEW, 1);
  /** Without glides, for visitors who asked for less motion. */
  abrupt = false;
  private readonly goal: Pose = { target: new Vector3(), distance: 5, azimuth: MathUtils.degToRad(38), elevation: MathUtils.degToRad(20) };
  private readonly now: Pose = { ...this.goal, target: new Vector3() };
  private frame: Sphere | null = null;
  private flying = false;

  constructor() {
    this.camera.up.set(0, 0, 1);
  }

  /** The direction from which the camera looks, or is about to. */
  get direction(): Vector3 {
    return towards(this.goal);
  }

  /** Metres that one pixel covers at the target. */
  metresPerPixel(height: number): number {
    return (2 * this.now.distance * Math.tan(MathUtils.degToRad(VIEW / 2))) / height;
  }

  turn(azimuth: number, elevation: number): void {
    this.flying = false;
    this.goal.azimuth += azimuth;
    this.goal.elevation = MathUtils.clamp(this.goal.elevation + elevation, -1.45, 1.5);
  }

  /** Everything around `about` grows or shrinks, so what is under the pointer stays there. */
  zoom(factor: number, about: Vector3 = this.goal.target): void {
    this.flying = false;
    const { goal } = this;
    const distance = MathUtils.clamp(goal.distance * factor, NEAREST, this.farthest);
    goal.target.lerp(about, 1 - distance / goal.distance);
    goal.distance = distance;
  }

  /** Pixels to the right and down. */
  pan(right: number, down: number, height: number): void {
    this.flying = false;
    const step = this.metresPerPixel(height);
    const [across, up] = [0, 1].map((column) => new Vector3().setFromMatrixColumn(this.camera.matrix, column));
    this.goal.target.addScaledVector(across, -right * step).addScaledVector(up, down * step);
    // What is looked at can be pushed to the edge of the picture but not lost.
    if (!this.frame) return;
    const away = this.goal.target.clone().sub(this.frame.center).clampLength(0, this.frame.radius * 1.5);
    this.goal.target.copy(this.frame.center).add(away);
  }

  flyTo(frame: Sphere, from?: Vector3): void {
    this.frame = frame.clone();
    this.flying = true;
    this.goal.target.copy(frame.center);
    this.goal.distance = this.distanceFor(frame.radius);
    if (!from) return;
    this.goal.elevation = Math.asin(MathUtils.clamp(from.z, -1, 1));
    const turn = Math.atan2(from.y, from.x) - this.goal.azimuth;
    // The short way round.
    this.goal.azimuth += Math.atan2(Math.sin(turn), Math.cos(turn));
  }

  /** Something else is framed from now on, but the camera stays where it is. */
  adopt(frame: Sphere): void {
    if (!this.frame) return this.flyTo(frame);
    this.frame = frame.clone();
  }

  /** The things in the picture have spread or moved: they keep their size and place in it. */
  follow(frame: Sphere): void {
    if (!this.frame) return this.flyTo(frame);
    const { goal } = this;
    const growth = frame.radius / this.frame.radius;
    goal.target.sub(this.frame.center).multiplyScalar(growth).add(frame.center);
    goal.distance = Math.max(NEAREST, goal.distance * growth);
    this.frame = frame.clone();
  }

  /** Returns whether the picture changes. */
  update(dt: number): boolean {
    const { goal, now, camera } = this;
    const apart = Math.max(
      Math.abs(goal.azimuth - now.azimuth), Math.abs(goal.elevation - now.elevation),
      goal.target.distanceTo(now.target) / now.distance, Math.abs(Math.log(goal.distance / now.distance)),
    );
    const near = apart < 2e-4;
    const share = near || this.abrupt ? 1 : 1 - Math.exp(-dt / (this.flying ? FLIGHT : HAND));
    now.azimuth = MathUtils.lerp(now.azimuth, goal.azimuth, share);
    now.elevation = MathUtils.lerp(now.elevation, goal.elevation, share);
    now.target.lerp(goal.target, share);
    now.distance *= (goal.distance / now.distance) ** share;
    if (near) this.flying = false;

    camera.near = now.distance * 0.04;
    camera.far = now.distance + 4 * (this.frame?.radius ?? 1) + 12;
    camera.position.copy(now.target).addScaledVector(towards(now), now.distance);
    camera.lookAt(now.target);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    return apart > 0;
  }

  resize(aspect: number): void {
    const before = this.distanceFor(1);
    this.camera.aspect = aspect;
    this.goal.distance *= this.distanceFor(1) / before;
  }

  private get farthest(): number {
    return this.frame ? this.distanceFor(this.frame.radius) * 3 : 60;
  }

  private distanceFor(radius: number): number {
    const upright = Math.tan(MathUtils.degToRad(VIEW / 2));
    return radius / Math.sin(Math.atan(upright * Math.min(1, this.camera.aspect))) / FILL;
  }
}

const towards = ({ azimuth, elevation }: Pose) =>
  new Vector3(Math.cos(elevation) * Math.cos(azimuth), Math.cos(elevation) * Math.sin(azimuth), Math.sin(elevation));
