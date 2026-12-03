import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";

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

const INVALIDATE = ["invoices", "payments", "billing-summary", "clients", "client", "enforce-preview"];

/** Invoices with their actions (issue, void, record a payment). */
export function InvoiceTable({ invoices = [], loading, showClient = true }) {
  const can = useCan();
  const confirm = useConfirm();
  const [paying, setPaying] = useState(null);
  const issue = useAction((id) => api.post(`invoices/${id}/issue`), { invalidate: INVALIDATE, success: "Invoice issued." });
  const voidIt = useAction((id) => api.post(`invoices/${id}/void`), { invalidate: INVALIDATE, success: "Invoice voided." });

  const columns = [
    { key: "number", header: "Invoice", cell: (i) => <span className="font-mono text-xs">{i.number}</span> },
    showClient && { key: "client", header: "Client", cell: (i) => <span className="font-medium">{i.client_name}</span> },
    { key: "month", header: "For", cell: (i) => i.month ?? "One-off" },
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
