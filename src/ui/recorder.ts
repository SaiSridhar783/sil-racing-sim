// The last minute of a car: every 2 ms what was true, what the firmware believed, and why it did what it did.

import { perWheel } from "../bench/measures.ts";
import type { Channel } from "../host/names.gen.ts";
import {
  BELIEFS, DECISIONS, REASON, REASONS_BYTES, REASONS_LAYOUT, type Belief, type Decision, type ReasonName,
} from "../host/reasons.gen.ts";
import type { Sim } from "../host/sim.ts";

/** One sample per fast task of the firmware, so this is one minute. */
const KEPT = 30_000;
/** Wheel speeds come in steps, and a list with every shorter stretch would only flicker. */
const SHORTEST = 3;

export const TRUTHS = [
  "vx", "master_bar", "rpm", "engine_torque", "plate", "ign_cut", "gear", "ecu_dtc", ...perWheel("slip", "bar", "fx", "omega"),
] as const satisfies readonly Channel[];
export type Truth = (typeof TRUTHS)[number];

export interface Instant {
  tick: number;
  truth: Readonly<Record<Truth, number>>;
  /** Null while the ECU had no power or had crashed, and from a firmware that does not say. */
  firmware: { why: Readonly<Record<Decision, ReasonName>>; believed: Readonly<Record<Belief, number>> } | null;
}

/** The driver's wish goes through, or a rule only tidies up behind it. */
const IDLE: ReadonlySet<ReasonName> = new Set(["Nothing", "PedalDecides", "AbsOff", "TooSlowForAbs", "PedalRules", "IntakeStillFull"]);
/** For every byte of the table, because the charts ask for thousands of samples at a time. */
const ACTS = REASON.map((why) => !IDLE.has(why));
/** Bytes of the firmware's table before the decisions and before the numbers. */
const DECIDED = 4;
const BELIEVED = DECIDED + DECISIONS.length;

/** The fast task runs on every other tick, and `Sim.tick` is odd right after it. */
const sampleAt = (tick: number) => Math.floor((tick - 1) / 2);
const tickOf = (sample: number) => 2 * sample + 1;
const ticks = (seconds: number) => Math.round(seconds * 1000);

export class Recorder {
  /** Whether the firmware has ever said why. It may not export the table, or have one of another version. */
  explains = false;
  private readonly truths = new Float32Array(KEPT * TRUTHS.length);
  private readonly tables = new Uint8Array(KEPT * REASONS_BYTES);
  private readonly view = new DataView(this.tables.buffer);
  private newest = -1;
  /** The highest sample ever written: a rewind does not bring back what had been written over. */
  private written = -1;

  constructor(private readonly sim: Sim) {}

  /** For a new run. */
  reset(): void {
    this.newest = this.written = -1;
  }

  /** After every tick. */
  record(): void {
    const { sim } = this;
    if (sim.tick % 2 === 0) return;
    this.newest = sampleAt(sim.tick);
    this.written = Math.max(this.written, this.newest);
    const row = this.newest % KEPT;
    TRUTHS.forEach((channel, i) => (this.truths[row * TRUTHS.length + i] = sim.get(channel)));
    const table = sim.reasons();
    const start = row * REASONS_BYTES;
    if (!table) return void this.tables.fill(0, start, start + REASONS_BYTES);
    this.explains = true;
    this.tables.set(new Uint8Array(table.buffer, table.byteOffset, REASONS_BYTES), start);
  }

  /** After `Sim.restore`: forgets everything after that moment. */
  rewind(): void {
    this.newest = sampleAt(this.sim.tick);
  }

  /** The last sample up to this tick. Null if that was too long ago, or is yet to come. */
  at(tick: number): Instant | null {
    const sample = sampleAt(tick);
    if (sample < this.oldest || sample > this.newest) return null;
    const row = (sample % KEPT) * TRUTHS.length;
    return {
      tick: tickOf(sample),
      truth: named(TRUTHS, (i) => this.truths[row + i]),
      firmware: this.firmwareAt((sample % KEPT) * REASONS_BYTES),
    };
  }

  /** Lowest value of these channels between two times in seconds, or null if nothing is known of them. */
  lowest(channels: readonly Truth[], from: number, to: number): number | null {
    const columns = channels.map((channel) => TRUTHS.indexOf(channel));
    const [first, last] = this.between(ticks(from), ticks(to));
    let lowest = Infinity;
    for (let sample = first; sample <= last; sample++) {
      for (const column of columns) lowest = Math.min(lowest, this.truths[(sample % KEPT) * TRUTHS.length + column]);
    }
    return lowest === Infinity ? null : lowest;
  }

  /** Whether a rule of the firmware stepped in between two times in seconds. */
  acts(slots: readonly Decision[], from: number, to: number): boolean {
    const columns = slots.map((slot) => DECIDED + DECISIONS.indexOf(slot));
    const [first, last] = this.between(ticks(from), ticks(to));
    for (let sample = first; sample <= last; sample++) {
      for (const column of columns) if (ACTS[this.tables[(sample % KEPT) * REASONS_BYTES + column]]) return true;
    }
    return false;
  }

  /** What was decided from when on, up to `span` ms before and after this tick. Oldest first. */
  changes(slot: Decision, tick: number, span: number): { tick: number; why: ReasonName }[] {
    const stretches: { tick: number; why: ReasonName; samples: number }[] = [];
    const column = DECIDED + DECISIONS.indexOf(slot);
    const [first, last] = this.between(tick - span, tick + span);
    for (let sample = first; sample <= last; sample++) {
      const why = REASON[this.tables[(sample % KEPT) * REASONS_BYTES + column]];
      const current = stretches.at(-1);
      if (current?.why === why) current.samples++;
      else stretches.push({ tick: tickOf(sample), why, samples: 1 });
    }
    return stretches
      .filter(({ samples }) => samples >= SHORTEST)
      // With a short one gone, its two neighbours may be one and the same.
      .filter(({ why }, i, kept) => why !== kept[i - 1]?.why)
      .map(({ tick, why }) => ({ tick, why }));
  }

  private get oldest(): number {
    return Math.max(0, this.written - KEPT + 1);
  }

  /** First and last sample that are still known in this time. The last comes before the first if there are none. */
  private between(from: number, to: number): [first: number, last: number] {
    return [Math.max(this.oldest, sampleAt(from)), Math.min(this.newest, sampleAt(to))];
  }

  private firmwareAt(start: number): Instant["firmware"] {
    if (this.view.getUint32(start, true) !== REASONS_LAYOUT) return null;
    return {
      why: named(DECISIONS, (i) => REASON[this.tables[start + DECIDED + i]]),
      believed: named(BELIEFS, (i) => this.view.getFloat32(start + BELIEVED + 4 * i, true)),
    };
  }
}

const named = <Name extends string, Value>(names: readonly Name[], value: (index: number) => Value) =>
  Object.fromEntries(names.map((name, i) => [name, value(i)])) as Record<Name, Value>;
