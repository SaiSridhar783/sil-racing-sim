// Turns a keyboard or gamepad into the driver inputs of one car.

import type { Sim } from "../host/sim.ts";
import { stepped } from "../host/tape.ts";

type Car = Pick<Sim, "get" | "set">;
type Control = "left" | "right" | "throttle" | "brake" | "up" | "down" | "recover";

/** By position on the keyboard, so WASD stays a cluster on every layout. */
const KEYS: Readonly<Record<string, Control>> = {
  ArrowLeft: "left", ArrowRight: "right", ArrowUp: "throttle", ArrowDown: "brake",
  KeyA: "left", KeyD: "right", KeyW: "throttle", KeyS: "brake",
  KeyQ: "down", KeyE: "up", KeyR: "recover",
};
/** Where arrows and letters already mean something else. */
const TYPING = "input:not([type=checkbox]), textarea, select, [contenteditable]";

/** The W3C standard gamepad: triggers for the pedals, shoulder buttons for the paddles. */
const PAD = { down: 4, up: 5, brake: 6, throttle: 7, recover: 3 } as const;

const FULL_LOCK = 0.42;
/** Centre of gravity to front axle, m. */
const FRONT_AXLE = 1.463;
/** Opposite lock, tuned until a player with two arrow keys keeps the real car on the road. */
const CATCH = {
  /** Sideways angle of the front axle at which the hands begin to work, rad. */
  from: 0.03,
  gain: 2,
  /** They act on the angle expected this many seconds ahead, or they would be too late. */
  ahead: 0.2,
};
const THROTTLE_S = 0.1;
const BRAKE_S = 0.12;

const clamp = (x: number, low: number, high: number) => Math.min(high, Math.max(low, x));
const approach = (from: number, to: number, step: number) => from + clamp(to - from, -step, step);

/** Largest road-wheel angle worth asking for: beyond it the front tyres only slide. */
const steeringLimit = (speed: number) => Math.min(FULL_LOCK, 0.045 + 39.7 / speed ** 2);

const standardPad = () => navigator.getGamepads?.().find((pad) => pad?.mapping === "standard");

export class Driving {
  /** True from the first touch of a driving control until `release`. */
  engaged = false;
  /** Set while a panel is being read, whose reader scrolls it with the arrow keys. */
  asleep = false;

  private readonly held = new Set<string>();
  /** Pressed since the last frame, so that a tap shorter than a frame still counts. */
  private readonly tapped = new Set<string>();
  private padInUse = false;
  private padTouched = false;
  /** False until the player has taken the pedals and wheel over at the driver model's positions. */
  private inHand = false;
  private manual = false;
  private turn = 0;
  private throttle = 0;
  private brake = 0;

  constructor(page: EventTarget = window) {
    page.addEventListener("keydown", (event) => this.press(event as KeyboardEvent));
    page.addEventListener("keyup", (event) => this.held.delete((event as KeyboardEvent).code));
    // The key-up of a key held now will go to another window.
    page.addEventListener("blur", () => this.letGo());
  }

  /** Once per frame, before stepping. Does nothing until engaged. */
  apply(car: Car, dt: number): void {
    const pad = standardPad();
    if (!this.asleep) this.watch(pad);
    if (!this.engaged) return;
    if (!this.inHand) this.takeOver(car);

    if (pad && this.padInUse) this.usePad(pad);
    else this.useKeys(car.get("speed"), dt);
    const pressed = (control: "up" | "down" | "recover") =>
      this.pressed(control) || (pad?.buttons[PAD[control]].pressed ?? false);
    this.manual ||= pressed("up") || pressed("down");

    // The car gets the values a recording can hold; rounding only in the recording would give another lap.
    car.set("in_steer", stepped(this.steer(car)));
    car.set("in_throttle", stepped(this.throttle));
    car.set("in_brake", stepped(this.brake));
    if (this.manual) {
      car.set("in_up", Number(pressed("up")));
      car.set("in_down", Number(pressed("down")));
    }
    car.set("in_recover", Number(pressed("recover")));
    this.tapped.clear();
  }

  /** Hands the car back to the driver model. */
  release(car: Car): void {
    for (const input of ["in_steer", "in_throttle", "in_brake", "in_up", "in_down"] as const) car.set(input, NaN);
    car.set("in_recover", 0);
    this.engaged = this.inHand = this.manual = this.padInUse = false;
    this.letGo();
  }

  private press(event: KeyboardEvent): void {
    const control = KEYS[event.code];
    if (!control || this.asleep || event.ctrlKey || event.altKey || event.metaKey) return;
    if ((event.target as Partial<Element> | null)?.closest?.(TYPING)) return;
    if (control === "recover" && !this.engaged) return;
    event.preventDefault(); // Arrows would scroll the page.
    // A repeat of a key that is not held began in a text field or before the window lost focus.
    if (event.repeat) return;
    this.held.add(event.code);
    this.tapped.add(event.code);
    this.engaged = true;
    this.padInUse = false;
  }

  private letGo(): void {
    this.held.clear();
    this.tapped.clear();
  }

  private pressed(control: Control): boolean {
    for (const code in KEYS) {
      if (KEYS[code] === control && (this.held.has(code) || this.tapped.has(code))) return true;
    }
    return false;
  }

  /** The device touched last drives. A pad still held at `release` must be let go before it can take over again. */
  private watch(pad: Gamepad | null | undefined): void {
    const touched = !!pad && (Math.abs(pad.axes[0]) > 0.3 || Object.values(PAD).some((button) => pad.buttons[button].value > 0.3));
    if (touched && (this.engaged || !this.padTouched)) this.engaged = this.padInUse = true;
    this.padTouched = touched;
  }

  private takeOver(car: Car): void {
    this.turn = clamp(car.get("steer") / steeringLimit(car.get("speed")), -1, 1);
    this.throttle = car.get("throttle");
    this.brake = car.get("brake");
    this.inHand = true;
  }

  private usePad(pad: Gamepad): void {
    this.turn = -pad.axes[0] * Math.abs(pad.axes[0]);
    this.throttle = pad.buttons[PAD.throttle].value;
    this.brake = pad.buttons[PAD.brake].value;
  }

  private useKeys(speed: number, dt: number): void {
    const key = Number(this.pressed("left")) - Number(this.pressed("right"));
    const returning = key === 0 || key * this.turn < 0;
    const rate = returning ? 7 : 3.5 * (1 - 0.5 * clamp((speed - 20) / 50, 0, 1));
    this.turn = approach(this.turn, key, rate * dt);
    this.throttle = approach(this.throttle, Number(this.pressed("throttle")), dt / THROTTLE_S);
    this.brake = approach(this.brake, Number(this.pressed("brake")), dt / BRAKE_S);
  }

  /** The turn asked for, plus the opposite lock a driver's hands apply on their own when the front axle drifts. */
  private steer(car: Car): number {
    const speed = car.get("speed");
    const drift = speed > 3 ? this.driftAhead(car, speed) : 0;
    const opposite = Math.sign(drift) * CATCH.gain * Math.max(0, Math.abs(drift) - CATCH.from);
    return clamp((this.turn * steeringLimit(speed) + opposite) / FULL_LOCK, -1, 1);
  }

  private driftAhead(car: Car, speed: number): number {
    const turning = car.get("yaw_rate");
    const now = Math.atan2(car.get("vy") + FRONT_AXLE * turning, car.get("vx"));
    return now + CATCH.ahead * (car.get("ay") / speed - turning);
  }
}
