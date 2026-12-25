import { describe, expect, test } from "bun:test";
import { openBuild } from "./firmware.ts";
import { Sim } from "./sim.ts";
import { byHand, fromLink, pack, repeater, ROLLING, stepped, type Tape, tapeOf, toLink, unpack } from "./tape.ts";

const build = async (name: string) => openBuild(name, await Bun.file(new URL(`../../builds/${name}.wasm`, import.meta.url)).arrayBuffer());
const [rig, ecu] = [await build("rig"), await build("ecu")];

/** Holds an extreme of everything. The values stand as the format keeps them, one parameter after the other. */
const tape: Tape = {
  ecu: "0a1b2c3d",
  time: 83.41234567890123,
  ticks: 90_000,
  rewinds: 200,
  slow: true,
  setup: { venue: 2, engine: 6, dial_tc: 11, dial_abs: 0 },
  writes: [
    [0, "in_steer", -1], [16, "in_steer", NaN], [16_400, "in_steer", 1], [16_401, "in_steer", 1 / 256], [89_999, "in_steer", 0],
    [0, "in_throttle", 1], [5, "in_brake", 0.5], [7, "in_up", NaN], [8, "in_up", 1], [300, "in_down", 1], [301, "in_recover", 1],
    [40, "dial_tc", 0], [41, "dial_tc", 11], [42, "dial_abs", 7],
  ],
};

describe("a packed lap", () => {
  test("comes back as it was, from the bytes and from a link", async () => {
    const bytes = await pack(tape);
    expect(await unpack(bytes)).toEqual(tape);
    expect(fromLink(toLink("https://example.org/", bytes))).toEqual(bytes);
  });

  const wrong: Record<string, Partial<Tape>> = {
    "the pad": { setup: { ...tape.setup, venue: 1 } },
    "a circuit that does not exist": { setup: { ...tape.setup, venue: 3 } },
    "an engine that does not exist": { setup: { ...tape.setup, engine: 7 } },
    "a dial beyond its last click": { setup: { ...tape.setup, dial_abs: 12 } },
    "a dial turned beyond its last click": { writes: [[0, "dial_tc", 12]] },
    "220 bar of brake": { writes: [[0, "in_brake", 2]] },
    "more than full lock": { writes: [[0, "in_steer", -257 / 256]] },
    "a run of more than five minutes": { ticks: 300_001 },
    "a value after the finish": { ticks: 100, writes: [[100, "in_steer", 0]] },
    "more values than ticks": { ticks: 1, writes: [[0, "in_steer", 0], [0, "in_steer", 1]] },
  };
  for (const [what, change] of Object.entries(wrong)) {
    test(`is refused with ${what}`, async () => {
      expect(unpack(await pack({ ...tape, ...change }))).rejects.toThrow("not a lap this page can read");
    });
  }

  test("is refused in another format, or longer than any lap", async () => {
    expect(unpack((await pack(tape)).with(0, 2))).rejects.toThrow("not a lap this page can read");
    expect(unpack(new Uint8Array(32_769).fill(1))).rejects.toThrow("not a lap this page can read");
  });

  test("says so wherever its link breaks off", async () => {
    const link = toLink("", await pack(tape));
    for (let length = "#lap=".length + 1; length < link.length; length++) {
      expect((async () => unpack(fromLink(link.slice(0, length))))()).rejects.toThrow("The lap is incomplete. Copy the whole link");
    }
  });
});

describe("a recorded run", () => {
  test("repeats bit for bit, also with a rewind in it, and then the driver model takes the car on", async () => {
    const sim = await Sim.create({ rig, ecu, params: { ...ROLLING, engine: 2, dial_tc: 3, dial_abs: 7 } });
    const drive = (frames: number, turn: number, brake: number) => {
      for (let i = 0; i < frames; i++) {
        sim.set("in_steer", stepped(turn * Math.cos(sim.tick / 300)));
        sim.set("in_throttle", stepped(0.7 - brake));
        sim.set("in_brake", brake);
        sim.step(16);
      }
    };
    drive(200, 0.012, 0);
    const moment = sim.save();
    drive(100, 0.4, 0.5);
    sim.restore(moment);
    sim.set("in_steer", NaN);
    sim.set("dial_tc", 5);
    drive(250, 0.008, 0);
    drive(50, 0, 0.25);

    const received = await unpack(await pack(tapeOf(sim, ecu, { rewinds: 1, slow: false })));
    expect(received).toMatchObject({ ecu: ecu.sha, ticks: 8000, rewinds: 1, slow: false, setup: { venue: 0, engine: 2, dial_tc: 3, dial_abs: 7 } });
    expect(byHand(received)).toBe(true);
    const again = await Sim.create({ rig, ecu, params: { ...ROLLING, ...received.setup } });
    const repeat = repeater(received);
    const follow = (ticks: number) => {
      while (again.tick < ticks) {
        repeat(again);
        again.step();
      }
    };
    follow(5000);
    const middle = again.save();
    follow(6000);
    again.restore(middle);
    follow(8000);
    expect(again.fingerprint()).toBe(sim.fingerprint());
    // Two seconds later it is on the brakes for turn 1, at the speed the driver model aims for.
    follow(10_000);
    expect(Math.abs(again.get("speed") - again.get("target_speed"))).toBeLessThan(2);
  });

  test("counts as driven by hand only if a person steered from the first tick to the last", () => {
    expect(byHand({ ...tape, writes: [] })).toBe(false);
    expect(byHand({ ...tape, writes: [[16, "in_steer", 0]] })).toBe(false);
    expect(byHand({ ...tape, writes: [[0, "in_steer", 0], [16, "in_steer", NaN]] })).toBe(false);
    expect(byHand({ ...tape, writes: [[0, "in_steer", 0], [16, "in_throttle", 1]] })).toBe(true);
  });
});
