// The last seconds of a run, so that the visitor can go back and take a corner again.

import type { Sim } from "../host/sim.ts";
import type { Trail } from "./trail.ts";

/** Simulated ms between two saved moments. */
const EVERY = 1000;
const KEPT = 10_000;

interface Racer {
  sim: Sim;
  trail: Trail;
}

const save = (cars: readonly Racer[]) => ({
  tick: cars[0].sim.tick,
  cars: cars.map(({ sim, trail }) => ({ sim: sim.save(), trail: trail.save() })),
});

/** Of one run: a restarted car or another firmware needs a new history. */
export class History {
  /** Oldest first. */
  private moments: ReturnType<typeof save>[];

  constructor(private readonly cars: readonly Racer[]) {
    this.moments = [save(cars)];
  }

  /** After every tick. */
  record(): void {
    const { tick } = this.cars[0].sim;
    if (tick % EVERY !== 0) return;
    this.moments = [...this.moments.filter((moment) => moment.tick >= tick - KEPT), save(this.cars)];
  }

  /** Puts all cars back by this many seconds or a little more, or as far as the history goes. */
  rewind(seconds: number): void {
    const wanted = this.cars[0].sim.tick - seconds * 1000;
    const moment = this.moments.findLast(({ tick }) => tick <= wanted) ?? this.moments[0];
    this.moments = this.moments.filter(({ tick }) => tick <= moment.tick);
    this.cars.forEach(({ sim, trail }, i) => {
      sim.restore(moment.cars[i].sim);
      trail.restore(moment.cars[i].trail);
    });
  }
}
