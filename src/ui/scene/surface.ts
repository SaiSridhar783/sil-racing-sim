// What the ground is made of: asphalt, paint, kerbs, gravel, grass and woods, drawn per pixel from the position along
// and across the road. Lines stay sharp at any distance and nothing has to be laid on top of anything else.

import { DataTexture, MeshStandardMaterial, Vector4, type IUniform } from "three";
import { extend } from "./shader.ts";
import { grain } from "./noise.ts";
import { SKY, SKYLIGHT, SUN } from "./light.ts";

export interface GroundUniforms {
  /** 0 dry .. 1 wet */
  wet: IUniform<number>;
  /** from, to, right, left of the two friction patches */
  patches: IUniform<Vector4[]>;
  patchGrip: IUniform<[number, number]>;
  /** Radius of the painted circle on the pad, 0 for a straight lane. */
  padRadius: IUniform<number>;
  /** Shadows of trees and buildings seen from above, 1 = in the sun. */
  shade: IUniform<DataTexture>;
  /** West, south, width and height of the shade map. */
  shadeArea: IUniform<Vector4>;
  /** Racing line at the start, for the grid boxes. */
  gridLine: IUniform<number>;
  circuitLength: IUniform<number>;
}

const HELPERS = /* glsl */ `
varying vec3 ground;
/** woods planted here, and 1 where woods and fields are drawn instead */
varying vec2 woods;
uniform sampler2D grain, shade;
uniform vec3 sun;
uniform vec4 shadeArea, patches[2];
uniform float wet, patchGrip[2], padRadius, gridLine, circuitLength;
/** Size of a pixel on the ground. Taken once, up front: derivatives inside a branch would force the GPU to run every branch. */
vec2 pixelX, pixelY;
/** The noise texture spread over so many metres of ground. */
vec4 tap(vec2 at, float size) { return textureGrad(grain, at / size, pixelX / size, pixelY / size); }
/** The same at two sizes and angles, so that the eye does not find the repeat. */
vec4 loose(vec2 at, float size) {
  const mat2 turn = mat2(0.8, 0.6, -0.6, 0.8);
  float wider = size * 2.7;
  return 0.5 * (tap(at, size) + textureGrad(grain, turn * at / wider, turn * pixelX / wider, turn * pixelY / wider));
}
/** 1 between a and b, averaged over a pixel w wide. */
float band(float x, float a, float b, float w) {
  return clamp((x - a) / w + 0.5, 0.0, 1.0) - clamp((x - b) / w + 0.5, 0.0, 1.0);
}
/** Alternates between 0 and 1, each lasting half a period; grey when too small to see. */
float stripes(float x, float period, float w) {
  float phase = abs(fract(x / period) - 0.5) * 2.0;
  return mix(clamp((phase - 0.5) * period / w * 0.5 + 0.5, 0.0, 1.0), 0.5, smoothstep(0.3, 1.0, w / period));
}
struct Surface { vec3 colour; float rough; vec2 tilt; };

Surface meadow(vec2 at) {
  vec4 wide = tap(at, 170.0), middle = tap(at, 23.0), close = loose(at, 2.6), blades = loose(at, 0.8);
  float dry = smoothstep(0.25, 0.85, wide.g * 0.55 + middle.a * 0.45);
  vec3 colour = mix(vec3(0.052, 0.1, 0.02), vec3(0.17, 0.165, 0.055), dry);
  colour *= 0.42 + 0.36 * middle.g + 0.4 * close.r + 0.4 * blades.r;
  float wooded = woods.x;
  if (woods.y > 0.0) {
    // Farmland in the distance: fields of different crops between the woods.
    vec4 region = tap(at + 2000.0, 5200.0);
    vec2 field = floor((at + 90.0 * region.ga) / vec2(210.0, 150.0));
    float crop = textureLod(grain, field * vec2(0.137, 0.291), 0.0).g;
    colour = mix(colour, mix(vec3(0.07, 0.115, 0.03), vec3(0.24, 0.2, 0.08), crop * crop), 0.75 * woods.y);
    wooded = mix(wooded, smoothstep(0.42, 0.5, region.g * 0.7 + tap(at, 1300.0).a * 0.3), woods.y);
  }
  vec2 tilt = (close.rg - 0.5) * 0.2 + (blades.rg - 0.5) * 0.25;
  if (wooded > 0.0) {
    // Woods seen from far away: round crowns, dark between them.
    vec4 crowns = tap(at + 100.0, 330.0);
    colour = mix(colour, vec3(0.028, 0.055, 0.016) * (1.6 - 1.2 * crowns.b) * (0.7 + 0.6 * wide.a), wooded);
    tilt += wooded * (crowns.br - 0.5) * 0.9;
  }
  return Surface(colour, 1.0, tilt);
}

Surface asphalt(vec2 at) {
  vec4 wide = tap(at, 47.0), middle = tap(at, 7.0), close = tap(at, 0.9);
  vec3 colour = vec3(0.128, 0.121, 0.112) * (0.7 + 0.34 * wide.g + 0.2 * middle.a + 0.7 * (close.r - 0.5));
  // Pale stones in the binder.
  colour += 0.07 * smoothstep(0.42, 0.1, close.b) * close.g;
  return Surface(colour, 0.86, (close.br - 0.5) * 0.16);
}

/** Water darkens the road and turns it into a mirror where it stands. */
Surface wetted(Surface dry, vec2 at, float amount) {
  if (amount == 0.0) return dry;
  float puddle = smoothstep(0.42, 0.75, tap(at, 31.0).a * 0.7 + tap(at, 5.0).g * 0.3);
  return Surface(dry.colour * (1.0 - 0.55 * amount), mix(dry.rough, mix(0.34, 0.07, puddle), amount), dry.tilt * (1.0 - 0.85 * amount));
}

vec3 white(vec2 at) { return vec3(0.68, 0.68, 0.65) * (0.78 + 0.3 * tap(at, 3.0).r); }

/** Friction patches: a sheet of water, framed in paint so that its edge can be seen from a car. */
void addPatches(inout Surface road, vec2 place, vec2 at, vec2 w) {
  for (int i = 0; i < 2; i++) {
    vec4 p = patches[i];
    if (p.y <= p.x || p.w <= p.z) continue;
    float inside = band(place.x, p.x, p.y, w.x) * band(place.y, p.z, p.w, w.y);
    if (inside == 0.0) continue;
    float core = band(place.x, p.x + 0.2, p.y - 0.2, w.x) * band(place.y, p.z + 0.2, p.w - 0.2, w.y);
    Surface slick = wetted(road, at, 1.0);
    float ice = 1.0 - smoothstep(0.2, 0.5, patchGrip[i]);
    slick.colour = mix(slick.colour, vec3(0.3, 0.42, 0.5), 0.45 * ice);
    slick.rough = mix(slick.rough, 0.16, 0.6);
    road.colour = mix(road.colour, slick.colour, inside);
    road.rough = mix(road.rough, slick.rough, inside);
    road.tilt *= 1.0 - inside * 0.9;
    road.colour = mix(road.colour, vec3(0.05, 0.3, 0.75), (inside - core) * 0.9);
  }
}`;

const CIRCUIT = /* glsl */ `
/** s, n, racing line, rubber laid by braking */
varying vec4 place;
/** left, right half-width, left, right kerb */
varying vec4 edges;
varying vec2 traps;

/** Grass and gravel, away metres outside the kerb. */
Surface verge(vec2 at, float s, float away, float trap, vec4 ragged, float ws, float wn) {
  Surface wild = meadow(at);
  // Mown in strips, and worn bare next to the road.
  wild.colour *= 0.9 + 0.2 * stripes(s, 9.0, ws) * step(away, 15.0);
  wild.colour = mix(wild.colour, vec3(0.13, 0.105, 0.065), 0.8 * smoothstep(1.3, 0.1, away + 1.2 * (ragged.g - 0.5)));
  float inTrap = step(1.0, trap) * smoothstep(0.25, -0.25, away - trap + 1.2 * (ragged.g - 0.5)) * smoothstep(0.1, 0.5, away + 0.5 * ragged.a);
  if (inTrap == 0.0) return wild;

  vec4 pebbles = loose(at, 1.7);
  // Raked along the road.
  float rake = sin(away * 14.0) * (1.0 - smoothstep(0.1, 0.4, wn));
  vec3 stones = vec3(0.42, 0.335, 0.215) * (0.32 + 1.0 * pebbles.b + 0.25 * ragged.g) * (0.94 + 0.1 * rake);
  wild.colour = mix(wild.colour, stones, inTrap);
  wild.tilt = mix(wild.tilt, (pebbles.br - 0.5) * 1.2 + 0.14 * rake, inTrap);
  return wild;
}

Surface compose() {
  vec2 at = ground.xy;
  float s = place.x, n = place.y;
  bool left = n > 0.0;
  float beyond = abs(n) - (left ? edges.x : edges.y);
  float kerb = left ? edges.z : edges.w, trap = left ? traps.x : traps.y;
  float ws = max(fwidth(s), 1e-4), wn = max(fwidth(n), 1e-4);
  vec4 along = texture2D(grain, vec2(s / 90.0, n / 4.5)), ragged = tap(at, 6.0);
  float onGrass = clamp((beyond - kerb) / wn + 0.5, 0.0, 1.0);
  float off = n - place.z;
  Surface wild = Surface(vec3(0.0), 1.0, vec2(0.0));
  if (onGrass > 0.0) wild = verge(at, s, beyond - kerb, trap, ragged, ws, wn);
  if (onGrass == 1.0) return wild;

  Surface road = asphalt(at);
  // Rubber: one dark groove a car wide, streaky, blackest where cars brake.
  float groove = exp(-off * off / 2.9) * (0.62 + 0.55 * place.w) * (0.6 + 0.8 * along.g);
  float streaks = smoothstep(0.5, 0.95, along.a) * exp(-off * off / 7.0) * place.w;
  road.colour *= 1.0 - 0.62 * clamp(groove + 0.6 * streaks, 0.0, 1.0);
  road.rough -= 0.2 * groove;
  // Lanes were laid side by side: a tar seam down the middle, and bleached, dusty edges.
  road.colour *= 1.0 - 0.16 * band(n + 0.02 * ragged.g, -0.02, 0.02, wn);
  road.colour = mix(road.colour, vec3(0.2, 0.175, 0.135), 0.55 * smoothstep(-1.5, 0.0, beyond + 0.8 * ragged.g - 0.4) * (1.0 - groove));

  // The start: a chequered line and boxes for the grid.
  float ahead = s > 2000.0 ? s - circuitLength : s;
  float line = band(ahead, -0.75, 0.75, ws);
  float chequer = abs(step(0.5, fract(ahead)) - step(0.5, fract(n)));
  road.colour = mix(road.colour, mix(vec3(0.02), white(at), chequer), line * step(beyond, -0.15));
  if (ahead < -4.0 && ahead > -70.0) {
    // Every other box is in the second column.
    float slot = (ahead + 5.2) / 10.0, column = mod(floor(slot), 2.0);
    float box = fract(slot) * 10.0 - 10.0, aside = abs(n - gridLine + 3.5 * (1.0 - column));
    float front = band(box, -0.15, 0.0, ws) * band(aside, -1.0, 1.25, wn), arms = band(box, -1.1, 0.0, ws) * band(aside, 1.1, 1.25, wn);
    road.colour = mix(road.colour, white(at), max(front, arms) * 0.9);
  }
  road.colour = mix(road.colour, white(at) * (1.0 - 0.45 * groove), band(beyond, -0.17, 0.0, wn) * (0.72 + 0.28 * ragged.r));
  road = wetted(road, at, wet);
  addPatches(road, place.xy, at, vec2(ws, wn));

  // Kerb: a metre of red, a metre of white, ribs across, and black where tyres run over it.
  float ribs = sin(s * 20.94) * (1.0 - smoothstep(0.05, 0.2, ws));
  vec3 paint = mix(vec3(0.5, 0.022, 0.018), vec3(0.7, 0.69, 0.66), stripes(s, 2.0, ws)) * (0.8 + 0.25 * ragged.r) * (0.93 + 0.12 * ribs);
  paint *= 1.0 - 0.5 * exp(-off * off / 3.0) - 0.25 * ragged.g * smoothstep(0.7, 0.0, beyond);
  Surface curb = wetted(Surface(paint, 0.55, vec2(0.0)), at, wet * 0.7);
  float onKerb = band(beyond, 0.0, kerb, wn) * step(0.05, kerb);
  Surface result = Surface(mix(road.colour, curb.colour, onKerb), mix(road.rough, curb.rough, onKerb), road.tilt * (1.0 - onKerb));
  return Surface(mix(result.colour, wild.colour, onGrass), mix(result.rough, 1.0, onGrass), mix(result.tilt, wild.tilt, onGrass));
}`;

const PAD = /* glsl */ `
Surface compose() {
  vec2 at = ground.xy;
  vec2 w = max(fwidth(at), 1e-4);
  Surface road = asphalt(at);
  // Rectangles laid in different years.
  road.colour *= 0.94 + 0.12 * step(0.5, fract(at.y / 48.0 + 0.25)) + 0.1 * (textureLod(grain, floor(at / vec2(120.0, 24.0)) * 0.137, 0.0).r - 0.5);
  road.colour *= 1.0 - 0.4 * band(abs(fract(at.y / 24.0 + 0.5) - 0.5) * 24.0, -0.04, 0.04, w.y);
  // The lane the driver follows, and how far from it a car has strayed.
  float across = padRadius > 0.0 ? padRadius - distance(at, vec2(0.0, padRadius)) : at.y;
  float wa = max(fwidth(across), 1e-4);
  road.colour *= 1.0 - 0.4 * exp(-across * across / 2.5) * (0.5 + 0.7 * texture2D(grain, vec2(at.x / 90.0, across / 4.5)).g);
  float lane = band(abs(across), 5.0, 5.15, wa) + (padRadius > 0.0 ? 0.0 : band(abs(across), -0.06, 0.06, wa) * stripes(at.x, 6.0, w.x));
  if (padRadius == 0.0) {
    float ten = abs(fract(at.x / 10.0 + 0.5) - 0.5) * 10.0, fifty = abs(fract(at.x / 50.0 + 0.5) - 0.5) * 50.0;
    lane += band(ten, -0.08, 0.08, w.x) * band(abs(across), 5.15, 6.2, wa) + band(fifty, -0.15, 0.15, w.x) * band(abs(across), 5.15, 9.0, wa);
  }
  road.colour = mix(road.colour, white(at), clamp(lane, 0.0, 1.0) * 0.9);
  road = wetted(road, at, wet);
  addPatches(road, at, at, w);
  return road;
}`;

const LAND = /* glsl */ `
Surface compose() { return meadow(ground.xy); }`;

const APPLY = {
  map_fragment: /* glsl */ `pixelX = dFdx(ground.xy); pixelY = dFdy(ground.xy); Surface here = compose(); diffuseColor.rgb = here.colour;`,
  roughnessmap_fragment: /* glsl */ `roughnessFactor = here.rough;`,
  normal_fragment_maps: /* glsl */ `normal = normalize(normal + mat3(viewMatrix) * vec3(here.tilt, 0.0));`,
  lights_fragment_end: /* glsl */ `
    float inSun = texture2D(shade, (ground.xy - shadeArea.xy) / shadeArea.zw).r;
    reflectedLight.directDiffuse *= inSun;
    reflectedLight.directSpecular *= inSun;
    // Skylight. It lights evenly, and shows as a reflection where the road is wet or seen at a low angle.
    vec3 up = inverseTransformDirection(normal, viewMatrix);
    vec3 mirror = reflect(-inverseTransformDirection(normalize(vViewPosition), viewMatrix), up);
    float gloss = (1.0 - here.rough) * (1.0 - here.rough);
    float fresnel = 0.04 + 0.96 * pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 5.0);
    reflectedLight.indirectDiffuse += diffuseColor.rgb * skylight(up);
    reflectedLight.indirectSpecular += clearSky(mirror, mix(0.7, 1.0, gloss) * max(dot(mirror, sun), 0.0)) * fresnel * (0.06 + 0.94 * gloss);`,
};

const LAND_VERTEX = /* glsl */ `attribute vec2 wood; varying vec3 ground; varying vec2 woods;`;
const LAND_POSITION = /* glsl */ `ground = position; woods = wood;`;
const FLAT_VERTEX = /* glsl */ `varying vec3 ground; varying vec2 woods;`;
const FLAT_POSITION = /* glsl */ `ground = position; woods = vec2(0.0);`;

export function createGroundMaterials(uniforms: GroundUniforms) {
  const make = (name: string, code: string, declarations: string, body: string) =>
    extend(new MeshStandardMaterial(), {
      name,
      uniforms: { ...uniforms, grain, sun: { value: SUN } },
      vertex: { common: declarations, begin_vertex: body },
      fragment: { common: SKY + SKYLIGHT + HELPERS + code, ...APPLY },
    });
  return {
    land: make("land", LAND, LAND_VERTEX, LAND_POSITION),
    pad: make("pad", PAD, FLAT_VERTEX, FLAT_POSITION),
    circuit: make(
      "circuit",
      CIRCUIT,
      `${FLAT_VERTEX}
      attribute vec4 alongAcross; attribute vec4 borders; attribute vec2 gravel;
      varying vec4 place; varying vec4 edges; varying vec2 traps;`,
      `${FLAT_POSITION} place = alongAcross; edges = borders; traps = gravel;`,
    ),
  };
}

/** All in the sun, until the venue has something that casts a shadow. */
export function noShade(): DataTexture {
  const texture = new DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1);
  texture.needsUpdate = true;
  return texture;
}
