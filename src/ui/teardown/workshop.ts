// Has shapes made by web workers. They are sent home when nothing is left to do, because each of them holds its own copy of the car.

import source from "../../../builds/teardown-worker.js" with { type: "text" };
import sculptor from "../../../builds/sculpt.wasm" with { type: "file" };
import type { Answer, Order, Task } from "./worker.ts";

/** Leaves the other half of the processor to the picture. */
const WORKERS = Math.max(1, navigator.hardwareConcurrency >> 1);
const SCRIPT = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
const sculptorModule = fetch(sculptor).then((answer) => answer.arrayBuffer()).then((bytes) => WebAssembly.compile(bytes));

export const nameOf = ({ engine, system, shape }: Order) => `${engine}/${system}/${shape}`;

export class Workshop {
  private queue: Order[] = [];
  /** What each worker is busy with. */
  private readonly busy = new Map<Worker, string>();

  constructor(private readonly deliver: (answer: Answer) => void) {}

  /** Replaces what is waiting. What is being made already is not made again. */
  async request(orders: readonly Order[]): Promise<void> {
    const started = new Set(this.busy.values());
    this.queue = orders.filter((order) => !started.has(nameOf(order)));
    const module = await sculptorModule;
    while (this.busy.size < Math.min(WORKERS, this.queue.length + this.busy.size)) this.employ(module);
  }

  stop(): void {
    this.queue = [];
    for (const worker of this.busy.keys()) worker.terminate();
    this.busy.clear();
  }

  private employ(module: WebAssembly.Module): void {
    const worker = new Worker(SCRIPT);
    const send = (task: Task) => worker.postMessage(task);
    const takeNext = () => {
      const order = this.queue.shift();
      if (order) {
        this.busy.set(worker, nameOf(order));
        send(order);
      } else {
        this.busy.delete(worker);
        worker.terminate();
      }
    };
    worker.onmessage = ({ data }: MessageEvent<Answer>) => {
      takeNext();
      this.deliver(data);
    };
    send(module);
    takeNext();
  }
}
