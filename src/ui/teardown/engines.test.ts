import { expect, test } from "bun:test";
import { ENGINES, layOut, litres, slider } from "./engines.ts";

const engine = (id: string) => ENGINES.find((spec) => spec.id === id)!;

test("every cylinder fires once in two turns, at the intervals of the real engine", () => {
  const uneven: Record<string, number[]> = { v10: [90, 54] };
  for (const spec of ENGINES) {
    const { cylinders } = layOut(spec);
    const fires = spec.firing.map((index) => cylinders[index].fires);
    const gaps = fires.map((angle, i) => (i + 1 < fires.length ? fires[i + 1] : fires[0] + 720) - angle);
    const expected = uneven[spec.id] ?? [720 / spec.firing.length];
    expect(new Set(spec.firing).size).toBe(spec.firing.length);
    expect(gaps).toEqual(gaps.map((_, i) => expected[i % expected.length]));
  }
});

test("a cylinder fires with its piston at the top", () => {
  for (const spec of ENGINES) {
    for (const cylinder of layOut(spec).cylinders) {
      const { across, wristPin } = slider(spec.stroke, 0.15, cylinder, cylinder.fires);
      expect(across).toBeCloseTo(0, 9);
      expect(wristPin).toBeCloseTo(spec.stroke / 2 + 0.15, 9);
    }
  }
});

test("displacement matches the real engines", () => {
  const real = { "flat-6": 4.19, v6: 2.99, v8: 6.21, v10: 5.2, v12: 5.94, i6: 2.99, i4: 1.98 };
  for (const [id, size] of Object.entries(real)) expect(litres(engine(id))).toBeCloseTo(size, 1);
});

test("opposed pistons of the flat-six move apart together", () => {
  const spec = engine("flat-6");
  const { cylinders } = layOut(spec);
  for (const crank of [0, 40, 200]) {
    const [left, right] = [cylinders[0], cylinders[3]].map((cylinder) => slider(spec.stroke, 0.14, cylinder, crank).wristPin);
    expect(left).toBeCloseTo(right, 9);
  }
});

test("neighbouring bores do not overlap", () => {
  for (const spec of ENGINES) {
    const { cylinders } = layOut(spec);
    for (const a of cylinders) for (const b of cylinders) if (a !== b && a.bank === b.bank) expect(Math.abs(a.x - b.x)).toBeGreaterThan(spec.bore);
  }
});
