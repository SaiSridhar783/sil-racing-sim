import { beforeAll, describe, expect, test, setDefaultTimeout } from "bun:test";
import { type BufferGeometry, Matrix4 } from "three";
import { type Casting, bar, box, carve, drum, extrusion, type Field, grown, hollow, hose, join, meet, moved, prepare, sculpt, spun } from "./sculpt.ts";
import type { Point } from "./shapes.ts";

// The large thin bodies take seconds when the computer is busy with the other checks.
setDefaultTimeout(60_000);

let memory: WebAssembly.Memory;

beforeAll(async () => {
  const module = await WebAssembly.compile(await Bun.file(new URL("../../../builds/sculpt.wasm", import.meta.url)).arrayBuffer());
  const instantiate = WebAssembly.instantiate;
  // Keeps hold of the memory that prepare() hides.
  WebAssembly.instantiate = (async (given: WebAssembly.Module) => {
    const instance = await instantiate(given);
    memory = instance.exports.memory as WebAssembly.Memory;
    return { exports: instance.exports };
  }) as unknown as typeof WebAssembly.instantiate;
  await prepare(module);
  WebAssembly.instantiate = instantiate;
});

/** Cubic millimetres inside, how many sides of triangles have no neighbour, and whether every number is one. */
function measure(shape: BufferGeometry) {
  const points = shape.getAttribute("position").array;
  let volume = 0;
  const sides = new Map<string, number>();
  for (let i = 0; i < points.length; i += 9) {
    const [a, b, c] = [0, 3, 6].map((k) => points.slice(i + k, i + k + 3));
    volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    for (const [from, to] of [
      [a, b],
      [b, c],
      [c, a],
    ]) {
      sides.set(`${from}|${to}`, (sides.get(`${from}|${to}`) ?? 0) + 1);
      sides.set(`${to}|${from}`, (sides.get(`${to}|${from}`) ?? 0) - 1);
    }
  }
  return {
    volume: volume * 1e9,
    open: [...sides.values()].filter((balance) => balance !== 0).length,
    finite: Object.values(shape.attributes).every((attribute) => (attribute.array as Float32Array).every(Number.isFinite)),
  };
}

const plate = box([0.1, 0.06, 0.02], 0);

describe("a casting", () => {
  test("has the volume of what it is made of", () => {
    const { volume, open, finite } = measure(sculpt(carve(0, plate, drum([0, 0, -0.02], [0, 0, 0.02], 0.01, 0))));
    const wanted = 100 * 60 * 20 - Math.PI * 100 * 20;
    expect(Math.abs(volume / wanted - 1)).toBeLessThan(0.005);
    expect(open).toBe(0);
    expect(finite).toBe(true);
  });

  test("faces straight up all over a milled face, up to the rims of its holes", () => {
    const shape = sculpt(carve(0, plate, drum([0, 0, -0.02], [0, 0, 0.02], 0.004, 0)), { machined: [plate] });
    const [points, normals] = [shape.getAttribute("position"), shape.getAttribute("normal")];
    let seen = 0;
    for (let i = 0; i < points.count; i += 3) {
      if ([0, 1, 2].some((k) => points.getZ(i + k) < 0.00999)) continue;
      seen++;
      for (let k = 0; k < 3; k++) expect(normals.getZ(i + k)).toBeGreaterThan(0.9999);
    }
    expect(seen).toBeGreaterThan(10);
  });

  test.each([3, 4, 6])("keeps a hole of %d mm radius round", (radius) => {
    const shape = sculpt(carve(0, plate, drum([0.01, 0.003, -0.02], [0.01, 0.003, 0.02], radius / 1000, 0)));
    const points = shape.getAttribute("position");
    const rim = new Set<string>();
    for (let i = 0; i < points.count; i++) {
      const out = Math.hypot(points.getX(i) - 0.01, points.getY(i) - 0.003);
      if (points.getZ(i) > 0.00999 && out < 0.008) {
        expect(Math.abs(out * 1000 - radius)).toBeLessThan(0.02);
        rim.add(`${points.getX(i)},${points.getY(i)}`);
      }
    }
    expect(rim.size).toBeGreaterThanOrEqual(16);
  });

  test("comes out the same every time", () => {
    const shape = () => sculpt(join(0.01, plate, bar([0, 0, 0], [0, 0, 0.05], 0.01, 0.006))).getAttribute("position").array;
    expect(shape()).toEqual(shape());
  });

  test("carries the marks of the tool around its bores", () => {
    const bore = drum([-0.1, 0, 0], [0.1, 0, 0], 0.02, 0);
    const shape = sculpt(carve(0, box([0.06, 0.06, 0.06], 0), bore), { machined: [bore] });
    const [normals, tangents] = [shape.getAttribute("normal"), shape.getAttribute("tangent")];
    for (let i = 0; i < normals.count; i++) {
      const inBore = Math.abs(normals.getY(i) * normals.getZ(i)) > 0.01;
      if (inBore) expect(Math.abs(tangents.getX(i))).toBeLessThan(0.01);
    }
  });
});

describe("odd bodies", () => {
  const panel: Point[] = [
    [-0.75, -0.4],
    [0.75, -0.4],
    [0.75, 0.4],
    [-0.75, 0.4],
  ];
  const washer: Point[] = [
    [0.02, 0],
    [0.03, 0],
    [0.03, 0.01],
    [0.02, 0.01],
  ];
  const bend: [number, number, number][] = [
    [0, 0, 0],
    [0.1, 0, 0],
    [0.1, 0.03, 0],
    [0, 0.03, 0],
  ];
  const nothing: Field = { ...join(0), low: [0, 0, 0], high: [0, 0, 0] };
  const bodies: Record<string, [Field, Casting?]> = {
    "a bar without length": [bar([0, 0, 0], [0, 0, 0], 0.01)],
    "a bar that ends in a point": [bar([0, 0, 0], [0.05, 0, 0], 0.01, 0)],
    "a block rounder than it is thick": [box([0.05, 0.05, 0.004], 0.01)],
    "a carving without holes": [carve(0.002, plate)],
    "an empty join taken away": [carve(0, plate, nothing)],
    "a wall thinner than a quarter of a cell": [hollow(box([0.06, 0.05, 0.04], 0.006), 0.0005)],
    "a sheet thinner than a cell": [box([0.1, 0.1, 0.001], 0)],
    "two blocks that only touch": [join(0, box([0.02, 0.02, 0.02], 0), box([0.02, 0.02, 0.02], 0, [0.02, 0, 0]))],
    "a cut that ends on a face": [carve(0, plate, box([0.02, 0.02, 0.02], 0))],
    "the same block twice": [meet(plate, plate)],
    "a small body with fine cells": [join(0.002, box([0.02, 0.02, 0.01]), drum([0, 0, 0], [0, 0, 0.012], 0.004)), { cell: 0.001 }],
    "a body smaller than a cell": [box([0.002, 0.002, 0.002], 0)],
    "a large thin body": [grown(extrusion(panel, 0, 0.002, 0), 0.0005), { cell: 0.006 }],
    "a ring": [spun(washer)],
    "a hose that turns back": [hose(bend, 0.008)],
    "a body turned and moved": [moved(plate, new Matrix4().makeRotationX(1).setPosition(0.3, 0, 0))],
  };

  test.each(Object.entries(bodies))("%s", (_, [body, casting]) => {
    const { volume, finite, open } = measure(sculpt(body, casting));
    expect(finite).toBe(true);
    expect(open).toBe(0);
    expect(volume).toBeGreaterThan(0);
  });

  test("a sheet of 2 mm keeps its thickness at cells of 6 mm", () => {
    const { volume, open } = measure(sculpt(extrusion(panel, 0, 0.002, 0), { cell: 0.006 }));
    expect(Math.abs(volume / (1500 * 800 * 2) - 1)).toBeLessThan(0.01);
    expect(open).toBe(0);
  });

  const wrong: Record<string, [() => Field, Casting, string]> = {
    "an empty join": [() => join(0.002), {}, "empty"],
    "a number that is none": [() => box([Number.NaN, 1, 1]), {}, "not finite"],
    "a drum without length": [() => join(0.002, plate, drum([0, 0, 0], [0, 0, 0], 0.01)), {}, "no length"],
    "no cell": [() => plate, { cell: 0 }, "a cell of 0 m"],
    "cells far too small": [() => box([2, 2, 2]), { cell: 1e-8 }, "too small"],
    "a body cut away entirely": [() => carve(0, plate, box([1, 1, 1])), {}, "nothing is left"],
  };
  test.each(Object.entries(wrong))("complains about %s and goes on", (_, [body, casting, complaint]) => {
    expect(() => sculpt(body(), casting)).toThrow(complaint);
    expect(measure(sculpt(plate)).open).toBe(0);
  });
});

test("memory stays the same over 200 castings", () => {
  const cast = (i: number) => sculpt(join(0.004, plate, drum([0, 0, 0], [0, 0, 0.02 + 0.0001 * (i % 20)], 0.015)), { machined: [plate] });
  for (let i = 0; i < 20; i++) cast(i);
  const before = memory.buffer.byteLength;
  for (let i = 0; i < 200; i++) cast(i);
  expect(memory.buffer.byteLength).toBe(before);
}, 60_000);
