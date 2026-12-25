import { expect, setSystemTime, test } from "bun:test";
import { nameOf } from "./faults.ts";
import { caseOfToday, isOfToday } from "./today.ts";

test("the fault of the day is the same all day, in world time, and another case the day after", () => {
  const at = (time: string) => {
    setSystemTime(new Date(time));
    return caseOfToday();
  };
  const morning = at("2027-01-31T00:00:00Z");
  const evening = at("2027-01-31T23:59:59Z");
  expect([nameOf(evening.fault), evening.breaksAt]).toEqual([nameOf(morning.fault), morning.breaksAt]);
  expect(isOfToday(morning)).toBe(true);
  expect(at("2027-02-01T00:00:00Z").number).not.toBe(morning.number);
  expect(isOfToday(morning)).toBe(false);
  setSystemTime();
});
