// Soft discs that face the camera: smoke, dust, flames and the glow of lamps.

import { type Blending, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, PlaneGeometry, ShaderMaterial, type Vector3 } from "three";
import { grain } from "./noise.ts";
import { SUN, SUNLIGHT } from "./light.ts";

const vertexShader = /* glsl */ `
attribute vec4 centre;
attribute vec4 tone;
attribute float ground;
varying vec2 at, cloud;
varying float height;
varying vec4 shade;
varying vec3 east, north;
void main() {
  at = uv * 2.0 - 1.0;
  float turn = float(gl_InstanceID) * 2.4;
  cloud = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * at * 0.09 + vec2(float(gl_InstanceID) * 0.37, float(gl_InstanceID) * 0.61);
  vec4 seen = viewMatrix * vec4(centre.xyz, 1.0);
  shade = tone;
  // A puff thins out before the camera flies through it.
  shade.a *= smoothstep(0.6, 3.5, -seen.z);
  east = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  north = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec2 offset = at * 0.5 * centre.w;
  seen.xy += offset;
  height = centre.z + dot(viewMatrix[2].xy, offset) - ground;
  gl_Position = projectionMatrix * seen;
}`;

const HEAD = /* glsl */ `
uniform sampler2D grain;
uniform vec3 sun, sunlight;
varying vec2 at, cloud;
varying vec4 shade;
varying vec3 east, north;
varying float height;`;

/** Lit like a ball of cotton wool: bright towards the sun, blue-grey away from it. */
const SMOKE = /* glsl */ `${HEAD}
void main() {
  float r = dot(at, at);
  if (r > 1.0) discard;
  float wisps = texture2D(grain, cloud).g;
  float cover = shade.a * smoothstep(0.0, 0.75, (1.0 - r) * (0.35 + 1.1 * wisps) - 0.12);
  // Thins out towards the road instead of being cut off by it.
  cover *= smoothstep(0.0, 0.5, height);
  vec3 normal = east * at.x + north * at.y + cross(east, north) * sqrt(1.0 - r);
  float lit = 0.55 + 0.45 * dot(normal, sun);
  gl_FragColor = vec4(shade.rgb * (sunlight * lit * (0.8 + 0.4 * wisps) + vec3(0.22, 0.26, 0.32)), cover);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const GLOW = /* glsl */ `${HEAD}
void main() {
  float r = min(1.0, length(at));
  float fall = (1.0 - r) * (1.0 - r);
  gl_FragColor = vec4(shade.rgb * shade.a * (fall + 1.5 * fall * fall * fall), 1.0);
  #include <colorspace_fragment>
}`;

export class Sprites {
  readonly mesh: Mesh<InstancedBufferGeometry, ShaderMaterial>;
  private readonly centre: InstancedBufferAttribute;
  private readonly tone: InstancedBufferAttribute;
  private readonly ground: InstancedBufferAttribute;

  constructor(readonly count: number, look: "smoke" | "glow", blending: Blending) {
    const card = new PlaneGeometry(1, 1);
    const geometry = new InstancedBufferGeometry();
    geometry.setIndex(card.index);
    geometry.setAttribute("position", card.getAttribute("position"));
    geometry.setAttribute("uv", card.getAttribute("uv"));
    this.centre = new InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(DynamicDrawUsage);
    this.tone = new InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(DynamicDrawUsage);
    this.ground = new InstancedBufferAttribute(new Float32Array(count), 1).setUsage(DynamicDrawUsage);
    geometry.setAttribute("centre", this.centre).setAttribute("tone", this.tone).setAttribute("ground", this.ground);
    geometry.instanceCount = 0;
    const uniforms = { grain, sun: { value: SUN }, sunlight: { value: SUNLIGHT } };
    const material = new ShaderMaterial({ uniforms, vertexShader, fragmentShader: look === "smoke" ? SMOKE : GLOW, transparent: true, depthWrite: false, blending });
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
  }

  /** Starts a new picture; `add` fills it. */
  begin(): void {
    this.mesh.geometry.instanceCount = 0;
  }

  add({ x, y, z }: Vector3, size: number, colour: readonly [number, number, number], alpha: number, ground = 0): void {
    const i = this.mesh.geometry.instanceCount++;
    this.centre.setXYZW(i, x, y, z, size);
    this.tone.setXYZW(i, ...colour, alpha);
    this.ground.setX(i, ground);
  }

  end(): void {
    this.centre.needsUpdate = this.tone.needsUpdate = this.ground.needsUpdate = true;
  }
}
