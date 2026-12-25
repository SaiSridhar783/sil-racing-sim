// One case of the game "Mystery fault": what is broken, what has been tried and what it cost. Knows neither page nor car.

import { randomiser } from "../scene/noise.ts";
import { QUANTITIES, type QuantityName } from "../quantities.ts";
import type { Breakage } from "../session.ts";
import type { Look } from "../teardown/look.ts";
import type { Part, System } from "../teardown/part.ts";
import { holds, type Unit } from "../teardown/unit.ts";
import { type Fault, FAULTS, nameOf, SYSTEM_WORDS } from "./faults.ts";

/** Minutes of workshop time. Rules of the game, not physics. */
export const PRICES = { part: 30, chart: 10, place: 30, codes: 10, pad: 5 } as const;

/** Everything that can break, once each, as the player sees it listed. */
export const KINDS: readonly Fault[] = [...Map.groupBy(FAULTS, ({ kind }) => kind).values()].map(([first]) => first);

/** Ticks until the driver speaks up, counted from the fault. */
const SPEAKS_AFTER = 5000;
/** When the fault comes, in ticks: from, and how much later at most. The first case of a visit shows the healthy car first. */
const FIRST = [8000, 12_000] as const;
const LATER = [2000, 4000] as const;

/** What the workshop says about something that was taken out. */
export interface Finding {
  unit: Unit;
  /** "front left damper" */
  name: string;
  right: boolean;
  /** It was out before, so it cost nothing. */
  again: boolean;
  look: Look | null;
  heading: string;
  text: readonly string[];
}

const capitalised = (text: string) => text[0].toUpperCase() + text.slice(1);
const count = (number: number, thing: string) => `${number} ${thing}${number === 1 ? "" : "s"}`;

export class Case {
  readonly fault: Fault;
  readonly breaksAt: number;
  minutes = 0;
  readonly hints: string[] = [];
  readonly findings: Finding[] = [];
  /** The tester is plugged in, so the codes are free from now on. */
  tested = false;
  state: "open" | "solved" | "given up" = "open";
  private readonly given = new Set<"chart" | "place">();

  constructor(readonly number: number, first: boolean) {
    const random = randomiser(number);
    const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)];
    // First the kind, or what can break in four corners would break four times as often.
    const { kind } = pick(KINDS);
    this.fault = pick(FAULTS.filter((fault) => fault.kind === kind));
    const [from, spread] = first ? FIRST : LATER;
    this.breaksAt = from + Math.floor(random() * spread);
  }

  get title(): string {
    return `Case ${this.number}`;
  }

  get breakage(): Breakage {
    return { at: this.breaksAt, act: this.fault.act };
  }

  /** The tick at which the driver says what it feels like. */
  get speaksAt(): number {
    return this.breaksAt + SPEAKS_AFTER;
  }

  /** Null when this never breaks in this game. */
  takeOut(item: { system: System; part: Part }, copy: number): Finding | null {
    const right = holds(this.fault.at, item, copy);
    const fault = right ? this.fault : FAULTS.find(({ at }) => holds(at, item, copy));
    if (!fault) return null;
    const name = nameOf(fault);
    const again = this.findings.some((finding) => finding.name === name);
    if (!again) this.minutes += PRICES.part;
    if (right) this.state = "solved";
    const finding = { unit: fault.at, name, right, again, ...(right ? this.verdict(!this.findings.some(({ again }) => !again)) : this.healthy(fault, name, again)) };
    this.findings.push(finding);
    return finding;
  }

  giveUp(): Finding {
    this.state = "given up";
    return { unit: this.fault.at, name: nameOf(this.fault), right: true, again: false, ...this.verdict(false) };
  }

  hinted(what: "chart" | "place"): boolean {
    return this.given.has(what);
  }

  /** Says where to look. Returns the chart to open, if it is a chart. */
  hintChart(): QuantityName | null {
    const { evidence } = this.fault;
    this.give("chart", evidence === "codes" ? "Plug in the tester. The trouble codes show it best."
      : `Look at the chart "${QUANTITIES[evidence].name}". ${QUANTITIES[evidence].advice}`);
    return evidence === "codes" ? null : evidence;
  }

  hintPlace(): void {
    const { system, corners } = this.fault.at;
    const end = corners.length === 0 ? "" : corners[0][0] === "f" ? ", at the front" : ", at the rear";
    this.give("place", `It is in the ${SYSTEM_WORDS[system]}${end}.`);
  }

  plugIn(): void {
    if (!this.tested) this.minutes += PRICES.codes;
    this.tested = true;
  }

  testOnPad(): void {
    this.minutes += PRICES.pad;
  }

  private give(what: "chart" | "place", text: string): void {
    if (this.given.has(what)) return;
    this.given.add(what);
    this.minutes += PRICES[what];
    this.hints.push(text);
  }

  private healthy(fault: Fault, name: string, again: boolean) {
    const about = again ? "You had this one out already. No time lost."
      : fault.kind === this.fault.kind ? "Right kind of part, wrong place. Compare the four wheels again."
      : `If it were broken: ${fault.signs}`;
    return { look: null, heading: `${capitalised(name)}: fine`, text: ["It looks and measures like new.", about, `Workshop time: ${this.minutes} minutes.`] };
  }

  private verdict(atOnce: boolean) {
    const { fault, minutes } = this;
    const found = this.state === "solved";
    const healthy = this.findings.filter(({ again }) => !again).length;
    const spent = `after ${count(minutes, "minute")}, with ${count(healthy, "healthy part")} taken out and ${count(this.hints.length, "hint")}.`;
    const praise = atOnce ? "First part, right part."
      : minutes <= 90 ? "Quick work."
      : minutes <= 150 ? "Found, with a detour."
      : "Found. Next time let the charts do more of the work.";
    return {
      look: fault.look ?? null,
      heading: `${found ? "That was it: the" : "It was the"} ${nameOf(fault)}.`,
      text: [
        fault.found,
        `How it showed: ${fault.signs}`,
        `What tells it from the ${fault.alike.kind}: ${fault.alike.by}`,
        found ? `Found ${spent} ${praise}` : `Given up ${spent}`,
      ],
    };
  }
}
