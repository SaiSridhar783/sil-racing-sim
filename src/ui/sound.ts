// Engine, tyres and wind, synthesised from the cars' channels.

import type { Channel } from "../host/names.gen.ts";
import type { Sim } from "../host/sim.ts";
import type { Hearing } from "./stage.ts";
import { ENGINES, type EngineSpec } from "./teardown/engines.ts";
import { HIGH_REVS, LOW_REVS, voiceOf, type Harmonics, type Voice } from "./voice.ts";

/** Amplitude of each harmonic of a kerb's stripes, after the offset. */
const KERB = [0, 1, 0.8, 0.7, 0.6, 0.5, 0.4, 0, 0.3];

/** All that is needed of a car, so recorded or invented channels can be played too. */
type Car = Pick<Sim, "get">;

const WHEELS = (["fl", "fr", "rl", "rr"] as const).map(
  (w) => ({ slip: `slip_${w}`, sat: `sat_${w}`, fz: `fz_${w}`, surface: `surface_${w}` }) as const,
);
const SPEED_OF_SOUND = 343;
/** How long a shift leaves the engine without a gear, s. */
const SHIFT = 0.045;
/** Two wheels sliding at 4 kN each; four at twice the load would drown the engine. */
const LOUDEST_SLIDE = 1.5;
/** Leaves room for two cars flat out. */
const VOLUME = 0.19;
/** What the output can take before it clips is 1. Both cars banging at once come to 1.6. */
const HIGHEST_PEAK = 3;
/** In the teardown the engine is company, not a race. */
const QUIET = 0.06;
/** Sources told to start at the same moment, a little ahead, are in step. */
const SOON = 0.02;

const clamp = (x: number, low: number, high: number) => Math.min(high, Math.max(low, x));

/** Channels are read once a frame. Without the glide each reading would be a step, and steps click. */
const glide = (param: AudioParam, value: number, now: number) => param.setTargetAtTime(value, now, 0.015);

/** Sound is not part of a run, so unlike everything simulated it may be random. */
function whiteNoise(context: BaseAudioContext): AudioNode {
  const buffer = new AudioBuffer({ length: 4 * context.sampleRate, sampleRate: context.sampleRate });
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = 2 * Math.random() - 1;
  const source = new AudioBufferSourceNode(context, { buffer, loop: true });
  source.start();
  return source;
}

/** The volume control in front of the loudspeaker. Peaks above 0.6 are bent, so that none gets past 0.98. */
function loudspeaker(context: BaseAudioContext): GainNode {
  const master = new GainNode(context, { gain: 0 });
  const curve = Float32Array.from({ length: 2049 }, (_, i) => {
    const x = HIGHEST_PEAK * (i / 1024 - 1);
    return Math.sign(x) * (Math.min(Math.abs(x), 0.6) + 0.38 * Math.tanh(Math.max(0, Math.abs(x) - 0.6) / 0.38));
  });
  master.connect(new WaveShaperNode(context, { curve })).connect(context.destination);
  return master;
}

/** An oscillator with a volume control. */
class Tone {
  readonly source: OscillatorNode;
  readonly pitch: AudioParam;
  readonly level: AudioParam;

  constructor(output: AudioNode, periodicWave?: PeriodicWave, start = 0) {
    this.source = new OscillatorNode(output.context, { frequency: 0, periodicWave });
    const volume = new GainNode(output.context, { gain: 0 });
    this.source.connect(volume).connect(output);
    this.source.start(start);
    this.pitch = this.source.frequency;
    this.level = volume.gain;
  }
}

/** Filtered noise with a volume control. */
class Hiss {
  readonly pitch: AudioParam;
  readonly level: AudioParam;

  constructor(noise: AudioNode, output: AudioNode, type: BiquadFilterType, frequency: number, Q: number) {
    const filter = new BiquadFilterNode(output.context, { type, frequency, Q });
    const volume = new GainNode(output.context, { gain: 0 });
    noise.connect(filter).connect(volume).connect(output);
    this.pitch = filter.frequency;
    this.level = volume.gain;
  }

  /** About `seconds` of noise. */
  burst(start: number, level: number, seconds: number): void {
    this.level.setTargetAtTime(level, start, 0.001);
    this.level.setTargetAtTime(0, start + seconds / 4, seconds / 4);
  }
}

/** No channel carries the boost, so it is guessed from throttle and revs, late as a heavy shaft makes it. */
class Turbos {
  readonly whistles: readonly Tone[];
  private readonly rush: Hiss;
  private readonly blowOff: Hiss;
  private boost = 0;
  private last = 0;

  constructor(noise: AudioNode, output: AudioNode, count: number, private readonly shaft: number) {
    this.whistles = Array.from({ length: count }, () => new Tone(output));
    this.rush = new Hiss(noise, output, "bandpass", shaft, 3);
    this.blowOff = new Hiss(noise, output, "bandpass", 2600, 1.2);
  }

  update(plate: number, revs: number, now: number, pitch: number): void {
    const target = plate * Math.min(1, 1.6 * revs);
    this.boost += (target - this.boost) * (1 - Math.exp((this.last - now) / (target > this.boost ? 0.35 : 0.6)));
    this.last = now;
    if (plate < 0.15 && this.boost > 0.4) {
      // The pipe between compressor and throttle empties through a valve.
      this.blowOff.burst(now, 1.6 * this.boost, 0.25);
      this.boost *= 0.4;
    }
    const turning = pitch * this.shaft * (0.35 + 0.65 * this.boost);
    this.whistles.forEach((whistle, i) => {
      // Two turbochargers never turn equally fast.
      glide(whistle.pitch, turning * (1 + 0.013 * i), now);
      glide(whistle.level, 0.16 * this.boost ** 2, now);
    });
    glide(this.rush.pitch, turning, now);
    glide(this.rush.level, 0.4 * this.boost ** 2, now);
  }
}

class Engine {
  private readonly voice: Voice;
  /** Turns all waves together. If each had its own pitch, they would drift apart. */
  private readonly cycles: ConstantSourceNode;
  /** Two each, for low and high revs. */
  private readonly onLoad: readonly Tone[];
  private readonly overrun: readonly Tone[];
  private readonly misfiring: Tone;
  private readonly limping: Tone;
  private readonly intake: Tone;
  private readonly turbos: Turbos | null;
  private readonly air: GainNode;
  private readonly crack: Hiss;
  private readonly pop: Hiss;
  private readonly muffler: BiquadFilterNode;
  private readonly shiftGap: GainNode;
  private readonly volume: GainNode;
  private gear = 0;
  private lastOnLoad = 0;
  private nextPop = 0;

  /** `frequency` is the number of engine cycles per second. */
  constructor(private readonly noise: AudioNode, output: AudioNode, readonly spec: EngineSpec, public frequency = 0) {
    const { context } = output;
    const start = context.currentTime + SOON;
    const voice = voiceOf(spec);
    this.voice = voice;
    this.air = new GainNode(context);
    noise.connect(this.air);
    this.cycles = new ConstantSourceNode(context, { offset: frequency });
    this.cycles.start();
    const tone = (harmonics: Harmonics, into: AudioNode) => {
      const made = new Tone(into, new PeriodicWave(context, { ...harmonics, disableNormalization: true }), start);
      this.cycles.connect(made.pitch);
      return made;
    };
    const mix = new GainNode(context, { gain: 0.5 });
    const trumpets = new BiquadFilterNode(context, { type: "bandpass", frequency: voice.trumpet, Q: 1.2 });
    this.onLoad = voice.onLoad.map((harmonics) => tone(harmonics, mix));
    this.overrun = voice.overrun.map((harmonics) => tone(harmonics, mix));
    this.misfiring = tone(voice.misfiring, mix);
    this.limping = tone(voice.limping, mix);
    this.intake = tone(voice.intake, trumpets);
    // No two ignitions are alike; without this the engine is an organ.
    const unevenness = new GainNode(context, { gain: 0.2 });
    this.air.connect(unevenness).connect(mix.gain);
    const saturation = new WaveShaperNode(context, {
      curve: Float32Array.from({ length: 1025 }, (_, i) => Math.tanh(3.6 * (i / 512 - 1)) / Math.tanh(1.8)),
    });
    // Pulses point one way, so once flattened they have an offset. This takes it out.
    const centred = new BiquadFilterNode(context, { type: "highpass", frequency: 20 });
    const pipe = new BiquadFilterNode(context, { type: "peaking", frequency: voice.pipe, Q: 1.1, gain: 5 });
    this.muffler = new BiquadFilterNode(context, { type: "lowpass", frequency: 900, Q: 0.5 });
    this.shiftGap = new GainNode(context);
    this.volume = new GainNode(context, { gain: 0 });
    mix.connect(saturation).connect(centred).connect(pipe).connect(this.muffler).connect(this.shiftGap).connect(this.volume);
    trumpets.connect(this.shiftGap);
    this.crack = new Hiss(this.air, this.volume, "bandpass", 1800, 0.7);
    this.pop = new Hiss(this.air, this.volume, "bandpass", 700, 1);
    this.turbos = voice.turbos ? new Turbos(this.air, this.volume, voice.turbos, voice.shaft) : null;
    this.volume.connect(output);
  }

  /** `limping` = one cylinder does not fire. */
  update(car: Car, now: number, pitch: number, volume: number, limping = false): void {
    const { redline, openness } = this.voice;
    const rpm = car.get("rpm");
    const cut = car.get("ign_cut");
    const gear = car.get("gear");
    const plate = car.get("plate");
    const load = plate * (1 - cut);
    const revs = clamp(rpm / redline, 0, 1);
    const high = clamp((revs - LOW_REVS) / (HIGH_REVS - LOW_REVS), 0, 1);
    const blend = ([slow, fast]: readonly Tone[], level: number) => {
      glide(slow.level, level * (1 - high), now);
      glide(fast.level, level * high, now);
    };
    // An engine whose ignition is cut completely does not misfire, it coasts.
    const misfire = gear > 0 ? Math.min(1, 1.6 * cut) * Math.min(1, 10 * (1 - cut)) : 0;
    this.frequency = (pitch * rpm) / 120;
    glide(this.cycles.offset, this.frequency, now);
    const pulling = 0.9 * load * (1 - misfire);
    blend(this.onLoad, limping ? 0 : pulling);
    glide(this.limping.level, limping ? pulling : 0, now);
    blend(this.overrun, 0.2 * (1 - load));
    glide(this.misfiring.level, 0.8 * misfire, now);
    // Behind a compressor the trumpets cannot be heard.
    glide(this.intake.level, this.turbos ? 0 : 0.8 * plate ** 1.5 * revs, now);
    this.turbos?.update(plate, revs, now, pitch);
    glide(this.muffler.frequency, pitch * openness * (900 + 5200 * load * revs), now);
    glide(this.volume.gain, volume * (0.4 + 0.6 * (rpm / 8500)), now);

    // The firmware cuts the ignition to shift up and blips the throttle to shift down.
    if (gear === 0 && this.gear > 0 && cut > 0.5 && car.get("brake") === 0) this.upshift(now);
    this.gear = gear;
    if (plate < 0.15 && revs > 0.6) this.popAndBang(now);
    else this.lastOnLoad = now;
  }

  silence(now: number): void {
    glide(this.volume.gain, 0, now);
  }

  /** Makes way for another engine: fades out and lets go of everything. */
  retire(now: number): void {
    this.silence(now);
    const tones = [...this.onLoad, ...this.overrun, this.misfiring, this.limping, this.intake, ...(this.turbos?.whistles ?? [])];
    for (const { source } of tones) source.stop(now + 0.3);
    this.cycles.stop(now + 0.3);
    this.cycles.onended = () => {
      this.noise.disconnect(this.air);
      this.volume.disconnect();
    };
  }

  private upshift(now: number): void {
    this.shiftGap.gain.setTargetAtTime(0.05, now, 0.003);
    this.shiftGap.gain.setTargetAtTime(1, now + SHIFT, 0.003);
    this.crack.burst(now + SHIFT, 3 * this.voice.openness, 0.06);
  }

  /** Unburnt fuel lights up in the hot exhaust for a moment after the throttle shuts. A turbine swallows half of the bang. */
  private popAndBang(now: number): void {
    if (now > this.lastOnLoad + 0.6 || now < this.nextPop) return;
    this.pop.burst(now, this.voice.openness * (5 + 4 * Math.random()), 0.015 + 0.025 * Math.random());
    this.nextPop = now + 1 / (8 + 6 * Math.random());
  }
}

/** The same engine if it is the right one already, otherwise another that takes over at the same revs. */
function replaced(engine: Engine, spec: EngineSpec, noise: AudioNode, output: AudioNode): Engine {
  if (engine.spec === spec) return engine;
  engine.retire(output.context.currentTime);
  return new Engine(noise, output, spec, engine.frequency);
}

/** The sound outlives the page's last frame by a moment only, so a hidden tab or a stopped race falls silent. */
function keepOpen(master: AudioParam, level: number, now: number): void {
  master.cancelScheduledValues(now);
  master.setTargetAtTime(level / HIGHEST_PEAK, now, 0.012);
  master.setTargetAtTime(0, now + 0.25, 0.03);
}

/** What the driver hears besides the engine. */
class Surroundings {
  private readonly whine: Tone;
  private readonly kerb: Tone;
  private readonly moan: Hiss;
  private readonly skid: Hiss;
  private readonly ground: Hiss;
  private readonly wind: Hiss;

  constructor(noise: AudioNode, output: AudioNode) {
    this.whine = new Tone(output);
    this.kerb = new Tone(output, new PeriodicWave(output.context, { imag: KERB }));
    this.moan = new Hiss(noise, output, "bandpass", 420, 4);
    this.skid = new Hiss(noise, output, "bandpass", 260, 4);
    this.ground = new Hiss(noise, output, "lowpass", 350, 1);
    this.wind = new Hiss(noise, output, "lowpass", 400, 1);
  }

  update(car: Car, now: number, pitch: number, volume: number): void {
    const speed = car.get("speed");
    // A tone that has slowed to 0 Hz is a constant offset, so tones fade out as the car stops.
    const rolling = volume * clamp(speed / 10, 0, 1);
    // Wheels make independent noise, so their powers add up, not their amplitudes.
    let moan = 0, skid = 0, kerb = 0, loose = 0;
    for (let i = 0; i < WHEELS.length; i++) {
      const wheel = WHEELS[i];
      const surface = car.get(wheel.surface);
      if (surface === 1) kerb++;
      else if (surface > 1) loose++;
      else {
        const sliding = clamp((car.get(wheel.sat) - 0.9) / 0.5, 0, 1) * (car.get(wheel.fz) / 4000);
        if (Math.abs(car.get(wheel.slip)) > 0.6) skid += sliding ** 2;
        else moan += sliding ** 2;
      }
    }
    const omega = (car.get("omega_rl") + car.get("omega_rr")) / 2;
    glide(this.whine.pitch, pitch * 12.2 * omega, now);
    glide(this.whine.level, rolling * 0.063, now);
    glide(this.kerb.pitch, (pitch * Math.abs(car.get("vx"))) / 0.3, now);
    glide(this.kerb.level, rolling * 0.35 * Math.sqrt(kerb), now);
    glide(this.moan.pitch, pitch * 420, now);
    glide(this.moan.level, volume * 3 * Math.min(LOUDEST_SLIDE, Math.sqrt(moan)), now);
    glide(this.skid.pitch, pitch * 260, now);
    glide(this.skid.level, volume * 4 * Math.min(LOUDEST_SLIDE, Math.sqrt(skid)), now);
    glide(this.ground.level, rolling * 2 * Math.sqrt(loose), now);
    glide(this.wind.pitch, pitch * (400 + 12 * speed), now);
    glide(this.wind.level, volume * 1.5 * (speed / 80) ** 2, now);
  }
}

interface Graph {
  context: BaseAudioContext;
  noise: AudioNode;
  engines: Engine[];
  surroundings: Surroundings;
  master: GainNode;
}

export class Sound {
  muted = false;
  /** The car with a cylinder that does not fire. */
  deadCylinder: 0 | 1 | null = null;
  private graph: Graph | null = null;
  private readonly specs: [EngineSpec, EngineSpec] = [ENGINES[0], ENGINES[0]];

  /** Browsers only allow this from a click or key press. */
  async start(context: BaseAudioContext = new AudioContext()): Promise<void> {
    if (this.graph) return;
    const master = loudspeaker(context);
    const noise = whiteNoise(context);
    this.graph = {
      context,
      noise,
      engines: this.specs.map((spec) => new Engine(noise, master, spec)),
      surroundings: new Surroundings(noise, master),
      master,
    };
  }

  /** Puts another engine into a car, before the start or while it runs. */
  fit(car: 0 | 1, spec: EngineSpec): void {
    this.specs[car] = spec;
    if (!this.graph) return;
    const { engines, noise, master } = this.graph;
    engines[car] = replaced(engines[car], spec, noise, master);
  }

  /** Once per frame. `trackside` = the camera stands still, so the cars' pitch shifts as they pass. */
  update(cars: readonly Car[], followed: 0 | 1, hearing: readonly Hearing[], trackside: boolean): void {
    if (!this.graph) return;
    const { context, engines, surroundings, master } = this.graph;
    const now = context.currentTime;
    for (let i = 0; i < engines.length; i++) {
      if (i >= cars.length) {
        engines[i].silence(now);
        continue;
      }
      const pitch = trackside ? SPEED_OF_SOUND / (SPEED_OF_SOUND + clamp(hearing[i].opening, -100, 100)) : 1;
      const volume = 1 / (1 + hearing[i].distance / (i === followed ? 80 : 8));
      engines[i].update(cars[i], now, pitch, volume, i === this.deadCylinder);
      if (i === followed) surroundings.update(cars[i], now, pitch, volume);
    }
    keepOpen(master.gain, this.muted ? 0 : VOLUME, now);
  }
}

/** One engine by itself, for the teardown. */
export class EngineStand {
  private running: { context: AudioContext; noise: AudioNode; master: GainNode; engine: Engine } | null = null;

  constructor(private spec: EngineSpec = ENGINES[0], private readonly volume = QUIET) {}

  /** Browsers only allow this from a click or key press. */
  start(context = new AudioContext()): void {
    if (this.running) return;
    const master = loudspeaker(context);
    const noise = whiteNoise(context);
    this.running = { context, noise, master, engine: new Engine(noise, master, this.spec) };
  }

  fit(spec: EngineSpec): void {
    this.spec = spec;
    if (!this.running) return;
    const { engine, noise, master } = this.running;
    this.running.engine = replaced(engine, spec, noise, master);
  }

  /** Once per frame: rev/min, and throttle from 0 to 1. */
  run(rpm: number, throttle: number): void {
    if (!this.running) return;
    const { context, master, engine } = this.running;
    const channels: Partial<Record<Channel, number>> = { rpm, plate: throttle, gear: 1 };
    engine.update({ get: (channel) => channels[channel] ?? 0 }, context.currentTime, 1, 1);
    keepOpen(master.gain, this.volume, context.currentTime);
  }

  /** Falls silent by itself a quarter of a second after the last `run`; only then is it switched off. */
  stop(): void {
    const context = this.running?.context;
    this.running = null;
    if (context) setTimeout(() => void context.close(), 500);
  }
}
