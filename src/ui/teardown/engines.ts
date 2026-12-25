// The engines that fit the car. Layout, crankshaft and firing order are given here; every part in engine.ts follows from them.

export interface EngineSpec {
  id: string;
  name: string;
  /** Where this layout races. */
  like: string;
  /** Metres. */
  bore: number;
  stroke: number;
  /** Degrees from vertical, positive to the left of the car. One bank or two. */
  banks: readonly number[];
  /** Crank pin angles in degrees: one per throw from front to back, or one per cylinder when the banks do not share pins. */
  pins: readonly number[];
  /** Cylinders in the order they fire. Numbers run from the front along the first bank, then along the second. */
  firing: readonly number[];
  turbos: 0 | 1 | 2;
  /** The exhaust leaves on the inside of the vee, where the turbos sit. */
  hotVee?: true;
  /** rev/min */
  redline: number;
}

export const ENGINES: readonly EngineSpec[] = [
  { id: "flat-6", name: "Flat-six", like: "Porsche 911 GT3 R", bore: 0.1045, stroke: 0.0815, banks: [90, -90], pins: [0, 120, 240, 180, 300, 60], firing: [0, 5, 1, 3, 2, 4], turbos: 0, redline: 9300 },
  { id: "v6", name: "V6 twin-turbo", like: "Ferrari 296 GT3", bore: 0.088, stroke: 0.082, banks: [60, -60], pins: [0, 120, 240], firing: [0, 4, 1, 5, 2, 3], turbos: 2, hotVee: true, redline: 8000 },
  { id: "v8", name: "V8", like: "Mercedes-AMG GT3", bore: 0.1022, stroke: 0.0946, banks: [45, -45], pins: [0, 90, 270, 180], firing: [0, 7, 3, 4, 6, 2, 5, 1], turbos: 0, redline: 7500 },
  { id: "v10", name: "V10", like: "Lamborghini Huracán GT3", bore: 0.0845, stroke: 0.0928, banks: [45, -45], pins: [0, 72, 288, 144, 216], firing: [5, 0, 9, 4, 6, 1, 7, 2, 8, 3], turbos: 0, redline: 8500 },
  { id: "v12", name: "V12", like: "Aston Martin V12 Vantage GT3", bore: 0.089, stroke: 0.0795, banks: [30, -30], pins: [0, 240, 120, 120, 240, 0], firing: [0, 7, 4, 9, 2, 6, 5, 10, 1, 8, 3, 11], turbos: 0, redline: 7500 },
  { id: "i6", name: "Straight-six twin-turbo", like: "BMW M4 GT3", bore: 0.084, stroke: 0.09, banks: [0], pins: [0, 240, 120, 120, 240, 0], firing: [0, 4, 2, 5, 1, 3], turbos: 2, redline: 7000 },
  { id: "i4", name: "Inline-four turbo", like: "Audi RS 3 LMS touring car", bore: 0.0825, stroke: 0.0928, banks: [0], pins: [0, 180, 180, 0], firing: [0, 2, 3, 1], turbos: 1, redline: 6800 },
];

/** Width of a connecting rod at the crank: two rods on one pin set the banks this far apart. */
export const ROD_WIDTH = 0.022;
/** Metal between two neighbouring bores. */
const BRIDGE = 0.011;

export interface Cylinder {
  bank: number;
  /** Degrees from vertical. */
  lean: number;
  /** Crank pin angle, degrees. */
  pin: number;
  /** Crank angle at which it fires, degrees from 0 to 720. */
  fires: number;
  /** Metres along the crank, positive to the front. */
  x: number;
}

export interface Throw {
  x: number;
  pin: number;
  /** Rods side by side on this pin. */
  rods: number;
}

export interface Layout {
  cylinders: readonly Cylinder[];
  throws: readonly Throw[];
  /** Distance between neighbouring bores of a bank. */
  pitch: number;
}

const wrap = (angle: number, turn: number) => ((angle % turn) + turn) % turn;

export const litres = ({ bore, stroke, firing }: EngineSpec) => (Math.PI / 4) * bore ** 2 * stroke * firing.length * 1000;

export function layOut({ bore, banks, pins, firing }: EngineSpec): Layout {
  const pitch = bore + BRIDGE;
  const rows = firing.length / banks.length;
  const shared = pins.length === rows;
  const spacing = shared ? pitch : pitch / 2;
  const alongCrank = (place: number) => ((pins.length - 1) / 2 - place) * spacing;

  const cylinders = firing.map((_, index): Cylinder => {
    const [bank, row] = [Math.floor(index / rows), index % rows];
    const offset = shared && banks.length > 1 ? ROD_WIDTH * (0.5 - bank) : 0;
    return { bank, lean: banks[bank], pin: pins[shared ? row : index], fires: 0, x: alongCrank(shared ? row : 2 * row + bank) + offset };
  });
  // A cylinder fires at one of its two top dead centres in 720 degrees; the firing order says which.
  let angle = -360;
  for (const index of firing) {
    const { lean, pin } = cylinders[index];
    angle += wrap(lean - pin - angle, 360) || 360;
    cylinders[index].fires = angle;
  }
  const throws = pins.map((_, place): Throw => {
    const pin = shared ? pins[place] : pins[(place % 2) * rows + (place >> 1)];
    return { x: alongCrank(place), pin, rods: shared ? banks.length : 1 };
  });
  return { cylinders, throws, pitch };
}

/** Where the crank puts one piston. Lengths in metres, measured from the crank axis along the bore and across it. */
export function slider(stroke: number, rod: number, { lean, pin }: Cylinder, crank: number) {
  const angle = ((pin + crank - lean) * Math.PI) / 180;
  const across = (stroke / 2) * Math.sin(angle);
  const up = (stroke / 2) * Math.cos(angle);
  return { across, up, wristPin: up + Math.sqrt(rod ** 2 - across ** 2) };
}
