# Mystery fault: the game

Used by milestone 1 of [PLAN.md](PLAN.md). Tasks, order and checks are there. Physics and effect sizes are in [2-car-faults.md](2-car-faults.md). Where a detail file and PLAN.md differ, PLAN.md wins.

## 1. What the player goes through

1. Tab **Mystery**, button **Start a case**. Both cars roll towards the start line at 162 km/h, exactly on top of each other: orange, inside a blue outline. Blue is the same car with the same driver and no fault.
2. Within 20 seconds something breaks on orange. Some faults pull it out of the blue outline, others show only on the charts.
3. The driver says over the radio what it feels like. The player reads charts, looks at the ECU, takes the wheel, or repeats one of four short tests on the pad.
4. **Open the car**: the Teardown tab with the flat-six car and a job sheet on top. The player clicks a part, says which corner, and clicks **Take it out**.
5. The unit lies alone on the bench. Healthy: 30 minutes lost, and the text says what a broken one would have shown. Broken: the verdict, and why the signs pointed there.
6. **Fit a new one and drive**: orange stays inside the blue outline. Then the next case.

Fixed decisions:
- The faulty car is orange car B, the healthy twin is blue car A, as in the Break tab. In this scene the keys drive car B.
- The twin is a live second car with identical parameters, not a recording. The two are bit-identical until the fault.
- Taking a part out is the answer. There is no separate "submit".
- The score is workshop time. No points, stars, countdown or leaderboard.
- One way to play. No difficulty levels and no fault of the day in this version (the second comes with publishing, milestone 6).
- Both cars run the flat-six, the built-in release firmware and the fictional circuit during a case.

## 2. Files

| file | what | about lines |
|---|---|---|
| `src/ui/teardown/unit.ts` | corner of a copy; a unit; whether a copy belongs to it | 40 |
| `src/ui/teardown/look.ts` | what a failed surface looks like | 35 |
| `src/ui/quantities.ts` | what the charts can show | 75 |
| `src/ui/ecu-report.ts` | state, trouble codes and message trace, moved out of `break-sheet.ts` | 85, mostly moved |
| `src/ui/mystery/faults.ts` | the only catalogue of faults: physics and texts | 60 + 14 per kind |
| `src/ui/mystery/case.ts` | one case: draw, prices, what was taken out, its texts | 130 |
| `src/ui/mystery/pad.ts` | the four pad tests | 60 |
| `src/ui/mystery/repair.ts` | the job sheet inside the Teardown tab, and the verdict | 130 |
| `src/ui/mystery/sheet.ts` | the Mystery sheet | 150 |

Who owns what:

| state | owner | who asks for it |
|---|---|---|
| which fault, when, minutes, hints, units taken out, solved or not | `Case` | `MysterySheet`, `Repair` |
| what happens to car B and from which tick | `Session.breakage` | `Session.tick` only |
| which unit lies on the bench, and its look | `View.bench` | `TeardownSheet` |
| which quantity the charts show | `Charts` | the drop-down; hints and pad tests set it |

`Session` never receives a `Fault`, only `{ at, act }`. `View` and `TeardownSheet` never receive a `Case`; they are told "show this unit" and "lay this unit out with this look". `Case` touches neither the DOM nor a sim, so it can be tested alone.

## 3. Corners and units (`teardown/unit.ts`)

```ts
import { WHEELS, type Wheel } from "../../bench/measures.ts";

export const WHERE: Readonly<Record<Wheel, string>> = { fl: "front left", fr: "front right", rl: "rear left", rr: "rear right" };

/** The corner of the car a copy belongs to, or null near the middle. */
export function cornerOf({ id, origin }: System, { at }: Place): Wheel | null {
  // Left and right of an engine are banks of cylinders, not corners.
  if (id === "engine") return null;
  const { elements } = typeof at === "function" ? at(0, 0) : at;
  const [x, y] = [origin[0] + elements[12], origin[1] + elements[13]];
  if (Math.abs(x) < 0.5 || Math.abs(y) < 0.1) return null;
  return WHEELS[(x > 0 ? 0 : 2) + (y > 0 ? 0 : 1)];
}

/** What comes out of the car in one piece. */
export interface Unit {
  /** `System.id` */
  system: string;
  /** Names of its parts, the one that breaks first. */
  parts: readonly string[];
  /** The corners it can sit in. Empty = wherever these parts are. */
  corners: readonly Wheel[];
}
export const holds = ({ system, parts, corners }: Unit, item: { system: System; part: Part }, copy: number): boolean => {
  if (item.system.id !== system || !parts.includes(item.part.name)) return false;
  const corner = cornerOf(item.system, item.part.places[copy]);
  return corners.length === 0 || (corner !== null && corners.includes(corner));
};
```

A corner is found from where a copy sits, not from its index: copies per corner differ from part to part. Part names are not unique ('Sensor bolt' is in the brakes and in the engine, 'Friction plate' in the clutch and in the differential), so a part is always addressed by system id plus name.

## 4. The catalogue (`mystery/faults.ts`)

```ts
export interface Fault {
  /** Plain words, as in the list of what can break: "damper". */
  kind: string;
  /** What this part is for, in one sentence. The same for every fault of a kind. */
  does: string;
  /** What has to come out. */
  at: Unit;
  /** On every tick since it broke, `ms` ago. Uses only its arguments, so a rewound run breaks the same way. */
  act: Script;
  /** What the driver feels, in one sentence that names no part and no corner. */
  complaint: string;
  /** How it shows. Also shown after a healthy part of this kind was taken out. */
  signs: string;
  /** What one sees on the bench. */
  found: string;
  look?: Look;
  /** The chart that shows it best on the road, or the ECU's own trouble codes. */
  evidence: QuantityName | "codes";
  /** The pad test that shows it best, and the chart to read there if it is another one. */
  test: PadTestName;
  onPad?: QuantityName;
  /** The fault most easily taken for this one, where the two differ, and in words. */
  alike: { kind: string; shows: QuantityName | "codes"; by: string };
}
/** "front left damper", "front anti-roll bar link", "alternator" */
export const nameOf = ({ kind, at: { corners } }: Fault) => ...;
export const FAULTS: readonly Fault[] = [...];
```

`Script` is `(sim, ms) => void` from `src/bench/runs.ts`. `nameOf`: one corner gives `WHERE[corner] + kind`; two corners of one axle give "front" or "rear" + kind; none gives the kind alone. Faults with corners are made by a function of the corner, in the style of `wheelSensor` in `break-sheet.ts`.

Every `act` writes its values on every tick and depends on nothing but `ms`. Nothing happens only at `ms === 0`, so a pad test can start a fault in its fully grown state, and a rewind needs no special case.

```ts
type Params = NonNullable<Setup["params"]>;                 // Setup and BusFault: import type from src/host
/** With its type, or `kind` becomes a plain string and does not fit `sim.bus.faults`. */
const BOUNCING: readonly BusFault[] = [{ kind: "drop", id: MESSAGE.Powertrain, rate: 0.8 }];
const set = (params: Params): Script => growing(0, params);
/** Reaches its full size after this many seconds. */
const growing = (seconds: number, params: Params): Script => (sim, ms) => {
  const share = seconds === 0 ? 1 : Math.min(1, ms / (seconds * 1000));
  for (const [name, value] of Object.entries(params)) sim.set(name as Param, value * share);
};
```

| kind | failures | system: parts, the broken one first | `act` | evidence on the road | pad test |
|---|---|---|---|---|---|
| brake caliper | 4 corners | brakes: Piston seal, Dust boot, 'Front left caliper' and so on | `fault_drag_xx` 6 front, 10 rear | discTemperature | straight |
| brake hose | 4 | brakes: Copper sealing washer, Banjo bolt, Brake hose | `fault_leak_xx` 0.5 | brakePressure | brake |
| brake pads | 4 | brakes: 'Front brake pad' or 'Rear brake pad', Pad retaining bolt | `fault_pad_xx` 0.5 | discTemperature | brake |
| wheel speed sensor, dead | 4 | brakes: Wheel speed sensor, Sensor bolt, Sensor bracket | `fault_wss_xx` 1 | codes | brake |
| wheel speed sensor, loose | 4 | brakes: Sensor bolt, Wheel speed sensor, Sensor bracket | `fault_wss_xx` 4 | codes | brake |
| tyre | 4 | wheels: Valve core, Tyre valve, Tread, Sidewall, Inner liner, Body ply, Cap ply | growing(25, `fault_puncture_xx` 0.5) | tyreTemperature | straight, read travel |
| spring | 4 | suspension: Spring perch and lock ring, Main spring, Helper spring and coupler | growing(15, `fault_perch_xx` 0.012) | travel | straight |
| damper | 4 | suspension: Damper rod, Damper body, Damper piston, Damper gland, Shim stack, Damper reservoir, Reservoir hose, Adjuster knob | `fault_damper_xx` 9 | travel | brake |
| anti-roll bar link | front pair, rear pair | suspension: Drop link, Drop link bolt, Drop link nut, Roll bar blade, Blade holder | `fault_link_front` or `fault_link_rear` 1 | lean | swerve |
| tie rod | fl, fr | suspension: Tie rod, Rack boot | `fault_toe_fl` -0.006, `fault_toe_fr` +0.006 | steering | straight |
| toe link | rl, rr | suspension: Toe link | `fault_toe_rl` -0.006, `fault_toe_rr` +0.006 | steering | straight |
| rear wing | 1 | body: Wing angle bolt, Wing angle nut, Wing bracket, Swan neck, Main plane, Flap, Gurney flap, End plate | `fault_wing` 0.5 | load | straight |
| ignition coil | 1 | engine: Ignition coil, Coil bolt | `fault_cylinder` 1 | engine | pull |
| throttle | 1 | engine: Throttle shaft, Throttle actuator, Actuator screw | `(sim) => sim.set("fault_plate", Number(sim.get("plate") > 0.9))` | codes | pull |
| engine connector | 1 | electronics: Engine connector, Connector screw | `(sim) => { sim.bus.faults = BOUNCING; }` with `BOUNCING = [{ kind: "drop", id: MESSAGE.Powertrain, rate: 0.8 }]` | codes | pull |
| alternator | 1 | engine: Voltage regulator, Alternator rear housing, Stator, Rotor, Alternator front housing | `(sim, ms) => { if (ms % 7000 === 0) sim.rebootEcu(300); }` | engine | pull |
| brake balance bar | 1 | chassis: Brake balance bar | `brake_bias` 0.80 | brakePressure | brake |
| clutch (milestone 2) | 1 | engine: Diaphragm spring, Friction plate, Floater plate, Pressure plate, Clutch cover | `fault_clutch` 0.55 | engine | pull |

That is 16 kinds with 44 failures in milestone 1, and 17 with 45 after milestone 2. Every part name was found as a string in the part files on 25 December, 01:20; the test below keeps it that way.

The throttle must jam open: jammed shut, the ECU sets no code. The rule above waits for full throttle by itself and then holds itself.

### Texts

Driver ("complaint"). Look-alikes share a sentence on purpose.

| kind | the driver says |
|---|---|
| brake hose, brake pads | When I slow down it pulls to one side, and it takes longer to stop. |
| brake caliper | Something holds it back, as if I never quite let go of the pedal. |
| tyre | In some corners it slides earlier than before, and it gets worse. |
| spring | It corners better one way than the other. |
| damper | It jumps over the kerbs and rocks when I hit the pedal hard. |
| wheel speed sensor (both) | I feel nothing wrong, but a warning light has come on. |
| anti-roll bar link, front | It leans more than it should, and the tail is nervous. |
| anti-roll bar link, rear | It leans more than it should, and it pushes wide. |
| tie rod, toe link | I have to hold the wheel at an angle to go straight. |
| rear wing | In fast corners the tail wants to overtake me. In slow ones all is well. |
| ignition coil | It runs rough and has lost some of its pull. |
| throttle | I lift my foot, and it keeps pulling. |
| engine connector | Half the power is gone, and it will not change gear. |
| alternator | It goes dead for a moment, comes back, and does it again. |
| brake balance bar | It needs longer to stop, and the nose does all the work. |
| clutch | The revs shoot up, but the car does not go with them. |

What it does, how it shows, what one finds:

| kind | does | signs | found | look |
|---|---|---|---|---|
| brake caliper | Presses the pads against the disc. | Its disc keeps getting hotter than the one on the other side, even while nobody brakes. The brake pressure looks normal. | Heat has hardened the seal behind one piston. It no longer pulls the piston back, so the pads never let go. | burnt |
| brake hose | Carries the push of the pedal to one brake. | On the brakes this wheel gets less pressure than the one on the other side: half of it, or somewhat more where ABS holds the other one back. | A copper washer was used twice and no longer seals. Fluid gets out as soon as the pressure rises. | oily |
| brake pads | Rub on the disc and slow the wheel down. | The pressure is as high as on the other side, or higher where ABS holds the healthy wheel back. Still this disc stays cooler than its partner. | The pads were overheated once. Their surface has turned to glass and slides instead of biting. | glazed |
| wheel speed sensor, dead | Counts the teeth on a ring and tells the ECU how fast this wheel turns. | The ECU names the wheel and keeps naming it, also on a smooth straight. The car drives almost as before. | The cable is broken inside. On the tester the sensor gives no pulses. | none |
| wheel speed sensor, loose | (same) | The ECU names the wheel after kerbs and hard braking, and takes it back on a smooth road. | The bolt has worked loose. When the wheel shakes, the sensor loses the teeth of its ring. | none |
| tyre | Carries its corner of the car. Everything the driver asks for goes through it. | It gets hotter and hotter than the same tyre of the healthy car, and its spring is pressed in less than the one on the other side. | The valve core does not close. Half of the air has got out. | none |
| spring | Carries its corner of the car and lets the wheel follow the road. | On every straight this corner is pressed in about 5 mm further than the other side. It never levels out. | The lock ring came loose, and the seat of the spring has unscrewed by six turns. | none |
| damper | Stops the car from bouncing after a bump. | When the brakes bite, this corner moves later than the other side and catches up after a moment. On kerbs it hardly moves. | The rod is bent and binds in its guide. | oily |
| anti-roll bar link | Joins the two wheels of an axle, so that the car leans less in bends. | In bends this axle leans about 6 mm more than on the healthy car. The other axle hardly changes. | The rod end has pulled out. The bar turns freely and does nothing. | none |
| tie rod | Turns the front wheel when the driver steers. | On every straight the steering is off centre, and the car does not drift sideways. Hands off, it pulls towards the side of the bent rod. | It is bent. The wheel points outwards by a third of a degree. | none |
| toe link | Keeps the rear wheel pointing straight ahead. | On every straight the steering is off centre, and the car runs slightly sideways. Hands off, it pulls away from the side of the bent link. | It is bent. The wheel points outwards by a third of a degree. | none |
| rear wing | Presses the rear tyres onto the road at speed. | The faster it goes, the less load the rear wheels carry compared with the healthy car. In slow corners nothing shows. | The rear bolt is gone, and the wing has swung flat. | none |
| ignition coil | Makes the spark for one cylinder. | The engine pulls about a sixth less, all the time, and you can hear it run unevenly. | Its winding has burnt through. One cylinder has stopped working. | burnt |
| throttle | Lets air into the engine. The ECU moves it. | The driver lifts, and the throttle stays open. The ECU notices and cuts the ignition instead. | There is grit in the bearing of its shaft. It jams where it is. | dirty |
| engine connector | Carries the signals of the engine to the ECU. | The ECU no longer hears the engine properly. It allows half throttle and changes no gear. | The red ring never clicked. The contacts bounce. | none |
| alternator | Makes the electricity for the ECU and everything else. | Every seven seconds the engine gives nothing for about a third of a second. There is no trouble code, because each restart wipes the ECU's memory. | A worn brush lets the voltage collapse, and the ECU starts again each time. | none |
| brake balance bar | Shares the push of the foot between front and rear brakes. | Both rear brakes get far less pressure than on the healthy car, left and right alike, and their discs stay cooler. | The lock nut has come loose. The bar has wandered over to the front cylinder. | none |
| clutch | Joins the engine to the gearbox. | At full throttle the engine turns faster than the wheels ask for. | Cooked in bad starts, the spring has lost its force and the plates slip. | burnt |

| kind | alike | differ in | by |
|---|---|---|---|
| brake caliper | tyre | discTemperature | Both slow the car. A dragging caliper heats its disc, a soft tyre does not. |
| brake hose | brake pads | brakePressure | Look at the pressure. A leak lowers it. Glazed pads get all of it and still do not bite. |
| brake pads | brake hose | brakePressure | Look at the pressure. It is never lower here, often higher. A leaking hose lowers it. |
| wheel speed sensor (both) | engine connector | codes | The tester says what is missing. Here it is a wheel, there it is the engine. |
| tyre | spring | travel | A soft tyre lets the spring out a little. A loose spring seat presses it in. |
| spring | damper | travel | On a steady straight a loose spring still sits lower. A bent damper has long caught up. |
| damper | spring | travel | Brake and wait a second. With a bent damper the difference goes away, with a loose spring it stays. |
| anti-roll bar link | rear wing | lean | A missing link is felt in slow bends too. A loose wing only shows in fast ones. |
| tie rod | toe link | steering | Look at the sideways drift on a straight. It is 0 with a bent tie rod and not 0 with a bent toe link. |
| toe link | tie rod | steering | Look at the sideways drift on a straight. It is not 0 here. With a bent tie rod it is. |
| rear wing | anti-roll bar link | load | A loose wing takes load off both rear wheels on a straight. A missing link changes nothing there. |
| ignition coil | alternator | engine | A dead coil costs a sixth of the power all the time. The alternator takes all of it, for a moment. |
| throttle | engine connector | codes | Both hold the engine back. The tester says which of the two it is. |
| engine connector | alternator | codes | Plug in the tester. The connector leaves a trouble code, the alternator none. |
| alternator | engine connector | codes | Plug in the tester. The alternator leaves no trouble code, the connector does. |
| brake balance bar | brake hose | brakePressure | A leaking hose takes the pressure from one wheel. This takes it from both rear wheels alike. |
| clutch | ignition coil | engine | With a dead coil the engine speed still fits the road speed. With a worn clutch it runs ahead. |

**The test that breaks when a part is renamed** (`mystery/faults.test.ts`) builds `[...fixedSystems(), ...fittedSystems(sizesOf("flat-6"))]` and checks for every fault:
- the system exists, and `SYSTEM_WORDS[system]` (used by hint 2) equals its name with a small first letter;
- every name in `at.parts` is a part of that system; the failure message lists the missing names;
- every corner in `at.corners` holds at least one copy of the first part;
- `alike.kind` is another kind in the catalogue (add this check in task 1.11: in step 1 the alternator and the brake hose are still missing);
- `nameOf` is the same only for the two sensor faults of one corner;
- `complaint` contains neither a word of the kind nor "left", "right", "front" or "rear";
- complaint at most 90 characters, does at most 90, signs at most 220, found at most 140.

## 5. Session

```ts
  /** Car B gets a fault during the run; car A is the same car without it. */
  mystery: [{ ...ROLLING, ...ON, marshal: 1 }, { ...ROLLING, ...ON, marshal: 1 }],

export interface Breakage { at: number; act: Script }

  /** Null = the car has been repaired. */
  investigate(breakage: Breakage | null): void { this.breakage = breakage; this.enter("mystery"); }
  /** The car whose wheel a person takes. */
  get driven(): CarIndex { return this.scene === "mystery" ? 1 : 0; }
  /** Back to the race that a replay interrupted, exactly where it stood. */
  resume(): void {
    this.replay = null;
    this.scene = this.onRoad;
    this.owed = 0;
    this.paused = false;
    this.history = new History(this.racers);
    this.onJump();
  }
```

`onRoad: keyof typeof SCENES` is new and set in `enter`. A replay uses cars of its own and leaves the two racers untouched, so a pad test does not cost the player the drive.

In `tick()`, directly before `sim.step()`:

```ts
const { breakage } = this;
if (this.scene === "mystery" && i === 1 && breakage && sim.tick >= breakage.at) breakage.act(sim, sim.tick - breakage.at);
```

Counting ticks keeps it independent of the frame rate. Rewind works by itself: parameters and bus faults are part of the saved moment, and the same tick breaks the car again.

- `engineOf` and `placeOnGrid` use engine 0 in this scene.
- `turnDial` does nothing in this scene, as in a replay: one press of keys 1 to 4 would make the cars differ for a reason that is not the fault. Tower buttons and file drops go by `session.onRoad === "mystery"`, not by `scene`: during a pad test the scene is "replay", `install` does not restart the cars then, and `resume()` would go on with a car that never started. `dials.ts` disables its sliders, the timing tower disables its firmware buttons, and a file dropped there answers "Finish the case first. Both cars need the same firmware."
- `restart()` starts the same case again, which also puts the cars side by side again.
- `watch(scenario, build, outcome?)` gets an optional function that words the result of one car.

In `main.ts`, `atTheWheel()` = `session.cars[session.driven].sim` replaces `session.cars[0].sim` wherever that means the driven car: `watchScenario`, `select`, `enterTeardown`, `restart`, `rewind` and `driving.apply` in `frame`. `stranded()` stays on car 0, because "R puts you back" belongs to the Drive tab; here the marshals do it. In `frame`, a driving key in the scenes drive and mystery only ends waiting. `driving.asleep` is also true while the Mystery sheet is open and during a replay on this tab: the sheet is longer than the window, and scrolling it with the arrow keys must not brake the car. In `showSheet`: `driving.asleep = tab === "teardown" || (open && (tab === "break" || tab === "prove" || tab === "mystery")) || (tab === "mystery" && session.scene === "replay")`.

`select("mystery")` releases the wheel, sets the tab, opens the sheet, and:
- without a case enters "race" unless that is the scene;
- with a case and `session.onRoad === "mystery"` changes no scene: the cars drive on, and so does a pad test, which only **Back to the circuit** ends;
- with a case and any other scene calls `toCircuit()`.

`select("drive")` from the scene "mystery" releases the wheel first. From any other scene it must not, because `takeTheWheel` comes through here with the key still held.

```ts
async function beginCase(next: Case): Promise<void> {
  driving.release(atTheWheel());
  // A flaw in the firmware would be a second fault.
  for (const car of [0, 1] as const) if (session.buildOf(car) !== builds[0]) await session.install(car, builds[0]);
  tower.refreshBuilds();
  sheets.teardown.take(new Repair(next, sheets.teardown, actions));
  session.investigate(next.breakage);
  toCircuit();
  if (!document.body.classList.contains("telemetry-open")) toggleTelemetry();
  say(`${next.title}. Something on the orange car is about to break.`);
}
/** Back from the pad, or from another tab. */
function toCircuit(): void {
  driving.release(atTheWheel());
  if (session.scene === "replay" && session.onRoad === "mystery") session.resume();
  else if (session.scene !== "mystery") session.enter("mystery");
  follow(1);
  useCamera("chase");
  showSheet(true);
}
```

## 6. What is hidden

| place | why it gives nothing away |
|---|---|
| Break sheet and its switches | Going there enters the scene "break", which resets both cars. The fault exists only in the scene "mystery" |
| Watch and Drive | Same: another scene, healthy cars. Coming back to Mystery starts the case again from the rolling start |
| Prove | `select` enters "race" first when `session.onRoad` is "break" or "mystery". `session.scene` is not enough: during a pad test it is "replay", and the broken car would drive on under the Prove sheet |
| Trouble codes | Behind the button "Plug in the tester". They name the part outright for 3 of the 16 kinds |
| Message trace | Shown on purpose. It carries only what a real bus tool would see |
| Teardown | Surfaces look healthy until the unit is on the bench |
| List of what can break | Always complete and in catalogue order |
| Pad test | Runs are labelled "the healthy one" and "yours" |

Somebody who opens the developer tools can find the answer. That is not worth preventing.

## 7. Evidence

### Charts

The telemetry drawer gets a first column, 176 px wide: a drop-down (`aria-label` "What the charts show"), the two colour keys, and one line of advice. The rest shows either the present two charts, or four small ones in the order front left, front right, rear left, rear right, or two single ones. All share one stretch of road: 1500 m for speed and gap, 600 m for the others, 250 m on the pad with a mark every 50 m.

```ts
/** Lives here from task 1.1 on; charts.ts imports it in task 1.5. */
export interface Scale { low: number; high: number; step: number }
/** `speed` has `plots: []`: its two charts stay as they are in charts.ts, because a time gap needs both cars. */
export interface Plot { title: string; of(get: (channel: Channel) => number): number; scale: Scale; /** Smallest range on the pad. */ least: number }
export interface Quantity { name: string; advice: string; plots: readonly Plot[] }
```

| key | name | plots | scale on the road, step | least on the pad | advice |
|---|---|---|---|---|---|
| speed | Speed and time gap | as today | as today | as today | Left: speed. Right: how many seconds orange is behind blue. |
| brakePressure | Brake pressure, bar | `bar_xx` | 0 to 120, 40 | 40 | Left and right should rise together. ABS lets one go for a moment when its wheel is about to lock. |
| discTemperature | Brake disc temperature, °C | `disc_temp_xx` | 0 to 900, 300 | 100 | The two discs of an axle should be equally hot. A cold one does not brake, a hot one never lets go. |
| tyreTemperature | Tyre temperature, °C | `tyre_temp_xx` | 40 to 140, 50 | 20 | Tyres grip best near 90 °C. One that is hotter than on the healthy car slides, or has too little air. |
| travel | Suspension travel, mm | `travel_xx` x 1000 | -20 to 40, 20 | 5 | How far each spring is pressed in. Above 0 the wheel goes up into the car. |
| lean | Body lean, mm | front: `travel_fl` - `travel_fr`; rear: `travel_rl` - `travel_rr`; both x 1000 | -40 to 40, 20 | 20 | How much more the left spring is pressed in than the right one, front axle and rear axle. |
| slip | Tyre slip, % | `slip_xx` x 100 | -30 to 30, 30 | 20 | Below 0 the wheel is braked, above 0 it is driven. ABS and traction control hold it near 13 %. A wheel at -100 % is locked. |
| load | Load on the wheels, kN | `fz_xx` / 1000 | 0 to 9, 3 | 2 | How hard the road pushes back at each wheel. It grows with speed, because the wings push down. |
| engine | Engine | `rpm` / 1000; `engine_torque`, N m | 0 to 9, 3; -200 to 600, 200 | 3; 200 | Left: engine speed. Right: how hard the engine pulls. Compare at the same place on the road. |
| steering | Steering on the straight, degrees | `steer`, `beta`, both x 57.3 | -1 to 1, 0.5, clipped in bends | 1 | Look at the straights. Left: a healthy car holds the wheel at 0. Right: a healthy car does not drift sideways. |

**On the pad** every plot fits its scale to the data: take the lowest and highest value of both cars in the window, widen equally on both sides to "least", take the step from the list in `gapScale`, and round outwards to whole steps. Zero need not be in view. Half the pressure in a front tyre then moves its line by about 11 pixels instead of 1, which makes a test worth its price.

`Trail` logs these 28 channels once per metre into one `Float32Array(28 * 2048)` used as a ring by metre, 229 kB per car, allocated once. `engine_torque` is the exception: it is added up on every tick and logged as its mean since the last metre, because a dead cylinder makes it jump between -75 and full torque. A value is valid while `metre <= newest && metre > written - 2048`, where `written` is the highest metre ever logged; after a rewind of 10 s the 600 m window is still full. For 'Brake pressure' each pixel shows the lowest value of its stretch, or a short ABS release would show or vanish by chance.

### ECU

`EcuReport` is the present section "What the ECU of car B says", moved out of the Break sheet, with state, speed, bus load, codes in words and `Trace`. In Mystery it shows state and speed; the word "Degraded" is the warning light. The codes wait behind **Plug in the tester, 10 min**. The trace sits in a closed `<details>` called "Live messages on the CAN bus".

### Pad tests (`mystery/pad.ts`), 5 minutes each

| name | title | start | script | seconds | chart it opens | outcome |
|---|---|---|---|---|---|---|
| brake | Brake hard | 55 m/s | at 1.0 s `in_throttle` 0, `in_brake` 1 | 7 | brakePressure | metres since the pedal, as today |
| pull | Full throttle, then lift | 15 m/s | at 0.5 s `in_throttle` 1, at 5.0 s `in_throttle` 0 | 8 | engine | km/h, as today |
| straight | Hands off the wheel | 50 m/s | the driver steers for 3 s, then `in_steer` 0 | 7 | steering | "14 m to the left", from `y` |
| swerve | One quick swerve | 35 m/s | `in_steer` 0.05 at 1.0 s, -0.05 at 1.5 s, 0 at 2.0 s (about 0.8 g) | 5 | lean | as straight |

Run 0 is "the healthy one", run 1 "yours". Run 1's script is `(sim, ms) => { fault.act(sim, ms + 32_000); drive(sim, ms); }`: everything has then finished growing, and the alternator fails at 3.0 s, in the middle of the pull. The chart changes only if the drawer still shows 'Speed and time gap'; a chart the player has chosen stays. No `until`: a car that never stops would make `Player` throw in the frame loop. The `Scenario` made from a test has an empty `record` and a `judge` that returns `[]`.

### The twin and a person at the wheel

`Stage` gets `ghost: CarIndex | null = null`. That car is always drawn as the see-through shell, also when the cars are apart, and `cut()` sets its fade at once, or both cars would flicker in the same place for 0.2 s after every start. `main.ts` sets it at the top of `session.onJump`, before `stage.cut()`: 0 while `session.onRoad === "mystery"`, pad tests included, otherwise null. Milestone 3 sets 1 for a recorded lap. In this scene the label above car A is left out, because identical cars would say everything twice.

Once a person drives, the twin keeps its own driver, and comparing the cars is no longer fair. A notice says so with the first driving key and points to left against right.

### Sound

- In this scene the twin is silent: `updateSound` passes `{ distance: Infinity, opening: 0 }` for car 0.
- `voice.ts`: `limping: exhaust(HIGH_REVS, sharp, (ignition) => ignition !== 0)`, one ignition missing in every cycle. `sound.ts`: one more tone per engine, which takes over the level of the load tone in the car named by `sound.deadCylinder: 0 | 1 | null` (null at first). `main.ts` sets it to 1 while the coil fault is active on car B, on the circuit and on the pad.
- `beginCase`, with the sound off: "Turn the sound on (M). Some faults can be heard."

## 8. A case (`mystery/case.ts`)

```ts
/** Minutes of workshop time. Rules of the game, not physics. */
export const PRICES = { part: 30, chart: 10, place: 30, codes: 10, pad: 5 } as const;

export interface Finding { unit: Unit; name: string; right: boolean; again: boolean; text: string }

export class Case {
  readonly fault: Fault;
  readonly breaksAt: number;
  minutes = 0;
  readonly hints: string[] = [];
  readonly findings: Finding[] = [];
  /** The tester is plugged in, so the codes are free from now on. */
  tested = false;
  state: "open" | "solved" | "given up" = "open";
  constructor(readonly title: string, seed: number, first: boolean) {}
  get breakage(): Breakage;                       // { at: breaksAt, act: fault.act }
  /** Null when this part never breaks in this game. */
  takeOut(item: { system: System; part: Part }, copy: number): Finding | null;
  hint(): void;
  giveUp(): Finding;
}
```

- **Draw.** `randomiser(seed)` from `scene/noise.ts`. First a kind, then one failure of that kind, so that four corners do not make a kind four times as likely.
- **When.** The first case of a visit breaks at `8000 + floor(random * 12000)` ticks, every later one at `2000 + floor(random * 4000)`. The radio speaks once, 5 s after the fault. The first case shows the healthy car first; later ones do not make the player wait.
- **Seeds.** A number from 1 to 9999 from `Math.random()` in `MysterySheet`, drawn again while the kind equals that of the last case. No simulation code sees a clock or `Math.random`.
- **Judging.** `right = holds(fault.at, item, copy)`. If wrong, the first catalogue entry that holds the copy says what was taken out. A copy that no entry holds costs nothing: the button is replaced by "This part never breaks in this game." A unit that was out already costs nothing.
- **Hint 1, 10 min**, on the road only, because the garage hides the charts: `Look at the chart "Suspension travel".` plus its advice, and the drawer switches to it; for codes: "Plug in the tester."
- **Hint 2, 30 min**, the price of a wrong part: "It is in the suspension and steering, at the front."; without corners the last three words are left out.

## 9. The Teardown tab during a case

The tab learns nothing about cases:

```ts
/** A job someone gives the visitor of this tab. */
export interface Job {
  /** Stands above everything else in the panel. */
  element: HTMLElement;
  /** What can be done with the chosen part. */
  offer(selection: Selection): readonly HTMLElement[];
}
  take(job: Job | null): void;                   // also sets the engine to the flat-six and hides the engine list
  show(unit: Unit): void;                        // opens the system and selects the first copy the unit holds
  select(selection: Selection): void;
  layOut(unit: Unit, look: Look | null): void;
  putBack(): void;
```

`take` stores the engine, calls `stand.fit` for the sound and `view.putBack()`, because `View.leave` keeps the state of the view and the unit of the last case would still lie on the bench. `putBack` does nothing when the bench is empty and never orders shapes. `take` must not call `View.fit`, which would start the workers during the race; `View.enter` fits it later. `refreshCard` appends `job.offer(selected)` to its buttons, and its key also contains `selected?.copy`, `view.bench` and the number of findings.

**Part against copy.** `offer` collects the different corners of the chosen part. With two or more it shows "Which one?" and one button per corner; the pressed one is the corner that was clicked in the picture. Below it the main button "Take it out, 30 min".

**The bench in `View`.** New fields `bench: Unit | null` and `benchLook: Look | null`.
- `layOut(unit, look)`: opens the unit's system; clears selection, group, cut, alone, close and running; sets the bench; dresses the meshes; calls `arrange()`, `fly()` and `orderShapes()`.
- `isShown`: first line `if (this.bench) return item.part.places.some((_, copy) => holds(this.bench!, item, copy));`.
- `placed`: a copy that is not held returns the matrix of the first held copy, scaled by 0. It draws nothing and does not disturb the frame of the camera.
- `realise` dresses a mesh that arrives while its unit is on the bench. Dress by assigning a new object, `geometry.attributes = { ...shape.attributes, ...wear(shape, look) }`, never with `setAttribute`: `realise` gives every mesh the same `attributes` object as the stored shape, and that one must stay clean.
- `putBack()`, also called first by `up()`, `open()` and `showGroup()`: gives the shared attributes back and flies to the system.

The slider still works, so the player can pull the faulty damper apart and see the bent rod's neighbours.

**The visible tell (`teardown/look.ts`).** `Look = { dark?, rough?, dirt?, heat? }`, shares from 0 to 1. `wear(geometry, look)` copies the byte arrays of `color`, `finish` and `skin` and returns new attributes: colour x `dark`; `finish[1]` = `rough`; `skin[1]` = 1 - `dirt`; with `heat`, `skin[0]` = the skin "heated" and `skin[2]` = `heat`. Oily: dark 0.35, rough 0.12. Burnt: heat 0.55. Glazed: dark 0.5, rough 0.1. Dirty: dirt 0.9. No new draw call, material or program.

## 10. All other texts

**Sheet without a case.** Title "Mystery fault".
> Something on the orange car will break while it drives. You are not told what. Find the signs, take the car apart and pull out the part you suspect.
> 1. Watch or drive. The blue outline is the same car with the same driver and no fault. Some faults pull orange out of it, others show only on the charts.
> 2. Compare. The charts show all four wheels, the ECU says how it is doing, and on the pad you can repeat one test.
> 3. Open the car and take out the part. That costs 30 minutes, right or wrong.

Button: **Start a case**.

**Sheet with an open case.** Heading "Case 4821", beside it "Workshop time 35 min".
- Until 5 s after the fault: "Something breaks within 20 seconds of the start. If orange leaves the blue outline, that is the fault at work. If it does not, look at the charts."
- After that: `The driver says: "..."`, once also as a notice, `Radio: "..."`.
- "What can break": every kind with two lines, its name and what it does. A click opens the car at that part. What was taken out carries "fine".
- Main button **Open the car**.
- **Drive it yourself** closes the sheet and says "Arrow keys: drive the orange car. Blue keeps its own driver." With the first driving key, as a notice: "You drive orange now, and blue keeps its own driver. Compare left with right, not orange with blue." There is no button to give the wheel back: opening the sheet does it, because `select` releases the wheel on every tab but Drive.
- "Repeat one test on the pad", "5 min each": the four titles. On the pad: main button **Back to the circuit**.
- "What the ECU says"; button **Plug in the tester, 10 min**; without codes: "No trouble codes."
- **Hint, 10 min**, then **Hint, 30 min**; **Show me the answer**.

**On the pad.** Notice: "Brake hard: car A, the healthy one; car B, yours." At the end: "The healthy one: 79 m. Yours: 96 m." (example numbers).

**Job sheet in the Teardown tab.** Same heading, the same list of what can break, the second hint, and **Back to the road**.

**Healthy unit.** Heading "Front right damper: fine". Then "It looks and measures like new." and one of:
- another kind: "If it were broken: " + signs of that kind;
- the right kind in the wrong corner: "Right kind of part, wrong place. Compare the four wheels again.";
- out before: "You had this one out already. No time lost."

"Workshop time: 65 minutes." Main button **Put it back**.

**Verdict.** Heading "That was it: the front left damper." or, after giving up, "It was the front left damper." Then `found`; "How it showed: " + `signs`; "What tells it from a broken spring: " + `alike.by`; "Found after 70 minutes, with 1 healthy part taken out and 1 hint."; and one sentence: first part taken out was right: "First part, right part."; otherwise up to 90 minutes "Quick work."; up to 150 "Found, with a detour."; more "Found. Next time let the charts do more of the work."

Buttons: **Fit a new one and drive** (main), **Show it on the pad** (the fault's own test with its own chart, free), **Next case**. After fitting: "New part fitted. Orange should stay inside the blue outline now." **Fit a new one and drive** also calls `sheets.teardown.take(null)`, which brings the engine list back. The Mystery sheet of a closed case shows the heading "Case 4821", this line and **Next case**.

## 11. Frame rate between race and garage

- During the race no teardown worker may run. `take()` stores and never fits, nothing is made in advance, and `View.leave` keeps stopping the workers.
- "Fit a new one", "Show it on the pad" and "Next case" are pressed inside the teardown. Each first calls `select("mystery")`, which gives the renderer back, and only then changes the scene.
- `PATIENCE` in view.ts frees all shapes after 60 s, and a drive with one test takes longer, so almost every visit makes them again. Task 0.4 measures how long that takes. If the suspension takes more than 10 s cold: while a job is set, `orderShapes` asks only for items that are shown or belong to the opened system, a click on "What can break" opens that system directly instead of the whole car, and `PATIENCE` is 5 minutes while a case is open.

## 12. Tests

- `unit.test.ts`: 'Damper body' gives fl, fr, rl, rr in this order; 'Front left brake disc' gives fl; 'Front brake pad' gives fl, fl, fr, fr; 'Driveshaft' gives rl, rr; every part of the engine gives null; `holds` with empty corners accepts every copy.
- `look.test.ts`: only the intended bytes change; the original stays.
- `session.test.ts`: both cars have the same fingerprint at the tick of the fault and different ones 1 s later; rewinding across the fault repeats bit for bit; without a fault they stay equal for 20 s; `turnDial(1, "dial_abs", 8)` leaves them equal; fingerprints, tick and trail are the same before `watch()` and after `resume()`.
- `case.test.ts`, over seeds 1 to 500: same seed, same case; every kind occurs; `breaksAt` in its range; prices; the same unit twice costs once; right, wrong corner, wrong part, part outside the catalogue.
- **`signs.test.ts`: every fault can be found.** On `Session`, without a page: car A of every drive is the healthy car. Call `setDefaultTimeout(60_000)`, because bun ends a test after 5 s. Read both trails while driving, not at the end: a `Trail` keeps 2048 m, and 62 s are about 2,850 m.
  1. *On the road*, one failure per kind (both axles for the anti-roll bar link, both sides for tie rod and toe link), broken from 2 s, 62 s driven. For "codes": the broken car showed a trouble code and the healthy one none. Otherwise the two lines of the named chart are at least 6 % of its scale apart on at least 100 m of road in all, counting stretches of 12 m or more. 6 % is 4 pixels, 12 m are 3 pixels.
  2. *On the pad*, the fault's own test: the chart `onPad ?? evidence` shows at least 6 % of the fitted scale between broken and healthy.
  3. *Against its look-alike*, same test, same corner where there is one: on `alike.shows` the two broken cars differ by at least 6 % of the fitted scale, or their codes differ.
  4. *Bent links*, "Hands off the wheel": broken and healthy end at least 5 m apart; tie rod left ends to the left and right to the right; toe link left ends to the right and right to the left.
  5. The healthy car stays inside every road scale for 95 % of the lap ('steering' excepted, which is clipped in bends on purpose), so nobody passes the test by shrinking a scale.

  If a fault fails, change its size in the catalogue or its evidence, never the 6 %. In a port of car, driver and circuit all kinds pass part 1. The alternator passes most narrowly, and the loose wing may spin the car, so look at these two first.

## 13. A second version

Case numbers that friends can type in; the healthy twin part beside the broken one on the bench; snapped springs and worn pads as geometry; two faults at once; a harder mode with every effect at 60 %; a defective firmware as the culprit ("is it the car or the code?"), for which `builds/defects` is already there.
