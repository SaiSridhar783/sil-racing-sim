// Break: faults for car B, and what its ECU makes of them.

import type { BusFault } from "../host/bus.ts";
import { MESSAGE, type Param } from "../host/names.gen.ts";
import type { Sim } from "../host/sim.ts";
import { choice, make, write } from "./dom.ts";
import { EcuReport } from "./ecu-report.ts";
import { MESSAGE_WORDS, type MessageName } from "./words.ts";

interface Fault {
  name: string;
  /** The words in the drop-down. The first one is the healthy state. */
  states: readonly string[];
  /** What to expect, for each broken state. */
  expect: readonly string[];
  param?: { name: Param; values: readonly number[] };
  bus?: (state: number) => BusFault;
}

const BY_NEIGHBOUR = "The ECU ignores this sensor and brakes the wheel by what the other one on the axle does. Two bad sensors switch ABS off.";
const wheelSensor = (name: string, wheel: "fl" | "fr" | "rl" | "rr"): Fault => ({
  name,
  states: ["Works", "Dead", "Stuck", "Erratic"],
  expect: ["Reads zero. " + BY_NEIGHBOUR, "Repeats its last reading. " + BY_NEIGHBOUR, "Reads nonsense. " + BY_NEIGHBOUR],
  param: { name: `fault_wss_${wheel}`, values: [0, 1, 2, 3] },
});

const cable = (message: MessageName, unplugged: string): Fault => ({
  name: MESSAGE_WORDS[message],
  states: ["Works", "Unplugged", "1 in 5 damaged", "Repeating"],
  expect: [
    unplugged,
    "Damaged messages fail their checksum and are thrown away. The next good one is a few milliseconds behind.",
    `The old message comes again and again. Its counter stands still, so it is treated as unplugged. ${unplugged}`,
  ],
  bus: (state) => {
    const id = MESSAGE[message];
    return state === 1 ? { kind: "drop", id, rate: 1 } : state === 2 ? { kind: "corrupt", id, rate: 0.2 } : { kind: "freeze", id };
  },
});

const FAULTS: readonly { title: string; faults: readonly Fault[] }[] = [
  {
    title: "Wheel-speed sensors",
    faults: [
      wheelSensor("Front left", "fl"), wheelSensor("Front right", "fr"),
      wheelSensor("Rear left", "rl"), wheelSensor("Rear right", "rr"),
    ],
  },
  {
    title: "Pedal, throttle, motion sensor",
    faults: [
      {
        name: "Second pedal sensor", states: ["Works", "Stuck"], param: { name: "fault_pedal_b", values: [0, 1] },
        expect: ["As soon as the two pedal sensors disagree, the engine gives no power until both read zero."],
      },
      {
        name: "Throttle", states: ["Works", "Jammed"], param: { name: "fault_plate", values: [0, 1] },
        expect: ["When the driver lifts and the throttle stays open, the ECU cuts the ignition."],
      },
      {
        name: "Accelerometer", states: ["Works", "Reads too high"], param: { name: "fault_ax_bias", values: [0, 0.5] },
        expect: ["The ECU compares it with the wheels while driving and learns to subtract the error."],
      },
    ],
  },
  {
    title: "Messages on the CAN bus",
    faults: [
      cable("WheelSpeeds", "No ABS and no traction control: plain brakes, and the wheels can lock."),
      cable("Imu", "The ECU works out from brake pressure how fast the car is slowing."),
      cable("Driver", "No engine power. ABS stays on."),
      cable("Powertrain", "No gear changes and at most half throttle."),
      cable("Dash", "The last dial settings stay in force."),
      cable("TorqueCmd", "The throttle springs shut and the gearbox stays in gear."),
      cable("BrakeCmd", "The ABS valves open: plain brakes, and the wheels can lock."),
      {
        name: "All messages", states: ["On time", "5 ms late", "20 ms late"],
        expect: ["Everything the ECU knows is 5 ms old.", "Everything the ECU knows is 20 ms old, too old for ABS to follow a wheel."],
        bus: (state) => ({ kind: "delay", ms: [0, 5, 20][state] }),
      },
    ],
  },
];

export class BreakSheet {
  readonly element = make("div");
  private readonly rows = FAULTS.flatMap(({ faults }) => faults).map((fault) => this.row(fault));
  private readonly report = new EcuReport("What the ECU of car B says");

  /** `sim` = the car being broken; it changes when its firmware is replaced. */
  constructor(private readonly sim: () => Sim) {
    const reboot = make("button", { type: "button", onclick: () => this.sim().rebootEcu(100) }, "Switch the ECU off and on");
    const repair = make("button", { type: "button", onclick: () => this.repair() }, "Fix everything");
    let next = 0;
    this.element.append(
      make("p", {}, "Break something on the orange car. The blue car has the same firmware and stays healthy."),
      make("div", { className: "buttons" }, repair, reboot),
      this.report.element,
      ...FAULTS.map(({ title, faults }) =>
        make("section", {}, make("h3", {}, title), ...faults.map(() => this.rows[next++].element))),
      make("section", {}, make("h3", {}, "Live messages"), this.report.trace.element),
    );
  }

  /** Puts the chosen faults into the car. Needed again after every restart, which repairs it. */
  apply(): void {
    const sim = this.sim();
    const faults: BusFault[] = [];
    for (const { fault, select } of this.rows) {
      const state = select.selectedIndex;
      if (fault.param) sim.set(fault.param.name, fault.param.values[state]);
      if (fault.bus && state > 0) faults.push(fault.bus(state));
    }
    sim.bus.faults = faults;
  }

  /** Every frame, because the bus only remembers the last 48 messages. */
  listen(): void {
    this.report.listen(this.sim());
  }

  refresh(): void {
    this.report.refresh(this.sim());
  }

  private repair(): void {
    for (const row of this.rows) {
      row.select.selectedIndex = 0;
      row.explain();
    }
    this.apply();
  }

  private row(fault: Fault) {
    const expect = make("small");
    const { select, row } = choice(fault.name, Object.fromEntries(fault.states.map((state, i) => [`${i}`, state])), () => {
      explain();
      this.apply();
    });
    const explain = () => {
      write(expect, fault.expect[select.selectedIndex - 1] ?? "");
      element.classList.toggle("broken", select.selectedIndex > 0);
    };
    const element = make("div", { className: "fault" }, row, expect);
    return { fault, select, element, explain };
  }
}
