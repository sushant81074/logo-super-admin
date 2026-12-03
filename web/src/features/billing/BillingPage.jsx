import { useState } from "react";
import { AlertTriangle, FilePlus2, Gavel, Plus } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { api } from "@/api/client";
import { useAction, useBillingSummary, useCan, useEnforcePreview, useInvoices, usePayments } from "@/api/hooks";
import { useConfirm } from "@/app/confirm";
import { LEVELS, LevelBadge, ModelBadge } from "@/lib/levels";
import { formatDate, formatDateTime } from "@/lib/format";
import { formatINR } from "@/lib/utils";
import { DataTable } from "@/shared/data-table";
import { Field, PageHeader, Panel, StatCard } from "@/shared/page";
import { dayIn } from "@/shared/range";
import { Button } from "@/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/ui/dialog";
import { Input } from "@/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/ui/tabs";

import { InvoiceTable, OneOffInvoiceDialog } from "./parts";

const lastMonth = () => {
  const [y, m] = dayIn(new Date()).split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 2, 1));
  return d.toISOString().slice(0, 7);
};

function GenerateDialog({ open, onOpenChange }) {
  const [month, setMonth] = useState(lastMonth());
  const [result, setResult] = useState(null);
  const run = useAction(() => api.post("invoices/generate", { month }), { invalidate: ["invoices", "billing-summary"] });
  return (
    <Dialog open={open} onOpenChange={(o) => (onOpenChange(o), !o && setResult(null))}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Invoice a month</DialogTitle>
          <DialogDescription>Each client’s panel is asked for that month’s GGR/NGR; its plan sets the charges. Drafts are made for you to check and issue. A client already invoiced for the month is skipped.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await run.mutateAsync().catch(() => null);
            if (r) setResult(r.data);
          }}
        >
          <Field label="Month">
            <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} required />
          </Field>
          {result && (
            <div className="space-y-1 rounded-lg border p-3 text-xs">
              <p>{result.created.length} draft(s) made.</p>
              {result.skipped.map((s) => (
                <p key={s.code} className="text-muted-foreground">
                  {s.code}: {s.reason}
                </p>
              ))}
              {result.errors.map((s) => (
                <p key={s.code} className="text-destructive">
                  {s.code}: {s.error}
                </p>
              ))}
            </div>
          )}
          <div className="flex justify-end">
            <Button type="submit" loading={run.isPending}>
              Make drafts
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export default function BillingPage() {
  const { data: summary, isLoading } = useBillingSummary();
  const { data: invoices, isLoading: loadingInvoices } = useInvoices();
  const { data: payments } = usePayments();
  const { data: pendingLocks } = useEnforcePreview();
  const can = useCan();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const [generating, setGenerating] = useState(false);
  const [oneOff, setOneOff] = useState(false);
  const enforce = useAction(() => api.post("billing/enforce"), { invalidate: ["clients", "billing-summary", "enforce-preview"], success: (r) => `${r.data.length} panel(s) locked.` });
  const t = summary?.totals ?? {};

  return (
    <div className="space-y-6">
      <PageHeader
        title="Billing & commission"
        description="What each client owes you: revenue share on white-label panels, fees on every panel. Overdue invoices lock panels automatically when the client's plan says so."
        actions={
          can("billing.manage") && (
            <>
              <Button variant="outline" onClick={() => setOneOff(true)}>
                <Plus /> One-off invoice
              </Button>
              <Button onClick={() => setGenerating(true)}>
                <FilePlus2 /> Invoice a month
              </Button>
            </>
          )
        }
      />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Invoiced" value={formatINR(t.invoiced)} />
        <StatCard label="Received" value={formatINR(t.paid)} tone="success" />
        <StatCard label="Owed" value={formatINR(t.due)} />
        <StatCard label="Overdue" value={formatINR(t.overdue)} tone={t.overdue > 0 ? "danger" : "default"} />
      </div>

      {pendingLocks?.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm">
          <AlertTriangle className="size-4 text-destructive" />
          <span>
            Past due and grace: {pendingLocks.map((p) => `${p.name} (${formatINR(p.owed)} → ${LEVELS[p.level].label})`).join(", ")}. The overdue rule runs every 10 minutes.
          </span>
          {can("billing.manage") && can("state.change") && (
            <Button size="sm" variant="destructive" className="ml-auto" loading={enforce.isPending} onClick={async () => (await confirm({ title: "Apply the overdue rule now?", description: "Each listed panel is locked or suspended as its plan says.", tone: "danger", confirmLabel: "Apply" })) && enforce.mutate()}>
              <Gavel /> Apply now
            </Button>
          )}
        </div>
      )}

      <Tabs defaultValue="clients">
        <TabsList>
          <TabsTrigger value="clients">By client</TabsTrigger>
          <TabsTrigger value="invoices">Invoices</TabsTrigger>
          <TabsTrigger value="payments">Payments</TabsTrigger>
        </TabsList>
        <TabsContent value="clients" className="mt-4">
          <Panel bodyClassName="p-0 pb-2">
            <DataTable
              loading={isLoading}
              rows={summary?.clients ?? []}
              rowKey={(r) => r.id}
              onRowClick={(r) => navigate(`/clients/${r.id}`)}
              columns={[
                { key: "name", header: "Client", cell: (r) => <span className="font-medium">{r.name}</span> },
                { key: "model", header: "Model", cell: (r) => <ModelBadge model={r.model} /> },
                { key: "level", header: "Panel", cell: (r) => <div className="space-y-0.5"><LevelBadge level={r.level} />{r.billing_lock && <p className="text-[11px] text-primary">Billing lock</p>}</div> },
                { key: "plan", header: "Plan", cell: (r) => <span className="text-xs text-muted-foreground">{[r.model === "white_label" && r.plan?.share_percent ? `${r.plan.share_percent}% ${r.plan.share_basis?.toUpperCase()}` : null, r.plan?.monthly_fee ? `${formatINR(r.plan.monthly_fee)}/mo` : null].filter(Boolean).join(" + ") || "—"}</span> },
                { key: "invoiced", header: "Invoiced", className: "text-right tabular-nums", cell: (r) => formatINR(r.invoiced) },
                { key: "paid", header: "Received", className: "text-right tabular-nums", cell: (r) => formatINR(r.paid) },
                { key: "due", header: "Owed", className: "text-right tabular-nums", cell: (r) => formatINR(r.due) },
                { key: "overdue", header: "Overdue", className: "text-right tabular-nums", cell: (r) => (r.overdue > 0 ? <span className="font-semibold text-destructive">{formatINR(r.overdue)}</span> : "—") },
                { key: "next", header: "Next due", cell: (r) => formatDate(r.next_due_at) },
                { key: "last", header: "Last payment", cell: (r) => formatDate(r.last_payment_at) },
              ]}
            />
          </Panel>
        </TabsContent>
        <TabsContent value="invoices" className="mt-4">
          <Panel bodyClassName="p-0 pb-2">
            <InvoiceTable invoices={invoices} loading={loadingInvoices} />
          </Panel>
        </TabsContent>
        <TabsContent value="payments" className="mt-4">
          <Panel bodyClassName="p-0 pb-2">
            <DataTable
              rows={payments ?? []}
              rowKey={(p) => p.id}
              empty="No payments yet"
              columns={[
                { key: "at", header: "Received", cell: (p) => formatDateTime(p.received_at) },
                { key: "client", header: "Client", cell: (p) => <span className="font-medium">{p.client_name}</span> },
                { key: "amount", header: "Amount", className: "text-right tabular-nums", cell: (p) => formatINR(p.amount) },
                { key: "method", header: "Method", cell: (p) => p.method.toUpperCase() },
                { key: "ref", header: "Reference", cell: (p) => p.reference || "—" },
                { key: "inv", header: "Invoice", cell: (p) => p.invoice_number ?? "On account" },
                { key: "by", header: "By", cell: (p) => <span className="text-xs">{p.by}</span> },
              ]}
            />
          </Panel>
        </TabsContent>
      </Tabs>
      <GenerateDialog open={generating} onOpenChange={setGenerating} />
      <OneOffInvoiceDialog open={oneOff} onOpenChange={setOneOff} />
    </div>
  );
}
