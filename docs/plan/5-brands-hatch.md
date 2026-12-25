# Brands Hatch, and an honest comparison with a real GT3 car

Used by milestone 5 of [PLAN.md](PLAN.md). Tasks, order and checks are there. Where this file and PLAN.md differ, PLAN.md wins.

In short: a second circuit from open data, chosen with the existing parameter `venue = 2`, so the first circuit and every fingerprint stay. Reference laps and tolerance are fixed before the import, and the car is never tuned to hit a lap time. A second reader confirmed the lap times, 'Dry', 3916 m and nine turns on the official sheets, and the licences of the data.

Everything marked **estimate** comes from my own port of the project's solver, everything marked **assumption** was not verified.

## 1. Which circuit

| | Brands Hatch GP | Zandvoort | Red Bull Ring | Silverstone GP | Hockenheim |
|---|---|---|---|---|---|
| dry GT3 lap found | 1:21.716 to 1:23.374, sheets say 'Dry' ([2023 Q2](https://www.gt-world-challenge-europe.com/images/News%202023/Q2.pdf), [2025 Q2](https://www.gt-world-challenge-europe.com/images/News%202025/PDFs/Q2%20BH.pdf)) | 1:33.144, sheet says dry ([2025 Q2](https://www.gt-world-challenge-europe.com/documents/notice/9265/322-6829ba97f3430159427e6a79-18-05-2025-10-46.pdf)) | 1:27.709 DTM 2025 ([grid](https://www.motorsport.com/dtm/results/2025/red-bull-ring-656574/?st=GRID1)), weather not stated | 1:56.569 British GT 2025, dry ([report](https://www.dailysportscar.com/2025/04/26/optimum-mclaren-takes-silverstone-500-pole.html)) | 1:36.800 Porsche, DTM 2023 ([report](https://www.motorsport.com/dtm/news/hockenheim-preining-porsche-title-qualifying-pole/10536155/)), weather not stated |
| centreline and width | [TUMFTM](https://github.com/TUMFTM/racetrack-database) | TUMFTM | TUMFTM | TUMFTM | TUMFTM |
| open heights | Environment Agency, 1 m, OGL v3 | [AHN](https://data.overheid.nl/en/dataset/47567-actueel-hoogtebestand-nederland--ahn--dtm), 0.5 m, CC0 | Styria or BEV, 1 m, CC BY 4.0 with extra terms, not checked | Environment Agency | not checked |
| layout | 3.9 km, 9 turns, 37 m of height | about 4.3 km, two steeply banked bends (assumption) | about 4.3 km, 10 turns (assumption) | about 5.9 km, 18 turns, flat (assumption) | about 4.6 km, flat (assumption) |
| scenery | woods and meadows, which the code makes | dunes | mountains | airfield | forest and stadium |
| name | owner MotorSport Vision; registration not confirmed | not checked | drinks brand in the name | not checked | not checked |

**Brands Hatch.** Zandvoort is the runner-up and could use the same script with another height source.

## 2. What real numbers exist

The comparison car is the Porsche 911 GT3 R (992), because engine 0 imitates it (4.2 l flat-six, about 1250 kg before driver and ballast, up to 416 kW depending on the rules: [Porsche](https://racing.porsche.com/en-GB/cars/911-gt3-r-992)).

| quantity | real | ours | how good is the source |
|---|---|---|---|
| qualifying lap, dry | Porsche 1:23.168 (13 May 2023, Q1, no. 54), 1:23.635 (3 May 2025, Q2, no. 96); **mean 83.40 s** | plan 83.3 to 84.2 s, estimate | official sheets, read twice. No. 54 had its fastest lap up to then deleted for causing a red flag, so the car went quicker than the 1:23.168 that counts |
| best of the field, dry | 1:21.716, 1:22.258 (2023), 1:23.240, 1:23.374 (2025), 1:22.676, 1:22.722 (2026, both Porsche 911 GT3 R EVO) | | official sheets, all 'Dry'; 1:23.374 is on the [2025 Q1 sheet](https://www.gt-world-challenge-europe.com/images/News%202025/PDFs/Q1%20BH.pdf) |
| race lap, dry | Porsche 1:24.009, field 1:23.382 (4 May 2025) | driver model 87.5 to 88.5 s, estimate | official, confirmed |
| speed before Paddock Hill Bend | [234.1 km/h](https://theansweris27.com/analysis-of-a-lap-around-brands-hatch-indy-pt-i/), BMW Z4 GT3, short layout, same straight | 236 km/h, estimate | origin of the telemetry not confirmed |
| 0-100 km/h | [3.2 s](https://www.autobild.de/artikel/audi-r8-lms-gt3-2015--13490127.html), Audi R8 LMS GT3 | 3.01 s | page does not say who measured |
| 200-0 km/h | no GT3 race car found; road 911 GT3 RS [97.0 m](https://rennlist.com/forums/992-gt3-and-gt2rs-forum/1407919-the-992-gt3-rs-sport-auto-test-translated-to-english.html) | 79 m | only a bound, second-hand |
| downforce at 200 km/h | 520 kg for the GT3 R, same post | 566 kg | second-hand |
| corner speeds, peak lateral g | nothing measured found; what circulates comes from simulators | 1.6 g at 30 m/s, 2.2 g at 65 m/s | **not compared, and the page says so** |

Only the lap time is strong enough to judge. The rest goes into README as a table with the last column.

### Tolerance, derived before the import

Change of the planned lap per change of an input, estimate, base 83.29 s:

| input and its uncertainty | seconds |
|---|---|
| tyre grip ±5 % (no public data) | 1.47 |
| usable width ±1 m (measured from 1 m terrain data) | 0.65 |
| mass ±50 kg | 0.47 |
| power, 370 kW ±4 % **assumed** (rules change it per event) | 0.45 |
| hills and banking, absent from the estimate | 0.44 |
| downforce ±10 % | 0.40 |
| drag ±10 % | 0.25 |
| the two reference laps differ by | 0.47 |

Root of the sum of squares: 1.9 s, 2.3 % of 83.40 s. **Limit: 2.5 %, 81.3 to 85.5 s.**

The power row is the weak one. Porsche states up to 416 kW for the real car, ours makes 370. If the real one ran at its full power, ours would be about 1.4 s too quick for its power. README gets a row '370 kW against up to 416 kW'.

### The rule against tuning

1. Reference laps, tolerance and this table are committed before the circuit data exists.
2. `crates/vehicle/src/params.rs`, `engine.rs`, `tyre.rs` and `crates/rig/src/grip.rs` may not change in this work.
3. A car parameter may change later only with a source for that parameter that is not a lap time. Such a change moves every fingerprint and the whole bench is run again.
4. If the plan misses the limit, the miss is published in README and on the page. The limit does not move, and no tool stops: see section 6.

## 3. Import: `scripts/circuit.py`

Run once with `uv run scripts/circuit.py`. Its dependencies (numpy, scipy, pyproj, tifffile) stand in the script header, so neither package.json nor Cargo.toml changes. Inputs are cached in `circuit-data/`, which git ignores; the script prints address, size and SHA-256 of each.

| input | address | size | licence |
|---|---|---|---|
| **for comparison only**: outline and widths | `https://raw.githubusercontent.com/TUMFTM/racetrack-database/master/tracks/BrandsHatch.csv` | about 30 kB | LGPL-3.0. Stays in `circuit-data/`; no number of it goes into the table |
| centreline: raceway ways with coordinates | Overpass, `way(51.350,0.245,51.366,0.275)[highway=raceway];out geom;` | under 1 MB (assumption) | ODbL 1.0 |
| heights, banking and widths: terrain model | `https://environment.data.gov.uk/geoservices/datasets/13787b9a-26a4-4775-8523-806d13af58fc/wcs?service=WCS&version=2.0.1&request=GetCoverage&coverageId=13787b9a-26a4-4775-8523-806d13af58fc__Lidar_Composite_Elevation_DTM_1m&subset=E(from,to)&subset=N(from,to)&format=image/tiff` | about 6 MB for 1.2 x 1.3 km | OGL v3 |

Both web services refused my small test requests (429, 502, 504). The script waits and retries, and accepts files put into `circuit-data/` by hand.

Steps:

1. **Place.** Join the raceway ways that make up the Grand Prix layout into one closed line, by a list of way numbers written into the script after looking at the map (the short Indy layout shares part of them). Convert to EPSG:27700 with pyproj and its OSTN15 grid. Compare with the TUMFTM outline, moved and turned onto it: more than 3 m apart anywhere means a wrong way was picked.
2. **Register to the ground.** Sample the terrain at every metre of road and at n = -3 ... 3 m, fit a plane across each seven points, and shift the outline by up to 5 m in 0.5 m steps to where the median residual is least. The road is flat across; its verges are not.
3. **Curvature.** Unknowns: start point, start heading, spacing, and 391 curvatures about 10 m apart, linear in between. Minimise (distance from the nodes of the outline / 0.3 m)² plus a weight times the squared second difference of curvature. Choose the largest weight, in factors of two, that keeps every node within 0.75 m. Measure at the nodes, not between them: OpenStreetMap draws bends as straight pieces, and a piece of 20 m cuts a bend of 100 m radius by 0.5 m. Closure of x, y and heading (-2π) enters with weight 1e4 and is then made exact by the smallest correction of the curvatures.
4. **Height and banking.** Height and cross-slope from step 2, fitted with a closed cubic B-spline on the same knots; largest smoothing that keeps the residual of the height under 5 cm RMS. Points more than 30 cm off their neighbours are left out. Banking therefore comes from measurement; nobody publishes it.
5. **Widths**, measured from the terrain (**assumption**: not tried yet). Every 5 m, take the heights across the road up to 15 m to each side, fit a plane to the inner 6 m, and call the edge the first place where the ground leaves that plane by more than 5 cm over 1 m. Where a verge is flush and no edge shows, take the value between its neighbours, and print how often that happened. Smooth over 30 m. Print the widths beside those of the TUMFTM file (right width in column 3, left in column 4 there; `KNOTS` has left first). If fewer than 80 % of the lap show an edge on both sides, or the median differs by more than 1 m, stop and report; the way out is then written permission from the TUMFTM authors to use their widths.
6. **Bends.** Runs with curvature above 1/250 longer than 25 m; neighbours in the same direction closer than 25 m are joined. In a `Bend` such a run has `start = arc[0] = from` and `arc[1] = end = to`: kerb along the whole inside, kerb on the outside from 10 to 60 m after it, gravel from 60 m before it to its end. Gravel at Paddock Hill Bend, Hawthorn, Westfield, Stirlings and Clark Curve (**assumption**, no open source).
7. **Write** `crates/track/src/brands_hatch.rs`, start line at the origin and height 0, north up, run `rustfmt --edition 2024` on it (`bun run check` includes `cargo fmt --check`), and print a report: length against 3916 m, largest distance from the outline, closure, tightest radius, gradient range, height range against 37 m, banking at the nine apexes, and the bends as `from, to, direction`.

```rust
//! Written by scripts/circuit.py. Do not edit.
//! Contains OpenStreetMap data, (c) OpenStreetMap contributors, ODbL 1.0;
//! heights, banking and widths from terrain data (c) Environment Agency copyright and/or database right 2022, Open Government Licence v3.0.
//! This table is offered under the Open Database License 1.0, https://opendatacommons.org/licenses/odbl/1-0/.
use crate::circuit::Bend;
pub const HEADING: f64 = 0.4211;
pub const SPACING: f64 = 9.9871;
/// Curvature 1/m, height m, banking rad, left m, right m.
pub const KNOTS: [[f64; 5]; 391] = [ /* curvature with fifteen decimals: with nine the loop would stay open by 5e-5 m and 5e-8 rad */ ];
pub const BENDS: [Bend; 12] = [ /* as printed */ ];
```

(The values shown are placeholders. Write `HEADING` and `SPACING` with all digits, as Python's `repr` gives them: four decimals of `SPACING` alone would leave the heading open by up to 3e-5 rad.)


**Licence.** The table is made from OpenStreetMap data, so it has to be offered under the ODbL once it is published, and nothing incompatible may be mixed in (ODbL 1.0, 4.4). The heights are under the OGL v3, which OpenStreetMap's own list calls compatible. The TUMFTM database is under the LGPL-3.0, which the same list calls incompatible ([table](https://wiki.openstreetmap.org/wiki/Import/ODbL_Compatibility)). The repository will be public and the table stays in its history, so TUMFTM numbers never enter it, not even in a first version. `DATA-LICENCES.md` names the two sources, their licences and the attribution texts. This is a careful reading, not legal advice.

## 4. `track`: a second circuit without touching the first

In `circuit.rs`, two extractions that keep every expression and its order:

- `plan(length)` becomes `pieces() -> Vec<(f64, f64, f64)>` plus `pub(crate) fn lay(pieces, length, heading) -> Vec<Node>`.
- The kerb and gravel lines of `furnish` become `pub(crate) fn verge(node: &mut Node, length: f64, bend: &Bend)`.

```rust
/// A bend as its verges see it, metres along the lap.
pub(crate) struct Bend { pub start: f64, pub arc: [f64; 2], pub end: f64, pub left: bool, pub gravel: bool }
```

New `survey.rs`, about 45 lines:

```rust
impl Track {
    /// The Grand Prix layout of Brands Hatch, measured.
    pub fn brands_hatch() -> Track { survey(&KNOTS, SPACING, HEADING, &BENDS) }
}
fn survey(knots: &[[f64; 5]], spacing: f64, heading: f64, bends: &[Bend]) -> Track {
    let count = knots.len();
    let length = spacing * count as f64;
    let pieces = (0..count).map(|i| (spacing, knots[i][0], knots[(i + 1) % count][0])).collect();
    let mut nodes = lay(pieces, length, heading);
    for node in &mut nodes {
        let place = node.s / spacing;
        let near = [count - 1, 0, 1, 2].map(|k| knots[(place as usize + k) % count]);
        [node.z, node.bank, node.left, node.right] =
            std::array::from_fn(|k| spline(near.map(|knot| knot[k + 1]), place.fract()));
        for bend in bends { verge(node, length, bend); }
    }
    Track { nodes, length }
}
/// Uniform cubic B-spline: ((1-t)³ a + (3t³-6t²+4) b + (-3t³+3t²+3t+1) c + t³ d) / 6
```

NODES stays 2048 (1.91 m apart). The kerb ripple keeps its whole number of waves and becomes 0.294 m long instead of 0.300.

**Must hold**, added to SPEC 4: closure 1 mm and 1e-9 rad; length within 0.5 % of 3916 m; tightest radius at least 18 m (estimate 23, at Druids); gradient at most 12 %; height range 32 to 42 m; unrelated sections at least 64 m apart; `locate` and `ground` tests as for the first circuit.

## 5. What else assumes the present circuit

| place | assumption | change |
|---|---|---|
| `crates/rig/src/world.rs:108` | venue 0 is the only circuit | `1` pad, `2` Brands Hatch, else the present one |
| `src/ui/stage.ts:74` | one circuit | name it `circuit ${params.venue ?? 0}` |
| `src/ui/session.ts:23-33, 105, 252` | no venue in the grid parameters | `circuit: 0 \| 2 = 0`, added in `placeOnGrid` and in `venue`, but always 0 in the mystery scene, so that a case is the same for everybody; start places fit both circuits (s = -170 to -110 lies on the exit straight) |
| `src/ui/main.ts:40-51` | track and corners read once | read again in `buildVenue` |
| `src/ui/circuit.ts` `findCorners` | corners by number, from curvature | takes an optional list of names with from and to |
| `src/ui/tower.ts` `stateOf` | 'turn 3' | the name if there is one |
| `src/ui/opening.ts:9-13` | shots timed to turn 1 at 330 m | unchanged, it plays only on the first circuit |
| `src/ui/scene/barriers.ts:160` | sponsors' boards within 260 m of the line, which would cover Paddock Hill Bend | boards end 40 m before the first corner and begin 60 m after the last, at most 260 m |
| `src/ui/scene/barriers.ts:65`, `buildings.ts:61` | the fictional name on boards and gantry | the board stays (it reads as a sponsor); the gantry is painted per venue |
| `src/ui/scene/buildings.ts:132-133` | stand 132 m and pits 110 m, straight, at the line | fits: the road is straight from s = -188 to 112 (estimate) and Cooper Straight is 75 m away |
| `src/ui/scene/ground.ts:33` | 64 m between sections | fits: 69.8 m |
| `src/ui/scene/surface.ts:165` | a lap longer than 2000 m | fits |
| `src/ui/scene/venue.ts:37` | camera posts raised to 12 m at most | look at Druids and Dingle Dell; no change planned |
| `src/bench/laps.ts`, `engines.ts`, `crates/rig/src/tests.rs`, `driving.test.ts` | places by s on the present circuit | unchanged, they stay on it |

Corner list, places from the outline (**estimate**, replaced by the script's report; the match of names to places follows Wikipedia's order and has to be looked at on a map): Paddock Hill Bend 112-369 right, Druids 552-671 right, Graham Hill Bend 750-902 left, Surtees 1149-1335 left, Hawthorn Bend 1963-2125 right, Westfield Bend 2326-2504 right, Sheene Curve 2588-2840 right, Stirlings Bend 2951-3028 left, Clark Curve 3396-3717 right. That is nine, the number on the official sheets.

## 6. Bench: LAP-3

Run: `{ venue: 2, start_s: -180, start_speed: 45 }`, until `last_lap > 0`, 180 s. Recorded as LAP-1. LAP-1's own start, 300 m before the line, would lie in the middle of Clark Curve; here the road is straight only from s = -188. After the import replace 45 by the planned speed at that place (track column `line_v`), rounded down to 5 m/s, and say so in a comment.

| check | limit | because |
|---|---|---|
| lap time against the ideal lap | 1.00 to 1.06 | as LAP-1 |
| lap inside the track limits | 1 | as LAP-1 |
| trouble codes, silence, revs | from `requirement` | as everywhere |

**The comparison with the real Porsche is not a bench check.** The planned lap comes from the racing line in the rig, and no firmware can change it. As a bench check a miss would stop `mutate`, `tune` and `check`. It gets its own test, `src/bench/reality.test.ts`: reset a Sim with `{ venue: 2 }`, read `ideal_lap`, and expect `PLANNED_LAP`, the measured number written into reality.ts, to 0.01 s. README and page say 'planned lap … s, real 83.2 and 83.6 s', and in words whether that lies within 81.3 to 85.5 s.

Why it belongs on the bench of the firmware: hills of -8 % followed by +11 % within 200 m change the accelerometer's gradient offset by 1.9 m/s² in about 4 s, while the reference speed freezes that offset on the brakes. The present circuit has nothing like it. A false code or a lost lap here is a finding about `vref.rs`, not about the circuit.

`src/bench/reality.ts` holds the reference:

```ts
export const REAL_LAPS = [
  { seconds: 83.168, car: "Porsche 911 GT3 R", session: "qualifying, dry, 13 May 2023", source: "https://www.gt-world-challenge-europe.com/images/News%202023/Q1.pdf" },
  { seconds: 83.635, car: "Porsche 911 GT3 R", session: "qualifying, dry, 3 May 2025", source: "https://www.gt-world-challenge-europe.com/images/News%202025/PDFs/Q2%20BH.pdf" },
] as const;
export const REAL_LAP = 83.40;
/** How far the plan may be off: derived in docs/SPEC.md, section 8, before the circuit was imported. */
export const TOLERANCE = 0.025;
/** Measured after the import, s. */
export const PLANNED_LAP = 0;
```

No number of an existing scenario moves.

## 7. The page

**Switch.** A button under the map, as wide as the map, hidden during the opening, in the teardown, in the mystery scene and while a sheet is open on a wide screen:

- on the fictional circuit: **Circuit de la Boucle** / 'Fictional. Switch to Brands Hatch'
- on the real one: **Brands Hatch Grand Prix** / 'Real, from survey data. Switch back'

It calls a new `session.moveTo(circuit)`, which sets `circuit` and `this.ghost = null`, because a recorded lap belongs to its circuit. Then it calls `select("watch")` during a replay and the page's own `restart()` otherwise, which lets go of the wheel and stays in the present scene; then the venue is built. Before the build, which blocks the page, the notice 'Building Brands Hatch' gets one frame to appear. Only one venue is in the scene at a time, so draw calls stay where they are.

**Notices.**

- on arrival: 'Brands Hatch. A real Porsche 911 GT3 R qualified in 1:23.168 here, dry, in May 2023.'
- at the end of a lap: one function `lapNotice(car)` in main.ts for milestones 3 and 5, because a second notice would wipe out the first. Its parts, in this order: the time as m:ss.hh; with a ghost '0.91 s behind the ghost'; otherwise, on Brands Hatch with the flat-six, '4.8 s slower than the real Porsche in qualifying' (against `REAL_LAPS[0]`, the 1:23.168 of the notice on arrival, not against the mean `REAL_LAP`); in Drive, for the first lap after a start, 'Share it under Drive.' Example: '1:27.95, 4.8 s slower than the real Porsche in qualifying. Share it under Drive.'

This is also what gives a player a target that anyone can check.

**Prove.** LAP-3 can be watched.

**Credits**, under the button while the real circuit is shown: '© OpenStreetMap contributors (ODbL), © Environment Agency (OGL v3). Not connected with the circuit or its owner.' 'OpenStreetMap' links to openstreetmap.org/copyright. On a published page 'ODbL' links to `crates/track/src/brands_hatch.rs` in the public repository, because the ODbL (4.6) wants the derived table offered, free and machine readable, to everybody who gets the page. No logos, no real sponsors, and the gantry reads 'GRAND PRIX LAYOUT'.

**Text for README**, numbers filled in after measuring: 'On the Grand Prix layout of Brands Hatch the car's planned lap is … s; the real one qualified in 83.2 and 83.6 s. Our driver needs … s. He is the slow part, and we did not tune the car to hide it.'

## 8. Wear, camber, aligning torque

**None of the three is worth building now.** What the comparison needed was hills, banking, real widths and published laps. The designs follow so that the decision can be taken again.

### Wear: only with a race of 20 laps or more

State per wheel `wear` w, 0 new to 1 used up:

```
P      = |F_x (omega R - V_x)| + |F_y V_y|         sliding power; tyre.rs already computes its own version of it
dw/dt  = wear_rate · P / E_life
mu     = mu · (1 - 0.085 w)
```

- The law, wear proportional to friction work, is Archard's. West's thesis uses 0.09 mm/s · (Q / 150 kW)^1.6 for Formula One, plus graining and blistering around 100 °C; that is not GT3 data.
- `E_life` = 20 laps times the sliding energy per lap of the hardest-worked tyre, integrated from LAP-3. 20 laps are 80 km, the usable range the thesis cites.
- 0.085: the winner of the 2025 race needed 85.1 s a lap on average, assuming 30 s for the stop, against his best of 83.9 s. Doubled for the end of a 21-lap stint that is 2.4 s; 1 % of grip is worth 0.28 s. Traffic is in that number, so it is an upper bound.

Per lap that is at most 0.1 s, less than a fifth of the difference between the two reference laps. The firmware learns nothing new: `grip` already sweeps 0.6 to 1. With `tyre_wear = 0` at the start and `wear_rate = 0` the code multiplies by exactly 1.0 and adds exactly 0.0, so the arithmetic is unchanged.

### Camber: not without tyre data

```
gamma  = static camber + roll · (1 - camber gain) + banking seen by the wheel
mu_y   = mu_y0 (1 - c_y (|gamma| - gamma_best)²)      mu_x = mu_x0 (1 - c_x gamma²)
F_y   += C_gamma · F_z · gamma                         camber thrust
```

The only figure found, best grip at -3.6°, is a [forum post about simulators](https://www.overtake.gg/threads/optimum-tyre-camber.142238/). The friction numbers of `params.rs` describe the finished car, camber included. Adding camber would mean lowering them by an invented amount to get the same car back. Nothing to see for the player, nothing to sense for the firmware.

### Aligning torque: no effect on the car, a possible effect on the hands

Brush tyre with parabolic pressure, s = sliding share, 0 to 1 (our `sat`, limited to 1), half contact length a = F_z / (2 p w) with p = 190 kPa and w = 0.30 m (**assumption**):

```
F_y = mu F_z (1 - (1 - s)³)      M_z = -mu F_z a s (1 - s)³      trail = M_z / F_y, a / 3 at s = 0
```

(derived from the brush model; a [calculator page](https://skill-lync.com/tools/tyre-model-calculator) confirms a / 3.)

The moment peaks at s = 0.25 with 0.105 mu F_z a: 77 N m on an outside front tyre at 7000 N, about 110 N m for the axle, against roughly 19,750 N m from the front axle's side force. That is 0.5 %, so it stays out of `body.rs`.

What drivers use is the steering going light before the front tyres let go. If someone with a gamepad asks for it, `driving.ts` can compute it from the existing channels `sat_fl`, `sat_fr`, `fz_fl`, `fz_fr` and play it with `vibrationActuator`: strength = clamp((load-weighted sat - 0.8) / 0.4, 0, 1), about 20 lines, no change to the rig. Keyboard players already hear the tyres.

## 9. Order, and a second version

RC-2 is committed on its own, before any circuit data exists. RC-3a, fetching and checking the data, decides whether this milestone happens at all.

A second version could add: woods, buildings and gravel from OpenStreetMap; widths measured from aerial photographs; a wet lap; Zandvoort; a line of least time, which would close part of the driver's 5 %; the longest wheel lock during LAP-3 judged against the 100 ms of the braking scenarios.

## Sources: what the design rests on

- The rig chooses the circuit with `if params.venue == 0.0`, anything else is the pad, so a value of 2 is free and needs no new parameter. [crates/rig/src/world.rs:108-116, crates/rig/src/tables.rs:39]
- The run fingerprint hashes every channel of every tick, so merely adding a channel changes every fingerprint even if the arithmetic does not move. [src/host/sim.ts, Sim.step and Sim.fingerprint (line 151)]
- The present circuit is a list of pieces with linearly changing curvature integrated by `draw`; a surveyed circuit stored as curvature every 10 m is the same kind of list. [crates/track/src/circuit.rs, plan() and draw()]
- LAP-1 drives the present circuit in 1.0498 times the ideal lap: 83.66 s against 79.69 s. LAP-2 needs 1.0483. [reports/sil.json, LAP-1 and LAP-2; docs/SPEC.md section 3 engine table]
- No published tyre data stands behind the car: the parameters are 'representative of the GT3 class, not measurements of one car'. [crates/vehicle/src/params.rs:7, docs/SPEC.md sections 3 and 10]
- The firmware clamps the learnt accelerometer offset at 1.5 m/s², 'bias plus a 15 % gradient', so an 11 % hill fits. [crates/ecu/src/cal.rs:123-124]
- The road mesh reaches 32 m to either side of the centreline, so two sections need 64 m between them. In the Brands Hatch outline the nearest unrelated sections are 69.8 m apart. [src/ui/scene/ground.ts:33; my calculation from the TUMFTM outline]
- The map, the charts and the timing tower receive one track or one list of corners when the page starts and never change it. [src/ui/main.ts:40-51, src/ui/overlay.ts RoadMap, src/ui/charts.ts:116, src/ui/tower.ts:32]
- The stage keeps venues by name and calls every circuit 'circuit', so a second one would show the first one's scenery. [src/ui/stage.ts:74-75]
- A Perl port of racing_line and fastest gives 79.70 s dry and 96.63 s wet on the present circuit against the project's 79.69 and 96.58, so its Brands Hatch numbers are usable estimates. [My calculation, checked against reports/sil.json and docs/SPEC.md section 3]
- With the present car, no hills and no banking, the same port gives 83.29 s at Brands Hatch with kerbs everywhere, 84.17 s without kerbs, 83.73 s with a guessed hill profile, and about 236 km/h before Paddock Hill Bend. [My calculation from the TUMFTM outline read at 10 to 40 m spacing]
- Official sheets, conditions 'Dry', Brands Hatch 3916 m, 9 turns: qualifying 1 on 13 May 2023 led by Marciello, Mercedes-AMG GT3, 1:22.258; Porsche 911 GT3 R (992) no. 54 1:23.168. [https://www.gt-world-challenge-europe.com/images/News%202023/Q1.pdf]
- Qualifying 2 on 13 May 2023, 'Dry': no. 27 Audi R8 LMS evo II GT3, Christopher Mies, 1:21.716, the fastest dry GT3 lap found. [https://www.gt-world-challenge-europe.com/images/News%202023/Q2.pdf]
- Qualifying 2 on 3 May 2025, 'Dry': Maro Engel, Mercedes-AMG GT3 EVO, 1:23.240; Porsche 911 GT3 R (992) no. 96 1:23.635. [https://www.gt-world-challenge-europe.com/images/News%202025/PDFs/Q2%20BH.pdf]
- Race 1 on 4 May 2025, 'Dry': fastest lap Jordan Pepper, Lamborghini, 1:23.382; Porsche no. 96 best 1:24.009; winner 42 laps in 1:00:04.170. [https://www.gt-world-challenge-europe.com/images/News%202025/PDFs/R1%20FINAL.pdf]
- The 2 May 2026 poles went to a flat-six Porsche 911 GT3 R EVO at 1:22.722 (Feller) and 1:22.676 (Buus). Both official sheets say 'Dry' ([Q1](https://www.gt-world-challenge-europe.com/images/News%202026/2%20Brands%20Hatch/PDFs/Q1.pdf), [Q2](https://www.gt-world-challenge-europe.com/images/News%202026/2%20Brands%20Hatch/PDFs/Q2.pdf)); the 1:22.470 of one news page is not on them. The two reference laps stay those of the 992 before its 2026 update, but README names the two EVO laps beside them and says that they are 0.5 to 1.0 s quicker. [https://www.brandshatch.co.uk/news/2026/may/2/gt-world-challenge-qualifying-feller-and-buus-sweep-the-board-at-brands-hatch- and the official race 2 grid, https://api.gt-world-challenge-europe.com/documents/notice/10468/notice-board_document-number-217_69f7506759e7ebed52eab1af_03052026-13-40-55.pdf]
- The TUMFTM database has the Brands Hatch centreline (from OpenStreetMap, smoothed) and widths (from satellite images), 5 m apart, no heights, licence LGPL-3.0. It also has Hockenheim, Silverstone, Spielberg and Zandvoort. [https://github.com/TUMFTM/racetrack-database]
- The 1 m lidar terrain model covers about 99 % of England under the Open Government Licence v3.0, ±15 cm RMSE, EPSG:27700, and its web service delivers GeoTIFF. A second catalogue page showed 'No Licence Provided', so the licence line must be read once more at download. [https://environment.data.gov.uk/dataset/13787b9a-26a4-4775-8523-806d13af58fc and its WCS GetCapabilities]
- OpenStreetMap data and databases derived from it stay under ODbL 1.0 when published, with attribution; independent data collected beside it does not. Our table is not such a collection: geometry, heights and widths are merged row by row, so all of it falls under the ODbL's rules (4.4), and a copy of the table has to be offered with anything published from it (4.6). [https://osmfoundation.org/wiki/Licence_and_Legal_FAQ]
- Two sim-racing databases give 35 m and 121 ft (37 m) of height difference for the lap, without a source ([dg-edge](https://www.dg-edge.com/database/tracks/brands-hatch-grand-prix-circuit/338), lapmeta.com). If the terrain data covers the lap without gaps and falls outside 32 to 42 m, the terrain data is right and this limit is wrong: say so and correct it. One website gives 140 m at the entry of Paddock Hill Bend, 129 m at its exit, 141 m at Druids, -8 % down and +11 % up. The present circuit's test allows under 7 %. [https://oversteer48.com/paddock-hill-bend/, https://en.wikipedia.org/wiki/Brands_Hatch, crates/track/src/tests.rs elevation_and_width_are_as_specified]
- A thesis on Formula One tyre management models wear as a power law of frictional power plus graining and blistering terms, and cites about 80 km of usable range for a racing tyre. [W. J. West, University of Pretoria, sections 3.4.4 and 3.4.5.2, table B.4, https://repository.up.ac.za/server/api/core/bitstreams/a7a65545-997f-4a9b-8553-d6012f05ab60/content]
