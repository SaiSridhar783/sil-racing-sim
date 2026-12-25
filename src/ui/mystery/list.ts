// The list of what can break, the same on both sheets of the game.

import { make } from "../dom.ts";
import type { Unit } from "../teardown/unit.ts";
import type { Case } from "./case.ts";
import { KINDS } from "./faults.ts";

const capitalised = (text: string) => text[0].toUpperCase() + text.slice(1);

/** Always complete and in the same order, so it gives nothing away. A click shows the part in the car. */
export function whatCanBreak({ findings }: Case, show: (unit: Unit) => void): HTMLElement {
  const rows = KINDS.map(({ kind, does, at }) => {
    const fine = findings.filter(({ right, again, name }) => !right && !again && name.endsWith(kind)).map(({ name }) => name.slice(0, -kind.length).trim());
    const mark = fine.length === 0 ? [] : [make("em", {}, `${fine.filter(Boolean).join(", ")} fine`.trim())];
    return make("button", { type: "button", onclick: () => show({ ...at, corners: [] }) }, make("b", {}, capitalised(kind)), ...mark, make("small", {}, does));
  });
  return make("div", { className: "kinds" }, ...rows);
}

/** "Case 4821", and what it has cost so far. */
export const caseHeading = ({ title, minutes }: Case) =>
  make("h3", { className: "case" }, title, make("small", {}, `Workshop time ${minutes} min`));
