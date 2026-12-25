// The two knobs on the steering wheel, as sliders.

import { make, write } from "./dom.ts";
import type { CarIndex, Dial, Session } from "./session.ts";

const DIALS: readonly { dial: Dial; name: string; does: string }[] = [
  { dial: "dial_tc", name: "Traction control", does: "Stops the rear wheels from spinning." },
  { dial: "dial_abs", name: "ABS", does: "Stops the wheels from locking under braking." },
];

export interface Refreshable {
  element: HTMLElement;
  refresh(): void;
}

export function dialSliders(session: Session, car: () => CarIndex): Refreshable {
  const sliders = DIALS.map(({ dial, name, does }) => {
    const input = make("input", { type: "range", min: "0", max: "11", step: "1" });
    // With the focus still on the slider, the arrow keys would turn the dial instead of driving the car.
    input.addEventListener("pointerup", () => input.blur());
    const setting = make("output");
    input.addEventListener("input", () => session.turnDial(car(), dial, input.valueAsNumber));
    const element = make("label", { className: "dial" }, make("span", {}, name), setting, input, make("small", {}, does));
    return { dial, input, setting, element };
  });
  return {
    element: make("div", { className: "dials" }, ...sliders.map(({ element }) => element)),
    refresh() {
      for (const { dial, input, setting } of sliders) {
        const value = session.dial(car(), dial);
        input.value = String(value);
        input.disabled = session.scene === "replay" || session.sealed;
        write(setting, value === 0 ? "off" : `${value} of 11`);
      }
    },
  };
}
