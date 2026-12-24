// The CAN segment between the car and the ECU. Every node hears every frame.

export type BusFault =
  /** rate 1 = unplugged */
  | { kind: "drop"; id: number; rate: number }
  /** flips one random bit */
  | { kind: "corrupt"; id: number; rate: number }
  /** the last good frame repeats, alive counter and all */
  | { kind: "freeze"; id: number }
  /** every frame */
  | { kind: "delay"; ms: number };

export interface BusFrame {
  tick: number;
  from: "rig" | "ecu";
  id: number;
  lo: number;
  hi: number;
  lost: boolean;
}

const TRACE_LENGTH = 48;

export class Bus {
  /** Replace the list to change the faults; never edit it in place. */
  faults: readonly BusFault[] = [];
  /** The most recent frames, oldest first. */
  readonly trace: BusFrame[] = [];
  /** Share of a 500 kbit/s segment in use, averaged over about 100 ms at 125 bits a frame. */
  load = 0;

  private queue: { frame: BusFrame; due: number }[] = [];
  private sentThisTick = 0;
  private readonly lastGood = new Map<number, { lo: number; hi: number }>();
  private seed = 0;

  reset(seed: number, faults: readonly BusFault[]): void {
    this.faults = [...faults];
    this.trace.length = 0;
    this.load = 0;
    this.queue = [];
    this.sentThisTick = 0;
    this.lastGood.clear();
    this.seed = seed;
  }

  send(tick: number, from: BusFrame["from"], id: number, lo: number, hi: number): void {
    // wasm hands u32 over as signed.
    const frame: BusFrame = { tick, from, id, lo: lo >>> 0, hi: hi >>> 0, lost: false };
    if (!this.faults.some((f) => f.kind === "freeze" && f.id === id)) this.lastGood.set(id, { lo: frame.lo, hi: frame.hi });
    Object.assign(frame, this.lastGood.get(id));

    let due = tick + 1;
    for (const fault of this.faults) {
      if (fault.kind === "delay") due += fault.ms;
      else if (fault.kind !== "freeze" && fault.id === id && this.random() < fault.rate) {
        if (fault.kind === "drop") frame.lost = true;
        else {
          const bit = Math.floor(this.random() * 64);
          if (bit < 32) frame.lo = (frame.lo ^ (1 << bit)) >>> 0;
          else frame.hi = (frame.hi ^ (1 << (bit - 32))) >>> 0;
        }
      }
    }

    this.sentThisTick++;
    this.trace.push(frame);
    if (this.trace.length > TRACE_LENGTH) this.trace.shift();
    if (!frame.lost) this.queue.push({ frame, due });
  }

  /** Frames that arrive at this tick, lowest id first as on a real bus, then in the order they were sent. */
  arrivals(tick: number): BusFrame[] {
    this.load += ((this.sentThisTick * 125) / 500 - this.load) / 100;
    this.sentThisTick = 0;
    const now = this.queue.filter((q) => q.due <= tick).map((q) => q.frame);
    if (now.length > 0) this.queue = this.queue.filter((q) => q.due > tick);
    return now.sort((a, b) => a.id - b.id);
  }

  /** Everything in flight. Lists are copied both ways, so one saved moment can be restored many times. */
  save() {
    const { faults, load, sentThisTick, seed } = this;
    return { faults, load, sentThisTick, seed, queue: [...this.queue], trace: [...this.trace], lastGood: [...this.lastGood] };
  }

  restore({ queue, trace, lastGood, ...rest }: ReturnType<Bus["save"]>): void {
    Object.assign(this, rest);
    this.queue = [...queue];
    this.trace.splice(0, Infinity, ...trace);
    this.lastGood.clear();
    for (const [id, words] of lastGood) this.lastGood.set(id, words);
  }

  /** mulberry32 */
  private random(): number {
    this.seed = (this.seed + 0x6d2b79f5) | 0;
    let t = Math.imul(this.seed ^ (this.seed >>> 15), 1 | this.seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
}
