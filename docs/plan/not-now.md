# Designed, but not to be built now

A building agent must not start on anything in this file.

- **Controller rumble**: about 100 lines whose only quality is how it feels, and the owner has no gamepad to judge it with (25 December 2026).
- **Firmware league**: `bun run tune` found 0.02 s a lap in eight minutes, because the simulated driver decides the lap time. There is nothing to rank and nobody to enter.
- **Tyre wear, camber, aligning torque**: designed in [5-brands-hatch.md](5-brands-hatch.md), section 8, with the reasons against them.

## Controller rumble

### State of the web, December 2026

| | grips (dual-rumble) | triggers (trigger-rumble) |
|---|---|---|
| Chrome, Edge on Windows and macOS | yes | yes, from version 126 |
| Chrome on Linux | yes | no: Chromium does not list `trigger-rumble` in `effects` there |
| Safari on macOS | yes, from 16.4 | no |
| Safari on iOS, Firefox | no | no |

Trigger motors exist in Xbox One and Xbox Series pads. Chromium has its own rumble code for the DualShock 4, which has grip motors only. That a DualSense rumbles in Chrome on Windows is an assumption I could not confirm.

`trigger-rumble` takes all four magnitudes in one call, so one call is enough in either case. The motors are small spinning weights: they follow a pulse of about 10 a second, not the ripple of a kerb (160 a second at 50 m/s). So kerbs are a steady level.

### `src/ui/rumble.ts`

```ts
/** The motors hear from us this often, s. Every second time an ABS pulse pauses: 12.5 beats a second, like the pedal of a real car. */
const EVERY = 0.04;
/** Outlives one late frame, and ends by itself soon after the race stops, ms. */
const LASTS = 120;

export function feel(car: Pick<Sim, "get">, beat: boolean): Required<Pick<GamepadEffectParameters,
  "leftTrigger" | "rightTrigger" | "strongMagnitude" | "weakMagnitude">>
```

| motor | driven by | level |
|---|---|---|
| left trigger (brake) | lock-up: any `slip` < -0.9 above 15 km/h | 1, steady |
| | ABS: `ecu_abs` > 0 | 0.7 and 0 in turn |
| right trigger (throttle) | wheelspin: s = larger rear `slip` | clamp((s - 0.12) / 0.12, 0, 1): begins at peak grip, full at twice that |
| weak motor (right grip) | kerb: any `surface` = 1 | 0.5 x clamp(speed / 30, 0, 1) |
| strong motor (left grip) | grass or gravel: any `surface` >= 2 | 0.6 x clamp(speed / 20, 0, 1) |
| | lock-up | 0.8, the higher of the two counts |

A steady buzz for a locked wheel and a pulse for ABS are told apart without looking, and that is the whole point of the page.

```ts
play(pad: Gamepad, car, dt): void {
  this.wait -= dt; if (this.wait > 0) return; this.wait = EVERY;
  const actuator = pad.vibrationActuator as (GamepadHapticActuator & { effects?: readonly string[] }) | null | undefined;
  const now = feel(car, this.beat = !this.beat);
  const silent = Object.values(now).every((level) => level === 0);
  if (!actuator?.playEffect || (silent && this.silent)) return;
  this.silent = silent;
  const triggers = actuator.effects?.includes("trigger-rumble");
  const effect = triggers ? now : { strongMagnitude: Math.max(now.strongMagnitude, 0.6 * now.leftTrigger),
                                    weakMagnitude: Math.max(now.weakMagnitude, 0.7 * now.rightTrigger) };
  // Refused while the page is hidden, which is no reason to stop.
  actuator.playEffect(triggers ? "trigger-rumble" : "dual-rumble", { duration: LASTS, ...effect }).catch(() => {});
}
```

`Driving` owns one and gets `shake(car, dt)`, which plays only while `engaged && padInUse`. `main.ts` calls `if (simulated > 0) driving.shake(atTheWheel(), dt)` right after `session.advance`. Pause, panel, teardown, tab change and a lost pad need no code: nothing is sent, and the last effect ends within 120 ms.

The levels are guesses until somebody holds a pad. They are the only numbers to tune.

## Firmware league

### Is it worth building now? No.

1. **There is little to rank.** `bun run tune` searched eight minutes and gained 0.02 s of 83.7 s. Most of the 4 s to the ideal lap belongs to the simulated driver, who aims at 96 % of the possible speed. The firmware may only cut power, lower brake pressure, work the clutch and change gear.
2. **The largest gains would be exploits**, such as opening the throttle when the driver has lifted, not better control.
3. **There are no entrants.** Writing a firmware is a week's hobby. `bun run sil --ecu yours.wasm` and dropping a file on the page already serve someone who does it.

Start it when all three hold: the repository is public; three people outside the project have sent a `.wasm`; and a trial with a few firmwares shows that sensible ones differ by more than the noise.

If a public table is wanted earlier, make it one of **people's laps**. They differ by seconds, and the check above is already the referee: an issue with the lap in it, a workflow that runs `bun run lap`, and a table. That is the better first league.

### The smallest version, for when it is wanted

A folder `league/` in the public repository. A pull request adds exactly one file, `league/<name>.wasm`.

```
pull request  ->  examine.yml: read-only token, no secrets
                    takes the .wasm from the pull request, everything else from main
                    runs it in a container, prints the report as a check
merge to main ->  rank.yml: examines every entry under the season's secret conditions,
                    writes league/README.md
```

`bun run league <entry.wasm> [--season text]` (`src/bench/league.ts`):
1. At most 256 kB (the release has 22), then `openFirmware`.
2. All 33 scenarios, each on a new `Sim`, so that nothing is remembered from one to the next.
3. Twelve laps, each on a new `Sim`. Lap i has engine i mod 7. A generator seeded with a hash of season and i chooses grip 0.6 to 1.0, `drv_push` 0.90 to 0.96, tyres 70 to 95 °C and the noise seed. Start as in LAP-1.
4. Score = mean of `last_lap / ideal_lap`. The ideal lap already allows for grip and engine. Two entries closer than twice the spread of the release over ten noise seeds share a place.

Every ranked lap is watched as well, or passing the bench would be worth nothing: lap valid, no recovery, no trouble code, ECU never silent, engine below its redline (all from `staysHealthy`), bus load never above 1, and never more than 150 ms with the driver's foot off, a gear engaged and more than 40 N m from the engine (40 N m is COM-1's limit; 150 ms is PED-1's).

Because the entries stay in the repository, a change of the physics only means examining all of them again.

| attack | answer |
|---|---|
| endless loop in `ecu_tick`, `ecu_init` or a start function | each entry runs in its own container, killed after 10 minutes. A loop cannot be stopped from inside its process |
| memory growth, floods of frames | container limit of 1 GB, no network, repository mounted read-only |
| huge module | size limit before compiling |
| extra imports | `openFirmware` refuses everything except `env.can_tx` |
| sending before `Sim.create` has finished | throws, entry refused |
| pretending to be a sensor on the bus | the rig decodes only commands and status, so it fools nobody but itself |
| state that survives `ecu_init`, counting the runs | a new instance for each scenario and each lap |
| **recognises the bench and behaves there** | easy to do, because the bench is public and holds 200 km/h dead straight. It cannot be prevented, only made useless: the safety checks also run in the ranked laps |
| **carries a lap for this circuit** | cannot be detected. Twelve laps with unknown grip, engine, pace and temperature leave a fixed table little value. A firmware that works out where it is and adapts is allowed, and the rules say so |
| tuning against the hidden conditions by trying often | same conditions for all, secret until the season ends, then published so that anyone can repeat the table |
| NaN bits that tell processors apart | all entries are ranked on the same kind of runner |
| pull request that changes the referee | only the `.wasm` is taken from it; `pull_request`, never `pull_request_target` |

Container call: `timeout 600 docker run --rm --network none --memory 1g -v "$PWD:/work:ro" -w /work oven/bun bun src/bench/league.ts entry.wasm`.

| alternative | verdict |
|---|---|
| pull requests and GitHub Actions | the choice: no server, history and moderation included |
| ranking inside the visitor's browser | nobody can trust the result |
| small service with a database (Cloudflare, Fly) | accounts, abuse and cost for something without users |
| results sent by hand | what exists today, and enough until someone sends one |
