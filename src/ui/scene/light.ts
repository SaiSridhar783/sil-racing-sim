// Sun, sky and haze of a clear late afternoon, and the reflections they cast on the cars.

import { BackSide, Color, FogExp2, Mesh, PMREMGenerator, Scene, ShaderMaterial, SphereGeometry, Vector3, type Texture, type WebGLRenderer } from "three";
import { grain } from "./noise.ts";

/** Towards the sun: just west of south, 28 degrees up, so that it lights the front and the right of a car on the grid. */
export const SUN = new Vector3(-0.06, -0.88, 0.47).normalize();
export const SUNLIGHT = new Color(1, 0.86, 0.66);
const HAZE = new Color(0.56, 0.68, 0.8);

/** Half the light is gone after about 2 km. */
export const haze = new FogExp2(HAZE, 0.0004);

/** The clear sky in a direction. Shared with the ground, whose reflections would cost too much as a texture. */
export const SKY = /* glsl */ `
vec3 clearSky(vec3 d, float glow) {
  vec3 colour = mix(vec3(${HAZE.toArray().join(", ")}), vec3(0.085, 0.21, 0.5), 1.0 - exp(-max(d.z, 0.0) * 3.4));
  return colour + vec3(${SUNLIGHT.toArray().join(", ")}) * (0.22 * pow(glow, 4.0) + 0.5 * pow(glow, 60.0));
}`;

/** Light from the whole sky on a surface facing `up`. */
export const SKYLIGHT = /* glsl */ `
vec3 skylight(vec3 up) { return vec3(0.4, 0.47, 0.56) * (0.6 + 0.4 * up.z); }`;

const vertexShader = /* glsl */ `
varying vec3 direction;
void main() {
  direction = position;
  // Depth 1: the sky is drawn last and only where nothing else is.
  gl_Position = (projectionMatrix * vec4(mat3(modelViewMatrix) * position, 1.0)).xyww;
}`;

const fragmentShader = /* glsl */ `
uniform sampler2D grain;
uniform vec3 sun, sunlight;
varying vec3 direction;
${SKY}
void main() {
  vec3 d = normalize(direction);
  float up = max(d.z, 0.0);
  float glow = max(dot(d, sun), 0.0);
  vec3 colour = clearSky(d, glow);

  // High thin cloud on a flat sheet, so that it gathers towards the horizon.
  vec2 sheet = d.xy / (up + 0.09) * 0.045;
  float veil = texture2D(grain, sheet * vec2(1.0, 2.1) + 0.17).g * 0.65 + texture2D(grain, sheet * vec2(3.1, 5.3)).a * 0.35;
  float cloud = smoothstep(0.4, 0.85, veil) * smoothstep(0.01, 0.16, up) * 0.8;
  colour = mix(colour, vec3(0.86, 0.87, 0.9) + sunlight * 0.5 * pow(glow, 6.0), cloud);

  colour += sunlight * 14.0 * smoothstep(0.99985, 0.99993, glow);
  // Seen only in reflections: the ground.
  colour = mix(colour, vec3(0.1, 0.105, 0.085), smoothstep(0.0, -0.04, d.z));
  gl_FragColor = vec4(colour, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createSky(): Mesh {
  const uniforms = { grain, sun: { value: SUN }, sunlight: { value: SUNLIGHT } };
  const material = new ShaderMaterial({ uniforms, vertexShader, fragmentShader, side: BackSide, depthWrite: false });
  const sky = new Mesh(new SphereGeometry(1, 48, 32), material);
  sky.frustumCulled = false;
  sky.renderOrder = 1;
  return sky;
}

export function reflections(renderer: WebGLRenderer): Texture {
  const scene = new Scene();
  scene.add(createSky());
  const generator = new PMREMGenerator(renderer);
  const { texture } = generator.fromScene(scene, 0.01);
  generator.dispose();
  return texture;
}
