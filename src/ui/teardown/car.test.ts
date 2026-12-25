import { describe, expect, test } from "bun:test";
import type { Matrix4, Vector3 } from "three";
import { fastener, fittedSystems, fixedSystems, shapesOf, sizesOf } from "./car.ts";
import { ENGINES } from "./engines.ts";
import type { Part, Place, System } from "./part.ts";

const VARIANTS: [string, () => System[]][] = [["every engine", fixedSystems], ...ENGINES.map(({ id }): [string, () => System[]] => [id, () => fittedSystems(sizesOf(id))])];

const matrixOf = ({ at }: Place, crank: number, apart: number): Matrix4 => (typeof at === "function" ? at(crank, apart) : at);
const finite = (numbers: readonly number[]) => numbers.every(Number.isFinite);
/** Which parts break a rule, by name. */
const breaking = (parts: readonly Part[], rule: (part: Part) => boolean) => parts.filter((part) => !rule(part)).map(({ group, name }) => `${group}: ${name}`);

for (const [variant, build] of VARIANTS) {
  describe(`the car with ${variant}`, () => {
    const systems = build();
    const parts = systems.flatMap((system) => system.parts);

    test("has parts, and each of them at least one place", () => {
      for (const system of systems) expect(system.parts.length).toBeGreaterThan(0);
      expect(breaking(parts, ({ places }) => places.length > 0)).toEqual([]);
    });

    test("puts every part somewhere, at every crank angle, together and apart", () => {
      expect(finite(systems.flatMap(({ origin, out }) => [...origin, ...out]))).toBe(true);
      expect(breaking(parts, ({ places }) => places.every((place) =>
        finite([...place.away, ...(place.out ?? [])]) && [0, 77, 400].every((crank) => [0, 0.5, 1].every((apart) => {
          const matrix = matrixOf(place, crank, apart);
          return finite(matrix.elements) && matrix.determinant() > 0;
        })),
      ))).toEqual([]);
    });

    test("has no two parts of the same name in a group", () => {
      for (const system of systems) {
        const names = system.parts.map(({ group, name }) => `${group}: ${name}`);
        expect(names.filter((name, i) => names.indexOf(name) !== i)).toEqual([]);
      }
    });

    test("leaves no copy of a part hidden in another one", () => {
      const spot = (place: Place, full: "away" | "out") => {
        const matrix = matrixOf(place, 0, full === "away" ? 1 : 0).clone();
        const move: Vector3 | undefined = place[full];
        if (move) matrix.elements.splice(12, 3, matrix.elements[12] + move.x, matrix.elements[13] + move.y, matrix.elements[14] + move.z);
        return matrix.elements.map((v) => Math.round(v * 1e4) + 0).join();
      };
      expect(breaking(parts, ({ places }) => (["away", "out"] as const).every((full) => new Set(places.map((place) => spot(place, full))).size === places.length))).toEqual([]);
    });

    test("tells the visitor what every part is there for", () => {
      expect(breaking(parts, ({ job, spec }) => spec.length > 0 && job.length > 10 && job.length <= 140)).toEqual([]);
    });
  });
}

test("the page and its workers count shapes alike", () => {
  const count = () => [...fixedSystems(), ...fittedSystems(sizesOf("v8"))].map((system) => [system.id, shapesOf(system).length]);
  expect(count()).toEqual(count());
});

test("fasteners are told from what they hold", () => {
  const kind = (name: string) => fastener({ name } as Part);
  expect(["Rod bolt", "Head stud", "Valve cover screw", "Wheel nut", "Sealing washer", "Wrist pin clip"].map(kind)).toEqual(["bolts", "bolts", "bolts", "nuts", "washers", "other fasteners"]);
  expect(["Piston", "Bolt circle flange", "Wrist pin"].map(kind)).toEqual([null, null, null]);
});
