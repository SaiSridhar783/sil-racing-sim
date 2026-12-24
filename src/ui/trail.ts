// Where a car was when: the basis of the time gap and of both charts.

import type { Sim } from "../host/sim.ts";

export class Trail {
  /** Metres since the start line, still counting up after a lap. On the pad: metres driven. */
  distance: number;
  /** One entry per metre, the first at `from`: clear of the grid slot, where a car creeps a little while it waits. */
  readonly from: number;
  private readonly times: number[] = [];
  private readonly speeds: number[] = [];
  private s: number;

  constructor(private readonly sim: Sim) {
    this.s = sim.get("s");
    const { length } = sim.track;
    this.distance = length === 0 ? 0 : this.s > length / 2 ? this.s - length : this.s;
    this.from = Math.ceil(this.distance) + 1;
  }

  /** After every tick. */
  record(): void {
    this.distance += this.moved();
    while (this.distance >= this.from + this.times.length) {
      this.times.push(this.sim.tick / 1000);
      this.speeds.push(this.sim.get("speed"));
    }
  }

  save() {
    return { distance: this.distance, s: this.s, metres: this.times.length };
  }

  /** Forgets everything after a moment saved earlier in the same run. */
  restore({ distance, s, metres }: ReturnType<Trail["save"]>): void {
    this.distance = distance;
    this.s = s;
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
