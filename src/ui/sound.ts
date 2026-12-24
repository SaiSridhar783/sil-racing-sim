// Engine, tyres and wind, synthesised from the cars' channels.

import type { Sim } from "../host/sim.ts";
import type { Hearing } from "./stage.ts";

/** Amplitude by engine order, the number of cycles per turn of the crank. */
type Orders = Readonly<Record<number, number>>;
const ON_LOAD: Orders = { 1.5: 0.34, 3: 1, 4.5: 0.24, 6: 0.68, 7.5: 0.16, 9: 0.48, 12: 0.36, 15: 0.28, 18: 0.22 };
const OVERRUN: Orders = { 1.5: 0.42, 3: 1, 4.5: 0.22, 6: 0.4, 9: 0.2, 12: 0.1 };
/** With ignitions missing the engine makes orders that six even firings cannot. */
const MISFIRING: Orders = { 1: 0.5, 2: 0.46, 3: 1, 4: 0.3, 5: 0.28, 6: 0.6, 9: 0.4 };
const KERB: Orders = { 0.5: 1, 1: 0.8, 1.5: 0.7, 2: 0.6, 2.5: 0.5, 3: 0.4, 4: 0.3 };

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
/** Leaves room for two cars flat out with everything else on top. */
const VOLUME = 0.19;

const clamp = (x: number, low: number, high: number) => Math.min(high, Math.max(low, x));

/** Channels are read once a frame. Without the glide each reading would be a step, and steps click. */
const glide = (param: AudioParam, value: number, now: number) => param.setTargetAtTime(value, now, 0.015);

/** One period is a full engine cycle, two turns of the crank, so harmonic n is order n / 2. */
function wave(context: BaseAudioContext, orders: Orders): PeriodicWave {
  const imag = new Float32Array(37);
  for (const [order, amplitude] of Object.entries(orders)) imag[2 * Number(order)] = amplitude;
  // Sines only: a steep front like pressure in an exhaust, and no offset that would thump when it changes.
  return new PeriodicWave(context, { real: new Float32Array(37), imag });
}

/** Sound is not part of a run, so unlike everything simulated it may be random. */
function whiteNoise(context: BaseAudioContext): AudioNode {
  const buffer = new AudioBuffer({ length: 4 * context.sampleRate, sampleRate: context.sampleRate });
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = 2 * Math.random() - 1;
  const source = new AudioBufferSourceNode(context, { buffer, loop: true });
  source.start();
  return source;
}

/** An oscillator with a volume control. */
class Tone {
  readonly pitch: AudioParam;
  readonly level: AudioParam;

  constructor(output: AudioNode, periodicWave?: PeriodicWave) {
    const oscillator = new OscillatorNode(output.context, { frequency: 0, periodicWave });
    const volume = new GainNode(output.context, { gain: 0 });
    oscillator.connect(volume).connect(output);
    oscillator.start();
    this.pitch = oscillator.frequency;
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

class Engine {
  private readonly onLoad: Tone;
  private readonly overrun: Tone;
  private readonly misfiring: Tone;
  private readonly crack: Hiss;
  private readonly pop: Hiss;
  private readonly muffler: BiquadFilterNode;
  private readonly shiftGap: GainNode;
  private readonly volume: GainNode;
  private gear = 0;
  private lastOnLoad = 0;
  private nextPop = 0;

  constructor(noise: AudioNode, unevenness: AudioNode, output: AudioNode) {
    const { context } = output;
    const mix = new GainNode(context);
    this.onLoad = new Tone(mix, wave(context, ON_LOAD));
    this.overrun = new Tone(mix, wave(context, OVERRUN));
    this.misfiring = new Tone(mix, wave(context, MISFIRING));
    unevenness.connect(mix.gain);
    const saturation = new WaveShaperNode(context, {
      curve: Float32Array.from({ length: 1025 }, (_, i) => Math.tanh(1.8 * (i / 512 - 1)) / Math.tanh(1.8)),
    });
    const pipe = new BiquadFilterNode(context, { type: "peaking", frequency: 240, Q: 1.1, gain: 5 });
    const intake = new BiquadFilterNode(context, { type: "peaking", frequency: 950, Q: 1.2, gain: 4 });
    this.muffler = new BiquadFilterNode(context, { type: "lowpass", frequency: 900, Q: 0.5 });
    this.shiftGap = new GainNode(context);
    this.volume = new GainNode(context, { gain: 0 });
    mix.connect(saturation).connect(pipe).connect(intake).connect(this.muffler).connect(this.shiftGap).connect(this.volume);
    this.crack = new Hiss(noise, this.volume, "bandpass", 1800, 0.7);
    this.pop = new Hiss(noise, this.volume, "bandpass", 700, 1);
    this.volume.connect(output);
  }

  update(car: Car, now: number, pitch: number, volume: number): void {
    const rpm = car.get("rpm");
    const cut = car.get("ign_cut");
    const gear = car.get("gear");
    const plate = car.get("plate");
    const load = plate * (1 - cut);
    // An engine whose ignition is cut completely does not misfire, it coasts.
    const misfire = gear > 0 ? Math.min(1, 1.6 * cut) * Math.min(1, 10 * (1 - cut)) : 0;
    glide(this.onLoad.level, 0.9 * load * (1 - misfire), now);
    glide(this.overrun.level, 0.2 * (1 - load), now);
    glide(this.misfiring.level, 0.8 * misfire, now);
    glide(this.onLoad.pitch, (pitch * rpm) / 120, now);
    glide(this.overrun.pitch, (pitch * rpm) / 120, now);
    glide(this.misfiring.pitch, (pitch * rpm) / 120, now);
    glide(this.muffler.frequency, pitch * (900 + 5200 * load * (rpm / 8500)), now);
    glide(this.volume.gain, volume * (0.4 + 0.6 * (rpm / 8500)), now);

    // The firmware cuts the ignition to shift up and blips the throttle to shift down.
    if (gear === 0 && this.gear > 0 && cut > 0.5 && car.get("brake") === 0) this.upshift(now);
    this.gear = gear;
    if (plate < 0.15 && rpm > 5500) this.popAndBang(now);
    else this.lastOnLoad = now;
  }

  silence(now: number): void {
    glide(this.volume.gain, 0, now);
  }

  private upshift(now: number): void {
    this.shiftGap.gain.setTargetAtTime(0.05, now, 0.003);
    this.shiftGap.gain.setTargetAtTime(1, now + SHIFT, 0.003);
    this.crack.burst(now + SHIFT, 3, 0.06);
  }

  /** Unburnt fuel lights up in the hot exhaust for a moment after the throttle shuts. */
  private popAndBang(now: number): void {
    if (now > this.lastOnLoad + 0.6 || now < this.nextPop) return;
    this.pop.burst(now, 5 + 4 * Math.random(), 0.015 + 0.025 * Math.random());
    this.nextPop = now + 1 / (8 + 6 * Math.random());
  }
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
    this.kerb = new Tone(output, wave(output.context, KERB));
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
  engines: readonly Engine[];
  surroundings: Surroundings;
  master: AudioParam;
}

export class Sound {
  muted = false;
  private graph: Graph | null = null;

  /** Browsers only allow this from a click or key press. */
  async start(context: BaseAudioContext = new AudioContext()): Promise<void> {
    if (this.graph) return;
    const master = new GainNode(context, { gain: 0 });
    master.connect(context.destination);
    const noise = whiteNoise(context);
    // No two ignitions are alike; without this the engine is an organ.
    const unevenness = new GainNode(context, { gain: 0.4 });
    noise.connect(unevenness);
    this.graph = {
      context,
      engines: [new Engine(noise, unevenness, master), new Engine(noise, unevenness, master)],
      surroundings: new Surroundings(noise, master),
      master: master.gain,
    };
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
      engines[i].update(cars[i], now, pitch, volume);
      if (i === followed) surroundings.update(cars[i], now, pitch, volume);
    }
    // The sound outlives the page's last frame by a moment only, so a hidden tab or a stopped race falls silent.
    master.cancelScheduledValues(now);
    master.setTargetAtTime(this.muted ? 0 : VOLUME, now, 0.012);
    master.setTargetAtTime(0, now + 0.25, 0.03);
  }
}
