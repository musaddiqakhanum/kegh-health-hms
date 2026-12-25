/**
 * Quick bills raised from the home page: totals, checks and numbering.
 * Pure functions only, so the device and the smoke tests share them.
 *
 * A quick bill is not a patient bill. It has no patient, visit or payment
 * record, so it never changes billing totals, collections or dues.
 */
import type { BillPreset, DeskBill, DeskBillItem, ID } from "./types";

export const DESK_BILL_PREFIX = "KEGH";

/** The editable parts of a quick bill (what a preset stores too). */
export interface DeskBillDraft {
  patientName: string;
  date: string;
  items: DeskBillItem[];
  discount: number;
  tax: number;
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
export function draftProblem(d: DeskBillDraft): string | null {
  if (!d.patientName.trim()) return "Enter the name to print on the bill";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d.date)) return "Pick a bill date";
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
  return {
    patientName: d.patientName.trim(),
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
  return JSON.stringify(draftFields(d)) === JSON.stringify(draftFields(saved));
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
