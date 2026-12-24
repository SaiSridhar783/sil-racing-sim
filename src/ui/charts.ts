// Speed and time gap against distance, drawn on canvas because they change ten times a second.

import type { Corner } from "./circuit.ts";
import { find, make, write } from "./dom.ts";
import type { Session } from "./session.ts";

/** Metres of road shown. */
const WINDOW = 1500;
const LEFT = 40;
const RIGHT = 10;
const TOP = 8;
const BOTTOM = 18;

interface Series {
  colour: string;
  at(distance: number): number | null;
}
interface Scale {
  low: number;
  high: number;
  step: number;
}

/** One small chart. Every chart of the page shares the same stretch of road. */
class Chart {
  private readonly canvas = make("canvas");
  private readonly readout = make("span", { className: "readout" });
  private readonly pen = this.canvas.getContext("2d")!;
  /** Pixels from the left edge, or null when the pointer is elsewhere. */
  hover: number | null = null;

  constructor(title: string, legend: readonly Node[], moved: (x: number | null) => void) {
    this.canvas.setAttribute("role", "img");
    this.canvas.setAttribute("aria-label", title);
    this.canvas.addEventListener("pointermove", (event) => moved(event.offsetX));
    this.canvas.addEventListener("pointerleave", () => moved(null));
    const heading = make("figcaption", {}, make("b", {}, title), ...legend, this.readout);
    find("telemetry").append(make("figure", {}, heading, make("div", {}, this.canvas)));
  }

  draw(from: number, scale: Scale, series: readonly Series[], marks: readonly { at: number; text: string }[], readout: (distance: number) => string): void {
    const { pen, canvas } = this;
    const { clientWidth: width, clientHeight: height } = canvas;
    if (width === 0) return;
    const sharp = Math.min(devicePixelRatio, 2);
    if (canvas.width !== Math.round(width * sharp) || canvas.height !== Math.round(height * sharp)) {
      canvas.width = Math.round(width * sharp);
      canvas.height = Math.round(height * sharp);
    }
    pen.setTransform(sharp, 0, 0, sharp, 0, 0);
    pen.clearRect(0, 0, width, height);
    const x = (distance: number) => LEFT + ((distance - from) / WINDOW) * (width - LEFT - RIGHT);
    const y = (value: number) => TOP + ((scale.high - value) / (scale.high - scale.low)) * (height - TOP - BOTTOM);

    pen.font = "11px system-ui, sans-serif";
    pen.lineWidth = 1;
    pen.fillStyle = "#a7afba";
    pen.textAlign = "right";
    pen.textBaseline = "middle";
    for (let value = scale.low; value <= scale.high; value += scale.step) {
      pen.strokeStyle = value === 0 ? "#4a5260" : "#262c36";
      line(pen, LEFT, y(value), width - RIGHT, y(value));
      pen.fillText(String(value), LEFT - 6, y(value));
    }
    pen.textAlign = "center";
    pen.textBaseline = "bottom";
    for (const { at, text } of marks) {
      if (x(at) > LEFT + 10 && x(at) < width - RIGHT - 10) pen.fillText(text, x(at), height);
    }

    pen.lineWidth = 2;
    pen.lineJoin = pen.lineCap = "round";
    for (const { colour, at } of series) {
      pen.strokeStyle = colour;
      trace(pen, width - RIGHT, (pixel) => {
        const value = at(from + ((pixel - LEFT) / (width - LEFT - RIGHT)) * WINDOW);
        return value === null ? null : y(Math.min(scale.high, Math.max(scale.low, value)));
      });
    }

    const { hover } = this;
    const pointed = hover !== null && hover >= LEFT && hover <= width - RIGHT;
    if (pointed) {
      pen.strokeStyle = "#a7afba";
      pen.lineWidth = 1;
      line(pen, hover, TOP, hover, height - BOTTOM);
    }
    write(this.readout, pointed ? readout(from + ((hover - LEFT) / (width - LEFT - RIGHT)) * WINDOW) : "");
  }
}

function line(pen: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number): void {
  pen.beginPath();
  pen.moveTo(x1, y1);
  pen.lineTo(x2, y2);
  pen.stroke();
}

function trace(pen: CanvasRenderingContext2D, end: number, at: (pixel: number) => number | null): void {
  pen.beginPath();
  let drawing = false;
  for (let pixel = LEFT; pixel <= end; pixel += 2) {
    const y = at(pixel);
    if (y !== null) drawing ? pen.lineTo(pixel, y) : pen.moveTo(pixel, y);
    drawing = y !== null;
  }
  pen.stroke();
}

const key = (car: "a" | "b", text: string) => make("span", { className: `key ${car}` }, text);

export class Charts {
  private readonly speed: Chart;
  private readonly gap: Chart;

  constructor(private readonly session: Session, private readonly corners: readonly Corner[]) {
    const moved = (x: number | null) => {
      this.speed.hover = this.gap.hover = x;
    };
    this.speed = new Chart("Speed, km/h", [key("a", "Car A"), key("b", "Car B")], moved);
    this.gap = new Chart("Time gap, seconds", [make("small", {}, "above 0: car B is behind")], moved);
  }

  refresh(): void {
    const { cars } = this.session;
    const from = Math.max(cars[0].trail.from, Math.max(...cars.map(({ trail }) => trail.distance)) - WINDOW);
    const marks = this.marks(from);
    const speed = (i: number) => (distance: number) => {
      const value = cars[i]?.trail.speedAt(distance) ?? null;
      return value === null ? null : value * 3.6;
    };
    const lines = [{ colour: "#e76624", at: speed(1) }, { colour: "#338ced", at: speed(0) }];
    this.speed.draw(from, { low: 0, high: 300, step: 100 }, lines, marks, (distance) =>
      [0, 1].flatMap((i) => {
        const value = speed(i)(distance);
        return value === null ? [] : [`${"AB"[i]} ${value.toFixed(0)}`];
      }).join("  "),
    );
    const gap = (distance: number) => {
      const [a, b] = cars.map(({ trail }) => trail.timeAt(distance));
      return a == null || b == null ? null : b - a;
    };
    this.gap.draw(from, gapScale(gap, from), [{ colour: "#f2f4f7", at: gap }], marks, (distance) => {
      const value = gap(distance);
      return value === null ? "" : `${value.toFixed(2)} s`;
    });
  }

  /** Turn numbers on the circuit, metres on the pad. */
  private marks(from: number): { at: number; text: string }[] {
    const lap = this.session.cars[0].sim.track.length;
    if (lap === 0) {
      const first = Math.ceil(from / 100) * 100;
      return Array.from({ length: WINDOW / 100 }, (_, i) => first + i * 100).map((at) => ({ at, text: at % 300 ? "" : `${at} m` }));
    }
    const laps = Math.floor(from / lap);
    return [laps, laps + 1].flatMap((n) => this.corners.map(({ apex, number }) => ({ at: n * lap + apex, text: `T${number}` })));
  }
}

/** Zero is always in view, and the numbers on the axis stay round. */
function gapScale(gap: (distance: number) => number | null, from: number): Scale {
  let [low, high] = [0, 0.5];
  for (let distance = from; distance < from + WINDOW; distance += 10) {
    const value = gap(distance) ?? 0;
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  const step = [0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500].find((size) => (high - low) / size <= 3) ?? 1000;
  return { low: Math.floor(low / step) * step, high: Math.ceil(high / step) * step, step };
}
