// Smoke, dust, tyre marks, exhaust flames and the glow of lamps, all driven by the cars' channels.

import { AdditiveBlending, BufferAttribute, BufferGeometry, DynamicDrawUsage, Group, MathUtils, Mesh, NormalBlending, ShaderMaterial, Vector3 } from "three";
import { AXLES } from "./body.ts";
import { type Pose, type Source, WHEELS } from "./car.ts";
import type { Ground } from "./ground.ts";
import { randomiser } from "./noise.ts";
import { Sprites } from "./sprites.ts";
import { TYRES } from "./wheel.ts";

const PUFFS = 600;
const LIFE = 1.8;
/** Puffs a second from one wheel at full slide. */
const RATE = 60;
const SMOKE = [0.9, 0.9, 0.92] as const;
/** Dust and puffs a second at speed, by surface: asphalt and kerb raise none. */
const DUST = [null, null, { colour: [0.36, 0.34, 0.2], rate: 14 }, { colour: [0.62, 0.52, 0.38], rate: 45 }] as const;

const QUADS = 4096;
const MARK_WIDTH = 0.26;
const MARK_SPACING = 0.25;
const MARK_LIFT = 0.006;

const FLAME = 0.07;
const OVERRUN = 0.6;
const EXHAUSTS = [0.15, -0.15];

/** How hard a tyre slides, 0..1: the power it turns into heat, above what a tyre at the limit needs. */
export function sliding(car: Source, wheel: number): number {
  const name = WHEELS[wheel];
  const [vx, rim] = [car.get("vx"), car.get(`omega_${name}`) * TYRES[wheel >> 1].radius];
  const along = car.get(`fx_${name}`) * car.get(`slip_${name}`) * Math.max(Math.abs(vx), Math.abs(rim), 1);
  const across = car.get(`fy_${name}`) * vx * Math.tan(car.get(`alpha_${name}`));
  return MathUtils.clamp((Math.abs(along) + Math.abs(across) - 60e3) / 240e3, 0, 1);
}

interface Puff {
  position: Vector3;
  velocity: Vector3;
  age: number;
  colour: readonly [number, number, number];
  strength: number;
  /** Height of the ground where it was born. */
  ground: number;
}

class Smoke {
  readonly sprites = new Sprites(PUFFS, "smoke", NormalBlending);
  private puffs: Puff[] = [];
  private readonly random = randomiser(31);
  /** Parts of a puff left over from the last frame, per wheel. */
  private readonly owed = new Map<string, number>();

  clear(): void {
    this.puffs = [];
  }

  emit(key: string, amount: number, at: Vector3, pose: Pose, colour: Puff["colour"], strength: number): void {
    let owed = (this.owed.get(key) ?? 0) + amount;
    for (; owed >= 1; owed--) {
      const scatter = () => this.random() - 0.5;
      const velocity = pose.velocity.clone().multiplyScalar(0.16).add(new Vector3(scatter() * 2, scatter() * 2, 0.5 + this.random() * 0.6));
      // Born anywhere along the way the wheel has come since the last puff.
      const position = at.clone().addScaledVector(pose.velocity, -this.random() * 0.016).add(new Vector3(scatter() * 0.2, scatter() * 0.2, 0.12));
      this.puffs.push({ position, velocity, age: 0, colour, strength, ground: at.z });
    }
    this.owed.set(key, owed);
  }

  update(dt: number): void {
    this.puffs = this.puffs.filter((puff) => (puff.age += dt) < LIFE).slice(-PUFFS);
    this.sprites.begin();
    for (const { position, velocity, age, colour, strength, ground } of this.puffs) {
      position.addScaledVector(velocity, dt);
      velocity.multiplyScalar(Math.exp(-1.6 * dt));
      const share = age / LIFE;
      this.sprites.add(position, 0.5 + 2.5 * Math.sqrt(share), colour, strength * (1 - share) ** 1.4 * Math.min(1, age * 20 + 0.3), ground);
    }
    this.sprites.end();
  }
}

/** The last place a tyre left a mark: the two edges of the strip and its darkness. */
interface Edge {
  centre: Vector3;
  left: Vector3;
  right: Vector3;
  alpha: number;
}

class Marks {
  readonly mesh: Mesh<BufferGeometry, ShaderMaterial>;
  private readonly position = new BufferAttribute(new Float32Array(QUADS * 2 * 4 * 3), 3).setUsage(DynamicDrawUsage);
  private readonly alpha = new BufferAttribute(new Float32Array(QUADS * 2 * 4), 1).setUsage(DynamicDrawUsage);
  private readonly next = [0, 0];
  private readonly last = new Map<string, Edge>();

  constructor() {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", this.position).setAttribute("alpha", this.alpha);
    geometry.setIndex(Array.from({ length: QUADS * 2 }, (_, i) => [0, 1, 2, 1, 3, 2].map((k) => i * 4 + k)).flat());
    const material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -8,
      vertexShader: /* glsl */ `attribute float alpha; varying float dark; void main() { dark = alpha; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `varying float dark; void main() { gl_FragColor = vec4(vec3(0.03), dark); }`,
    });
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 0;
  }

  clear(): void {
    this.alpha.array.fill(0);
    this.alpha.needsUpdate = true;
    this.last.clear();
  }

  /** The tyre `key` of car 0 or 1 is at `at`, moving along `heading`. */
  lay(car: number, key: string, at: Vector3, heading: number, slide: number): void {
    const alpha = 0.75 * Math.sqrt(slide);
    const before = this.last.get(key);
    if (alpha === 0 && !before) return;
    if (before && before.centre.distanceTo(at) < MARK_SPACING) return;
    const across = new Vector3(-Math.sin(heading), Math.cos(heading), 0).multiplyScalar(MARK_WIDTH / 2);
    const edge = { centre: at.clone(), left: at.clone().add(across), right: at.clone().sub(across), alpha };
    if (before) this.write(car, before, edge);
    if (alpha === 0) this.last.delete(key);
    else this.last.set(key, edge);
  }

  private write(car: number, from: Edge, to: Edge): void {
    const first = (car * QUADS + this.next[car]) * 4;
    this.next[car] = (this.next[car] + 1) % QUADS;
    [from.left, from.right, to.left, to.right].forEach((corner, i) => {
      this.position.setXYZ(first + i, corner.x, corner.y, corner.z);
      this.alpha.setX(first + i, i < 2 ? from.alpha : to.alpha);
    });
    this.position.addUpdateRange(first * 3, 12);
    this.alpha.addUpdateRange(first, 4);
    this.position.needsUpdate = this.alpha.needsUpdate = true;
  }
}

class Flames {
  /** Seconds each car's flame has left to burn. */
  private readonly left = [0, 0];
  private readonly gear = [0, 0];
  private readonly untilPop = [0, 0];
  /** Seconds since the driver lifted at high revs. */
  private readonly lifted = [0, 0];
  private readonly random = randomiser(37);

  clear(): void {
    for (const clock of [this.left, this.gear, this.untilPop, this.lifted]) clock.fill(0);
  }

  update(i: number, car: Source, dt: number): number {
    const gear = car.get("gear");
    const upshift = this.gear[i] > 0 && gear === 0 && car.get("brake") === 0 && car.get("rpm") > 7500;
    this.gear[i] = gear;
    // Off the throttle at high revs, fuel burns in the exhaust 8 to 14 times a second for a moment.
    const overrun = car.get("plate") < 0.15 && car.get("rpm") > 5500 && car.get("speed") > 5;
    this.lifted[i] = overrun ? this.lifted[i] + dt : 0;
    this.untilPop[i] -= dt;
    // While the cars wait, no time passes in which a flame could go out.
    const pop = dt > 0 && overrun && this.lifted[i] < OVERRUN && this.untilPop[i] <= 0;
    if (pop) this.untilPop[i] = 1 / (8 + 6 * this.random());
    this.left[i] = upshift || pop ? FLAME : Math.max(0, this.left[i] - dt);
    return this.left[i] / FLAME;
  }
}

export class Effects {
  readonly scenery = new Group();
  private readonly smoke = new Smoke();
  private readonly marks = new Marks();
  private readonly flames = new Flames();
  private readonly glow = new Sprites(12, "glow", AdditiveBlending);

  constructor() {
    this.scenery.add(this.marks.mesh, this.smoke.sprites.mesh, this.glow.mesh);
  }

  clear(): void {
    this.smoke.clear();
    this.marks.clear();
    this.flames.clear();
  }

  update(cars: readonly Source[], poses: readonly Pose[], ground: Ground, eye: Vector3, dt: number): void {
    this.glow.begin();
    cars.forEach((car, i) => {
      WHEELS.forEach((_, wheel) => this.treat(i, car, wheel, poses[i], ground, dt));
      this.light(i, car, poses[i], eye, dt);
    });
    this.glow.end();
    this.smoke.update(dt);
  }

  private treat(i: number, car: Source, wheel: number, pose: Pose, ground: Ground, dt: number): void {
    const { halfTrack } = TYRES[wheel >> 1];
    const contact = pose.world(AXLES[wheel >> 1], wheel % 2 === 0 ? halfTrack : -halfTrack, 0);
    contact.z = ground.height(contact.x, contact.y, true) + MARK_LIFT;
    const key = `${i}${wheel}`;
    const surface = car.get(`surface_${WHEELS[wheel]}`);
    const slide = surface <= 1 ? sliding(car, wheel) : 0;
    const dust = DUST[surface];
    if (dust) this.smoke.emit(key, dust.rate * Math.min(1, pose.speed / 25) * dt, contact, pose, dust.colour, 0.5);
    else this.smoke.emit(key, RATE * slide * dt, contact, pose, SMOKE, 0.6);
    this.marks.lay(i, key, contact, Math.atan2(pose.velocity.y, pose.velocity.x), slide);
  }

  private light(i: number, car: Source, pose: Pose, eye: Vector3, dt: number): void {
    const flame = this.flames.update(i, car, dt);
    if (flame > 0) {
      for (const y of EXHAUSTS) {
        this.glow.add(pose.world(-2.18, y, 0.53), 0.45 + 0.35 * flame, [1, 0.42, 0.1], 1.1 * flame);
      }
    }
    // A lamp dazzles whoever it points at.
    const seen = (lamp: Vector3, forwards: 1 | -1) => {
      const towards = eye.clone().sub(lamp).normalize();
      const facing = Math.max(0, forwards * (towards.x * Math.cos(pose.yaw) + towards.y * Math.sin(pose.yaw))) ** 4;
      // In front of the bodywork, which would cut the disc in half.
      lamp.addScaledVector(towards, 0.5);
      return facing;
    };
    for (const side of [1, -1]) {
      const [front, rear] = [pose.world(2.3, side * 0.86, 0.62), pose.world(-2.2, side * 0.6, 0.76)];
      const [headlight, brake] = [seen(front, 1), car.get("brake") > 0.02 ? seen(rear, -1) : 0];
      if (headlight > 0) this.glow.add(front, 0.3 + 0.35 * headlight, [0.85, 0.92, 1], 0.4 * headlight);
      if (brake > 0) this.glow.add(rear, 0.6, [1, 0.04, 0.02], 0.4 * brake);
    }
  }
}
