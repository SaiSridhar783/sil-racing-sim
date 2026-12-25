// Mouse, fingers and keys on the teardown picture: orbit, pan, zoom, point, choose.

import { MathUtils } from "three";
import type { Selection, View } from "./view.ts";

/** Radians per pixel, and per press of an arrow key. */
const TURN = 0.0065;
const STEP = 0.14;
/** A pointer that has gone further than this, in pixels, is dragging. */
const STILL = { mouse: 4, touch: 9, pen: 6 } as Readonly<Record<string, number>>;
/** Milliseconds between two taps that belong together. */
const DOUBLE = 380;

interface Finger {
  x: number;
  y: number;
}

export class Hands {
  private readonly fingers = new Map<number, Finger>();
  private start: Finger | null = null;
  private dragging = false;
  private lastTap = { at: 0, x: 0, y: 0 };

  constructor(
    private readonly surface: HTMLElement,
    private readonly view: View,
    private readonly tapped: (selection: Selection | null, twice: boolean) => void,
  ) {
    surface.addEventListener("pointerdown", (event) => this.down(event));
    surface.addEventListener("pointermove", (event) => this.move(event));
    surface.addEventListener("pointerup", (event) => this.up(event, true));
    surface.addEventListener("pointercancel", (event) => this.up(event, false));
    surface.addEventListener("pointerleave", () => this.fingers.size === 0 && view.pointAway());
    surface.addEventListener("contextmenu", (event) => event.preventDefault());
    surface.addEventListener("wheel", (event) => {
      event.preventDefault();
      // Lines instead of pixels in Firefox; two fingers on a touchpad arrive as a wheel with the control key.
      const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : 1) * (event.ctrlKey ? 5 : 1);
      view.zoom(Math.exp(MathUtils.clamp(pixels, -120, 120) * 0.002));
    }, { passive: false });
  }

  /** Returns whether the key meant something. */
  key(code: string): boolean {
    const { orbit } = this.view;
    const keys: Record<string, () => void> = {
      ArrowLeft: () => orbit.turn(-STEP, 0),
      ArrowRight: () => orbit.turn(STEP, 0),
      ArrowUp: () => orbit.turn(0, STEP),
      ArrowDown: () => orbit.turn(0, -STEP),
      Equal: () => orbit.zoom(0.8),
      NumpadAdd: () => orbit.zoom(0.8),
      Minus: () => orbit.zoom(1.25),
      NumpadSubtract: () => orbit.zoom(1.25),
    };
    keys[code]?.();
    return code in keys;
  }

  private at(event: PointerEvent): Finger {
    const { left, top } = this.surface.getBoundingClientRect();
    return { x: event.clientX - left, y: event.clientY - top };
  }

  private down(event: PointerEvent): void {
    this.surface.setPointerCapture(event.pointerId);
    this.fingers.set(event.pointerId, this.at(event));
    if (this.fingers.size === 1) {
      this.start = this.at(event);
      this.dragging = false;
    } else {
      this.dragging = true;
      // Two fingers draw closer what lies between them.
      const [a, b] = [...this.fingers.values()];
      void this.view.pick((a.x + b.x) / 2, (a.y + b.y) / 2);
    }
  }

  private move(event: PointerEvent): void {
    const { view, fingers, surface } = this;
    const now = this.at(event);
    const before = fingers.get(event.pointerId);
    if (!before) {
      if (event.pointerType === "mouse") view.pointAt(now.x, now.y);
      return;
    }
    if (!this.dragging) {
      if (Math.hypot(now.x - this.start!.x, now.y - this.start!.y) < (STILL[event.pointerType] ?? 6)) return;
      this.dragging = true;
      view.hover(null);
    }
    const [right, down] = [now.x - before.x, now.y - before.y];
    const other = [...fingers].find(([id]) => id !== event.pointerId)?.[1];
    if (other) {
      const spread = (finger: Finger) => Math.max(20, Math.hypot(finger.x - other.x, finger.y - other.y));
      view.zoom(spread(before) / spread(now));
      view.orbit.pan(right / 2, down / 2, surface.clientHeight);
    } else if (event.buttons & 6 || event.shiftKey) view.orbit.pan(right, down, surface.clientHeight);
    else view.orbit.turn(-right * TURN, down * TURN);
    fingers.set(event.pointerId, now);
  }

  private up(event: PointerEvent, finished: boolean): void {
    this.fingers.delete(event.pointerId);
    if (!finished || this.dragging || event.button !== 0) return;
    const { x, y } = this.at(event);
    const twice = event.timeStamp - this.lastTap.at < DOUBLE && Math.hypot(x - this.lastTap.x, y - this.lastTap.y) < 16;
    this.lastTap = { at: twice ? 0 : event.timeStamp, x, y };
    void this.view.pick(x, y).then((selection) => this.tapped(selection, twice));
  }
}
