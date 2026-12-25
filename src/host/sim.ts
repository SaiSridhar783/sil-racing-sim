// One car: a rig module and an ECU module joined by a virtual CAN bus, advanced 1 ms at a time.

import { Bus, type BusFault, type BusFrame } from "./bus.ts";
import type { Build } from "./firmware.ts";
import { CHANNELS, PARAMS, TRACK_FIELDS, type Channel, type Param, type TrackField } from "./names.gen.ts";
import { REASONS_BYTES, REASONS_LAYOUT } from "./reasons.gen.ts";

interface RigModule {
  memory: WebAssembly.Memory;
  rig_init(): void;
  rig_step(): void;
  rig_can_rx(id: number, lo: number, hi: number): void;
  rig_params(): number;
  rig_channels(): number;
  rig_names(table: number): number;
  rig_names_len(table: number): number;
  rig_track(): number;
  rig_track_nodes(): number;
}

interface EcuModule {
  /** Rust exports it. A firmware that does not cannot be rewound and carries on from its present state. */
  memory?: WebAssembly.Memory;
  ecu_version(): number;
  ecu_init(): void;
  ecu_can_rx(id: number, lo: number, hi: number): void;
  ecu_tick(): void;
  /** Address of a table that says why the last tick did what it did. */
  ecu_reasons?(): number;
}

export interface Setup {
  params?: Readonly<Partial<Record<Param, number>>>;
  faults?: readonly BusFault[];
}

/** A value written during a run, and the one written before it. */
export interface Written {
  tick: number;
  param: Param;
  value: number;
  before: Written | null;
}

export interface TrackTable {
  /** 0 on the pad. */
  readonly nodes: number;
  readonly length: number;
  column(field: TrackField): Float64Array;
}

/** A moment of a run, complete enough to continue from it bit for bit. */
export type Moment = ReturnType<Sim["save"]>;

const indexed = <T extends string>(names: readonly T[]) =>
  Object.fromEntries(names.map((name, i) => [name, i])) as Record<T, number>;
const PARAM_INDEX = indexed(PARAMS);
const CHANNEL_INDEX = indexed(CHANNELS);

export class Sim {
  readonly bus = new Bus();
  /** Milliseconds since power-up. */
  tick = 0;
  /** Why the firmware died, if it did. The car carries on with its actuators in their safe state. */
  crash: string | null = null;
  /** `major.minor.patch` as the firmware reports it. */
  readonly version: string;
  track!: TrackTable;
  /** What the run began with. */
  setup: Setup = {};
  /** The newest value written since the reset. It leads to all the others, so a saved moment needs only this one. */
  written: Written | null = null;

  private readonly defaults: Float64Array;
  private params!: Float64Array;
  private channels!: Float64Array;
  private words!: Int32Array;
  private ecuStartsAt = 0;
  private ecuRunning = false;
  private hash = 0;

  private constructor(private readonly rig: RigModule, private readonly ecu: EcuModule) {
    for (const [table, expected] of [PARAMS, CHANNELS, TRACK_FIELDS].entries()) {
      const bytes = new Uint8Array(rig.memory.buffer, rig.rig_names(table), rig.rig_names_len(table));
      if (new TextDecoder().decode(bytes).trim() !== expected.join("\n")) {
        throw new Error("rig.wasm and names.gen.ts differ; run `bun run build:wasm`");
      }
    }
    this.defaults = this.view(rig.rig_params(), PARAMS.length).slice();
    const version = ecu.ecu_version();
    this.version = `${version >>> 16}.${(version >>> 8) & 255}.${version & 255}`;
  }

  static async create({ rig, ecu, ...setup }: { rig: Build; ecu: Build } & Setup): Promise<Sim> {
    let sim: Sim;
    const start = async (build: Build, from: BusFrame["from"]) => {
      const can_tx = (id: number, lo: number, hi: number) => sim.bus.send(sim.tick, from, id, lo, hi);
      return (await WebAssembly.instantiate(build.module, { env: { can_tx } })).exports as unknown;
    };
    sim = new Sim((await start(rig, "rig")) as RigModule, (await start(ecu, "ecu")) as EcuModule);
    sim.reset(setup);
    return sim;
  }

  /** Power-cycles both modules: default parameters, then `setup`. Bus, trace and fingerprint start over. */
  reset({ params = {}, faults = [] }: Setup = {}): void {
    const start = this.view(this.rig.rig_params(), PARAMS.length);
    start.set(this.defaults);
    for (const [name, value] of Object.entries(params)) start[PARAM_INDEX[name as Param]] = value;
    this.bus.reset(start[PARAM_INDEX.seed], faults);
    this.rig.rig_init();

    // rig_init allocates, which detaches every view made before it. Writes to a detached view vanish
    // without an error, so the views that stay are made only now.
    this.params = this.view(this.rig.rig_params(), PARAMS.length);
    this.channels = this.view(this.rig.rig_channels(), CHANNELS.length);
    this.words = new Int32Array(this.channels.buffer, this.channels.byteOffset, CHANNELS.length * 2);
    this.track = this.readTrack();

    this.setup = { params, faults };
    this.written = null;
    this.tick = 0;
    this.hash = 0x811c9dc5;
    this.rebootEcu(0);
  }

  /** The ECU goes dark for `ms`, then powers up again. The car keeps moving. */
  rebootEcu(ms: number): void {
    this.ecuRunning = false;
    this.ecuStartsAt = this.tick + ms;
    this.crash = null;
  }

  save() {
    const { tick, crash, written, ecuStartsAt, ecuRunning, hash } = this;
    const memories = this.memories().map((memory) => new Uint8Array(memory.buffer).slice());
    return { tick, crash, written, ecuStartsAt, ecuRunning, hash, memories, bus: this.bus.save() };
  }

  /** Back to a saved moment, parameters included. Only for the run it was saved in: `reset` starts a new one. */
  restore({ memories, bus, ...rest }: Moment): void {
    Object.assign(this, rest);
    this.memories().forEach((memory, i) => new Uint8Array(memory.buffer).set(memories[i]));
    this.bus.restore(bus);
  }

  step(ticks = 1): void {
    for (; ticks > 0; ticks--) {
      if (this.channels.length === 0) throw new Error("rig memory grew during a run");
      const frames = this.bus.arrivals(this.tick);
      for (const f of frames) this.rig.rig_can_rx(f.id, f.lo, f.hi);
      if (this.crash === null && this.tick >= this.ecuStartsAt) this.stepEcu(frames);
      this.rig.rig_step();
      this.tick++;
      for (let i = 0; i < this.words.length; i++) this.hash = Math.imul(this.hash ^ this.words[i], 0x01000193);
    }
  }

  get(channel: Channel): number {
    return this.channels[CHANNEL_INDEX[channel]];
  }

  set(param: Param, value: number): void {
    const index = PARAM_INDEX[param];
    if (Object.is(this.params[index], value)) return;
    this.params[index] = value;
    this.written = { tick: this.tick, param, value, before: this.written };
  }

  /** Hash of every channel of every tick so far. */
  fingerprint(): string {
    return (this.hash >>> 0).toString(16).padStart(8, "0");
  }

  /** Why the firmware did what it did in its last tick. Null without power, after a crash, and from a firmware that does not say. */
  reasons(): DataView | null {
    const { memory, ecu_reasons } = this.ecu;
    if (!this.ecuRunning || this.crash !== null || !memory || !ecu_reasons) return null;
    try {
      const table = new DataView(memory.buffer, ecu_reasons(), REASONS_BYTES);
      return table.getUint32(0, true) === REASONS_LAYOUT ? table : null;
    } catch {
      return null; // A dropped file may export anything under this name.
    }
  }

  private stepEcu(frames: BusFrame[]): void {
    try {
      if (!this.ecuRunning) {
        this.ecu.ecu_init();
        this.ecuRunning = true;
      }
      for (const f of frames) this.ecu.ecu_can_rx(f.id, f.lo, f.hi);
      this.ecu.ecu_tick();
    } catch (error) {
      this.crash = String(error);
    }
  }

  private memories(): WebAssembly.Memory[] {
    return [this.rig.memory, this.ecu.memory].filter((memory) => memory !== undefined);
  }

  private view(address: number, length: number): Float64Array {
    return new Float64Array(this.rig.memory.buffer, address, length);
  }

  private readTrack(): TrackTable {
    const nodes = this.rig.rig_track_nodes();
    const width = TRACK_FIELDS.length;
    const table = this.view(this.rig.rig_track(), nodes * width).slice();
    const column = (field: TrackField) => {
      const offset = TRACK_FIELDS.indexOf(field);
      return Float64Array.from({ length: nodes }, (_, row) => table[row * width + offset]);
    };
    const s = column("s");
    // Nodes are evenly spaced around a closed loop.
    return { nodes, length: nodes > 1 ? s[1] * nodes : 0, column };
  }
}
