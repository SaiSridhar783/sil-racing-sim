// One wheel, spinning about y with its outer face towards +y, and the brake behind it, which only turns with the steering.

import { type BufferGeometry, CylinderGeometry, LatheGeometry, Vector2 } from "three";
import { box, Parts } from "./parts.ts";

export const TYRES = [
  { radius: 0.34, width: 0.3, halfTrack: 0.84 },
  { radius: 0.354, width: 0.31, halfTrack: 0.83 },
] as const;
type Tyre = (typeof TYRES)[number];

const lathe = (outline: readonly (readonly [number, number])[], segments: number) =>
  new LatheGeometry(outline.map(([radius, y]) => new Vector2(radius, y)), segments);

export function buildWheel({ radius, width }: Tyre): BufferGeometry {
  const wheel = new Parts();
  const half = width / 2;
  wheel.add(
    lathe(
      [
        [0.25, -half + 0.004],
        [0.3, -half - 0.004],
        [radius - 0.022, -half + 0.01],
        [radius, -half + 0.036],
        [radius, half - 0.036],
        [radius - 0.022, half - 0.01],
        [0.306, half + 0.003],
        [0.285, half + 0.005],
        [0.25, half - 0.004],
      ],
      48,
    ),
    { colour: "#0b0b0c" },
  );
  const rim = { colour: "#33373d", metal: 0.8 };
  // Barrel, then the polished lip that catches the light.
  wheel.add(lathe([[0.232, -half + 0.03], [0.25, -half + 0.004], [0.256, -half + 0.004]], 40), rim);
  wheel.add(lathe([[0.226, -0.02], [0.226, half - 0.03], [0.24, half - 0.012]], 40), { colour: "#1a1c1f", metal: 0.6 });
  wheel.add(lathe([[0.24, half - 0.012], [0.251, half + 0.001], [0.257, half - 0.003]], 40), { colour: "#c3c8cd", metal: 1 });
  for (let i = 0; i < 10; i++) {
    const angle = (i * Math.PI) / 5;
    for (const spread of [-0.085, 0.085]) {
      const at = [Math.sin(angle) * 0.142, half - 0.047, Math.cos(angle) * 0.142] as const;
      wheel.add(box(0.026, 0.03, 0.2), rim, { at, turn: [0.13, angle + spread, 0] });
    }
  }
  wheel.add(new CylinderGeometry(0.075, 0.085, 0.03, 24), rim, { at: [0, half - 0.07, 0] });
  wheel.add(new CylinderGeometry(0.04, 0.05, 0.075, 6), { colour: "#c62828", metal: 0.7 }, { at: [0, half - 0.045, 0] });
  return wheel.build();
}

/** `brakes` marks the disc, which glows; the caliper does not. */
export function buildBrake(): BufferGeometry {
  const brake = new Parts();
  brake.add(new CylinderGeometry(0.195, 0.195, 0.034, 40), { colour: "#74757a", metal: 0.8, brakes: 1 }, { at: [0, 0.03, 0] });
  brake.add(new CylinderGeometry(0.105, 0.105, 0.05, 24), { colour: "#2b2d30", metal: 0.5 }, { at: [0, 0.03, 0] });
  brake.add(box(0.1, 0.1, 0.24), { colour: "#d9a413", metal: 0.2 }, { at: [0.165, 0.03, 0.03] });
  return brake.build();
}
