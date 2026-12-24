// Small additions to three's own materials, so that they keep its lighting, shadows and tone mapping.

import type { IUniform, Material } from "three";
import { SKYLIGHT } from "./light.ts";

type Uniforms = Record<string, IUniform>;
/** Chunk name -> the lines that follow it. */
type Additions = Readonly<Record<string, string>>;

export interface Extension {
  /** Materials with the same name share one program, so it must be unique to this code. */
  name: string;
  uniforms?: Uniforms;
  defines?: Readonly<Record<string, string>>;
  vertex?: Additions;
  fragment?: Additions;
}

function insert(source: string, additions: Additions): string {
  return Object.entries(additions).reduce((text, [chunk, code]) => {
    const include = `#include <${chunk}>`;
    if (!text.includes(include)) throw new Error(`the shader has no ${include}`);
    return text.replace(include, () => `${include}\n${code}`);
  }, source);
}

/** Lambert materials without a texture of the sky, lit by it all the same. */
export const underTheSky = <M extends Material>(material: M): M =>
  extend(material, {
    name: "under-the-sky",
    fragment: {
      common: SKYLIGHT,
      lights_fragment_end: /* glsl */ `reflectedLight.indirectDiffuse += diffuseColor.rgb * skylight(inverseTransformDirection(normal, viewMatrix));`,
    },
  });

export function extend<M extends Material>(material: M, { name, uniforms = {}, defines = {}, vertex = {}, fragment = {} }: Extension): M {
  material.defines = { ...material.defines, ...defines };
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, uniforms);
    shader.vertexShader = insert(shader.vertexShader, vertex);
    shader.fragmentShader = insert(shader.fragmentShader, fragment);
  };
  material.customProgramCacheKey = () => name;
  return material;
}
