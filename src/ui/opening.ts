// The first half minute: which camera, which words, how fast time runs. A pure function of the race clock and
// the two cars, so it can be retimed to a different car by editing the tables below and nothing else.

import type { Sim } from "../host/sim.ts";
import { offset, type Place } from "./circuit.ts";
import type { Shot } from "./stage.ts";

/** Seconds on the race clock at which each shot ends. */
const ENDS = { grid: 2, launch: 4.6, chase: 10.5, braking: 11.8, helicopter: 15.7, trackside: 30 };
/** Start lamps come on one by one and go out when the drivers release the launch button. */
const LAMPS = { count: 5, every: 0.4, out: 2 };
/** When the first wheel locks, time slows down and the camera is beside the cars, where it shows which wheels still turn. */
const LOCK_UP = { pace: 0.35, seconds: 1 };

/** Height of the centre of gravity, which the position channels follow. */
const CENTRE_OF_GRAVITY = 0.46;

export interface Direction {
  /** Null leaves the picture to the stage's own trackside cameras on car A. */
  shot: Shot | null;
  /** True while the camera stands still beside the road. */
  trackside: boolean;
  caption: string;
  /** Start lamps lit, or null when they are not shown. */
  lamps: number | null;
  tags: boolean;
  /** Timing tower, map, dash and controls. */
  overlay: boolean;
  pace: number;
}

export interface Situation {
  /** Seconds since power-up. */
  time: number;
  /** When the first wheel locked before the corner, or null. */
  lockedAt: number | null;
  cars: readonly Pick<Sim, "get">[];
}

type Moment = Omit<Direction, "lamps" | "pace">;

const degrees = (radians: number) => (radians * 180) / Math.PI;

/** Field of view that fits `width` metres seen from `distance` metres. */
const viewFor = (width: number, distance: number) => degrees(2 * Math.atan(width / 2 / distance));

const placeOf = (car: Pick<Sim, "get">): Place => ({
  x: car.get("x"),
  y: car.get("y"),
  z: car.get("z") - CENTRE_OF_GRAVITY,
  heading: car.get("yaw"),
});

const between = (a: Place, b: Place): Place => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
  z: (a.z + b.z) / 2,
  heading: a.heading,
});

export class Opening {
  /** What to show, or null once the opening is over. */
  at(situation: Situation): Direction | null {
    const { time, lockedAt } = situation;
    if (time >= ENDS.trackside) return null;
    const slow = lockedAt !== null && time >= lockedAt && time < lockedAt + LOCK_UP.seconds;
    return {
      ...this.moment(situation),
      lamps: time < LAMPS.out ? Math.min(LAMPS.count, 1 + Math.floor(time / LAMPS.every)) : null,
      pace: slow ? LOCK_UP.pace : 1,
    };
  }

  /** The lock-up that slows time down is the one before the corner, not a wheel that hops off the grid. */
  watchesForLock(time: number): boolean {
    return time >= ENDS.chase && time < ENDS.braking;
  }

  private moment({ time, cars }: Situation): Moment {
    const [a, b] = cars.map(placeOf);
    const pair = between(a, b);
    const metresApart = Math.hypot(a.x - b.x, a.y - b.y);
    const target = offset(pair, 0, 0, 0.62);

    if (time < ENDS.grid) {
      return {
        shot: { position: offset(a, 8, -5.8, 0.95), target: offset(a, -2.2, -1.2, 0.75), view: 52 },
        trackside: true, caption: "Same car. Same driver, both pedals flat.", tags: false, overlay: false,
      };
    }
    if (time < ENDS.launch) {
      return {
        shot: { position: offset(pair, 1, -12.5, 1.2), target: offset(pair, 0, 0, 1.5), view: viewFor(metresApart + 8, 12.5) },
        trackside: false, caption: "Blue: electronics on. Orange: electronics off.", tags: true, overlay: false,
      };
    }
    if (time < ENDS.chase) {
      return {
        shot: { position: offset(b, -8, 0.8, 2.4), target: offset(pair, 2, 0, 0.85), view: 60 },
        trackside: false, caption: `Towards turn 1 at ${Math.round(cars[0].get("speed") * 3.6)} km/h`, tags: false, overlay: false,
      };
    }
    if (time < ENDS.braking) {
      return {
        shot: { position: offset(pair, 0.5, -10, 0.8), target: offset(pair, 0, 0, 1.2), view: viewFor(metresApart + 7.5, 10) },
        trackside: false, caption: "Brakes flat out, both cars.", tags: true, overlay: false,
      };
    }
    if (time < ENDS.helicopter) {
      // One car runs wide while the other drives on; climbing with the distance keeps both in the picture.
      const height = Math.max(1, metresApart / 13);
      return {
        shot: { position: offset(pair, -24 * height, -9 * height, 15 * height), target, view: 46 },
        trackside: false, caption: "Only the firmware differs.", tags: true, overlay: false,
      };
    }
    return { shot: null, trackside: true, caption: "", tags: true, overlay: true };
  }
}
