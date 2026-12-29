import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FilePlus, Printer, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { useHms } from "@/lib/hms/store";
import { ageFromDob, fmtDate, money, todayISO } from "@/lib/hms/format";
import { nextMrn } from "@/lib/hms/mrn";
import { roleMayWrite } from "@/lib/hms/field-rules";
import { useSession } from "@/lib/hms/useSession";
import {
  DESK_BILL_GENDERS,
  QUICK_BILL_DRAFT_KEY,
  draftDob,
  draftPatientFields,
  findPatientFor,
  localISODate,
  parseStoredDraft,
  draftFields,
  draftProblem,
  grandTotal,
  isUsedLine,
  lineAmount,
  nextDeskBillNo,
  recentDeskBills,
  sameDraft,
  sortedPresets,
  subtotal,
  toAmount,
  type QuickBillDraft,
} from "@/lib/hms/desk-bills";
import {
  BILL_PAYMENT_MODES,
  type BillPreset,
  type DeskBill,
  type DeskBillItem,
  type Patient,
} from "@/lib/hms/types";
import { Button, Card, DataTable, Field, Input, Select, Td } from "./ui";
import { PrintOverlay } from "./PrintOverlay";
import { confirmDelete } from "./pickers";

type Draft = QuickBillDraft;

const newLine = (): DeskBillItem => ({
  id: crypto.randomUUID(),
  description: "",
  quantity: 1,
  rate: 0,
});

function blankDraft(): Draft {
  return {
    id: null,
    number: "",
    patientName: "",
    date: todayISO(),
    items: [newLine()],
    discount: 0,
    tax: 0,
    gender: "",
    dob: "",
    age: null,
    paymentMode: "Cash",
    utr: "",
  };
}

/** The draft kept on this device from last time, or a blank bill. */
function loadDraft(): Draft {
  if (typeof window === "undefined") return blankDraft();
  try {
    const restored = parseStoredDraft(window.localStorage.getItem(QUICK_BILL_DRAFT_KEY), () =>
      crypto.randomUUID(),
    );
    return restored ?? blankDraft();
  } catch {
    return blankDraft();
  }
}

/** A draft is worth a warning before it is thrown away: it has a name or a used line. */
const hasContent = (d: Draft) => d.patientName.trim() !== "" || d.items.some(isUsedLine);

/** Blank for zero, so a cleared field stays empty while typing. */
const shown = (n: number) => (n === 0 ? "" : String(n));

/**
 * Quick bill for the home page. Lines, discount and tax can be changed at any
 * time and the total follows at once. Press "Save bill" to number it; a saved
 * bill is then saved again after each edit. Shared by all staff through the
 * room's sync and the Google Drive backup.
 */
export function DeskBillCard() {
  const { state, settings, upsert, remove } = useHms();
  const { user } = useSession();
  const role = user ? user.role : settings.role;
  const [draft, setDraft] = useState<Draft>(loadDraft);
  const [presetId, setPresetId] = useState("");
  const [presetName, setPresetName] = useState("");
  const [printing, setPrinting] = useState(false);

  // Keep the bill on screen on this device, so a reload or a visit elsewhere does not lose it.
  useEffect(() => {
    try {
      window.localStorage.setItem(QUICK_BILL_DRAFT_KEY, JSON.stringify(draft));
    } catch {
      // Storage full or blocked: the bill stays on screen; saving it still works.
    }
  }, [draft]);

  const stored = draft.id ? state.deskBills[draft.id] : undefined;
  const problem = draftProblem(draft);
  const total = grandTotal(draft.items, draft.discount, draft.tax);
  const presets = useMemo(() => sortedPresets(state.billPresets), [state.billPresets]);
  const recent = useMemo(() => recentDeskBills(state.deskBills, 8), [state.deskBills]);

  // Write a saved bill when its editable fields differ from the stored record.
  // The number is written too, so a bill recreated from a restored draft keeps it.
  const writeBill = useCallback(
    (d: Draft, current: DeskBill | undefined) => {
      if (!d.id || draftProblem(d) || sameDraft(d, current)) return;
      upsert<DeskBill>("deskBills", { id: d.id, number: d.number, ...draftFields(d) });
    },
    [upsert],
  );

  // Autosave: a saved bill is written again shortly after each edit, once it is complete.
  useEffect(() => {
    const t = window.setTimeout(() => writeBill(draft, stored), 400);
    return () => window.clearTimeout(t);
  }, [draft, stored, writeBill]);

  // Latest state for the unmount flush below.
  const latest = useRef({ draft, stored });
  useEffect(() => {
    latest.current = { draft, stored };
  }, [draft, stored]);

  // Leaving the page within the autosave pause must not lose the last edit.
  useEffect(
    () => () => {
      const { draft: d, stored: s } = latest.current;
      writeBill(d, s);
    },
    [writeBill],
  );

  const patch = (p: Partial<Draft>) => setDraft((d) => ({ ...d, ...p }));
  const setLine = (lineId: string, p: Partial<DeskBillItem>) =>
    setDraft((d) => ({
      ...d,
      items: d.items.map((it) => (it.id === lineId ? { ...it, ...p } : it)),
    }));
  const removeLine = (lineId: string) =>
    setDraft((d) => ({
      ...d,
      items: d.items.length > 1 ? d.items.filter((it) => it.id !== lineId) : [newLine()],
    }));

  const startNew = () => {
    if (
      !draft.id &&
      hasContent(draft) &&
      !window.confirm("Discard the unsaved draft and start a new bill?")
    ) {
      return;
    }
    writeBill(draft, stored);
    setDraft(blankDraft());
  };

  const saveNew = () => {
    const why = draftProblem(draft);
    if (why) {
      toast.error(why);
      return;
    }
    const year = Number(draft.date.slice(0, 4));
    const number = nextDeskBillNo(state.deskBills, year);
    const fields = draftFields(draft);
    const dob = draftDob(fields);
    // The same name and date of birth is the same patient; otherwise register one,
    // if this role may write patient records (the room would refuse it otherwise).
    let patientId = "";
    const existing = findPatientFor(state.patients, fields.patientName, dob);
    let registerRefused = false;
    if (existing) {
      patientId = existing.id;
    } else if (roleMayWrite(role, "patients", ["name", "dob", "gender", "mrn"])) {
      patientId = upsert<Patient>("patients", {
        name: fields.patientName,
        dob,
        gender: fields.gender,
        mrn: nextMrn(state),
        phone: "",
        address: "",
        fatherName: "",
        bloodGroup: "",
        allergies: "",
        doctor: "",
      } as Patient);
    } else {
      registerRefused = true;
    }
    const id = upsert<DeskBill>("deskBills", { number, ...fields, patientId });
    patch({ id, number });
    toast.success(`Bill ${number} saved`);
    if (registerRefused) {
      toast.warning(
        "Patient not registered: this role cannot add patients. Ask Reception to add them.",
      );
    }
  };

  const openBill = (b: DeskBill) => {
    if (b.id === draft.id) return;
    if (
      !draft.id &&
      hasContent(draft) &&
      !window.confirm("Discard the unsaved draft and open this bill?")
    ) {
      return;
    }
    // Finish the edit on the bill being left before its autosave pause ends.
    writeBill(draft, stored);
    setDraft({
      id: b.id,
      number: b.number,
      patientName: b.patientName,
      date: b.date,
      items: b.items.map((it) => ({ ...it })),
      discount: b.discount,
      tax: b.tax,
      ...draftPatientFields(b),
    });
  };

  const loadPreset = () => {
    const p = state.billPresets[presetId];
    if (!p) {
      toast.error("Choose a preset first");
      return;
    }
    patch({
      items: p.items.map((it) => ({ ...it, id: crypto.randomUUID() })),
      discount: p.discount,
      tax: p.tax,
    });
    toast.success(`Preset "${p.name}" loaded`);
  };

  const savePreset = () => {
    const name = presetName.trim();
    if (!name) {
      toast.error("Give the preset a name");
      return;
    }
    const fields = draftFields(draft);
    if (fields.items.length === 0) {
      toast.error("Add at least one line before saving a preset");
      return;
    }
    // A preset with the same name is replaced, so names stay unique.
    const existing = presets.find((p) => p.name.toLowerCase() === name.toLowerCase());
    const id = upsert<BillPreset>("billPresets", {
      ...(existing ? { id: existing.id } : {}),
      name,
      items: fields.items,
      discount: fields.discount,
      tax: fields.tax,
    });
    setPresetId(id);
    setPresetName("");
    toast.success(existing ? `Preset "${name}" updated` : `Preset "${name}" saved`);
  };

  const deletePreset = () => {
    const p = state.billPresets[presetId];
    if (!p) {
      toast.error("Choose a preset first");
      return;
    }
    if (!confirmDelete(`preset "${p.name}"`)) return;
    remove("billPresets", p.id);
    setPresetId("");
  };

  const lines = draft.items.filter(isUsedLine);

  let status: string;
  if (draft.id) {
    status = problem ? `Not saved: ${problem}` : `Saved. Edits save automatically.`;
  } else {
    status = "Draft. Press Save bill to give it a number. The draft stays on this device.";
  }

  return (
    <Card className="p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
            Quick bill
          </h3>
          <p className="text-xs text-muted-foreground">
            {draft.number ? `Bill ${draft.number}` : "New bill"} · Date {fmtDate(draft.date)} ·{" "}
            {status}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={startNew}>
            <FilePlus className="h-4 w-4" /> New bill
          </Button>
          <Button variant="outline" onClick={() => setPrinting(true)}>
            <Printer className="h-4 w-4" /> Print
          </Button>
          {draft.id ? null : (
            <Button onClick={saveNew}>
              <Save className="h-4 w-4" /> Save bill
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Name on bill" required>
          <Input
            value={draft.patientName}
            onChange={(e) => patch({ patientName: e.target.value })}
            placeholder="As it should print on the bill"
          />
        </Field>
        <Field label="Bill date" required>
          <Input type="date" value={draft.date} onChange={(e) => patch({ date: e.target.value })} />
        </Field>
      </div>

      <div className="mt-3 grid gap-3 md:grid-cols-3">
        <Field label="Gender" required>
          <Select value={draft.gender} onChange={(e) => patch({ gender: e.target.value })}>
            <option value="">Choose…</option>
            {DESK_BILL_GENDERS.map((g) => (
              <option key={g.value} value={g.value}>
                {g.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Date of birth">
          <Input
            type="date"
            max={todayISO()}
            value={draft.dob}
            onChange={(e) => patch({ dob: e.target.value })}
          />
        </Field>
        <Field label="Age (years)">
          <Input
            type="number"
            min={0}
            max={130}
            placeholder="If no date of birth"
            value={draft.age === null ? "" : String(draft.age)}
            onChange={(e) => patch({ age: e.target.value === "" ? null : Number(e.target.value) })}
          />
        </Field>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Enter the date of birth or the age. One of them is enough; the date of birth is kept when
        both are given. Name, gender and date of birth (or age) are saved as the patient.
      </p>

      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <Field label="Payment mode">
          <Select
            value={draft.paymentMode}
            onChange={(e) => patch({ paymentMode: e.target.value })}
          >
            {BILL_PAYMENT_MODES.map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </Select>
        </Field>
        {draft.paymentMode === "UPI" ? (
          <Field label="UTR number">
            <Input
              value={draft.utr}
              onChange={(e) => patch({ utr: e.target.value })}
              placeholder="UTR from the UPI payment"
            />
          </Field>
        ) : null}
      </div>

      <div className="mt-4 space-y-2">
        <div className="hidden gap-2 text-xs font-medium uppercase text-muted-foreground md:grid md:grid-cols-[1fr_6rem_8rem_8rem_2.5rem]">
          <span>Description</span>
          <span>Qty</span>
          <span>Rate (₹)</span>
          <span className="text-right">Amount</span>
          <span />
        </div>
        {draft.items.map((it, i) => (
          <div
            key={it.id}
            className="grid grid-cols-2 gap-2 md:grid-cols-[1fr_6rem_8rem_8rem_2.5rem]"
          >
            <Input
              aria-label={`Line ${i + 1} description`}
              className="col-span-2 md:col-span-1"
              value={it.description}
              onChange={(e) => setLine(it.id, { description: e.target.value })}
              placeholder="Item or service"
            />
            <Input
              aria-label={`Line ${i + 1} quantity`}
              placeholder="Qty"
              type="number"
              min="0"
              step="1"
              value={shown(it.quantity)}
              onChange={(e) => setLine(it.id, { quantity: toAmount(e.target.value) })}
            />
            <Input
              aria-label={`Line ${i + 1} rate`}
              placeholder="Rate (₹)"
              type="number"
              min="0"
              step="0.01"
              value={shown(it.rate)}
              onChange={(e) => setLine(it.id, { rate: toAmount(e.target.value) })}
            />
            <div className="flex items-center justify-end text-sm font-medium tabular-nums">
              {money(lineAmount(it))}
            </div>
            <Button
              variant="ghost"
              aria-label={`Remove line ${i + 1}`}
              className="px-2"
              onClick={() => removeLine(it.id)}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        ))}
        <Button variant="outline" onClick={() => patch({ items: [...draft.items, newLine()] })}>
          Add line
        </Button>
      </div>

      <div className="mt-4 grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Discount (₹)">
            <Input
              type="number"
              min="0"
              step="0.01"
              value={shown(draft.discount)}
              onChange={(e) => patch({ discount: toAmount(e.target.value) })}
            />
          </Field>
          <Field label="Tax (₹)">
            <Input
              type="number"
              min="0"
              step="0.01"
              value={shown(draft.tax)}
              onChange={(e) => patch({ tax: toAmount(e.target.value) })}
            />
          </Field>
        </div>
        <div />
        <div className="text-right text-sm">
          <p className="text-muted-foreground">Subtotal {money(subtotal(draft.items))}</p>
          <p className="text-lg font-semibold">Total {money(total)}</p>
        </div>
      </div>

      <div className="mt-5 rounded-md border border-border bg-muted/30 p-3">
        <p className="mb-2 text-sm font-medium">Presets</p>
        <div className="grid gap-2 md:grid-cols-[1fr_auto_auto] md:items-end">
          <Field label="Load a preset">
            <Select value={presetId} onChange={(e) => setPresetId(e.target.value)}>
              <option value="">Choose a preset…</option>
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </Select>
          </Field>
          <Button variant="outline" onClick={loadPreset} disabled={!presetId}>
            Load
          </Button>
          <Button variant="ghost" onClick={deletePreset} disabled={!presetId}>
            <Trash2 className="h-4 w-4" /> Delete preset
          </Button>
        </div>
        <div className="mt-3 grid gap-2 md:grid-cols-[1fr_auto] md:items-end">
          <Field label="Save the current lines as a preset">
            <Input
              value={presetName}
              onChange={(e) => setPresetName(e.target.value)}
              placeholder="e.g. OPD consultation"
            />
          </Field>
          <Button variant="outline" onClick={savePreset}>
            Save preset
          </Button>
        </div>
      </div>

      <div className="mt-5">
        <h4 className="mb-2 text-sm font-semibold text-muted-foreground">Recent quick bills</h4>
        <DataTable
          columns={["Bill no.", "Name on bill", "Date", "Amount"]}
          rowCount={recent.length}
          empty="No quick bills yet"
        >
          {recent.map((b) => (
            <tr key={b.id} className="cursor-pointer hover:bg-muted/50" onClick={() => openBill(b)}>
              <Td>{b.number}</Td>
              <Td>{b.patientName}</Td>
              <Td>{fmtDate(b.date)}</Td>
              <Td>{money(grandTotal(b.items, b.discount, b.tax))}</Td>
            </tr>
          ))}
        </DataTable>
      </div>

      <PrintOverlay open={printing} title="Bill" onClose={() => setPrinting(false)}>
        <h2 className="mb-2 text-lg font-bold">Bill {draft.number || "(not numbered yet)"}</h2>
        <p className="mb-2 text-sm">
          <strong>Name:</strong> {draft.patientName || "—"} &nbsp; <strong>Date:</strong>{" "}
          {fmtDate(draft.date)}
        </p>
        <p className="mb-4 text-sm">
          <strong>Gender:</strong>{" "}
          {DESK_BILL_GENDERS.find((g) => g.value === draft.gender)?.label ?? "—"} &nbsp;
          <strong>Age:</strong>{" "}
          {draft.dob ? ageFromDob(draft.dob) : draft.age !== null ? `${draft.age} y` : "—"}
          {draft.dob ? ` (born ${fmtDate(draft.dob)})` : ""} &nbsp; <strong>Paid by:</strong>{" "}
          {draft.paymentMode}
          {draft.paymentMode === "UPI" && draft.utr ? ` · UTR ${draft.utr}` : ""}
        </p>
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-400 text-left">
              <th className="py-1">Description</th>
              <th className="py-1 text-right">Qty</th>
              <th className="py-1 text-right">Rate</th>
              <th className="py-1 text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((it) => (
              <tr key={it.id} className="border-b border-slate-200">
                <td className="py-1">{it.description}</td>
                <td className="py-1 text-right">{it.quantity}</td>
                <td className="py-1 text-right">{money(it.rate)}</td>
                <td className="py-1 text-right">{money(lineAmount(it))}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="mt-4 ml-auto w-64 text-sm">
          <p className="flex justify-between">
            <span>Subtotal</span>
            <span>{money(subtotal(draft.items))}</span>
          </p>
          <p className="flex justify-between">
            <span>Discount</span>
            <span>{money(draft.discount)}</span>
          </p>
          <p className="flex justify-between">
            <span>Tax</span>
            <span>{money(draft.tax)}</span>
          </p>
          <p className="flex justify-between border-t border-slate-400 pt-1 font-bold">
            <span>Total</span>
            <span>{money(total)}</span>
          </p>
        </div>
      </PrintOverlay>
    </Card>
  );
}
