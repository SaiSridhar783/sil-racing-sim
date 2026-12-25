import { describe, expect, test } from "bun:test";
import { fittedSystems, fixedSystems, sizesOf } from "../teardown/car.ts";
import { cornerOf } from "../teardown/unit.ts";
import { FAULTS, nameOf, SYSTEM_WORDS } from "./faults.ts";

const car = [...fixedSystems(), ...fittedSystems(sizesOf("flat-6"))];
const systemOf = (id: string) => car.find((system) => system.id === id)!;
const kinds = new Set(FAULTS.map(({ kind }) => kind));

test("17 kinds and 45 ways to break the car", () => {
  expect([kinds.size, FAULTS.length]).toEqual([17, 45]);
});

test("every system is called by its name", () => {
  const ids = [...new Set(FAULTS.map(({ at }) => at.system))].sort();
  // The engine is called after what is fitted: "Flat-six".
  const names = ids.map((id) => (id === "engine" ? "Engine" : systemOf(id).name));
  expect(Object.keys(SYSTEM_WORDS)).toEqual(ids);
  expect(Object.values(SYSTEM_WORDS)).toEqual(names.map((name) => name[0].toLowerCase() + name.slice(1)));
});

test("every part exists in the car, in the corner where it breaks", () => {
  for (const fault of FAULTS) {
    const { system: id, parts, corners } = fault.at;
    const system = systemOf(id);
    const missing = parts.filter((name) => !system.parts.some((part) => part.name === name));
    expect({ fault: nameOf(fault), missing }).toEqual({ fault: nameOf(fault), missing: [] });
    const breaks = system.parts.filter(({ name }) => name === parts[0]);
    const seated = new Set(breaks.flatMap(({ places }) => places.map((place) => cornerOf(system, place))));
    expect({ fault: nameOf(fault), empty: corners.filter((corner) => !seated.has(corner)) }).toEqual({ fault: nameOf(fault), empty: [] });
  }
});

test("only the two faults of one sensor share a name", () => {
  const shared = [...Map.groupBy(FAULTS, nameOf)].filter(([, faults]) => faults.length > 1);
  expect(shared.map(([name]) => name)).toEqual(["fl", "fr", "rl", "rr"].map((_, i) => `${["front left", "front right", "rear left", "rear right"][i]} wheel speed sensor`));
});

describe("texts", () => {
  test("the driver names neither the part nor the corner", () => {
    for (const { kind, complaint } of FAULTS) {
      const said = complaint.toLowerCase().match(/[a-z-]+/g)!;
      const telling = [...kind.split(" "), "left", "right", "front", "rear"].filter((word) => said.includes(word));
      expect({ kind, telling }).toEqual({ kind, telling: [] });
    }
  });

  test("fit where they are shown", () => {
    const limits = { complaint: 90, does: 90, signs: 220, found: 140 } as const;
    for (const fault of FAULTS) {
      for (const [text, limit] of Object.entries(limits)) expect(fault[text as keyof typeof limits].length).toBeLessThanOrEqual(limit);
    }
  });

  test("one kind does one thing, and is told from another kind that is in the list", () => {
    for (const [kind, faults] of Map.groupBy(FAULTS, (fault) => fault.kind)) {
      expect(new Set(faults.map(({ does }) => does)).size).toBe(1);
      for (const { alike } of faults) expect(alike.kind !== kind && kinds.has(alike.kind)).toBe(true);
    }
  });
});
