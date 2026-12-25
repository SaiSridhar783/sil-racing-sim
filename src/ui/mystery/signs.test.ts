// Every fault can be found: what the texts promise is measured here, on the cars, the road and the charts of the game.
// If a fault fails, change its size or its evidence in faults.ts, never what counts as visible.

import { beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { Script } from "../../bench/runs.ts";
import { Player } from "../../bench/scenario.ts";
import { type Build, openBuild } from "../../host/firmware.ts";
import { TROUBLE } from "../../host/names.gen.ts";
import type { Sim } from "../../host/sim.ts";
import { fitted, type Plot, QUANTITIES, type Quantity, type QuantityName, type Scale } from "../quantities.ts";
import { Session } from "../session.ts";
import { Trail } from "../trail.ts";
import { type Fault, FAULTS, nameOf, type PadTestName } from "./faults.ts";
import { onPad, PAD_TESTS } from "./pad.ts";

setDefaultTimeout(120_000);

/** Two lines this share of the scale apart can be told apart: 4 pixels of the 66 the smallest drawer has. */
const VISIBLE = 0.06;
/** Metres that make 3 pixels, on the road and on the pad. */
const PIXELS = { road: 12, pad: 4 };
/** So many metres of road have to show it. */
const ENOUGH = 100;
/** Tyres and brake pads need 30 to 45 s to show. */
const SECONDS = 62;
/** What the charts show of a pad test, metres. */
const ON_PAD = 250;

const plotsOf = (name: QuantityName): readonly Plot[] => (QUANTITIES[name] as Quantity).plots;
const PLOTS = Object.keys(QUANTITIES).flatMap((name) => [...plotsOf(name as QuantityName)]);
/** The driver's doing, not a fault. */
const REFUSED = 1 << TROUBLE.indexOf("DOWNSHIFT_REFUSED");

interface Drive {
  /** One value per metre. A trail forgets, so it is read while the car drives. */
  drawn: Map<Plot, number[]>;
  /** Trouble codes seen on the way, as bits. */
  codes: number;
  /** Metres to the left at the end, on the pad. */
  aside: number;
}

let session: Session;
let healthy: Drive;
beforeAll(async () => {
  const [rig, ecu] = await Promise.all(["rig", "ecu"].map(async (name): Promise<Build> =>
    openBuild(name, await Bun.file(new URL(`../../../builds/${name}.wasm`, import.meta.url)).arrayBuffer())));
  session = await Session.create(rig, ecu);
  healthy = onRoad(null);
});

function follow(sim: Sim, trail: Trail, ticks: number, step: () => void): Drive {
  const drawn = new Map(PLOTS.map((plot) => [plot, [] as number[]]));
  let codes = 0;
  let metre = trail.from;
  for (let tick = 0; tick < ticks; tick++) {
    step();
    trail.record();
    codes |= sim.get("ecu_dtc") & ~REFUSED;
    for (; metre <= trail.distance; metre++) for (const [plot, values] of drawn) values.push(trail.valueAt(plot, metre)!);
  }
  return { drawn, codes, aside: sim.get("y") };
}

/** From the rolling start, broken from 2 s. Car A of the game is a healthy car B, so one healthy drive serves for all. */
function onRoad(act: Script | null): Drive {
  session.investigate(null);
  const { sim, trail } = session.cars[1];
  return follow(sim, trail, SECONDS * 1000, () => {
    if (sim.tick >= 2000) act?.(sim, sim.tick - 2000);
    sim.step();
  });
}

const tested = new Map<string, Drive>();
function onTest(name: PadTestName, fault: Fault | null): Drive {
  const known = `${name} ${fault ? FAULTS.indexOf(fault) : "healthy"}`;
  if (!tested.has(known)) {
    const { sim } = session.cars[1];
    const player = new Player(onPad(name, fault).runs[1], sim, []);
    tested.set(known, follow(sim, new Trail(sim), PAD_TESTS[name].seconds * 1000, () => player.advance(1)));
  }
  return tested.get(known)!;
}

/** Metres on which two lines can be told apart, leaving out what is shorter than `shortest`. */
function apart(a: number[], b: number[], { low, high }: Scale, shortest: number): number {
  const drawn = (value: number) => Math.min(high, Math.max(low, value));
  let [metres, run] = [0, 0];
  for (let i = 0; i <= Math.min(a.length, b.length); i++) {
    if (i < Math.min(a.length, b.length) && Math.abs(drawn(a[i]) - drawn(b[i])) >= VISIBLE * (high - low)) run++;
    else {
      if (run >= shortest) metres += run;
      run = 0;
    }
  }
  return metres;
}

/** The most metres that any plot of a chart shows two drives apart. */
const onChart = (name: QuantityName, a: Drive, b: Drive) =>
  Math.max(...plotsOf(name).map((plot) => apart(a.drawn.get(plot)!, b.drawn.get(plot)!, plot.scale, PIXELS.road)));

/** The same on the pad, where the scale follows both lines of the last stretch. */
const onPadChart = (name: QuantityName, a: Drive, b: Drive) =>
  Math.max(...plotsOf(name).map((plot) => {
    const lines = [a, b].map((drive) => drive.drawn.get(plot)!);
    const from = Math.max(0, Math.max(...lines.map(({ length }) => length)) - ON_PAD);
    const [one, two] = lines.map((line) => line.slice(from));
    const seen = [...one, ...two];
    return apart(one, two, fitted(Math.min(...seen), Math.max(...seen), plot.least), PIXELS.pad);
  }));

/** One failure of each kind; both where front and rear, or left and right, are different faults. */
const EACH = [...Map.groupBy(FAULTS, (fault) => (/link|tie rod/.test(fault.kind) ? nameOf(fault) : fault.kind + fault.signs)).values()].map(([first]) => first);
/** The two faults of a sensor have the same name. */
const titleOf = (fault: Fault) => (fault.at.parts[0] === "Sensor bolt" ? `${nameOf(fault)}, loose` : nameOf(fault));
/** With SHOW=1 the measured values are printed. */
const show = (text: string) => process.env.SHOW && console.log(text);

describe("on the road", () => {
  for (const fault of EACH) {
    test(titleOf(fault), () => {
      const broken = onRoad(fault.act);
      if (fault.evidence === "codes") {
        show(`road   ${titleOf(fault)}: codes ${broken.codes.toString(2)}, healthy ${healthy.codes}`);
        expect([broken.codes !== 0, healthy.codes]).toEqual([true, 0]);
      } else {
        const metres = onChart(fault.evidence, broken, healthy);
        show(`road   ${titleOf(fault)}: ${fault.evidence} ${metres} m`);
        expect(metres).toBeGreaterThanOrEqual(ENOUGH);
      }
    });
  }
});

describe("on the pad", () => {
  for (const fault of EACH) {
    test(titleOf(fault), () => {
      const chart = fault.onPad ?? (fault.evidence === "codes" ? PAD_TESTS[fault.test].chart : fault.evidence);
      const [broken, sound] = [onTest(fault.test, fault), onTest(fault.test, null)];
      const metres = onPadChart(chart, broken, sound);
      show(`pad    ${titleOf(fault)}: ${fault.test}, ${chart} ${metres} m, codes ${broken.codes}`);
      if (fault.evidence === "codes") expect([broken.codes !== 0, sound.codes]).toEqual([true, 0]);
      else expect(metres).toBeGreaterThan(0);
    });
  }
});

describe("against what it is taken for", () => {
  for (const fault of EACH) {
    const { kind, shows } = fault.alike;
    const others = FAULTS.filter((each) => each.kind === kind);
    const other = others.find(({ at }) => at.corners[0] === fault.at.corners[0]) ?? others[0];
    test(`${titleOf(fault)}, not ${nameOf(other)}`, () => {
      const [one, two] = [onTest(fault.test, fault), onTest(fault.test, other)];
      const metres = shows === "codes" ? 0 : onPadChart(shows, one, two);
      show(`alike  ${titleOf(fault)} / ${nameOf(other)}: ${fault.test}, ${shows} ${metres} m, codes ${one.codes} ${two.codes}`);
      expect(shows === "codes" ? one.codes !== two.codes : metres > 0).toBe(true);
    });
  }
});

test("a bent link pulls the way the texts say", () => {
  const ends = ["front left tie rod", "front right tie rod", "rear left toe link", "rear right toe link"].map((name) =>
    onTest("straight", FAULTS.find((fault) => nameOf(fault) === name)!).aside - onTest("straight", null).aside);
  show(`links  ${ends.map((metres) => metres.toFixed(1))} m to the left`);
  expect(ends.map(Math.sign)).toEqual([1, -1, -1, 1]);
  for (const metres of ends) expect(Math.abs(metres)).toBeGreaterThan(5);
});

test("a healthy car stays inside every scale, so none was shrunk to pass", () => {
  for (const [name, { plots }] of Object.entries(QUANTITIES as Record<string, Quantity>)) {
    // Clipped in bends on purpose.
    if (name === "steering") continue;
    for (const plot of plots) {
      const values = healthy.drawn.get(plot)!;
      const inside = values.filter((value) => value >= plot.scale.low && value <= plot.scale.high).length / values.length;
      show(`scale  ${name}, ${plot.title}: ${(inside * 100).toFixed(1)} %`);
      expect(inside).toBeGreaterThan(0.95);
    }
  }
});
