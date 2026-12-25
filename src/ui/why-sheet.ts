// Why did it do that? One moment of the last minute: what the firmware decided and why, and what it believed against the truth.

import { WHEELS } from "../bench/measures.ts";
import type { Build } from "../host/firmware.ts";
import { DECIDED_AT, type ReasonName } from "../host/reasons.gen.ts";
import { flawOf } from "./builds.ts";
import { make, write } from "./dom.ts";
import { fitted } from "./quantities.ts";
import { type Comparison, compare, decisionOn, howItKnowsTheSpeed, sentences, shortName, type Subject, subjectOf } from "./reasons.ts";
import type { Instant, Recorder } from "./recorder.ts";
import type { CarIndex } from "./session.ts";
import { WHERE } from "./teardown/unit.ts";
import { capitalised, carName } from "./tower.ts";
import { troubles } from "./words.ts";

const NEVER_SAYS = "This firmware does not give reasons. Here is what was true.";
const WAS_DARK = "The ECU was without power, or had crashed. The car falls back to plain brakes and a closed throttle.";

/** The strip and the list reach this many ms to either side of the moment. */
const AROUND = 500;
/** Changes in the list before the moment, and after it. */
const LISTED = 3;
/** One sample of the recorder, ms. */
const STEP = 2;
/** Room for the numbers left of the strip, and half a line of them above and below it, px. */
const LEFT = 30;
const EDGE = 7;

const COLOURS = ["#338ced", "#e76624"];
const INK = "#f2f4f7";
const QUIET = "#a7afba";

interface Line {
  name: string;
  colour: string;
  width: number;
  at(instant: Instant): number | null;
}

/** `explains` = whether the firmware gives its own numbers. */
function linesFor(subject: Subject, car: CarIndex, explains: boolean): Line[] {
  const inTruth = { colour: COLOURS[car], width: 3 };
  const byFirmware = { colour: INK, width: 1 };
  if (subject === "engine") {
    return [
      { ...inTruth, name: "Torque, N m", at: ({ truth }) => truth.engine_torque },
      ...(explains ? [{ ...byFirmware, name: "What the ECU expects", at: ({ firmware }: Instant) => firmware?.believed.engine_nm ?? null }] : []),
    ];
  }
  const front = subject === "fl" || subject === "fr";
  return [
    ...(front ? [{ name: "Driver", colour: QUIET, width: 1, at: ({ truth }: Instant) => truth.master_bar }] : []),
    { ...inTruth, name: "In the brake, bar", at: ({ truth }) => truth[`bar_${subject}`] },
    ...(explains ? [{ ...byFirmware, name: "ECU's limit", at: ({ firmware }: Instant) => firmware?.believed[`limit_bar_${subject}`] ?? null }] : []),
  ];
}

export class WhySheet {
  readonly element: HTMLElement;
  private car: CarIndex = 0;
  private subject: Subject = "engine";
  private tick = 0;
  /** The tick in the middle of the strip, which stands still while a finger moves over it. */
  private middle = 0;
  private lines: Line[] = [];

  private readonly moment = make("p");
  private readonly subjects = new Map(([...WHEELS, "engine"] as const).map((subject) => [subject, make("button", {
    type: "button",
    onclick: () => {
      this.subject = subject;
      this.move(this.tick);
    },
  }, subject === "engine" ? "Engine" : capitalised(WHERE[subject]))]));
  private readonly because = make("div", { className: "because" });
  private readonly codes = make("ul", { className: "codes" });
  private readonly legend = make("div", { className: "legend" });
  private readonly strip = make("canvas", { className: "strip" });
  private readonly pen = this.strip.getContext("2d")!;
  private readonly table = make("table", { className: "compare" });
  private readonly speed = make("p");
  private readonly changes = make("div", { className: "group" });
  private readonly before = make("details", {}, make("summary", {}, "What it decided before and after"), this.changes);
  private readonly line = make("div");
  private readonly source = make("details", {}, make("summary", {}, "The line of firmware that decided"), this.line);

  /** `carOf` = the car as it is now: its firmware and its recorder may have been replaced. */
  constructor(private readonly carOf: (car: CarIndex) => { build: Build; recorder: Recorder }) {
    this.strip.setAttribute("role", "img");
    this.strip.setAttribute("aria-label", "One second around this moment");
    this.strip.addEventListener("pointerdown", (event) => {
      this.strip.setPointerCapture(event.pointerId);
      this.point(event);
    });
    this.strip.addEventListener("pointermove", (event) => {
      if (this.strip.hasPointerCapture(event.pointerId)) this.point(event);
    });
    this.strip.addEventListener("lostpointercapture", () => this.move(this.tick));
    // It has no size until the sheet is in the page.
    new ResizeObserver(() => this.drawStrip()).observe(this.strip);

    const step = (text: string, ms: number) => make("button", { type: "button", onclick: () => this.move(this.tick + ms) }, text);
    this.element = make("div", { className: "why" },
      this.moment,
      make("div", { className: "subjects" }, ...this.subjects.values()),
      this.because,
      this.codes,
      make("section", {}, make("h3", {}, "One second around this moment"), this.legend, this.strip,
        make("div", { className: "buttons" }, step("2 ms earlier", -STEP), step("2 ms later", STEP))),
      this.table, this.speed, this.before, this.source);
  }

  /** Returns false if the recorder does not hold this moment. Without a subject it takes what matters most at the time. */
  show(car: CarIndex, tick: number, subject?: Subject): boolean {
    const instant = this.carOf(car).recorder.at(tick);
    if (!instant) return false;
    this.car = car;
    this.subject = subject ?? subjectOf(instant);
    this.move(instant.tick);
    return true;
  }

  private point({ offsetX }: PointerEvent): void {
    const share = (offsetX - LEFT) / (this.strip.clientWidth - LEFT);
    this.move(this.middle + Math.round((Math.min(1, Math.max(0, share)) * 2 - 1) * AROUND), this.middle);
  }

  /** Stays where it is if there is nothing at that tick. */
  private move(tick: number, middle = tick): void {
    const { build, recorder } = this.carOf(this.car);
    const instant = recorder.at(tick);
    if (!instant) return;
    this.tick = instant.tick;
    this.middle = middle;
    const { car, subject } = this;
    const { truth, firmware } = instant;
    write(this.moment, `${capitalised(carName(car))}, ${(instant.tick / 1000).toFixed(3)} s, ${Math.round(truth.vx * 3.6)} km/h`);
    this.subjects.forEach((button, name) => button.setAttribute("aria-pressed", String(name === subject)));
    const said = firmware ? sentences(firmware, subject) : [recorder.explains ? WAS_DARK : NEVER_SAYS];
    this.because.replaceChildren(...said.map((text) => make("p", {}, text)));
    const codes = troubles(truth.ecu_dtc);
    this.codes.hidden = codes.length === 0;
    this.codes.replaceChildren(...codes.map((text) => make("li", {}, text)));

    this.lines = linesFor(subject, car, recorder.explains);
    this.legend.replaceChildren(...this.lines.map(({ name, colour }) => {
      const key = make("span", { className: "key" }, name);
      key.style.setProperty("--key", colour);
      return key;
    }));
    this.drawStrip();
    this.fillTable(compare(instant, subject), firmware !== null);
    const speed = firmware && howItKnowsTheSpeed(firmware);
    this.speed.hidden = speed === null;
    write(this.speed, speed ?? "");
    this.before.hidden = !recorder.explains;
    this.fillChanges(recorder, instant);
    this.fillSource(firmware?.why[decisionOn(subject)] ?? "Nothing", build);
  }

  private fillTable(rows: readonly Comparison[], believes: boolean): void {
    const heads = believes ? ["It believed", "In truth", "Difference"] : ["In truth"];
    this.table.replaceChildren(
      make("thead", {}, make("tr", {}, make("td"), ...heads.map((text) => make("th", { scope: "col" }, text)))),
      make("tbody", {}, ...rows.map(({ name, believed, truth, difference }) =>
        make("tr", {}, make("th", { scope: "row" }, name),
          ...(believes ? [believed, truth, difference] : [truth]).map((text) => make("td", {}, text))))));
  }

  private fillChanges(recorder: Recorder, { tick, firmware }: Instant): void {
    const decision = decisionOn(this.subject);
    const now = firmware?.why[decision] ?? "Nothing";
    const changes = recorder.changes(decision, tick, AROUND);
    const before = changes.filter((change) => change.tick < tick);
    // What was decided last may still be in force.
    if (before.at(-1)?.why === now) before.pop();
    const after = changes.filter((change) => change.tick > tick);
    const entry = (change: { tick: number; why: ReasonName }) => {
      const wait = change.tick - tick;
      const button = make("button", { type: "button", onclick: () => this.move(change.tick) },
        shortName(change.why), make("small", {}, wait === 0 ? "now" : `${wait > 0 ? "+" : ""}${wait} ms`));
      button.setAttribute("aria-pressed", String(wait === 0));
      return button;
    };
    const focused = this.changes.contains(document.activeElement);
    const current = entry({ tick, why: now });
    this.changes.replaceChildren(...before.slice(-LISTED).map(entry), current, ...after.slice(0, LISTED).map(entry));
    // The button that was pressed is gone, and whoever uses the keyboard would have to start from the top.
    if (focused) current.focus();
  }

  private fillSource(why: ReasonName, build: Build): void {
    this.source.hidden = why === "Nothing";
    if (why === "Nothing") return;
    const { file, line, from, code } = DECIDED_AT[why];
    const flaw = flawOf(build);
    this.line.replaceChildren(
      ...(flaw ? [make("p", {}, `${flaw} The source below is that of the healthy build.`)] : []),
      make("p", {}, `Decided in crates/ecu/src/${file}, line ${line}`),
      make("pre", { className: "source" }, ...code.split("\n").map((text, i) =>
        make(from + i === line ? "mark" : "span", {}, `${from + i}  ${text}`))));
  }

  private drawStrip(): void {
    const { strip, pen, lines, middle } = this;
    const { clientWidth: width, clientHeight: height } = strip;
    if (width === 0) return;
    const sharp = Math.min(devicePixelRatio, 2);
    // This also wipes the old picture.
    strip.width = Math.round(width * sharp);
    strip.height = Math.round(height * sharp);
    pen.setTransform(sharp, 0, 0, sharp, 0, 0);

    const { recorder } = this.carOf(this.car);
    const instants = Array.from({ length: (2 * AROUND) / STEP + 1 }, (_, i) => recorder.at(middle - AROUND + i * STEP));
    const curves = lines.map(({ at }) => instants.map((instant) => instant && at(instant)));
    const values = curves.flat().filter((value) => value !== null);
    const { low, high, step } = fitted(Math.min(0, ...values), Math.max(this.subject === "engine" ? 200 : 40, ...values), 0);
    const x = (tick: number) => LEFT + ((tick - middle + AROUND) / (2 * AROUND)) * (width - LEFT);
    const y = (value: number) => EDGE + ((high - value) / (high - low)) * (height - 2 * EDGE);

    pen.font = "11px system-ui, sans-serif";
    pen.fillStyle = QUIET;
    pen.textAlign = "right";
    pen.textBaseline = "middle";
    for (let value = low; value <= high; value += step) {
      pen.strokeStyle = value === 0 ? "#4a5260" : "#262c36";
      stroke(pen, [[LEFT, y(value)], [width, y(value)]]);
      pen.fillText(String(value), LEFT - 5, y(value));
    }
    pen.lineJoin = "round";
    curves.forEach((curve, i) => {
      pen.strokeStyle = lines[i].colour;
      pen.lineWidth = lines[i].width;
      stroke(pen, curve.map((value, k) => value === null ? null : [x(middle - AROUND + k * STEP), y(value)]));
    });
    pen.strokeStyle = INK;
    pen.lineWidth = 1;
    stroke(pen, [[x(this.tick), 0], [x(this.tick), height]]);
  }
}

/** A line through these points, with a gap at every null. */
function stroke(pen: CanvasRenderingContext2D, points: readonly (readonly [number, number] | null)[]): void {
  pen.beginPath();
  points.forEach((point, i) => {
    if (point) points[i - 1] ? pen.lineTo(...point) : pen.moveTo(...point);
  });
  pen.stroke();
}
