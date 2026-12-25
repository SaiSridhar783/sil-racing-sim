// What a failed surface looks like. The shape stays as it is; only its bytes of colour, roughness, dirt and heat change.

import { type BufferGeometry, InterleavedBuffer, InterleavedBufferAttribute } from "three";
import { SKINS } from "./shapes.ts";

/** Shares from 0 to 1. */
export interface Look {
  /** What is left of the brightness. */
  dark?: number;
  rough?: number;
  dirt?: number;
  /** Colours of tempered steel. */
  heat?: number;
}

export const OILY: Look = { dark: 0.35, rough: 0.12 };
export const BURNT: Look = { heat: 0.55 };
export const GLAZED: Look = { dark: 0.5, rough: 0.1 };
export const DIRTY: Look = { dirt: 0.9 };

/** The same surface after something went wrong with it. `geometry` is left as it is. */
export function wear({ attributes }: BufferGeometry, { dark, rough, dirt, heat }: Look) {
  const changed = (name: string, change: (bytes: Uint8Array, at: number) => void) => {
    const { data, itemSize } = attributes[name] as InterleavedBufferAttribute;
    const bytes = (data.array as Uint8Array).slice();
    for (let at = 0; at < bytes.length; at += data.stride) change(bytes, at);
    return new InterleavedBufferAttribute(new InterleavedBuffer(bytes, data.stride), itemSize, 0, true);
  };
  const byte = (share: number) => Math.round(share * 255);
  return {
    color: changed("color", (bytes, at) => {
      if (dark !== undefined) for (let i = 0; i < 3; i++) bytes[at + i] = Math.round(bytes[at + i] * dark);
    }),
    finish: changed("finish", (bytes, at) => {
      if (rough !== undefined) bytes[at + 1] = byte(rough);
    }),
    skin: changed("skin", (bytes, at) => {
      if (dirt !== undefined) bytes[at + 1] = 255 - byte(dirt);
      if (heat !== undefined) [bytes[at], bytes[at + 2]] = [SKINS.indexOf("heated"), byte(heat)];
    }),
  };
}
