// Which parts of the whole car can be seen from where. Most of them hide behind others, and while the camera moves those are not
// drawn. The car is looked at once from every direction; a part counts as seen when it shows from any direction nearby, so it
// is there before its turn comes.

import { type PerspectiveCamera, type Sphere, Vector3 } from "three";
import type { Finder } from "./marks.ts";
import { directions } from "./material.ts";

const POSTS = 160;
/** Cosine of the angle up to which a direction counts as nearby. */
const NEARBY = Math.cos((28 * Math.PI) / 180);

export class Lookout {
  private posts = this.unmanned();
  /** Seen by chance in finished pictures, though not from any post. */
  private noticed = new Set<number>();
  private busy = false;

  constructor(private readonly finder: Finder) {}

  /** The parts are others now. */
  forget(): void {
    this.posts = this.unmanned();
    this.noticed = new Set();
  }

  /** Looks at the car from one more direction, the one nearest to the camera. */
  async look(camera: PerspectiveCamera, car: Sphere): Promise<void> {
    if (this.busy) return;
    const from = directionOf(camera.position, car);
    const next = this.posts.filter(({ seen }) => !seen).reduce<Post | null>((best, post) => (best && best.from.dot(from) > post.from.dot(from) ? best : post), null);
    if (!next) return;
    const lens = camera.clone();
    lens.aspect = 1;
    const distance = car.radius / Math.sin((lens.fov * Math.PI) / 360);
    Object.assign(lens, { near: distance - car.radius, far: distance + car.radius });
    lens.position.copy(car.center).addScaledVector(next.from, distance);
    lens.lookAt(car.center);
    next.seen = await this.find(lens);
  }

  /** Remembers what this camera sees. */
  async notice(camera: PerspectiveCamera): Promise<void> {
    if (this.busy) return;
    const { noticed } = this;
    for (const id of await this.find(camera.clone())) noticed.add(id);
  }

  /** Numbers of the parts to be drawn for a camera at this place, or null as long as not all of them are known. */
  seenFrom(place: Vector3, car: Sphere): Set<number> | null {
    const from = directionOf(place, car);
    const seen = new Set(this.noticed);
    for (const post of this.posts) {
      if (post.from.dot(from) < NEARBY) continue;
      if (!post.seen) return null;
      for (const id of post.seen) seen.add(id);
    }
    return seen;
  }

  private async find(lens: PerspectiveCamera): Promise<Set<number>> {
    this.busy = true;
    lens.layers.enableAll();
    lens.updateProjectionMatrix();
    lens.updateMatrixWorld();
    return this.finder.seen(lens).finally(() => (this.busy = false));
  }

  private unmanned(): Post[] {
    return directions(POSTS).map((from) => ({ from, seen: null }));
  }
}

interface Post {
  from: Vector3;
  seen: Set<number> | null;
}

const directionOf = (place: Vector3, { center }: Sphere) => new Vector3().subVectors(place, center).normalize();
