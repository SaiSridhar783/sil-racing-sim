// bun run mutate
//
// A bench that passes proves little until it is known to fail. This plants one known defect at a time in a copy of
// the firmware and demands that a requirement notices.

import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SCENARIOS } from "./scenarios.ts";
import { compile, copyFirmware, type Failure, firstFailure, inLanes, inWorker, type Job, LANES, ROOT } from "./variants.ts";

interface Defect {
  what: string;
  file: string;
  /** Must occur exactly once in the file. */
  original: string;
  defective: string;
  /** The scenario meant to notice, played first. If it does not, all the others get their chance. */
  suspect: string;
  /** Kept as builds/defects/<keep>.wasm, to race against the release build. */
  keep?: string;
}

const DEFECTS: readonly Defect[] = [
  {
    what: "ABS starts from the limit of its last activation",
    file: "ecu/src/abs.rs",
    original: `self.active = allowed && limit_bar < line_bar - cal::ABS_ACTIVE_MARGIN_BAR;
        self.limit_bar = if self.active { limit_bar } else { line_bar };`,
    defective: `if allowed && limit_bar < line_bar - cal::ABS_ACTIVE_MARGIN_BAR {
            self.active = true;
            self.limit_bar = limit_bar;
        }`,
    suspect: "ABS-1",
  },
  {
    what: "front left and right brake outputs swapped",
    file: "ecu/src/abs.rs",
    original: `cmd.limit_bar[i] = channel.limit_bar;
            cmd.active |= u8::from(channel.active) << i;`,
    defective: `let output = [1, 0, 2, 3][i];
            cmd.limit_bar[output] = channel.limit_bar;
            cmd.active |= u8::from(channel.active) << output;`,
    suspect: "ABS-3",
    keep: "abs-left-right-swapped",
  },
  {
    what: "learnt accelerometer offset never subtracted",
    file: "ecu/src/vref.rs",
    original: "|ax| ax - self.offset)",
    defective: "|ax| ax)",
    suspect: "REF-1",
  },
  {
    what: "yaw-rate correction with the wrong sign",
    file: "ecu/src/wheels.rs",
    original: "yaw_rate,\n            sin_steer:",
    defective: "yaw_rate: -yaw_rate,\n            sin_steer:",
    suspect: "REF-1",
  },
  {
    what: "traction control slip error with the wrong sign",
    file: "ecu/src/traction.rs",
    original: "rolling + allowed - wheels.speed[rear + 2]",
    defective: "wheels.speed[rear + 2] - rolling - allowed",
    suspect: "TRC-2",
    keep: "traction-sign-flipped",
  },
  {
    what: "dial table reversed",
    file: "ecu/src/cal.rs",
    original: "0.1975 - 0.0125 * f32::from(dial.min(11))",
    defective: "0.0475 + 0.0125 * f32::from(dial.min(11))",
    suspect: "DIAL-1",
  },
  {
    what: "paddle level taken for a pull",
    file: "ecu/src/gears.rs",
    original: "let up_pull = up && !self.up_was_pulled;",
    defective: "let up_pull = up;",
    suspect: "SHF-1",
  },
  {
    what: "no blip on a downshift",
    file: "ecu/src/gears.rs",
    original: "Phase::FillingForBlip { .. } | Phase::Down => 1.0,",
    defective: "Phase::FillingForBlip { .. } | Phase::Down => pedal,",
    suspect: "SHF-1",
  },
  {
    what: "downshift refusal computed with the present gear",
    file: "ecu/src/gears.rs",
    original: "let by_road = engine.matching_rpm(speed, lower);",
    defective: "let by_road = engine.matching_rpm(speed, self.target);",
    suspect: "REV-1",
  },
  {
    what: "CRC result ignored",
    file: "bus/src/lib.rs",
    original: " && (frame.data >> 56) as u8 == crc8(body, frame.id);",
    defective: ";",
    suspect: "COM-1",
    keep: "crc-ignored",
  },
  {
    what: "alive counter ignored",
    file: "ecu/src/comms.rs",
    original: "if self.counter == Some(counter) {",
    defective: "if false {",
    suspect: "COM-3",
  },
  {
    what: "timeouts in ms counted in 5 ms ticks",
    file: "ecu/src/lib.rs",
    original: "self.rx.supervise();",
    defective: "if self.phase.is_multiple_of(cal::MEDIUM_MS) { self.rx.supervise(); }",
    suspect: "COM-2",
  },
  {
    what: "lost Driver frame read as 0 bar",
    file: "ecu/src/signals.rs",
    original: "driver.brake_bar = cal::FULL_PEDAL_BAR;",
    defective: "driver.brake_bar = 0.0;",
    suspect: "COM-2",
  },
  {
    what: "last acceleration reused after losing the IMU",
    file: "ecu/src/vref.rs",
    original: "s.measured_ax.map_or(s.assumed_ax,",
    defective: "s.measured_ax.map_or(self.acceleration,",
    suspect: "COM-4",
  },
  {
    what: "pedal difference without its absolute value",
    file: "ecu/src/diagnosis.rs",
    original: "(driver.pedal_a - driver.pedal_b).abs()",
    defective: "(driver.pedal_a - driver.pedal_b)",
    suspect: "PED-1",
  },
  {
    what: "blind front wheel follows the rear axle",
    file: "ecu/src/abs.rs",
    original: "self.channels[wheel ^ 1].caliper_bar",
    defective: "self.channels[wheel ^ 2].caliper_bar",
    suspect: "WSS-1",
  },
  {
    what: "blind rear wheel takes all that the healthy one stands",
    file: "ecu/src/abs.rs",
    original: ".clamp(cal::BLIND_REAR_LEAST, cal::BLIND_SHARE)",
    defective: ".clamp(1.0, 1.0)",
    suspect: "WSS-1",
  },
  {
    what: "wheel held by 150 N m counts as rolling",
    file: "ecu/src/cal.rs",
    original: "ROLLING_TORQUE_NM: f32 = 40.0;",
    defective: "ROLLING_TORQUE_NM: f32 = 150.0;",
    suspect: "ABS-3",
  },
  {
    what: "valves close 120 ms after a restart, turning wheels or not",
    file: "ecu/src/lib.rs",
    original: "if self.wheels.any_locked() {",
    defective: "if false {",
    suspect: "PWR-1",
  },
  {
    what: "power-on reset leaves the state as it was",
    file: "ecu-wasm/src/lib.rs",
    original: "*ecu() = Ecu::new();",
    defective: "",
    suspect: "DET-1",
  },
  {
    what: "first gear commanded before the gearbox is heard",
    file: "ecu/src/gears.rs",
    original: "(self.target > 0).then_some(self.target)",
    defective: "Some(self.target.max(1))",
    suspect: "PWR-1",
  },
  {
    what: "coded rev limit ignored",
    file: "ecu/src/coding.rs",
    original: "rev_limit: coding.rev_limit,",
    defective: "rev_limit: cal::REV_LIMIT_RPM,",
    suspect: "ENG-1",
  },
  {
    what: "coded final drive ignored",
    file: "ecu/src/coding.rs",
    original: ".map(|overall| overall * ratio)",
    defective: "",
    suspect: "ENG-2",
  },
  {
    what: "engine that turns at the wrong ratio not noticed",
    file: "ecu/src/diagnosis.rs",
    original: "self.wrong_ratio |= late && !self.ratio_proven;",
    defective: "",
    suspect: "ENG-4",
  },
  {
    what: "slipping clutch blamed on the engine",
    file: "ecu/src/diagnosis.rs",
    original: "late && !self.ratio_proven;",
    defective: "late;",
    suspect: "CLU-1",
  },
  {
    what: "misfire limit set for a six-cylinder engine",
    file: "ecu/src/cal.rs",
    original: "MISFIRE_RIPPLE_RPM: f32 = 3.0;",
    defective: "MISFIRE_RIPPLE_RPM: f32 = 20.0;",
    suspect: "MIS-1",
  },
];

async function plant({ what, file, original, defective }: Defect, workspace: string) {
  const source = await Bun.file(`${ROOT}/crates/${file}`).text();
  const matches = source.split(original).length - 1;
  if (matches !== 1) throw new Error(`"${what}": the text to replace occurs ${matches} times in ${file}`);
  await Bun.write(`${workspace}/crates/${file}`, source.replace(original, () => defective));
}

/** Writes the text instead of copying the file: a copy keeps the old date, and cargo would not rebuild. */
async function restore({ file }: Defect, workspace: string) {
  await Bun.write(`${workspace}/crates/${file}`, await Bun.file(`${ROOT}/crates/${file}`).text());
}

const describe = ({ id, check: { name, value, op, limit, unit } }: Failure) => {
  const shown = value === Infinity ? "never" : `${Number(value.toPrecision(4))} ${unit}`.trimEnd();
  return `${id}: ${name} ${shown} (${op} ${limit})`;
};

async function releasePasses(workspace: string): Promise<boolean> {
  const ecuFile = await compile(workspace);
  const failures: Failure[] = [];
  // From the back, because the long laps come last and would keep one lane busy alone.
  await inLanes(SCENARIOS.toReversed(), async ({ id }) => {
    const failure = await inWorker<Failure | null>(import.meta.path, { ecuFile, ids: [id] });
    if (failure) failures.push(failure);
  });
  console.log(failures.length === 0
    ? `The unmodified firmware passes all ${SCENARIOS.length} scenarios.\n`
    : `The unmodified firmware fails, so nothing can be learnt from defects.\n${failures.map(describe).join("\n")}`);
  return failures.length === 0;
}

/** Plants every defect in turn and returns how many nobody noticed. */
async function countSurvivors(workspaces: readonly string[]): Promise<number> {
  const width = Math.max(...DEFECTS.map((d) => d.what.length));
  let survivors = 0;
  await inLanes(DEFECTS, async (defect, lane) => {
    const workspace = workspaces[lane];
    await plant(defect, workspace);
    const ecuFile = await compile(workspace);
    if (defect.keep) await Bun.write(`${ROOT}/builds/defects/${defect.keep}.wasm`, Bun.file(ecuFile));
    const others = SCENARIOS.map((s) => s.id).filter((id) => id !== defect.suspect);
    const failure = await inWorker<Failure | null>(import.meta.path, { ecuFile, ids: [defect.suspect, ...others] });
    await restore(defect, workspace);
    if (!failure) survivors++;
    console.log(`${failure ? "caught  " : "SURVIVED"}  ${defect.what.padEnd(width)}  ${failure ? describe(failure) : ""}`);
  });
  return survivors;
}

async function main(): Promise<number> {
  const start = performance.now();
  const folder = await mkdtemp(join(tmpdir(), "sil-mutate-"));
  try {
    const workspaces = Array.from({ length: LANES }, (_, lane) => `${folder}/${lane}`);
    await Promise.all(workspaces.map(copyFirmware));
    if (!(await releasePasses(workspaces[0]))) return 1;
    const survivors = await countSurvivors(workspaces);
    const seconds = ((performance.now() - start) / 1000).toFixed(0);
    console.log(`\n${DEFECTS.length - survivors} of ${DEFECTS.length} defects caught in ${seconds} s`);
    return survivors === 0 ? 0 : 1;
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

if (Bun.isMainThread) process.exit(await main());
self.onmessage = async ({ data }: MessageEvent<Job>) => postMessage(await firstFailure(data));
