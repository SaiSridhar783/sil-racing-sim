// Prove: the requirements bench inside the page. Web workers play the scenarios, so the picture never waits for them.

import source from "../../builds/bench-worker.js" with { type: "text" };
import type { Answer, Task } from "../bench/page-worker.ts";
import { PLANNED_LAP, REAL_LAP, REAL_LAPS, TOLERANCE } from "../bench/reality.ts";
import { type Check, passed, type Scenario } from "../bench/scenario.ts";
import { SCENARIOS } from "../bench/scenarios.ts";
import type { Build } from "../host/firmware.ts";
import { choice, make, write } from "./dom.ts";

/** The scenarios with something to see from outside the car. */
const WATCHABLE = /^(ABS|TRC|BRK|LAP)-|^WSS-1$/;
/** Leaves the other half of the processor to the picture. */
const WORKERS = Math.max(1, navigator.hardwareConcurrency >> 1);
export const SCRIPT = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));

/** Longest first, or one worker would still be driving a lap when the others have finished. */
const seconds = ({ runs }: Scenario) => runs.reduce((sum, run) => sum + run.seconds, 0);
const ORDER = SCENARIOS.map((_, index) => index).sort((a, b) => seconds(SCENARIOS[b]) - seconds(SCENARIOS[a]));

const number = (value: number) =>
  value === Infinity ? "never" : Math.abs(value) >= 1000 ? value.toFixed(0) : String(Number(value.toPrecision(4)));

/** Says it either way: a miss is published like a hit. */
function againstReality(): string {
  const off = PLANNED_LAP / REAL_LAP - 1;
  const percent = (share: number) => `${(100 * Math.abs(share)).toFixed(1)} %`;
  return `On Brands Hatch this car's planned lap is ${PLANNED_LAP} s. Two real Porsche 911 GT3 R qualified in ${REAL_LAPS.map(({ seconds }) => seconds.toFixed(2)).join(" and ")} s, dry. ` +
    `Ours is ${percent(off)} ${off < 0 ? "faster" : "slower"} than their mean, ${Math.abs(off) > TOLERANCE ? "outside" : "within"} the ${percent(TOLERANCE)} we allowed before we built the circuit. Nothing was tuned to it.`;
}

export class ProveSheet {
  readonly element = make("div");
  private readonly rows = SCENARIOS.map((scenario) => this.row(scenario));
  private readonly summary = make("p", { className: "summary" });
  private readonly progress = make("progress", { max: SCENARIOS.length, value: 0 });
  private readonly start = make("button", { type: "button", className: "main", onclick: () => this.toggle() });
  private readonly firmware = choice("Firmware to test", {}, () => this.reset());
  private workers: Worker[] = [];
  private done = 0;
  private failures = 0;

  constructor(
    private readonly rig: Build,
    private readonly builds: readonly Build[],
    private readonly watch: (scenario: Scenario, build: Build) => void,
  ) {
    this.summary.setAttribute("role", "status");
    this.progress.setAttribute("aria-label", "Requirements tested");
    this.element.append(
      make("p", {}, `${SCENARIOS.length} requirements, each tested by driving the car with this firmware. Open one to see what was measured and why the limit is where it is.`),
      this.firmware.row, make("div", { className: "buttons" }, this.start), this.progress, this.summary,
      ...this.rows.map(({ element }) => element),
      make("section", {}, make("h3", {}, "Against a real car"), make("p", {}, againstReality())),
    );
    this.refreshBuilds();
    this.reset();
  }

  refreshBuilds(): void {
    const { select } = this.firmware;
    const chosen = select.selectedIndex;
    select.replaceChildren(...this.builds.map((build, i) => make("option", { value: String(i) }, build.name)));
    select.selectedIndex = Math.max(0, chosen);
  }

  private get build(): Build {
    return this.builds[this.firmware.select.selectedIndex];
  }

  private toggle(): void {
    if (this.workers.length > 0) return this.reset();
    this.reset();
    write(this.start, "Stop");
    write(this.summary, "Testing");
    const waiting = ORDER.values();
    this.workers = Array.from({ length: WORKERS }, () => this.employ(waiting));
  }

  /** Starts a worker that takes one scenario after the other until none is waiting. */
  private employ(waiting: Iterator<number>): Worker {
    const worker = new Worker(SCRIPT);
    const send = (task: Task) => worker.postMessage(task);
    const takeNext = () => {
      const { value, done } = waiting.next();
      if (!done) send(value);
    };
    worker.onmessage = ({ data }: MessageEvent<Answer>) => {
      takeNext();
      this.report(data);
    };
    send({ rig: this.rig, ecu: this.build });
    takeNext();
    return worker;
  }

  private reset(): void {
    for (const worker of this.workers) worker.terminate();
    this.workers = [];
    this.done = this.failures = 0;
    this.progress.value = 0;
    write(this.start, "Test all requirements");
    write(this.summary, "");
    for (const { element, verdict, checks } of this.rows) {
      element.classList.remove("pass", "fail");
      write(verdict, "");
      checks.replaceChildren(make("p", {}, "Not tested yet."));
    }
  }

  private report({ index, checks: results }: Answer): void {
    const { element, verdict, checks } = this.rows[index];
    this.done++;
    const failed = results.filter((check) => !passed(check));
    if (failed.length > 0) this.failures++;
    element.classList.add(failed.length > 0 ? "fail" : "pass");
    write(verdict, failed.length > 0 ? "Fail" : "Pass");
    checks.replaceChildren(...[...failed, ...results.filter(passed)].map(checkLine));
    this.progress.value = this.done;
    write(this.summary, `${this.done - this.failures} of ${this.done} passed`);
    if (this.done < SCENARIOS.length) return;
    for (const worker of this.workers) worker.terminate();
    this.workers = [];
    write(this.start, "Test again");
    write(this.summary, this.failures === 0
      ? `All ${this.done} requirements passed.`
      : `${this.failures} of ${this.done} requirements failed.`);
  }

  private row(scenario: Scenario) {
    const verdict = make("span", { className: "verdict" });
    const checks = make("div", { className: "checks" });
    const details = make("details", {},
      make("summary", {}, verdict, make("b", {}, scenario.title), make("small", {}, scenario.id)),
      make("p", {}, `${scenario.requirement}.`), checks);
    const element = make("div", { className: "scenario" }, details);
    if (WATCHABLE.test(scenario.id)) {
      const button = make("button", { type: "button", onclick: () => this.watch(scenario, this.build) }, "Watch");
      button.setAttribute("aria-label", `Watch ${scenario.title}`);
      element.append(button);
    }
    return { element, verdict, checks };
  }
}

function checkLine(check: Check): HTMLElement {
  const limit = `${check.op === "<=" ? "at most" : "at least"} ${number(check.limit)} ${check.unit}`.trimEnd();
  const value = `${number(check.value)} ${check.value === Infinity ? "" : check.unit}`.trimEnd();
  return make("div", { className: passed(check) ? "check" : "check failed" },
    make("span", {}, check.name), make("b", {}, value), make("small", {}, `${passed(check) ? "Met" : "Not met"}, ${limit}. ${check.because}`));
}
