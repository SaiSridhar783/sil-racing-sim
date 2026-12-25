// Where a car was when, and how it was doing there: the basis of the time gap and of all charts.

import type { Channel } from "../host/names.gen.ts";
import type { Sim } from "../host/sim.ts";
import { LOGGED, type Plot } from "./quantities.ts";

/** Metres of road for which the channels of the charts are kept: more than a chart shows and a rewind takes back. */
const KEPT = 2048;
const COLUMN = Object.fromEntries(LOGGED.map((channel, i) => [channel, i])) as Partial<Record<Channel, number>>;
const TORQUE = COLUMN.engine_torque!;

export class Trail {
  /** Metres since the start line, still counting up after a lap. On the pad: metres driven. */
  distance: number;
  /** One entry per metre, the first at `from`: clear of the grid slot, where a car creeps a little while it waits. */
  readonly from: number;
  private readonly times: number[] = [];
  private readonly speeds: number[] = [];
  private s: number;
  /** One row of LOGGED per metre; row 0 follows on the last one. */
  private readonly log = new Float32Array(LOGGED.length * KEPT);
  /** The highest metre ever logged: a rewind does not bring back what had been written over. */
  private written = -Infinity;
  /** Engine torque added up since the last metre. A dead cylinder makes it jump, so a single value says nothing. */
  private torque = { sum: 0, ticks: 0 };
  private row = 0;
  private readonly read = (channel: Channel) => this.log[this.row + COLUMN[channel]!];

  constructor(private readonly sim: Sim) {
    this.s = sim.get("s");
    const { length } = sim.track;
    this.distance = length === 0 ? 0 : this.s > length / 2 ? this.s - length : this.s;
    this.from = Math.ceil(this.distance) + 1;
  }

  /** After every tick. */
  record(): void {
    this.distance += this.moved();
    this.torque.sum += this.sim.get("engine_torque");
    this.torque.ticks++;
    while (this.distance >= this.from + this.times.length) {
      this.keep(this.from + this.times.length);
      this.times.push(this.sim.tick / 1000);
      this.speeds.push(this.sim.get("speed"));
    }
  }

  save() {
    return { distance: this.distance, s: this.s, metres: this.times.length, torque: { ...this.torque } };
  }

  /** Forgets everything after a moment saved earlier in the same run. */
  restore({ distance, s, metres, torque }: ReturnType<Trail["save"]>): void {
    this.distance = distance;
    this.s = s;
    this.torque = { ...torque };
    this.times.length = this.speeds.length = metres;
  }

  /** Seconds since the start when the car passed this point, or null where it has not been. */
  timeAt(distance: number): number | null {
    const metre = Math.floor(distance);
    const before = this.times[metre - this.from];
    if (before === undefined || distance > this.distance) return null;
    const after = this.times[metre + 1 - this.from];
    if (after !== undefined) return before + (after - before) * (distance - metre);
    if (this.distance === metre) return before;
    return before + ((this.sim.tick / 1000 - before) * (distance - metre)) / (this.distance - metre);
  }

  speedAt(distance: number): number | null {
    return this.speeds[Math.floor(distance) - this.from] ?? null;
  }

  /** What a chart shows for this place, or null where the car has not been, or was too long ago. */
  valueAt({ of }: Plot, distance: number): number | null {
    const metre = Math.floor(distance);
    if (metre < this.from || metre >= this.from + this.times.length || metre <= this.written - KEPT) return null;
    this.row = this.rowOf(metre);
    return of(this.read);
  }

  private rowOf(metre: number): number {
    return LOGGED.length * ((metre - this.from) % KEPT);
  }

  private keep(metre: number): void {
    const row = this.rowOf(metre);
    LOGGED.forEach((channel, i) => (this.log[row + i] = this.sim.get(channel)));
    // Several metres in one tick share its mean.
    if (this.torque.ticks > 0) this.log[row + TORQUE] = this.torque.sum / this.torque.ticks;
    this.torque = { sum: 0, ticks: 0 };
    this.written = Math.max(this.written, metre);
  }

  private moved(): number {
    const { length } = this.sim.track;
    if (length === 0) return this.sim.get("speed") / 1000;
    const step = this.sim.get("s") - this.s;
    this.s += step;
    return step - length * Math.round(step / length);
  }
}

/** Seconds the second trail is behind the first at the same place; negative when it is ahead. */
export function gapBetween(first: Trail, second: Trail, now: number): number | null {
  const ahead = first.distance >= second.distance;
  const passed = ahead ? first.timeAt(second.distance) : second.timeAt(first.distance);
  if (passed === null) return null;
  return ahead ? now - passed : passed - now;
}
