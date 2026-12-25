// The Teardown tab around its picture: the panel with the path, the chosen part, the engines and the list of parts, the bench with
// slider and switches under the picture, and the name tags in it.

import type { WebGLRenderer } from "three";
import { make, write } from "../dom.ts";
import { EngineStand } from "../sound.ts";
import { fastener, type Fastener } from "./car.ts";
import { ENGINES, litres } from "./engines.ts";
import { Hands } from "./hands.ts";
import type { Look } from "./look.ts";
import type { System } from "./part.ts";
import type { Unit } from "./unit.ts";
import { AXES, type Item, type Selection, View } from "./view.ts";

/** Crankshaft speeds, rev/min. */
const SLOWEST = 4;
const FASTEST = 600;
const AXIS_NAMES = { x: "Length", y: "Width", z: "Height" } as const;
const ICONS = { play: "M4 2l10 6-10 6z", pause: "M3.5 2h3v12h-3zM9.5 2h3v12h-3z", back: "M12 2L2 8l10 6z" };
const SVG = "http://www.w3.org/2000/svg";

const count = (value: number) => value.toLocaleString("en-GB");
const button = (text: string, onclick: () => void, className = "") => make("button", { type: "button", className, onclick }, text);
const pressed = (element: HTMLElement, on: boolean) => element.setAttribute("aria-pressed", String(on));
const pieces = (items: readonly Item[]) => items.reduce((sum, { part }) => sum + part.places.length, 0);

function icon() {
  const [svg, path] = ["svg", "path"].map((name) => document.createElementNS(SVG, name));
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.append(path);
  return { svg, draw: (shape: keyof typeof ICONS) => path.setAttribute("d", ICONS[shape]) };
}

/** A name with a thin line to the part it belongs to. */
class NameTag {
  readonly name = make("b");
  readonly spec = make("small");
  readonly box = make("div", { className: "part-tag" }, this.name, this.spec);
  readonly line = document.createElementNS(SVG, "path");

  constructor(chosen: boolean) {
    this.box.classList.toggle("chosen", chosen);
  }

  /** `aside` puts the name in a corner, where it covers nothing. */
  show(at: { x: number; y: number } | null, item: Item | null, { clientWidth, clientHeight }: HTMLElement, aside = false): void {
    const visible = at !== null && item !== null;
    this.box.hidden = !visible;
    this.line.toggleAttribute("hidden", !visible || aside);
    if (!visible) return;
    write(this.name, item.part.name);
    write(this.spec, item.part.spec);
    if (aside) {
      this.box.style.transform = "translate(12px, 12px)";
      return;
    }
    const { offsetWidth: width, offsetHeight: height } = this.box;
    const right = at.x + 44 + width < clientWidth - 8;
    const x = right ? at.x + 44 : Math.max(8, at.x - 44 - width);
    const y = Math.min(clientHeight - height - 8, Math.max(8, at.y - 40 - height));
    this.box.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    this.line.setAttribute("d", `M${at.x} ${at.y}m-3 0a3 3 0 1 0 6 0a3 3 0 1 0-6 0M${at.x} ${at.y}L${right ? x : x + width} ${y + height / 2}`);
  }
}

/** A job someone gives the visitor of this tab. */
export interface Job {
  /** Stands above everything else in the panel. */
  element: HTMLElement;
  /** What can be done with the chosen part. */
  offer(selection: Selection): readonly HTMLElement[];
  /** Something about the picture has changed: perhaps the visitor has cleared the bench. */
  refresh(): void;
}

export class TeardownSheet {
  readonly element = make("div");
  /** Stands where other panels have their title. */
  readonly path = make("nav", { className: "path" });

  private readonly view: View;
  private readonly hands: Hands;
  private readonly tags = { hovered: new NameTag(false), selected: new NameTag(true) };
  private engine = "v8";
  private readonly stand = new EngineStand(ENGINES.find(({ id }) => id === this.engine));
  private audible = false;
  private stale = true;

  private readonly card = make("section", { className: "card" });
  private readonly engines = this.engineChoice();
  private readonly order = make("div", { className: "firing" });
  private readonly firing = make("section", {}, make("h3", {}, "Firing order"), this.order);
  private readonly totals = make("p");
  private readonly progress = make("p", { className: "making" });
  private readonly filter = make("input", { type: "search", placeholder: "Find a part, for example bolt", oninput: () => this.narrow() });
  private readonly list = make("div", { className: "parts" });
  private rows: { item: Item; element: HTMLElement }[] = [];
  private headings: { group: string; heading: HTMLElement }[] = [];
  /** What the list shows now: engine and system. */
  private listed = "";
  private carded: unknown[] = [];
  private job: Job | null = null;
  private readonly workplace = make("div", { className: "job", hidden: true });

  private readonly icon = icon();
  private readonly playing = make("span");
  private readonly play = make("button", { type: "button", id: "play", onclick: () => this.togglePlay() }, this.icon.svg, this.playing);
  private readonly slider = this.range(1000, (share) => {
    this.view.playing = 0;
    this.view.apart = share;
  }, "How far apart");
  private readonly run = button("Run", () => this.toggleRun());
  private readonly cut = button("Cut open", () => this.toggleCut());
  private readonly revs = make("output");
  private readonly speed = this.range(200, (share) => (this.view.speed = SLOWEST * (FASTEST / SLOWEST) ** share), "Engine speed");
  private readonly sound = button("Sound", () => this.toggleSound());
  private readonly speedRow = make("div", { className: "bench-row" }, make("span", {}, "Speed"), this.speed, this.revs, this.sound);
  private readonly axes = AXES.map((axis) => button(AXIS_NAMES[axis], () => this.view.setCut({ ...this.view.cut!, axis, side: this.view.nearSide(axis) })));
  private readonly depth = this.range(400, (share) => this.view.setCut({ ...this.view.cut!, share }), "Where to cut");
  private readonly cutRow = make("div", { className: "bench-row" }, ...this.axes, this.depth,
    button("Other side", () => this.view.setCut({ ...this.view.cut!, side: this.view.cut!.side === 1 ? -1 : 1 })));

  constructor(
    renderer: WebGLRenderer,
    private readonly surface: HTMLElement,
    private readonly bench: HTMLElement,
    race: (engine: string) => void,
  ) {
    this.view = new View(renderer, surface);
    this.view.onChange = () => (this.stale = true);
    this.hands = new Hands(surface, this.view, (selection, twice) => this.tapped(selection, twice));
    const lines = document.createElementNS(SVG, "svg");
    lines.append(this.tags.hovered.line, this.tags.selected.line);
    surface.append(lines, this.tags.hovered.box, this.tags.selected.box);

    this.path.setAttribute("aria-label", "Where you are");
    this.progress.setAttribute("role", "status");
    this.speed.value = "110";
    this.view.speed = SLOWEST * (FASTEST / SLOWEST) ** 0.55;
    bench.append(this.speedRow, this.cutRow, make("div", { className: "bench-row" }, this.play, this.slider, this.run, this.cut));

    this.engines.append(button("Race this engine", () => race(this.engine), "main"));
    this.element.className = "teardown-sheet";
    this.element.append(this.workplace, this.card, this.firing, this.engines, make("section", {}, make("h3", {}, "Parts"), this.totals, this.progress, this.filter, this.list));
    this.filter.setAttribute("aria-label", "Find a part");
  }

  enter(): void {
    this.surface.hidden = this.bench.hidden = false;
    this.view.enter(this.engine);
    this.stale = true;
  }

  leave(): void {
    this.view.leave();
    if (this.audible) this.toggleSound();
    this.surface.hidden = this.bench.hidden = true;
  }

  resize(): void {
    this.view.resize();
  }

  // For whoever gives a job

  /** Every job is about car B with its flat-six, fitted on the next visit. Makes no shapes: a race may be going on. */
  take(job: Job | null): void {
    this.job = job;
    this.view.car = job ? 1 : 0;
    this.view.putBack();
    this.workplace.replaceChildren(...(job ? [job.element] : []));
    this.workplace.hidden = job === null;
    this.engines.hidden = job !== null;
    if (job) {
      this.engine = ENGINES[0].id;
      this.stand.fit(ENGINES[0]);
    }
    this.renew();
  }

  show(unit: Unit): void {
    this.view.show(unit);
  }

  select(selection: Selection): void {
    this.view.select(selection);
  }

  /** Puts a unit on the bench, with the surface it has now. */
  layOut(unit: Unit, look: Look | null): void {
    this.view.layOut(unit, look);
  }

  putBack(): void {
    this.view.putBack();
  }

  get onBench(): boolean {
    return this.view.bench !== null;
  }

  /** What the job offers has changed. */
  renew(): void {
    this.carded = [];
    this.stale = true;
  }

  frame(dt: number): void {
    const { view, surface, tags } = this;
    view.frame(dt);
    if (this.stale) this.refresh();
    if (view.running) {
      this.lightCylinders();
      this.stand.run(view.speed, 0.6);
    }
    const { selected, hovered } = view;
    const other = hovered && hovered.item !== selected?.item ? hovered : null;
    tags.hovered.show(other && view.project(other), other?.item ?? null, surface);
    tags.selected.show(selected && view.project(selected), selected?.item ?? null, surface, view.close);
    surface.classList.toggle("pointing", hovered !== null);
  }

  /** Returns whether the key meant something here. */
  key({ code, target }: KeyboardEvent): boolean {
    const field = target instanceof HTMLInputElement ? target : null;
    if (code === "Escape") {
      if (field === this.filter && field.value) {
        field.value = "";
        this.narrow();
        return true;
      }
      return this.view.up();
    }
    return !field && this.hands.key(code);
  }

  // What the visitor does

  private tapped(selection: Selection | null, twice: boolean): void {
    const { view } = this;
    if (twice && selection && !view.opened) view.open(selection.item.system);
    else if (twice && selection) {
      view.select(selection);
      view.lookCloser();
    } else if (!twice && !view.alone && (selection || !view.close)) view.select(selection);
  }

  private togglePlay(): void {
    const { view } = this;
    view.playing = view.playing !== 0 ? 0 : view.apart >= 1 ? -1 : 1;
    this.stale = true;
  }

  private toggleRun(): void {
    this.view.run(!this.view.running);
  }

  private toggleSound(): void {
    this.audible = !this.audible;
    if (this.audible) this.stand.start();
    else this.stand.stop();
    this.stale = true;
  }

  private toggleCut(): void {
    const { view } = this;
    view.setCut(view.cut ? null : { axis: "y", share: Number(this.depth.value) / 400, side: view.nearSide("y") });
  }

  private choose(engine: string): void {
    this.engine = engine;
    this.view.fit(engine);
    this.stand.fit(ENGINES.find(({ id }) => id === engine)!);
  }

  // Building blocks

  private range(steps: number, changed: (share: number) => void, label: string): HTMLInputElement {
    const input = make("input", { type: "range", min: "0", max: String(steps), value: String(steps / 2), oninput: () => {
      changed(Number(input.value) / steps);
      this.stale = true;
    } });
    input.setAttribute("aria-label", label);
    return input;
  }

  private engineChoice(): HTMLDetailsElement {
    const rows = ENGINES.map((spec) => {
      const row = make("button", { type: "button", onclick: () => this.choose(spec.id) },
        make("b", {}, spec.name), make("span", {}, `${litres(spec).toFixed(1)} l`), make("small", {}, spec.like));
      row.dataset.engine = spec.id;
      return row;
    });
    const details = make("details", { className: "engines", open: matchMedia("(min-width: 900px)").matches },
      make("summary", {}, make("h3", {}, "Engine"), make("span")), make("div", {}, ...rows));
    return details;
  }

  // Showing what is so

  private refresh(): void {
    this.stale = false;
    const { view } = this;
    this.job?.refresh();
    this.refreshPath();
    this.refreshCard();
    for (const row of this.engines.querySelectorAll<HTMLElement>("[data-engine]")) pressed(row, row.dataset.engine === this.engine);
    const spec = ENGINES.find(({ id }) => id === this.engine)!;
    write(this.engines.querySelector("summary span")!, `${spec.name}, ${litres(spec).toFixed(1)} l`);

    const listed = `${this.engine} ${view.opened?.id}`;
    if (listed !== this.listed) this.refill();
    this.listed = listed;
    for (const { item, element } of this.rows) pressed(element, item === view.selected?.item);
    for (const { group, heading } of this.headings) pressed(heading, view.opened !== null && group === view.group);
    const { done, total } = view.made;
    write(this.progress, done < total ? `Making parts, ${count(done)} of ${count(total)} shapes finished` : "");

    this.icon.draw(view.playing !== 0 ? "pause" : view.apart >= 1 ? "back" : "play");
    write(this.playing, view.playing !== 0 ? "Stop" : view.apart >= 1 ? "Put together" : "Take apart");
    this.slider.value = String(view.apart * 1000);
    pressed(this.run, view.running);
    this.run.disabled = view.opened !== null && !view.canRun;
    this.run.title = this.run.disabled ? "Nothing in here turns with the engine" : "Turn the crankshaft and look inside";
    pressed(this.cut, view.cut !== null);
    this.speedRow.hidden = !view.running;
    pressed(this.sound, this.audible);
    write(this.revs, `${view.speed.toFixed(0)} rev/min`);
    this.cutRow.hidden = view.cut === null;
    this.axes.forEach((element, i) => pressed(element, view.cut?.axis === AXES[i]));

    this.firing.hidden = !view.running || view.opened?.id !== "engine";
    if (this.order.childElementCount !== spec.firing.length || this.order.dataset.engine !== spec.id) {
      this.order.dataset.engine = spec.id;
      this.order.replaceChildren(...spec.firing.map((cylinder) => make("span", {}, String(cylinder + 1))));
    }
  }

  private lightCylinders(): void {
    const burning = this.view.burning;
    ENGINES.find(({ id }) => id === this.engine)!.firing.forEach((cylinder, i) => {
      (this.order.children[i] as HTMLElement | undefined)?.style.setProperty("--glow", Math.exp(-burning[cylinder] / 70).toFixed(2));
    });
  }

  private refreshPath(): void {
    const { view } = this;
    const { opened, group, selected } = view;
    const system = opened ?? selected?.item.system;
    const heading = group ?? selected?.item.part.group;
    const steps: [string, () => void][] = [["Car", () => view.open(null)]];
    if (system) steps.push([system.name, () => view.open(system)]);
    if (system && heading) steps.push([heading, () => view.showGroup(system, heading)]);
    if (selected) steps.push([selected.item.part.name, () => {}]);
    if (steps.map(([name]) => name).join("/") === this.path.dataset.steps) return;
    this.path.dataset.steps = steps.map(([name]) => name).join("/");
    this.path.replaceChildren(...steps.flatMap(([name, go], i) => {
      const step = i === steps.length - 1 ? make("b", {}, name) : button(name, go);
      return i === 0 ? [step] : [make("i", {}, "/"), step];
    }));
  }

  private refreshCard(): void {
    const { view } = this;
    const { selected, opened, close, alone } = view;
    const shown = [selected?.item, selected?.copy, opened, close, alone, view.running, view.bench];
    if (shown.every((value, i) => value === this.carded[i])) return;
    this.carded = shown;
    this.card.hidden = view.bench !== null && !selected;
    if (!selected) {
      const hint = opened
        ? "Click a part to see what it does. Double click to look at it closely."
        : "Click a part to see what it is. Double click to take its system out of the car.";
      this.card.replaceChildren(make("p", {}, hint));
      return;
    }
    const { system, part } = selected.item;
    const closer = button(close ? "Step back" : "Look closer", () => (close ? view.up() : view.lookCloser()), this.job ? "" : "main");
    const only = button(alone ? "Show the rest" : "Show only this", () => view.showAlone(!alone));
    this.card.replaceChildren(
      make("h3", {}, part.spec, make("small", {}, part.places.length === 1 ? "one in the car" : `${count(part.places.length)} in the car`)),
      make("p", {}, part.job),
      make("div", { className: "buttons" }, closer, only, ...(opened ? [] : [button(`Open ${system.name}`, () => view.open(system))])),
      ...(this.job && !view.bench ? this.job.offer(selected) : []),
    );
  }

  private refill(): void {
    const { view } = this;
    const { opened } = view;
    const items = view.items.filter(({ system }) => !opened || system === opened);
    this.rows = [];
    this.headings = [];
    this.list.replaceChildren(...(opened ? this.groups(items) : view.systems.map((system) => this.chapter(system, items.filter((item) => item.system === system)))));
    write(this.totals, totalsOf(items));
    this.narrow();
  }

  private chapter(system: System, items: readonly Item[]): HTMLElement {
    const summary = make("summary", {}, make("b", {}, system.name), make("small", {}, `${count(pieces(items))} pieces`));
    const open = button("Open", () => this.view.open(system));
    open.setAttribute("aria-label", `Open ${system.name}`);
    return make("div", { className: "chapter" }, make("details", {}, summary, ...this.groups(items)), open);
  }

  private groups(items: readonly Item[]): HTMLElement[] {
    return [...Map.groupBy(items, ({ part }) => part.group)].map(([group, members]) => {
      const { system } = members[0];
      const heading = make("button", { type: "button", className: "heading", title: "Show only these", onclick: () => (this.view.group === group ? this.view.open(system) : this.view.showGroup(system, group)) },
        make("b", {}, group), make("small", {}, `${count(pieces(members))}`));
      this.headings.push({ group, heading });
      return make("div", { className: "group" }, heading, ...members.map((item) => this.row(item)));
    });
  }

  private row(item: Item): HTMLElement {
    const { view } = this;
    const element = make("button", { type: "button", className: "part", onclick: () => view.select({ item, copy: 0 }) },
      make("span", {}, item.part.name), make("small", {}, item.part.places.length > 1 ? `${count(item.part.places.length)} ×` : ""));
    const point = (selection: Selection | null) => () => view.hover(selection);
    element.addEventListener("pointerenter", point({ item, copy: 0 }));
    element.addEventListener("pointerleave", point(null));
    element.addEventListener("focus", point({ item, copy: 0 }));
    element.addEventListener("blur", point(null));
    this.rows.push({ item, element });
    return element;
  }

  /** Leaves only what matches the words in the filter box. */
  private narrow(): void {
    const words = this.filter.value.toLowerCase().split(/\s+/).filter(Boolean);
    for (const { item: { part }, element } of this.rows) {
      const text = `${part.name} ${part.group} ${part.spec}`.toLowerCase();
      element.hidden = !words.every((word) => text.includes(word));
    }
    for (const box of this.list.querySelectorAll<HTMLElement>(".group, .chapter")) box.hidden = !box.querySelector(".part:not([hidden])");
    for (const details of this.list.querySelectorAll("details")) details.open = words.length > 0;
  }
}

function totalsOf(items: readonly Item[]): string {
  const kinds = new Map<Fastener, number>();
  for (const { part } of items) {
    const kind = fastener(part);
    if (kind) kinds.set(kind, (kinds.get(kind) ?? 0) + part.places.length);
  }
  const fasteners = (["bolts", "nuts", "washers", "other fasteners"] as const).flatMap((kind) => (kinds.has(kind) ? [`${count(kinds.get(kind)!)} ${kind}`] : []));
  const among = fasteners.length > 0 ? `, among them ${fasteners.join(", ").replace(/, ([^,]*)$/, " and $1")}` : "";
  return `${count(pieces(items))} pieces of ${count(items.length)} kinds${among}.`;
}
