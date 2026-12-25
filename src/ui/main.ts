// The pit wall: puts the session, the picture, the sound and the panels together and runs the frame loop.

import type { Scenario } from "../bench/scenario.ts";
import type { Build } from "../host/firmware.ts";
import { BreakSheet } from "./break-sheet.ts";
import { flawOf, openBuiltIn, openFile, openRig } from "./builds.ts";
import { Charts } from "./charts.ts";
import { findCorners } from "./circuit.ts";
import { find, make, write } from "./dom.ts";
import { DriveSheet } from "./drive-sheet.ts";
import { Driving } from "./driving.ts";
import { Opening, type Direction } from "./opening.ts";
import { Caption, Dash, RoadMap, Tags } from "./overlay.ts";
import { ProveSheet } from "./prove-sheet.ts";
import { Session, type CarIndex, type Dial } from "./session.ts";
import { Sound } from "./sound.ts";
import { Stage, type Camera } from "./stage.ts";
import { TeardownSheet } from "./teardown/sheet.ts";
import { capitalised, carName, Tower } from "./tower.ts";
import { anyWheelLocked, isOffRoad } from "./words.ts";

type Tab = "watch" | "drive" | "break" | "prove" | "teardown";
const TABS: readonly Tab[] = ["watch", "drive", "break", "prove", "teardown"];
const TITLES: Record<Tab, string> = { watch: "", drive: "Drive", break: "Break car B", prove: "Prove the firmware", teardown: "Teardown" };

const CAMERAS: readonly Camera[] = ["tv", "chase", "roof", "wheel"];
const CAMERA_WORDS: Record<Camera, string> = {
  tv: "Trackside camera", chase: "Camera behind the car", roof: "Roof camera", wheel: "Front wheel camera",
};
const SLOW = 0.25;
const REWIND_SECONDS = 5;
/** Panels with numbers change this often; faster cannot be read. */
const PANEL_MS = 100;

// Without this a browser that cannot draw the scene would show "Building the circuit" for ever.
window.addEventListener("error", ({ message }) => write(find("loading"), `The page could not start. ${message}`));

const [rig, builds] = await Promise.all([openRig(), openBuiltIn()]);
const session = await Session.create(rig, builds[0]);
const { track } = session.cars[0].sim;
const corners = findCorners(track);

const stage = new Stage(find<HTMLCanvasElement>("stage"));
const sound = new Sound();
const driving = new Driving();
const caption = new Caption();
const tags = new Tags();
const dash = new Dash();
const map = new RoadMap(track);
const charts = new Charts(session, corners);
const tower = new Tower(session, corners, builds, { follow, install, open });
const sheets = {
  drive: new DriveSheet(session),
  break: new BreakSheet(() => session.cars[1].sim),
  prove: new ProveSheet(rig, builds, watchScenario),
  teardown: new TeardownSheet(stage.renderer, find("teardown"), find("bench"), raceEngine),
};

let tab: Tab = "watch";
/** The tab from which the visitor opened the teardown. */
let interrupted: Tab = "watch";
let opening: Opening | null = new Opening();
let lockedAt: number | null = null;
let slow = false;
let soundOn = false;
/** The driving scene waits for the first key. */
let waiting = false;
/** The stage is building a venue; the cars must not leave without the picture. */
let building = true;
let venue = "";

const now = () => performance.now() / 1000;
const say = (text: string) => caption.say(text, now());

function follow(car: CarIndex): void {
  if (session.cars[car]) stage.followed = car;
}

function install(car: CarIndex, build: Build): void {
  // A broken function has to be switched on for the visitor to see it.
  if (flawOf(build) && session.electronicsOff(car)) {
    session.turnDial(car, "dial_tc", 5);
    session.turnDial(car, "dial_abs", 5);
  }
  void session.install(car, build).then(() => {
    tower.refreshBuilds();
    say(`${build.name} is now in ${carName(car)}.`);
  });
}

async function open(car: CarIndex, file: File): Promise<void> {
  try {
    const build = await openFile(file);
    builds.push(build);
    sheets.prove.refreshBuilds();
    install(car, build);
  } catch (error) {
    say(`${(error as Error).message}. ${capitalised(carName(car))} keeps ${session.buildOf(car).name}.`);
  }
}

/** Puts an engine from the teardown into car A and lines up for a new race. */
function raceEngine(engine: string): void {
  select("watch");
  if (session.scene !== "race") session.enter("race");
  session.fitEngine(0, engine);
  say(`${capitalised(carName(0))} now has the ${session.engineOf(0).name}.`);
}

/** The cars stand somewhere else: tell everyone who remembers where they were. */
session.onJump = () => {
  session.cars.forEach((_, i) => sound.fit(i as CarIndex, session.engineOf(i as CarIndex)));
  const wanted = JSON.stringify(session.venue);
  if (session.cars.length === 1) stage.followed = 0;
  labelCars();
  tags.clear();
  if (session.scene === "break") sheets.break.apply();
  if (wanted === venue) stage.cut();
  else void buildVenue(wanted);
};

async function buildVenue(wanted: string): Promise<void> {
  venue = wanted;
  building = true;
  stage.setVenue(session.cars[0].sim, session.venue);
  stage.cut();
  await stage.prepare();
  building = false;
}

function labelCars(): void {
  session.cars.forEach(({ sim }, i) => {
    const car = i as CarIndex;
    stage.setSill(car, session.electronicsOff(car) ? "electronics off" : `fw ${sim.version}`);
  });
}

function watchScenario(scenario: Scenario, build: Build): void {
  endOpening();
  driving.release(session.cars[0].sim);
  waiting = false;
  void session.watch(scenario, build).then(() => {
    follow(0);
    useCamera("tv");
    say(`${scenario.title}: ${scenario.runs.slice(0, 2).map(({ label }, i) => `${carName(i as CarIndex)}, ${label}`).join("; ")}.`);
  });
}

function select(next: Tab): void {
  endOpening();
  if (next === "teardown") return enterTeardown();
  if (tab === "teardown" && leaveTeardown(next)) return;
  tab = next;
  if (next !== "drive") {
    driving.release(session.cars[0].sim);
    waiting = false;
  }
  // Car B still broken would look like a fault of the firmware under test.
  const leftBroken = next === "prove" && session.scene === "break";
  if (leftBroken || (next === "watch" && session.scene !== "race")) session.enter("race");
  if (next === "drive" && session.scene !== "drive") {
    session.enter("drive");
    waiting = true;
  }
  if (next === "break" && session.scene !== "break") session.enter("break");
  if (next === "watch" || next === "drive" || leftBroken) {
    useCamera(next === "drive" ? "chase" : "tv");
    follow(0);
  }
  if (next === "break") follow(1);
  showSheet(next !== "watch");
}

/** Meanwhile the race stands still, just as it is. */
function enterTeardown(): void {
  if (tab !== "teardown") {
    interrupted = tab;
    driving.release(session.cars[0].sim);
    document.body.classList.add("teardown-open");
    sheets.teardown.enter();
    tab = "teardown";
    updateSound(false);
  }
  showSheet(true);
}

/** Returns whether this is the tab the visitor came from, so that nothing has to be set up. */
function leaveTeardown(next: Tab): boolean {
  document.body.classList.remove("teardown-open");
  sheets.teardown.leave();
  if (next !== interrupted) return false;
  tab = next;
  // Whoever was driving takes the wheel again when ready.
  waiting = session.scene === "drive";
  showSheet(next !== "watch");
  return true;
}

/** A driving key was touched while something else was going on. */
function takeTheWheel(): void {
  select("drive");
  waiting = false;
  showSheet(false);
}

function showSheet(open: boolean): void {
  document.body.classList.toggle("sheet-open", open);
  driving.asleep = tab === "teardown" || (open && (tab === "break" || tab === "prove"));
  find("sheet").hidden = !open;
  if (open && tab !== "watch") {
    if (tab === "teardown") find("sheet-title").replaceChildren(sheets.teardown.path);
    else write(find("sheet-title"), TITLES[tab]);
    find("sheet-body").replaceChildren(sheets[tab].element);
    find("sheet-body").scrollTop = 0;
  }
  for (const name of TABS) find(`tab-${name}`).setAttribute("aria-pressed", String(name === tab));
  placeMap();
}

const wide = matchMedia("(min-width: 900px)");
wide.addEventListener("change", placeMap);
/** The sheet covers the map's corner on wide screens, so the map moves into its header. */
function placeMap(): void {
  const inSheet = wide.matches && document.body.classList.contains("sheet-open");
  find(inSheet ? "sheet-header" : "picture").append(find("map"));
}

function useCamera(camera: Camera): void {
  stage.camera = camera;
  find("camera").title = `${CAMERA_WORDS[camera]} (C)`;
}

function nextCamera(): void {
  useCamera(CAMERAS[(CAMERAS.indexOf(stage.camera) + 1) % CAMERAS.length]);
  say(`${CAMERA_WORDS[stage.camera]}.`);
}

function toggleSlow(): void {
  slow = !slow;
  find("slow").setAttribute("aria-pressed", String(slow));
}

function togglePause(): void {
  session.paused = !session.paused;
}

function toggleTelemetry(): void {
  const shown = document.body.classList.toggle("telemetry-open");
  find("telemetry-toggle").setAttribute("aria-pressed", String(shown));
}

async function toggleSound(): Promise<void> {
  soundOn = !soundOn;
  if (soundOn) await sound.start();
  write(find("sound"), soundOn ? "Sound off" : "Sound on");
}

function turnDial(dial: Dial, change: number): void {
  if (session.scene === "replay") return;
  const car = stage.followed;
  session.turnDial(car, dial, session.dial(car, dial) + change);
  labelCars();
  const setting = session.dial(car, dial);
  say(`${dial === "dial_tc" ? "Traction control" : "ABS"} of ${carName(car)}: ${setting === 0 ? "off" : `${setting} of 11`}.`);
}

function restart(): void {
  driving.release(session.cars[0].sim);
  waiting = session.scene === "drive";
  session.restart();
}

/** In Drive the cars then wait for a key, so that the player is ready for the corner. */
function rewind(): void {
  if (!session.canRewind) return;
  session.rewind(REWIND_SECONDS);
  driving.release(session.cars[0].sim);
  waiting = session.scene === "drive";
}

const SHORTCUTS: Readonly<Record<string, () => void>> = {
  Space: togglePause,
  Backspace: rewind,
  KeyC: nextCamera,
  KeyM: () => void toggleSound(),
  KeyT: toggleTelemetry,
  Digit1: () => turnDial("dial_tc", -1),
  Digit2: () => turnDial("dial_tc", 1),
  Digit3: () => turnDial("dial_abs", -1),
  Digit4: () => turnDial("dial_abs", 1),
};

window.addEventListener("keydown", (event) => {
  if (event.ctrlKey || event.altKey || event.metaKey) return;
  if (tab === "teardown") {
    if (sheets.teardown.key(event)) event.preventDefault();
    return;
  }
  if (event.repeat) return;
  const { target } = event;
  if (target instanceof Element && target.closest("input, select")) return;
  // Space presses the button that has the focus.
  if (event.code === "Space" && target instanceof Element && target.closest("button, summary")) return;
  if (!SHORTCUTS[event.code]) return;
  event.preventDefault();
  SHORTCUTS[event.code]();
});

for (const name of TABS) find(`tab-${name}`).addEventListener("click", () => select(name));
find("sheet-close").addEventListener("click", () => {
  showSheet(false);
  find(`tab-${tab}`).focus();
});
find("pause").addEventListener("click", togglePause);
find("slow").addEventListener("click", toggleSlow);
find("rewind").addEventListener("click", rewind);
find("restart").addEventListener("click", restart);
find("camera").addEventListener("click", nextCamera);
find("telemetry-toggle").addEventListener("click", toggleTelemetry);
find("sound").addEventListener("click", () => void toggleSound());

function endOpening(): void {
  if (!opening) return;
  opening = null;
  stage.shot = null;
  document.body.classList.remove("opening");
}

// The first key only ends the opening, so nobody steers into the grass by pressing one to skip it.
window.addEventListener("keydown", (event) => {
  if (!opening) return;
  event.stopImmediatePropagation();
  endOpening();
}, { capture: true });
window.addEventListener("pointerdown", endOpening, { capture: true });

/** The picture stops while the page is hidden, and the engines must stop with it. */
document.addEventListener("visibilitychange", () => updateSound(true));

function updateSound(trackside: boolean): void {
  sound.muted = !soundOn || document.hidden || tab === "teardown" || session.paused || waiting || building || session.finished;
  const { cars } = session;
  sound.update(cars.map(({ sim }) => sim), stage.followed, cars.map((_, i) => stage.hearing(i as CarIndex)), trackside);
}

function direct(): Direction | null {
  if (!opening) return null;
  const cars = session.cars.map(({ sim }) => sim);
  const time = cars[0].tick / 1000;
  if (lockedAt === null && opening.watchesForLock(time) && cars.some(anyWheelLocked)) lockedAt = time;
  const direction = opening.at({ time, lockedAt, cars });
  if (!direction) endOpening();
  return direction;
}

function captionFor(direction: Direction | null): string {
  if (direction) return direction.caption;
  if (waiting) return "Press an arrow key and drive.";
  if (session.finished) return `${session.results.map(capitalised).join(". ")}.`;
  if (session.paused) return "Paused";
  return stranded() ? "R puts you back. Backspace rewinds." : "";
}

/** The player has left the road, or stands against something: there is no reverse gear. */
function stranded(): boolean {
  const { sim } = session.cars[0];
  return session.scene === "drive" && (isOffRoad(sim) || sim.get("speed") < 1);
}

let lastFrame = performance.now();
let lastPanel = 0;

function frame(time: number): void {
  requestAnimationFrame(frame);
  const dt = Math.max(0, (time - lastFrame) / 1000);
  lastFrame = time;

  if (tab === "teardown") {
    sheets.teardown.frame(dt);
    return;
  }

  driving.apply(session.cars[0].sim, dt);
  if (driving.engaged) {
    if (session.scene === "drive") waiting = false;
    else takeTheWheel();
  }

  const direction = direct();
  session.pace = direction?.pace ?? (slow ? SLOW : 1);
  const simulated = building || waiting ? 0 : session.advance(dt);
  const cars = session.cars.map(({ sim }) => sim);

  stage.shot = direction?.shot ?? null;
  stage.draw(cars, simulated, session.lead);
  updateSound(direction?.trackside ?? stage.camera === "tv");

  document.body.classList.toggle("opening", direction !== null && !direction.overlay);
  caption.refresh(now(), captionFor(direction), direction?.lamps ?? null);
  tags.refresh(now(), cars, [stage.tag(0), stage.tag(1)], direction?.tags ?? true, stage.followed);
  dash.refresh(cars[stage.followed], stage.followed);
  map.refresh(cars);
  if (tab === "break") sheets.break.listen();
  if (time - lastPanel > PANEL_MS) {
    lastPanel = time;
    refreshPanels();
  }
}

function refreshPanels(): void {
  find("pause").setAttribute("aria-pressed", String(session.paused));
  find<HTMLButtonElement>("rewind").disabled = !session.canRewind;
  tower.refresh(stage.followed);
  charts.refresh();
  if (tab === "drive") sheets.drive.refresh();
  if (tab === "break") sheets.break.refresh();
}

new ResizeObserver(() => {
  stage.resize();
  if (tab === "teardown") sheets.teardown.resize();
  const picture = find("picture").getBoundingClientRect();
  stage.covered = (picture.bottom - find("dash").getBoundingClientRect().top) / picture.height;
}).observe(find("stage"));
find("lamps").append(...Array.from({ length: 5 }, () => make("i")));
showSheet(false);
useCamera("tv");
labelCars();
await buildVenue(JSON.stringify(session.venue));
// The first pictures take longest, so a few are drawn behind the notice before the lamps start.
building = true;
requestAnimationFrame(frame);
for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
building = false;
document.body.classList.remove("loading");
