// What an engine sounds like, worked out from how it is built: when each cylinder fires and which pipe it fires into.

import { layOut, litres, type EngineSpec } from "./teardown/engines.ts";

/** One period is a full engine cycle, two turns of the crank, so harmonic n is engine order n / 2. */
export interface Harmonics {
  real: Float32Array<ArrayBuffer>;
  imag: Float32Array<ArrayBuffer>;
}

export interface Voice {
  redline: number;
  /** The exhaust with the throttle open and shut, each at low and at high revs. */
  onLoad: readonly [Harmonics, Harmonics];
  overrun: readonly [Harmonics, Harmonics];
  /** With every third ignition cut. */
  misfiring: Harmonics;
  /** With one cylinder that never fires. */
  limping: Harmonics;
  intake: Harmonics;
  /** What the exhaust pipes and the intake trumpets amplify, Hz. */
  pipe: number;
  trumpet: number;
  /** Share of the upper frequencies that gets out of the exhaust. */
  openness: number;
  turbos: number;
  /** Turns per second of a turbocharger at full boost. */
  shaft: number;
}

/** Shares of the redline for which the waves are made. In between, the two are mixed. */
export const LOW_REVS = 0.3;
export const HIGH_REVS = 0.9;

/** Every order up to 48, which is 6 kHz at 7500 rev/min. */
const HARMONICS = 96;
/** Effective amplitude of every wave. */
const LEVEL = 0.5;
/** Nobody stands exactly between two exhaust pipes: the far one is weaker and, 8 cm farther away, later. */
const FAR_PIPE = { strength: 0.55, delay: 0.08 / 343 };
/** Race headers are made equally long, but never quite: seconds per metre along the crank, in gas at 600 m/s. */
const PRIMARY_DELAY = 0.1 / 600;

interface Pulse {
  /** Crank angle, degrees. */
  angle: number;
  strength: number;
}

/** Gas leaves at once and then ever slower. Both times as crank angles, in radians. */
interface Shape {
  rise: number;
  decay: number;
}

/** The exhaust pulses of one engine cycle, in firing order, as they reach the listener. */
function exhaustPulses(spec: EngineSpec, rpm: number): Pulse[] {
  const { cylinders } = layOut(spec);
  return spec.firing.map((index) => {
    const { bank, fires, x } = cylinders[index];
    const neighbours = cylinders.filter((cylinder) => cylinder.bank === bank);
    const gap = Math.min(...neighbours.map((other) => (fires - other.fires + 720) % 720 || 720));
    // A pulse close behind another one in the same pipe meets pressure there and comes out weaker.
    const crowded = 1 - 0.4 * Math.exp((90 - gap) / 60);
    const delay = x * PRIMARY_DELAY + (bank === 0 ? 0 : FAR_PIPE.delay);
    return { angle: fires + 6 * rpm * delay, strength: crowded * (bank === 0 ? 1 : FAR_PIPE.strength) };
  });
}

/** Every pulse adds an arrow to each order. Where the arrows point the same way, the order is strong. */
function harmonics(pulses: readonly Pulse[], { rise, decay }: Shape): Harmonics {
  const real = new Float32Array(HARMONICS + 1);
  const imag = new Float32Array(HARMONICS + 1);
  let power = 0;
  for (let n = 1; n <= HARMONICS; n++) {
    const order = n / 2;
    // The longer a pulse lasts, the weaker and later its high orders.
    const size = 1 / Math.hypot(1, order * rise) / Math.hypot(1, order * decay);
    const lag = Math.atan(order * rise) + Math.atan(order * decay);
    for (const { angle, strength } of pulses) {
      const direction = (order * angle * Math.PI) / 180 + lag;
      real[n] += size * strength * Math.cos(direction);
      imag[n] += size * strength * Math.sin(direction);
    }
    power += (real[n] ** 2 + imag[n] ** 2) / 2;
  }
  const scale = LEVEL / Math.sqrt(power);
  return { real: real.map((x) => x * scale), imag: imag.map((x) => x * scale) };
}

export function voiceOf(spec: EngineSpec): Voice {
  // A turbine takes the edge off every pulse.
  const sharp = spec.turbos ? { rise: 0.1, decay: 0.3 } : { rise: 0.03, decay: 0.2 };
  const soft = spec.turbos ? { rise: 0.3, decay: 0.4 } : { rise: 0.22, decay: 0.32 };
  const exhaust = (revs: number, { rise, decay }: Shape, fires: (ignition: number) => boolean = () => true) => {
    // Part of a pulse lasts the same time at any revs, and so covers less of a slow turn.
    const spread = 0.4 + 0.6 * (revs / HIGH_REVS);
    const pulses = exhaustPulses(spec, revs * spec.redline).filter((_, ignition) => fires(ignition));
    return harmonics(pulses, { rise: rise * spread, decay: decay * spread });
  };
  return {
    redline: spec.redline,
    onLoad: [exhaust(LOW_REVS, sharp), exhaust(HIGH_REVS, sharp)],
    overrun: [exhaust(LOW_REVS, soft), exhaust(HIGH_REVS, soft)],
    misfiring: exhaust(HIGH_REVS, sharp, (ignition) => ignition % 3 !== 0),
    limping: exhaust(HIGH_REVS, sharp, (ignition) => ignition !== 0),
    // All trumpets open into one airbox, so here no bank is louder than the other.
    intake: harmonics(layOut(spec).cylinders.map(({ fires }) => ({ angle: fires, strength: 1 })), { rise: 0.08, decay: 0.15 }),
    // Headers are a quarter wave long when the echo of a pulse is due back 120 degrees later at the redline.
    pipe: spec.redline / 40,
    trumpet: spec.redline / 9.8,
    openness: spec.turbos ? 0.5 : 1,
    turbos: spec.turbos,
    // The less air a turbocharger has to move, the smaller it is and the faster it turns.
    shaft: 2700 * Math.sqrt(spec.turbos / litres(spec)),
  };
}
