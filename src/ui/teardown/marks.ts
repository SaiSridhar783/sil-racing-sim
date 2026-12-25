// What is drawn on top of the parts, and what tells which part is under the pointer.

import {
  AdditiveBlending, type BufferGeometry, Color, CylinderGeometry, DoubleSide, GLSL3, GreaterDepth, Group, InstancedMesh, type Material, Matrix4, NearestFilter,
  type PerspectiveCamera, RGBAIntegerFormat, type Scene, ShaderMaterial, type ShaderMaterialParameters, UnsignedIntType, Vector3, WebGLRenderTarget, type WebGLRenderer,
} from "three";
import { type Cylinder, slider } from "./engines.ts";
import type { Sizes } from "./sizes.ts";

const VERTEX = /* glsl */ `
  #include <common>
  #include <clipping_planes_pars_vertex>
  out vec3 vNormal;
  out vec3 vToEye;
  out vec3 vTint;
  flat out int vCopy;
  void main() {
    vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    vNormal = normalMatrix * mat3(instanceMatrix) * normal;
    vToEye = -mvPosition.xyz;
    vCopy = gl_InstanceID;
    vTint = vec3(1.0);
    #ifdef USE_INSTANCING_COLOR
      vTint = instanceColor;
    #endif
    gl_Position = projectionMatrix * mvPosition;
    #include <clipping_planes_vertex>
  }`;

const mark = (declarations: string, body: string, options: ShaderMaterialParameters) =>
  new ShaderMaterial({
    glslVersion: GLSL3, clipping: true, toneMapped: false, ...options, vertexShader: VERTEX,
    fragmentShader: /* glsl */ `
      #include <clipping_planes_pars_fragment>
      in vec3 vNormal;
      in vec3 vToEye;
      in vec3 vTint;
      flat in int vCopy;
      ${declarations}
      void main() {
        #include <clipping_planes_fragment>
        float facing = abs(dot(normalize(vNormal), normalize(vToEye)));
        ${body}
      }`,
  });

// Highlight

const BLUE = new Color("#4db1ff");

/** A blue sheen over every copy of a part, stronger on the chosen one, that also shines faintly through whatever is in front. */
export class Highlight {
  readonly group = new Group();
  private readonly chosen = { value: 0 };
  private readonly strength = { value: 1 };
  private readonly looks: readonly Material[];
  private shown: InstancedMesh | null = null;

  constructor(strength: number) {
    this.looks = [
      this.look(0.2 * strength, 0.75 * strength, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4 }),
      this.look(0.07 * strength, 0.22 * strength, { depthFunc: GreaterDepth }),
    ];
  }

  /** `strength` from 0 to 1: a part that fills the picture needs less of it. */
  show(part: InstancedMesh | null, copy = 0, strength = 1): void {
    this.chosen.value = copy;
    this.strength.value = strength;
    if (part === this.shown) return;
    this.shown = part;
    this.group.clear();
    if (!part) return;
    for (const look of this.looks) {
      const mesh = new InstancedMesh(part.geometry, look, part.count);
      mesh.instanceMatrix = part.instanceMatrix;
      mesh.frustumCulled = false;
      mesh.renderOrder = 10;
      this.group.add(mesh);
    }
  }

  dispose(): void {
    this.show(null);
    for (const look of this.looks) look.dispose();
  }

  private look(fill: number, rim: number, options: ShaderMaterialParameters): Material {
    return mark(
      `uniform int chosen; uniform float strength; uniform vec3 colour; layout(location = 0) out vec4 result;`,
      /* glsl */ `
        float share = strength * (vCopy == chosen ? 1.0 : 0.45);
        result = linearToOutputTexel(vec4(colour, share * (${fill.toFixed(2)} + ${rim.toFixed(2)} * pow(1.0 - facing, 2.0))));`,
      { uniforms: { chosen: this.chosen, strength: this.strength, colour: { value: BLUE } }, transparent: true, depthWrite: false, ...options },
    );
  }
}

// Combustion

/** Degrees of crank angle in which the glow of a cylinder has mostly gone. */
const BURN = 80;
const FLAME = new Color("#ff8a2a");

/** One glowing column of gas per cylinder, between the piston and the head. It shines through whatever is in front of it. */
export class Fire {
  readonly mesh: InstancedMesh;
  private readonly cylinders: readonly { cylinder: Cylinder; bank: Sizes["banks"][number] }[];

  constructor(private readonly sizes: Sizes) {
    this.cylinders = sizes.banks.flatMap((bank) => bank.cylinders.map((cylinder) => ({ cylinder, bank })));
    const radius = sizes.spec.bore / 2 - 0.001;
    const look = new ShaderMaterial({
      glslVersion: GLSL3,
      clipping: true,
      toneMapped: false,
      blending: AdditiveBlending,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: { uRadius: { value: radius } },
      vertexShader: /* glsl */ `
        #include <common>
        #include <clipping_planes_pars_vertex>
        uniform float uRadius;
        out vec3 vUnit;
        out vec3 vCam;
        out float vHeight;
        out float vGlow;
        void main() {
          mat4 worldFromLocal = modelMatrix * instanceMatrix;
          vec4 mvPosition = viewMatrix * worldFromLocal * vec4(position, 1.0);
          vec3 camLocal = (inverse(worldFromLocal) * vec4(cameraPosition, 1.0)).xyz;
          vUnit = vec3(position.xy / uRadius, position.z);
          vCam = vec3(camLocal.xy / uRadius, camLocal.z);
          vHeight = length(vec3(worldFromLocal[2][0], worldFromLocal[2][1], worldFromLocal[2][2]));
          vGlow = 0.0;
          #ifdef USE_INSTANCING_COLOR
            vGlow = max(instanceColor.r, max(instanceColor.g, instanceColor.b));
          #endif
          gl_Position = projectionMatrix * mvPosition;
          #include <clipping_planes_vertex>
        }`,
      fragmentShader: /* glsl */ `
        #include <clipping_planes_pars_fragment>
        uniform float uRadius;
        in vec3 vUnit;
        in vec3 vCam;
        in float vHeight;
        in float vGlow;
        layout(location = 0) out vec4 result;
        void main() {
          #include <clipping_planes_fragment>
          if (vGlow <= 0.002) discard;
          vec3 ro = vCam;
          vec3 rd = normalize(vUnit - vCam);
          vec2 p = ro.xy;
          vec2 d = rd.xy;
          float a = dot(d, d);
          float t0 = 0.0;
          float t1 = 1e6;
          if (a > 1e-6) {
            float b = dot(p, d);
            float c = dot(p, p) - 1.0;
            float disc = b * b - a * c;
            if (disc <= 0.0) discard;
            float s = sqrt(disc);
            t0 = max(t0, (-b - s) / a);
            t1 = min(t1, (-b + s) / a);
          } else if (dot(p, p) >= 1.0) {
            discard;
          }
          if (abs(rd.z) > 1e-6) {
            float tz0 = (0.0 - ro.z) / rd.z;
            float tz1 = (1.0 - ro.z) / rd.z;
            t0 = max(t0, min(tz0, tz1));
            t1 = min(t1, max(tz0, tz1));
          } else if (ro.z <= 0.0 || ro.z >= 1.0) {
            discard;
          }
          if (t1 <= t0) discard;
          float sum = 0.0;
          for (int i = 0; i < 4; i++) {
            float t = mix(t0, t1, (float(i) + 0.5) * 0.25);
            vec3 q = ro + rd * t;
            float rr = clamp(dot(q.xy, q.xy), 0.0, 1.0);
            float zf = smoothstep(0.0, 0.2, q.z) * smoothstep(1.0, 0.72, q.z);
            float core = 1.0 - rr;
            sum += core * core * zf;
          }
          vec3 span = vec3(uRadius, uRadius, max(vHeight, uRadius * 0.45));
          float thickness = length(rd * (t1 - t0) * span) / (uRadius * 1.4);
          float density = 1.0 - exp(-thickness * (sum * 0.25) * 3.0);
          float level = pow(clamp(vGlow, 0.0, 1.0), 1.35) * density;
          // Framebuffer is already sRGB-encoded: add calibrated warm flame values directly without linearToOutputTexel.
          float heat = clamp(density * (0.35 + 0.85 * vGlow), 0.0, 1.0);
          vec3 colour = mix(vec3(0.75, 0.14, 0.01), vec3(1.0, 0.58, 0.16), smoothstep(0.15, 0.75, heat));
          colour = mix(colour, vec3(1.0, 0.88, 0.60), smoothstep(0.72, 1.0, heat) * 0.65);
          result = vec4(colour * level * 1.75, 1.0);
        }`,
    });
    const column = new CylinderGeometry(radius, radius, 1, 40).rotateX(Math.PI / 2).translate(0, 0, 0.5);
    this.mesh = new InstancedMesh(column, look, this.cylinders.length);
    this.mesh.frustumCulled = false;
  }

  /** `strength` fades it while the engine is in pieces. */
  update(crank: number, origin: Vector3, strength: number): void {
    const { spec, rod, crown, deck } = this.sizes;
    this.cylinders.forEach(({ cylinder, bank: { frame, side } }, i) => {
      const since = (((crank - cylinder.fires) % 720) + 720) % 720;
      const glow = 0.9 * strength * Math.min(1, since / 6) * Math.exp(-since / BURN);
      const top = slider(spec.stroke, rod, cylinder, crank).wristPin + crown;
      const height = Math.max(0.006, deck + 0.008 - top);
      const at = frame.put([side * cylinder.x, 0, top]).multiply(new Matrix4().makeScale(1, 1, height));
      this.mesh.setMatrixAt(i, at.premultiply(new Matrix4().makeTranslation(origin)));
      this.mesh.setColorAt(i, FLAME.clone().multiplyScalar(glow));
    });
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    (this.mesh.material as Material).dispose();
    this.mesh.dispose();
  }
}

// Which part is where

export interface Hit {
  /** The `id` a mesh carries in its userData. */
  id: number;
  copy: number;
  /** Where the surface is, metres. */
  point: Vector3;
}

/** Pixels along each side of the picture in which count() looks, and seen(). */
const SMALL = 40;
const LARGE = 800;

/** Draws numbers instead of colours: which part, which copy and how far away. */
export class Finder {
  private readonly part = { value: 0 };
  private readonly look = mark(
    `uniform uint part; layout(location = 0) out highp uvec4 result;`,
    `result = uvec4(part, uint(vCopy), floatBitsToUint(vToEye.z), uint(255.0 * facing));`,
    { uniforms: { part: this.part }, side: DoubleSide },
  );
  private readonly point = this.sheet(1);
  private readonly small = this.sheet(SMALL);
  private readonly large = this.sheet(LARGE);

  constructor(private readonly renderer: WebGLRenderer, private readonly parts: Scene) {}

  /** To be called for every mesh, so that it signs with its own number. */
  register(mesh: InstancedMesh<BufferGeometry>, id: number): void {
    mesh.onBeforeRender = (_renderer, _scene, _camera, _geometry, material) => {
      if (material !== (this.look as Material)) return;
      this.part.value = id;
      this.look.uniformsNeedUpdate = true;
    };
  }

  /** What is seen at a place in the picture, in pixels from its upper left corner. Does not make the processor wait. */
  async at(camera: PerspectiveCamera, x: number, y: number, width: number, height: number): Promise<Hit | null> {
    const lens = camera.clone();
    lens.setViewOffset(width, height, Math.floor(x), Math.floor(y), 1, 1);
    this.draw(this.point, lens);
    const [id, copy, bits] = (await this.renderer.readRenderTargetPixelsAsync(this.point, 0, 0, 1, 1, new Uint32Array(4))) as Uint32Array;
    if (id === 0) return null;
    const depth = new Float32Array(new Uint32Array([bits]).buffer)[0];
    const point = new Vector3((2 * x) / width - 1, 1 - (2 * y) / height, 0.5).unproject(camera).sub(camera.position);
    const ahead = camera.getWorldDirection(new Vector3());
    return { id, copy, point: point.multiplyScalar(depth / point.dot(ahead)).add(camera.position) };
  }

  /** How many of the pixels in a small picture show this copy of this part. */
  count(camera: PerspectiveCamera, id: number, copy: number): number {
    this.draw(this.small, camera);
    const pixels = new Uint32Array(4 * SMALL * SMALL);
    this.renderer.readRenderTargetPixels(this.small, 0, 0, SMALL, SMALL, pixels);
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i] === id && pixels[i + 1] === copy) count++;
    return count;
  }

  /** The numbers of all parts of which something can be seen. Does not make the processor wait. */
  async seen(camera: PerspectiveCamera): Promise<Set<number>> {
    this.draw(this.large, camera);
    const pixels = (await this.renderer.readRenderTargetPixelsAsync(this.large, 0, 0, LARGE, LARGE, new Uint32Array(4 * LARGE * LARGE))) as Uint32Array;
    const found = new Set<number>();
    for (let i = 0, last = 0; i < pixels.length; i += 4) if (pixels[i] !== last) found.add((last = pixels[i]));
    return found;
  }

  dispose(): void {
    this.look.dispose();
    for (const sheet of [this.point, this.small, this.large]) sheet.dispose();
  }

  private sheet(size: number) {
    return new WebGLRenderTarget(size, size, { format: RGBAIntegerFormat, type: UnsignedIntType, internalFormat: "RGBA32UI", minFilter: NearestFilter, magFilter: NearestFilter });
  }

  private draw(sheet: WebGLRenderTarget, camera: PerspectiveCamera): void {
    const { renderer, parts } = this;
    const before = { target: renderer.getRenderTarget(), colour: renderer.getClearColor(new Color()), alpha: renderer.getClearAlpha() };
    renderer.setRenderTarget(sheet);
    renderer.setClearColor(0, 0);
    parts.overrideMaterial = this.look;
    renderer.render(parts, camera);
    parts.overrideMaterial = null;
    renderer.setClearColor(before.colour, before.alpha);
    renderer.setRenderTarget(before.target);
  }
}
