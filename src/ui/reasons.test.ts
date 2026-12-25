import { beforeAll, describe, expect, test } from "bun:test";
import { WHEELS } from "../bench/measures.ts";
import { Player } from "../bench/scenario.ts";
import { SCENARIOS } from "../bench/scenarios.ts";
import { type Build, openBuild } from "../host/firmware.ts";
import { REASON, type ReasonName } from "../host/reasons.gen.ts";
import { Sim } from "../host/sim.ts";
import { compare, howItKnowsTheSpeed, sentences, shortName, type Subject, subjectOf, WORDS } from "./reasons.ts";
import { type Instant, Recorder } from "./recorder.ts";

const SUBJECTS: readonly Subject[] = [...WHEELS, "engine"];
/** Also a minus in front of a zero, and one where a sentence already says "slower". */
const BROKEN = /NaN|undefined|null|Infinity|(^| )-0(\.0)?( |$)|slower.*-\d|by -\d/;

const load = async (name: string) =>
  openBuild(name, await Bun.file(new URL(`../../builds/${name}.wasm`, import.meta.url)).arrayBuffer());

let rig: Build;
let ecu: Build;
beforeAll(async () => {
  [rig, ecu] = await Promise.all([load("rig"), load("ecu")]);
});

/** Every recorded moment of one run of a scenario, in turn. */
async function* moments(id: string, run = 0): AsyncGenerator<Instant> {
  const sim = await Sim.create({ rig, ecu });
  const recorder = new Recorder(sim);
  const player = new Player(SCENARIOS.find((scenario) => scenario.id === id)!.runs[run], sim, []);
  while (!player.ended) {
    player.advance(1);
    recorder.record();
    if (sim.tick % 2 === 1) yield recorder.at(sim.tick)!;
  }
}

async function momentAt(tick: number, id: string, run = 0): Promise<Instant> {
  for await (const instant of moments(id, run)) if (instant.tick === tick) return instant;
  throw new Error(`${id} ends before ${tick}`);
}

describe("every moment can be told", () => {
  for (const id of ["ABS-1", "WSS-1", "TRC-1", "REV-1", "COM-5", "PWR-1"]) {
    test(id, async () => {
      const broken = new Set<string>();
      const seen = new Set<ReasonName>();
      for await (const instant of moments(id)) {
        const { firmware } = instant;
        Object.values(firmware?.why ?? {}).forEach((why) => seen.add(why));
        for (const subject of SUBJECTS) {
          const texts = compare(instant, subject).flatMap((row) => Object.values(row));
          if (firmware) texts.push(...sentences(firmware, subject), howItKnowsTheSpeed(firmware) ?? "");
          for (const text of texts) if (BROKEN.test(text)) broken.add(`${instant.tick} ${subject}: ${text}`);
        }
      }
      expect([...broken]).toEqual([]);
      expect(seen.size).toBeGreaterThan(5);
    });
  }

  test("every reason, with the numbers of an emergency stop", async () => {
    const { believed } = (await momentAt(2501, "ABS-1")).firmware!;
    for (const [why, [, sentence]] of Object.entries(WORDS)) {
      for (const wheel of WHEELS) expect(`${why}: ${sentence(believed, wheel)}`).not.toMatch(BROKEN);
    }
  });
});

test("whatever decides about a brake or the engine has a short name", () => {
  const between = (first: ReasonName, last: ReasonName) => REASON.slice(REASON.indexOf(first), REASON.indexOf(last) + 1);
  const listed = [...between("PedalDecides", "PowerUpRelease"), ...between("PedalRules", "NoGearYet")];
  expect(listed.length).toBe(26);
  for (const why of listed) expect(shortName(why)).toBeString();
});

test("the numbers in a sentence never contradict it", async () => {
  for await (const { truth, firmware } of moments("ABS-1")) {
    if (truth.vx < 3) break;
    for (const wheel of WHEELS) {
      const why = firmware!.why[`brake_${wheel}`];
      const numbers = sentences(firmware!, wheel)[0].match(/([\d.]+) % slower than the car.* ([\d.]+) %/)?.slice(1).map(Number);
      if (!numbers) continue;
      const [slower, target] = numbers;
      expect(why === "WheelTooSlow" ? slower - target : target - slower).toBeGreaterThanOrEqual(0);
    }
  }
});

test("a dead sensor is named, and the wheel's own speed is shown", async () => {
  const instant = await momentAt(2101, "WSS-1");
  expect(sentences(instant.firmware!, "fl")[1]).toStartWith("Its sensor is dead");
  expect(compare(instant, "fl")[1]).toMatchObject({ name: "Speed of this wheel, km/h", believed: "0.0" });
  expect(sentences(instant.firmware!, "fr")).toHaveLength(1);
  expect(compare(instant, "fr")).toHaveLength(4);
});

test("the difference is the one between the two numbers shown", async () => {
  const instant = await momentAt(2501, "ABS-1");
  const { truth, firmware } = instant;
  const told = { ...instant, truth: { ...truth, vx: 50, bar_fl: 49.6 }, firmware: { ...firmware!, believed: { ...firmware!.believed, car_speed: 49.79, caliper_bar_fl: 52.4 } } };
  expect(compare(told, "fl")[0]).toEqual({ name: "Car speed, km/h", believed: "179.2", truth: "180.0", difference: "-0.8" });
  expect(compare(told, "fl")[2]).toEqual({ name: "Pressure in the brake, bar", believed: "52", truth: "50", difference: "+2" });
  expect(compare({ ...told, firmware: null }, "fl")[2]).toMatchObject({ believed: "", truth: "50", difference: "" });
});

test("without a subject it is the front wheel with less pressure, or the engine off the brakes", async () => {
  const instant = await momentAt(2501, "ABS-1");
  const at = (master_bar: number, bar_fl: number, bar_fr: number) =>
    subjectOf({ ...instant, truth: { ...instant.truth, master_bar, bar_fl, bar_fr } });
  expect([at(80, 20, 60), at(80, 60, 20), at(80, 60, 60), at(0, 60, 20)]).toEqual(["fl", "fr", "fl", "engine"]);
});
