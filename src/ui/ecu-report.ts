// What the ECU of a car says about itself: its state, its trouble codes and the messages it sends and hears.

import type { BusFrame } from "../host/bus.ts";
import { MESSAGE } from "../host/names.gen.ts";
import type { Sim } from "../host/sim.ts";
import { make, write } from "./dom.ts";
import { MESSAGE_WORDS, modeWords, troubles, type MessageName } from "./words.ts";

export class EcuReport {
  readonly element: HTMLElement;
  /** What Mystery hides until the tester is plugged in. */
  readonly codes = make("ul", { className: "codes" });
  readonly trace = new Trace();
  private readonly mode = make("dd");
  private readonly load = make("dd");
  private readonly speeds = make("dd");

  /** `load` = whether to say how busy the bus is. */
  constructor(title: string, load = true) {
    this.element = make("section", { className: "ecu" },
      make("h3", {}, title),
      make("dl", {},
        make("dt", {}, "State"), this.mode,
        make("dt", {}, "Speed"), this.speeds,
        ...(load ? [make("dt", {}, "Bus load"), this.load] : [])),
      this.codes);
  }

  /** Every frame, because the bus only remembers the last 48 messages. */
  listen(sim: Sim): void {
    this.trace.listen(sim.bus.trace);
  }

  refresh(sim: Sim): void {
    write(this.mode, modeWords(sim));
    write(this.load, `${(sim.bus.load * 100).toFixed(0)} %`);
    const kmh = (channel: "ecu_v_ref" | "speed") => (sim.get(channel) * 3.6).toFixed(0);
    write(this.speeds, `${kmh("ecu_v_ref")} km/h by the ECU, ${kmh("speed")} in truth`);
    const codes = troubles(sim.get("ecu_dtc"));
    const words = codes.length > 0 ? codes : ["No trouble codes"];
    this.codes.classList.toggle("clear", codes.length === 0);
    if (words.join() !== [...this.codes.children].map((item) => item.textContent).join()) {
      this.codes.replaceChildren(...words.map((text) => make("li", {}, text)));
    }
    this.trace.refresh(sim.tick);
  }
}

/** The newest frame of every message, in the order of priority on the bus. */
class Trace {
  readonly element = make("table");
  private readonly rows = Object.entries(MESSAGE).sort(([, a], [, b]) => a - b).map(([name, id]) => {
    const [bytes, age] = [make("td", { className: "bytes" }), make("td", { className: "age" })];
    const words = MESSAGE_WORDS[name as MessageName];
    const label = make("th", { scope: "row" }, words, make("small", {}, `${id.toString(16).toUpperCase().padStart(3, "0")} ${name}`));
    // Only an engine the firmware was not calibrated for sends its coding.
    const element = make("tr", { hidden: true }, label, bytes, age);
    this.element.append(element);
    return { element, id, bytes, age, frame: null as BusFrame | null };
  });

  listen(trace: readonly BusFrame[]): void {
    for (const row of this.rows) row.frame = trace.findLast((frame) => frame.id === row.id) ?? row.frame;
  }

  refresh(tick: number): void {
    for (const { element, bytes, age, frame } of this.rows) {
      element.hidden = frame === null;
      const waiting = frame ? tick - frame.tick : 0;
      write(bytes, frame ? hex(frame.lo) + " " + hex(frame.hi) : "");
      write(age, !frame || waiting < 0 ? "" : frame.lost ? "lost" : waiting > 100 ? "silent" : "");
    }
  }
}

/** Bytes in the order they travel. */
const hex = (word: number) =>
  [0, 8, 16, 24].map((shift) => ((word >>> shift) & 255).toString(16).toUpperCase().padStart(2, "0")).join(" ");
