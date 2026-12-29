/**
 * Quick bills raised from the home page: totals, checks and numbering.
 * Pure functions only, so the device and the smoke tests share them.
 *
 * A quick bill is not a patient bill. It has no patient, visit or payment
 * record, so it never changes billing totals, collections or dues.
 */
import {
  BILL_PAYMENT_MODES,
  type BillPreset,
  type DeskBill,
  type DeskBillItem,
  type ID,
  type Patient,
} from "./types";
import { todayISO } from "./format";
import { patientAgeYears } from "./patient-age";

export const DESK_BILL_PREFIX = "KEGH";

/** Gender choices on a quick bill, as on the patient record. */
export const DESK_BILL_GENDERS: { value: string; label: string }[] = [
  { value: "M", label: "Male" },
  { value: "F", label: "Female" },
  { value: "Other", label: "Other" },
];

/** The editable parts of a quick bill (what a preset stores too). */
export interface DeskBillDraft {
  patientName: string;
  date: string;
  items: DeskBillItem[];
  discount: number;
  tax: number;
  /** "M", "F" or "Other"; "" until chosen. */
  gender: string;
  /** Date of birth (YYYY-MM-DD), or "" when only the age is given. */
  dob: string;
  /** Age in whole years; null when not given. */
  age: number | null;
  paymentMode: string;
  /** UTR of a UPI payment; "" unless the payment mode is UPI. */
  utr: string;
}

/** The bill on screen. `id` is set once it has been saved (numbered). */
export interface QuickBillDraft extends DeskBillDraft {
  id: string | null;
  number: string;
}

/** Device-local key for the bill on screen, so a draft survives reloads. */
export const QUICK_BILL_DRAFT_KEY = "kegh-hms-quick-bill-draft";

/**
 * Read the stored draft. Anything that does not have the right shape is
 * ignored (null), so a damaged value can never break the home page.
 */
export function parseStoredDraft(
  raw: string | null,
  newId: () => string = () => "line",
): QuickBillDraft | null {
  if (!raw) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (typeof o["patientName"] !== "string" || typeof o["date"] !== "string") return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(o["date"])) return null;
  if (!Array.isArray(o["items"])) return null;
  const items: DeskBillItem[] = o["items"].flatMap((it: unknown) => {
    if (!it || typeof it !== "object") return [];
    const r = it as Record<string, unknown>;
    return [
      {
        id: typeof r["id"] === "string" && r["id"] ? r["id"] : newId(),
        description: typeof r["description"] === "string" ? r["description"] : "",
        quantity: toAmount(r["quantity"]),
        rate: toAmount(r["rate"]),
      },
    ];
  });
  return {
    id: typeof o["id"] === "string" && o["id"] ? o["id"] : null,
    number: typeof o["number"] === "string" ? o["number"] : "",
    patientName: o["patientName"],
    date: o["date"],
    items: items.length > 0 ? items : [{ id: newId(), description: "", quantity: 1, rate: 0 }],
    discount: toAmount(o["discount"]),
    tax: toAmount(o["tax"]),
    ...draftPatientFields(o),
  };
}

/**
 * The patient and payment fields of a bill, read from a stored or saved record.
 * Bills saved before these fields existed get blank values.
 */
export function draftPatientFields(o: Partial<DeskBill> | Record<string, unknown>): {
  gender: string;
  dob: string;
  age: number | null;
  paymentMode: string;
  utr: string;
} {
  const r = o as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  const age =
    r["age"] === null || r["age"] === undefined || r["age"] === "" ? null : toAmount(r["age"]);
  return {
    gender: str(r["gender"]),
    dob: /^\d{4}-\d{2}-\d{2}$/.test(str(r["dob"])) ? str(r["dob"]) : "",
    age,
    paymentMode: str(r["paymentMode"]) || "Cash",
    utr: str(r["utr"]),
  };
}

/**
 * What a quick bill records about its patient: the date of birth when given;
 * otherwise the age, with the day it was recorded (the patient record keeps the
 * age, not an invented date of birth).
 */
export function draftPatientRecord(
  d: Pick<DeskBillDraft, "dob" | "age">,
  today: string = todayISO(),
): { dob: string; ageYears: number | null; ageAsOf: string } {
  if (d.dob) return { dob: d.dob, ageYears: null, ageAsOf: "" };
  return { dob: "", ageYears: d.age, ageAsOf: d.age === null ? "" : today };
}

/** The age in years a draft stands for on `today`, or null when it has neither. */
export function draftAgeYears(
  d: Pick<DeskBillDraft, "dob" | "age">,
  today: string = todayISO(),
): number | null {
  return patientAgeYears({ dob: d.dob, ageYears: d.age, ageAsOf: today }, today);
}

/** "34 y" for a draft, or a dash. */
export function draftAgeLabel(d: Pick<DeskBillDraft, "dob" | "age">, today?: string): string {
  const years = draftAgeYears(d, today);
  return years === null ? "—" : `${years} y`;
}

/**
 * An existing patient with the same name (ignoring case and spaces) and the same
 * date of birth, so the same person is not registered twice.
 */
export function findPatientFor(
  patients: Record<ID, Pick<Patient, "id" | "name" | "dob" | "ageYears" | "ageAsOf">>,
  name: string,
  d: Pick<DeskBillDraft, "dob" | "age">,
  today: string = todayISO(),
): Pick<Patient, "id" | "name" | "dob" | "ageYears" | "ageAsOf"> | undefined {
  const key = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
  const want = key(name);
  const mine = draftAgeYears(d, today);
  if (mine === null) return undefined;
  return Object.values(patients).find((p) => {
    if (key(p.name ?? "") !== want) return false;
    // Only like matches like: a date of birth must equal the stored one, and an
    // age-only bill matches only an age-only record of the same age today. A wrong
    // merge is worse than a duplicate, so a dated record never takes an age-only bill.
    if (d.dob) return p.dob === d.dob;
    return !p.dob && patientAgeYears(p, today) === mine;
  });
}

/** Round to paise so that sums of rupee amounts never drift. */
export function roundMoney(n: number): number {
  const v = Number.isFinite(n) ? n : 0;
  return Math.round(v * 100) / 100;
}

/** A number as typed: blank, NaN or infinite counts as 0. */
export function toAmount(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

export function lineAmount(item: Pick<DeskBillItem, "quantity" | "rate">): number {
  return roundMoney(toAmount(item.quantity) * toAmount(item.rate));
}

export function subtotal(items: readonly DeskBillItem[]): number {
  return roundMoney(items.reduce((s, it) => s + lineAmount(it), 0));
}

/** Grand total = (subtotal − discount) + tax, never below zero. */
export function grandTotal(items: readonly DeskBillItem[], discount: number, tax: number): number {
  const afterDiscount = subtotal(items) - toAmount(discount);
  return roundMoney(Math.max(0, afterDiscount) + toAmount(tax));
}

/** A line someone has started: it has a description or a rate. Blank rows are ignored. */
export function isUsedLine(it: Pick<DeskBillItem, "description" | "rate">): boolean {
  return it.description.trim() !== "" || toAmount(it.rate) !== 0;
}

/** Plain-language reason the draft cannot be saved, or null when it can. */
export function draftProblem(d: DeskBillDraft, today: string = todayISO()): string | null {
  if (!d.patientName.trim()) return "Enter the name to print on the bill";
  if (!DESK_BILL_GENDERS.some((g) => g.value === d.gender)) return "Choose the gender";
  if (!d.dob && d.age === null) return "Enter the date of birth or the age";
  if (d.dob && !/^\d{4}-\d{2}-\d{2}$/.test(d.dob)) return "Date of birth is not a valid date";
  if (d.dob && d.dob > today) return "Date of birth cannot be in the future";
  if (d.age !== null && (!Number.isInteger(d.age) || d.age < 0 || d.age > 130))
    return "Age must be a whole number of years, 0 to 130";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) return "Pick a bill date";
  if (!BILL_PAYMENT_MODES.includes(d.paymentMode)) return "Choose a payment mode";
  const lines = d.items.filter(isUsedLine);
  if (lines.length === 0) return "Add at least one line";
  for (const it of lines) {
    if (!it.description.trim()) return "Every line needs a description";
    if (toAmount(it.quantity) <= 0) return "Quantity must be more than zero";
    if (toAmount(it.rate) < 0) return "Rate cannot be negative";
  }
  if (toAmount(d.discount) < 0) return "Discount cannot be negative";
  if (toAmount(d.tax) < 0) return "Tax cannot be negative";
  if (toAmount(d.discount) > subtotal(lines)) return "Discount is more than the subtotal";
  return null;
}

/** Next bill number for a year: one more than the highest already used. */
export function nextDeskBillNo(bills: Record<ID, Pick<DeskBill, "number">>, year: number): string {
  const prefix = `${DESK_BILL_PREFIX}-${year}-`;
  let max = 0;
  for (const b of Object.values(bills)) {
    if (!b.number?.startsWith(prefix)) continue;
    const n = Number.parseInt(b.number.slice(prefix.length), 10);
    if (!Number.isNaN(n) && n > max) max = n;
  }
  return `${prefix}${String(max + 1).padStart(4, "0")}`;
}

/** The fields a saved quick bill keeps, in a fixed shape (no derived values). */
export function draftFields(d: DeskBillDraft): DeskBillDraft {
  const paymentMode = d.paymentMode || "Cash";
  return {
    patientName: d.patientName.trim(),
    gender: d.gender,
    dob: d.dob || "",
    age: d.age === null ? null : toAmount(d.age),
    paymentMode,
    utr: paymentMode === "UPI" ? d.utr.trim() : "",
    date: d.date,
    items: d.items.filter(isUsedLine).map((it) => ({
      id: it.id,
      description: it.description.trim(),
      quantity: toAmount(it.quantity),
      rate: toAmount(it.rate),
    })),
    discount: roundMoney(toAmount(d.discount)),
    tax: roundMoney(toAmount(d.tax)),
  };
}

/** True when a saved bill already holds exactly these editable fields. */
export function sameDraft(d: DeskBillDraft, saved: DeskBill | undefined): boolean {
  if (!saved) return false;
  const savedDraft: DeskBillDraft = {
    patientName: saved.patientName,
    date: saved.date,
    items: saved.items,
    discount: saved.discount,
    tax: saved.tax,
    ...draftPatientFields(saved),
  };
  return JSON.stringify(draftFields(d)) === JSON.stringify(draftFields(savedDraft));
}

/** Presets sorted by name, for the picker. */
export function sortedPresets(presets: Record<ID, BillPreset>): BillPreset[] {
  return Object.values(presets).sort((a, b) => a.name.localeCompare(b.name));
}

/** Newest bill numbers first. */
export function recentDeskBills(bills: Record<ID, DeskBill>, limit = 10): DeskBill[] {
  return Object.values(bills)
    .sort((a, b) => (a.number < b.number ? 1 : a.number > b.number ? -1 : 0))
    .slice(0, limit);
}
