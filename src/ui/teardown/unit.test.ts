import { expect, test } from "bun:test";
import { fittedSystems, fixedSystems, sizesOf } from "./car.ts";
import type { System } from "./part.ts";
import { cornerOf, holds } from "./unit.ts";

const car: readonly System[] = [...fixedSystems(), ...fittedSystems(sizesOf("flat-6"))];
const find = (id: string, name: string) => {
  const system = car.find((each) => each.id === id)!;
  return { system, part: system.parts.find((each) => each.name === name)! };
};
const corners = (id: string, name: string) => {
  const { system, part } = find(id, name);
  return part.places.map((place) => cornerOf(system, place));
};

test("a copy belongs to the corner it sits in", () => {
  expect(corners("suspension", "Damper body")).toEqual(["fl", "fr", "rl", "rr"]);
  expect(corners("brakes", "Front left brake disc")).toEqual(["fl"]);
  expect(corners("brakes", "Front brake pad")).toEqual(["fl", "fl", "fr", "fr"]);
  expect(corners("driveline", "Driveshaft")).toEqual(["rl", "rr"]);
});

test("the engine has no corners", () => {
  const engine = car.find(({ id }) => id === "engine")!;
  expect(new Set(engine.parts.flatMap((part) => part.places.map((place) => cornerOf(engine, place))))).toEqual(new Set([null]));
});

test("a unit holds its own copies and no others", () => {
  const rod = find("suspension", "Damper rod");
  const unit = { system: "suspension", parts: ["Damper rod", "Damper body"], corners: ["fl"] as const };
  expect(rod.part.places.map((_, copy) => holds(unit, rod, copy))).toEqual([true, false, false, false]);
  expect(holds(unit, find("suspension", "Main spring"), 0)).toBe(false);
  expect(rod.part.places.every((_, copy) => holds({ ...unit, corners: [] }, rod, copy))).toBe(true);
});
