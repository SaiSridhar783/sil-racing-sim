// The job sheet inside the Teardown tab: which part comes out, what the workshop says about it, and the verdict.

import { make } from "../dom.ts";
import type { Job, TeardownSheet } from "../teardown/sheet.ts";
import type { Unit } from "../teardown/unit.ts";
import type { Selection } from "../teardown/view.ts";
import { type Case, type Finding, PRICES } from "./case.ts";
import { faultAt, nameOf } from "./faults.ts";
import { caseHeading, whatCanBreak } from "./list.ts";

/** What leads out of the garage. */
export interface Exits {
  backToRoad(): void;
  fitNew(): void;
  showOnPad(): void;
  nextCase(): void;
}

const button = (text: string, onclick: () => void, className = "") => make("button", { type: "button", className, onclick }, text);
const buttons = (...children: HTMLElement[]) => make("div", { className: "buttons" }, ...children);

export class Repair implements Job {
  readonly element = make("div");
  /** Stays in place, so that a screen reader reads out what appears in it. */
  private readonly report = make("div", { className: "finding" });
  /** What lies on the bench. */
  private finding: Finding | null = null;

  constructor(private readonly mystery: Case, private readonly garage: TeardownSheet, private readonly exits: Exits) {
    this.report.setAttribute("role", "status");
    this.fill();
  }

  offer({ item, copy }: Selection): readonly HTMLElement[] {
    const { mystery, garage } = this;
    if (mystery.state !== "open") return [];
    const fault = faultAt(item, copy);
    if (!fault) return [make("p", {}, "This part never breaks in this game.")];
    // "front left", or "front" for something that joins both sides, with the first copy that sits there.
    const places = new Map<string, number>();
    item.part.places.forEach((_, copy) => {
      const there = faultAt(item, copy);
      const where = there ? nameOf(there).slice(0, -there.kind.length).trim() : "";
      if (where && !places.has(where)) places.set(where, copy);
    });
    const which = places.size < 2 ? [] : [
      make("p", {}, "Which one?"),
      make("div", { className: "corners" }, ...[...places].map(([where, copy]) => {
        const pick = button(where, () => garage.select({ item, copy }));
        pick.setAttribute("aria-pressed", String(nameOf(fault).startsWith(where)));
        return pick;
      })),
    ];
    const price = mystery.wasOut(nameOf(fault)) ? "" : `, ${PRICES.part} min`;
    return [...which, buttons(button(`Take it out${price}`, () => this.lay(mystery.takeOut(item, copy)!), "main"))];
  }

  refresh(): void {
    // Escape and the path above the panel clear the bench too. A verdict stays.
    if (this.finding && this.mystery.state === "open" && !this.garage.onBench) this.lay(null);
  }

  /** The visitor wants to be told. */
  tell(): void {
    this.lay(this.mystery.giveUp());
  }

  private lay(finding: Finding | null): void {
    this.finding = finding;
    if (finding) this.garage.layOut(finding.unit, finding.look);
    else this.garage.putBack();
    this.garage.renew();
    this.fill();
    this.element.scrollIntoView({ block: "nearest" });
  }

  private fill(): void {
    const { mystery, finding, garage, exits } = this;
    this.report.replaceChildren(...(finding ? [make("h3", {}, finding.heading), ...finding.text.map((text) => make("p", {}, text))] : []));
    this.element.replaceChildren(caseHeading(mystery), this.report, ...(finding ? [this.ways(finding)] : [
      make("p", {}, `Click the part you suspect, in the picture or in the list, and take it out. That costs ${PRICES.part} minutes, right or wrong.`),
      ...mystery.hints.map((hint) => make("p", { className: "hint" }, hint)),
      make("details", {}, make("summary", {}, "What can break"), whatCanBreak(mystery, (unit: Unit) => garage.show(unit))),
      buttons(
        button("Back to the road", exits.backToRoad),
        ...(mystery.hinted("place") ? [] : [button(`Hint, ${PRICES.place} min`, () => {
          mystery.hintPlace();
          this.fill();
        })])),
    ]));
  }

  private ways({ right }: Finding): HTMLElement {
    const { exits } = this;
    if (!right) return buttons(button("Put it back", () => this.lay(null), "main"));
    return buttons(button("Fit a new one and drive", exits.fitNew, "main"), button("Show it on the pad", exits.showOnPad), button("Next case", exits.nextCase));
  }
}
