// The pit wall: puts the session, the picture, the sound and the panels together and runs the frame loop.

import { REAL_LAPS } from "../bench/reality.ts";
import type { Scenario } from "../bench/scenario.ts";
import type { Build } from "../host/firmware.ts";
import { byHand, fromLink, pack, type Tape, unpack } from "../host/tape.ts";
import { BreakSheet } from "./break-sheet.ts";
import { flawOf, openBuiltIn, openFile, openRig } from "./builds.ts";
import { Charts } from "./charts.ts";
import { findCorners } from "./circuit.ts";
import { find, make, write } from "./dom.ts";
import { DriveSheet } from "./drive-sheet.ts";
import { type CheckedLap, checkLap, lapTime } from "./laps.ts";
import { Driving } from "./driving.ts";
import type { Case } from "./mystery/case.ts";
import type { Fault, PadTestName } from "./mystery/faults.ts";
import { onPad, PAD_TESTS } from "./mystery/pad.ts";
import { Repair } from "./mystery/repair.ts";
import { MysterySheet } from "./mystery/sheet.ts";
import { Opening, type Direction } from "./opening.ts";
import { Caption, Dash, RoadMap, Tags } from "./overlay.ts";
import { ProveSheet } from "./prove-sheet.ts";
import type { QuantityName } from "./quantities.ts";
import { Session, type CarIndex, type Circuit, type Dial } from "./session.ts";
import { Sound } from "./sound.ts";
import { Stage, type Camera } from "./stage.ts";
import { TeardownSheet } from "./teardown/sheet.ts";
import { ENGINES } from "./teardown/engines.ts";
import type { Unit } from "./teardown/unit.ts";
import { capitalised, carName, Tower } from "./tower.ts";
import type { Subject } from "./reasons.ts";
import { WhySheet } from "./why-sheet.ts";
import { anyWheelLocked, isOffRoad } from "./words.ts";

type Tab = "watch" | "drive" | "break" | "prove" | "mystery" | "teardown";
const TABS: readonly Tab[] = ["watch", "drive", "break", "prove", "mystery", "teardown"];
const TITLES: Record<Tab, string> = {
  watch: "", drive: "Drive", break: "Break car B", prove: "Prove the firmware", mystery: "Mystery fault", teardown: "Teardown",
};

const CAMERAS: readonly Camera[] = ["tv", "chase", "roof", "wheel"];
const CAMERA_WORDS: Record<Camera, string> = {
  tv: "Trackside camera", chase: "Camera behind the car", roof: "Roof camera", wheel: "Front wheel camera",
};
const SLOW = 0.25;
const REWIND_SECONDS = 5;
/** Panels with numbers change this often; faster cannot be read. */
const PANEL_MS = 100;

// Without this a browser that cannot draw the scene would show "Building the circuit" for ever.
window.addEventListener("error", ({ message }) => write(find("step"), `The page could not start. ${message}`));

/** Says what comes next and waits until that can be read, because the page stands still while it works. */
async function announce(text: string, done: number): Promise<void> {
  write(find("step"), text);
  find("progress").style.setProperty("--done", String(done));
  // A hidden page draws no pictures to wait for.
  for (let i = 0; i < 2 && !document.hidden; i++) await new Promise(requestAnimationFrame);
}

await announce("Starting the firmware", 0.4);
const [rig, builds] = await Promise.all([openRig(), openBuiltIn()]);
const builtIn = [...builds];
const session = await Session.create(rig, builds[0]);
const corners = findCorners(session.cars[0].sim.track, session.circuit);

await announce("Building the cars", 0.5);
const stage = new Stage(find<HTMLCanvasElement>("stage"));
const sound = new Sound();
const driving = new Driving();
const caption = new Caption();
const tags = new Tags((car) => explain(car, session.cars[car].sim.tick));
const dash = new Dash();
const map = new RoadMap();
const charts = new Charts(session, corners, () => stage.followed, (tick, subject) => explain(stage.followed, tick, subject));
const tower = new Tower(session, corners, builds, { follow, install, open, openLap: (file) => void file.arrayBuffer().then((bytes) => openLap(new Uint8Array(bytes))) });
const sheets = {
  drive: new DriveSheet(session, {
    race: (lap) => void raceLap(lap, true),
    watch: (lap) => void raceLap(lap, false),
    dismiss() {
      driving.release(session.atTheWheel);
      session.dismiss();
      waiting = true;
    },
    open: (file) => void file.arrayBuffer().then((bytes) => openLap(new Uint8Array(bytes))),
    say: (text) => say(text),
  }, (build) => !builtIn.includes(build)),
  break: new BreakSheet(() => session.cars[1].sim),
  prove: new ProveSheet(rig, builds, watchScenario),
  mystery: new MysterySheet(session, {
    begin: (next) => void beginCase(next),
    openCar,
    tellAnswer,
    driveYourself,
    test: (name) => testOnPad(name, sheets.mystery.current!.fault),
    toCircuit,
    fitNew,
    showChart,
    say: (text) => say(text),
  }),
  teardown: new TeardownSheet(stage.renderer, find("teardown"), find("bench"), raceEngine),
};
const why = new WhySheet((car) => session.cars[car]);
/** The race stands still while someone reads why the firmware did something. */
let explaining = false;
let repair: Repair | null = null;
/** Said once per case: with a person at the wheel the two cars can no longer be compared. */
let warned = false;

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
  if (session.sealed) return say("Finish the case first. Both cars need the same firmware.");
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
  stage.ghost = session.sealed ? 0 : session.chased ? 1 : null;
  // The moment is gone.
  if (explaining) showSheet(false);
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
  const { track } = session.cars[0].sim;
  showCircuit();
  if (track.length > 0) {
    map.show(track);
    charts.corners = tower.corners = findCorners(track, session.circuit);
  }
  // The page stands still while a circuit is built. First it has to say so.
  const covers = !stage.has(session.venue) && !document.body.classList.contains("loading");
  if (covers) {
    document.body.classList.add("loading");
    await announce(`Building ${CIRCUITS[session.circuit].name}`, 0.6);
  }
  stage.setVenue(session.cars[0].sim, session.venue);
  stage.cut();
  await stage.prepare();
  building = false;
  if (covers) document.body.classList.remove("loading");
}

const CIRCUITS: Record<Circuit, { name: string; about: string }> = {
  0: { name: "Circuit de la Boucle", about: "Fictional. Switch to Brands Hatch" },
  2: { name: "Brands Hatch Grand Prix", about: "Real, from survey data. Switch back" },
};

function moveCircuit(): void {
  session.moveTo(session.circuit === 0 ? 2 : 0);
  if (session.scene === "replay") select("watch");
  else restart();
  say(session.circuit === 2 ? "Brands Hatch. A real Porsche 911 GT3 R qualified in 1:23.168 here, dry, in May 2023." : "");
}

function showCircuit(): void {
  find("venue").hidden = session.venue.venue === 1;
  const { name, about } = CIRCUITS[session.circuit];
  write(find("move").querySelector("b")!, name);
  write(find("move").querySelector("small")!, about);
  find("credits").hidden = session.circuit === 0;
}

function labelCars(): void {
  session.cars.forEach(({ sim }, i) => {
    const car = i as CarIndex;
    stage.setSill(car, session.electronicsOff(car) ? "electronics off" : `fw ${sim.version}`);
  });
}

function watchScenario(scenario: Scenario, build: Build): void {
  endOpening();
  driving.release(session.atTheWheel);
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
  // Whoever takes the wheel of car A comes through here with the key still held.
  if (next !== "drive" || session.sealed) driving.release(session.atTheWheel);
  if (next !== "drive") waiting = false;
  if (next === "mystery") return enterMystery();
  // Car B still broken would look like a fault of the firmware under test.
  const leftBroken = next === "prove" && (session.onRoad === "break" || session.sealed);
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

/** A case goes on where it stands, on the road or on the pad. After another tab it starts again. */
function enterMystery(): void {
  if (sheets.mystery.current) {
    if (!session.sealed) toCircuit();
  } else {
    if (session.scene !== "race") session.enter("race");
    useCamera("tv");
    follow(0);
  }
  showSheet(true);
}

async function beginCase(next: Case): Promise<void> {
  driving.release(session.atTheWheel);
  // A flaw in the firmware would be a second fault.
  for (const car of [0, 1] as const) if (session.buildOf(car) !== builds[0]) await session.install(car, builds[0]);
  tower.refreshBuilds();
  warned = false;
  repair = new Repair(next, sheets.teardown, {
    backToRoad: () => select("mystery"),
    fitNew,
    showOnPad() {
      select("mystery");
      const { fault } = next;
      testOnPad(fault.test, fault, fault.onPad ?? PAD_TESTS[fault.test].chart);
    },
    nextCase() {
      select("mystery");
      sheets.mystery.next();
    },
  });
  sheets.teardown.take(repair);
  session.investigate(next.breakage);
  toCircuit();
  if (!document.body.classList.contains("telemetry-open")) toggleTelemetry();
  say(`${next.title}. Something on the orange car is about to break.${soundOn ? "" : " Turn the sound on (M): some faults can be heard."}`);
}

/** Back from the pad, or from another tab. */
function toCircuit(): void {
  driving.release(session.atTheWheel);
  if (session.scene === "replay" && session.sealed) session.resume();
  else if (session.scene !== "mystery") session.enter("mystery");
  follow(1);
  useCamera("chase");
  showSheet(true);
}

/** Both cars do the same on the pad. `chart` = what to open; otherwise a chart the player has chosen stays. */
function testOnPad(name: PadTestName, fault: Fault, chart?: QuantityName): void {
  driving.release(session.atTheWheel);
  const { title, outcome, chart: usual } = PAD_TESTS[name];
  void session.watch(onPad(name, fault), builds[0], outcome).then(() => {
    follow(1);
    useCamera("chase");
    if (chart || charts.shown === "speed") showChart(chart ?? usual);
    showSheet(true);
    say(`${title}: car A, the healthy one; car B, yours.`);
  });
}

function openCar(unit?: Unit): void {
  select("teardown");
  if (unit) sheets.teardown.show(unit);
}

function tellAnswer(): void {
  openCar();
  repair!.tell();
  sheets.mystery.fill();
}

function driveYourself(): void {
  toCircuit();
  showSheet(false);
  say("Arrow keys: drive the orange car. Blue keeps its own driver.");
}

/** Out of the garage with a healthy car, to see it stay with its twin. */
function fitNew(): void {
  select("mystery");
  sheets.teardown.take(null);
  sheets.mystery.fitted = true;
  sheets.mystery.fill();
  session.investigate(null);
  toCircuit();
  say("New part fitted. Orange should stay inside the blue outline now.");
}

function showChart(name: QuantityName): void {
  charts.show(name);
  if (!document.body.classList.contains("telemetry-open")) toggleTelemetry();
}

/** Meanwhile the race stands still, just as it is. */
function enterTeardown(): void {
  if (tab !== "teardown") {
    interrupted = tab;
    driving.release(session.atTheWheel);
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
  sheets.mystery.fill();
  if (next !== interrupted) return false;
  tab = next;
  // Whoever was driving takes the wheel again when ready.
  waiting = session.scene === "drive";
  showSheet(next !== "watch");
  return true;
}

/** What the lap that a car has finished is worth. */
function lapNotice(car: CarIndex): string {
  const time = session.cars[car].sim.get("last_lap");
  const ghost = session.chased?.time;
  // Against the lap of the notice on arrival, with the engine that car has.
  const real = ghost === undefined && session.circuit === 2 && session.engineOf(car) === ENGINES[0];
  if (real) return `${lapTime(time)}, ${Math.abs(time - REAL_LAPS[0].seconds).toFixed(1)} s ${time > REAL_LAPS[0].seconds ? "slower" : "faster"} than the real Porsche in qualifying`;
  const gap = ghost === undefined ? "" : `, ${Math.abs(time - ghost).toFixed(2)} s ${time > ghost ? "behind" : "ahead of"} the ghost`;
  return `${lapTime(time)}${gap}`;
}

session.onFinish = (tape) => {
  const { sim, build } = session.cars[0];
  if (sim.get("last_lap_valid") !== 1) return say(`${lapTime(sim.get("last_lap"))}, but the car left the track, so the lap does not count.`);
  if (!tape) return say("The computer drove part of this lap, so it cannot be shared.");
  say(`${lapNotice(0)}. Share it under Drive.`);
  void offerLap(tape, build);
};

/** Checks the very bytes that will be sent. */
async function offerLap(driven: Tape, build: Build): Promise<void> {
  sheets.drive.check();
  const bytes = await pack(driven);
  const tape = await unpack(bytes);
  const lap = await checkLap(tape, rig, build);
  sheets.drive.keep(lap?.same && lap.clean ? { tape, bytes, build, own: true } : null);
}

/** From a link or a file, so it may be anything. */
async function openLap(bytes: Uint8Array<ArrayBuffer>): Promise<void> {
  select("drive");
  say("Checking the lap by driving it first.");
  try {
    const tape = await unpack(bytes);
    const build = builds.find(({ sha }) => sha === tape.ecu) ?? builds[0];
    const lap = await checkLap(tape, rig, build);
    if (!lap?.same) {
      return say(`This lap of ${lapTime(tape.time)} does not come out the same here. It was driven in another version of the car, or with a firmware this page does not have.`);
    }
    if (!lap.clean || !byHand(tape)) return say("This lap repeats, but it does not count.");
    const checked = { tape, bytes, build, own: false };
    sheets.drive.keep(checked);
    // Without keys nobody can race it.
    const touch = matchMedia("(pointer: coarse)").matches && !navigator.getGamepads?.().some((pad) => pad !== null);
    if (!touch) return say(`A lap of ${lapTime(tape.time)}, driven by hand. Race against it, or watch it.`);
    await raceLap(checked, false);
    say(`A lap of ${lapTime(tape.time)}, driven by hand. To race against it, open the link on a computer with a keyboard.`);
  } catch (error) {
    say(`${(error as Error).message}.`);
  }
}

function openLink(): void {
  if (!location.hash.startsWith("#lap=")) return;
  try {
    void openLap(fromLink(location.hash));
  } catch (error) {
    say(`${(error as Error).message}.`);
  }
}

/** Car B becomes the ghost of a recorded lap. */
async function raceLap({ tape, build }: CheckedLap, race: boolean): Promise<void> {
  driving.release(session.atTheWheel);
  await session.chase(tape, build);
  tower.refreshBuilds();
  waiting = race;
  follow(race ? 0 : 1);
  useCamera(race ? "chase" : "tv");
}

/** A driving key was touched while something else was going on. */
function takeTheWheel(): void {
  select("drive");
  // The hands are on the wheel from the first tick, or the lap would not count as driven by a person.
  driving.apply(session.atTheWheel, 0);
  waiting = false;
  showSheet(false);
}

function explain(car: CarIndex, tick: number, subject?: Subject): void {
  endOpening();
  // The panel would name the fault for free.
  if (session.sealed && sheets.mystery.current?.state === "open") return say("The ECU's own reasons open when the case is closed.");
  // Only a person's hands: a driver's or a scenario's stay on the wheel.
  if (driving.engaged) driving.release(session.atTheWheel);
  if (!why.show(car, tick, subject)) return say("Only the last minute can be explained.");
  showSheet(true);
  explaining = driving.asleep = true;
  document.body.classList.add("explaining");
  write(find("sheet-title"), "Why did it do that?");
  find("sheet-body").replaceChildren(why.element);
}

function showSheet(open: boolean): void {
  if (explaining) {
    explaining = false;
    document.body.classList.remove("explaining");
    // Whoever was driving takes the wheel again when ready.
    if (tab === "drive") waiting = true;
  }
  document.body.classList.toggle("sheet-open", open);
  document.body.classList.toggle("mystery-open", tab === "mystery");
  // The keys drive the car on the road, which a test on the pad hides.
  const testing = tab === "mystery" && session.scene === "replay";
  driving.asleep = tab === "teardown" || (open && (tab === "break" || tab === "prove" || tab === "mystery")) || testing;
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
  if (session.scene === "replay" || session.sealed) return;
  const car = stage.followed;
  session.turnDial(car, dial, session.dial(car, dial) + change);
  labelCars();
  const setting = session.dial(car, dial);
  say(`${dial === "dial_tc" ? "Traction control" : "ABS"} of ${carName(car)}: ${setting === 0 ? "off" : `${setting} of 11`}.`);
}

function restart(): void {
  driving.release(session.atTheWheel);
  waiting = session.scene === "drive";
  session.restart();
}

/** In Drive the cars then wait for a key, so that the player is ready for the corner. */
function rewind(): void {
  if (!session.canRewind) return;
  session.rewind(REWIND_SECONDS);
  driving.release(session.atTheWheel);
  waiting = session.scene === "drive";
}

const explainNow = () => explain(stage.followed, session.cars[stage.followed].sim.tick);

const SHORTCUTS: Readonly<Record<string, () => void>> = {
  Space: togglePause,
  Backspace: rewind,
  KeyC: nextCamera,
  KeyM: () => void toggleSound(),
  KeyT: toggleTelemetry,
  KeyY: explainNow,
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
find("move").addEventListener("click", moveCircuit);
find("telemetry-toggle").addEventListener("click", toggleTelemetry);
find("sound").addEventListener("click", () => void toggleSound());
find("why").addEventListener("click", explainNow);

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
  sound.muted = !soundOn || document.hidden || tab === "teardown" || session.paused || waiting || explaining || building || session.finished;
  const { cars } = session;
  // Two engines in the same place would only be louder than one.
  const hearing = cars.map((_, i) => (i === stage.ghost ? { distance: Infinity, opening: 0 } : stage.hearing(i as CarIndex)));
  sound.deadCylinder = cylinderIsDead() ? 1 : null;
  sound.update(cars.map(({ sim }) => sim), stage.followed, hearing, trackside);
}

function cylinderIsDead(): boolean {
  const { current, fitted } = sheets.mystery;
  if (!session.sealed || current?.fault.kind !== "ignition coil") return false;
  return session.scene === "replay" || (!fitted && session.cars[1].sim.tick >= current.breaksAt);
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
  if (waiting) return `${session.chased ? `Beat ${lapTime(session.chased.time)}. ` : ""}Press an arrow key and drive.`;
  if (session.finished) return `${session.results.map(capitalised).join(". ")}. Why? explains any moment.`;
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

  driving.apply(session.atTheWheel, dt);
  if (driving.engaged) {
    if (session.scene === "drive") waiting = false;
    else if (session.scene !== "mystery") takeTheWheel();
    else if (!warned) {
      warned = true;
      say("You drive orange now, and blue keeps its own driver. Compare left with right, not orange with blue.");
    }
  }

  const direction = direct();
  session.pace = direction?.pace ?? (slow ? SLOW : 1);
  const simulated = building || waiting || explaining ? 0 : session.advance(dt);
  const cars = session.cars.map(({ sim }) => sim);

  stage.shot = direction?.shot ?? null;
  stage.draw(cars, simulated, session.lead);
  updateSound(direction?.trackside ?? stage.camera === "tv");

  document.body.classList.toggle("opening", direction !== null && !direction.overlay);
  caption.refresh(now(), captionFor(direction), direction?.lamps ?? null);
  tags.refresh(now(), cars, [stage.ghost === 0 ? null : stage.tag(0), stage.tag(1)], direction?.tags ?? true, stage.followed);
  dash.refresh(cars[stage.followed], stage.followed);
  map.refresh(cars);
  if (tab === "break") sheets.break.listen();
  if (tab === "mystery") sheets.mystery.listen();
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
  if (tab === "mystery") sheets.mystery.refresh();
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
await announce("Building the circuit", 0.6);
await buildVenue(JSON.stringify(session.venue));
await announce("Drawing the first pictures", 0.9);
// The first pictures take longest, so a few are drawn behind the notice before the lamps start.
building = true;
requestAnimationFrame(frame);
for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
building = false;
document.body.classList.remove("loading");
window.addEventListener("hashchange", openLink);
openLink();
