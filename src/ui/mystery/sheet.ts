// The Mystery sheet: starts a case, passes on what the driver says, and offers every way to find out more.

import type { Sim } from "../../host/sim.ts";
import { make, write } from "../dom.ts";
import { EcuReport } from "../ecu-report.ts";
import type { QuantityName } from "../quantities.ts";
import type { Session } from "../session.ts";
import type { Unit } from "../teardown/unit.ts";
import { Case, PRICES } from "./case.ts";
import type { PadTestName } from "./faults.ts";
import { caseHeading, whatCanBreak } from "./list.ts";
import { PAD_TESTS } from "./pad.ts";
import { caseOfToday, isOfToday, remember, resultOfToday } from "./today.ts";

export interface MysteryActions {
  begin(next: Case): void;
  /** To the garage, at this part if one is given. */
  openCar(unit?: Unit): void;
  tellAnswer(): void;
  driveYourself(): void;
  test(name: PadTestName): void;
  toCircuit(): void;
  fitNew(): void;
  showChart(name: QuantityName): void;
  say(text: string): void;
}

const HOW = [
  "Watch or drive. The blue outline is the same car with the same driver and no fault. Some faults pull orange out of it, others show only on the charts.",
  "Compare. The charts show all four wheels, the ECU says how it is doing, and on the pad you can repeat one test.",
  `Open the car and take out the part. That costs ${PRICES.part} minutes, right or wrong.`,
];
const BEFORE = "Something breaks within 20 seconds of the start. If orange leaves the blue outline, that is the fault at work. If it does not, look at the charts.";
const LAST_CASE = 9999;

const button = (text: string, onclick: () => void, className = "") => make("button", { type: "button", className, onclick }, text);
const buttons = (...children: HTMLElement[]) => make("div", { className: "buttons" }, ...children);

export class MysterySheet {
  readonly element = make("div");
  current: Case | null = null;
  /** The part has been replaced: car B is healthy again. */
  fitted = false;
  /** The driver has said what it feels like. */
  private spoken = false;
  private onPad = false;
  private readonly driver = make("p", { className: "driver" });
  private readonly report = new EcuReport("What the ECU of the orange car says", false);
  private readonly messages = make("details", {}, make("summary", {}, "Live messages on the CAN bus"), this.report.trace.element);

  constructor(private readonly session: Session, private readonly actions: MysteryActions) {
    this.fill();
  }

  /** Another case, and not the same kind of fault twice in a row. */
  next(): void {
    const last = this.current;
    let next: Case;
    do next = new Case(1 + Math.floor(Math.random() * LAST_CASE), last === null);
    while (next.fault.kind === last?.fault.kind);
    this.begin(next);
  }

  private begin(next: Case): void {
    this.current = next;
    this.spoken = this.fitted = false;
    this.fill();
    this.actions.begin(next);
  }

  /** Every frame, because the bus only remembers the last 48 messages. */
  listen(): void {
    this.report.listen(this.car);
  }

  refresh(): void {
    const { current, session } = this;
    if (!current) return;
    const onPad = session.scene === "replay";
    if (onPad !== this.onPad) {
      this.onPad = onPad;
      this.fill();
    }
    if (!this.spoken && !this.fitted && session.scene === "mystery" && this.car.tick >= current.speaksAt) {
      this.spoken = true;
      this.actions.say(`Radio: "${current.fault.complaint}"`);
    }
    write(this.driver, this.spoken ? `The driver says: "${current.fault.complaint}"` : BEFORE);
    this.report.refresh(this.car);
  }

  /** What the case has cost, or how it ended, has changed. */
  fill(): void {
    const { current } = this;
    if (current && current.state !== "open" && isOfToday(current) && !resultOfToday()) remember(current);
    this.element.replaceChildren(...(!current ? this.invitation() : current.state === "open" ? this.open(current) : this.closed(current)));
  }

  private get car(): Sim {
    return this.session.cars[1].sim;
  }

  private invitation(): HTMLElement[] {
    return [
      make("p", {}, "Something on the orange car will break while it drives. You are not told what. Find the signs, take the car apart and pull out the part you suspect."),
      make("ol", { className: "how" }, ...HOW.map((step) => make("li", {}, step))),
      buttons(button("Start a case", () => this.next(), "main")),
      this.ofToday(),
    ];
  }

  private ofToday(): HTMLElement {
    const result = resultOfToday();
    return make("section", {}, make("h3", {}, "Fault of the day"),
      make("p", {}, result ? `${result} There is a new one tomorrow.` : "The same for everybody today."),
      ...(result ? [] : [buttons(button("Start the fault of the day", () => this.begin(caseOfToday())))]));
  }

  private open(current: Case): HTMLElement[] {
    const { actions, report } = this;
    const pay = (what: () => void) => () => {
      what();
      this.fill();
    };
    report.codes.hidden = !current.tested;
    return [
      caseHeading(current),
      this.driver,
      ...current.hints.map((hint) => make("p", { className: "hint" }, hint)),
      this.onPad
        ? buttons(button("Back to the circuit", actions.toCircuit, "main"), button("Open the car", () => actions.openCar()))
        : buttons(button("Open the car", () => actions.openCar(), "main"), button("Drive it yourself", actions.driveYourself)),
      make("section", {}, make("h3", { className: "case" }, "Repeat one test on the pad", make("small", {}, `${PRICES.pad} min each`)),
        make("div", { className: "tests" }, ...(Object.keys(PAD_TESTS) as PadTestName[]).map((name) => {
          const { title, shows } = PAD_TESTS[name];
          return make("button", { type: "button", onclick: pay(() => {
            current.testOnPad();
            actions.test(name);
          }) }, make("b", {}, title), make("small", {}, shows));
        }))),
      report.element,
      ...(current.tested ? [] : [buttons(button(`Plug in the tester, ${PRICES.codes} min`, pay(() => current.plugIn())))]),
      buttons(
        ...(current.hinted("chart") ? [] : [button(`Hint, ${PRICES.chart} min`, pay(() => {
          const chart = current.hintChart();
          if (chart) actions.showChart(chart);
        }))]),
        ...(current.hinted("chart") && !current.hinted("place") ? [button(`Hint, ${PRICES.place} min`, pay(() => current.hintPlace()))] : []),
        button("Show me the answer", actions.tellAnswer)),
      make("section", {}, make("h3", {}, "What can break"), whatCanBreak(current, actions.openCar)),
      this.messages,
    ];
  }

  private closed(current: Case): HTMLElement[] {
    const line = this.fitted ? "New part fitted. Orange should stay inside the blue outline now." : "The broken part is out. Fit a new one, and see whether that was all.";
    return [
      caseHeading(current),
      make("p", {}, line),
      buttons(
        ...(this.onPad ? [button("Back to the circuit", this.actions.toCircuit)] : []),
        ...(this.fitted ? [] : [button("Fit a new one and drive", this.actions.fitNew)]),
        button("Next case", () => this.next(), "main")),
      this.ofToday(),
    ];
  }
}
