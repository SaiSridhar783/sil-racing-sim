// A recorded lap: every value a person wrote to the car, small enough for a link. Driving it again is the proof of its time.

import type { Build } from "./firmware.ts";
import type { Param } from "./names.gen.ts";
import { Sim } from "./sim.ts";

/** Every recorded lap starts like this, 150 m before the line. */
export const ROLLING = { start_s: -150, start_speed: 45 };
/** What may differ at the start, all whole numbers, with the highest value. Venue 1 is the pad and is refused; 2 is Brands Hatch. */
const SETUP = { venue: 2, engine: 6, dial_tc: 11, dial_abs: 11 } as const;
/** What may change on the way, lowest and highest. Nothing else can be written in a recording: grip, for example. */
const LIVE = {
  in_steer: [-1, 1], in_throttle: [0, 1], in_brake: [0, 1], in_up: [0, 1], in_down: [0, 1], in_recover: [0, 1],
  dial_tc: [0, 11], dial_abs: [0, 11],
} as const;

const STEPS = 256;
/** So coarse that a lap fits a link, so fine that nobody feels it. Adding 0 turns -0 into 0, which would be another bit pattern. */
export const stepped = (value: number) => Math.round(value * STEPS) / STEPS + 0;
/** Stands for NaN, where the driver model has the control. */
const NOBODY = -2 * STEPS;

export type Write = readonly [tick: number, param: Param, value: number];

export interface Tape {
  /** `Build.sha` of the firmware. */
  ecu: string;
  /** The lap time it claims, s. */
  time: number;
  /** Ticks from power-up to the finish. */
  ticks: number;
  rewinds: number;
  /** Partly driven in slow motion. */
  slow: boolean;
  setup: Record<keyof typeof SETUP, number>;
  /** Those of one parameter are in order of time. */
  writes: readonly Write[];
}

export interface Lap {
  time: number;
  /** One lap from the start, inside the track limits. */
  clean: boolean;
  /** The time is the claimed one to the last bit. */
  same: boolean;
}

/** The run of `sim` so far. */
export function tapeOf(sim: Sim, ecu: Build, { rewinds, slow }: { rewinds: number; slow: boolean }): Tape {
  const { venue = 0, engine = 0, dial_tc = 5, dial_abs = 5 } = sim.setup.params ?? {};
  // The rig reads its parameters once per tick, so only the last value of a tick has reached the car.
  const last = new Map<string, Write>();
  for (let write = sim.written; write; write = write.before) {
    const { tick, param, value } = write;
    if (tick < sim.tick && !last.has(`${tick} ${param}`)) last.set(`${tick} ${param}`, [tick, param, value]);
  }
  const writes = [...last.values()].reverse();
  return { ecu: ecu.sha, time: sim.get("last_lap"), ticks: sim.tick, rewinds, slow, setup: { venue, engine, dial_tc, dial_abs }, writes };
}

/** False if the driver model steered at any time. It is faster than most people. */
export function byHand({ writes }: Tape): boolean {
  const steering = writes.filter(([, param]) => param === "in_steer");
  return steering[0]?.[0] === 0 && !steering.some(([, , value]) => Number.isNaN(value));
}

/** First byte of a packed lap. */
const FORMAT = 1;
const MOST_BYTES = 32_768;
const MOST_TICKS = 300_000;
const UNREADABLE = "This is not a lap this page can read";
const INCOMPLETE = "The lap is incomplete. Copy the whole link";

const through = (stream: CompressionStream | DecompressionStream, bytes: Uint8Array<ArrayBuffer>) =>
  new Response(new Blob([bytes]).stream().pipeThrough(stream)).bytes();

/** The format byte, then deflated: time, firmware and setup, and for each parameter in `LIVE` first all ticks, then all values. */
export async function pack({ ecu, time, ticks, rewinds, slow, setup, writes }: Tape): Promise<Uint8Array<ArrayBuffer>> {
  const head = new DataView(new ArrayBuffer(12));
  head.setFloat64(0, time, true);
  head.setUint32(8, parseInt(ecu, 16), true);
  const body = [...new Uint8Array(head.buffer)];
  /** Seven bits a byte, lowest first; the top bit says that more follow. */
  const add = (value: number) => {
    for (; value > 127; value >>>= 7) body.push((value & 127) | 128);
    body.push(value);
  };
  for (const value of [ticks, rewinds * 2 + Number(slow), setup.venue, setup.engine, setup.dial_tc, setup.dial_abs]) add(value);
  for (const param in LIVE) {
    const own = writes.filter(([, name]) => name === param);
    const codes = own.map(([, , value]) => (Number.isNaN(value) ? NOBODY : value * STEPS));
    add(own.length);
    own.forEach(([tick], i) => add(tick - (own[i - 1]?.[0] ?? 0)));
    for (const [i, code] of codes.entries()) {
      const change = code - (codes[i - 1] ?? 0);
      add((change << 1) ^ (change >> 31));
    }
  }
  return new Uint8Array([FORMAT, ...(await through(new CompressionStream("deflate-raw"), new Uint8Array(body)))]);
}

/** Bytes that may come from anybody. Throws, in words for the visitor, if they are not a lap. */
export async function unpack(bytes: Uint8Array<ArrayBuffer>): Promise<Tape> {
  const insist = (readable: boolean) => {
    if (!readable) throw new Error(UNREADABLE);
  };
  insist(bytes[0] === FORMAT && bytes.length <= MOST_BYTES);
  const body = await through(new DecompressionStream("deflate-raw"), bytes.subarray(1)).catch(() => new Uint8Array());
  if (body.length < 12) throw new Error(INCOMPLETE);
  const head = new DataView(body.buffer, body.byteOffset);
  let at = 12;
  const next = () => {
    for (let value = 0, shift = 0; at < body.length; shift += 7) {
      const byte = body[at++];
      value |= (byte & 127) << shift;
      if (byte < 128) return value >>> 0;
    }
    throw new Error(INCOMPLETE);
  };

  const ticks = next();
  insist(ticks <= MOST_TICKS);
  const help = next();
  const setup = { venue: next(), engine: next(), dial_tc: next(), dial_abs: next() };
  insist(setup.venue !== 1);
  for (const name of Object.keys(SETUP) as (keyof typeof SETUP)[]) insist(setup[name] <= SETUP[name]);
  const writes: Write[] = [];
  for (const [param, [low, high]] of Object.entries(LIVE)) {
    const count = next();
    insist(count <= ticks);
    let tick = 0;
    const when = Array.from({ length: count }, () => (tick += next()));
    insist(tick < ticks);
    let code = 0;
    for (const tick of when) {
      const change = next();
      code += (change >>> 1) ^ -(change & 1);
      insist(code === NOBODY || (code >= low * STEPS && code <= high * STEPS));
      writes.push([tick, param as keyof typeof LIVE, code === NOBODY ? NaN : code / STEPS]);
    }
  }
  const [ecu, time] = [head.getUint32(8, true).toString(16).padStart(8, "0"), head.getFloat64(0, true)];
  return { ecu, time, ticks, rewinds: help >>> 1, slow: (help & 1) === 1, setup, writes };
}

/** Call it before every tick. It remembers nothing between calls, so a car that repeats a lap can be rewound. */
export function repeater({ ticks, writes }: Tape): (sim: Sim) => void {
  const due = Map.groupBy(writes, ([tick]) => tick);
  return (sim) => {
    for (const [, param, value] of due.get(sim.tick) ?? []) sim.set(param, value);
    if (sim.tick !== ticks) return;
    // The lap is over; the driver model takes the car on.
    for (const input of ["in_steer", "in_throttle", "in_brake", "in_up", "in_down"] as const) sim.set(input, NaN);
    sim.set("in_recover", 0);
  };
}

/** The proof: a fresh car, the same values at the same ticks. */
export async function driveAgain(tape: Tape, rig: Build, ecu: Build): Promise<Lap> {
  const sim = await Sim.create({ rig, ecu, params: { ...ROLLING, ...tape.setup } });
  const repeat = repeater(tape);
  while (sim.tick < tape.ticks) {
    repeat(sim);
    sim.step();
  }
  const time = sim.get("last_lap");
  // Two lines crossed: a second lap, on warm tyres, does not pass.
  return { time, clean: sim.get("lap") === 2 && sim.get("last_lap_valid") === 1, same: time === tape.time };
}

/** What follows # never reaches a server. */
export const toLink = (address: string, bytes: Uint8Array) => `${address}#lap=${bytes.toBase64({ alphabet: "base64url", omitPadding: true })}`;

export function fromLink(text: string): Uint8Array<ArrayBuffer> {
  try {
    return Uint8Array.fromBase64(text.split("#lap=")[1], { alphabet: "base64url" });
  } catch {
    throw new Error(INCOMPLETE);
  }
}
