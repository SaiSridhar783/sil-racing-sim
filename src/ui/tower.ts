// The timing tower, and the panel behind each build name for changing a car's firmware and dials.

import type { Build } from "../host/firmware.ts";
import { flawOf } from "./builds.ts";
import { nearestCorner, type Corner } from "./circuit.ts";
import { dialSliders } from "./dials.ts";
import { find, make, write } from "./dom.ts";
import { lapTime } from "./laps.ts";
import type { CarIndex, Session } from "./session.ts";
import { ENGINES } from "./teardown/engines.ts";
import { isOffRoad } from "./words.ts";

const CARS: readonly CarIndex[] = [0, 1];
export const capitalised = (text: string) => text[0].toUpperCase() + text.slice(1);
export const carName = (car: CarIndex) => `car ${"AB"[car]}`;

export interface TowerActions {
  follow(car: CarIndex): void;
  install(car: CarIndex, build: Build): void;
  open(car: CarIndex, file: File): void;
  /** A recorded lap may be dropped anywhere. */
  openLap(file: File): void;
}

export class Tower {
  private readonly rows = CARS.map((car) => this.row(car));
  private readonly panel = find("garage");
  private readonly dials;
  private readonly buildList = make("div", { className: "builds" });
  private readonly picker = make("input", { type: "file", accept: ".wasm", hidden: true });
  private readonly browse = make("button", { type: "button", onclick: () => this.picker.click() }, "Open a .wasm file");
  private chosen: CarIndex = 0;

  constructor(
    private readonly session: Session,
    /** Of the circuit the cars are on. */
    public corners: readonly Corner[],
    private readonly builds: readonly Build[],
    private readonly actions: TowerActions,
  ) {
    find("tower").append(...this.rows.map(({ element }) => element));
    this.dials = dialSliders(session, () => this.chosen);
    this.picker.addEventListener("change", () => {
      const file = this.picker.files?.[0];
      if (file) this.actions.open(this.chosen, file);
      this.picker.value = "";
    });
    this.panel.append(
      make("h2", { id: "garage-title" }), this.buildList, this.browse, this.picker,
      make("p", {}, "Or drop a file on the car's name. Changing the firmware restarts the race; the dials work while driving."),
      this.dials.element,
    );
    this.acceptDrops();
  }

  refresh(followed: CarIndex): void {
    const { session } = this;
    // On the pad the car that slides furthest is in front, which is no achievement.
    const racing = session.cars[0].sim.track.length > 0;
    const first = racing ? session.leader : 0;
    for (const car of CARS) {
      const row = this.rows[car];
      const racer = session.cars[car];
      row.element.hidden = !racer;
      if (!racer) continue;
      row.element.style.order = String(car === first ? 0 : 1);
      write(row.place, racing ? String(car === first ? 1 : 2) : "AB"[car]);
      row.place.setAttribute("aria-pressed", String(car === followed));
      write(row.name, this.nameOf(car));
      const engine = session.engineOf(car);
      write(row.engine, engine === ENGINES[0] ? "" : engine.name);
      write(row.state, this.stateOf(car));
      write(row.gap, this.gapOf(car));
    }
    if (this.panel.matches(":popover-open")) this.dials.refresh();
  }

  /** The panel lists builds, so it is rebuilt when one is added or chosen. */
  refreshBuilds(): void {
    const current = this.session.buildOf(this.chosen);
    write(find("garage-title"), `Firmware in ${carName(this.chosen)}`);
    this.browse.disabled = this.session.sealed;
    this.buildList.replaceChildren(
      ...this.builds.map((build) => {
        const button = make(
          "button",
          { type: "button", onclick: () => this.actions.install(this.chosen, build) },
          make("b", {}, build.name),
          make("small", {}, flawOf(build) ?? `${(build.size / 1024).toFixed(0)} KB, fingerprint ${build.sha}`),
        );
        button.disabled = this.session.sealed;
        button.setAttribute("aria-pressed", String(build === current));
        return button;
      }),
    );
  }

  private row(car: CarIndex) {
    const place = make("button", { type: "button", className: "place", onclick: () => this.actions.follow(car) });
    place.setAttribute("aria-label", `Follow ${carName(car)}`);
    place.title = `Follow ${carName(car)}`;
    const name = make("b");
    const engine = make("small");
    const state = make("small");
    const change = make("button", { type: "button", className: "build", title: "Change firmware and dials" }, name, engine, state);
    change.setAttribute("popovertarget", "garage");
    change.addEventListener("click", () => {
      this.chosen = car;
      this.refreshBuilds();
      this.dials.refresh();
    });
    const gap = make("span", { className: "gap" });
    const element = make("li", { className: car === 0 ? "a" : "b" }, place, change, gap);
    return { element, place, name, engine, state, gap };
  }

  private nameOf(car: CarIndex): string {
    const { scenario } = this.session;
    if (scenario) return capitalised(scenario.runs[car].label);
    if (car === 1 && this.session.chased) return `Ghost ${lapTime(this.session.chased.time)}`;
    const build = this.session.buildOf(car);
    if (build === this.builds[0] && this.session.electronicsOff(car)) return "Electronics off";
    return `${build.name} ${this.session.cars[car].sim.version}`;
  }

  private stateOf(car: CarIndex): string {
    const { sim, trail } = this.session.cars[car];
    if (sim.crash !== null) return "firmware crashed";
    if (sim.track.length > 0) {
      const { name } = nearestCorner(this.corners, sim.get("s"));
      if (isOffRoad(sim)) return `off, ${name}`;
      // On the grid every car stands still.
      if (sim.get("speed") < 1 && trail.distance > 50) return `stopped, ${name}`;
    }
    const braked = this.session.brakingDistance(car);
    if (braked !== null && sim.track.length === 0) return `${braked.toFixed(0)} m since braking`;
    const dials = `TC ${this.session.dial(car, "dial_tc")} · ABS ${this.session.dial(car, "dial_abs")}`;
    return this.session.gentle(car) ? `${dials} · gentle driver` : dials;
  }

  private gapOf(car: CarIndex): string {
    const { cars, leader, gap } = this.session;
    // Two braking tests side by side have no gap in time worth reading; their speeds tell the story.
    if (cars[car].sim.track.length === 0) return `${(cars[car].sim.get("speed") * 3.6).toFixed(0)} km/h`;
    if (car === leader) return cars.length > 1 ? "Lead" : "";
    const laps = Math.floor(Math.abs(cars[0].trail.distance - cars[1].trail.distance) / cars[0].sim.track.length);
    if (laps > 0) return `+${laps} lap${laps > 1 ? "s" : ""}`;
    return gap === null ? "" : `+${Math.abs(gap).toFixed(Math.abs(gap) < 100 ? 2 : 0)}`;
  }

  /** A file dropped anywhere else must not make the browser leave the page. */
  private acceptDrops(): void {
    const target = (event: DragEvent) =>
      CARS.find((car) => this.rows[car].element.contains(event.target as Node)) ?? null;
    const highlight = (over: CarIndex | null) =>
      CARS.forEach((car) => this.rows[car].element.classList.toggle("over", car === over));
    window.addEventListener("dragover", (event) => {
      event.preventDefault();
      find("tower").classList.add("dropping");
      highlight(target(event));
    });
    const end = () => {
      find("tower").classList.remove("dropping");
      highlight(null);
    };
    window.addEventListener("dragleave", (event) => {
      if (event.relatedTarget === null) end();
    });
    window.addEventListener("drop", (event) => {
      event.preventDefault();
      end();
      const car = target(event);
      const file = event.dataTransfer?.files[0];
      if (file?.name.endsWith(".lap")) this.actions.openLap(file);
      else if (file && car !== null) this.actions.open(car, file);
    });
  }
}
