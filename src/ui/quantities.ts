// What the telemetry charts can show besides speed and time gap.

import { degrees, WHEELS, type Wheel } from "../bench/measures.ts";
import type { Channel } from "../host/names.gen.ts";
import { WHERE } from "./teardown/unit.ts";

export interface Scale {
  low: number;
  high: number;
  step: number;
}

export interface Plot {
  title: string;
  of(get: (channel: Channel) => number): number;
  /** On the road. On the pad every plot fits its scale to the data. */
  scale: Scale;
  /** Smallest range on the pad. */
  least: number;
}

export interface Quantity {
  name: string;
  /** What a healthy car looks like here. */
  advice: string;
  /** Four for the wheels, or two. Speed and gap have none: a time gap needs both cars. */
  plots: readonly Plot[];
  /** Every pixel shows the lowest value of its stretch, or a short release by the ABS would show or vanish by chance. */
  lowest?: true;
}

type PerWheel = "bar" | "disc_temp" | "tyre_temp" | "travel" | "slip" | "fz";

const capitalised = (text: string) => text[0].toUpperCase() + text.slice(1);
const wheels = (channel: PerWheel, factor: number, low: number, high: number, step: number, least: number): Plot[] =>
  WHEELS.map((wheel) => ({ title: capitalised(WHERE[wheel]), of: (get) => get(`${channel}_${wheel}`) * factor, scale: { low, high, step }, least }));
/** How much more the left spring of an axle is pressed in than the right one. */
const lean = (title: string, left: Wheel, right: Wheel): Plot => ({
  title, of: (get) => (get(`travel_${left}`) - get(`travel_${right}`)) * 1000, scale: { low: -40, high: 40, step: 20 }, least: 20,
});
/** Clipped in bends on purpose: what counts is where the lines lie on a straight. */
const angle = (title: string, channel: "steer" | "beta"): Plot => ({
  title, of: (get) => degrees(get(channel)), scale: { low: -1, high: 1, step: 0.5 }, least: 1,
});

export const QUANTITIES = {
  speed: { name: "Speed and time gap", advice: "Left: speed. Right: how many seconds car B is behind car A.", plots: [] },
  brakePressure: {
    name: "Brake pressure, bar", lowest: true, plots: wheels("bar", 1, 0, 120, 40, 40),
    advice: "Left and right should rise together. ABS lets one go for a moment when its wheel is about to lock.",
  },
  discTemperature: {
    name: "Brake disc temperature, °C", plots: wheels("disc_temp", 1, 0, 900, 300, 100),
    advice: "The two discs of an axle should be equally hot. A cold one does not brake, a hot one never lets go.",
  },
  tyreTemperature: {
    name: "Tyre temperature, °C", plots: wheels("tyre_temp", 1, 40, 140, 50, 20),
    advice: "Tyres grip best near 90 °C. One that is hotter than on the healthy car slides, or has too little air.",
  },
  travel: {
    name: "Suspension travel, mm", plots: wheels("travel", 1000, -20, 40, 20, 5),
    advice: "How far each spring is pressed in. Above 0 the wheel goes up into the car.",
  },
  lean: {
    name: "Body lean, mm", plots: [lean("Front axle", "fl", "fr"), lean("Rear axle", "rl", "rr")],
    advice: "How much more the left spring is pressed in than the right one.",
  },
  slip: {
    name: "Tyre slip, %", plots: wheels("slip", 100, -30, 30, 30, 20),
    advice: "Below 0 the wheel is braked, above 0 it is driven. ABS and traction control hold it near 13 %. A wheel at -100 % is locked.",
  },
  load: {
    name: "Load on the wheels, kN", plots: wheels("fz", 0.001, 0, 9, 3, 2),
    advice: "How hard the road pushes back at each wheel. It grows with speed, because the wings push down.",
  },
  engine: {
    name: "Engine",
    plots: [
      { title: "Engine speed, 1000 rpm", of: (get) => get("rpm") / 1000, scale: { low: 0, high: 9, step: 3 }, least: 3 },
      { title: "Engine torque, N m", of: (get) => get("engine_torque"), scale: { low: -200, high: 600, step: 200 }, least: 200 },
    ],
    advice: "How fast the engine turns, and how hard it pulls. Compare at the same place on the road.",
  },
  steering: {
    name: "Steering on the straight, degrees", plots: [angle("Front wheels turned", "steer"), angle("Car drifts sideways", "beta")],
    advice: "Look at the straights. A healthy car holds the wheel at 0 and does not drift sideways.",
  },
} satisfies Record<string, Quantity>;

export type QuantityName = keyof typeof QUANTITIES;

/** Every channel that a plot reads. */
export const LOGGED: readonly Channel[] = [...new Set(Object.values(QUANTITIES as Record<string, Quantity>).flatMap(({ plots }) =>
  plots.flatMap(({ of }) => {
    const read: Channel[] = [];
    of((channel) => (read.push(channel), 0));
    return read;
  })))];

/** A round scale around these values, at least this wide. */
export function fitted(low: number, high: number, least: number): Scale {
  const spare = Math.max(0, least - (high - low)) / 2;
  const [from, to] = [low - spare, high + spare];
  const step = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500].find((size) => (to - from) / size <= 3) ?? 1000;
  return { low: Math.floor(from / step) * step, high: Math.ceil(to / step) * step, step };
}
