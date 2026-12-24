// Drive: the keys, the dials and the lap times of the person at the wheel.

import { dialSliders } from "./dials.ts";
import { make, write } from "./dom.ts";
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

const lapTime = (seconds: number) =>
  seconds > 0 ? `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(2).padStart(5, "0")}` : "none yet";

export class DriveSheet {
  readonly element = make("div");
  private readonly dials;
  private readonly lap = make("dd");
  private readonly last = make("dd");
  private readonly best = make("dd");

  constructor(private readonly session: Session) {
    this.dials = dialSliders(session, () => 0);
    this.element.append(
      make("p", {}, "You drive the blue car. The orange one has the same firmware and is there to be caught. Steer with the keys or a gamepad."),
      make("dl", { className: "keys" }, ...KEYS.flatMap(([keys, does]) => [make("dt", {}, keys), make("dd", {}, does)])),
      make("section", {}, make("h3", {}, "Your lap"),
        make("dl", {}, make("dt", {}, "Now"), this.lap, make("dt", {}, "Last"), this.last, make("dt", {}, "Best"), this.best)),
      make("section", {}, make("h3", {}, "Dials on your steering wheel"), this.dials.element,
        make("p", {}, "Turn both off, rewind and take the same corner again.")),
    );
  }

  refresh(): void {
    const { sim } = this.session.cars[0];
    const valid = sim.get("lap_valid") === 1 ? "" : ", off the track";
    write(this.lap, sim.get("lap") > 0 ? lapTime(sim.get("lap_time")) + valid : "starts at the line");
    write(this.last, lapTime(sim.get("last_lap")) + (sim.get("last_lap") > 0 && sim.get("last_lap_valid") === 0 ? ", off the track" : ""));
    write(this.best, lapTime(sim.get("best_lap")));
    this.dials.refresh();
  }
}
