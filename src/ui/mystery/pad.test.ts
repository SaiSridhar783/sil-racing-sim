import { beforeAll, expect, test } from "bun:test";
import { Player } from "../../bench/scenario.ts";
import { type Build, openBuild } from "../../host/firmware.ts";
import { Sim } from "../../host/sim.ts";
import type { PadTestName } from "./faults.ts";
import { onPad, PAD_TESTS } from "./pad.ts";

const load = async (name: string): Promise<Build> =>
  openBuild(name, await Bun.file(new URL(`../../../builds/${name}.wasm`, import.meta.url)).arrayBuffer());
let sim: Sim;
beforeAll(async () => {
  sim = await Sim.create({ rig: await load("rig"), ecu: await load("ecu") });
});

const names = Object.keys(PAD_TESTS) as PadTestName[];

test("without a fault both cars do the same to the last bit", () => {
  for (const name of names) {
    const ends = onPad(name, null).runs.map((run) => {
      const player = new Player(run, sim, []);
      player.advance(Infinity);
      return sim.fingerprint();
    });
    expect({ name, same: ends[0] === ends[1] }).toEqual({ name, same: true });
  }
});

test("each test does what its name says", () => {
  const drive = (name: PadTestName, record: "speed" | "gear" | "ay") => {
    const player = new Player(onPad(name, null).runs[0], sim, [record]);
    player.advance(Infinity);
    return player.log()[record];
  };
  expect(drive("brake", "speed").at(-1)!).toBeLessThan(0.3);
  const pull = drive("pull", "speed");
  expect(pull[4999]).toBeGreaterThan(pull[499] + 10);
  expect(pull[7999]).toBeLessThan(pull[4999]);
  expect(new Set(drive("pull", "gear")).size).toBeGreaterThan(2);
  drive("straight", "speed");
  expect(Math.abs(sim.get("y"))).toBeLessThan(1);
  const swerve = drive("swerve", "ay");
  expect(Math.max(...swerve.map(Math.abs))).toBeGreaterThan(6);
  expect(sim.get("speed")).toBeGreaterThan(25);
});
