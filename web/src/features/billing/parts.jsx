import { useEffect, useState } from "react";
import { FileText, Pencil, Plus, Trash2 } from "lucide-react";
import { Link } from "react-router-dom";

import { api } from "@/api/client";
import { useAction, useCan, useClients } from "@/api/hooks";
import { useConfirm } from "@/app/confirm";
import { formatDate } from "@/lib/format";
import { formatINR } from "@/lib/utils";
import { DataTable } from "@/shared/data-table";
import { Field } from "@/shared/page";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/ui/dialog";
import { Input } from "@/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/select";

import { periodLabel } from "./deal";

const INVOICE_STATUS = {
  draft: { label: "Draft", variant: "outline" },
  issued: { label: "Issued", variant: "default" },
  paid: { label: "Paid", variant: "success" },
  void: { label: "Void", variant: "secondary" },
};

export function InvoiceStatus({ invoice }) {
  if (invoice.overdue) return <Badge variant="destructive">Overdue</Badge>;
  const s = INVOICE_STATUS[invoice.status] ?? { label: invoice.status, variant: "outline" };
  return <Badge variant={s.variant}>{s.label}</Badge>;
}

const INVALIDATE = ["invoices", "invoice", "payments", "billing-summary", "clients", "client", "enforce-preview", "statement", "earnings", "billing-runs"];

/** What an invoice is for: its days, its month, or one-off. */
export const invoiceFor = (i) => (i.period?.from ? periodLabel(i.period.from, i.period.to) : i.month ?? "One-off");

/** Invoices with their actions (issue, void, record a payment). */
export function InvoiceTable({ invoices = [], loading, showClient = true }) {
  const can = useCan();
  const confirm = useConfirm();
  const [paying, setPaying] = useState(null);
  const [editing, setEditing] = useState(null);
  const issue = useAction((id) => api.post(`invoices/${id}/issue`), { invalidate: INVALIDATE, success: "Invoice issued." });
  const voidIt = useAction((id) => api.post(`invoices/${id}/void`), { invalidate: INVALIDATE, success: "Invoice voided." });

  const columns = [
    { key: "number", header: "Invoice", cell: (i) => <span className="font-mono text-xs">{i.number}</span> },
    showClient && { key: "client", header: "Client", cell: (i) => <span className="font-medium">{i.client_name}</span> },
    { key: "month", header: "For", cell: (i) => <div className="text-xs"><p className="whitespace-nowrap font-medium">{invoiceFor(i)}</p><p className="text-muted-foreground">{i.cycle === "weekly" ? "Weekly" : i.cycle === "monthly" || i.month ? "Monthly" : i.cycle === "period" ? "Period" : "One-off"}</p></div> },
    {
      key: "lines",
      header: "Lines",
      cell: (i) => (
        <ul className="space-y-0.5 text-xs text-muted-foreground">
          {i.lines.map((l, n) => (
            <li key={n}>
              {l.label}: <span className="text-foreground">{formatINR(l.amount)}</span>
            </li>
          ))}
        </ul>
      ),
    },
    { key: "total", header: "Total", className: "text-right tabular-nums", cell: (i) => formatINR(i.total) },
    { key: "balance", header: "Balance", className: "text-right tabular-nums", cell: (i) => (i.status === "issued" ? formatINR(i.balance) : "—") },
    { key: "due", header: "Due", cell: (i) => formatDate(i.due_at) },
    { key: "status", header: "Status", cell: (i) => <InvoiceStatus invoice={i} /> },
    can("billing.manage") && {
      key: "actions",
      header: "",
      className: "text-right",
      cell: (i) => (
        <div className="flex justify-end gap-1.5">
          <Button size="sm" variant="ghost" asChild>
            <Link to={`/billing/invoices/${i.id}`} onClick={(e) => e.stopPropagation()} title="View / print">
              <FileText />
            </Link>
          </Button>
          {i.status === "draft" && (
            <Button size="sm" variant="ghost" onClick={() => setEditing(i)} title="Edit the draft">
              <Pencil />
            </Button>
          )}
          {i.status === "draft" && (
            <Button size="sm" onClick={() => issue.mutate(i.id)} loading={issue.isPending && issue.variables === i.id}>
              Issue
            </Button>
          )}
          {i.status === "issued" && (
            <Button size="sm" variant="success" onClick={() => setPaying(i)}>
              Record payment
            </Button>
          )}
          {["draft", "issued"].includes(i.status) && !(i.paid_amount > 0) && (
            <Button size="sm" variant="ghost" onClick={async () => (await confirm({ title: `Void ${i.number}?`, description: "It stays on record as void.", tone: "danger", confirmLabel: "Void" })) && voidIt.mutate(i.id)}>
              Void
            </Button>
          )}
        </div>
      ),
    },
  ].filter(Boolean);

  return (
    <>
      <DataTable columns={columns} rows={invoices} loading={loading} rowKey={(i) => i.id} empty="No invoices" />
      <PaymentDialog open={Boolean(paying)} onOpenChange={(o) => !o && setPaying(null)} invoice={paying} />
      <EditInvoiceDialog open={Boolean(editing)} onOpenChange={(o) => !o && setEditing(null)} invoice={editing} />
    </>
  );
}

/** Records money received from a client, against an invoice or on account. */
export function PaymentDialog({ open, onOpenChange, invoice, clientId }) {
  const [form, setForm] = useState({ amount: "", method: "bank", reference: "", received_at: "", note: "" });
  useEffect(() => {
    if (open) setForm({ amount: invoice ? String(invoice.balance) : "", method: "bank", reference: "", received_at: new Date().toISOString().slice(0, 10), note: "" });
  }, [open, invoice]);
  const save = useAction(() => api.post("payments", { client: invoice?.client ?? clientId, invoice: invoice?.id, amount: Number(form.amount), method: form.method, reference: form.reference, received_at: form.received_at, note: form.note }), { invalidate: INVALIDATE });
  const submit = async (e) => {
    e.preventDefault();
    if (await save.mutateAsync().catch(() => null)) onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Record a payment</DialogTitle>
          <DialogDescription>{invoice ? `${invoice.number} · ${invoice.client_name || ""} · balance ${formatINR(invoice.balance)}` : "Money received on account."}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Amount">
              <Input type="number" step="0.01" min="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} required />
            </Field>
            <Field label="Received on">
              <Input type="date" value={form.received_at} onChange={(e) => setForm({ ...form, received_at: e.target.value })} />
            </Field>
            <Field label="Method">
              <Select value={form.method} onValueChange={(v) => setForm({ ...form, method: v })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {["bank", "upi", "crypto", "cash", "other"].map((m) => (
                    <SelectItem key={m} value={m}>
                      {m.toUpperCase()}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Reference (UTR, tx id)">
              <Input value={form.reference} onChange={(e) => setForm({ ...form, reference: e.target.value })} />
            </Field>
          </div>
          <Field label="Note">
            <Input value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
          </Field>
          <p className="text-xs text-muted-foreground">If the panel is locked for an unpaid invoice and nothing else is overdue, it is reopened.</p>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="success" loading={save.isPending}>
              Record
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** A one-off invoice: setup fee, a sale instalment, custom work. */
export function OneOffInvoiceDialog({ open, onOpenChange, clientId }) {
  const { data: clients = [] } = useClients();
  const [client, setClient] = useState(clientId ?? "");
  const [lines, setLines] = useState([{ label: "", amount: "" }]);
  const [note, setNote] = useState("");
  useEffect(() => {
    if (open) {
      setClient(clientId ?? "");
      setLines([{ label: "", amount: "" }]);
      setNote("");
    }
  }, [open, clientId]);
  const save = useAction(() => api.post("invoices", { client, lines: lines.map((l) => ({ label: l.label, amount: Number(l.amount) })), note }), { invalidate: INVALIDATE, success: "Draft invoice made." });
  const submit = async (e) => {
    e.preventDefault();
    if (await save.mutateAsync().catch(() => null)) onOpenChange(false);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>One-off invoice</DialogTitle>
          <DialogDescription>Made as a draft; issue it when it is ready to send.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          {!clientId && (
            <Field label="Client">
              <Select value={client} onValueChange={setClient}>
                <SelectTrigger>
                  <SelectValue placeholder="Choose a client" />
                </SelectTrigger>
                <SelectContent>
                  {clients.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          <div className="space-y-2">
            {lines.map((line, i) => (
              <div key={i} className="flex gap-2">
                <Input placeholder="Description" value={line.label} onChange={(e) => setLines(lines.map((l, n) => (n === i ? { ...l, label: e.target.value } : l)))} required />
                <Input className="w-36" type="number" step="0.01" min="0.01" placeholder="Amount" value={line.amount} onChange={(e) => setLines(lines.map((l, n) => (n === i ? { ...l, amount: e.target.value } : l)))} required />
                <Button type="button" variant="ghost" size="icon" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, n) => n !== i))} aria-label="Remove line">
                  <Trash2 />
                </Button>
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" onClick={() => setLines([...lines, { label: "", amount: "" }])}>
              <Plus /> Line
            </Button>
          </div>
          <Field label="Note">
            <Input value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending} disabled={!client}>
              Make draft
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Changes a draft before it is issued: an adjustment, a credit (a negative line), a note. */
export function EditInvoiceDialog({ open, onOpenChange, invoice }) {
  const [lines, setLines] = useState([]);
  const [note, setNote] = useState("");
  useEffect(() => {
    if (open && invoice) {
      setLines(invoice.lines.map((l) => ({ label: l.label, amount: String(l.amount) })));
      setNote(invoice.note ?? "");
    }
  }, [open, invoice]);
  const save = useAction(() => api.patch(`invoices/${invoice.id}`, { lines: lines.map((l) => ({ label: l.label, amount: Number(l.amount) })), note }), { invalidate: INVALIDATE });
  const total = lines.reduce((a, l) => a + (Number(l.amount) || 0), 0);
  if (!invoice) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Edit {invoice.number}</DialogTitle>
          <DialogDescription>{invoiceFor(invoice)} · a credit or discount is a line with a minus amount. The split worked out from their panel stays on the invoice as it was.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await save.mutateAsync().catch(() => null)) onOpenChange(false);
          }}
        >
          <div className="space-y-2">
            {lines.map((line, i) => (
              <div key={i} className="flex gap-2">
                <Input value={line.label} onChange={(e) => setLines(lines.map((l, n) => (n === i ? { ...l, label: e.target.value } : l)))} required />
                <Input className="w-36" type="number" step="0.01" value={line.amount} onChange={(e) => setLines(lines.map((l, n) => (n === i ? { ...l, amount: e.target.value } : l)))} required />
                <Button type="button" variant="ghost" size="icon" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, n) => n !== i))} aria-label="Remove line">
                  <Trash2 />
                </Button>
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" onClick={() => setLines([...lines, { label: "", amount: "" }])}>
              <Plus /> Line
            </Button>
          </div>
          <Field label="Note">
            <Input value={note} onChange={(e) => setNote(e.target.value)} />
          </Field>
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm">
              Total <span className="font-semibold tabular-nums">{formatINR(total)}</span>
            </span>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" loading={save.isPending} disabled={total < 0}>
                Save draft
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
