"use client";

import { liveQuery } from "dexie";
import { getAccountDatabase, type Fitting } from "../lib/accountDatabase";
import { useEffect, useState, type FormEvent } from "react";

type Order = {
  id: number;
  customer: string;
  garment: string;
  detail: string;
  date: string;
};

const labels = {
  sleeve: "Sleeve length",
  chest: "Chest circumference",
  waist: "Waist circumference",
  length: "Garment length",
} as const;
type Field = keyof typeof labels;
const fields = Object.keys(labels) as Field[];
type Unit = "in" | "cm";
type Values = Record<Field, string>;
const empty: Values = { sleeve: "", chest: "", waist: "", length: "" };

function describe(fit: Fitting) {
  return fields.filter(key => fit.values[key]).map(key =>
    labels[key] + ": " + fit.values[key] + " " + fit.unit
  ).join(", ");
}

function MeasurementBook({ order, userId }: { order: Order; userId: string }) {
  const fittings = getAccountDatabase(userId).fittings;
  const [history, setHistory] = useState<Fitting[]>([]);
  const [unit, setUnit] = useState<Unit>("in");
  const [values, setValues] = useState<Values>({ ...empty });
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const customerKey = order.customer.trim().replace(/\s+/g, " ").toLowerCase();

  useEffect(() => {
    const sub = liveQuery(() => fittings.where("customerKey").equals(customerKey).reverse().toArray())
      .subscribe({
        next: setHistory,
        error: () => setMessage("Measurement history could not be loaded on this device."),
      });
    return () => sub.unsubscribe();
  }, [customerKey, fittings]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const filled = fields.filter(key => values[key].trim());
    if (!filled.length || filled.some(key => !Number.isFinite(Number(values[key])) || Number(values[key]) <= 0)) {
      setMessage("Enter at least one measurement. Each measurement must be greater than zero.");
      return;
    }
    setSaving(true);
    try {
      await fittings.add({
        customerKey, orderId: order.id, garment: order.garment,
        recorded: Date.now(), unit, values: { ...values },
      });
      setValues({ ...empty });
      setMessage("Fitting saved for order #" + order.id + ".");
    } catch {
      setMessage("Could not save this fitting. Your entries are still here.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="mt-3 rounded-xl border p-4">
      <h4 className="font-semibold">Measurement book · {order.customer}</h4>
      <p className="my-2 text-sm">Record finished measurements for {order.garment}, order #{order.id}.</p>
      <form onSubmit={save} className="space-y-3">
        <label className="block text-sm">Unit for this fitting
          <select value={unit} onChange={e => setUnit(e.target.value as Unit)} className="ml-2 rounded border p-1">
            <option value="in">Inches</option><option value="cm">Centimetres</option>
          </select>
        </label>
        <div className="grid grid-cols-2 gap-3">
          {fields.map(key => (
            <label key={key} className="text-sm">{labels[key]} ({unit})
              <input type="number" step="any" min="0" value={values[key]}
                onChange={e => setValues({ ...values, [key]: e.target.value })}
                className="mt-1 w-full rounded border bg-white p-2" />
            </label>
          ))}
        </div>
        <button disabled={saving} className="rounded-full bg-[#173f35] px-4 py-2 text-white">
          {saving ? "Saving…" : "Save fitting"}
        </button>
      </form>
      <p role="status" className="mt-2 text-sm">{message}</p>
      <h5 className="mt-4 font-semibold">Fitting history</h5>
      {!history.length && <p className="text-sm">No saved fittings for this name yet.</p>}
      {history.map(fit => (
        <div key={fit.id} className="mt-2 rounded border bg-white p-3 text-sm">
          <strong>#{fit.orderId} · {fit.garment}</strong> · {new Date(fit.recorded).toLocaleDateString("en-IN")}
          <p>{describe(fit)}</p>
          <button type="button" className="mt-1 underline" onClick={() => {
            setUnit(fit.unit);
            setValues({ ...fit.values });
            setMessage("Copied into the form above. Review and save for order #" + order.id + ".");
          }}>Use for this order</button>
        </div>
      ))}
    </section>
  );
}

export default function OrderTools({ order, userId }: { order: Order; userId: string }) {
  const [open, setOpen] = useState(false);
  const receipt = [
    "Naap Bol | Order #" + order.id, "Customer: " + order.customer,
    "Garment: " + order.garment, "Alteration: " + (order.detail || "—"),
    "Pickup: " + order.date,
  ].join("\n");
  return (
    <div className="w-full border-t pt-3">
      <div className="flex flex-wrap gap-4 text-sm font-semibold text-[#173f35]">
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Close measurement book" : "Measurement book"}
        </button>
        <a target="_blank" rel="noopener noreferrer" href={"https://wa.me/?text=" + encodeURIComponent(receipt)}>
          Share WhatsApp receipt
        </a>
      </div>
      {open && <MeasurementBook order={order} userId={userId} />}
    </div>
  );
}
