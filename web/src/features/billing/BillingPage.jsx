import { useState } from "react";
import { AlertTriangle, CalendarClock, FilePlus2, Gavel, Plus, Send, Settings2 } from "lucide-react";
import { useNavigate } from "react-router-dom";

import { api } from "@/api/client";
import { useAction, useBillingRuns, useBillingSettings, useBillingSummary, useCan, useEarnings, useEnforcePreview, useInvoices, usePayments } from "@/api/hooks";
import { useConfirm } from "@/app/confirm";
import { LEVELS, LevelBadge, ModelBadge, ProductBadge } from "@/lib/levels";
import { formatDate, formatDateTime } from "@/lib/format";
import { cn, formatINR } from "@/lib/utils";
import { DataTable } from "@/shared/data-table";
import { Field, PageHeader, Panel, StatCard } from "@/shared/page";
import { dayIn, useRange } from "@/shared/range";
import { Button } from "@/ui/button";
import { Checkbox } from "@/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/ui/dialog";
import { Input } from "@/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/ui/tabs";

import { BillingSettingsDialog, DealText, StageBadge, addDays, dayLabel, mondayOf, periodLabel, today } from "./deal";
import { InvoiceStatus, InvoiceTable, OneOffInvoiceDialog } from "./parts";

const lastMonth = () => {
  const [y, m] = dayIn(new Date()).split("-").map(Number);
  return new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
};

/** A row of small toggle buttons. */
function Pills({ value, onChange, options }) {
  return (
    <div className="flex flex-wrap rounded-lg border bg-secondary/40 p-0.5">
      {options.map(([key, text]) => (
        <button key={key} type="button" onClick={() => onChange(key)} className={cn("rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground", value === key && "bg-background text-foreground shadow-sm")}>
          {text}
        </button>
      ))}
    </div>
  );
}

function GenerateDialog({ open, onOpenChange }) {
  const [mode, setMode] = useState("week");
  const [week, setWeek] = useState(() => addDays(mondayOf(today()), -7));
  const [month, setMonth] = useState(lastMonth());
  const [from, setFrom] = useState(() => addDays(today(), -7));
  const [to, setTo] = useState(() => addDays(today(), -1));
  const [issue, setIssue] = useState(false);
  const [everyone, setEveryone] = useState(false);
  const [result, setResult] = useState(null);
  const cycle = everyone || mode === "days" ? "all" : mode === "week" ? "weekly" : "monthly";
  const body = { ...(mode === "week" ? { week: mondayOf(week) } : mode === "month" ? { month } : { from, to }), cycle };
  const run = useAction(() => api.post("invoices/generate", { ...body, issue }), { invalidate: ["invoices", "billing-summary", "earnings", "billing-runs", "statement"] });
  return (
    <Dialog open={open} onOpenChange={(o) => (onOpenChange(o), !o && setResult(null))}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Make invoices</DialogTitle>
          <DialogDescription>Every client’s panel is asked for its figures on those days; each client’s deal on each day sets the split. A client already invoiced for any of those days is skipped. The Monday run does this by itself for the week before.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            const r = await run.mutateAsync().catch(() => null);
            if (r) setResult(r.data);
          }}
        >
          <Pills value={mode} onChange={setMode} options={[["week", "A week"], ["month", "A month"], ["days", "Any days"]]} />
          {mode === "week" && (
            <Field label="Any day in the week" hint={`Monday to Sunday: ${periodLabel(mondayOf(week), addDays(mondayOf(week), 6))}`}>
              <Input type="date" value={week} onChange={(e) => setWeek(e.target.value)} required />
            </Field>
          )}
          {mode === "month" && (
            <Field label="Month">
              <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} required />
            </Field>
          )}
          {mode === "days" && (
            <div className="grid grid-cols-2 gap-3">
              <Field label="From">
                <Input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} required />
              </Field>
              <Field label="To">
                <Input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} required />
              </Field>
            </div>
          )}
          {mode !== "days" && (
            <label className="flex items-center gap-2 text-sm">
              <Checkbox checked={everyone} onCheckedChange={(v) => setEveryone(v === true)} /> Every client, not only those invoiced {mode === "week" ? "weekly" : "monthly"}
            </label>
          )}
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={issue} onCheckedChange={(v) => setIssue(v === true)} /> Issue them at once (else drafts to check first)
          </label>
          {result && (
            <div className="max-h-48 space-y-1 overflow-y-auto rounded-lg border p-3 text-xs">
              <p>{result.created.length} invoice(s) made.</p>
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
              Make invoices
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** When the next automatic runs happen. */
function NextRuns() {
  const { data } = useBillingSettings();
  if (!data) return null;
  const { settings: s, next } = data;
  return (
    <div className="flex flex-wrap items-center gap-x-6 gap-y-1 rounded-xl border bg-secondary/30 px-4 py-3 text-sm">
      <CalendarClock className="size-4 text-primary" />
      {next.on ? (
        <>
          <span>
            Weekly clients: <b>{WEEKDAYS[s.weekday]} {dayLabel(next.weekly.day)}</b> from {String(s.run_hour).padStart(2, "0")}:00 for {periodLabel(next.weekly.from, next.weekly.to)}
          </span>
          <span>
            Monthly clients: <b>{dayLabel(next.monthly.day)}</b> for {next.monthly.month}
          </span>
          <span className="text-muted-foreground">{s.auto_issue ? "Issued at once" : "Made as drafts for you to issue"} · standard deal {s.standard_our_share} ours / {Math.round((100 - s.standard_our_share) * 100) / 100} theirs of {s.basis.toUpperCase()}</span>
        </>
      ) : (
        <span>Automatic invoicing is off. Turn it on in Settings, or make invoices by hand.</span>
      )}
    </div>
  );
}

function Earnings() {
  const [range, picker] = useRange("month");
  const [product, setProduct] = useState("all");
  const navigate = useNavigate();
  const { data, isLoading } = useEarnings({ from: range.from, to: range.to, product: product === "all" ? undefined : product });
  const t = data?.totals ?? {};
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {picker}
        <Pills value={product} onChange={setProduct} options={[["all", "All panels"], ["games", "Games"], ["matka", "Matka"]]} />
      </div>
      <p className="text-xs text-muted-foreground">From the invoices whose days fall in this range (drafts included, void left out). For days not invoiced yet, see each client’s “This week so far”.</p>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard label="Their turnover" value={formatINR(t.turnover)} />
        <StatCard label="Their GGR" value={formatINR(t.ggr)} hint={`NGR ${formatINR(t.ngr)}`} />
        <StatCard label="Our share" tone="warning" value={formatINR(t.ours)} hint={`+ fees ${formatINR(t.fees)}`} />
        <StatCard label="Their share" value={formatINR(t.theirs)} />
        <StatCard label="Invoiced" tone="success" value={formatINR(t.invoiced)} hint={`Still owed ${formatINR(t.owed)}`} />
      </div>
      <Panel title="By client" bodyClassName="p-0 pb-2">
        <DataTable
          loading={isLoading}
          rows={data?.by_client ?? []}
          rowKey={(r) => r.client}
          onRowClick={(r) => navigate(`/clients/${r.client}`)}
          empty="No invoices in this range"
          columns={[
            { key: "name", header: "Client", cell: (r) => <span className="font-medium">{r.client_name}</span> },
            { key: "product", header: "Product", cell: (r) => <ProductBadge product={r.product} /> },
            { key: "n", header: "Invoices", className: "text-right tabular-nums", cell: (r) => r.invoices },
            { key: "turnover", header: "Turnover", className: "text-right tabular-nums", cell: (r) => formatINR(r.turnover) },
            { key: "ggr", header: "GGR", className: "text-right tabular-nums", cell: (r) => <span className={r.ggr < 0 ? "text-destructive" : ""}>{formatINR(r.ggr)}</span> },
            { key: "ours", header: "Our share", className: "text-right tabular-nums font-medium text-primary", cell: (r) => formatINR(r.ours) },
            { key: "theirs", header: "Their share", className: "text-right tabular-nums", cell: (r) => formatINR(r.theirs) },
            { key: "fees", header: "Fees", className: "text-right tabular-nums", cell: (r) => formatINR(r.fees) },
            { key: "inv", header: "Invoiced", className: "text-right tabular-nums", cell: (r) => formatINR(r.invoiced) },
            { key: "owed", header: "Owed", className: "text-right tabular-nums", cell: (r) => (r.owed > 0 ? formatINR(r.owed) : "—") },
          ]}
        />
      </Panel>
      <Panel title="Each period" bodyClassName="p-0 pb-2">
        <DataTable
          loading={isLoading}
          rows={data?.rows ?? []}
          rowKey={(r) => r.id}
          onRowClick={(r) => navigate(`/billing/invoices/${r.id}`)}
          empty="No invoices in this range"
          columns={[
            { key: "for", header: "Days", cell: (r) => <span className="whitespace-nowrap">{periodLabel(r.from, r.to)}</span> },
            { key: "name", header: "Client", cell: (r) => <span className="font-medium">{r.client_name}</span> },
            { key: "split", header: "Split", cell: (r) => <span className="text-xs">{r.split || "—"}</span> },
            { key: "ggr", header: "GGR", className: "text-right tabular-nums", cell: (r) => (r.ggr == null ? "—" : formatINR(r.ggr)) },
            { key: "ours", header: "Ours", className: "text-right tabular-nums text-primary", cell: (r) => formatINR(r.ours) },
            { key: "theirs", header: "Theirs", className: "text-right tabular-nums", cell: (r) => formatINR(r.theirs) },
            { key: "total", header: "Invoice", className: "text-right tabular-nums", cell: (r) => formatINR(r.total) },
            { key: "number", header: "", cell: (r) => <span className="font-mono text-xs">{r.number}</span> },
            { key: "status", header: "Status", cell: (r) => <InvoiceStatus invoice={r} /> },
          ]}
        />
      </Panel>
    </div>
  );
}

function Runs() {
  const { data: runs, isLoading } = useBillingRuns();
  return (
    <Panel bodyClassName="p-0 pb-2">
      <DataTable
        loading={isLoading}
        rows={runs ?? []}
        rowKey={(r) => r._id}
        empty="No runs yet"
        columns={[
          { key: "at", header: "When", cell: (r) => formatDateTime(r.createdAt) },
          { key: "kind", header: "Run", cell: (r) => (r.auto ? `Automatic ${r.kind}` : "By hand") },
          { key: "days", header: "Days", cell: (r) => periodLabel(r.from, r.to) },
          { key: "made", header: "Invoices", className: "text-right tabular-nums", cell: (r) => `${r.created}${r.issued ? " issued" : " drafts"}` },
          { key: "skipped", header: "Skipped", cell: (r) => <span className="text-xs text-muted-foreground">{r.skipped.length ? r.skipped.map((s) => `${s.code}: ${s.reason}`).join("; ") : "—"}</span> },
          { key: "failed", header: "Couldn’t reach", cell: (r) => <span className="text-xs text-destructive">{r.failed?.length ? r.failed.map((s) => `${s.code}: ${s.error}`).join("; ") : "—"}</span> },
          { key: "by", header: "By", cell: (r) => <span className="text-xs">{r.by}</span> },
        ]}
      />
    </Panel>
  );
}

export default function BillingPage() {
  const { data: summary, isLoading } = useBillingSummary();
  const [status, setStatus] = useState("all");
  const { data: invoices, isLoading: loadingInvoices } = useInvoices(status === "all" || status === "overdue" ? {} : { status });
  const { data: payments } = usePayments();
  const { data: pendingLocks } = useEnforcePreview();
  const can = useCan();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const [generating, setGenerating] = useState(false);
  const [oneOff, setOneOff] = useState(false);
  const [settings, setSettings] = useState(false);
  const [product, setProduct] = useState("all");
  const enforce = useAction(() => api.post("billing/enforce"), { invalidate: ["clients", "billing-summary", "enforce-preview"], success: (r) => `${r.data.length} panel(s) locked.` });
  const issueAll = useAction(() => api.post("invoices/issue-drafts", {}), { invalidate: ["invoices", "billing-summary", "earnings", "statement", "client"] });
  const t = summary?.totals ?? {};
  const drafts = (invoices ?? []).filter((i) => i.status === "draft").length;
  const shownInvoices = status === "overdue" ? (invoices ?? []).filter((i) => i.overdue) : invoices;
  const clientRows = (summary?.clients ?? []).filter((r) => product === "all" || (r.product ?? "games") === product);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Billing & commission"
        description="Every client’s deal (our share and theirs of their GGR or NGR, from the day it was agreed), invoices every Monday for the week before, what they earned, what they owe. Works the same for games and matka panels."
        actions={
          <>
            <Button variant="outline" onClick={() => setSettings(true)}>
              <Settings2 /> Settings
            </Button>
            {can("billing.manage") && (
              <>
                <Button variant="outline" onClick={() => setOneOff(true)}>
                  <Plus /> One-off invoice
                </Button>
                {status !== "paid" && drafts > 0 && (
                  <Button variant="outline" loading={issueAll.isPending} onClick={async () => (await confirm({ title: `Issue ${drafts} draft(s)?`, description: "Each becomes due after its client’s due days. Check the drafts first.", confirmLabel: "Issue all" })) && issueAll.mutate()}>
                    <Send /> Issue drafts ({drafts})
                  </Button>
                )}
                <Button onClick={() => setGenerating(true)}>
                  <FilePlus2 /> Make invoices
                </Button>
              </>
            )}
          </>
        }
      />
      <NextRuns />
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
          <TabsTrigger value="earnings">Earnings & shares</TabsTrigger>
          <TabsTrigger value="invoices">Invoices</TabsTrigger>
          <TabsTrigger value="payments">Payments</TabsTrigger>
          <TabsTrigger value="runs">Runs</TabsTrigger>
        </TabsList>
        <TabsContent value="clients" className="mt-4">
          <Panel title={<Pills value={product} onChange={setProduct} options={[["all", "All panels"], ["games", "Games"], ["matka", "Matka"]]} />} bodyClassName="p-0 pb-2">
            <DataTable
              loading={isLoading}
              rows={clientRows}
              rowKey={(r) => r.id}
              onRowClick={(r) => navigate(`/clients/${r.id}`)}
              columns={[
                { key: "name", header: "Client", cell: (r) => <div><p className="font-medium">{r.name}</p><p className="text-xs text-muted-foreground">{r.contract?.provided_on ? `Provided ${dayLabel(r.contract.provided_on)}` : r.code}</p></div> },
                { key: "product", header: "Product", cell: (r) => <div className="space-y-1"><ProductBadge product={r.product} /><ModelBadge model={r.model} /></div> },
                { key: "stage", header: "Contract", cell: (r) => <StageBadge stage={r.contract?.stage} /> },
                { key: "level", header: "Panel", cell: (r) => <div className="space-y-0.5"><LevelBadge level={r.level} />{r.billing_lock && <p className="text-[11px] text-warning">Billing lock</p>}</div> },
                { key: "deal", header: "Deal (ours / theirs)", cell: (r) => <div className="text-xs"><DealText deal={r.deal} /><p className="text-muted-foreground">{r.plan?.cycle === "monthly" ? "Monthly" : "Weekly"}</p></div> },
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
        <TabsContent value="earnings" className="mt-4">
          <Earnings />
        </TabsContent>
        <TabsContent value="invoices" className="mt-4">
          <Panel title={<Pills value={status} onChange={setStatus} options={[["all", "All"], ["draft", "Drafts"], ["issued", "Issued"], ["overdue", "Overdue"], ["paid", "Paid"], ["void", "Void"]]} />} bodyClassName="p-0 pb-2">
            <InvoiceTable invoices={shownInvoices} loading={loadingInvoices} />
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
        <TabsContent value="runs" className="mt-4">
          <Runs />
        </TabsContent>
      </Tabs>
      <GenerateDialog open={generating} onOpenChange={setGenerating} />
      <OneOffInvoiceDialog open={oneOff} onOpenChange={setOneOff} />
      <BillingSettingsDialog open={settings} onOpenChange={setSettings} />
    </div>
  );
}
