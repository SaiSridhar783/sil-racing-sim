import { afterEach, describe, expect, test } from "bun:test";
import { openBuild } from "../host/firmware.ts";
import type { Channel, Param, TrackField } from "../host/names.gen.ts";
import { Sim } from "../host/sim.ts";
import { byHand, driveAgain, fromLink, pack, ROLLING, tapeOf, toLink, unpack } from "../host/tape.ts";
import { Driving } from "./driving.ts";

const FRAME = 0.016;
const LOCK = 0.42;

/** Stands in for `window`. */
class Page extends EventTarget {
  typing = false;
  key(type: "keydown" | "keyup", code: string, more: Partial<KeyboardEvent> = {}): Event {
    const event = Object.assign(new Event(type, { cancelable: true }), { code, ...more });
    this.dispatchEvent(event);
    return event;
  }
  closest() {
    return this.typing ? this : null;
  }
}

/** Channels a test has chosen, and what was written to the parameters. */
function parked(channels: Partial<Record<Channel, number>> = {}) {
  const written: Partial<Record<Param, number>> = {};
  return { written, get: (c: Channel) => channels[c] ?? 0, set: (p: Param, value: number) => void (written[p] = value) };
}

function atTheWheel(channels: Partial<Record<Channel, number>> = {}) {
  const page = new Page();
  const driving = new Driving(page);
  const car = parked(channels);
  const frames = (count: number) => {
    for (let i = 0; i < count; i++) driving.apply(car, FRAME);
    return car.written;
  };
  return { page, driving, car, frames };
}

describe("keyboard", () => {
  test("leaves the car alone until a driving key is touched", () => {
    const { page, driving, frames } = atTheWheel();
    page.key("keydown", "KeyC");
    page.key("keydown", "KeyR");
    page.key("keydown", "KeyW", { ctrlKey: true });
    expect(frames(5)).toEqual({});
    expect(driving.engaged).toBe(false);
  });

  test("ramps the pedals in 0.10 and 0.12 s", () => {
    const { page, frames } = atTheWheel();
    page.key("keydown", "ArrowUp");
    expect(frames(3).in_throttle).toBeCloseTo(0.48);
    expect(frames(4).in_throttle).toBe(1);
    page.key("keyup", "ArrowUp");
    page.key("keydown", "KeyS");
    expect(frames(3).in_brake).toBeCloseTo(0.4);
    expect(frames(5)).toMatchObject({ in_brake: 1, in_throttle: 0 });
  });

  test("steers to the limit of the speed, slower when fast, and back faster than out", () => {
    const { page, frames } = atTheWheel({ speed: 70, vx: 70 });
    page.key("keydown", "ArrowLeft");
    const limit = (0.045 + 39.7 / 4900) / LOCK;
    expect(frames(10).in_steer).toBeCloseTo(0.28 * limit);
    expect(frames(60).in_steer).toBeCloseTo(limit);
    page.key("keydown", "ArrowRight");
    page.key("keyup", "ArrowLeft");
    expect(frames(5).in_steer).toBeCloseTo(0.44 * limit);
  });

  test("adds opposite lock when the front axle drifts", () => {
    const { page, frames } = atTheWheel({ speed: 30, vx: 30 * Math.cos(0.2), vy: 30 * Math.sin(0.2) });
    page.key("keydown", "ArrowUp");
    expect(frames(1).in_steer).toBeCloseTo((2 * 0.17) / LOCK);
  });

  test("changes gear by itself until a paddle is pulled", () => {
    const { page, frames } = atTheWheel();
    page.key("keydown", "ArrowUp");
    expect(frames(1)).not.toHaveProperty("in_up");
    page.key("keydown", "KeyE");
    page.key("keyup", "KeyE"); // Shorter than a frame.
    expect(frames(1)).toMatchObject({ in_up: 1, in_down: 0 });
    expect(frames(1)).toMatchObject({ in_up: 0, in_down: 0 });
  });

  test("recovers once per press", () => {
    const { page, frames } = atTheWheel();
    page.key("keydown", "ArrowUp");
    page.key("keydown", "KeyR");
    expect(frames(2).in_recover).toBe(1);
    page.key("keyup", "KeyR");
    expect(frames(1).in_recover).toBe(0);
  });

  test("ignores typing, also when the focus leaves the field with the key still down", () => {
    const { page, driving, frames } = atTheWheel();
    page.typing = true;
    expect(page.key("keydown", "KeyW").defaultPrevented).toBe(false);
    page.typing = false;
    page.key("keydown", "KeyW", { repeat: true });
    expect(driving.engaged).toBe(false);
    expect(frames(1)).toEqual({});
  });

  test("lets go of every key when the window loses the focus", () => {
    const { page, frames } = atTheWheel();
    page.key("keydown", "ArrowUp");
    frames(10);
    page.dispatchEvent(new Event("blur"));
    page.key("keydown", "ArrowUp", { repeat: true });
    expect(frames(10).in_throttle).toBe(0);
  });
});

describe("hand-over", () => {
  test("starts from where the driver model has wheel and pedals", () => {
    const { page, frames } = atTheWheel({ speed: 40, vx: 40, steer: 0.03, throttle: 1 });
    page.key("keydown", "ArrowLeft");
    expect(frames(1).in_throttle).toBeCloseTo(0.84);
    expect(frames(0).in_steer).toBeCloseTo(0.03 / LOCK, 1);
  });

  test("gives everything back, and a key still down does not take it again", () => {
    const { page, driving, car, frames } = atTheWheel();
    page.key("keydown", "ArrowUp");
    page.key("keydown", "KeyE");
    frames(5);
    driving.release(car);
    page.key("keydown", "ArrowUp", { repeat: true });
    expect(frames(5)).toEqual({
      in_steer: NaN, in_throttle: NaN, in_brake: NaN, in_up: NaN, in_down: NaN, in_recover: 0,
    });
  });
});

describe("gamepad", () => {
  const plugIn = (axis: number, buttons: Record<number, number>) => {
    const all = Array.from({ length: 17 }, (_, i) => ({ value: buttons[i] ?? 0, pressed: (buttons[i] ?? 0) > 0.5 }));
    Object.assign(navigator, { getGamepads: () => [null, { mapping: "standard", axes: [axis, 0, 0, 0], buttons: all }] });
  };
  afterEach(() => void Object.assign(navigator, { getGamepads: () => [] }));

  test("drives with the squared stick, the triggers and the shoulder buttons", () => {
    const { driving, frames } = atTheWheel({ speed: 5 });
    plugIn(0.1, {});
    expect(frames(1)).toEqual({});
    plugIn(-0.5, { 7: 0.75, 5: 1 });
    expect(frames(1)).toMatchObject({ in_throttle: 0.75, in_brake: 0, in_up: 1, in_down: 0 });
    expect(frames(1).in_steer).toBeCloseTo(0.25);
    expect(driving.engaged).toBe(true);
  });

  test("does not take the car straight back when it is released with the trigger down", () => {
    const { driving, car, frames } = atTheWheel();
    plugIn(0, { 7: 1 });
    frames(1);
    driving.release(car);
    frames(1);
    expect(driving.engaged).toBe(false);
    plugIn(0, {});
    frames(1);
    plugIn(0, { 7: 1 });
    frames(1);
    expect(driving.engaged).toBe(true);
  });

  test("gives way to a key while it lies untouched", () => {
    const { page, frames } = atTheWheel();
    plugIn(0, { 7: 1 });
    frames(1);
    plugIn(0, {});
    page.key("keydown", "ArrowDown");
    expect(frames(8).in_brake).toBe(1);
  });
});

/** Someone with two arrow keys who sees the car 0.17 s late and changes their mind about 16 times a second. */
class Player {
  private readonly page = new Page();
  private readonly driving = new Driving(this.page);
  private readonly down = new Set<string>();
  private readonly seen: { x: number; y: number; course: number; speed: number; sideways: number }[] = [];
  private readonly speeds: Float64Array;
  private frames = 0;

  constructor(
    private readonly car: Pick<Sim, "get" | "set">,
    private readonly length: number,
    private readonly columns: Record<"x" | "y" | "heading" | "line_n" | "line_v", Float64Array>,
    /** Share of the racing line's speed. */
    pace: number,
  ) {
    const speeds = this.columns.line_v.map((v) => v * pace);
    const nodes = speeds.length;
    const gain = 2 * (length / nodes);
    // Twice round, because the lap has no beginning. Leaves room to brake at 8 m/s² and to pull away at 5.
    for (let i = 2 * nodes; i > 0; i--) speeds[(i - 1) % nodes] = Math.min(speeds[(i - 1) % nodes], Math.sqrt(speeds[i % nodes] ** 2 + 8 * gain));
    for (let i = 1; i <= 2 * nodes; i++) speeds[i % nodes] = Math.min(speeds[i % nodes], Math.sqrt(speeds[(i - 1) % nodes] ** 2 + 5 * gain));
    this.speeds = speeds;
  }

  frame(): void {
    const [x, y, yaw, vx, vy, speed, turning] = (["x", "y", "yaw", "vx", "vy", "speed", "yaw_rate"] as const).map((c) => this.car.get(c));
    this.seen.push({ x, y, course: yaw + Math.atan2(vy, Math.max(1, vx)), speed, sideways: turning * speed });
    if (this.seen.length > 11) this.seen.shift();
    if (this.frames++ % 4 === 0) this.decide();
    this.driving.apply(this.car, FRAME);
  }

  private road(field: Extract<TrackField, keyof typeof this.columns>, ahead: number): number {
    return this.columns[field][this.node(ahead)];
  }

  private node(ahead: number): number {
    const nodes = this.columns.x.length;
    return (Math.round(((this.car.get("s") + ahead) / this.length) * nodes) + nodes) % nodes;
  }

  private decide(): void {
    const { x, y, course, speed, sideways } = this.seen[0];
    const ahead = 6 + 0.5 * speed;
    const [heading, offset] = [this.road("heading", ahead), this.road("line_n", ahead)];
    const dx = this.road("x", ahead) - offset * Math.sin(heading) - x;
    const dy = this.road("y", ahead) + offset * Math.cos(heading) - y;
    const needed = ((2 * Math.sin(Math.atan2(dy, dx) - course)) / Math.hypot(dx, dy)) * speed ** 2;
    // Players feel how far they have already turned, which spares them the 0.17 s.
    const turned = (this.car.get("steer") / Math.min(LOCK, 0.045 + 39.7 / speed ** 2)) * (14.5 + 0.0016 * speed ** 2);
    const missing = needed - 0.5 * sideways - 0.8 * turned;
    const steering = this.down.has("ArrowLeft") || this.down.has("ArrowRight");
    const turn = Math.abs(missing) > (steering ? 1 : 2) ? Math.sign(missing) : 0;
    const over = speed - this.speeds[this.node(0.3 * speed)];
    this.hold("ArrowLeft", turn > 0);
    this.hold("ArrowRight", turn < 0);
    this.hold("ArrowUp", over < 0);
    this.hold("ArrowDown", over > 1);
  }

  private hold(code: string, wanted: boolean): void {
    if (wanted === this.down.has(code)) return;
    this.page.key(wanted ? "keydown" : "keyup", code);
    if (wanted) this.down.add(code);
    else this.down.delete(code);
  }
}

const build = async (name: string) => openBuild(name, await Bun.file(new URL(`../../builds/${name}.wasm`, import.meta.url)).arrayBuffer());
const [rig, ecu] = [await build("rig"), await build("ecu")];

/**
 * The real car after one lap from a rolling start, or null if it spins, stops or takes far too long. `width` is how much of the
 * way to the racing line the player uses: all of it, and the car runs wide out of the corners.
 */
async function lap(dial: number, pace: number, width = 1): Promise<Sim | null> {
  const sim = await Sim.create({ rig, ecu, params: { ...ROLLING, dial_tc: dial, dial_abs: dial } });
  const { track } = sim;
  const [x, y, heading, line_n, line_v] = (["x", "y", "heading", "line_n", "line_v"] as const).map((field) => track.column(field));
  const player = new Player(sim, track.length, { x, y, heading, line_n: line_n.map((n) => n * width), line_v }, pace);
  while (sim.get("last_lap") === 0) {
    player.frame();
    sim.step(FRAME * 1000);
    const spun = Math.abs(sim.get("beta")) > 0.7;
    if (spun || sim.get("speed") < 1 || sim.tick > 200_000) return null;
  }
  return sim;
}

describe("a player with two arrow keys on the real car", () => {
  for (const pace of [0.7, 0.8]) {
    test(`laps the circuit with the electronics on at ${pace} of the racing speed`, async () => {
      expect((await lap(5, pace))?.get("last_lap")).toBeLessThan(125);
    }, 30_000);
    test(`spins with the electronics off at ${pace} of the racing speed`, async () => {
      expect(await lap(0, pace)).toBeNull();
    }, 30_000);
  }

  test("drives a lap that fits a link and comes out the same when it is driven again", async () => {
    const tape = tapeOf((await lap(5, 0.8, 0.8))!, ecu, { rewinds: 0, slow: false });
    const bytes = await pack(tape);
    const link = toLink("", bytes);
    console.log(`${tape.time.toFixed(3)} s, ${tape.writes.length} values, ${bytes.length} bytes, link ${link.length} characters`);
    expect(link.length).toBeLessThanOrEqual(6000);
    const received = await unpack(fromLink(link));
    expect(byHand(received)).toBe(true);
    expect(await driveAgain(received, rig, ecu)).toEqual({ time: tape.time, clean: true, same: true });
  }, 30_000);
});
