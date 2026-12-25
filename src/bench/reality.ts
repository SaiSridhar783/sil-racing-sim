// The real car that the planned lap of Brands Hatch is compared with. All of this was fixed before the circuit was imported:
//
// - Neither the laps nor the tolerance change afterwards. A miss is published in README and on the page, and no tool stops.
// - The car is never tuned to a lap time. A parameter changes only with a source of its own that is not a lap time.

/** The official sheets: Brands Hatch, 3916 m, 9 turns, 'Dry'. */
export const REAL_LAPS = [
  {
    seconds: 83.168,
    car: "Porsche 911 GT3 R",
    session: "qualifying, dry, 13 May 2023",
    source: "https://www.gt-world-challenge-europe.com/images/News%202023/Q1.pdf",
  },
  {
    seconds: 83.635,
    car: "Porsche 911 GT3 R",
    session: "qualifying, dry, 3 May 2025",
    source: "https://www.gt-world-challenge-europe.com/images/News%202025/PDFs/Q2%20BH.pdf",
  },
] as const;

/** Their mean, s. */
export const REAL_LAP = 83.4;

/** How far the plan may be off, as a share of `REAL_LAP`: 81.3 to 85.5 s. Derived in docs/SPEC.md, section 8. */
export const TOLERANCE = 0.025;

/** Measured after the import, s: 2.7 % faster than the real car, just outside the tolerance. */
export const PLANNED_LAP = 81.17;
