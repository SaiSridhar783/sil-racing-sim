import { beforeAll, describe, expect, test } from "bun:test";
import { type BufferGeometry, Vector3 } from "three";
import { type Packed, pack, readyToPack, STRAY, unpack } from "./pack.ts";
import { box, carve, drum, prepare, sculpt } from "./sculpt.ts";
import { bolt, FINISH, gear, solid, spring } from "./shapes.ts";

beforeAll(async () => {
  await prepare(await WebAssembly.compile(await Bun.file(new URL("../../../builds/sculpt.wasm", import.meta.url)).arrayBuffer()));
  await readyToPack();
});

const SHAPES: Record<string, () => BufferGeometry> = {
  bolt: () => bolt(8, 45, "twelve"),
  gear: () => solid(gear(31, 0.05, 0.02, 0.01), FINISH.steel),
  spring: () => solid(spring(0.015, 0.002, 7, 0.05), FINISH.steel),
  casting: () => sculpt(carve(0.004, box([0.1, 0.08, 0.05], 0.006), drum([0, 0, -0.1], [0, 0, 0.1], 0.02)), { machined: [box([0.2, 0.2, 0.01], 0, [0, 0, 0.025])] }),
};

/** The corners of some triangles, one after the other. */
function corners(shape: BufferGeometry, from = 0, count = shape.index?.count ?? shape.getAttribute("position").count) {
  return Array.from({ length: count }, (_, i) => {
    const at = shape.index ? shape.index.getX(from + i) : i;
    const read = (name: string) => new Vector3().fromBufferAttribute(shape.getAttribute(name), at);
    return { at: read("position"), normal: read("normal").normalize(), color: read("color"), finish: read("finish") };
  });
}

/** Space in cubes of a tenth of a millimetre, to find neighbours quickly. */
const cube = ({ x, y, z }: Vector3) => [x, y, z].map((v) => Math.floor(v * 1e4)).join();
const AROUND = [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => new Vector3(x, y, z).multiplyScalar(1e-5))));

const levelsOf = (packed: Packed) => ({ shape: unpack(packed), levels: packed.levels });

describe("packing", () => {
  for (const [name, make] of Object.entries(SHAPES)) {
    test(`keeps a ${name} intact`, () => {
      const made = make();
      const { shape, levels } = levelsOf(pack(made));
      const before = corners(made);
      const after = corners(shape, 0, levels[0].count);
      expect(after.length).toBe(before.length);
      expect(shape.getAttribute("position").count).toBeLessThan(before.length);
      const near = Map.groupBy(before, ({ at }) => cube(at));
      for (const { at, normal, color, finish } of after) {
        const neighbours = [...new Set(AROUND.map((step) => cube(at.clone().add(step))))].flatMap((name) => near.get(name) ?? []);
        const twin = neighbours.find((corner) =>
          corner.at.distanceTo(at) < 1e-5 && corner.normal.angleTo(normal) < Math.PI / 180 && corner.color.distanceTo(color) < 0.01 && corner.finish.distanceTo(finish) < 0.01);
        expect(twin).toBeDefined();
      }
    });

    test(`draws a distant ${name} with fewer triangles of about the same size`, () => {
      const { shape, levels } = levelsOf(pack(make()));
      const { center, radius } = shape.boundingSphere!;
      expect(levels.length).toBe(STRAY.length);
      expect(levels[2].count).toBeLessThan(levels[0].count);
      levels.slice(1).forEach(({ start, count }, i) => {
        expect(count).toBeLessThanOrEqual(levels[i].count);
        const reach = Math.max(...corners(shape, start, count).map(({ at }) => at.distanceTo(center)));
        expect(reach).toBeGreaterThan(radius * 0.9);
      });
    });
  }
});
