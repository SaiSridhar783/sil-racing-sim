// Drive: the keys, the dials and the lap times of the person at the wheel.

import type { Build } from "../host/firmware.ts";
import { toLink } from "../host/tape.ts";
import { dialSliders } from "./dials.ts";
import { make, write } from "./dom.ts";
import { type CheckedLap, helpWords, lapTime, saveFile } from "./laps.ts";
import type { Session } from "./session.ts";

const KEYS: readonly [string, string][] = [
  ["Arrows or W A S D", "steer, throttle, brake"],
  ["Q and E", "gear down, gear up"],
  ["1 and 2", "less, more traction control"],
  ["3 and 4", "less, more ABS"],
  ["R", "back on the road"],
  ["Backspace", "rewind 5 s"],
  ["C", "change camera"],
];

export interface LapActions {
  race(lap: CheckedLap): void;
  watch(lap: CheckedLap): void;
  dismiss(): void;
  open(file: File): void;
  say(text: string): void;
}

const button = (text: string, onclick: () => void, className = "") => make("button", { type: "button", className, onclick }, text);

export class DriveSheet {
  readonly element = make("div");
  private readonly dials;
  private readonly lap = make("dd");
  private readonly last = make("dd");
  private readonly best = make("dd");
  private readonly cars = make("p");
  private readonly shared = make("section");
  private readonly picker = make("input", { type: "file", accept: ".lap", hidden: true });
  private state: "none" | "checking" | "ready" | "failed" = "none";
  private kept: CheckedLap | null = null;
  /** What the section about sharing shows now. */
  private shown = "";

  /** `fromVisitor` = whether a firmware was opened by the visitor, so that nobody else has it. */
  constructor(private readonly session: Session, private readonly actions: LapActions, private readonly fromVisitor: (build: Build) => boolean) {
    this.dials = dialSliders(session, () => 0);
    this.picker.addEventListener("change", () => {
      const file = this.picker.files?.[0];
      if (file) actions.open(file);
      this.picker.value = "";
    });
    this.element.append(
      this.cars,
      make("dl", { className: "keys" }, ...KEYS.flatMap(([keys, does]) => [make("dt", {}, keys), make("dd", {}, does)])),
      make("section", {}, make("h3", {}, "Your lap"),
        make("dl", {}, make("dt", {}, "Now"), this.lap, make("dt", {}, "Last"), this.last, make("dt", {}, "Best"), this.best)),
      this.shared, this.picker,
      make("section", {}, make("h3", {}, "Dials on your steering wheel"), this.dials.element,
        make("p", {}, "Turn both off, rewind and take the same corner again.")),
    );
  }

  /** A lap is being driven again. */
  check(): void {
    this.state = "checking";
  }

  /** The outcome. The fastest lap of the visit stays; one that somebody sent always comes in front. */
  keep(lap: CheckedLap | null): void {
    if (lap && (!this.kept || !lap.own || !this.kept.own || lap.tape.time < this.kept.tape.time)) this.kept = lap;
    this.state = lap || this.kept ? "ready" : "failed";
  }

  refresh(): void {
    const { sim } = this.session.cars[0];
    const valid = sim.get("lap_valid") === 1 ? "" : ", off the track";
    write(this.lap, sim.get("lap") > 0 ? lapTime(sim.get("lap_time")) + valid : "starts at the line");
    write(this.last, lapTime(sim.get("last_lap")) + (sim.get("last_lap") > 0 && sim.get("last_lap_valid") === 0 ? ", off the track" : ""));
    write(this.best, lapTime(sim.get("best_lap")));
    const ghost = this.session.chased !== null;
    write(this.cars, ghost
      ? "You drive the blue car. The see-through one repeats a recorded lap."
      : "You drive the blue car. The orange one has the same firmware and is there to be caught. Steer with the keys or a gamepad.");
    this.dials.refresh();
    this.refreshShared(sim.get("best_lap"));
  }

  private refreshShared(best: number): void {
    const { state, kept, session, actions } = this;
    const chased = session.chased;
    const beaten = kept?.own && best > 0 && best < kept.tape.time;
    const now = [state, kept?.tape.time, kept?.own, chased?.time, beaten && best].join();
    if (now === this.shown) return;
    this.shown = now;
    const text: string[] = [];
    const buttons: HTMLElement[] = [];
    if (chased) {
      text.push(`You are racing a recorded lap of ${lapTime(chased.time)}.`);
      buttons.push(button("Send the ghost away", actions.dismiss));
    }
    if (state === "checking") text.push("Checking the lap by driving it again.");
    else if (state === "failed") text.push("This lap did not come out the same when driven again, so it cannot be shared.");
    else if (!kept) text.push("Restart, cross the line and drive one lap inside the white lines. The first lap after a start can be shared.");
    else {
      const { tape, bytes, build, own } = kept;
      const help = helpWords(tape);
      if (tape !== chased) text.push(`${lapTime(tape.time)}, checked.${help && ` ${help[0].toUpperCase()}${help.slice(1)}.`}`);
      if (own && this.fromVisitor(build)) text.push(`Whoever opens it needs your firmware too, fingerprint ${build.sha}.`);
      if (beaten) text.push(`Your best lap, ${lapTime(best)}, was not the first one after a start, so it cannot be shared. Restart and do it again.`);
      if (tape !== chased) buttons.push(button("Race against it", () => actions.race(kept), own ? "" : "main"));
      if (!own) buttons.push(button("Watch it", () => actions.watch(kept)));
      buttons.push(button("Save as a file", () => saveFile(bytes, `lap-${lapTime(tape.time).replace(":", "-")}.lap`)));
      // Nobody else can open a page that lies on this computer.
      if (location.protocol === "https:") buttons.push(button("Copy link", () => {
        void navigator.clipboard.writeText(toLink(location.href.split("#")[0], bytes)).then(() => actions.say("Link copied."));
      }));
    }
    this.shared.replaceChildren(make("h3", {}, "Share a lap"), ...text.map((line) => make("p", {}, line)),
      make("div", { className: "buttons" }, ...buttons, button("Open a lap file", () => this.picker.click())));
  }
}
