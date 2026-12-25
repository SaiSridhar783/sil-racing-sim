// Paint, numbers, shut lines, ducts and louvres of one car, drawn in metres on one canvas.

import { CanvasTexture, SRGBColorSpace } from "three";

const SIZE = 2048;
/** Pixels per metre. */
const SCALE = 440;
/** x of the left edge of the sheet; the car's nose is at 2.46. */
const NOSE = 2.56;
/** Baselines of the left side, the right side and the top view, pixels from the top. */
const LEFT = 528;
const RIGHT = 1056;
const TOP = RIGHT + 496;

const DARK = "#0b0c0e";
const WHITE = "#f4f5f7";

type Line = readonly (readonly [number, number])[];

/** Where a point of the body finds its paint. */
export function sheetPosition(view: "side" | "top", [x, y, z]: readonly [number, number, number]): [number, number] {
  const v = view === "side" ? (y > 0 ? LEFT : RIGHT) - z * SCALE : TOP - y * SCALE;
  return [((NOSE - x) * SCALE) / SIZE, 1 - v / SIZE];
}

type Paint = readonly [colour: string, number: string];
/** Cars A and B. */
export const COLOURS: readonly [Paint, Paint] = [["#338ced", "7"], ["#e76624", "8"]];

export class Livery {
  readonly texture: CanvasTexture;
  private readonly pen: CanvasRenderingContext2D;
  private sill = "";

  constructor(private colour: string, private number: string) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = SIZE;
    this.pen = canvas.getContext("2d")!;
    this.texture = new CanvasTexture(canvas);
    this.texture.colorSpace = SRGBColorSpace;
    this.texture.anisotropy = 8;
    this.paint();
  }

  repaint(colour: string, number: string): void {
    if (colour === this.colour) return;
    [this.colour, this.number] = [colour, number];
    this.paint();
  }

  setSill(text: string): void {
    if (text === this.sill) return;
    this.sill = text;
    this.paint();
  }

  private paint(): void {
    this.pen.setTransform(1, 0, 0, 1, 0, 0);
    this.pen.fillStyle = this.colour;
    this.pen.fillRect(0, 0, SIZE, SIZE);
    this.paintSide(LEFT, true);
    this.paintSide(RIGHT, false);
    this.paintTop();
    this.texture.needsUpdate = true;
  }

  /** Coordinates are x along the car and height above the ground. */
  private paintSide(baseline: number, left: boolean): void {
    const { pen } = this;
    pen.save();
    pen.setTransform(-SCALE, 0, 0, -SCALE, NOSE * SCALE, baseline);
    pen.beginPath();
    pen.rect(-2.2, 0, 5, 1.19);
    pen.clip();
    // Carbon below the waist, a white slash over the rear quarter.
    this.fill([[2.6, 0], [2.6, 0.17], [1.9, 0.2], [1.04, 0.245], [-0.78, 0.245], [-1.6, 0.3], [-2.1, 0.34], [-2.1, 0]], DARK);
    this.fill([[-0.05, 0.245], [-0.78, 0.245], [-2.1, 0.62], [-2.1, 0.95], [-1.35, 0.95]], WHITE);
    this.fill([[0.1, 0.245], [-0.05, 0.245], [-1.35, 0.95], [-1.2, 0.95]], DARK);
    // Vent behind the front wheel, engine intake ahead of the rear one.
    this.fill([[1.06, 0.3], [1.1, 0.68], [0.86, 0.6], [0.8, 0.42], [0.92, 0.3]], DARK);
    for (const z of [0.38, 0.45, 0.52]) this.line([[1.07, z + 0.04], [0.83, z]], 0.012, this.colour);
    this.fill([[-0.46, 0.52], [-0.52, 0.735], [-0.8, 0.76], [-0.78, 0.5]], DARK);
    this.line([[-0.49, 0.62], [-0.79, 0.63]], 0.012, this.colour);
    // Shut lines: door, front and rear bumper, bonnet edge; door handle and fuel filler.
    this.line([[0.78, 0.25], [0.86, 0.6], [0.8, 0.79]]);
    this.line([[-0.42, 0.25], [-0.4, 0.6], [-0.5, 0.84]]);
    this.line([[1.95, 0.2], [1.93, 0.62], [1.86, 0.75]]);
    this.line([[-1.66, 0.3], [-1.7, 0.6], [-1.68, 0.86]]);
    this.line([[1.9, 0.725], [1.1, 0.735]]);
    this.fill([[-0.24, 0.655], [-0.24, 0.69], [-0.38, 0.695], [-0.38, 0.66]], DARK);
    this.fill([[-1.0, 0.8], [-1.0, 0.85], [-1.1, 0.855], [-1.1, 0.805]], DARK);

    this.fill([[0.7, 0.31], [0.7, 0.67], [0.22, 0.67], [0.22, 0.31]], WHITE);
    this.text(this.number, 0.46, 0.475, 0.33, DARK, left);
    this.text("BOUCLE GT", 0.08, 0.725, 0.07, WHITE, left);
    this.text(this.sill, 0.16, 0.165, 0.08, WHITE, left);
    pen.restore();
  }

  /** Coordinates are x along the car and y to its left. */
  private paintTop(): void {
    const { pen } = this;
    pen.save();
    pen.setTransform(-SCALE, 0, 0, -SCALE, NOSE * SCALE, TOP);
    for (const s of [1, -1]) {
      this.fill([[1.84, s * 0.12], [1.8, s * 0.47], [1.46, s * 0.4], [1.5, s * 0.1]], DARK);
      for (let i = 0; i < 4; i++) this.line([[1.77 - i * 0.075, s * 0.12], [1.745 - i * 0.075, s * 0.43]], 0.014, "#3a3d42");
      for (let i = 0; i < 6; i++) {
        const x = 1.66 - i * 0.068;
        this.fill([[x, s * 0.71], [x, s * 0.9], [x - 0.035, s * 0.905], [x - 0.035, s * 0.7]], DARK);
      }
      this.line([[2.3, 0], [2.3, s * 0.55], [2.02, s * 0.68], [1.1, s * 0.66], [1.02, s * 0.6]]);
      this.line([[-0.62, s * 0.8], [-0.66, s * 0.5], [-1.9, s * 0.42]]);
      this.fill([[2.42, s * 0.16], [2.05, s * 0.13], [1.9, s * 0.13], [1.9, s * 0.055], [2.05, s * 0.055], [2.42, s * 0.07]], WHITE);
      this.fill([[0.2, s * 0.16], [-0.6, s * 0.16], [-0.6, s * 0.055], [0.2, s * 0.055]], WHITE);
      for (const x of [2.18, 1.2]) {
        pen.fillStyle = "#9aa0a8";
        pen.beginPath();
        pen.arc(x, s * 0.52, 0.018, 0, 7);
        pen.fill();
      }
    }
    for (let i = 0; i < 9; i++) {
      const [x, half] = [-1.02 - i * 0.075, 0.3 - i * 0.008];
      this.fill([[x, -half], [x, half], [x - 0.035, half], [x - 0.035, -half]], DARK);
    }
    pen.restore();
  }

  private fill(outline: Line, colour: string): void {
    this.trace(outline);
    this.pen.fillStyle = colour;
    this.pen.fill();
  }

  private line(points: Line, width = 0.007, colour = "rgba(0,0,0,0.7)"): void {
    this.trace(points);
    this.pen.strokeStyle = colour;
    this.pen.lineWidth = width;
    this.pen.stroke();
  }

  private trace(points: Line): void {
    this.pen.beginPath();
    points.forEach(([x, y], i) => (i === 0 ? this.pen.moveTo(x, y) : this.pen.lineTo(x, y)));
  }

  private text(words: string, x: number, z: number, height: number, colour: string, mirrored: boolean): void {
    const { pen } = this;
    pen.save();
    pen.translate(x, z);
    pen.scale(((mirrored ? -1 : 1) * height) / 100, -height / 100);
    pen.font = "italic 900 100px Arial";
    pen.textAlign = "center";
    pen.textBaseline = "middle";
    pen.fillStyle = colour;
    pen.fillText(words, 0, 0);
    pen.restore();
  }
}
