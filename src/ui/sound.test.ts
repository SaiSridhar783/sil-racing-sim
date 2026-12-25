import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Channel } from "../host/names.gen.ts";
import { EngineStand, Sound } from "./sound.ts";
import { ENGINES, type EngineSpec } from "./teardown/engines.ts";
import { voiceOf, type Harmonics } from "./voice.ts";

// The other checks run at the same time.
setDefaultTimeout(30_000);

// bun has no Web Audio. These stand-ins do what its specification says, as far as sound.ts needs it, so what comes out can be measured.
const RATE = 24000;
const BLOCK = 128;

function add(to: Float32Array, more: Float32Array) {
  for (let i = 0; i < BLOCK; i++) to[i] += more[i];
}

/** The value of a table at a place between two entries. */
function between(table: Float32Array, place: number): number {
  const low = Math.floor(place);
  return table[low] + (table[Math.ceil(place)] - table[low]) * (place - low);
}

class Context {
  currentTime = 0;
  readonly sampleRate = RATE;
  readonly destination = new Node(this);
  readonly sources: Source[] = [];

  /** The next `seconds`, with `frame` called 50 times a second as the page would. */
  play(seconds: number, frame: () => void = () => {}): Float32Array {
    const blocks = Math.ceil((seconds * RATE) / BLOCK);
    const heard = new Float32Array(blocks * BLOCK);
    for (let i = 0; i < blocks; i++) {
      if (i % 4 === 0) frame();
      heard.set(this.destination.output(), i * BLOCK);
      this.currentTime += BLOCK / RATE;
      for (const source of [...this.sources]) source.endIfDue(this.currentTime);
    }
    return heard;
  }
}

class Param {
  readonly targets: number[] = [];
  readonly inputs = new Set<Node>();
  private events: { value: number; start: number; constant: number }[] = [];
  constructor(private value: number) {}

  setTargetAtTime(value: number, start: number, constant: number) {
    this.targets.push(value);
    this.events.push({ value, start, constant });
    this.events.sort((a, b) => a.start - b.start);
  }

  cancelScheduledValues(from: number) {
    this.events = this.events.filter(({ start }) => start < from);
  }

  /** The value at each sample of the block that begins at `time`. */
  over(time: number): Float32Array {
    const values = new Float32Array(BLOCK).fill(this.value);
    for (let i = 0; i < BLOCK && this.events.length > 0; i++) {
      while (this.events[1]?.start <= time + i / RATE) this.events.shift();
      const { value, start, constant } = this.events[0];
      if (start <= time + i / RATE) this.value += (value - this.value) * (1 - Math.exp(-1 / RATE / constant));
      values[i] = this.value;
    }
    for (const input of this.inputs) add(values, input.output());
    return values;
  }
}

let nodes: Node[] = [];
class Node {
  readonly inputs = new Set<Node>();
  private readonly targets = new Set<Node | Param>();
  private block: Float32Array = new Float32Array(BLOCK);
  private at = -1;
  constructor(readonly context: Context) {
    nodes.push(this);
  }
  connect<T extends Node | Param>(target: T): T {
    target.inputs.add(this);
    this.targets.add(target);
    return target;
  }
  disconnect(only?: Node) {
    for (const target of only ? [only] : this.targets) {
      target.inputs.delete(this);
      this.targets.delete(target);
    }
  }
  output(): Float32Array {
    const { currentTime } = this.context;
    if (this.at !== currentTime) {
      this.at = currentTime;
      this.block = this.process(currentTime);
    }
    return this.block;
  }
  protected process(_time: number): Float32Array {
    const sum = new Float32Array(BLOCK);
    for (const input of this.inputs) add(sum, input.output());
    return sum;
  }
}

class Gain extends Node {
  readonly gain: Param;
  constructor(context: Context, { gain = 1 } = {}) {
    super(context);
    this.gain = new Param(gain);
  }
  protected override process(time: number) {
    const gain = this.gain.over(time);
    return super.process(time).map((x, i) => x * gain[i]);
  }
}

class Source extends Node {
  onended = () => {};
  private from = Infinity;
  private to = Infinity;
  constructor(context: Context) {
    super(context);
    context.sources.push(this);
  }
  start(from = 0) {
    this.from = from;
  }
  stop(to: number) {
    this.to = to;
  }
  endIfDue(time: number) {
    if (time < this.to) return;
    this.context.sources.splice(this.context.sources.indexOf(this), 1);
    this.onended();
  }
  sounds(time: number) {
    return time + 1e-9 >= this.from && time < this.to;
  }
}

class Constant extends Source {
  readonly offset: Param;
  constructor(context: Context, { offset = 1 } = {}) {
    super(context);
    this.offset = new Param(offset);
  }
  protected override process(time: number) {
    const values = this.offset.over(time);
    return values.map((x, i) => (this.sounds(time + i / RATE) ? x : 0));
  }
}

const SINE = Float32Array.from({ length: 2048 }, (_, i) => Math.sin((2 * Math.PI * i) / 2048));

class Wave {
  readonly table = new Float32Array(SINE.length + 1);
  constructor(_: Context, { real, imag, disableNormalization }: Partial<Harmonics> & { disableNormalization?: boolean }) {
    const size = (real ?? imag)!.length;
    for (let n = 1; n < size; n++) {
      const [cosine, sine] = [real?.[n] ?? 0, imag?.[n] ?? 0];
      for (let i = 0; i < this.table.length; i++) {
        this.table[i] += cosine * SINE[(n * i + SINE.length / 4) % SINE.length] + sine * SINE[(n * i) % SINE.length];
      }
    }
    const peak = this.table.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
    if (!disableNormalization) this.table = this.table.map((x) => x / peak);
  }
}

class Oscillator extends Source {
  readonly frequency: Param;
  private readonly wave: Wave;
  private phase = 0;
  constructor(context: Context, { frequency = 440, periodicWave = new Wave(context, { imag: Float32Array.of(0, 1) }) } = {}) {
    super(context);
    this.frequency = new Param(frequency);
    this.wave = periodicWave;
  }
  protected override process(time: number) {
    const { table } = this.wave;
    return this.frequency.over(time).map((hertz, i) => {
      if (!this.sounds(time + i / RATE)) return 0;
      this.phase = (this.phase + hertz / RATE) % 1;
      return between(table, this.phase * (table.length - 1));
    });
  }
}

class Buffer {
  private readonly samples: Float32Array;
  constructor({ length }: { length: number }) {
    this.samples = new Float32Array(length);
  }
  getChannelData() {
    return this.samples;
  }
}

class Playback extends Source {
  private place = 0;
  constructor(context: Context, private readonly options: { buffer: Pick<Buffer, "getChannelData"> }) {
    super(context);
  }
  protected override process() {
    const samples = this.options.buffer.getChannelData();
    return new Float32Array(BLOCK).map(() => samples[this.place++ % samples.length]);
  }
}

class Shaper extends Node {
  constructor(context: Context, private readonly options: { curve: Float32Array }) {
    super(context);
  }
  protected override process(time: number) {
    const { curve } = this.options;
    return super.process(time).map((x) => between(curve, Math.min(1, Math.max(0, (x + 1) / 2)) * (curve.length - 1)));
  }
}

class Biquad extends Node {
  readonly frequency: Param;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;
  constructor(context: Context, private readonly options: { type: BiquadFilterType; frequency: number; Q?: number; gain?: number }) {
    super(context);
    this.frequency = new Param(options.frequency);
  }
  protected override process(time: number) {
    const { type, Q = 1, gain = 0 } = this.options;
    const w = (2 * Math.PI * Math.min(this.frequency.over(time)[0], RATE / 2)) / RATE;
    const cos = Math.cos(w);
    const alpha = Math.sin(w) / 2 / (type === "lowpass" || type === "highpass" ? 10 ** (Q / 20) : Q);
    const a = 10 ** (gain / 40);
    const [b0, b1, b2, a0, a2] = {
      lowpass: [(1 - cos) / 2, 1 - cos, (1 - cos) / 2, 1 + alpha, 1 - alpha],
      highpass: [(1 + cos) / 2, -1 - cos, (1 + cos) / 2, 1 + alpha, 1 - alpha],
      bandpass: [alpha, 0, -alpha, 1 + alpha, 1 - alpha],
      peaking: [1 + alpha * a, -2 * cos, 1 - alpha * a, 1 + alpha / a, 1 - alpha / a],
    }[type as "lowpass" | "highpass" | "bandpass" | "peaking"];
    return super.process(time).map((x) => {
      const y = (b0 * x + b1 * this.x1 + b2 * this.x2 + 2 * cos * this.y1 - a2 * this.y2) / a0;
      this.x2 = this.x1;
      this.x1 = x;
      this.y2 = this.y1;
      this.y1 = y;
      return y;
    });
  }
}

const standIns = {
  GainNode: Gain, BiquadFilterNode: Biquad, WaveShaperNode: Shaper, AudioBufferSourceNode: Playback, OscillatorNode: Oscillator,
  ConstantSourceNode: Constant, PeriodicWave: Wave, AudioBuffer: Buffer,
};
const before = Object.keys(standIns).map((name) => [name, Reflect.get(globalThis, name)] as const);
Object.assign(globalThis, standIns);
afterAll(() => void Object.assign(globalThis, Object.fromEntries(before)));

const near = { distance: 5, opening: 0 };
type Channels = Partial<Record<Channel, number>>;
const car = (channels: Channels) => ({ get: (c: Channel) => channels[c] ?? 0 });
const fullThrottle = { rpm: 6000, plate: 1, gear: 3, speed: 50, vx: 50 };
const lifted = { rpm: 6000, plate: 0, gear: 3 };
const engine = (id: string) => ENGINES.find((spec) => spec.id === id)!;

/** A page with cars that have these engines, and a way to let it run. */
async function page(...fitted: EngineSpec[]) {
  nodes = [];
  const context = new Context();
  const sound = new Sound();
  fitted.forEach((spec, i) => sound.fit(i as 0 | 1, spec));
  await sound.start(context as unknown as BaseAudioContext);
  const drive = (seconds: number, ...cars: Channels[]) =>
    context.play(seconds, () => sound.update(cars.map(car), 0, cars.map(() => near), false));
  return { context, sound, drive };
}

const peak = (samples: Float32Array) => samples.reduce((most, x) => Math.max(most, Math.abs(x)), 0);
const power = (samples: Float32Array) => samples.reduce((sum, x) => sum + x * x, 0) / samples.length;

/** Amplitude of one frequency. */
function amplitude(samples: Float32Array, hertz: number): number {
  let [re, im] = [0, 0];
  samples.forEach((x, i) => {
    const faded = x * (1 - Math.cos((2 * Math.PI * i) / samples.length));
    re += faded * Math.cos((2 * Math.PI * hertz * i) / RATE);
    im += faded * Math.sin((2 * Math.PI * hertz * i) / RATE);
  });
  return (2 * Math.hypot(re, im)) / samples.length;
}

/** Loudness by ITU-R BS.1770: treble counts a little more, the deepest bass less. In decibels. */
function loudness(samples: Float32Array): number {
  const context = new Context();
  const source = new Playback(context, { buffer: { getChannelData: () => samples } });
  const treble = new Biquad(context, { type: "highpass", frequency: 1682, Q: -3 });
  const rest = new Biquad(context, { type: "highpass", frequency: 38, Q: -6 });
  const more = new Gain(context, { gain: 0.585 });
  source.connect(rest).connect(context.destination);
  rest.connect(treble).connect(more).connect(context.destination);
  return 10 * Math.log10(power(context.play(samples.length / RATE)));
}

const size = ({ real, imag }: Harmonics, order: number) => Math.hypot(real[2 * order], imag[2 * order]);
const HALF_ORDERS = Array.from({ length: 24 }, (_, i) => (i + 1) / 2);
const strongest = (wave: Harmonics) => HALF_ORDERS.reduce((best, order) => (size(wave, order) > size(wave, best) ? order : best));

/** Every engine at the same revs with the throttle wide open, once it has settled. */
const steady = new Map<string, Float32Array>();
beforeAll(async () => {
  for (const spec of ENGINES) {
    const { drive } = await page(spec);
    drive(0.5, fullThrottle);
    steady.set(spec.id, drive(0.4, fullThrottle));
  }
});

test("creates every node at the start", async () => {
  const { drive } = await page(engine("v6"), engine("v10"));
  const count = nodes.length;
  for (const gear of [3, 0, 4]) drive(0.05, { ...fullThrottle, gear, ign_cut: 1 }, lifted);
  expect(nodes.length).toBe(count);
});

test("one cycle of the engine is two turns, and a passing car drops in pitch", async () => {
  const { sound } = await page();
  const pitches = () => nodes.filter((node) => node instanceof Constant).map((node) => node.offset.targets.at(-1));
  sound.update([car(fullThrottle)], 0, [near], false);
  expect(pitches()).toContain(50);
  sound.update([car(fullThrottle)], 0, [{ distance: 5, opening: 343 / 9 }], true);
  expect(pitches()).toContain(45);
});

test("only an upshift under power cracks", async () => {
  const { sound } = await page();
  const shift = (channels: Channels) => {
    sound.update([car(fullThrottle)], 0, [near], false);
    sound.update([car({ ...fullThrottle, gear: 0, ...channels })], 0, [near], false);
    // How often an engine has been turned down for a gear change.
    return nodes.filter((node) => node instanceof Gain && node.gain.targets.includes(0.05)).length;
  };
  expect(shift({ plate: 0.4 })).toBe(0);
  expect(shift({ ign_cut: 1, brake: 1 })).toBe(0);
  expect(shift({ ign_cut: 1 })).toBe(1);
});

test("mutes, and falls silent when the page stops drawing", async () => {
  const { context, sound, drive } = await page();
  expect(peak(drive(0.3, fullThrottle))).toBeGreaterThan(0.1);
  context.play(0.6);
  expect(peak(context.play(0.1))).toBeLessThan(0.001);
  sound.muted = true;
  expect(peak(drive(0.2, fullThrottle))).toBeLessThan(0.001);
});

test("every engine is strongest at its firing order", () => {
  for (const spec of ENGINES) {
    const { onLoad, overrun } = voiceOf(spec);
    for (const wave of [...onLoad, ...overrun]) expect(strongest(wave)).toBe(spec.firing.length / 2);
    // It is the same in what comes out at the end: 6000 rev/min are 100 turns per second.
    const heard = HALF_ORDERS.map((order) => amplitude(steady.get(spec.id)!, order * 100));
    expect(HALF_ORDERS[heard.indexOf(Math.max(...heard))]).toBe(spec.firing.length / 2);
  }
});

test("the crankshaft can be heard", () => {
  const shares = (id: string, order: number) => voiceOf(engine(id)).onLoad.map((wave) => size(wave, order) / size(wave, strongest(wave)));
  const least = (id: string, order: number) => Math.min(...shares(id, order));
  const most = (id: string, order: number) => Math.max(...shares(id, order));
  // Each bank of the cross-plane V8 fires after 90, 180 and 270 degrees.
  for (const order of [1.5, 2.5]) expect(least("v8", order)).toBeGreaterThan(0.2);
  // The V10 fires after 90 and 54 degrees in turn, five times in two turns.
  expect(least("v10", 2.5)).toBeGreaterThan(0.3);
  for (const order of [1.5, 2, 3, 3.5]) expect(most("v10", order)).toBeLessThan(0.1);
  // One pipe and even gaps leave nothing else, and either bank of a V12 is a straight-six.
  for (const id of ["i6", "v12"]) for (const order of [0.5, 1, 1.5, 2, 2.5, 4, 5]) expect(most(id, order)).toBeLessThan(0.1);
  // Two pipes give the flat-six its growl at half the firing order.
  expect(least("flat-6", 1.5)).toBeGreaterThan(0.25);
  // Missing ignitions make orders that a healthy engine does not have.
  const { misfiring, onLoad } = voiceOf(engine("v10"));
  expect(size(misfiring, 1)).toBeGreaterThan(5 * size(onLoad[1], 1));
});

test("a dead cylinder brings in the half orders", () => {
  const slowest = ({ real, imag }: Harmonics) => Math.hypot(real[1], imag[1]) + Math.hypot(real[2], imag[2]);
  for (const spec of ENGINES) {
    const { onLoad: [, whole], limping } = voiceOf(spec);
    // The V8 with its crossed crankshaft has some of them already.
    expect(slowest(limping)).toBeGreaterThan((spec.id === "v8" ? 1.8 : 10) * slowest(whole));
  }
});

test("no two engines sound alike", () => {
  const spectra = ENGINES.map(({ id }) => {
    const heard = HALF_ORDERS.map((order) => amplitude(steady.get(id)!, order * 100));
    return heard.map((x) => Math.max(-40, 20 * Math.log10(x / Math.max(...heard))));
  });
  spectra.forEach((a, i) => {
    for (const b of spectra.slice(0, i)) expect(Math.sqrt(a.reduce((sum, x, n) => sum + (x - b[n]) ** 2, 0) / a.length)).toBeGreaterThan(3);
  });
});

test("all engines are about equally loud, and the usual one no louder than it was", () => {
  const levels = ENGINES.map(({ id }) => loudness(steady.get(id)!));
  expect(Math.max(...levels) - Math.min(...levels)).toBeLessThan(3);
  // The fixed list of orders that was here before, measured in the same way.
  expect(loudness(steady.get("flat-6")!)).toBeLessThan(-18.8);
});

test("nothing clips with two cars flat out, sliding, shifting and banging", async () => {
  const wheels = Object.fromEntries(["fl", "fr", "rl", "rr"].flatMap((w, i) => [[`sat_${w}`, 2], [`fz_${w}`, 8000], [`slip_${w}`, i % 2]]));
  const flatOut = { ...wheels, rpm: 9000, plate: 1, gear: 3, speed: 80, vx: 80, omega_rl: 230, omega_rr: 230 };
  for (const spec of ENGINES) {
    const { drive } = await page(spec, spec);
    for (const moment of [{}, { gear: 0, ign_cut: 1 }, {}, { plate: 0 }]) {
      const channels = { ...flatOut, ...moment };
      expect(peak(drive(0.2, channels, channels))).toBeLessThan(0.99);
    }
  }
});

test("another engine takes over without a jump and leaves nothing behind", async () => {
  /** Everything that leads to a node. */
  const upstream = (node: Node, found = new Set<Node>()): Set<Node> => {
    if (found.has(node)) return found;
    found.add(node);
    const params = Object.values(node).filter((value) => value instanceof Param);
    for (const { inputs } of [node, ...params]) for (const input of inputs) upstream(input, found);
    return found;
  };
  const step = (samples: Float32Array) => samples.reduce((most, x, i) => (i ? Math.max(most, Math.abs(x - samples[i - 1])) : 0), 0);
  const { context, sound, drive } = await page();
  drive(0.5, fullThrottle);
  const usual = drive(0.3, fullThrottle);
  const connected = upstream(context.destination).size;
  sound.fit(0, engine("v12"));
  const change = drive(0.5, fullThrottle);
  const after = drive(0.3, fullThrottle);
  expect(step(change)).toBeLessThan(1.3 * Math.max(step(usual), step(after)));
  expect(peak(change)).toBeLessThan(1.3 * Math.max(peak(usual), peak(after)));
  expect(upstream(context.destination).size).toBe(connected);
  const count = nodes.length;
  sound.fit(0, engine("v12"));
  expect(nodes.length).toBe(count);
});

test("a turbocharger takes its time and blows off when the throttle shuts", async () => {
  const { drive } = await page(engine("i4"));
  const whistle = () => Math.max(...nodes.filter((node) => node instanceof Oscillator).map((node) => node.frequency.targets.at(-1) ?? 0));
  drive(0.1, { ...fullThrottle, plate: 0 });
  const idle = whistle();
  drive(0.1, fullThrottle);
  const early = whistle();
  drive(1.5, fullThrottle);
  expect(whistle()).toBeGreaterThan(2 * idle);
  expect(early - idle).toBeLessThan((whistle() - idle) / 2);
  const treble = (samples: Float32Array) => {
    const context = new Context();
    const source = new Playback(context, { buffer: { getChannelData: () => samples } });
    source.connect(new Biquad(context, { type: "bandpass", frequency: 2600, Q: 2 })).connect(context.destination);
    return power(context.play(samples.length / RATE));
  };
  const blowOff = treble(drive(0.2, lifted));
  drive(0.8, lifted);
  expect(blowOff).toBeGreaterThan(20 * treble(drive(0.2, lifted)));
});

test("fuel left in the exhaust bangs for a moment after lifting, half as loud behind a turbine", async () => {
  const bangs = async (id: string) => {
    const { drive } = await page(engine(id));
    drive(0.3, fullThrottle);
    drive(0.05, lifted);
    const [banging, coasting] = [peak(drive(0.5, lifted)), peak((drive(0.5, lifted), drive(0.3, lifted)))];
    expect(banging).toBeGreaterThan(2 * coasting);
    return banging;
  };
  expect(await bangs("flat-6")).toBeGreaterThan(1.2 * (await bangs("i6")));
});

test("an engine on the stand is quiet, can be exchanged and falls silent", async () => {
  const context = new Context();
  const stand = new EngineStand(engine("v8"));
  stand.run(3000, 1);
  stand.start(context as unknown as AudioContext);
  const run = () => peak(context.play(0.4, () => stand.run(6000, 1)));
  const loud = peak(steady.get("v8")!);
  expect(run()).toBeWithin(0.1 * loud, 0.5 * loud);
  stand.fit(engine("i4"));
  expect(run()).toBeWithin(0.1 * loud, 0.5 * loud);
  context.play(0.6);
  expect(peak(context.play(0.1))).toBeLessThan(0.001);
});
