// What the page says for the codes and flags of the firmware.

import type { Sim } from "../host/sim.ts";
import { MESSAGE, TROUBLE } from "../host/names.gen.ts";

export type MessageName = keyof typeof MESSAGE;

export const MESSAGE_WORDS: Readonly<Record<MessageName, string>> = {
  WheelSpeeds: "Wheel speeds",
  Imu: "Motion sensor",
  Driver: "Pedals and steering",
  Powertrain: "Engine and gearbox",
  Dash: "Dash dials",
  EngineCoding: "Engine coding",
  TorqueCmd: "Engine command",
  BrakeCmd: "Brake command",
  Status: "ECU status",
};

const TROUBLE_WORDS: Readonly<Record<(typeof TROUBLE)[number], string>> = {
  WHEEL_FL: "Front left wheel sensor is wrong",
  WHEEL_FR: "Front right wheel sensor is wrong",
  WHEEL_RL: "Rear left wheel sensor is wrong",
  WHEEL_RR: "Rear right wheel sensor is wrong",
  LOST_WHEEL_SPEEDS: "No wheel speeds",
  LOST_IMU: "No motion sensor",
  LOST_DRIVER: "No pedals and steering",
  LOST_POWERTRAIN: "No engine and gearbox data",
  LOST_DASH: "No dash dials",
  PEDAL_MISMATCH: "The two pedal sensors disagree",
  DOWNSHIFT_REFUSED: "Downshift refused, it would over-rev the engine",
  THROTTLE_STUCK: "Throttle is open further than asked",
  WRONG_ENGINE: "The engine is not the one the ECU was told about",
  MISFIRE: "One cylinder does not fire",
  CLUTCH_SLIPS: "The clutch slips",
};

/** `bits` = the channel `ecu_dtc`, now or at an earlier moment. */
export const troubles = (bits: number) =>
  TROUBLE.filter((_, bit) => (bits >> bit) & 1).map((code) => TROUBLE_WORDS[code]);

const WHEELS = ["fl", "fr", "rl", "rr"] as const;
/** Below 15 km/h a locked wheel does no harm. */
const LOCK_MATTERS = 15 / 3.6;
/** Twice the slip of peak grip. */
const SPINNING = 0.24;

/** Reported by the firmware once the clutch bites; before that launch control is only armed. */
const LAUNCHING = 2;

/** Beyond this angle between nose and direction of travel no steering brings the car back, rad. */
const SPUN = 0.7;

export const isOffRoad = (sim: Sim) => WHEELS.every((wheel) => sim.get(`surface_${wheel}`) >= 2);

const isLocked = (sim: Sim, wheels: readonly (typeof WHEELS)[number][]) =>
  sim.get("speed") > LOCK_MATTERS && wheels.some((wheel) => sim.get(`slip_${wheel}`) < -0.9);

export const anyWheelLocked = (sim: Sim) => isLocked(sim, WHEELS);

/** The most important thing happening to a car, or null. */
export function headline(sim: Sim): string | null {
  if (isOffRoad(sim)) return "Off the road";
  if (Math.abs(sim.get("beta")) > SPUN && sim.get("speed") > 2) return "Spinning round";
  if (isLocked(sim, ["fl", "fr"])) return "Wheels locked, cannot steer";
  if (isLocked(sim, ["rl", "rr"])) return "Rear wheels locked";
  if (Math.max(sim.get("slip_rl"), sim.get("slip_rr")) > SPINNING) return "Wheels spinning";
  if (sim.crash !== null) return "Firmware crashed";
  if (sim.get("ecu_mode") === 2) return "Limp mode";
  if (sim.get("ecu_mode") === 1) return "Working around a fault";
  if (sim.get("ecu_abs") > 0) return "ABS working";
  // Launch control trims wheelspin with the same ignition cut, unless traction control is off: then it only works the clutch.
  if (sim.get("ecu_launch") === LAUNCHING && sim.get("ecu_tc_cut") > 0) return "Launch control";
  if (sim.get("ecu_tc_cut") > 0.1) return "Traction control working";
  return null;
}

export function modeWords(sim: Sim): string {
  if (sim.crash !== null) return "Crashed. The car falls back to plain brakes and a closed throttle";
  if (sim.get("ecu_alive") === 0) return "Silent. The car falls back to plain brakes and a closed throttle";
  return ["Normal", "Degraded, working around a fault", "Limp, no engine power"][sim.get("ecu_mode")];
}
