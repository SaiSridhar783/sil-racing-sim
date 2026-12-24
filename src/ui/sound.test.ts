import { afterAll, beforeEach, expect, test } from "bun:test";
import type { Channel } from "../host/names.gen.ts";
import { Sound } from "./sound.ts";

// bun has no Web Audio. These stand-ins only remember what they were told; how it sounds takes a browser.
class Param {
  targets: number[] = [];
  setTargetAtTime(value: number) {
    this.targets.push(value);
  }
  cancelScheduledValues() {}
}

let nodes: Node[] = [];
class Node {
  readonly gain = new Param();
  readonly frequency = new Param();
  constructor(readonly context: object) {
    nodes.push(this);
  }
  connect<T>(next: T): T {
    return next;
  }
  start() {}
}
class Oscillator extends Node {}
class Buffer {
  getChannelData() {
    return new Float32Array(8);
  }
}

const names = ["GainNode", "BiquadFilterNode", "WaveShaperNode", "AudioBufferSourceNode", "OscillatorNode", "PeriodicWave", "AudioBuffer"];
const before = names.map((name) => [name, Reflect.get(globalThis, name)] as const);
for (const name of names) Object.assign(globalThis, { [name]: Node });
Object.assign(globalThis, { OscillatorNode: Oscillator, AudioBuffer: Buffer, PeriodicWave: class {} });
afterAll(() => void Object.assign(globalThis, Object.fromEntries(before)));

const near = { distance: 5, opening: 0 };
const car = (channels: Partial<Record<Channel, number>>) => ({ get: (c: Channel) => channels[c] ?? 0 });
const fullThrottle = { rpm: 6000, plate: 1, gear: 3, speed: 50, vx: 50 };
const pitches = () => nodes.filter((n) => n instanceof Oscillator).map((n) => n.frequency.targets.at(-1));
/** How often an engine has been turned down for a gear change. */
const upshifts = () => nodes.filter((n) => n.gain.targets.includes(0.05)).length;

let sound: Sound;
beforeEach(async () => {
  nodes = [];
  sound = new Sound();
  await sound.start({ currentTime: 0, sampleRate: 1, destination: {} } as unknown as BaseAudioContext);
});

test("creates every node at the start", () => {
  const count = nodes.length;
  for (const gear of [3, 0, 4]) sound.update([car({ ...fullThrottle, gear, ign_cut: 1 }), car(fullThrottle)], 0, [near, near], false);
  expect(nodes.length).toBe(count);
});

test("one cycle of the engine is two turns, and a passing car drops in pitch", () => {
  sound.update([car(fullThrottle)], 0, [near], false);
  expect(pitches()).toContain(50);
  sound.update([car(fullThrottle)], 0, [{ distance: 5, opening: 343 / 9 }], true);
  expect(pitches()).toContain(45);
});

test("only an upshift under power cracks", () => {
  const shift = (channels: Partial<Record<Channel, number>>) => {
    sound.update([car(fullThrottle)], 0, [near], false);
    sound.update([car({ ...fullThrottle, gear: 0, ...channels })], 0, [near], false);
    return upshifts();
  };
  expect(shift({ plate: 0.4 })).toBe(0);
  expect(shift({ ign_cut: 1, brake: 1 })).toBe(0);
  expect(shift({ ign_cut: 1 })).toBe(1);
});

test("mutes", () => {
  const master = nodes[0].gain;
  sound.update([car(fullThrottle)], 0, [near], false);
  expect(Math.max(...master.targets)).toBeGreaterThan(0);
  master.targets = [];
  sound.muted = true;
  sound.update([car(fullThrottle)], 0, [near], false);
  expect(master.targets).toEqual([0, 0]);
});
