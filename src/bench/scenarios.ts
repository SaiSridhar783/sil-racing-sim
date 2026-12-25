// The requirements bench: every row of the table in docs/SPEC.md, section 8, in its order.

import { braking } from "./braking.ts";
import { engines } from "./engines.ts";
import { faults } from "./faults.ts";
import { laps } from "./laps.ts";
import { mechanical } from "./mechanical.ts";
import { powertrain } from "./powertrain.ts";
import type { Scenario } from "./scenario.ts";

export const SCENARIOS: readonly Scenario[] = [...braking, ...powertrain, ...faults, ...engines, ...mechanical, ...laps];
