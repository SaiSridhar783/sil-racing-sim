// The photo studio of the teardown view. While something moves it draws one quick picture after the other. As soon as all is
// still it adds up many, each with the camera shifted by a fraction of a pixel and with its shadow cast from another direction:
// edges turn smooth, shadows soft, and the gaps between parts dark.

import {
  Box3, BufferAttribute, BufferGeometry, Color, CustomBlending, DepthTexture, DoubleSide, FloatType, FramebufferTexture, HalfFloatType, InstancedMesh,
  LessEqualCompare, LinearFilter, LinearSRGBColorSpace, type Material, MathUtils, Matrix4, Mesh, NearestFilter, type Object3D,
  OneFactor, OrthographicCamera, PerspectiveCamera, type Plane, PlaneGeometry, RedFormat, Scene, ShaderMaterial, Sphere, Vector2, Vector3,
  type WebGLRenderer, WebGLRenderTarget,
} from "three";
import { COLOURS, Livery } from "../scene/livery.ts";
import { createGlass, createPaint, createSolid, createUniforms, daylight, lamps, STUDIO } from "./material.ts";

export interface Studio {
  /** Others add their meshes here. `userData.simplest` of a mesh is a range of its triangles that does for the moving mirror image. */
  scene: Scene;
  solid: Material;
  /** Windows, and casings made see-through. It casts no shadow. */
  glass: Material;
  livery: Livery;
  /** Lacquer with the livery of scene/livery.ts, which is found through `uv`. */
  paint: Material;
  /** Everything beyond the plane disappears, and cut faces show a flat colour. */
  cut: { readonly plane: Plane | null; set(plane: Plane | null): void };
  /** Light, shadow and floor follow what is shown. */
  fit(box: Box3): void;
  /** `still` says that nothing has changed since the last picture. True while the picture can still improve. */
  draw(camera: PerspectiveCamera, still: boolean): boolean;
  /** To be called when the canvas has a new size. */
  resize(): void;
  dispose(): void;
}

/** Layers of meshes that are not wanted everywhere: only in the picture, only in its mirror image on the floor, only for their shadow. */
export const ONLY = { picture: 1, mirror: 2, shadow: 3 } as const;

const PICTURES = 48;
/** The first of them are too few to show; from then on they take over from the quick picture bit by bit. */
const FADE = [6, 26] as const;
/** Dots along one side of the shadow map, for quick pictures and for the others. */
const DOTS = [1024, 2048] as const;
/** While parts move, the shadow in quick pictures is drawn anew only every so many pictures. */
const REST = 3;

/** The one shadow while something moves: where it comes from, above the floor and under it, and how much of the light it stops. */
const KEYS = [1, -1].map((up) => {
  const from = new Vector3(0.16, -0.2, up).normalize();
  return { from, beam: daylight(from, up < 0).multiplyScalar(0.6) };
});
const KEY_SHARE = 0.3;

const casterVertex = /* glsl */ `
#include <common>
#include <clipping_planes_pars_vertex>
void main() {
  #include <begin_vertex>
  #include <project_vertex>
  #include <clipping_planes_vertex>
}`;

const casterFragment = /* glsl */ `
#include <clipping_planes_pars_fragment>
void main() {
  #include <clipping_planes_fragment>
  gl_FragColor = vec4(gl_FragCoord.z, 0.0, 0.0, 1.0);
}`;

const cover = /* glsl */ `
varying vec2 at;
void main() {
  at = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 1.0, 1.0);
}`;

const wallFragment = /* glsl */ `
${STUDIO}
varying vec2 at;
void main() { gl_FragColor = record(backdrop(at), backdrop(at)); }`;

const floorVertex = /* glsl */ `
varying vec3 world;
/** Distance as a share of the farthest the camera sees. */
varying float away;
void main() {
  world = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
  away = gl_Position.w * (projectionMatrix[2][2] + 1.0) / projectionMatrix[3][2];
}`;

const floorFragment = /* glsl */ `
${STUDIO}
uniform sampler2D mirror;
uniform mat4 toMirror;
uniform vec2 dots;
varying vec3 world;
varying float away;
void main() {
  vec3 eye = normalize(cameraPosition - world), up = vec3(0.0, 0.0, 1.0);
  const vec3 COLOUR = vec3(0.045, 0.048, 0.054);
  vec3 light = COLOUR * daylight(up), stopped = COLOUR * hidden(world, up, 9.0) * beam * toLight.z;
  // The higher something stands above the ground, the more its mirror image is blurred.
  vec4 seat = toMirror * vec4(world, 1.0);
  vec2 spot = seat.xy / seat.w;
  float reach = 0.02 * clamp(textureLod(mirror, spot, 0.0).a, 0.02, 0.45);
  vec4 image = 0.28 * textureLod(mirror, spot, 0.0);
  float base = refined > 0.5 ? picture * 0.7854 : 0.7854;
  for (int i = 0; i < 8; i++) {
    float turn = 0.785398 * float(i) + base;
    float ring = (i & 1) == 0 ? 1.0 : 0.55;
    image += 0.09 * textureLod(mirror, spot + (reach * ring) * vec2(cos(turn), sin(turn)), 0.0);
  }
  float shine = 0.05 + 0.95 * pow(1.0 - eye.z, 5.0);
  light += image.rgb * shine * 0.9 * exp(-1.2 * image.a);
  float near = 1.0 - smoothstep(0.9, 2.6, length((world.xy - middle.xy) / size));
  // Far out it turns into the wall.
  vec3 wall = backdrop(gl_FragCoord.xy / dots);
  near *= smoothstep(0.0, 0.12, eye.z) * smoothstep(0.95, 0.5, away);
  gl_FragColor = record(mix(wall, light, near), mix(wall, light - (screen > 0.5 ? min(0.7 * stopped, light) : stopped), near));
}`;

const add = /* glsl */ `
uniform sampler2D source;
varying vec2 at;
void main() {
  vec4 found = textureLod(source, at, 0.0);
  // One dot that is not a number would spoil the sum for good. A plain comparison does not survive the compiler.
  bool odd = any(equal(floatBitsToUint(found) & 0x7f800000u, uvec4(0x7f800000u)));
  gl_FragColor = odd ? vec4(0.0) : found;
}`;

const present = /* glsl */ `
${STUDIO}
uniform sampler2D quick, sum;
uniform float count, blend;
varying vec2 at;
void main() {
  ivec2 here = ivec2(gl_FragCoord.xy), last = textureSize(sum, 0) - 1;
  vec4 middle = texelFetch(sum, here, 0) / count;
  // The grain of the shadows is smoothed over those neighbours that have the same colour.
  float lost = 0.0, all = 0.0;
  for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
    vec4 beside = texelFetch(sum, clamp(here + ivec2(x, y), ivec2(0), last), 0) / count;
    vec3 off = (beside.rgb - middle.rgb) / (middle.rgb + 0.02);
    float weight = exp(-6.0 * dot(off, off) - 0.18 * float(x * x + y * y));
    lost += weight * beside.a;
    all += weight;
  }
  vec3 light = develop(middle.rgb * (1.0 - clamp(lost / max(all, 1e-4), 0.0, 1.0)));
  gl_FragColor = vec4(mix(texelFetch(quick, here, 0).rgb, light, blend), 1.0);
}`;

/** One triangle that covers the picture. */
function sheet(material: Material): Mesh {
  const corners = new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3);
  const mesh = new Mesh(new BufferGeometry().setAttribute("position", corners), material);
  mesh.frustumCulled = false;
  return mesh;
}

/** From the space of a camera to texture coordinates and depth, 0 to 1. */
const toTexture = (matrix: Matrix4, { projectionMatrix, matrixWorldInverse }: OrthographicCamera | PerspectiveCamera) =>
  matrix.makeScale(0.5, 0.5, 0.5).setPosition(0.5, 0.5, 0.5).multiply(projectionMatrix).multiply(matrixWorldInverse);

const radiusOf = ({ geometry }: Mesh): number => {
  if (!geometry.boundingSphere) geometry.computeBoundingSphere();
  return geometry.boundingSphere!.radius;
};

/** How close the front of an object is. Drawing what is in front first saves the work on all that it hides: casings before pistons. */
function nearness(object: Object3D, camera: PerspectiveCamera): number {
  if (!(object instanceof InstancedMesh)) return Infinity;
  if (!object.boundingSphere) object.computeBoundingSphere();
  const { center, radius } = object.boundingSphere!;
  return camera.position.distanceTo(center) - radius;
}

export function createStudio(renderer: WebGLRenderer): Studio {
  const scene = new Scene();
  // Once for a quick picture is enough: the others show the same.
  scene.matrixWorldAutoUpdate = false;
  const uniforms = createUniforms();
  const domes = [lamps(PICTURES), lamps(PICTURES, true)];
  const livery = new Livery(...COLOURS[0]);
  const [solid, glass, paint] = [createSolid(uniforms), createGlass(uniforms), createPaint(uniforms, livery.texture)];
  const overlay = { vertexShader: cover, depthTest: false, depthWrite: false };

  // The room
  const mirror = new WebGLRenderTarget(1, 1, { type: HalfFloatType });
  const [toMirror, dots] = [{ value: new Matrix4() }, { value: new Vector2() }];
  const wall = sheet(new ShaderMaterial({ uniforms, fragmentShader: wallFragment, ...overlay }));
  const ground = new Mesh(new PlaneGeometry(6, 6), new ShaderMaterial({
    uniforms: { ...uniforms, mirror: { value: mirror.texture }, toMirror, dots }, vertexShader: floorVertex, fragmentShader: floorFragment,
  }));
  [wall.renderOrder, ground.renderOrder] = [-1, 1];
  scene.add(wall, ground);

  // Shadow
  const exact = renderer.extensions.has("EXT_color_buffer_float") && renderer.extensions.has("EXT_float_blend");
  const fine = exact ? FloatType : HalfFloatType;
  const heights = new WebGLRenderTarget(DOTS[1], DOTS[1], { format: RedFormat, type: fine, minFilter: NearestFilter, magFilter: NearestFilter });
  uniforms.heights.value = heights.texture;
  const shadow = new WebGLRenderTarget(DOTS[0], DOTS[0], { format: RedFormat });
  const depth = new DepthTexture(DOTS[0], DOTS[0]);
  depth.compareFunction = LessEqualCompare;
  depth.minFilter = depth.magFilter = LinearFilter;
  shadow.depthTexture = uniforms.shadow.value = depth;
  /** For quick pictures and for the others. The first stays as it is until its map is drawn again. */
  const lights = [new OrthographicCamera(), new OrthographicCamera()] as const;
  for (const lamp of lights) lamp.layers.enableAll();
  const caster = new ShaderMaterial({ vertexShader: casterVertex, fragmentShader: casterFragment, side: DoubleSide, clipping: true });
  /** The arrangement that the shadow map of the quick pictures shows, and how many pictures ago it was drawn. */
  let [cast, age] = [0, REST];

  // Adding up
  const picture = new WebGLRenderTarget(1, 1, { type: HalfFloatType });
  const sum = new WebGLRenderTarget(1, 1, { type: fine, depthBuffer: false, minFilter: NearestFilter, magFilter: NearestFilter });
  const adding = sheet(new ShaderMaterial({
    uniforms: { source: { value: picture.texture } }, fragmentShader: add, ...overlay,
    blending: CustomBlending, blendSrc: OneFactor, blendDst: OneFactor,
  }));
  const result = { quick: { value: new FramebufferTexture(1, 1) }, sum: { value: sum.texture }, count: { value: 1 }, blend: { value: 1 } };
  const showing = sheet(new ShaderMaterial({ uniforms: { ...uniforms, ...result }, fragmentShader: present, ...overlay }));
  const flat = new OrthographicCamera();
  /** Pictures added up so far, -1 while something moves. */
  let count = -1;

  // What is shown
  let plane: Plane | null = null;
  let shown = new Box3(new Vector3(-1, -1, 0), new Vector3(1, 1, 1));
  const aim = { middle: new Vector3(), size: 0, ground: 0 };

  /** Takes the room and some of the parts out of sight and returns what brings them back. */
  function without(goes: (mesh: Mesh) => boolean): () => void {
    const gone: Object3D[] = [wall, ground];
    scene.traverseVisible((object) => object instanceof Mesh && object !== wall && object !== ground && goes(object) && gone.push(object));
    for (const object of gone) object.visible = false;
    return () => gone.forEach((object) => (object.visible = true));
  }

  /** Corners of the part of the view in which something can be. */
  function inView(camera: PerspectiveCamera): Vector3[] {
    const { center, radius } = shown.getBoundingSphere(new Sphere());
    const away = camera.position.distanceTo(center);
    return [[-1, -1], [1, -1], [-1, 1], [1, 1]].flatMap(([x, y]) => {
      const ray = new Vector3(x, y, 0.5).unproject(camera).sub(camera.position).normalize();
      return [Math.max(0, away - radius), away + 2 * radius].map((far) => camera.position.clone().addScaledVector(ray, far));
    });
  }

  /**
   * Turns the lamp and draws what it sees. With a camera this is for one of the many pictures, and the shadow map is narrowed down
   * to what can be seen, which makes it finer.
   */
  function castShadow(lamp: OrthographicCamera, from: Vector3, camera?: PerspectiveCamera): void {
    const reach = shown.getSize(new Vector3()).length();
    lamp.up.set(Math.abs(from.z) > 0.95 ? 1 : 0, 0, Math.abs(from.z) > 0.95 ? 0 : 1);
    lamp.position.copy(shown.getCenter(new Vector3())).addScaledVector(from, reach);
    lamp.lookAt(shown.getCenter(new Vector3()));
    lamp.updateMatrixWorld();
    const extent = shown.clone().applyMatrix4(lamp.matrixWorldInverse);
    if (camera) {
      const seen = new Box3().setFromPoints(inView(camera).map((point) => point.applyMatrix4(lamp.matrixWorldInverse)));
      extent.intersect(seen.expandByScalar(0.01 * reach));
    }
    const { min, max } = extent;
    Object.assign(lamp, { left: min.x, right: max.x, bottom: min.y, top: max.y, near: 0.1 * reach, far: 2 * reach });
    lamp.updateProjectionMatrix();
    const back = without((mesh) => mesh.material === glass || (!camera && radiusOf(mesh) < 0.03 * aim.size));
    scene.overrideMaterial = caster;
    renderer.setRenderTarget(camera ? heights : shadow);
    renderer.setClearColor(0xffffff, 1);
    renderer.render(scene, lamp);
    renderer.setClearColor(0x000000, 0);
    scene.overrideMaterial = null;
    back();
  }

  /** Tells the shaders where the shadow map belongs. */
  function useShadow(lamp: OrthographicCamera, from: Vector3, dots: number): void {
    const { left, right, bottom, top, near, far } = lamp;
    toTexture(uniforms.shadowMatrix.value, lamp);
    uniforms.span.value.set(right - left, top - bottom, far - near);
    uniforms.texel.value = Math.max(right - left, top - bottom) / dots;
    uniforms.toLight.value.copy(from);
  }

  const below = new PerspectiveCamera();
  below.layers.enable(ONLY.mirror);
  /** The studio as seen through the floor. */
  function reflect(camera: PerspectiveCamera): void {
    if (camera.position.z <= uniforms.ground.value) return;
    const flip = (v: Vector3) => v.setZ(-v.z);
    below.position.copy(camera.position).setZ(2 * uniforms.ground.value - camera.position.z);
    below.up.copy(flip(new Vector3(0, 1, 0).applyQuaternion(camera.quaternion)));
    below.lookAt(flip(camera.getWorldDirection(new Vector3())).add(below.position));
    below.updateMatrixWorld();
    below.projectionMatrix.copy(camera.projectionMatrix);
    below.projectionMatrixInverse.copy(camera.projectionMatrixInverse);
    toTexture(toMirror.value, below);
    const screen = uniforms.screen.value;
    [uniforms.screen.value, uniforms.mirrored.value] = [0, 1];
    // While all moves, nobody misses bolts and fine curves in the floor.
    const quick = uniforms.refined.value === 0;
    const back = without((mesh) => quick && radiusOf(mesh) < 0.06 * aim.size);
    const detailed = quick ? simplify() : [];
    renderer.setRenderTarget(mirror);
    renderer.render(scene, below);
    for (const { geometry, start, count } of detailed) geometry.setDrawRange(start, count);
    back();
    [uniforms.screen.value, uniforms.mirrored.value] = [screen, 0];
  }

  /** Changes shapes to their simplest level of detail and returns what was there. */
  function simplify(): { geometry: BufferGeometry; start: number; count: number }[] {
    const before: ReturnType<typeof simplify> = [];
    scene.traverseVisible((object) => {
      const { simplest } = object.userData;
      if (!(object instanceof Mesh) || !simplest) return;
      const geometry: BufferGeometry = object.geometry;
      before.push({ geometry, ...geometry.drawRange });
      geometry.setDrawRange(simplest.start, simplest.count);
    });
    return before;
  }

  /** A number that changes with everything that decides where the shadow falls. In whole numbers, because it is made for every picture. */
  function arrangement(): number {
    let sign = 1;
    const mix = (value: number) => (sign = (Math.imul(sign, 31) + value) | 0);
    for (const value of [...shown.min, ...shown.max, ...(plane ? [...plane.normal, plane.constant] : []), side()]) mix(Math.round(value * 1e5));
    scene.traverseVisible((object) => {
      if (!(object instanceof InstancedMesh)) return;
      mix(object.id);
      mix(object.count);
      mix(object.instanceMatrix.version);
      mix(object.material === glass ? 1 : 0);
      for (let i = 12; i < 15; i++) mix(Math.round(object.matrixWorld.elements[i] * 1e5));
    });
    return sign || 1;
  }

  /** Which of two lights casts the shadow: 1 once the light table is brighter. */
  const side = () => Math.round(uniforms.table.value);

  function drawQuick(camera: PerspectiveCamera): void {
    const { from, beam } = KEYS[side()];
    // The shadow fades out and in again while the light changes from one side to the other.
    const strength = Math.abs(2 * uniforms.table.value - 1);
    [uniforms.refined.value, uniforms.screen.value, uniforms.picture.value, uniforms.share.value] = [0, 1, 0, KEY_SHARE * strength];
    uniforms.marches.value = 0;
    uniforms.beam.value.copy(beam).multiplyScalar(strength);
    scene.updateMatrixWorld();
    const now = arrangement();
    if (now !== cast && age >= REST) {
      castShadow(lights[0], from);
      [cast, age] = [now, 0];
    }
    age++;
    useShadow(lights[0], from, DOTS[0]);
    renderer.setOpaqueSort((a, b) => a.renderOrder - b.renderOrder || nearness(a.object, camera) - nearness(b.object, camera));
    reflect(camera);
    renderer.setRenderTarget(null);
    renderer.render(scene, camera);
    renderer.setOpaqueSort(null!);
  }

  /** One of the many pictures that are added up. */
  function drawRefined(camera: PerspectiveCamera): void {
    const { projectionMatrix, projectionMatrixInverse } = camera;
    const [before, beforeInverse] = [projectionMatrix.clone(), projectionMatrixInverse.clone()];
    // Shifts follow a tent two pixels wide, so that edges get neither jagged nor blurred.
    const tent = (share: number) => (share < 0.5 ? Math.sqrt(2 * share) - 1 : 1 - Math.sqrt(2 - 2 * share));
    projectionMatrix.elements[8] += (2 * tent((0.5 + count * 0.7548776662) % 1)) / picture.width;
    projectionMatrix.elements[9] += (2 * tent((0.5 + count * 0.569840291) % 1)) / picture.height;
    projectionMatrixInverse.copy(projectionMatrix).invert();
    const { from, share, beam } = domes[side()][count];
    [uniforms.refined.value, uniforms.screen.value, uniforms.picture.value, uniforms.share.value] = [1, 0, count, share];
    uniforms.marches.value = 6;
    uniforms.beam.value.copy(beam);
    castShadow(lights[1], from, camera);
    useShadow(lights[1], from, DOTS[1]);
    reflect(camera);
    renderer.setRenderTarget(picture);
    renderer.render(scene, camera);
    renderer.setRenderTarget(sum);
    renderer.autoClear = count === 0;
    renderer.render(adding, flat);
    renderer.autoClear = true;
    projectionMatrix.copy(before);
    projectionMatrixInverse.copy(beforeInverse);
  }

  function showSum(): void {
    uniforms.screen.value = 1;
    result.count.value = count;
    result.blend.value = MathUtils.smoothstep(count, ...FADE);
    renderer.setRenderTarget(null);
    renderer.render(showing, flat);
  }

  /** Light and floor glide to what is shown next. True once they are there. */
  function settle(share = 0.2, under = 0): boolean {
    const { middle, size, ground: height, table } = uniforms;
    const gap = Math.abs(size.value - aim.size) + Math.abs(height.value - aim.ground) + middle.value.distanceTo(aim.middle) + Math.abs(under - table.value) * aim.size;
    const step = gap < 0.004 * aim.size ? 1 : share;
    middle.value.lerp(aim.middle, step);
    size.value += (aim.size - size.value) * step;
    height.value += (aim.ground - height.value) * step;
    table.value += (under - table.value) * step;
    ground.position.copy(middle.value).setZ(height.value);
    ground.scale.setScalar(size.value);
    return gap < 1e-6 * aim.size;
  }

  /** The race view uses the same renderer and has to find it as it was. */
  function borrow(work: () => void): void {
    const { autoClear, clippingPlanes, localClippingEnabled, outputColorSpace } = renderer;
    const [target, clear, opacity] = [renderer.getRenderTarget(), renderer.getClearColor(new Color()), renderer.getClearAlpha()];
    // The shaders turn light into the colours of the screen themselves, so that one program serves all targets.
    Object.assign(renderer, { autoClear: true, clippingPlanes: [], localClippingEnabled: true, outputColorSpace: LinearSRGBColorSpace });
    renderer.setClearColor(0x000000, 0);
    work();
    Object.assign(renderer, { autoClear, clippingPlanes, localClippingEnabled, outputColorSpace });
    renderer.setRenderTarget(target);
    renderer.setClearColor(clear, opacity);
  }

  function resize(): void {
    const { x, y } = renderer.getDrawingBufferSize(dots.value);
    for (const target of [picture, sum]) target.setSize(x, y);
    mirror.setSize(Math.ceil(x / 2), Math.ceil(y / 2));
    result.quick.value.dispose();
    result.quick.value = new FramebufferTexture(x, y);
    count = -1;
  }
  resize();

  return {
    scene, solid, glass, paint, livery, resize,
    cut: {
      get plane() { return plane; },
      set(next) {
        plane = next;
        uniforms.cut.value = next ? 1 : 0;
        for (const material of [solid, glass, paint, caster]) material.clippingPlanes = next ? [next] : null;
      },
    },
    fit(box) {
      if (box.isEmpty()) return;
      const first = aim.size === 0;
      shown = box.clone();
      box.getCenter(aim.middle);
      Object.assign(aim, { size: 0.55 * box.getSize(new Vector3()).length(), ground: box.min.z });
      if (first) settle(1);
    },
    draw(camera, still) {
      camera.updateMatrixWorld();
      const settled = settle(0.2, camera.position.z < uniforms.ground.value ? 1 : 0);
      borrow(() => {
        if (!still || !settled || count < 0) {
          drawQuick(camera);
          count = -1;
          if (!still || !settled) return;
          renderer.copyFramebufferToTexture(result.quick.value);
          count = 0;
        }
        if (count < PICTURES) {
          drawRefined(camera);
          count++;
        }
        showSum();
      });
      return count < PICTURES;
    },
    dispose() {
      for (const target of [heights, shadow, picture, sum, mirror]) target.dispose();
      for (const texture of [depth, result.quick.value, livery.texture, uniforms.grain.value]) texture.dispose();
      for (const material of [solid, glass, paint, caster]) material.dispose();
      for (const { geometry, material } of [wall, ground, adding, showing]) {
        geometry.dispose();
        (material as Material).dispose();
      }
    },
  };
}
