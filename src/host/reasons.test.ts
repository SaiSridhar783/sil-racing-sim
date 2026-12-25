import { beforeAll, expect, test } from "bun:test";
import { type Build, openBuild } from "./firmware.ts";
import { DECIDED_AT, DECISIONS, REASON, REASONS_BYTES } from "./reasons.gen.ts";
import { Sim } from "./sim.ts";

const open = async (file: string) => openBuild(file, await Bun.file(new URL(`../../builds/${file}.wasm`, import.meta.url)).arrayBuffer());
let rig: Build;
beforeAll(async () => {
  rig = await open("rig");
});

const said = (sim: Sim) => Object.fromEntries(DECISIONS.map((decision, i) => [decision, REASON[sim.reasons()!.getUint8(4 + i)]]));

test("every reason is given in one place, and the source around it is at hand", () => {
  expect(Object.keys(DECIDED_AT)).toEqual(REASON.slice(1) as unknown as string[]);
  for (const [name, { code }] of Object.entries(DECIDED_AT)) expect(code).toContain(`Reason::${name}`);
});

test("asking changes nothing", async () => {
  const ecu = await open("ecu");
  const [asked, left] = await Promise.all([0, 1].map(() => Sim.create({ rig, ecu, params: { venue: 1, start_speed: 50 } })));
  for (let ms = 0; ms < 5000; ms++) {
    for (const sim of [asked, left]) {
      if (ms === 1000) sim.set("in_brake", 1);
      sim.step();
    }
    expect(asked.reasons()!.byteLength).toBe(REASONS_BYTES);
  }
  expect(asked.fingerprint()).toBe(left.fingerprint());
});

test("every firmware that comes with the page explains itself", async () => {
  for (const file of ["ecu", "defects/abs-left-right-swapped", "defects/crc-ignored", "defects/traction-sign-flipped"]) {
    const sim = await Sim.create({ rig, ecu: await open(file), params: { venue: 1, start_speed: 40 } });
    sim.step(1000);
    expect({ file, ...said(sim) }).toMatchObject({ file, brake_fl: "PedalDecides", speed: "FrontWheels" });
  }
});

test("without power there is nobody to ask", async () => {
  const sim = await Sim.create({ rig, ecu: await open("ecu"), params: { venue: 1, start_speed: 40 } });
  expect(sim.reasons()).toBeNull();
  sim.step(1000);
  sim.rebootEcu(100);
  sim.step(50);
  expect(sim.reasons()).toBeNull();
  sim.step(100);
  expect(sim.reasons()).not.toBeNull();
});
