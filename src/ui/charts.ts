// The telemetry drawer: what both cars did against distance, drawn on canvas because it changes ten times a second.

import type { Corner } from "./circuit.ts";
import { find, make, write } from "./dom.ts";
import { fitted, type Plot, QUANTITIES, type Quantity, type QuantityName, type Scale } from "./quantities.ts";
import type { Session } from "./session.ts";

/** Metres of road shown: speed and gap, the other quantities, and those on the pad. */
const WINDOW = 1500;
const CLOSER = 600;
const ON_PAD = 250;
const LEFT = 40;
const RIGHT = 10;
const TOP = 8;
const BOTTOM = 18;

interface Series {
  colour: string;
  /** `metres` = the stretch of road one pixel covers. */
  at(distance: number, metres: number): number | null;
}
/** A piece of the way. */
interface Road {
  from: number;
  length: number;
  marks: readonly { at: number; text: string }[];
}

/** One small chart. All that are shown share the same stretch of road. */
class Chart {
  readonly element: HTMLElement;
  private readonly title = make("b");
  private readonly canvas = make("canvas");
  private readonly readout = make("span", { className: "readout" });
  private readonly pen = this.canvas.getContext("2d")!;
  /** Pixels from the left edge, or null when the pointer is elsewhere. */
  hover: number | null = null;

  constructor(moved: (x: number | null) => void) {
    this.canvas.setAttribute("role", "img");
    this.canvas.addEventListener("pointermove", (event) => moved(event.offsetX));
    this.canvas.addEventListener("pointerleave", () => moved(null));
    this.element = make("figure", {}, make("figcaption", {}, this.title, this.readout), make("div", {}, this.canvas));
  }

  draw(title: string, { from, length, marks }: Road, scale: Scale, series: readonly Series[], readout: (distance: number) => string): void {
    if (this.title.textContent !== title) {
      write(this.title, title);
      this.canvas.setAttribute("aria-label", title);
    }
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
    const metres = length / (width - LEFT - RIGHT);
    const x = (distance: number) => LEFT + (distance - from) / metres;
    const there = (pixel: number) => from + (pixel - LEFT) * metres;
    const y = (value: number) => TOP + ((scale.high - value) / (scale.high - scale.low)) * (height - TOP - BOTTOM);

    pen.font = "11px system-ui, sans-serif";
    pen.lineWidth = 1;
    pen.fillStyle = "#a7afba";
    pen.textAlign = "right";
    pen.textBaseline = "middle";
    const lines = Math.round((scale.high - scale.low) / scale.step);
    for (let i = 0; i <= lines; i++) {
      // Counted in steps, or 0.1 + 0.2 would be written out in full.
      const value = Number((scale.low + i * scale.step).toFixed(6));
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
        const value = at(there(pixel), metres);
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
    write(this.readout, pointed ? readout(there(hover)) : "");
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
  for (let pixel = LEFT; pixel <= end; pixel++) {
    const y = at(pixel);
    if (y !== null) drawing ? pen.lineTo(pixel, y) : pen.moveTo(pixel, y);
    drawing = y !== null;
  }
  pen.stroke();
}

const key = (car: "a" | "b", text: string) => make("span", { className: `key ${car}` }, text);

const COLOURS = ["#338ced", "#e76624"];

export class Charts {
  private quantity: QuantityName = "speed";
  private readonly charts: readonly Chart[];
  private readonly advice = make("p");
  private readonly select = make("select", { onchange: () => this.show(this.select.value as QuantityName) },
    ...Object.entries(QUANTITIES).map(([value, { name }]) => make("option", { value }, name)));

  constructor(private readonly session: Session, private readonly corners: readonly Corner[]) {
    const moved = (x: number | null) => this.charts.forEach((chart) => (chart.hover = x));
    this.charts = Array.from({ length: 4 }, () => new Chart(moved));
    this.select.setAttribute("aria-label", "What the charts show");
    // With the focus still on the list, the arrow keys would change the chart instead of driving the car.
    this.select.addEventListener("change", () => this.select.blur());
    find("telemetry").append(
      make("div", { className: "choose" }, this.select, make("div", {}, key("a", "Car A"), key("b", "Car B")), this.advice),
      ...this.charts.map(({ element }) => element));
    this.show("speed");
  }

  get shown(): QuantityName {
    return this.quantity;
  }

  show(name: QuantityName): void {
    this.quantity = this.select.value = name;
    const { advice, plots }: Quantity = QUANTITIES[name];
    write(this.advice, advice);
    this.charts.forEach(({ element }, i) => (element.hidden = i >= (plots.length || 2)));
    this.refresh();
  }

  refresh(): void {
    const quantity: Quantity = QUANTITIES[this.quantity];
    if (quantity.plots.length === 0) return this.drawRace();
    const onPad = this.session.cars[0].sim.track.length === 0;
    const road = this.road(onPad ? ON_PAD : CLOSER, 100);
    quantity.plots.forEach((plot, i) => this.drawPlot(this.charts[i], plot, road, onPad, quantity.lowest ?? false));
  }

  private drawRace(): void {
    const { cars } = this.session;
    const road = this.road(WINDOW, 300);
    const speed = (i: number) => (distance: number) => {
      const value = cars[i]?.trail.speedAt(distance) ?? null;
      return value === null ? null : value * 3.6;
    };
    this.charts[0].draw("Speed, km/h", road, { low: 0, high: 300, step: 100 }, this.pair(speed), (distance) => both(speed, distance, 0));
    const gap = (distance: number) => {
      const [a, b] = cars.map(({ trail }) => trail.timeAt(distance));
      return a == null || b == null ? null : b - a;
    };
    this.charts[1].draw("Time gap, seconds", road, gapScale(gap, road.from), [{ colour: "#f2f4f7", at: gap }], (distance) => {
      const value = gap(distance);
      return value === null ? "" : `${value.toFixed(2)} s`;
    });
  }

  private drawPlot(chart: Chart, plot: Plot, road: Road, onPad: boolean, lowest: boolean): void {
    const { cars } = this.session;
    const value = (i: number) => (distance: number, metres = 0) => {
      const trail = cars[i]?.trail;
      if (!trail) return null;
      let found = trail.valueAt(plot, distance);
      for (let metre = Math.floor(distance) + 1; lowest && found !== null && metre < distance + metres; metre++) {
        found = Math.min(found, trail.valueAt(plot, metre) ?? found);
      }
      return found;
    };
    const scale = onPad ? fittedTo(plot, [value(0), value(1)], road) : plot.scale;
    const digits = scale.step < 1 ? 2 : scale.step < 10 ? 1 : 0;
    chart.draw(plot.title, road, scale, this.pair(value), (distance) => both(value, distance, digits));
  }

  /** Car A is drawn last, so that its line shows where both are the same. */
  private pair(at: (car: number) => Series["at"]): Series[] {
    return [1, 0].map((car) => ({ colour: COLOURS[car], at: at(car) }));
  }

  /** The last metres of the car in front. */
  private road(length: number, metresPerMark: number): Road {
    const { cars } = this.session;
    const from = Math.max(cars[0].trail.from, Math.max(...cars.map(({ trail }) => trail.distance)) - length);
    return { from, length, marks: this.marks(from, length, metresPerMark) };
  }

  /** Turn numbers on the circuit, metres on the pad. */
  private marks(from: number, length: number, every: number): Road["marks"] {
    const lap = this.session.cars[0].sim.track.length;
    if (lap === 0) {
      const first = Math.ceil(from / every) * every;
      return Array.from({ length: length / every }, (_, i) => first + i * every).map((at) => ({ at, text: `${at} m` }));
    }
    const laps = Math.floor(from / lap);
    return [laps, laps + 1].flatMap((n) => this.corners.map(({ apex, number }) => ({ at: n * lap + apex, text: `T${number}` })));
  }
}

/** The values of both cars at one place. */
const both = (at: (car: number) => (distance: number) => number | null, distance: number, digits: number) =>
  [0, 1].flatMap((i) => {
    const value = at(i)(distance);
    return value === null ? [] : [`${"AB"[i]} ${value.toFixed(digits)}`];
  }).join("  ");

/** On the pad small differences are what counts, so the scale follows the data. */
function fittedTo({ least }: Plot, values: readonly ((distance: number) => number | null)[], { from, length }: Road): Scale {
  let [low, high] = [Infinity, -Infinity];
  for (let distance = from; distance < from + length; distance++) {
    for (const at of values) {
      const value = at(distance);
      if (value === null) continue;
      low = Math.min(low, value);
      high = Math.max(high, value);
    }
  }
  return low > high ? fitted(0, 0, least) : fitted(low, high, least);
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
