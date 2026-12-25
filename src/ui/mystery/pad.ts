// Four short tests on the pad that show what a road hides: the healthy car and the broken one do exactly the same.

import type { Script } from "../../bench/runs.ts";
import type { Run, Scenario } from "../../bench/scenario.ts";
import type { Sim } from "../../host/sim.ts";
import type { QuantityName } from "../quantities.ts";
import type { Fault, PadTestName } from "./faults.ts";

interface PadTest {
  title: string;
  /** What the test is good for. */
  shows: string;
  chart: QuantityName;
  params: Run["params"];
  seconds: number;
  drive: Script;
  /** Words the result of one car. Without it the session does. */
  outcome?: (sim: Sim) => string;
}

const aside = (sim: Sim) => {
  const y = sim.get("y");
  return Math.abs(y) < 0.5 ? "straight ahead" : `${Math.abs(y).toFixed(0)} m to the ${y > 0 ? "left" : "right"}`;
};
/** Sets inputs at these moments, in milliseconds. */
const at = (moments: Readonly<Record<number, Run["params"]>>): Script => (sim, ms) => {
  for (const [name, value] of Object.entries(moments[ms] ?? {})) sim.set(name as "in_steer", value);
};

export const PAD_TESTS: Readonly<Record<PadTestName, PadTest>> = {
  brake: {
    title: "Brake hard", shows: "Brakes, dampers, wheel sensors",
    chart: "brakePressure", params: { start_speed: 55 }, seconds: 7,
    drive: at({ 1000: { in_throttle: 0, in_brake: 1 } }),
  },
  pull: {
    title: "Full throttle, then lift", shows: "Engine and electrics",
    chart: "engine", params: { start_speed: 15 }, seconds: 8,
    drive: at({ 500: { in_throttle: 1 }, 5000: { in_throttle: 0 } }),
  },
  straight: {
    title: "Hands off the wheel", shows: "Steering, springs, tyres, wing",
    chart: "steering", params: { start_speed: 50 }, seconds: 7,
    drive: at({ 3000: { in_steer: 0 } }), outcome: aside,
  },
  swerve: {
    title: "One quick swerve", shows: "Anti-roll bars",
    chart: "lean", params: { start_speed: 35 }, seconds: 5,
    drive: at({ 1000: { in_steer: 0.05 }, 1500: { in_steer: -0.05 }, 2000: { in_steer: 0 } }), outcome: aside,
  },
};

/** By now every fault has grown to its full size, and the alternator fails in the middle of a test. */
const BROKEN_FOR = 32_000;

/** Run 0 is a healthy car, run 1 the one with the fault, which may be none. */
export function onPad(name: PadTestName, fault: Pick<Fault, "act"> | null): Scenario {
  const { title, params, seconds, drive } = PAD_TESTS[name];
  const run = { params: { venue: 1, ...params }, seconds };
  return {
    id: `PAD-${name}`, title, requirement: "", record: [], judge: () => [],
    runs: [
      { ...run, label: "the healthy one", script: drive },
      {
        ...run, label: "yours",
        script(sim, ms) {
          fault?.act(sim, ms + BROKEN_FOR);
          drive(sim, ms);
        },
      },
    ],
  };
}
