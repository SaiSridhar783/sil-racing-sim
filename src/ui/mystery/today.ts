// The fault of the day: one case that is the same for everybody, and how the visitor did.

import { Case } from "./case.ts";

/** In world time, or the fault would change at another moment in every country. */
const today = () => new Date().toISOString().slice(0, 10);
const KEY = "fault-of-the-day";

export const isOfToday = ({ number }: Case) => number === numberOf(today());
const numberOf = (day: string) => Number(day.replaceAll("-", ""));

export function caseOfToday(): Case {
  return new Case(numberOf(today()), true, "Fault of the day");
}

/** Keeps how today's case ended. Not the fault: somebody may look over the visitor's shoulder. */
export function remember({ state, minutes }: Case): void {
  // A browser may forbid it, and then nothing is remembered.
  try {
    localStorage.setItem(KEY, JSON.stringify({ day: today(), state, minutes }));
  } catch {}
}

/** "Found after 70 minutes.", or null if today's case is still to be solved. */
export function resultOfToday(): string | null {
  try {
    const { day, state, minutes } = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return day !== today() ? null : `${state === "solved" ? "Found" : "Given up"} after ${minutes} minutes.`;
  } catch {
    return null;
  }
}
