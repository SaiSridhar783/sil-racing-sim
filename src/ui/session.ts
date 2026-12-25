// The cars on the road, the clock they share and what they are doing: racing, being driven, being broken, replaying.

import type { Script } from "../bench/runs.ts";
import { Player, type Scenario } from "../bench/scenario.ts";
import type { Build } from "../host/firmware.ts";
import type { Param } from "../host/names.gen.ts";
import { Sim } from "../host/sim.ts";
import { byHand, repeater, ROLLING, type Tape, tapeOf } from "../host/tape.ts";
import { History } from "./history.ts";
import { Recorder } from "./recorder.ts";
import { ENGINES, type EngineSpec } from "./teardown/engines.ts";
import { gapBetween, Trail } from "./trail.ts";

export type CarIndex = 0 | 1;
/** Value of the rig parameter `venue`: the fictional circuit or Brands Hatch. 1 is the pad. */
export type Circuit = 0 | 2;
export type Dial = "dial_tc" | "dial_abs";
type Params = Readonly<Partial<Record<Param, number>>>;

/** One frame never simulates more than this, so a slow frame costs race time instead of the next frame. */
const LONGEST_FRAME = 0.1;

/** From here on a car without electronics is driven gently, or it would never finish a lap. */
const GENTLE_FROM = 17_000;

const ON = { dial_tc: 5, dial_abs: 5 };
const OFF = { dial_tc: 0, dial_abs: 0 };
const GRID = { start_s: -8, marshal: 1 };
/** Car B's place on the grid is ten metres back and to the right, so that neither car hides the other in turn 1. */
const SECOND_ON_GRID = { ...GRID, start_s: -18, drv_lane: -3.5 };

/** Starting parameters of both cars. */
const SCENES = {
  race: [{ ...GRID, ...ON }, { ...SECOND_ON_GRID, ...OFF }],
  /** Car B starts ahead and drives at a pace a person can catch. */
  drive: [{ ...ROLLING, ...ON }, { ...ROLLING, ...ON, start_s: -110, drv_push: 0.85, marshal: 1 }],
  break: [{ ...ROLLING, ...ON, marshal: 1 }, { ...ROLLING, ...ON, start_s: -170, marshal: 1 }],
  /** Car B gets a fault during the run; car A is the same car without it. */
  mystery: [{ ...ROLLING, ...ON, marshal: 1 }, { ...ROLLING, ...ON, marshal: 1 }],
} satisfies Record<string, [Params, Params]>;

type RoadScene = keyof typeof SCENES;
export type Scene = RoadScene | "replay";

/** What happens to car B in the scene "mystery", on every tick from `at` on. */
export interface Breakage {
  at: number;
  act: Script;
}

export interface Car {
  build: Build;
  sim: Sim;
  trail: Trail;
  recorder: Recorder;
}

/** A recorded lap, and what writes its values into car B. */
interface Ghost {
  tape: Tape;
  repeat: (sim: Sim) => void;
}

interface Replay {
  scenario: Scenario;
  build: Build;
  cars: Car[];
  players: Player<never>[];
  /** For each car, the metres driven when it began to brake. */
  brakedAt: (number | null)[];
  /** What each run came to, once it has ended. */
  results: string[];
  /** Words the result of one car. */
  outcome: (car: CarIndex) => string;
}

export class Session {
  scene: Scene = "race";
  /** The scene that a replay interrupts. */
  onRoad: RoadScene = "race";
  paused = false;
  /** Simulated seconds per real second. */
  pace = 1;
  /** Called after the cars have jumped to a new start or back in time. */
  onJump: () => void = () => {};
  /** Called when car A ends the first lap after the start in the driving scene: null if it does not count or a person did not drive all of it. */
  onFinish: (tape: Tape | null) => void = () => {};

  private racers!: Car[];
  private replay: Replay | null = null;
  /** Null during a replay, which can only start again. */
  private history: History | null = null;
  private dials = [{ ...ON }, { ...OFF }];
  private place: Circuit = 0;
  /** Index into ENGINES, which is also the value of the rig parameter. */
  private readonly engines = [0, 0];
  private breakage: Breakage | null = null;
  private ghost: Ghost | null = null;
  /** What made the lap of car A easier. A recorded lap says so. */
  private help = { rewinds: 0, slow: false };
  private lapOver = false;
  /** Simulated milliseconds owed to the picture, less than one after every frame. */
  private owed = 0;

  private constructor(private readonly rig: Build) {}

  static async create(rig: Build, firmware: Build): Promise<Session> {
    const session = new Session(rig);
    session.racers = await Promise.all([session.assemble(firmware), session.assemble(firmware)]);
    session.enter("race");
    return session;
  }

  /** Two cars, or one while a scenario with a single run is replayed. */
  get cars(): readonly Car[] {
    return this.replay?.cars ?? this.racers;
  }

  get scenario(): Scenario | null {
    return this.replay?.scenario ?? null;
  }

  get finished(): boolean {
    return this.replay?.players.every((player) => player.ended) ?? false;
  }

  /** How the runs of a replay ended, in words. */
  get results(): readonly string[] {
    return this.replay?.results ?? [];
  }

  get canRewind(): boolean {
    return this.history !== null;
  }

  /** What `Stage.setVenue` needs. */
  get venue(): Params {
    return this.replay?.scenario.runs[0].params ?? { venue: this.circuit };
  }

  /** Where the cars drive, or the first circuit while they are on the pad. A case is the same for everybody. */
  get circuit(): Circuit {
    if (this.replay) return this.replay.scenario.runs[0].params?.venue === 2 ? 2 : 0;
    return this.sealed ? 0 : this.place;
  }

  /** Takes effect at the next start. A recorded lap belongs to its circuit, so it stays behind. */
  moveTo(circuit: Circuit): void {
    this.place = circuit;
    this.ghost = null;
  }

  /** Real time not yet simulated, as seconds of simulation. */
  get lead(): number {
    return this.owed / 1000;
  }

  /** Seconds car B is behind car A at the same place on the road. */
  get gap(): number | null {
    const [a, b] = this.cars;
    if (!b || a.sim.track.length === 0) return null;
    return gapBetween(a.trail, b.trail, a.sim.tick / 1000);
  }

  /** The car in front, A while they are level. */
  get leader(): CarIndex {
    const [a, b] = this.cars;
    return b && b.trail.distance > a.trail.distance ? 1 : 0;
  }

  /** The car on the road whose wheel a person takes. */
  get driven(): CarIndex {
    return this.onRoad === "mystery" ? 1 : 0;
  }

  /** Never a car of a replay: letting go of its wheel would change the run. */
  get atTheWheel(): Sim {
    return this.racers[this.driven].sim;
  }

  /** The two cars differ by the fault alone, so nobody changes a dial, a firmware or an engine. */
  get sealed(): boolean {
    return this.onRoad === "mystery";
  }

  /** Starts a scene from the beginning, with its own dial settings. */
  enter(scene: RoadScene): void {
    this.scene = this.onRoad = scene;
    this.replay = null;
    this.dials = SCENES[scene].map(({ dial_tc, dial_abs }) => ({ dial_tc, dial_abs }));
    this.restart();
  }

  restart(): void {
    this.owed = 0;
    this.paused = false;
    this.help = { rewinds: 0, slow: false };
    this.lapOver = false;
    if (this.replay) this.startAgain(this.replay);
    else this.racers.forEach((_, i) => this.placeOnGrid(i as CarIndex));
    this.history = this.replay ? null : new History(this.racers);
    this.onJump();
  }

  /** The recorded lap that car B repeats in the driving scene, or null. */
  get chased(): Tape | null {
    return this.scene === "drive" ? this.ghost?.tape ?? null : null;
  }

  /** Car B repeats a recorded lap, and car A gets the engine it was driven with. */
  async chase(tape: Tape, build: Build): Promise<void> {
    if (this.racers[1].build !== build) this.racers[1] = await this.assemble(build);
    this.ghost = { tape, repeat: repeater(tape) };
    this.engines.fill(tape.setup.engine);
    this.place = tape.setup.venue as Circuit;
    this.enter("drive");
  }

  /** Car B is an opponent again. */
  dismiss(): void {
    this.ghost = null;
    this.restart();
  }

  /** Null = car B has been repaired. */
  investigate(breakage: Breakage | null): void {
    this.breakage = breakage;
    this.enter("mystery");
  }

  /** Back to the race that a replay interrupted, exactly where it stood. */
  resume(): void {
    this.replay = null;
    this.scene = this.onRoad;
    this.owed = 0;
    this.paused = false;
    this.history = new History(this.racers);
    this.onJump();
  }

  /** Both cars go back together. The dials stay as they are now, so the same corner can be tried with other settings. */
  rewind(seconds: number): void {
    if (!this.history) return;
    this.owed = 0;
    this.history.rewind(seconds);
    for (const { recorder } of this.racers) recorder.rewind();
    this.help.rewinds++;
    // A line crossed again counts again.
    this.lapOver = this.racers[0].sim.get("last_lap") > 0;
    this.racers.forEach(({ sim }, i) => {
      // With the dials of today a recorded lap would come out differently.
      if (i === 1 && this.chased) return;
      for (const dial of ["dial_tc", "dial_abs"] as const) sim.set(dial, this.dials[i][dial]);
    });
    this.onJump();
  }

  /** Metres since a replayed car began to brake, or null before that. */
  brakingDistance(car: CarIndex): number | null {
    const from = this.replay?.brakedAt[car] ?? null;
    return from === null ? null : this.cars[car].trail.distance - from;
  }

  /** Runs 0 and 1 of a scenario as cars A and B, both with the firmware that was tested. */
  async watch(scenario: Scenario, build: Build, outcome?: (sim: Sim) => string): Promise<void> {
    const cars = await Promise.all(scenario.runs.slice(0, 2).map(() => this.assemble(build)));
    this.scene = "replay";
    this.replay = { scenario, build, cars, players: [], brakedAt: [], results: [], outcome: (car) => outcome?.(this.cars[car].sim) ?? this.outcome(car) };
    this.restart();
  }

  buildOf(car: CarIndex): Build {
    return this.racers[car].build;
  }

  /** A firmware cannot take over the memory of another one, so both cars start again. */
  async install(car: CarIndex, build: Build): Promise<void> {
    if (car === 1) this.ghost = null;
    this.racers[car] = await this.assemble(build);
    if (!this.replay) this.restart();
  }

  engineOf(car: CarIndex): EngineSpec {
    if (this.replay) return ENGINES[this.replay.scenario.runs[car].params.engine ?? 0];
    return ENGINES[this.sealed ? 0 : this.engines[car]];
  }

  /** Nobody changes an engine on the road, so both cars start again. */
  fitEngine(car: CarIndex, engineId: string): void {
    if (car === 1) this.ghost = null;
    this.engines[car] = ENGINES.findIndex(({ id }) => id === engineId);
    if (!this.replay) this.restart();
  }

  dial(car: CarIndex, dial: Dial): number {
    if (this.replay) return this.replay.scenario.runs[car].params[dial] ?? ON[dial];
    return car === 1 && this.chased ? this.chased.setup[dial] : this.dials[car][dial];
  }

  /** Takes effect at once, like the knob on the steering wheel. */
  turnDial(car: CarIndex, dial: Dial, value: number): void {
    if (this.replay || this.sealed || (car === 1 && this.chased)) return;
    this.dials[car][dial] = Math.min(11, Math.max(0, value));
    this.racers[car].sim.set(dial, this.dials[car][dial]);
  }

  electronicsOff(car: CarIndex): boolean {
    return this.dial(car, "dial_tc") === 0 && this.dial(car, "dial_abs") === 0;
  }

  /** True while the driver feeds the pedals in instead of stamping on them. */
  gentle(car: CarIndex): boolean {
    return this.scene === "race" && this.electronicsOff(car) && this.racers[car].sim.tick >= GENTLE_FROM;
  }

  /** Runs whole ticks for `dt` real seconds and returns the seconds simulated. */
  advance(dt: number): number {
    if (this.paused || this.finished) return 0;
    if (this.pace < 1) this.help.slow = true;
    this.owed += Math.min(dt, LONGEST_FRAME) * 1000 * this.pace;
    const ticks = Math.floor(this.owed);
    this.owed -= ticks;
    for (let i = 0; i < ticks && !this.finished; i++) this.tick();
    if (this.finished) this.owed = 0;
    return ticks / 1000;
  }

  private tick(): void {
    this.cars.forEach(({ sim, trail, recorder }, i) => {
      const player = this.replay?.players[i];
      // A run that ends first rolls on until the other one is over.
      const playing = player !== undefined && !player.ended;
      if (playing) player.advance(1);
      else {
        if (this.scene === "race") sim.set("drv_heavy", this.gentle(i as CarIndex) ? 0 : 1);
        this.breakCar(i as CarIndex);
        if (i === 1 && this.chased) this.ghost!.repeat(sim);
        sim.step();
      }
      trail.record();
      recorder.record();
      if (playing) this.followReplay(i as CarIndex, player.ended);
    });
    if (this.scene === "drive" && !this.lapOver && this.racers[0].sim.get("last_lap") > 0) this.finishLap();
    this.history?.record();
  }

  private finishLap(): void {
    this.lapOver = true;
    const { sim, build } = this.racers[0];
    const tape = tapeOf(sim, build, this.help);
    this.onFinish(sim.get("last_lap_valid") === 1 && byHand(tape) ? tape : null);
  }

  /** Counted in ticks, so that it does not depend on the frame rate, and a rewound car breaks again in the same way. */
  private breakCar(car: CarIndex): void {
    if (this.scene !== "mystery" || car !== 1 || !this.breakage) return;
    const { sim } = this.racers[car];
    const { at, act } = this.breakage;
    if (sim.tick >= at) act(sim, sim.tick - at);
  }

  private followReplay(car: CarIndex, ended: boolean): void {
    const { scenario, brakedAt, results, outcome } = this.replay!;
    const { sim, trail } = this.cars[car];
    // A car held on the brake before a launch is not braking.
    if (sim.get("brake") > 0 && sim.get("speed") > 1) brakedAt[car] ??= trail.distance;
    if (ended) results[car] = `${scenario.runs[car].label}: ${outcome(car)}`;
  }

  private outcome(car: CarIndex): string {
    const { sim } = this.cars[car];
    if (sim.track.length > 0) return `${sim.get("last_lap").toFixed(2)} s`;
    const metres = this.brakingDistance(car);
    if (metres !== null) return `${metres.toFixed(0)} m`;
    return `${(sim.get("speed") * 3.6).toFixed(0)} km/h after ${(sim.tick / 1000).toFixed(1)} s`;
  }

  private placeOnGrid(car: CarIndex): void {
    const racer = this.racers[car];
    const recorded = car === 1 ? this.chased?.setup : undefined;
    const own = { ...SCENES[this.onRoad][car], ...this.dials[car], venue: this.circuit, engine: this.sealed ? 0 : this.engines[car] };
    racer.sim.reset({ params: recorded ? { ...ROLLING, ...recorded } : own });
    racer.trail = new Trail(racer.sim);
    racer.recorder.reset();
  }

  private startAgain(replay: Replay): void {
    replay.brakedAt = replay.cars.map(() => null);
    replay.results = [];
    replay.players = replay.cars.map(({ sim }, i) => new Player(replay.scenario.runs[i], sim, []));
    for (const car of replay.cars) {
      car.trail = new Trail(car.sim);
      car.recorder.reset();
    }
  }

  private async assemble(build: Build): Promise<Car> {
    const sim = await Sim.create({ rig: this.rig, ecu: build });
    return { build, sim, trail: new Trail(sim), recorder: new Recorder(sim) };
  }
}
