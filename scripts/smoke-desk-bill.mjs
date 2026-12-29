/* Smoke test for quick bills on the home page: totals, checks, numbering and presets.
   Compiles the real TS module with the project's tsc and runs assertions. */
import { execFileSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = join(process.cwd(), ".smoke-desk-bill-tmp");
rmSync(dir, { recursive: true, force: true });
execFileSync(
  "npx",
  [
    "tsc",
    "src/lib/hms/desk-bills.ts",
    "src/lib/hms/patient-age.ts",
    "--outDir",
    dir,
    "--rootDir",
    "src",
    "--module",
    "commonjs",
    "--target",
    "es2022",
    "--moduleResolution",
    "node",
    "--skipLibCheck",
    "--strict",
    "--noUncheckedIndexedAccess",
    "--exactOptionalPropertyTypes",
  ],
  { cwd: process.cwd(), stdio: ["ignore", "ignore", "pipe"] },
);
writeFileSync(join(dir, "package.json"), '{"type":"commonjs"}');

const { createRequire } = await import("node:module");
const require = createRequire(import.meta.url);
const db = require(join(dir, "lib/hms/desk-bills.js"));
const pa = require(join(dir, "lib/hms/patient-age.js"));

let failures = 0;
function check(name, ok) {
  console.log(`${ok ? "  ok" : "FAIL"}  ${name}`);
  if (!ok) failures++;
}

const line = (id, description, quantity, rate) => ({ id, description, quantity, rate });
const good = {
  patientName: "  Ravi Kumar ",
  date: "2026-10-11",
  items: [line("a", "OPD consultation", 1, 300), line("b", "Dressing", 2, 75.5)],
  discount: 50,
  tax: 10,
  gender: "F",
  dob: "1990-05-14",
  age: null,
  paymentMode: "Cash",
  utr: "",
};
const TODAY = "2026-10-11";

// Totals: (subtotal − discount) + tax, to the paisa.
check("total: subtotal sums quantity × rate", db.subtotal(good.items) === 451);
check("total: discount then tax", db.grandTotal(good.items, good.discount, good.tax) === 411);
check("total: never below zero before tax", db.grandTotal(good.items, 0, 5) === 456);
check("total: rounds to paise", db.roundMoney(0.1 + 0.2) === 0.3);
check("total: blank or NaN amount counts as zero", db.toAmount("") === 0 && db.toAmount("x") === 0);
check("total: line with blank quantity is zero", db.lineAmount(line("c", "x", 0, 100)) === 0);

// Validation.
check("valid draft has no problem", db.draftProblem(good, TODAY) === null);
check(
  "patient: gender needed",
  db.draftProblem({ ...good, gender: "" }, TODAY) === "Choose the gender",
);
check(
  "patient: date of birth or age needed",
  db.draftProblem({ ...good, dob: "", age: null }, TODAY) === "Enter the date of birth or the age",
);
check(
  "patient: age alone is enough",
  db.draftProblem({ ...good, dob: "", age: 34 }, TODAY) === null,
);
check(
  "patient: date of birth alone is enough",
  db.draftProblem({ ...good, age: null }, TODAY) === null,
);
check(
  "patient: a future date of birth is refused",
  db.draftProblem({ ...good, dob: "2027-01-01" }, TODAY) ===
    "Date of birth cannot be in the future",
);
check(
  "patient: a malformed date of birth is refused",
  db.draftProblem({ ...good, dob: "14/05/1990" }, TODAY) === "Date of birth is not a valid date",
);
check(
  "patient: age must be a whole number",
  db.draftProblem({ ...good, dob: "", age: 2.5 }, TODAY) ===
    "Age must be a whole number of years, 0 to 130",
);
check(
  "patient: age above 130 is refused",
  db.draftProblem({ ...good, dob: "", age: 131 }, TODAY) ===
    "Age must be a whole number of years, 0 to 130",
);
check(
  "payment: an unknown mode is refused",
  db.draftProblem({ ...good, paymentMode: "Barter" }, TODAY) === "Choose a payment mode",
);
check(
  "payment: the list includes UPI",
  db.draftProblem({ ...good, paymentMode: "UPI" }, TODAY) === null,
);
check(
  "payment: UTR is kept only for UPI",
  db.draftFields({ ...good, paymentMode: "Card", utr: "123456789012" }).utr === "",
);
check(
  "payment: UTR is kept for UPI",
  db.draftFields({ ...good, paymentMode: "UPI", utr: " 123456789012 " }).utr === "123456789012",
);
check(
  "age: a draft with a date of birth stores the date, not an age",
  JSON.stringify(db.draftPatientRecord({ dob: "1990-05-14", age: 30 }, TODAY)) ===
    JSON.stringify({ dob: "1990-05-14", ageYears: null, ageAsOf: "" }),
);
check(
  "age: a draft with only an age stores the age and the day it was given",
  JSON.stringify(db.draftPatientRecord({ dob: "", age: 34 }, TODAY)) ===
    JSON.stringify({ dob: "", ageYears: 34, ageAsOf: TODAY }),
);
check(
  "age: the bill shows the age given",
  db.draftAgeLabel({ dob: "", age: 34 }, TODAY) === "34 y",
);
check(
  "age: the bill shows the age from a date of birth",
  db.draftAgeLabel({ dob: "1992-03-01", age: null }, TODAY) === "34 y",
);
check(
  "age: no date and no age shows a dash",
  db.draftAgeLabel({ dob: "", age: null }, TODAY) === "—",
);
check(
  "age: an age given a year ago is one year older now",
  pa.patientAgeYears({ dob: "", ageYears: 34, ageAsOf: "2025-10-11" }, "2026-10-11") === 35,
);
check(
  "age: an age given on 1 Oct is still that age before the birthday",
  pa.patientAgeYears({ dob: "", ageYears: 34, ageAsOf: "2026-10-01" }, "2026-09-30") === 33,
);
check(
  "age: a date of birth wins over a recorded age",
  pa.patientAgeYears({ dob: "1990-05-14", ageYears: 10, ageAsOf: TODAY }, TODAY) === 36,
);
check(
  "age: nothing recorded is unknown",
  pa.patientAgeYears({ dob: "", ageYears: null, ageAsOf: "" }, TODAY) === null,
);
check("age: age label dash when unknown", pa.patientAgeLabel({ dob: "" }, TODAY) === "—");
check(
  "age: 0 to 130 whole years only",
  pa.ageProblem(2.5) !== null &&
    pa.ageProblem(131) !== null &&
    pa.ageProblem(0) === null &&
    pa.ageProblem(130) === null,
);
const pats = {
  p1: { id: "p1", name: "Ravi  Kumar", dob: "1990-05-14" },
  p2: { id: "p2", name: "Ravi Kumar", dob: "1980-02-02" },
  p3: { id: "p3", name: "Meena Devi", dob: "", ageYears: 34, ageAsOf: TODAY },
};
check(
  "patients: same name and date of birth is the same patient",
  db.findPatientFor(pats, "ravi kumar", { dob: "1990-05-14", age: null }, TODAY)?.id === "p1",
);
check(
  "patients: same name, other date of birth is a new patient",
  db.findPatientFor(pats, "Ravi Kumar", { dob: "1995-01-01", age: null }, TODAY) === undefined,
);
check(
  "patients: a different name is a new patient",
  db.findPatientFor(pats, "Asha Rao", { dob: "1990-05-14", age: null }, TODAY) === undefined,
);
check(
  "patients: same name and age (no date of birth) is the same patient",
  db.findPatientFor(pats, "meena devi", { dob: "", age: 34 }, TODAY)?.id === "p3",
);
check(
  "patients: same name with a different age is a new patient",
  db.findPatientFor(pats, "Meena Devi", { dob: "", age: 35 }, TODAY) === undefined,
);
check(
  "patients: a date of birth is not matched to an age-only record (a new record is made)",
  db.findPatientFor(pats, "Meena Devi", { dob: "1992-03-01", age: null }, TODAY) === undefined,
);
check(
  "patients: an age-only bill is not matched to a dated record, even at the same age",
  db.findPatientFor(pats, "Ravi Kumar", { dob: "", age: 36 }, TODAY) === undefined,
);
check(
  "validation: name needed",
  db.draftProblem({ ...good, patientName: "   " }, TODAY) === "Enter the name to print on the bill",
);
check(
  "validation: date needed",
  db.draftProblem({ ...good, date: "" }, TODAY) === "Pick a bill date",
);
check(
  "validation: a blank row is ignored",
  db.draftProblem({ ...good, items: [...good.items, line("d", "", 1, 0)] }, TODAY) === null,
);
check(
  "validation: no used line refused",
  db.draftProblem({ ...good, items: [line("d", "", 1, 0)] }, TODAY) === "Add at least one line",
);
check(
  "validation: a rate with no description refused",
  db.draftProblem({ ...good, items: [line("d", "", 1, 40)] }, TODAY) ===
    "Every line needs a description",
);
check(
  "validation: quantity above zero",
  db.draftProblem({ ...good, items: [line("d", "x", 0, 40)] }, TODAY) ===
    "Quantity must be more than zero",
);
check(
  "validation: negative rate refused",
  db.draftProblem({ ...good, items: [line("d", "x", 1, -5)] }, TODAY) === "Rate cannot be negative",
);
check(
  "validation: discount above subtotal refused",
  db.draftProblem({ ...good, discount: 999 }, TODAY) === "Discount is more than the subtotal",
);
check(
  "validation: negative tax refused",
  db.draftProblem({ ...good, tax: -1 }, TODAY) === "Tax cannot be negative",
);

// Numbering: KEGH-<year>-NNNN, one more than the highest used that year.
check("numbering: first bill of the year", db.nextDeskBillNo({}, 2026) === "KEGH-2026-0001");
const used = {
  a: { number: "KEGH-2026-0007" },
  b: { number: "KEGH-2026-0002" },
  c: { number: "KEGH-2025-0030" },
};
check(
  "numbering: next after the highest of that year",
  db.nextDeskBillNo(used, 2026) === "KEGH-2026-0008",
);
check("numbering: a new year starts again", db.nextDeskBillNo(used, 2027) === "KEGH-2027-0001");
check(
  "numbering: four digits",
  db.nextDeskBillNo({ a: { number: "KEGH-2026-0099" } }, 2026) === "KEGH-2026-0100",
);

// Saving keeps only the editable fields, trimmed and without blank rows.
const fields = db.draftFields({
  ...good,
  items: [...good.items, line("d", "  ", 1, 0)],
});
check("save: name is trimmed", fields.patientName === "Ravi Kumar");
check("save: blank rows are dropped", fields.items.length === 2);
check(
  "save: amounts stored as numbers",
  fields.items[1].quantity === 2 && fields.items[1].rate === 75.5,
);

// Autosave: a saved bill is rewritten only when its editable fields differ.
const saved = { id: "s1", number: "KEGH-2026-0001", createdAt: 1, ...fields };
check("autosave: identical bill is not rewritten", db.sameDraft(fields, saved));
check(
  "autosave: an edit is written",
  !db.sameDraft(
    { ...fields, items: [line("a", "OPD consultation", 1, 350), fields.items[1]] },
    saved,
  ),
);
check("autosave: no saved record means not the same", !db.sameDraft(fields, undefined));

// Presets: alphabetical, and the recent list is newest number first.
const presets = {
  p2: { id: "p2", name: "Dressing pack", items: [], discount: 0, tax: 0, createdAt: 2 },
  p1: { id: "p1", name: "OPD consultation", items: [], discount: 0, tax: 0, createdAt: 1 },
  p3: { id: "p3", name: "Certificate", items: [], discount: 0, tax: 0, createdAt: 3 },
};
check(
  "presets: sorted by name",
  db
    .sortedPresets(presets)
    .map((p) => p.name)
    .join("|") === "Certificate|Dressing pack|OPD consultation",
);
const bills = {
  a: { ...saved, id: "a", number: "KEGH-2026-0002" },
  b: { ...saved, id: "b", number: "KEGH-2026-0010" },
  c: { ...saved, id: "c", number: "KEGH-2026-0009" },
};
check(
  "recent: newest number first",
  db
    .recentDeskBills(bills, 2)
    .map((b) => b.number)
    .join("|") === "KEGH-2026-0010|KEGH-2026-0009",
);

// The draft kept on this device: it survives a reload, and damaged data is ignored.
const kept = {
  id: null,
  number: "",
  patientName: "Ravi Kumar",
  date: "2026-10-11",
  items: [line("a", "OPD consultation", 1, 300)],
  discount: 0,
  tax: 0,
};
const back = db.parseStoredDraft(JSON.stringify(kept));
check("draft: a stored draft comes back", back !== null && back.patientName === "Ravi Kumar");
check("draft: its lines come back", back.items.length === 1 && back.items[0].rate === 300);
check("draft: nothing stored means no draft", db.parseStoredDraft(null) === null);
check("draft: broken JSON is ignored", db.parseStoredDraft("{not json") === null);
check("draft: a non-object is ignored", db.parseStoredDraft("42") === null);
check(
  "draft: a bad date is ignored",
  db.parseStoredDraft(JSON.stringify({ ...kept, date: "11/10/2026" })) === null,
);
check(
  "draft: missing lines is ignored",
  db.parseStoredDraft(JSON.stringify({ ...kept, items: "x" })) === null,
);
const savedDraft = db.parseStoredDraft(
  JSON.stringify({ ...kept, id: "s9", number: "KEGH-2026-0003" }),
);
check(
  "draft: a saved bill keeps its id and number",
  savedDraft.id === "s9" && savedDraft.number === "KEGH-2026-0003",
);
const emptyLines = db.parseStoredDraft(JSON.stringify({ ...kept, items: [] }), () => "new-id");
check(
  "draft: no lines gets one blank line",
  emptyLines.items.length === 1 && emptyLines.items[0].id === "new-id",
);
const junk = db.parseStoredDraft(
  JSON.stringify({ ...kept, items: [null, "x", line("b", "Dressing", "2", "75.5")] }),
);
check(
  "draft: junk lines are dropped and numbers are read",
  junk.items.length === 1 && junk.items[0].quantity === 2 && junk.items[0].rate === 75.5,
);

console.log(
  failures === 0 ? "\nAll quick bill smoke tests passed." : `\n${failures} test(s) FAILED`,
);
rmSync(dir, { recursive: true, force: true });
if (failures > 0) process.exit(1);
