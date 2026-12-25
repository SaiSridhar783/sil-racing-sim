// One car: body, wheels, lamps and brakes, and the see-through shell it becomes when the other car drives through it.

import {
  type BufferGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Euler,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  type IUniform,
  type Material,
  MathUtils,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  type Object3D,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  type Texture,
  Vector3,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Channel } from "../../host/names.gen.ts";
import { AXLES, type BodyShape, buildBody } from "./body.ts";
import { Livery } from "./livery.ts";
import { extend } from "./shader.ts";
import { buildBrake, buildWheel, TYRES } from "./wheel.ts";

export interface Source {
  get(channel: Channel): number;
}

export const WHEELS = ["fl", "fr", "rl", "rr"] as const;
/** Centre of gravity above the ground at rest. */
const CENTRE = 0.44;
/** Seconds a frame is exposed for, as far as the marks on the tyres are concerned. */
const EXPOSURE = 1 / 90;
const FADE = 0.2;

/** Where a car is at the moment the frame is shown. */
export class Pose {
  readonly position = new Vector3();
  readonly turn = new Quaternion();
  readonly velocity = new Vector3();
  yaw = 0;
  speed = 0;
  s = 0;

  read(car: Source, lead: number): void {
    this.yaw = car.get("yaw");
    this.turn.setFromEuler(new Euler(car.get("roll"), car.get("pitch"), this.yaw, "ZYX"));
    this.velocity.set(car.get("vx"), car.get("vy"), car.get("vz")).applyQuaternion(this.turn);
    this.position.set(car.get("x"), car.get("y"), car.get("z")).addScaledVector(this.velocity, lead);
    this.yaw += car.get("yaw_rate") * lead;
    this.speed = car.get("speed");
    this.s = car.get("s");
  }

  /** World position of a point of the car, given as in body.ts. */
  world(x: number, y: number, z: number, into = new Vector3()): Vector3 {
    return into.set(x, y, z - CENTRE).applyQuaternion(this.turn).add(this.position);
  }
}

const DISSOLVE_HEAD = /* glsl */ `
uniform float gone, brake;
/** An even pattern of thresholds, so that a half-gone car is a fine mesh. */
float threshold(vec2 pixel) { return fract(52.9829189 * fract(dot(floor(pixel), vec2(0.06711056, 0.00583715)))); }`;
const DISSOLVE = /* glsl */ `if (gone > threshold(gl_FragCoord.xy)) discard;`;
const METAL_VERTEX = /* glsl */ `attribute float metal; attribute float brakes; varying float shine; varying float lit;`;
const METAL_POSITION = /* glsl */ `shine = metal; lit = brakes;`;
const METAL_HEAD = /* glsl */ `varying float shine; varying float lit;`;
const POLISH = {
  roughnessmap_fragment: /* glsl */ `roughnessFactor = mix(0.85, 0.28, shine);`,
  metalnessmap_fragment: /* glsl */ `metalnessFactor = shine;`,
};

/** `brake` lights the lamps, `gone` = 0 solid .. 1 dissolved. */
interface Uniforms extends Record<string, IUniform<number>> {
  gone: IUniform<number>;
  brake: IUniform<number>;
}

function createMaterials(livery: Livery, uniforms: Uniforms, envMap: Texture) {
  /** `varyings` are declared on both sides, `position` fills them, `fragment` uses them. */
  const solid = <M extends Material>(name: string, material: M, code: { attributes?: string; varyings?: string; position?: string; fragment?: Record<string, string> } = {}) => {
    const { attributes = "", varyings = "", position = "", fragment = {} } = code;
    return extend(material, {
      name,
      uniforms,
      vertex: { common: METAL_VERTEX + attributes + varyings, begin_vertex: METAL_POSITION + position },
      fragment: { common: METAL_HEAD + DISSOLVE_HEAD + varyings, clipping_planes_fragment: DISSOLVE, ...fragment },
    });
  };
  const standard = (parameters: ConstructorParameters<typeof MeshStandardMaterial>[0]) => new MeshStandardMaterial({ side: DoubleSide, envMap, ...parameters });
  return {
    paint: solid("car-paint", standard({ map: livery.texture, roughness: 0.27, metalness: 0.12, envMapIntensity: 1.1 })),
    glass: solid("car-glass", standard({ color: "#06090c", roughness: 0.06, envMapIntensity: 1.2 })),
    trim: solid("car-trim", standard({ vertexColors: true }), { fragment: POLISH }),
    lamps: solid("car-lamps", new MeshBasicMaterial({ vertexColors: true, side: DoubleSide }), {
      fragment: { color_fragment: /* glsl */ `diffuseColor.rgb *= mix(1.6, mix(0.14, 1.5, brake), lit);` },
    }),
    wheel: solid("car-wheel", standard({ vertexColors: true }), {
      attributes: /* glsl */ `attribute float smear;`,
      varyings: /* glsl */ `varying float blur; varying vec3 local;`,
      position: /* glsl */ `blur = smear; local = position;`,
      fragment: {
        // Two yellow arcs on the sidewall, smeared by as much as the wheel turns while the shutter is open.
        color_fragment: /* glsl */ `
          float ring = step(0.286, length(local.xz)) * step(length(local.xz), 0.305) * step(0.12, local.y);
          float angle = abs(mod(atan(local.x, local.z), 3.14159265) - 1.5707963);
          float wide = max(blur, fwidth(angle) * 0.5);
          float arc = clamp((0.58 - angle) / wide + 0.5, 0.0, 1.0);
          arc = mix(arc, 0.37, smoothstep(1.2, 2.6, blur));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8, 0.53, 0.02), ring * arc);`,
        ...POLISH,
      },
    }),
    brake: solid("car-brake", standard({ vertexColors: true }), {
      attributes: /* glsl */ `attribute float heat;`,
      varyings: /* glsl */ `varying float glow;`,
      position: /* glsl */ `glow = heat * brakes;`,
      fragment: {
        emissivemap_fragment: /* glsl */ `totalEmissiveRadiance += glow * mix(vec3(1.6, 0.12, 0.01), vec3(4.0, 1.1, 0.15), glow);`,
        ...POLISH,
      },
    }),
  };
}

/** Rim light only: the outline stays readable and the car behind it can be seen. */
function createShellMaterial(colour: Color, shown: IUniform<number>): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    uniforms: { colour: { value: colour }, shown },
    vertexShader: /* glsl */ `
      varying vec3 facing, towards;
      void main() {
        mat4 place = modelViewMatrix;
        #ifdef USE_INSTANCING
          place = place * instanceMatrix;
        #endif
        vec4 seen = place * vec4(position, 1.0);
        facing = mat3(place) * normal;
        towards = -seen.xyz;
        gl_Position = projectionMatrix * seen;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 colour;
      uniform float shown;
      varying vec3 facing, towards;
      void main() {
        float rim = 1.0 - abs(dot(normalize(facing), normalize(towards)));
        gl_FragColor = vec4(colour * (1.0 + 0.6 * rim), (0.2 + 0.75 * rim * rim) * shown);
        #include <colorspace_fragment>
      }`,
  });
}

/** The soft darkness under a car, which one low sun does not give. */
function createUnderside(uniforms: Uniforms): Mesh {
  const material = new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms,
    vertexShader: /* glsl */ `varying vec2 at; void main() { at = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform float gone;
      varying vec2 at;
      void main() {
        vec2 edge = smoothstep(vec2(1.0), vec2(0.72, 0.5), abs(at));
        gl_FragColor = vec4(0.0, 0.0, 0.0, 0.62 * edge.x * edge.y * (1.0 - gone));
      }`,
  });
  const mesh = new Mesh(new PlaneGeometry(5.3, 2.7), material);
  mesh.position.set(0.15, 0, 0.045 - CENTRE);
  return mesh;
}

const discGlow = (car: Source, wheel: number): number => {
  const name = WHEELS[wheel];
  const work = (car.get(`bar_${name}`) * (wheel < 2 ? 45 : 26) * Math.abs(car.get(`omega_${name}`))) / 4000;
  return MathUtils.smoothstep(car.get(`disc_temp_${name}`) + work, 430, 700);
};

export class CarModel {
  readonly root = new Group();
  readonly pose = new Pose();
  private readonly livery: Livery;
  private readonly uniforms: Uniforms = { gone: { value: 0 }, brake: { value: 0 } };
  private readonly shown: IUniform<number> = { value: 0 };
  private readonly solid = new Group();
  private readonly shell = new Group();
  private readonly spin = [0, 0, 0, 0];
  /** One mesh per axle and part; the shell's wheels share the matrices. */
  private readonly wheels: InstancedMesh[] = [];
  private readonly brakes: InstancedMesh[] = [];
  private readonly smear = AXLES.map(() => new InstancedBufferAttribute(new Float32Array(2), 1).setUsage(DynamicDrawUsage));
  private readonly heat = AXLES.map(() => new InstancedBufferAttribute(new Float32Array(2), 1).setUsage(DynamicDrawUsage));

  constructor(colour: string, number: string, reflections: Texture) {
    this.livery = new Livery(colour, number);
    const materials = createMaterials(this.livery, this.uniforms, reflections);
    const shape = buildBody(colour);
    for (const part of ["paint", "trim", "glass", "lamps"] as const) this.solid.add(casting(new Mesh(shape[part], materials[part])));
    const depth = new MeshBasicMaterial({ colorWrite: false, side: DoubleSide });
    const veil = createShellMaterial(new Color(colour), this.shown);
    const outline = mergeShape(shape);
    this.shell.add(ordered(new Mesh(outline, depth), 3), ordered(new Mesh(outline, veil), 4));
    for (const group of [this.solid, this.shell]) for (const mesh of group.children) mesh.position.z = -CENTRE;

    TYRES.forEach((tyre, axle) => {
      const wheel = new InstancedMesh(buildWheel(tyre).setAttribute("smear", this.smear[axle]), materials.wheel, 2);
      const brake = new InstancedMesh(buildBrake().setAttribute("heat", this.heat[axle]), materials.brake, 2);
      this.wheels.push(wheel);
      this.brakes.push(brake);
      this.solid.add(casting(wheel), brake);
      for (const [material, order] of [
        [depth, 3],
        [veil, 4],
      ] as const) {
        const ghost = new InstancedMesh(wheel.geometry, material, 2);
        ghost.instanceMatrix = wheel.instanceMatrix;
        this.shell.add(ordered(ghost, order));
      }
    });
    this.root.add(this.solid, this.shell, ordered(createUnderside(this.uniforms), 1));
    this.root.traverse((object) => (object.frustumCulled = false));
  }

  setSill(text: string): void {
    this.livery.setSill(text);
  }

  /** `dt` = simulated seconds since the last call. */
  update(car: Source, dt: number, lead: number, ghost: boolean): void {
    this.pose.read(car, lead);
    this.root.position.copy(this.pose.position);
    this.root.quaternion.copy(this.pose.turn);
    this.uniforms.brake.value = car.get("brake") > 0.02 ? 1 : 0;
    this.fade(ghost ? dt / FADE : -dt / FADE);
    WHEELS.forEach((_, i) => this.placeWheel(car, i, dt, lead));
  }

  /** While preparing, everything has to be drawn once. */
  showAll(all: boolean): void {
    this.shell.visible = all || this.shown.value > 0;
  }

  /** At once, or after a jump two cars in the same place would flicker. */
  turnToGlass(): void {
    this.fade(1);
  }

  private fade(step: number): void {
    this.shown.value = MathUtils.clamp(this.shown.value + step, 0, 1);
    this.uniforms.gone.value = this.shown.value;
    this.solid.visible = this.shown.value < 1;
    this.shell.visible = this.shown.value > 0;
    this.solid.traverse((object) => (object.castShadow = object.userData.casts === true && this.shown.value < 0.5));
  }

  private placeWheel(car: Source, i: number, dt: number, lead: number): void {
    const [axle, side] = [i >> 1, i % 2 === 0 ? 1 : -1];
    const name = WHEELS[i];
    const omega = car.get(`omega_${name}`);
    this.spin[i] = (this.spin[i] + omega * dt) % (2 * Math.PI);
    const { radius, halfTrack } = TYRES[axle];
    const place = new Matrix4().makeRotationZ((axle === 0 ? car.get("steer") : 0) + (side > 0 ? 0 : Math.PI));
    place.setPosition(AXLES[axle], side * halfTrack, radius - CENTRE + car.get(`travel_${name}`));
    this.brakes[axle].setMatrixAt(i % 2, place);
    this.wheels[axle].setMatrixAt(i % 2, place.multiply(new Matrix4().makeRotationY(side * (this.spin[i] + omega * lead))));
    this.smear[axle].setX(i % 2, Math.abs(omega) * EXPOSURE);
    this.heat[axle].setX(i % 2, discGlow(car, i));
    for (const changed of [this.brakes[axle].instanceMatrix, this.wheels[axle].instanceMatrix, this.smear[axle], this.heat[axle]]) changed.needsUpdate = true;
  }
}

function casting<T extends Object3D>(mesh: T): T {
  mesh.userData.casts = true;
  return mesh;
}

function ordered<T extends Object3D>(mesh: T, order: number): T {
  mesh.renderOrder = order;
  return mesh;
}

/** Position and normal of all parts of the body in one geometry. */
function mergeShape(shape: BodyShape): BufferGeometry {
  return mergeGeometries(
    Object.values(shape).map((part: BufferGeometry) => {
      const bare = part.clone();
      for (const name of Object.keys(bare.attributes)) if (name !== "position" && name !== "normal") bare.deleteAttribute(name);
      return bare;
    }),
  );
}
