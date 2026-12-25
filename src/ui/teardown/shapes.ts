// Machine elements: turned, cut and bent shapes, bolts, springs and gears. Lengths in metres; each has its own axis along z.

import {
  BufferAttribute, type BufferGeometry, CatmullRomCurve3, Color, Curve, Euler, ExtrudeGeometry, LatheGeometry,
  Matrix4, Path, Shape, TubeGeometry, Vector2, Vector3,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

export type Point = readonly [number, number];
export type Spot = readonly [number, number, number];

/** What a surface looks like close up. The shader draws it. */
export const SKINS = ["plain", "cast", "turned", "milled", "carbon", "crackle", "rubber", "heated"] as const;

/** The coarsest thread there is, metres. */
export const COARSEST = 0.004;

export interface Finish {
  colour: string;
  skin: (typeof SKINS)[number];
  /** 0 = plastic or rubber, 1 = metal */
  metal: number;
  /** 0 = mirror, 1 = chalk */
  rough: number;
  /** Thread pitch. The shader cuts the thread, so that a thousand bolts stay cheap. */
  pitch?: number;
}

export const FINISH = {
  /** Sand-cast aluminium, and the same metal after the milling cutter has been over it. */
  cast: { colour: "#a4a8ad", metal: 1, rough: 0.6, skin: "cast" },
  milled: { colour: "#d0d3d7", metal: 1, rough: 0.3, skin: "milled" },
  /** Ground or turned steel. */
  turned: { colour: "#cdd0d4", metal: 1, rough: 0.22, skin: "turned" },
  /** Forged or stamped steel. */
  steel: { colour: "#9da1a6", metal: 1, rough: 0.4, skin: "plain" },
  /** Oiled black steel: bolts. */
  black: { colour: "#2b2d31", metal: 0.9, rough: 0.42, skin: "plain" },
  iron: { colour: "#56585c", metal: 0.9, rough: 0.7, skin: "cast" },
  titanium: { colour: "#8d877d", metal: 1, rough: 0.38, skin: "plain" },
  zinc: { colour: "#c9b26a", metal: 1, rough: 0.36, skin: "plain" },
  bronze: { colour: "#b07a3f", metal: 1, rough: 0.34, skin: "turned" },
  copper: { colour: "#c26f4a", metal: 1, rough: 0.34, skin: "plain" },
  /** Exhaust steel; give `Solid.add` its `heat` for the colours near the ports. */
  exhaust: { colour: "#a08f7f", metal: 1, rough: 0.34, skin: "heated" },
  /** Wrinkle paint on valve covers. */
  red: { colour: "#9c1414", metal: 0, rough: 0.55, skin: "crackle" },
  anodisedRed: { colour: "#b3202a", metal: 1, rough: 0.35, skin: "plain" },
  anodisedBlue: { colour: "#2456a8", metal: 1, rough: 0.35, skin: "plain" },
  gold: { colour: "#d8a637", metal: 1, rough: 0.35, skin: "plain" },
  plastic: { colour: "#1b1c1f", metal: 0, rough: 0.55, skin: "plain" },
  rubber: { colour: "#121213", metal: 0, rough: 0.9, skin: "rubber" },
  ceramic: { colour: "#eceae4", metal: 0, rough: 0.25, skin: "plain" },
  carbon: { colour: "#1d2024", metal: 0.2, rough: 0.3, skin: "carbon" },
} satisfies Record<string, Finish>;

/** Turns about x, then y, then z in radians, then moves. */
export const place = ([x, y, z]: Spot, [rx, ry, rz]: Spot = [0, 0, 0]) =>
  new Matrix4().makeRotationFromEuler(new Euler(rx, ry, rz, "ZYX")).setPosition(x, y, z);

/**
 * Collects shapes with their finishes into one geometry. Besides position and normal every point carries its colour,
 * `finish` (metal, roughness, thread pitch as a share of COARSEST), `skin` (number of the skin / 255, how open to the sky, how
 * hot it has been) and in `tangent` the direction in which the tool went over it. All shares, so that they fit into bytes.
 */
export class Solid {
  private readonly pieces: BufferGeometry[] = [];

  /** `heat` from 0 to 1 depends on the place in the finished part. */
  add(shape: BufferGeometry, { colour, metal, rough, skin, pitch = 0 }: Finish, at?: Matrix4, heat?: (x: number, y: number, z: number) => number): this {
    const piece = shape.index ? shape.toNonIndexed() : shape.clone();
    for (const name of Object.keys(piece.attributes)) if (name !== "position" && name !== "normal") piece.deleteAttribute(name);
    const place = piece.getAttribute("position");
    const fill = (name: string, size: number, value: (i: number) => readonly number[]) => {
      const attribute = new BufferAttribute(new Float32Array(place.count * size), size);
      for (let i = 0; i < place.count; i++) attribute.set(value(i), i * size);
      piece.setAttribute(name, attribute);
    };
    const tint = new Color(colour).toArray();
    fill("color", 3, () => tint);
    fill("finish", 3, () => [metal, rough, pitch / COARSEST]);
    fill("tangent", 4, (i) => {
      if (skin !== "turned") return [1, 0, 0, 1];
      const [x, y] = [place.getX(i), place.getY(i)];
      const radius = Math.hypot(x, y);
      return radius > 1e-6 ? [-y / radius, x / radius, 0, 1] : [1, 0, 0, 1];
    });
    if (at) piece.applyMatrix4(at);
    const kind = SKINS.indexOf(skin) / 255;
    fill("skin", 3, (i) => [kind, 1, heat ? heat(place.getX(i), place.getY(i), place.getZ(i)) : 0]);
    this.pieces.push(piece);
    return this;
  }

  /** Something that has its finish already: a casting, a bolt, another solid. */
  put(piece: BufferGeometry, at?: Matrix4): this {
    this.pieces.push(at ? piece.clone().applyMatrix4(at) : piece);
    return this;
  }

  build(): BufferGeometry {
    return mergeGeometries(this.pieces);
  }
}

export const solid = (shape: BufferGeometry, finish: Finish) => new Solid().add(shape, finish).build();

// Outlines

export const circle = (radius: number, corners = 24, [x, y]: Point = [0, 0], start = 0): Point[] =>
  Array.from({ length: corners }, (_, i) => {
    const angle = start + (2 * Math.PI * i) / corners;
    return [x + radius * Math.cos(angle), y + radius * Math.sin(angle)];
  });

export const rounded = (width: number, height: number, radius: number, [x, y]: Point = [0, 0]): Point[] =>
  [[1, 1], [-1, 1], [-1, -1], [1, -1]].flatMap(([right, up], quarter) =>
    [0, 1, 2, 3, 4].map((step): Point => {
      const angle = ((quarter + step / 4) * Math.PI) / 2;
      return [x + right * (width / 2 - radius) + radius * Math.cos(angle), y + up * (height / 2 - radius) + radius * Math.sin(angle)];
    }),
  );

// Shapes

/**
 * A plate cut to an outline, centred on z = 0. `bevel` breaks its edges without changing its size; on the faces it widens
 * every hole by as much, so holes that come closer than twice the bevel ruin the face.
 */
export function cut(outline: readonly Point[], thickness: number, holes: readonly (readonly Point[])[] = [], bevel = 0): BufferGeometry {
  const points = (line: readonly Point[]) => line.map(([x, y]) => new Vector2(x, y));
  const shape = new Shape(points(outline));
  shape.holes.push(...holes.map((hole) => new Path(points(hole))));
  const edges = { bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: 1 };
  return new ExtrudeGeometry(shape, { depth: thickness - 2 * bevel, ...edges }).translate(0, 0, bevel - thickness / 2);
}

export const block = (x: number, y: number, z: number, bevel = 0.002) => cut(rounded(x, y, Math.min(x, y) * 0.12), z, [], bevel);

/** Spins a profile of (radius, z) about z. Outer walls run upwards. Every step of the profile keeps a sharp edge. */
export const turned = (profile: readonly Point[], segments = 32): BufferGeometry =>
  mergeGeometries(
    profile.slice(1).map((end, i) => new LatheGeometry([new Vector2(...profile[i]), new Vector2(...end)], segments).rotateX(Math.PI / 2)),
  );

/** A round bar from `from` to `to` along z. */
export const rod = (radius: number, from: number, to: number, segments = 24) =>
  turned([[0, from], [radius, from], [radius, to], [0, to]], segments);

export const tube = (outer: number, inner: number, from: number, to: number, segments = 32) =>
  turned([[inner, from], [outer, from], [outer, to], [inner, to], [inner, from]], segments);

/** A tube of constant radius through the given points. */
export const pipe = (points: readonly Spot[], radius: number, segments = 24, around = 12) =>
  new TubeGeometry(new CatmullRomCurve3(points.map((point) => new Vector3(...point))), segments, radius, around);

class Helix extends Curve<Vector3> {
  constructor(private readonly radius: number, private readonly turns: number, private readonly height: number) {
    super();
  }

  override getPoint(t: number, target = new Vector3()): Vector3 {
    const angle = 2 * Math.PI * this.turns * t;
    return target.set(this.radius * Math.cos(angle), this.radius * Math.sin(angle), this.height * t);
  }
}

/** Stands on z = 0. */
export const spring = (radius: number, wire: number, turns: number, height: number) =>
  new TubeGeometry(new Helix(radius, turns, height), Math.round(turns * 16), wire, 7);

/** `radius` is where two gears touch. */
export function gear(teeth: number, radius: number, width: number, hole: number): BufferGeometry {
  const size = (2 * radius) / teeth;
  const outline = Array.from({ length: teeth }, (_, tooth) =>
    ([[0.16, -1.25], [0.36, 1], [0.64, 1], [0.84, -1.25]] as const).map(([share, height]): Point => {
      const angle = (2 * Math.PI * (tooth + share)) / teeth;
      return [(radius + height * size) * Math.cos(angle), (radius + height * size) * Math.sin(angle)];
    }),
  );
  return cut(outline.flat(), width, [circle(hole)]);
}

// Fasteners. Sizes in mm, as on the box.

const PITCH: Readonly<Record<number, number>> = { 4: 0.7, 5: 0.8, 6: 1, 8: 1.25, 10: 1.5, 12: 1.75, 14: 2 };
export type Head = "hex" | "socket" | "twelve";

const hexagon = (acrossFlats: number) => circle(acrossFlats / Math.sqrt(3), 6);

/** The head stands on z = 0 and the shank points down. */
export function bolt(size: number, length: number, head: Head = "socket", finish: Finish = FINISH.black): BufferGeometry {
  const [d, end] = [size / 1000, -length / 1000];
  const thread = Math.min(0, end + 2.5 * d);
  const body = new Solid();
  const stack = (outline: readonly Point[], from: number, to: number, holes: Point[][] = []) =>
    body.add(cut(outline, (to - from) * d, holes), finish, place([0, 0, ((from + to) / 2) * d]));
  if (head === "socket") {
    stack(circle(0.75 * d, 20), 0, 0.5);
    stack(circle(0.75 * d, 20), 0.5, 1, [hexagon(0.8 * d)]);
  } else {
    stack(circle(1.08 * d, 20), 0, 0.18);
    const twelve = Array.from({ length: 24 }, (_, i): Point => circle((i % 2 ? 0.68 : 0.8) * d, 24)[i]);
    stack(head === "hex" ? hexagon(1.5 * d) : twelve, 0.18, 0.85);
  }
  if (thread < 0) body.add(turned([[0.48 * d, thread], [0.48 * d, 0]], 14), finish);
  body.add(turned([[0.5 * d, end + 0.12 * d], [0.5 * d, thread]], 14), { ...finish, pitch: PITCH[size] / 1000 });
  body.add(turned([[0, end], [0.4 * d, end], [0.5 * d, end + 0.12 * d]], 14), finish);
  return body.build();
}

/** Stands on z = 0. */
export const nut = (size: number, finish: Finish = FINISH.steel) => {
  const d = size / 1000;
  return solid(cut(hexagon(1.55 * d), 0.8 * d, [circle(d / 2, 14)]).translate(0, 0, 0.4 * d), finish);
};

export const washer = (size: number, finish: Finish = FINISH.steel) => {
  const d = size / 1000;
  return solid(cut(circle(1.05 * d, 20), 0.16 * d, [circle(0.54 * d, 14)]).translate(0, 0, 0.08 * d), finish);
};

// Letters

/** Strokes on a grid 4 wide and 6 high: each pair of digits is a point. */
const LETTERS: Readonly<Record<string, string>> = {
  A: "002640 1232", B: "00062635342303 2332312000", C: "4536160501103041", D: "00062644422000", E: "40000646 0333", F: "000646 0333",
  G: "45361605011030414323", H: "0006 4046 0343", I: "2026", J: "4641301001", K: "0006 460340", L: "060040", M: "0006234640", N: "00064046",
  O: "010516364541301001", P: "00063645443303", Q: "010516364541301001 2240", R: "00063645443303 2340", S: "453616050413334241301001",
  T: "0646 2620", U: "060110304146", V: "062046", W: "0610233046", X: "0046 0640", Y: "062346 2320", Z: "06460040",
  0: "010516364541301001", 1: "152620", 2: "05163645440040", 3: "05163645443342413010 01", 4: "30360242", 5: "460603334241301001",
  6: "4536160501103041423303", 7: "064610", 8: "1304051636454433130201103041423313", 9: "0110304145361605041343", "-": "1333", ".": "2021", "/": "0046",
};

/** Raised letters, reading along x and standing `proud` of z = 0. They go as deep below it, to sink into a rough casting. */
export function lettering(text: string, height: number, proud = height / 9): BufferGeometry {
  const [unit, half] = [height / 6, height / 13];
  const strokes = [...text.toUpperCase()].flatMap((letter, index) =>
    (LETTERS[letter] ?? "").split(" ").flatMap((line) => {
      const points = Array.from({ length: line.length / 2 }, (_, i): Point => [(Number(line[2 * i]) + 5.6 * index) * unit, Number(line[2 * i + 1]) * unit]);
      return points.slice(1).map(([x, y], i) => {
        const [fromX, fromY] = points[i];
        const outline = rounded(Math.hypot(x - fromX, y - fromY) + 2 * half, 2 * half, half * 0.99);
        return cut(outline, 2 * proud).applyMatrix4(place([(x + fromX) / 2, (y + fromY) / 2, 0], [0, 0, Math.atan2(y - fromY, x - fromX)]));
      });
    }),
  );
  return mergeGeometries(strokes);
}
