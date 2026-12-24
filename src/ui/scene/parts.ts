// Collects many small shapes into one geometry per material.

import { BoxGeometry, BufferAttribute, type BufferGeometry, Color, ExtrudeGeometry, Shape, Vector2 } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

interface Placement {
  at?: readonly [number, number, number];
  /** Radians about x, then y, then z. */
  turn?: readonly [number, number, number];
}

interface Finish {
  colour?: string;
  /** 0 matt .. 1 polished metal */
  metal?: number;
  /** Lamps only: 1 = lit by the brakes, 0 = always on. */
  brakes?: number;
}

export class Parts {
  private readonly pieces: BufferGeometry[] = [];

  add(shape: BufferGeometry, { colour = "#ffffff", metal = 0, brakes = 0 }: Finish = {}, { at = [0, 0, 0], turn = [0, 0, 0] }: Placement = {}): void {
    const piece = shape.index ? shape.toNonIndexed() : shape.clone();
    piece.rotateX(turn[0]).rotateY(turn[1]).rotateZ(turn[2]).translate(...at);
    const count = piece.getAttribute("position").count;
    const tint = new Color(colour).toArray() as number[];
    const fill = (name: string, value: number[]) =>
      piece.setAttribute(name, new BufferAttribute(Float32Array.from({ length: count * value.length }, (_, i) => value[i % value.length]), value.length));
    if (!piece.getAttribute("uv")) fill("uv", [0, 0]);
    fill("color", tint);
    fill("metal", [metal]);
    fill("brakes", [brakes]);
    this.pieces.push(piece);
  }

  build(): BufferGeometry {
    return mergeGeometries(this.pieces);
  }
}

export const box = (x: number, y: number, z: number) => new BoxGeometry(x, y, z);

/** A flat plate cut to an outline in x and y, `thickness` along z. */
export function plate(outline: readonly (readonly [number, number])[], thickness: number): BufferGeometry {
  const shape = new Shape(outline.map(([x, y]) => new Vector2(x, y)));
  return new ExtrudeGeometry(shape, { depth: thickness, bevelEnabled: false }).translate(0, 0, -thickness / 2);
}

/** The same plate standing up: the outline is in x and z. */
export const standing = (outline: readonly (readonly [number, number])[], thickness: number) => plate(outline, thickness).rotateX(Math.PI / 2);
