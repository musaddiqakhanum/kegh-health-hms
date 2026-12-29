/**
 * A patient's age, from the date of birth when it is known, otherwise from the
 * age recorded with the date it was taken (so it stays right as time passes).
 * Pure functions, so the screens and the smoke tests share them.
 */

import { todayISO } from "./format";

const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** The age fields of a patient record (only these are read here). */
export interface AgeFields {
  dob?: string;
  /** Age in years on the day `ageAsOf` was recorded. Used when there is no date of birth. */
  ageYears?: number | null;
  /** The day `ageYears` was recorded (YYYY-MM-DD). */
  ageAsOf?: string;
}

/** Whole years from `from` to `to` (both YYYY-MM-DD). */
export function fullYearsBetween(from: string, to: string): number {
  const [fy, fm, fd] = from.split("-").map(Number) as [number, number, number];
  const [ty, tm, td] = to.split("-").map(Number) as [number, number, number];
  let years = ty - fy;
  if (tm < fm || (tm === fm && td < fd)) years--;
  return years;
}

/** Age in whole years on `today`, or null when neither a date of birth nor an age is recorded. */
export function patientAgeYears(p: AgeFields, today: string = todayISO()): number | null {
  if (p.dob && ISO.test(p.dob)) {
    const years = fullYearsBetween(p.dob, today);
    return years >= 0 ? years : null;
  }
  if (typeof p.ageYears === "number" && p.ageAsOf && ISO.test(p.ageAsOf)) {
    // The birth date implied by the age on the day it was recorded.
    const [y, m, d] = p.ageAsOf.split("-");
    const implied = `${Number(y) - p.ageYears}-${m}-${d}`;
    const years = fullYearsBetween(implied, today);
    return years >= 0 ? years : null;
  }
  return null;
}

/** The age as shown on screen: "34 y", or a dash when unknown. */
export function patientAgeLabel(p: AgeFields, today?: string): string {
  const years = patientAgeYears(p, today);
  return years === null ? "—" : `${years} y`;
}

/** Plain-language reason an age entered on a form is not acceptable, or null. */
export function ageProblem(age: number | null): string | null {
  if (age === null) return null;
  return Number.isInteger(age) && age >= 0 && age <= 130
    ? null
    : "Age must be a whole number of years, 0 to 130";
}
