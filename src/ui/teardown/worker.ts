// Makes the shapes of the parts, away from the thread that draws. scripts/worker.ts bundles it.

import { fittedSystems, fixedSystems, shapesOf, sizesOf } from "./car.ts";
import { buffersOf, pack, type Packed, readyToPack } from "./pack.ts";
import type { System } from "./part.ts";
import { prepare } from "./sculpt.ts";

/** One shape: its number in shapesOf() of a system. `engine` is empty for systems that every engine shares. */
export interface Order {
  engine: string;
  system: string;
  shape: number;
}
/** First the module of the sculptor, then one order after the other. */
export type Task = WebAssembly.Module | Order;
export type Answer = Order & ({ packed: Packed } | { problem: string });

const systems = new Map<string, readonly System[]>();
function systemsOf(engine: string): readonly System[] {
  if (!systems.has(engine)) systems.set(engine, engine ? fittedSystems(sizesOf(engine)) : fixedSystems());
  return systems.get(engine)!;
}

function make(order: Order): Packed {
  const system = systemsOf(order.engine).find(({ id }) => id === order.system)!;
  const shape = shapesOf(system)[order.shape];
  return pack(shape(), system.parts.some((part) => part.shape === shape && part.look === "paint"));
}

let ready: Promise<unknown>;

self.onmessage = async ({ data }: MessageEvent<Task>) => {
  if (data instanceof WebAssembly.Module) {
    ready = Promise.all([prepare(data), readyToPack()]);
    return;
  }
  try {
    await ready;
    const packed = make(data);
    postMessage({ ...data, packed } satisfies Answer, { transfer: buffersOf(packed) });
  } catch (error) {
    postMessage({ ...data, problem: String(error) } satisfies Answer);
  }
};
