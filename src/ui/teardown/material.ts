// How the parts look close up: metal, rubber, carbon and paint, lit by the soft boxes of a photo studio. One shader for all
// parts. What a surface is comes with its vertices; the marks the tools left on it are drawn here, in the part's own axes.

import {
  Color, CustomBlending, Data3DTexture, type DepthTexture, DoubleSide, type IUniform, LinearFilter, LinearMipmapLinearFilter, Matrix4,
  OneFactor, OneMinusSrcAlphaFactor, RepeatWrapping, ShaderMaterial, type Texture, Vector3, ZeroFactor,
} from "three";
import { randomiser } from "../scene/noise.ts";
import { COARSEST, SKINS, type Spot } from "./shapes.ts";

// Light. Lengths in studio units: what is shown reaches about 1 from the middle.

interface SoftBox {
  at: Vector3;
  /** Unit vectors along its length, which is level with the floor, along its height, and towards the middle. */
  along: Vector3;
  up: Vector3;
  facing: Vector3;
  /** Half its length and half its height. */
  half: readonly [number, number];
  colour: Color;
}

function softBox(spot: Spot, half: readonly [number, number], colour: string, strength: number): SoftBox {
  const at = new Vector3(...spot);
  const facing = at.clone().normalize().negate();
  const along = Math.abs(facing.z) > 0.9 ? new Vector3(1, 0, 0) : new Vector3(0, 0, 1).cross(facing);
  along.addScaledVector(facing, -along.dot(facing)).normalize();
  return { at, along, up: facing.clone().cross(along), facing, half, colour: new Color(colour).multiplyScalar(strength) };
}

/** A wide box overhead, long strips on both sides, warm on the left and cool on the right, and a tall one at each end. */
const BOXES: readonly SoftBox[] = [
  softBox([0.2, -0.3, 2.9], [2.4, 1.3], "#fffaf5", 1.7),
  softBox([0.3, 3.1, 1.1], [2.6, 0.7], "#ffe6cc", 3.4),
  softBox([-0.2, -3.1, 1.2], [2.6, 0.75], "#dbe9ff", 3.2),
  softBox([3.3, 0.9, 0.9], [0.9, 1.3], "#fff6ea", 2.8),
  softBox([-3.3, -0.7, 1.2], [0.8, 1.4], "#e0ecff", 3.0),
];

/** The floor is a light table for whoever looks up from under it: one wide sheet with a brighter strip along each side. */
const TABLE: readonly SoftBox[] = [
  softBox([0.1, 0.1, -2.7], [2.6, 1.5], "#f3f7ff", 1.15),
  softBox([0.2, 2.9, -1.5], [2.3, 0.45], "#ffeedd", 2.6),
  softBox([-0.2, -2.9, -1.4], [2.3, 0.45], "#dfeaff", 2.6),
];

/** The workshop between the boxes: its floor, its walls and what comes on top towards the ceiling. */
const ROOM = { floor: new Color(0.13, 0.133, 0.14), wall: new Color(0.18, 0.195, 0.217), ceiling: new Color(0.38, 0.387, 0.4) };

const room = ({ z }: Vector3): Color => (z > 0 ? ROOM.ceiling.clone().multiplyScalar(z).add(ROOM.wall) : ROOM.floor.clone());

/** `light` and what else reaches the middle of the studio from that direction. */
function radiance(from: Vector3, light: Color, boxes: readonly SoftBox[]): Color {
  for (const { at, along, up, facing, half, colour } of boxes) {
    const away = at.dot(facing) / from.dot(facing);
    const hit = from.clone().multiplyScalar(away).sub(at);
    if (away > 0 && Math.abs(hit.dot(along)) < half[0] && Math.abs(hit.dot(up)) < half[1]) light.add(colour);
  }
  return light;
}

/** Directions spread evenly over the sphere, the first few of them as well as all. */
export const directions = (count: number): Vector3[] =>
  Array.from({ length: count }, (_, i) => {
    const [height, angle] = [2 * ((0.5 + i * 0.7548776662) % 1) - 1, 2 * Math.PI * ((0.5 + i * 0.569840291) % 1)];
    const level = Math.sqrt(1 - height * height);
    return new Vector3(level * Math.cos(angle), level * Math.sin(angle), height);
  });

/** Matt surfaces get less than their share, or white ones would outshine the metal, which is what the light is set up for. */
const MATT = 0.5;

interface Ray {
  from: Vector3;
  light: Color;
}
const DOME: readonly Ray[] = directions(2400).map((from) => ({ from, light: radiance(from, room(from), BOXES) }));
/** What the light table adds, and all light once it is on. */
const GLOW: readonly Ray[] = DOME.map(({ from }) => ({ from, light: radiance(from, new Color(0, 0, 0), TABLE) }));
const LIT: readonly Ray[] = DOME.map(({ from, light }) => ({ from, light: radiance(from, light.clone(), TABLE) }));

/** Light on a matt surface that faces this way, with or without the light table. */
export const daylight = (facing: Vector3, table = false): Color =>
  (table ? LIT : DOME).reduce((sum, { from, light }) => {
    const share = (4 * MATT * Math.max(0, from.dot(facing))) / DOME.length;
    return sum.add(light.clone().multiplyScalar(share));
  }, new Color(0, 0, 0));

/** One light in the place of a patch of the dome. */
export interface Lamp {
  from: Vector3;
  /** Size of its patch; 1 is the mean. */
  share: number;
  /** What it adds to a matt surface facing it. The mean over all lamps is the whole light. */
  beam: Color;
}

/** Splits the dome into patches, smaller ones where it is bright. The first few lamps are spread over the dome as well as all. */
export function lamps(count: number, table = false): Lamp[] {
  const rays = table ? LIT : DOME;
  let aims = directions(count);
  for (let round = 0; ; round++) {
    const patches = aims.map(() => ({ pull: new Vector3(), light: new Color(0, 0, 0), size: 0 }));
    for (const { from, light } of rays) {
      const patch = patches[aims.reduce((best, aim, i) => (aim.dot(from) > aims[best].dot(from) ? i : best), 0)];
      patch.pull.addScaledVector(from, (0.4 + light.g) ** 2);
      patch.light.add(light);
      patch.size += count / DOME.length;
    }
    if (round === 8) {
      const strength = (4 * MATT * count) / DOME.length;
      return patches.map(({ light, size }, i) => ({ from: aims[i], share: size, beam: light.multiplyScalar(strength) }));
    }
    aims = patches.map(({ pull, size }, i) => (size > 0 ? pull.normalize() : aims[i]));
  }
}

/** Spherical harmonics: how each shape is written in GLSL and in numbers, its norm, and how much of it is left on a matt surface. */
const SHAPES: readonly (readonly [string, (v: Vector3) => number, number, number])[] = [
  ["1.0", () => 1, 0.282095, 1],
  ["n.x", ({ x }) => x, 0.488603, 2 / 3],
  ["n.y", ({ y }) => y, 0.488603, 2 / 3],
  ["n.z", ({ z }) => z, 0.488603, 2 / 3],
  ["n.x * n.y", ({ x, y }) => x * y, 1.092548, 1 / 4],
  ["n.y * n.z", ({ y, z }) => y * z, 1.092548, 1 / 4],
  ["n.x * n.z", ({ x, z }) => x * z, 1.092548, 1 / 4],
  ["(3.0 * n.z * n.z - 1.0)", ({ z }) => 3 * z * z - 1, 0.315392, 1 / 4],
  ["(n.x * n.x - n.y * n.y)", ({ x, y }) => x * x - y * y, 0.546274, 1 / 4],
];

const glsl = (...numbers: readonly number[]) => `vec${numbers.length}(${numbers.map((v) => v.toFixed(5)).join(", ")})`;
const vector = ({ x, y, z }: Vector3) => glsl(x, y, z);
const tint = ({ r, g, b }: Color) => glsl(r, g, b);

const harmonics = (rays: readonly Ray[]) => SHAPES.map(([text, shape, norm, left]) => {
  const share = (MATT * norm * norm * left * 4 * Math.PI) / rays.length;
  return `${text} * ${tint(rays.reduce((sum, { from, light }) => sum.add(light.clone().multiplyScalar(share * shape(from))), new Color(0, 0, 0)))}`;
}).join("\n    + ");

const soft = ({ at, along, up, half, colour }: SoftBox) =>
  `softBox(p, r, blur, fan, ${vector(at)}, ${vector(along)}, ${vector(up)}, ${glsl(...half)}, ${tint(colour)})`;

/** Shared by the parts, the floor and the background. */
export const STUDIO = /* glsl */ `
uniform vec3 middle, toLight, beam, span;
uniform float size, share, texel, refined, picture, screen, table;
uniform int marches;
uniform mat4 shadowMatrix;
uniform highp sampler2DShadow shadow;
uniform highp sampler2D heights;

float dither(vec2 at) { return fract(52.9829189 * fract(dot(at, vec2(0.06711056, 0.00583715)))); }
/** Two random numbers for this dot of this picture. Over the pictures they fill the square evenly. */
vec2 luck(float seed) {
  vec2 at = gl_FragCoord.xy + seed + 5.588238 * picture;
  return vec2(dither(at), dither(at.yx + 31.0));
}
vec2 disc(float seed) {
  vec2 share = luck(seed);
  return sqrt(share.x) * vec2(cos(6.2831853 * share.y), sin(6.2831853 * share.y));
}


/** Light on a matt surface facing n. */
vec3 daylight(vec3 n) {
  vec3 light = max(vec3(0.0), ${harmonics(DOME)});
  return table > 0.0 ? light + table * max(vec3(0.0), ${harmonics(GLOW)}) : light;
}

/** One soft box, seen from p in direction r through a blur that is wider along fan. */
vec3 softBox(vec3 p, vec3 r, float blur, vec3 fan, vec3 at, vec3 along, vec3 up, vec2 extent, vec3 colour) {
  vec3 facing = cross(along, up);
  float towards = dot(r, facing);
  if (towards > -0.02) return vec3(0.0);
  float away = dot(at - p, facing) / towards;
  vec3 hit = p + r * away - at;
  vec2 place = vec2(dot(hit, along), dot(hit, up)), stretch = vec2(dot(fan, along), dot(fan, up));
  vec2 soft = away * sqrt(blur * blur + stretch * stretch) + 0.05;
  vec4 edges = (vec4(place, -place) + extent.xyxy) / soft.xyxy;
  edges = 0.5 + 0.5 * edges * inversesqrt(1.0 + edges * edges);
  vec2 inside = max(edges.xy + edges.zw - 1.0, 0.0);
  // Brighter in the middle, where the lamp sits behind the cloth.
  vec2 off = place / extent;
  return colour * inside.x * inside.y * (0.4 + 0.9 / (1.0 + 1.6 * dot(off, off)));
}

/** What a surface at p sees in direction r. */
vec3 reflection(vec3 p, vec3 r, float rough, vec3 fan) {
  float blur = rough * rough * 1.1;
  vec3 light = mix(${tint(ROOM.floor)}, ${tint(ROOM.wall)}, smoothstep(-0.1 - rough, 0.1 + rough, r.z)) + max(r.z, 0.0) * ${tint(ROOM.ceiling)};
  // The walls are not equally bright all over. That is what a flat face shows: its reflection fades from one end to the other.
  vec3 spot = normalize(p + 2.4 * r);
  light *= 1.0 + 0.5 * (1.0 - rough) * sin(5.0 * spot.x + 2.0 * spot.z + 2.0) * sin(5.0 * spot.y - 2.0 * spot.z + 0.7);
  ${BOXES.map((box) => `light += ${soft(box)};`).join("\n  ")}
  if (table > 0.0) light += table * (${TABLE.map(soft).join("\n    + ")});
  return rough > 0.45 ? mix(light, daylight(r), smoothstep(0.45, 1.0, rough)) : light;
}

/** 1 where something stands between the point and the shadow light. blur, in dots of the shadow map, is for quick pictures. */
float hidden(vec3 at, vec3 n, float blur) {
  float facing = dot(n, toLight);
  if (facing <= 0.0) return 0.0;
  vec3 place = (shadowMatrix * vec4(at + n * texel * (1.0 + 1.5 * sqrt(1.0 - facing * facing)), 1.0)).xyz;
  if (any(greaterThan(abs(place.xy - 0.5), vec2(0.5)))) return 0.0;
  if (refined < 0.5) {
    // Four spots half a step aside, each a blend of four dots.
    vec3 aside = vec3(0.7 * blur * texel / span.xy, 0.0), other = aside * vec3(1, -1, 1);
    place.z = min(place.z, 1.0);
    float lit = 0.25 * (texture(shadow, place + aside) + texture(shadow, place - aside)
      + texture(shadow, place + other) + texture(shadow, place - other));
    return (1.0 - lit) * smoothstep(0.0, 0.2, facing);
  }
  // In the others the lamp is a patch of the dome: follow a ray to a random spot on it. The map tells how high above this point
  // the uppermost thing stands; it is in the way if the ray passes there at just about that height.
  vec2 lean = 0.29 * sqrt(share) * disc(0.0);
  // How fast the surface itself rises that way.
  mat3 axes = transpose(mat3(shadowMatrix));
  float slope = 1.6 * max(0.0, -dot(n, axes[0] * span.x * lean.x + axes[1] * span.y * lean.y)) / facing;
  float low = 0.0, high = 0.012 * size, stopped = 0.0;
  for (int i = 0; i < marches; i++) {
    float above = (place.z - textureLod(heights, place.xy + lean * 1.6 * low / span.xy, 0.0).r) * span.z;
    if (above > max(0.9 * low, slope * low + (i > 0 ? 2.0 * texel / facing : 0.0)) && above < 1.1 * high) stopped = 1.0;
    low = high;
    high = i == 4 ? 1e9 : 2.5 * high;
  }
  return stopped * smoothstep(0.0, 0.2, facing);
}

/** From light to the colours of the screen. */
vec3 develop(vec3 light) {
  light = max(light * 1.8, vec3(0.0));
  float low = min(light.r, min(light.g, light.b));
  light -= low < 0.08 ? low - 6.25 * low * low : 0.04;
  float peak = max(light.r, max(light.g, light.b));
  if (peak > 0.76) {
    float pressed = 1.0 - 0.0576 / (peak - 0.52);
    light = mix(vec3(pressed), light * pressed / peak, 1.0 / (0.15 * (peak - pressed) + 1.0));
  }
  light = mix(light * 12.92, 1.055 * pow(light, vec3(0.41666)) - 0.055, step(vec3(0.0031308), light));
  return light + (dither(gl_FragCoord.xy) - 0.5) / 255.0;
}

/**
 * What is written down for a dot. A picture that is to be added up keeps light and shadow apart: the light as it would be with
 * nothing in the way, and the share of it that is lost. So the grain of the shadows can be smoothed without blurring anything else.
 */
vec4 record(vec3 open, vec3 light) {
  if (screen > 0.5) return vec4(develop(light), 1.0);
  const vec3 EYE = vec3(0.3, 0.6, 0.1);
  return vec4(min(open, vec3(6.0)), 1.0 - dot(light, EYE) / max(dot(open, EYE), 1e-4));
}

/** The wall behind it all, for a place in the picture from 0 to 1. */
vec3 backdrop(vec2 at) {
  vec2 off = (at - vec2(0.5, 0.52)) * vec2(2.2, 2.6);
  return mix(vec3(0.019, 0.021, 0.025), vec3(0.047, 0.053, 0.064), exp(-dot(off, off)));
}`;

// Grain

const SIDE = 64;

/** Smooth random hills that fill a cube and repeat: slope in red, green and blue, height in alpha. */
function paintGrain(): Data3DTexture {
  const random = randomiser(7);
  let hills: Float32Array = new Float32Array(SIDE ** 3).map(() => random() - 0.5);
  const steps = [1, SIDE, SIDE * SIDE];
  const beside = (i: number, step: number, by: number) => {
    const place = Math.floor(i / step) % SIDE;
    return i + (((place + by + SIDE) % SIDE) - place) * step;
  };
  for (const step of steps) {
    const from = hills;
    const both = (i: number, by: number) => from[beside(i, step, by)] + from[beside(i, step, -by)];
    hills = from.map((v, i) => 0.4 * v + 0.24 * both(i, 1) + 0.06 * both(i, 2));
  }
  const channels = [...steps.map((step) => hills.map((_, i) => hills[beside(i, step, 1)] - hills[beside(i, step, -1)])), hills];
  const data = new Uint8Array(4 * hills.length);
  channels.forEach((values, channel) => {
    const usual = Math.sqrt(values.reduce((sum, v) => sum + v * v, 0) / values.length);
    values.forEach((v, i) => (data[4 * i + channel] = Math.min(255, Math.max(0, 127.5 + (127.5 * v) / (3 * usual)))));
  });
  const texture = new Data3DTexture(data, SIDE, SIDE, SIDE);
  texture.wrapS = texture.wrapT = texture.wrapR = RepeatWrapping;
  texture.magFilter = LinearFilter;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

/** What the studio tells every shader in it. */
export function createUniforms() {
  return {
    /** Middle of what is shown, and metres per studio unit. */
    middle: { value: new Vector3() },
    size: { value: 1 },
    /** The light that casts the shadow of this picture, and how much a matt surface facing it receives. */
    toLight: { value: new Vector3(0, 0, 1) },
    beam: { value: new Color() },
    /** How much of the dome it stands for. */
    share: { value: 1 },
    /** The shadow map: to compare with, and as distances from the lamp. 0 to 1 in it are so many metres across, up and down. */
    shadow: { value: null as DepthTexture | null },
    heights: { value: null as Texture | null },
    span: { value: new Vector3() },
    shadowMatrix: { value: new Matrix4() },
    /** Size of a dot of the shadow map, metres. */
    texel: { value: 0.001 },
    /** How often the second is looked at; not at all in quick pictures. */
    marches: { value: 0 },
    /** 1 while pictures are added up, and the number of this one. */
    refined: { value: 0 },
    picture: { value: 0 },
    /** 1 when drawing to the screen. */
    screen: { value: 1 },
    /** 1 while the mirror image in the floor is drawn, which keeps the height above the ground instead of the opacity. */
    mirrored: { value: 0 },
    ground: { value: 0 },
    /** 1 while the camera is under the floor, which then shines. */
    table: { value: 0 },
    /** 1 while everything beyond a plane is cut away. */
    cut: { value: 0 },
    grain: { value: paintGrain() },
  } satisfies Record<string, IUniform>;
}
export type Uniforms = ReturnType<typeof createUniforms>;

const vertexShader = /* glsl */ `
#include <common>
#include <clipping_planes_pars_vertex>
attribute vec3 color, finish, skin;
attribute vec4 tangent;
varying vec3 vWorld, vOwn, vNormal, vTangent;
varying vec2 vWear;
flat varying vec3 vColour, vFinish;
flat varying float vSkin, vCopy;
flat varying mat3 vTurn;
#ifdef PAINT
  varying vec2 vPaint;
#endif
void main() {
  #include <begin_vertex>
  #include <project_vertex>
  #include <clipping_planes_vertex>
  mat4 place = modelMatrix;
  vColour = color;
  vCopy = 0.0;
  #ifdef USE_INSTANCING
    place *= instanceMatrix;
    vCopy = float(gl_InstanceID);
  #endif
  #ifdef USE_INSTANCING_COLOR
    vColour *= instanceColor.rgb;
  #endif
  vWorld = (place * vec4(position, 1.0)).xyz;
  vTurn = mat3(place);
  vOwn = position;
  vNormal = normal;
  vTangent = tangent.xyz;
  vFinish = finish * vec3(1.0, 1.0, ${COARSEST});
  vSkin = floor(skin.x * 255.0 + 0.5);
  vWear = skin.yz;
  #ifdef PAINT
    vPaint = uv;
  #endif
}`;

const is = (skin: (typeof SKINS)[number]) => `vSkin == ${SKINS.indexOf(skin)}.0`;

const fragmentShader = /* glsl */ `
#include <common>
#include <clipping_planes_pars_fragment>
${STUDIO}
uniform float cut, mirrored, ground;
uniform highp sampler3D grain;
varying vec3 vWorld, vOwn, vNormal, vTangent;
varying vec2 vWear;
flat varying vec3 vColour, vFinish;
flat varying float vSkin, vCopy;
flat varying mat3 vTurn;
#ifdef PAINT
  uniform sampler2D livery;
  varying vec2 vPaint;
#endif

const vec3 CUT = vec3(0.3, 0.035, 0.025);
/** Turns the grain out of line with the faces of the parts, so that its repeats are never seen side by side. */
const mat3 TILT = mat3(0.36, -0.8, 0.48, 0.48, 0.6, 0.64, -0.8, 0.0, 0.6);
/** Size of a pixel on the surface in metres, and how much the surface bends, 1 / radius. */
float pixel, bend;

/** Slope and height, -1 to 1, of hills about width metres across. They fade out before a pixel covers one. */
vec4 hills(vec3 at, float width) {
  float tile = width * 16.0;
  vec3 place = TILT * at / tile + vCopy * vec3(0.137, 0.291, 0.411);
  vec4 found = textureLod(grain, place, log2(pixel * ${SIDE}.0 / tile)) * 2.0 - 1.0;
  return vec4(found.xyz * TILT, found.w);
}
/** 1 while details of this size are large enough to see. */
float seen(float detail) { return 1.0 - smoothstep(0.25, 0.9, pixel / detail); }
/** The same along a line: grooves. */
vec2 grooves(float at, float width, float row) {
  float tile = width * 16.0;
  return (textureLod(grain, vec3(at / tile, row, 0.37), log2(pixel * ${SIDE}.0 / tile)).xw * 2.0 - 1.0) * seen(width);
}

struct Surface {
  vec3 colour;
  float metal, rough;
  vec3 normal;
  /** Direction of fine lines, and how far they fan a reflection out across them. */
  vec3 line;
  float fan;
  /** Clear lacquer on top. */
  float coat;
};

/** 2 x 2 twill: every tow of fibres runs over two others and then under two. */
void carbon(inout Surface s, vec3 n) {
  const float TOW = 0.002;
  vec3 lean = abs(n);
  vec3 weft = lean.x > lean.y && lean.x > lean.z ? vec3(0, 1, 0) : vec3(1, 0, 0);
  vec3 warp = lean.z >= lean.x && lean.z >= lean.y ? vec3(0, 1, 0) : vec3(0, 0, 1);
  vec2 at = vec2(dot(vOwn, weft), dot(vOwn, warp)) / TOW, tow = floor(at), off = fract(at) - 0.5;
  bool upright = mod(tow.x - tow.y, 4.0) < 2.0;
  float clear = seen(TOW * 1.4);
  // Across the tow it is a flat arch.
  float side = upright ? off.x : off.y;
  float strands = grooves((upright ? at.x : at.y) * TOW, 0.00018, 0.2).x;
  s.line = upright ? warp : weft;
  s.normal = normalize(n + clear * (upright ? weft : warp) * (side * 0.38 + 0.06 * strands));
  s.colour = vec3(0.06, 0.064, 0.071) * (1.0 - 0.48 * clear * smoothstep(0.32, 0.5, abs(side)));
  s.metal = 1.0;
  s.rough = 0.38;
  s.fan = 0.35;
  s.coat = 1.0;
}

/** Temper colours: the oxide on hot steel grows and tints what it reflects. */
vec3 tempered(vec3 steel, float heat) {
  vec3 tone = mix(vec3(1.0), vec3(1.05, 0.8, 0.42), smoothstep(0.08, 0.3, heat));
  tone = mix(tone, vec3(0.62, 0.27, 0.42), smoothstep(0.3, 0.48, heat));
  tone = mix(tone, vec3(0.2, 0.3, 0.72), smoothstep(0.46, 0.62, heat));
  tone = mix(tone, vec3(0.42, 0.55, 0.66), smoothstep(0.62, 0.78, heat));
  return steel * mix(tone, vec3(0.42, 0.39, 0.37), smoothstep(0.78, 1.0, heat));
}

Surface surface(vec3 n) {
  vec3 line = vTangent - n * dot(n, vTangent);
  line = dot(line, line) > 0.01 ? normalize(line) : normalize(cross(n, abs(n.z) < 0.9 ? vec3(0, 0, 1) : vec3(0, 1, 0)));
  vec3 across = cross(n, line);
  Surface s = Surface(vColour, vFinish.x, vFinish.y, n, line, 0.0, 0.0);
  vec4 broad = hills(vOwn, 0.012);

  if (${is("cast")}) {
    vec4 sand = hills(vOwn, 0.00055), coarse = hills(vOwn, 0.0016);
    vec4 skin = refined > 0.5 ? hills(vOwn, 0.0045) : vec4(0.0);
    s.normal = n - 0.26 * sand.xyz - 0.16 * coarse.xyz - 0.05 * skin.xyz - 0.025 * broad.xyz;
    s.rough *= 1.0 + 0.08 * broad.w + 0.1 * sand.w + 0.06 * skin.w;
    // Darker than cut metal: the skin of a casting is oxide, and the hollows between the grains keep what is left of the sand.
    s.colour *= 0.88 + 0.06 * broad.w + 0.045 * skin.w + 0.2 * min(0.0, sand.w + 0.2);
  } else if (${is("turned")} || (${is("milled")} && bend > 12.0)) {
    float at = dot(vOwn, across);
    vec2 fine = grooves(at, 0.00014, 0.11), wide = grooves(at, 0.0009, 0.63);
    s.normal = n - across * (0.2 * fine.x + 0.05 * wide.x);
    s.fan = 0.26;
    s.rough *= 0.8 + 0.12 * wide.y + 0.12 * broad.w;
  } else if (${is("milled")}) {
    // The cutter is 80 mm wide and leaves an arc for every step it moves on; the next lane overlaps the last.
    vec2 at = vec2(dot(vOwn, line), dot(vOwn, across));
    float lane = floor(at.y / 0.05), off = at.y - (lane + 0.5) * 0.05;
    float bow = sqrt(0.0016 - off * off);
    vec3 radial = normalize(across * off + line * bow);
    vec2 arc = grooves(at.x - bow + lane * 0.0137, 0.0005, fract(lane * 0.37));
    s.line = cross(n, radial);
    // No two lanes lie quite level, so each catches the light a little differently.
    float lanes = seen(0.015);
    s.normal = n - radial * 0.08 * arc.x + across * 0.04 * lanes * (fract(lane * 0.618 + 0.2) - 0.5);
    s.fan = 0.07;
    s.rough *= 0.78 + 0.14 * broad.w + 0.1 * arc.y + 0.08 * lanes * fract(lane * 0.618);
  } else if (${is("carbon")}) {
    carbon(s, n);
  } else if (${is("crackle")}) {
    // Wrinkles meander along the contour lines of the hills.
    vec4 wave = hills(vOwn, 0.0015);
    float clear = seen(0.0008);
    s.normal = n - 0.32 * clear * cos(wave.w * 11.0) * wave.xyz * inversesqrt(0.08 + dot(wave.xyz, wave.xyz)) - 0.03 * broad.xyz;
    s.colour *= 1.0 + 0.3 * clear * sin(wave.w * 11.0);
    s.rough = mix(0.55, 0.42, clear);
  } else if (${is("rubber")}) {
    vec4 dust = hills(vOwn, 0.0007);
    s.normal = n - 0.16 * dust.xyz - 0.03 * broad.xyz;
    s.colour = s.colour * (1.0 + 0.3 * broad.w) + 0.004 * (1.0 + broad.w);
    s.rough = 0.72 + 0.12 * broad.w;
  } else {
    // Bright metal is brushed; black oxide and plastic are blotchy instead.
    float brushed = s.metal * smoothstep(0.03, 0.2, dot(vColour, vec3(0.333)));
    vec2 stroke = grooves(dot(vOwn, across) + 0.02 * dot(vOwn, line), 0.0002, 0.21);
    vec4 fleck = hills(vOwn, 0.0009);
    s.normal = n - across * 0.09 * brushed * stroke.x - fleck.xyz * mix(0.055, 0.03, brushed) - 0.02 * broad.xyz;
    s.fan = 0.1 * brushed;
    s.rough *= 0.94 + 0.16 * broad.w + 0.1 * fleck.w;
    if (${is("heated")}) s.colour = tempered(s.colour, clamp(vWear.y + 0.05 * broad.w + 0.02 * fleck.w, 0.0, 1.0));
    // Black oxide shines a little by itself, and more under its film of oil.
    else if (s.metal > 0.5) s.colour = mix((s.colour * 1.4 + 0.04) * (1.0 + vec3(0.14, 0.02, -0.08) * broad.w), s.colour, brushed);
  }

  // A thread is a groove that climbs one pitch per turn. Its flanks tilt the normal along the axis of the bolt.
  if (vFinish.z > 0.0) {
    float turns = vOwn.z / vFinish.z + atan(vOwn.y, vOwn.x) / 6.2831853;
    float flank = 1.0 - 4.0 * abs(fract(turns) - 0.5);
    float clear = 1.0 - smoothstep(0.08, 0.35, pixel / vFinish.z);
    s.normal = n + vec3(0, 0, clamp(flank * 4.0, -1.0, 1.0) * clear * 0.85);
    s.colour *= 1.0 - 0.5 * clear * smoothstep(0.3, 0.0, abs(fract(turns + 0.25) - 0.5) * 2.0);
    s.line = normalize(cross(vec3(0, 0, 1), n) + 1e-5);
    s.fan = 0.12;
  }
  // Oil and dust stay where no cloth gets to.
  float grime = clamp((1.0 - vWear.x) * 1.3 + 0.35 * broad.w - 0.35, 0.0, 1.0) * 0.55;
  s.colour = mix(s.colour, vec3(0.035, 0.03, 0.024), grime);
  s.metal *= 1.0 - 0.6 * grime;
  s.rough = clamp(mix(s.rough, 0.75, grime), 0.07, 1.0);
  s.normal = normalize(s.normal);
  return s;
}

/** How much of the light from the mirror direction reaches the eye: a share of the surface's colour, and white on top. */
vec2 gloss(float rough, float facing) {
  vec4 r = rough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
  float a = min(r.x * r.x, exp2(-9.28 * facing)) * r.x + r.y;
  return vec2(-1.04, 1.04) * a + r.zw;
}

void main() {
  #include <clipping_planes_fragment>
  // Glass and lacquer are sheets: what is seen of them from behind is no cut face.
  #if !defined(GLASS) && !defined(PAINT)
    if (cut > 0.5 && !gl_FrontFacing) {
      gl_FragColor = record(CUT, CUT);
      return;
    }
  #endif
  vec3 right = dFdx(vOwn), above = dFdy(vOwn);
  pixel = max(max(length(right), length(above)), 1e-7);
  bend = length(fwidth(vNormal)) / pixel;
  vec3 own = normalize((gl_FrontFacing ? vNormal : -vNormal) + 1e-7);
  // The cutter leaves faces flatter than the triangles of a casting are.
  if (${is("milled")} && bend < 12.0) {
    vec3 face = cross(right, above);
    float area = dot(face, face);
    if (area > 1e-18) {
      vec3 level = face * inversesqrt(area);
      float align = dot(level, own);
      if (abs(align) > 0.95) own = normalize(mix(own, level * sign(align), smoothstep(0.95, 0.99, abs(align))));
    }
  }
  Surface s = Surface(vColour, vFinish.x, vFinish.y, own, vec3(1, 0, 0), 0.0, 0.0);
  // Its mirror image in the floor is too small and dim to show the marks of the tools.
  if (mirrored < 0.5) s = surface(own);
  #ifdef PAINT
    // The colour lies under the lacquer and does not shine by itself.
    s = Surface(0.6 * texture2D(livery, vPaint).rgb, 0.0, 1.0, own, vec3(1, 0, 0), 0.0, 1.0);
    if (!gl_FrontFacing) carbon(s, own);
  #endif

  vec3 even = normalize(vTurn * own), n = normalize(vTurn * s.normal), eye = normalize(cameraPosition - vWorld);
  float facing = max(dot(n, eye), 0.02);
  vec3 mirror = reflect(-eye, n);
  // A bumpy surface must not reflect what is behind it.
  mirror = normalize(mirror + even * max(0.0, 0.05 - dot(mirror, even)));
  vec3 side = cross(n, normalize(vTurn * s.line));
  vec3 fan = 2.0 * s.fan * (dot(side, eye) * n + facing * side);
  vec3 place = (vWorld - middle) / size;
  float open = 1.0 - (1.0 - vWear.x) * mix(0.55, 0.35, refined);

  // Every picture takes away what its one light would add, were it not for the shadow. Over many lights that is the truth.
  float dark = mirrored > 0.5 && refined < 0.5 ? 0.0 : hidden(vWorld, even, 1.6);
  float lobe = mix(6.0, 2.0, s.rough);
  float lost = dark * share * (lobe + 1.0) * pow(max(0.5 + 0.5 * dot(mirror, toLight), 1e-4), lobe);
  vec3 matt = open * daylight(n), stopped = dark * beam * max(dot(n, toLight), 0.0);
  if (refined < 0.5) {
    lost = min(lost, 0.85);
    stopped = min(stopped, matt);
  }
  vec3 sharp = open * reflection(place, mirror, s.rough, fan);
  // Where a neighbour is in the way, it is seen instead of the studio.
  vec3 neighbour = dark > 0.0 ? 0.22 * daylight(mirror) : vec3(0.0);

  vec2 sent = gloss(s.rough, facing);
  vec3 polish = mix(vec3(0.04), s.colour, s.metal) * sent.x + sent.y;
  vec3 light = s.colour * (1.0 - s.metal) * matt + polish * sharp;
  vec3 shaded = light - s.colour * (1.0 - s.metal) * stopped - polish * lost * (sharp - neighbour);
  if (s.coat > 0.0) {
    float edge = 0.045 + 0.45 * pow(1.0 - min(abs(dot(even, eye)), 1.0), 5.0);
    vec3 lacquer = reflection(place, reflect(-eye, even), 0.09, vec3(0.0));
    #ifdef PAINT
      // Lamps are far brighter than the room they stand in, and only a mirror as smooth as this shows how much.
      lacquer *= 0.45 + 0.22 * lacquer.g;
    #endif
    light = mix(light, lacquer, edge * s.coat);
    shaded = mix(shaded, (1.0 - lost) * lacquer, edge * s.coat);
  }
  gl_FragColor = mirrored > 0.5 ? vec4(clamp(shaded, 0.0, 6.0), (vWorld.z - ground) / size) : record(light, shaded);
  #ifdef GLASS
    float edge = 0.05 + 0.5 * pow(1.0 - min(abs(dot(even, eye)), 1.0), 4.0);
    float alpha = 0.12 + 0.6 * edge;
    // The soft boxes are held back, or what moves inside a casing would drown in them.
    light = reflection(place, reflect(-eye, even), 0.12, vec3(0.0));
    light = light / (1.0 + 0.7 * max(light.r, max(light.g, light.b))) * edge + vec3(0.02, 0.026, 0.031) * alpha;
    gl_FragColor = vec4(record(light, light).rgb, alpha);
  #endif
}`;

const create = (uniforms: Uniforms, defines: Record<string, string>, extra: Record<string, IUniform> = {}) =>
  new ShaderMaterial({
    uniforms: { ...uniforms, ...extra }, defines, vertexShader, fragmentShader, side: DoubleSide, clipping: true, toneMapped: false,
  });

export const createSolid = (uniforms: Uniforms): ShaderMaterial => create(uniforms, {});
export const createPaint = (uniforms: Uniforms, livery: Texture): ShaderMaterial => create(uniforms, { PAINT: "" }, { livery: { value: livery } });
export const createGlass = (uniforms: Uniforms): ShaderMaterial =>
  Object.assign(create(uniforms, { GLASS: "" }), {
    transparent: true, depthWrite: false, blending: CustomBlending,
    blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor,
  });
