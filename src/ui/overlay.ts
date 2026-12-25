// What lies over the picture apart from the timing tower: tags on the cars, map, dash, caption, start lamps.

import type { Sim, TrackTable } from "../host/sim.ts";
import { find, make, write } from "./dom.ts";
import type { CarIndex } from "./session.ts";
import { headline } from "./words.ts";

/** Shorter than this nobody can read a tag. */
const TAG_SECONDS = 0.6;

interface Tag {
  element: HTMLElement;
  text: string | null;
  until: number;
  width: number;
}

/** One line above each car with the most important thing happening to it. */
export class Tags {
  private readonly tags: Tag[];

  /** `asked` = the visitor wants to know why. */
  constructor(asked: (car: CarIndex) => void) {
    this.tags = ["a", "b"].map((car, i) => {
      const element = make("button", { type: "button", className: `tag ${car}`, hidden: true, title: "Why?", tabIndex: -1, onclick: () => asked(i as CarIndex) });
      find("picture").append(element);
      return { element, text: null, until: 0, width: 0 };
    });
  }

  /** `now` in real seconds, `at` = where each car's roof is in the picture. */
  refresh(now: number, cars: readonly Sim[], at: readonly ({ x: number; y: number } | null)[], shown: boolean, followed: CarIndex): void {
    this.tags.forEach((tag, i) => {
      this.choose(tag, now, cars[i] ? headline(cars[i]) : null);
      tag.element.hidden = !shown || !at[i] || tag.text === null;
      if (!tag.element.hidden && tag.width === 0) tag.width = tag.element.offsetWidth;
    });
    const [own, other] = [this.tags[followed], this.tags[1 - followed]];
    const [ownAt, otherAt] = [at[followed], at[1 - followed]];
    if (ownAt) place(own, ownAt.x, ownAt.y);
    if (otherAt) {
      const collides = !own.element.hidden && ownAt !== null && Math.abs(ownAt.y - otherAt.y) < 34 &&
        Math.abs(ownAt.x - otherAt.x) < (own.width + other.width) / 2 + 6;
      place(other, otherAt.x, collides ? ownAt.y - 34 : otherAt.y);
    }
  }

  clear(): void {
    for (const tag of this.tags) tag.until = 0;
  }

  private choose(tag: Tag, now: number, text: string | null): void {
    if (text !== tag.text && now < tag.until) return;
    if (text !== tag.text) {
      write(tag.element, text ?? "");
      tag.width = 0;
    }
    tag.text = text;
    if (text !== null) tag.until = now + TAG_SECONDS;
  }
}

function place(tag: Tag, x: number, y: number): void {
  const { clientWidth } = find("picture");
  const half = tag.width / 2 + 4;
  const centre = Math.min(Math.max(x, half), clientWidth - half);
  tag.element.style.transform = `translate(${centre.toFixed(1)}px, ${Math.max(y, 34).toFixed(1)}px) translate(-50%, -100%)`;
}

const SVG = "http://www.w3.org/2000/svg";
function shape(name: string, attributes: Record<string, string | number>): SVGElement {
  const element = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  return element;
}

/** The circuit from above, north up, with a dot for each car. */
export class RoadMap {
  private dots: SVGElement[] = [];

  show(track: TrackTable): void {
    const [x, y] = [track.column("x"), track.column("y")];
    const [left, right, bottom, top] = [Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y)];
    const size = Math.max(right - left, top - bottom);
    const margin = size * 0.09;
    const outline = Array.from(x, (east, i) => `${east.toFixed(0)},${(-y[i]).toFixed(0)}`).join(" ");
    const svg = shape("svg", {
      viewBox: [(left + right - size) / 2 - margin, -(top + bottom + size) / 2 - margin, size + 2 * margin, size + 2 * margin].join(" "),
    });
    const heading = track.column("heading")[0];
    const across = [-Math.sin(heading) * size * 0.04, -Math.cos(heading) * size * 0.04];
    const line = { stroke: "#f2f4f7", "stroke-width": size * 0.018 };
    this.dots = ["b", "a"].map((car) => shape("circle", { class: car, r: size * 0.034, stroke: "#12151b", "stroke-width": size * 0.014 })).reverse();
    svg.append(
      shape("polygon", { points: outline, fill: "none", stroke: "#cfd6df", "stroke-width": size * 0.022, "stroke-linejoin": "round" }),
      shape("line", { x1: x[0] - across[0], y1: -y[0] - across[1], x2: x[0] + across[0], y2: -y[0] + across[1], ...line }),
      ...this.dots.toReversed(),
    );
    find("map").replaceChildren(svg);
  }

  refresh(cars: readonly Sim[]): void {
    find("map").hidden = cars[0].track.length === 0;
    this.dots.forEach((dot, i) => {
      dot.style.display = cars[i] ? "" : "none";
      if (cars[i]) dot.setAttribute("transform", `translate(${cars[i].get("x").toFixed(1)} ${(-cars[i].get("y")).toFixed(1)})`);
    });
  }
}

export class Dash {
  private gear = "1";

  refresh(sim: Sim, followed: CarIndex): void {
    // The gearbox passes through neutral for 45 ms in every shift, which would only flicker.
    if (sim.get("gear") > 0) this.gear = String(sim.get("gear"));
    find("dash").className = followed === 0 ? "a" : "b";
    write(find("gear"), this.gear);
    write(find("speed"), (sim.get("speed") * 3.6).toFixed(0));
    find("rpm").style.setProperty("--level", (Math.min(1, sim.get("rpm") / sim.get("redline"))).toFixed(3));
    find("brake").style.setProperty("--level", sim.get("brake").toFixed(2));
    find("throttle").style.setProperty("--level", sim.get("throttle").toFixed(2));
  }
}

export class Caption {
  private notice = "";
  private noticeUntil = 0;

  /** A message about something the visitor did; stays long enough to read. */
  say(text: string, now: number): void {
    this.notice = text;
    this.noticeUntil = now + 3 + text.length / 15;
    write(find("notice"), text);
  }

  refresh(now: number, caption: string, lamps: number | null): void {
    if (this.notice && now > this.noticeUntil) {
      this.notice = "";
      write(find("notice"), "");
    }
    write(find("caption"), caption);
    find("lamps").hidden = lamps === null;
    if (lamps !== null) [...find("lamps").children].forEach((lamp, i) => lamp.classList.toggle("lit", i < lamps));
  }
}
