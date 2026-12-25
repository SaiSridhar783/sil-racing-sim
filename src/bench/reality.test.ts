import { expect, test } from "bun:test";
import { openBuild } from "../host/firmware.ts";
import { Sim } from "../host/sim.ts";
import { PLANNED_LAP, REAL_LAP, REAL_LAPS } from "./reality.ts";

const load = async (name: string) => openBuild(name, await Bun.file(new URL(`../../builds/${name}.wasm`, import.meta.url)).arrayBuffer());

// Whether that is within the tolerance is in README and on the page. It is not asked here, because no firmware can change it.
test("the planned lap of Brands Hatch is the one that is published", async () => {
  const sim = await Sim.create({ rig: await load("rig"), ecu: await load("ecu"), params: { venue: 2 } });
  expect(sim.get("ideal_lap")).toBeCloseTo(PLANNED_LAP, 2);
});

test("the reference is the mean of the two official laps", () => {
  expect(REAL_LAPS.reduce((sum, { seconds }) => sum + seconds, 0) / REAL_LAPS.length).toBeCloseTo(REAL_LAP, 2);
});
