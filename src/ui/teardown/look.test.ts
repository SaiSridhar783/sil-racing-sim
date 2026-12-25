import { beforeAll, expect, test } from "bun:test";
import { BoxGeometry, type BufferGeometry, type InterleavedBufferAttribute } from "three";
import { BURNT, DIRTY, OILY, wear } from "./look.ts";
import { pack, readyToPack, unpack } from "./pack.ts";
import { FINISH, SKINS, solid } from "./shapes.ts";

let clean: BufferGeometry;
beforeAll(async () => {
  await readyToPack();
  clean = unpack(pack(solid(new BoxGeometry(), FINISH.steel)));
});

const bytes = (attribute: unknown) => [...((attribute as InterleavedBufferAttribute).data.array as Uint8Array)];
/** The bytes of the first point: colour, finish, skin. */
const first = (attributes: Record<string, unknown>) => ["color", "finish", "skin"].map((name) => bytes(attributes[name]).slice(0, 3));

test("wear changes the bytes it is about and no others", () => {
  const [color, finish, skin] = first(clean.attributes);
  expect(first(wear(clean, OILY))).toEqual([color.map((byte) => Math.round(byte * 0.35)), [finish[0], Math.round(0.12 * 255), finish[2]], skin]);
  expect(first(wear(clean, DIRTY))).toEqual([color, finish, [skin[0], 255 - Math.round(0.9 * 255), skin[2]]]);
  expect(first(wear(clean, BURNT))).toEqual([color, finish, [SKINS.indexOf("heated"), skin[1], Math.round(0.55 * 255)]]);
});

test("the healthy surface stays as it was", () => {
  const before = first(clean.attributes);
  wear(clean, { ...OILY, ...DIRTY, ...BURNT });
  expect(first(clean.attributes)).toEqual(before);
});
