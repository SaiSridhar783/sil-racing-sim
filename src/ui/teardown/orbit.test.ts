import { expect, test } from "bun:test";
import { Sphere, Vector3 } from "three";
import { Orbit } from "./orbit.ts";

const ENGINE = new Sphere(new Vector3(-0.7, 0, 0.35), 0.6);

function framed(): Orbit {
  const orbit = new Orbit();
  orbit.resize(1.5);
  orbit.flyTo(ENGINE);
  rest(orbit);
  return orbit;
}

function rest(orbit: Orbit): void {
  let pictures = 0;
  while (orbit.update(1 / 60)) if (++pictures > 600) throw new Error("the camera never comes to rest");
}

const onScreen = (orbit: Orbit, point: Vector3) => point.clone().project(orbit.camera);

test("a frame fills the picture and sits in its middle", () => {
  const orbit = framed();
  const { x, y } = onScreen(orbit, ENGINE.center);
  expect(Math.hypot(x, y)).toBeLessThan(1e-6);
  const up = new Vector3().setFromMatrixColumn(orbit.camera.matrixWorld, 1);
  expect(onScreen(orbit, ENGINE.center.clone().addScaledVector(up, ENGINE.radius)).y).toBeWithin(0.9, 1.2);
});

test("zooming in keeps what is under the pointer there", () => {
  const orbit = framed();
  const bolt = new Vector3(-0.5, 0.2, 0.6);
  const before = onScreen(orbit, bolt);
  for (let i = 0; i < 20; i++) orbit.zoom(0.8, bolt);
  rest(orbit);
  const after = onScreen(orbit, bolt);
  expect(orbit.camera.position.distanceTo(bolt)).toBeLessThan(0.05);
  expect(after.x).toBeCloseTo(before.x, 3);
  expect(after.y).toBeCloseTo(before.y, 3);
});

test("zooming without a pointer keeps the middle", () => {
  const orbit = framed();
  orbit.zoom(0.3);
  rest(orbit);
  const { x, y } = onScreen(orbit, ENGINE.center);
  expect(Math.hypot(x, y)).toBeLessThan(1e-6);
});

test("neither wheel nor hand can lose the car", () => {
  const orbit = framed();
  for (let i = 0; i < 100; i++) orbit.zoom(1.5);
  for (let i = 0; i < 100; i++) orbit.pan(500, 500, 700);
  rest(orbit);
  const { x, y } = onScreen(orbit, ENGINE.center);
  expect(Math.max(Math.abs(x), Math.abs(y))).toBeLessThan(1);
});

test("when things move apart they keep their place in the picture", () => {
  const orbit = framed();
  orbit.turn(0.4, 0.2);
  orbit.pan(80, -30, 700);
  rest(orbit);
  const before = onScreen(orbit, ENGINE.center);
  const wider = new Sphere(new Vector3(-0.7, 0, 1.1), 1.8);
  orbit.follow(wider);
  rest(orbit);
  const after = onScreen(orbit, wider.center);
  expect(after.x).toBeCloseTo(before.x, 3);
  expect(after.y).toBeCloseTo(before.y, 3);
});
