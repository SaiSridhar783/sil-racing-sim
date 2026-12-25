// The engine as the car sees it: one system, whichever of the seven is fitted.

import { accessories } from "./accessories.ts";
import { bottomEnd } from "./bottom-end.ts";
import { breathing } from "./breathing.ts";
import { CRANK } from "./fit.ts";
import type { System } from "./part.ts";
import type { Sizes } from "./sizes.ts";
import { topEnd } from "./top-end.ts";

export const engine = (sizes: Sizes): System => ({
  id: "engine",
  name: sizes.spec.name,
  origin: [CRANK.back - sizes.back, 0, CRANK.z],
  out: [0, 0, 1.25],
  parts: [...bottomEnd(sizes), ...topEnd(sizes), ...breathing(sizes), ...accessories(sizes)],
});
