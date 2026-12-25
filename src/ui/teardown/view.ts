// The teardown picture: which parts are in it, where they are, how the camera sees them and what the visitor points at.

import { Box3, BufferGeometry, InstancedMesh, type Material, MathUtils, Matrix4, MeshBasicMaterial, Plane, Scene, Sphere, Vector3, type WebGLRenderer } from "three";
import { COLOURS } from "../scene/livery.ts";
import { fittedSystems, fixedSystems, shapesOf, sizesOf } from "./car.ts";
import { type Look, wear } from "./look.ts";
import { Lookout } from "./lookout.ts";
import { Finder, Fire, Highlight, type Hit } from "./marks.ts";
import { Orbit } from "./orbit.ts";
import { type Level, type Packed, STRAY, unpack } from "./pack.ts";
import { type Part, type Place, progress, type System } from "./part.ts";
import type { Sizes } from "./sizes.ts";
import { createStudio, ONLY, type Studio } from "./studio.ts";
import { holds, type Unit } from "./unit.ts";
import type { Answer, Order } from "./worker.ts";
import { nameOf, Workshop } from "./workshop.ts";

export interface Item {
  id: number;
  system: System;
  part: Part;
  order: Order;
  /** Follows the crankshaft. */
  moves: boolean;
  mesh: InstancedMesh | null;
  levels: readonly Level[];
}

export interface Selection {
  item: Item;
  /** Which of its places was clicked. */
  copy: number;
}

export const AXES = ["x", "y", "z"] as const;
export interface Cut {
  axis: (typeof AXES)[number];
  /** Share of the way through what is shown. */
  share: number;
  /** Which side goes away: 1 = the one the axis points to. */
  side: 1 | -1;
}

/** Seconds in which the car or a system comes apart by itself. */
const TAKE_APART = 7;
/** How far a part may run from where it was when it was last measured, metres: along a chain, up and down a cylinder. */
const STROKE = 0.2;
/** Seconds in which most of the way to a new place of the slider is done. */
const GLIDE = 0.1;
/** Everything is given back to the memory this long after the tab was left, in milliseconds. */
const PATIENCE = 60_000;
/** A part smaller than this radius in pixels cannot be seen. */
const TINY = 0.7;
/** How many pixels a simplified shape may be off, while everything moves and once it stands still. */
const COARSE = 0.5;
const FINE = 0.5;
/** Closer to the car than this, in metres, one looks through gaps in other ways than from afar. */
const AFAR = 1.5;
/** Look closer tries these directions, degrees around and up, until it finds one from which the part is not hidden. */
const ANGLES = [10, 40, 70, -25].flatMap((up) => [0, 45, 90, 135, 180, 225, 270, 315].map((around) => [around, up] as const));
/** Share of a part that has to be in sight for a close look. */
const ENOUGH = 0.6;
const HIDDEN = 0.4;
/** The shapes of these systems are made first, so that a visitor soon sees a car. */
const OUTSIDE_IN = ["body", "wheels", "brakes", "suspension", "chassis"];

export class View {
  readonly orbit = new Orbit();
  readonly systems: System[] = [];
  items: Item[] = [];
  engine = "";

  opened: System | null = null;
  /** Only this group of the opened system is shown. */
  group: string | null = null;
  selected: Selection | null = null;
  hovered: Selection | null = null;
  /** The selected part is all that is shown. */
  alone = false;
  /** The camera is at the selected part. */
  close = false;
  running = false;
  /** Whose colours the car wears: car A or car B. */
  car: 0 | 1 = 0;
  /** Crankshaft speed, rev/min. */
  speed = 60;
  crank = 0;
  cut: Cut | null = null;
  /** Taken out of the car: all that is shown, as it looks after what went wrong with it. */
  bench: Unit | null = null;
  private benchLook: Look | null = null;
  /** 1 while it comes apart by itself, -1 while it goes together. */
  playing: 1 | -1 | 0 = 0;

  /** Called when something other than the camera has changed. */
  onChange: () => void = () => {};
  /** Shapes that are finished, and all of them. */
  made = { done: 0, total: 0 };
  /** What is under the pointer when the wheel turns. */
  private anchor: Vector3 | null = null;

  /** How far apart things are meant to be, and are at the moment: the systems of the car, the parts of the opened one. */
  private readonly goal = { car: 0, system: 0 };
  private readonly now = { car: 0, system: 0 };
  private sizes!: Sizes;
  private fixed: Item[] = [];
  private readonly shapes = new Map<string, BufferGeometry & { levels: readonly Level[] }>();
  /** The longest way out of each system, and out of the car. */
  private readonly farthest = { parts: new Map<System, number>(), car: 0 };
  private readonly workshop = new Workshop((answer) => this.deliver(answer));
  private ids = 0;

  private studio: Studio | null = null;
  private readonly parts = new Scene();
  private readonly marks = new Scene();
  private readonly selection = new Highlight(1);
  private readonly pointer = new Highlight(0.6);
  private readonly depth = new MeshBasicMaterial({ colorWrite: false });
  private fire: Fire | null = null;
  private readonly finder: Finder;
  private readonly lookout: Lookout;
  private before: Pick<WebGLRenderer, (typeof SETTINGS)[number]> | null = null;
  private farewell = 0;

  private readonly shown = new Box3();
  private readonly around = new Sphere();
  private plane: Plane | null = null;
  /** What the camera frames, so that it notices when that is something else. */
  private framed = "";
  /** What has to be done before the next picture. */
  private stale = { places: true, picture: true };
  private improving = false;
  private quietAt = 0;
  private pointedAt: { x: number; y: number } | null = null;
  private finding = false;

  constructor(private readonly renderer: WebGLRenderer, private readonly surface: HTMLElement) {
    this.finder = new Finder(renderer, this.parts);
    this.lookout = new Lookout(this.finder);
    this.orbit.camera.layers.enable(ONLY.picture);
    this.marks.add(this.selection.group, this.pointer.group);
    const calm = matchMedia("(prefers-reduced-motion: reduce)");
    this.orbit.abrupt = calm.matches;
    calm.addEventListener("change", () => (this.orbit.abrupt = calm.matches));
  }

  // Coming and going

  enter(engine: string): void {
    clearTimeout(this.farewell);
    this.before = Object.fromEntries(SETTINGS.map((name) => [name, this.renderer[name]])) as unknown as typeof this.before;
    if (!this.studio) {
      this.studio = createStudio(this.renderer);
      this.studio.scene.add(this.parts);
      this.engine = "";
    }
    this.studio.livery.repaint(...COLOURS[this.car]);
    if (this.engine === engine) this.orderShapes();
    else this.fit(engine);
    this.resize();
  }

  /** Hands the renderer back as it was. */
  leave(): void {
    Object.assign(this.renderer, this.before);
    this.renderer.setRenderTarget(null);
    this.workshop.stop();
    this.hover(null);
    this.farewell = window.setTimeout(() => this.release(), PATIENCE);
  }

  private release(): void {
    this.selection.show(null);
    this.pointer.show(null);
    for (const item of this.items) this.discard(item);
    for (const shape of this.shapes.values()) shape.dispose();
    this.shapes.clear();
    this.fire?.dispose();
    this.fire?.mesh.removeFromParent();
    this.fire = null;
    this.studio?.scene.remove(this.parts);
    this.studio?.dispose();
    this.studio = null;
  }

  resize(): void {
    const { clientWidth: width, clientHeight: height } = this.surface;
    if (width === 0 || height === 0) return;
    this.orbit.resize(width / height);
    this.studio?.resize();
    this.stale.picture = true;
  }

  // What the car is made of

  /** Swaps the engine. Level, camera and slider stay, and so does the selected part if the new engine has it too. */
  fit(engine: string): void {
    if (engine === this.engine) return;
    this.engine = engine;
    this.sizes = sizesOf(engine);
    const list = (systems: readonly System[], engine: string) =>
      systems.flatMap((system) => {
        this.farthest.parts.set(system, Math.max(...system.parts.flatMap(({ places }) => places.map(({ away }) => away.length()))));
        const shapes = shapesOf(system);
        return system.parts.map((part): Item => ({ id: ++this.ids, system, part, order: { engine, system: system.id, shape: shapes.indexOf(part.shape) }, moves: part.places.some(({ at }) => typeof at === "function"), mesh: null, levels: [] }));
      });
    if (this.fixed.length === 0) this.fixed = list(fixedSystems(), "");
    const old = this.items.filter((item) => !this.fixed.includes(item));
    const [selected, opened] = [this.selected, this.opened];
    this.selection.show(null);
    this.hover(null);
    for (const item of old) {
      this.discard(item);
      this.farthest.parts.delete(item.system);
      this.shapes.get(nameOf(item.order))?.dispose();
      this.shapes.delete(nameOf(item.order));
    }
    const fitted = list(fittedSystems(this.sizes), engine);
    this.items = [...fitted, ...this.fixed];
    this.systems.splice(0, Infinity, ...new Set(this.items.map(({ system }) => system)));
    this.farthest.car = Math.max(...this.items.flatMap(({ system, part }) => part.places.map((place) => outOf(system, place).length())));
    this.opened = this.systems.find(({ id }) => id === opened?.id) ?? null;
    if (selected && old.includes(selected.item)) {
      const { system, part: { name, group } } = selected.item;
      const twin = this.items.find((item) => item.system.id === system.id && item.part.name === name && item.part.group === group);
      this.selected = twin ? { item: twin, copy: Math.min(selected.copy, twin.part.places.length - 1) } : null;
      if (!twin) this.alone = this.close = false;
    }
    if (this.group && !this.items.some(({ system, part }) => system === this.opened && part.group === this.group)) this.group = null;

    this.fire?.mesh.removeFromParent();
    this.fire?.dispose();
    this.fire = new Fire(this.sizes);
    this.marks.add(this.fire.mesh);
    this.lookout.forget();
    this.orderShapes();
    this.arrange();
  }

  /** What can be seen now comes first, from the outside in, and in each system the castings, of which there is one each and which take longest. */
  private orderShapes(): void {
    const missing = this.items.filter(({ order }) => !this.shapes.has(nameOf(order)));
    const depth = ({ system, part }: Item) => (system === this.opened ? 10 : part.inside ? 30 : 20);
    const urgency = (item: Item) => 1000 * (this.isShown(item) ? OUTSIDE_IN.indexOf(item.system.id) + 1 || 9 : depth(item)) + Math.min(999, item.part.places.length);
    const orders = new Map(missing.sort((a, b) => urgency(a) - urgency(b)).map(({ order }) => [nameOf(order), order]));
    const total = new Set(this.items.map(({ order }) => nameOf(order))).size;
    this.made = { done: total - orders.size, total };
    void this.workshop.request([...orders.values()]);
  }

  private deliver(answer: Answer): void {
    const name = nameOf(answer);
    const items = this.items.filter(({ order }) => nameOf(order) === name);
    if (items.length === 0 || !this.studio || this.shapes.has(name)) return;
    this.made.done++;
    if ("problem" in answer) console.error(`${items[0].part.name}: ${answer.problem}`);
    const shape = "packed" in answer ? Object.assign(unpack(answer.packed), { levels: answer.packed.levels }) : Object.assign(new BufferGeometry(), { levels: [] });
    this.shapes.set(name, shape);
    if ("packed" in answer) for (const item of items) this.realise(item, shape);
    this.quietAt = performance.now() + 450;
    this.arrange();
  }

  private realise(item: Item, shape: BufferGeometry & Pick<Packed, "levels">): void {
    // Every part picks its own level of detail, so it has a geometry of its own that refers to the shared corners.
    const geometry = new BufferGeometry();
    Object.assign(geometry, { attributes: shape.attributes, index: shape.index, boundingBox: shape.boundingBox, boundingSphere: shape.boundingSphere });
    const mesh = new InstancedMesh(geometry, this.studio!.solid, item.part.places.length);
    mesh.boundingSphere = new Sphere();
    mesh.matrixAutoUpdate = false;
    mesh.userData.simplest = shape.levels.at(-1);
    this.finder.register(mesh, item.id);
    Object.assign(item, { mesh, levels: shape.levels });
    this.dress(item);
    this.parts.add(mesh);
  }

  /** Gives a mesh the surface it has now: worn on the bench, clean everywhere else. */
  private dress(item: Item): void {
    if (!item.mesh) return;
    const shape = this.shapes.get(nameOf(item.order))!;
    const worn = this.benchLook !== null && this.onBench(item);
    const { geometry } = item.mesh;
    if (geometry.attributes === shape.attributes && !worn) return;
    // Frees what belongs to this surface alone. Shared corners go to the graphics card once more.
    geometry.dispose();
    geometry.attributes = worn ? { ...shape.attributes, ...wear(shape, this.benchLook!) } : shape.attributes;
  }

  private onBench(item: Item): boolean {
    return this.bench !== null && item.part.places.some((_, copy) => holds(this.bench!, item, copy));
  }

  private discard(item: Item): void {
    if (!item.mesh) return;
    item.mesh.removeFromParent();
    item.mesh.geometry.dispose();
    item.mesh.dispose();
    item.mesh = null;
  }

  // Going deeper and coming back

  /** Shows a unit where it sits. */
  show(unit: Unit): void {
    const find = (item: Item) => item.part.places.findIndex((_, copy) => holds(unit, item, copy));
    const item = unit.parts.map((name) => this.items.find((each) => each.part.name === name && find(each) >= 0)).find((each) => each !== undefined);
    if (!item) return;
    this.open(item.system);
    this.select({ item, copy: find(item) });
  }

  /** Puts a unit on the bench, alone. */
  layOut(unit: Unit, look: Look | null): void {
    this.putBack();
    this.opened = this.systems.find(({ id }) => id === unit.system)!;
    this.goal.system = this.now.system = 0;
    this.playing = 0;
    this.group = this.selected = this.cut = null;
    this.alone = this.close = this.running = false;
    [this.bench, this.benchLook] = [unit, look];
    for (const item of this.items) if (this.onBench(item)) this.dress(item);
    this.arrange();
    this.fly();
    this.orderShapes();
  }

  /** Clears the bench. Returns whether something lay on it. */
  putBack(): boolean {
    if (!this.bench) return false;
    const laid = this.items.filter((item) => this.onBench(item));
    this.bench = this.benchLook = null;
    laid.forEach((item) => this.dress(item));
    this.goal.system = this.now.system = 0;
    this.playing = 0;
    this.selected = null;
    this.arrange();
    this.fly();
    return true;
  }

  /** Opens a system, or goes back to the whole car. */
  open(system: System | null): void {
    this.putBack();
    if (system !== this.opened) {
      this.goal.system = this.now.system = 0;
      this.playing = 0;
    }
    this.opened = system;
    if (this.selected && system && this.selected.item.system !== system) this.selected = null;
    this.group = null;
    this.alone = this.close = false;
    if (!system || !this.canRun) this.running = false;
    this.arrange();
    this.fly();
    this.orderShapes();
  }

  showGroup(system: System, group: string): void {
    this.putBack();
    if (system !== this.opened) this.open(system);
    this.group = group;
    this.alone = this.close = false;
    if (this.selected?.item.part.group !== group) this.selected = null;
    this.arrange();
    this.fly();
  }

  select(selection: Selection | null): void {
    const [wasClose, wasAlone] = [this.close, this.alone];
    this.selected = selection;
    this.close = false;
    this.alone = false;
    if (selection && this.group && selection.item.part.group !== this.group) this.group = null;
    this.arrange();
    if (wasAlone || (wasClose && !selection)) this.fly();
  }

  /** Goes one step back towards the whole car. Returns false when it is there already. */
  up(): boolean {
    if (this.putBack()) return true;
    if (this.close || this.alone) {
      this.close = this.alone = false;
      this.arrange();
      this.fly();
    } else if (this.selected) this.select(null);
    else if (this.group) {
      this.group = null;
      this.arrange();
      this.fly();
    } else if (this.opened) this.open(null);
    else return false;
    return true;
  }

  showAlone(alone: boolean): void {
    this.alone = alone;
    this.close = false;
    this.arrange();
    this.fly();
  }

  /** Flies to the selected part, on the side where it is not hidden. If there is none, the other parts go away. */
  lookCloser(): void {
    if (!this.selected?.item.mesh) return;
    this.arrange();
    this.settle();
    const { item, copy } = this.selected;
    const frame = this.boxOf(item, copy).getBoundingSphere(new Sphere());
    const from = this.alone ? null : this.sideInView(item, copy, frame);
    if (from === "hidden") this.alone = true;
    this.close = true;
    this.arrange();
    this.orbit.flyTo(frame, from instanceof Vector3 ? from : undefined);
  }

  private sideInView({ id, mesh }: Item, copy: number, frame: Sphere): Vector3 | "hidden" | null {
    const lens = this.orbit.camera.clone();
    lens.aspect = 1;
    const distance = frame.radius / Math.sin(MathUtils.degToRad(lens.fov / 2));
    Object.assign(lens, { near: distance / 50, far: distance + 20 });
    lens.layers.enableAll();
    lens.updateProjectionMatrix();
    const share = (from: Vector3) => {
      lens.position.copy(frame.center).addScaledVector(from, distance);
      lens.lookAt(frame.center);
      lens.updateMatrixWorld();
      return this.find(() => {
        const seen = this.finder.count(lens, id, copy);
        const others = this.parts.children.filter((other) => other.visible && other !== mesh);
        others.forEach((other) => (other.visible = false));
        const all = this.finder.count(lens, id, copy);
        others.forEach((other) => (other.visible = true));
        return seen / Math.max(1, all);
      });
    };
    if (share(this.orbit.direction) >= ENOUGH) return null;
    const best = ANGLES.map(([around, up]) => {
      const [a, e] = [MathUtils.degToRad(around), MathUtils.degToRad(up)];
      const from = new Vector3(Math.cos(e) * Math.cos(a), Math.cos(e) * Math.sin(a), Math.sin(e));
      return { from, share: share(from) };
    }).reduce((a, b) => (b.share > a.share ? b : a));
    return best.share < HIDDEN ? "hidden" : best.from;
  }

  // Controls

  get apart(): number {
    return this.opened ? this.goal.system : this.goal.car;
  }

  set apart(value: number) {
    this.goal[this.opened ? "system" : "car"] = MathUtils.clamp(value, 0, 1);
    this.stale.places = true;
  }

  /** Something in the opened system follows the crankshaft. */
  get canRun(): boolean {
    return this.items.some(({ system, moves }) => system === this.opened && moves);
  }

  run(running: boolean): void {
    if (running && !this.canRun) this.open(this.systems.find(({ id }) => id === "engine")!);
    this.running = running;
    this.arrange();
  }

  setCut(cut: Cut | null): void {
    this.cut = cut;
    this.arrange();
  }

  /** The side of a cut that is nearer to the visitor, so that it opens towards them. */
  nearSide(axis: Cut["axis"]): 1 | -1 {
    return this.orbit.direction[axis] >= 0 ? 1 : -1;
  }

  /** Degrees since each cylinder fired, by number, for the strip that shows the firing order. */
  get burning(): number[] {
    return this.sizes.layout.cylinders.map(({ fires }) => (((this.crank - fires) % 720) + 720) % 720);
  }

  hover(selection: Selection | null): void {
    if (selection?.item === this.hovered?.item && selection?.copy === this.hovered?.copy) return;
    const hidden = [this.hovered, selection].some((each) => each?.item.part.inside);
    this.hovered = selection;
    if (hidden) this.stale.places = true;
    this.stale.picture = true;
  }

  // Pointing. Places are pixels from the upper left corner of the picture.

  /** The part there will be highlighted before long. */
  pointAt(x: number, y: number): void {
    this.pointedAt = { x, y };
  }

  pointAway(): void {
    this.pointedAt = this.anchor = null;
    this.hover(null);
  }

  async pick(x: number, y: number): Promise<Selection | null> {
    const { clientWidth, clientHeight } = this.surface;
    const hit = await this.find(() => this.finder.at(this.orbit.camera, x, y, clientWidth, clientHeight));
    this.anchor = hit?.point ?? null;
    return this.selectionOf(hit);
  }

  zoom(factor: number): void {
    this.orbit.zoom(factor, factor < 1 && this.anchor ? this.anchor : undefined);
  }

  private selectionOf(hit: Hit | null): Selection | null {
    const item = hit && this.items.find(({ id }) => id === hit.id);
    return item ? { item, copy: hit.copy } : null;
  }

  /** Casings that have turned to glass are looked through, and windows if one wishes. */
  private find<T>(look: () => T, windows = false): T {
    const clear = this.items.filter((item) => item.mesh?.visible && (this.isGlass(item) || (windows && item.part.look === "glass"))).map(({ mesh }) => mesh!);
    clear.forEach((mesh) => (mesh.visible = false));
    this.renderer.clippingPlanes = this.plane ? [this.plane] : [];
    const result = look();
    this.renderer.clippingPlanes = [];
    clear.forEach((mesh) => (mesh.visible = true));
    return result;
  }

  // Every picture

  frame(dt: number): void {
    if (!this.studio) return;
    this.play(dt);
    this.glide(dt);
    const turning = this.running;
    if (turning) this.crank += this.speed * 6 * Math.min(dt, 0.05);
    if (this.stale.places) this.settle();
    else if (turning) for (const item of this.items) if (item.mesh?.visible && item.moves) this.position(item);

    const moved = this.orbit.update(Math.min(dt, 0.05));
    if (this.isWhole) this.find(() => void this.lookout.look(this.orbit.camera, this.around), true);
    const settling = performance.now() < this.quietAt;
    if (moved || turning || this.stale.picture) {
      this.stale.picture = false;
      this.improving = this.draw(false);
    } else if (this.improving && !settling) {
      this.improving = this.draw(true);
      if (this.isWhole && !this.improving) this.find(() => void this.lookout.notice(this.orbit.camera), true);
    }
    void this.lookUnderPointer();
  }

  private play(dt: number): void {
    if (this.playing === 0) return;
    this.apart += (this.playing * Math.min(dt, 0.05)) / TAKE_APART;
    if (this.apart === (this.playing === 1 ? 1 : 0)) this.playing = 0;
    this.onChange();
  }

  /** While a system is open the car around it is gone, and the system comes to rest where it belongs. */
  private glide(dt: number): void {
    const share = this.orbit.abrupt ? 1 : 1 - Math.exp(-dt / GLIDE);
    const goals = { car: this.opened ? 0 : this.goal.car, system: this.goal.system };
    for (const level of ["car", "system"] as const) {
      const gap = goals[level] - this.now[level];
      if (gap === 0) continue;
      this.now[level] = Math.abs(gap) < 1e-4 ? goals[level] : this.now[level] + gap * share;
      this.stale.places = true;
    }
  }

  private async lookUnderPointer(): Promise<void> {
    if (!this.pointedAt || this.finding) return;
    const { x, y } = this.pointedAt;
    this.pointedAt = null;
    this.finding = true;
    const selection = await this.pick(x, y).finally(() => (this.finding = false));
    this.hover(selection);
  }

  private draw(still: boolean): boolean {
    const { renderer, marks, selection, pointer, selected, hovered, fire } = this;
    const { camera } = this.orbit;
    this.chooseDetail(still ? FINE : COARSE, still);
    const more = this.studio!.draw(camera, still);

    // Nothing covers the part one looks at closely, or alone.
    const lit = selected && !this.close && !this.alone ? selected : null;
    const show = (highlight: Highlight, choice: Selection | null) => {
      const mesh = choice?.item.mesh?.visible ? choice.item.mesh : null;
      const glass = choice && this.isGlass(choice.item) ? 0.4 : 1;
      highlight.show(mesh, choice?.copy, mesh ? MathUtils.clamp(200 / this.pixelsOf(mesh), 0.25, 1) * glass : 1);
    };
    show(selection, lit);
    const pointed = hovered && hovered.item !== selected?.item ? hovered : null;
    show(pointer, pointed);
    fire!.mesh.visible = this.running && this.opened?.id === "engine" && !this.alone;
    if (fire!.mesh.visible) fire!.update(this.crank, new Vector3(...this.opened!.origin), 1 - this.now.system);
    if (fire!.mesh.visible || lit || pointed) {
      renderer.autoClear = false;
      renderer.clippingPlanes = this.plane ? [this.plane] : [];
      if ((still || this.running) && (lit || pointed)) {
        // The improved picture is a flat sheet, and glass hides nothing: highlights are told what is in front of them.
        renderer.clearDepth();
        this.parts.overrideMaterial = this.depth;
        this.find(() => renderer.render(this.parts, camera));
        this.parts.overrideMaterial = null;
        renderer.clippingPlanes = this.plane ? [this.plane] : [];
      }
      renderer.render(marks, camera);
      renderer.clippingPlanes = [];
      renderer.autoClear = true;
    }
    return more;
  }

  /**
   * Small parts are drawn with few triangles, and those too small to see not at all. The nearest come first and hide the rest.
   * While the camera moves, what others hide is left out too; the pictures that are added up afterwards show everything.
   */
  private chooseDetail(error: number, still: boolean): void {
    const [seen, mirrored] = still || !this.isWhole ? [null, null] : this.seenParts();
    const chosen = [this.selected?.item, this.hovered?.item];
    for (const item of this.items) {
      const { id, mesh, levels, part } = item;
      if (!mesh?.visible) continue;
      mesh.renderOrder = this.distanceTo(mesh);
      const size = this.pixelsOf(mesh);
      const level = levels[size * STRAY[2] < error ? 2 : size * STRAY[1] < error ? 1 : 0];
      mesh.geometry.setDrawRange(level.start, level.count);
      const always = part.look === "glass" || chosen.includes(item);
      const [inPicture, inMirror] = [size >= TINY && (always || !seen || seen.has(id)), size >= TINY && (always || !mirrored || mirrored.has(id))];
      if (inPicture && inMirror) mesh.layers.set(0);
      else mesh.layers.set(inPicture ? ONLY.picture : inMirror ? ONLY.mirror : ONLY.shadow);
    }
  }

  /** Nothing is open, cut or on its way: the car as one would find it in the garage, with every part there. */
  private get isWhole(): boolean {
    return !this.opened && !this.alone && !this.cut && this.goal.car === 0 && this.now.car === 0 && this.made.done === this.made.total;
  }

  /** The parts that show in the picture and in the floor, or null for one of them if that is not known. */
  private seenParts(): [Set<number> | null, Set<number> | null] {
    const { position } = this.orbit.camera;
    if (this.shown.distanceToPoint(position) < AFAR) return [null, null];
    const below = position.clone().setZ(2 * this.shown.min.z - position.z);
    return [this.lookout.seenFrom(position, this.around), this.lookout.seenFrom(below, this.around)];
  }

  /** Radius in the picture of the copy that is nearest to the camera. */
  private pixelsOf(mesh: InstancedMesh): number {
    const slope = Math.tan(MathUtils.degToRad(this.orbit.camera.fov / 2));
    return ((mesh.geometry.boundingSphere!.radius / this.distanceTo(mesh)) * this.renderer.domElement.height) / 2 / slope;
  }

  private distanceTo({ boundingSphere }: InstancedMesh): number {
    const { camera } = this.orbit;
    return Math.max(camera.near, boundingSphere!.center.distanceTo(camera.position) - boundingSphere!.radius);
  }

  // Places

  private isShown(item: Item): boolean {
    const { system, part } = item;
    if (this.bench) return this.onBench(item);
    const chosen = item === this.selected?.item;
    if (this.alone) return chosen;
    // Out of sight or not, its highlight shines through what is in front of it.
    if (chosen || item === this.hovered?.item) return true;
    if (!this.opened) return !part.inside || this.cut !== null;
    if (system !== this.opened) return false;
    if (this.group !== null) return part.group === this.group;
    return !part.inside || this.running || this.cut !== null || this.goal.system > 0 || this.now.system > 0;
  }

  private isGlass({ system, part }: Item): boolean {
    return this.running && !this.alone && system === this.opened && part.casing === true;
  }

  /** What is shown has changed. */
  private arrange(): void {
    this.stale.places = this.stale.picture = true;
    this.onChange();
  }

  /** Puts every part that is shown in its place, then lets camera, light and cutting plane follow. */
  private settle(): void {
    if (!this.studio) return;
    this.stale.places = false;
    this.stale.picture = true;
    this.shown.makeEmpty();
    for (const item of this.items) {
      const shown = this.isShown(item);
      if (item.mesh) {
        item.mesh.visible = shown;
        item.mesh.material = this.materialOf(item);
        if (shown) {
          this.position(item);
          this.shown.union(this.boxAround(item));
        }
      } else if (shown) item.part.places.forEach((_, copy) => this.shown.expandByPoint(new Vector3().setFromMatrixPosition(this.placed(item, copy))));
    }
    if (this.shown.isEmpty()) return;
    this.studio.fit(this.shown);
    this.shown.getBoundingSphere(this.around);
    // Of all the casings one behind the other only the first is seen, or what moves inside would drown in reflections.
    this.studio.glass.depthWrite = this.running;
    this.place(this.cut);
    const { close, selected } = this;
    // A part that runs up and down is not followed, or everything else would seem to move.
    if (close && this.running) return;
    const frame = close && selected?.item.mesh ? this.boxOf(selected.item, selected.copy).getBoundingSphere(new Sphere()) : this.sphereAroundAll();
    const framed = [this.opened?.id, this.group, this.alone, close].join();
    this.orbit[framed === this.framed ? "follow" : "adopt"](frame);
    this.framed = framed;
  }

  private place(cut: Cut | null): void {
    this.plane = null;
    if (cut) {
      const [low, high] = [this.shown.min[cut.axis], this.shown.max[cut.axis]];
      const normal = new Vector3().setComponent(AXES.indexOf(cut.axis), -cut.side);
      this.plane = new Plane(normal, cut.side * MathUtils.lerp(low, high, cut.share));
    }
    this.studio!.cut.set(this.plane);
  }

  private fly(): void {
    this.settle();
    if (!this.shown.isEmpty()) this.orbit.flyTo(this.sphereAroundAll());
  }

  private materialOf(item: Item): Material {
    const { solid, glass, paint } = this.studio!;
    if (item.part.look === "glass" || this.isGlass(item)) return glass;
    return item.part.look === "paint" ? paint : solid;
  }

  /** Tighter than a sphere around the box, whose corners are empty when an engine has come apart like a star. */
  private sphereAroundAll(): Sphere {
    const sphere = this.shown.getBoundingSphere(new Sphere());
    const [middle, at] = [new Vector3(), new Matrix4()];
    let reach = 0;
    for (const { mesh } of this.items) {
      if (!mesh?.visible) continue;
      const { center, radius } = mesh.geometry.boundingSphere!;
      for (let copy = 0; copy < mesh.count; copy++) {
        middle.copy(center).applyMatrix4(at.fromArray(mesh.instanceMatrix.array, 16 * copy));
        reach = Math.max(reach, middle.distanceTo(sphere.center) + radius);
      }
    }
    if (reach > 0) sphere.radius = Math.min(sphere.radius, reach);
    return sphere;
  }

  private position(item: Item): void {
    const { instanceMatrix } = item.mesh!;
    item.part.places.forEach((_, copy) => this.placed(item, copy).toArray(instanceMatrix.array, 16 * copy));
    instanceMatrix.needsUpdate = true;
  }

  /** Around all copies, from the places written last. Moving parts hardly leave it, so it is not made for every picture. */
  private boxAround({ mesh, part, moves }: Item): Box3 {
    const { boundingBox } = mesh!.geometry;
    const [all, one, at] = [new Box3(), new Box3(), new Matrix4()];
    part.places.forEach((_, copy) => all.union(one.copy(boundingBox!).applyMatrix4(at.fromArray(mesh!.instanceMatrix.array, 16 * copy))));
    all.getBoundingSphere(mesh!.boundingSphere!);
    if (moves) mesh!.boundingSphere!.radius += STROKE;
    return all;
  }

  boxOf(item: Item, copy: number): Box3 {
    return item.mesh!.geometry.boundingBox!.clone().applyMatrix4(this.placed(item, copy));
  }

  /** Where a copy is now, in the axes of the car. */
  private placed(item: Item, copy: number): Matrix4 {
    const { part, system } = item;
    if (this.bench && !holds(this.bench, item, copy)) {
      // Shrunk to nothing inside another one, it is neither seen nor in the way of the camera.
      const first = part.places.findIndex((_, other) => holds(this.bench!, item, other));
      return first < 0 ? new Matrix4().makeScale(0, 0, 0) : this.placed(item, first).scale(NOTHING);
    }
    const place = part.places[copy];
    const apart = system === this.opened ? progress(this.now.system, place.away.length(), this.farthest.parts.get(system)!) : 0;
    const at = typeof place.at === "function" ? place.at(this.crank, apart) : place.at.clone();
    const [x, y, z] = system.origin;
    at.elements[12] += x + place.away.x * apart;
    at.elements[13] += y + place.away.y * apart;
    at.elements[14] += z + place.away.z * apart;
    if (this.now.car === 0) return at;
    const out = outOf(system, place);
    const share = progress(this.now.car, out.length(), this.farthest.car);
    at.elements[12] += out.x * share;
    at.elements[13] += out.y * share;
    at.elements[14] += out.z * share;
    return at;
  }

  /** Where the middle of a copy is in the picture, in pixels, or null when it is outside or cut away. */
  project({ item, copy }: Selection): { x: number; y: number } | null {
    if (!item.mesh?.visible) return null;
    const middle = this.boxOf(item, copy).getCenter(new Vector3());
    if (this.plane && this.plane.distanceToPoint(middle) < 0) return null;
    const { x, y, z } = middle.project(this.orbit.camera);
    if (Math.abs(x) > 1 || Math.abs(y) > 1 || z > 1) return null;
    return { x: ((x + 1) / 2) * this.surface.clientWidth, y: ((1 - y) / 2) * this.surface.clientHeight };
  }
}

/** Everything about the renderer that the studio or this view may touch. */
const SETTINGS = ["toneMapping", "toneMappingExposure", "outputColorSpace", "autoClear", "clippingPlanes", "localClippingEnabled"] as const;

const NOTHING = new Vector3();

const outOf = (system: System, place: Place) => place.out ?? new Vector3(...system.out);
