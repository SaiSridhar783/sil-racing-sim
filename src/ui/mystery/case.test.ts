import { describe, expect, test } from "bun:test";
import { fittedSystems, fixedSystems, sizesOf } from "../teardown/car.ts";
import { holds, type Unit } from "../teardown/unit.ts";
import { Case } from "./case.ts";
import { FAULTS, KINDS, nameOf } from "./faults.ts";

const items = [...fixedSystems(), ...fittedSystems(sizesOf("flat-6"))].flatMap((system) => system.parts.map((part) => ({ system, part })));
/** The first copy that comes out with this unit. */
function pieceOf(unit: Unit) {
  for (const item of items) {
    const copy = item.part.places.findIndex((_, copy) => holds(unit, item, copy));
    if (copy >= 0) return [item, copy] as const;
  }
  throw new Error(`nothing in the car belongs to ${unit.parts[0]}`);
}
const cases = Array.from({ length: 500 }, (_, i) => new Case(i + 1, false));
const caseOf = (kind: string) => new Case(cases.find(({ fault }) => fault.kind === kind)!.number, false);

test("a number always gives the same case, and every kind has its turn", () => {
  for (const { number, fault, breaksAt } of cases.slice(0, 50)) {
    const again = new Case(number, false);
    expect([nameOf(again.fault), again.breaksAt]).toEqual([nameOf(fault), breaksAt]);
  }
  expect(new Set(cases.map(({ fault }) => fault.kind)).size).toBe(KINDS.length);
});

test("the fault comes later in the first case of a visit", () => {
  for (const { number, breaksAt } of cases) {
    expect(breaksAt).toBeWithin(2000, 6000);
    expect(new Case(number, true).breaksAt).toBeWithin(8000, 20_000);
  }
});

describe("taking parts out", () => {
  test("every fault is found by taking out what broke", () => {
    for (const { number, fault } of cases) {
      const open = new Case(number, false);
      const finding = open.takeOut(...pieceOf(fault.at))!;
      expect([finding.right, open.state, open.minutes, finding.heading]).toEqual([true, "solved", 30, `That was it: the ${nameOf(fault)}.`]);
      expect(finding.text.at(-1)).toBe("Found after 30 minutes, with 0 healthy parts taken out and 0 hints. First part, right part.");
    }
  });

  test("a healthy part costs half an hour, once", () => {
    const open = caseOf("damper");
    const wing = pieceOf(FAULTS.find(({ kind }) => kind === "rear wing")!.at);
    const first = open.takeOut(...wing)!;
    expect([first.right, first.heading, open.minutes]).toEqual([false, "Rear wing: fine", 30]);
    expect(first.text[1]).toStartWith("If it were broken: The faster it goes");
    expect(open.takeOut(...wing)!.text[1]).toBe("You had this one out already. No time lost.");
    expect(open.minutes).toBe(30);
  });

  test("the right kind in the wrong corner says so", () => {
    const open = caseOf("damper");
    const other = FAULTS.find(({ kind, at }) => kind === "damper" && at.corners[0] !== open.fault.at.corners[0])!;
    const finding = open.takeOut(...pieceOf(other.at))!;
    expect(finding.right).toBe(false);
    expect(finding.text[1]).toBe("Right kind of part, wrong place. Compare the four wheels again.");
    expect(open.takeOut(...pieceOf(open.fault.at))!.text.at(-1)).toBe("Found after 60 minutes, with 1 healthy part taken out and 0 hints. Quick work.");
  });

  test("what never breaks costs nothing", () => {
    const open = caseOf("damper");
    expect(open.takeOut(items.find(({ part }) => part.name === "Damper reservoir band") ?? items.find(({ system }) => system.id === "exhaust")!, 0)).toBeNull();
    expect([open.minutes, open.findings.length]).toEqual([0, 0]);
  });
});

describe("help", () => {
  test("costs time, once each", () => {
    const open = caseOf("damper");
    expect(open.hintChart()).toBe("travel");
    open.hintChart();
    expect(open.minutes).toBe(10);
    open.hintPlace();
    const end = open.fault.at.corners[0][0] === "f" ? "front" : "rear";
    expect(open.hints).toEqual([
      'Look at the chart "Suspension travel, mm". How far each spring is pressed in. Above 0 the wheel goes up into the car.',
      `It is in the suspension and steering, at the ${end}.`,
    ]);
    open.plugIn();
    open.plugIn();
    open.testOnPad();
    expect(open.minutes).toBe(10 + 30 + 10 + 5);
  });

  test("giving up tells the answer without praise", () => {
    const open = caseOf("alternator");
    const { heading, text } = open.giveUp();
    expect([heading, open.state, open.minutes]).toEqual(["It was the alternator.", "given up", 0]);
    expect(text.at(-1)).toBe("Given up after 0 minutes, with 0 healthy parts taken out and 0 hints.");
  });
});
