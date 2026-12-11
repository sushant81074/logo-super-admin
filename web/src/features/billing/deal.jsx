import { useEffect, useState } from "react";

import { api } from "@/api/client";
import { useAction, useBillingSettings } from "@/api/hooks";
import { LEVELS } from "@/lib/levels";
import { cn, formatINR } from "@/lib/utils";
import { Field } from "@/shared/page";
import { dayIn } from "@/shared/range";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/ui/dialog";
import { Input } from "@/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/select";
import { Switch } from "@/ui/switch";
import { Textarea } from "@/ui/textarea";

// ---- Small things shown everywhere ----

const fmtDay = (day, year = true) => (day ? new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}), timeZone: "UTC" }) : "—");
export const dayLabel = (day) => fmtDay(day);
/** "1 Dec – 7 Dec 2026". */
export const periodLabel = (from, to) => (!from ? "—" : from === to ? fmtDay(to) : `${fmtDay(from, from.slice(0, 4) !== to.slice(0, 4))} – ${fmtDay(to)}`);
export const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
/** The Monday of the week `day` is in. */
export const mondayOf = (day) => addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
export const today = () => dayIn(new Date());

/** "70 / 30 of GGR". */
export function DealText({ deal, className }) {
  if (!deal) return <span className="text-muted-foreground">—</span>;
  const fee = deal.fee > 0 ? ` + ${formatINR(deal.fee)}/${deal.per}` : "";
  return (
    <span className={cn("whitespace-nowrap", className)}>
      {deal.our_share > 0 ? (
        <>
          <span className="font-semibold text-primary">{deal.our_share}</span> / {deal.their_share} {deal.basis.toUpperCase()}
        </>
      ) : (
        "No share"
      )}
      {fee}
    </span>
  );
}

export const STAGES = {
  onboarding: { label: "Onboarding", variant: "outline" },
  live: { label: "Live", variant: "success" },
  paused: { label: "Paused", variant: "secondary" },
  ended: { label: "Ended", variant: "destructive" },
};
export const StageBadge = ({ stage = "onboarding" }) => <Badge variant={STAGES[stage]?.variant ?? "outline"}>{STAGES[stage]?.label ?? stage}</Badge>;

const num = (v) => (v === "" || v === undefined || v === null ? "" : Number(v));

// ---- The deal form: our share (theirs is the rest), of GGR or NGR, a fee, a minimum ----

export const BLANK_DEAL = { our_share: "", basis: "", fee: 0, minimum: 0, per: "week", note: "" };

/** Fields for a deal (`value`, `onChange(next)`); presets and defaults come from the settings. */
export function DealFields({ value, onChange, sold = false }) {
  const { data } = useBillingSettings();
  const s = data?.settings;
  const set = (key, v) => onChange({ ...value, [key]: v });
  const share = value.our_share === "" ? s?.standard_our_share ?? 70 : Number(value.our_share);
  const basis = value.basis || s?.basis || "ggr";
  useEffect(() => {
    // Fill the standard split in once the settings have loaded.
    if (s && value.our_share === "" && !sold) onChange({ ...value, our_share: s.standard_our_share, basis: value.basis || s.basis });
    if (sold && value.our_share === "") onChange({ ...value, our_share: 0, basis: value.basis || s?.basis || "ggr" });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s, sold, value.our_share === ""]);
  const presets = [...new Set([...(s?.share_presets ?? [70, 65]), ...(sold ? [0] : [])])];
  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <span className="text-sm font-medium">Split of their {basis.toUpperCase()}</span>
        <div className="flex flex-wrap items-center gap-2">
          {presets.map((p) => (
            <button key={p} type="button" onClick={() => set("our_share", p)} className={cn("rounded-lg border px-3 py-1.5 text-sm tabular-nums transition-colors", share === p ? "border-primary bg-primary/10 font-semibold text-primary" : "hover:bg-secondary")}>
              {p} ours / {Math.round((100 - p) * 100) / 100} theirs
            </button>
          ))}
          <div className="flex items-center gap-1.5">
            <Input type="number" min={0} max={100} step="0.5" className="h-9 w-20" value={num(value.our_share)} onChange={(e) => set("our_share", e.target.value === "" ? "" : Number(e.target.value))} aria-label="Our share %" />
            <span className="text-sm text-muted-foreground">% ours · {Math.round((100 - share) * 100) / 100}% theirs</span>
          </div>
        </div>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Share of">
          <Select value={basis} onValueChange={(v) => set("basis", v)}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="ggr">GGR (stakes − wins)</SelectItem>
              <SelectItem value="ngr">NGR (GGR − bonuses)</SelectItem>
            </SelectContent>
          </Select>
        </Field>
        <Field label={sold ? "Hosting / maintenance fee" : "Fixed fee"}>
          <Input type="number" min={0} step="0.01" value={num(value.fee)} onChange={(e) => set("fee", e.target.value === "" ? 0 : Number(e.target.value))} />
        </Field>
        <Field label="Minimum per period">
          <Input type="number" min={0} step="0.01" value={num(value.minimum)} onChange={(e) => set("minimum", e.target.value === "" ? 0 : Number(e.target.value))} />
        </Field>
        <Field label="Fee & minimum per">
          <Select value={value.per} onValueChange={(v) => set("per", v)}>
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="week">Week</SelectItem>
              <SelectItem value="month">Month</SelectItem>
            </SelectContent>
          </Select>
        </Field>
      </div>
    </div>
  );
}

/** A new deal for a client from a chosen day (the earlier ones stay for the days before). */
export function ChangeDealDialog({ open, onOpenChange, client, current }) {
  const [deal, setDeal] = useState(BLANK_DEAL);
  const [from, setFrom] = useState(today());
  useEffect(() => {
    if (!open) return;
    setDeal(current ? { our_share: current.our_share, basis: current.basis, fee: current.fee, minimum: current.minimum, per: current.per, note: "" } : BLANK_DEAL);
    setFrom(today());
  }, [open, current]);
  const save = useAction(() => api.post(`clients/${client.id}/terms`, { ...deal, effective_from: from }), { invalidate: ["client-terms", "client", "clients", "billing-summary", "client-share"] });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Change {client.name}’s deal</DialogTitle>
          <DialogDescription>The new split counts from the day you choose. Days before it keep the old deal; an invoice that spans the change is split at that day.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await save.mutateAsync().catch(() => null)) onOpenChange(false);
          }}
        >
          <Field label="From (first day of the new deal)" className="max-w-xs">
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} required />
          </Field>
          <DealFields value={deal} onChange={setDeal} sold={client.model === "sold"} />
          <Field label="Why (kept with the deal)">
            <Input value={deal.note} onChange={(e) => setDeal({ ...deal, note: e.target.value })} placeholder="e.g. renegotiated after 3 months" />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending}>
              Save the deal
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** The provider's billing settings: the standard split, the weekly run, what invoices carry. */
export function BillingSettingsDialog({ open, onOpenChange }) {
  const { data } = useBillingSettings();
  const [form, setForm] = useState(null);
  useEffect(() => {
    if (open && data?.settings) setForm({ ...data.settings, share_presets: data.settings.share_presets.join(", ") });
  }, [open, data]);
  const save = useAction(() => api.put("billing/settings", { ...form, share_presets: String(form.share_presets).split(",").map((v) => Number(v.trim())).filter((v) => Number.isFinite(v)) }), { invalidate: ["billing-settings"] });
  if (!form) return null;
  const set = (key, v) => setForm((f) => ({ ...f, [key]: v }));
  const setCo = (key, v) => setForm((f) => ({ ...f, company: { ...f.company, [key]: v } }));
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Billing settings</DialogTitle>
          <DialogDescription>The standard deal for new clients, when invoices are made, and what they carry. A client’s own deal always wins.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-5"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await save.mutateAsync().catch(() => null)) onOpenChange(false);
          }}
        >
          <fieldset className="space-y-3 rounded-xl border p-4">
            <legend className="px-1 text-sm font-semibold">Standard deal</legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Field label="Our share % (theirs is the rest)" hint={`Theirs: ${Math.round((100 - Number(form.standard_our_share || 0)) * 100) / 100}%`}>
                <Input type="number" min={0} max={100} step="0.5" value={form.standard_our_share} onChange={(e) => set("standard_our_share", Number(e.target.value))} />
              </Field>
              <Field label="Quick picks (our %)" hint="Comma-separated, e.g. 70, 65">
                <Input value={form.share_presets} onChange={(e) => set("share_presets", e.target.value)} />
              </Field>
              <Field label="Share of">
                <Select value={form.basis} onValueChange={(v) => set("basis", v)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ggr">GGR</SelectItem>
                    <SelectItem value="ngr">NGR</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
            </div>
          </fieldset>

          <fieldset className="space-y-3 rounded-xl border p-4">
            <legend className="px-1 text-sm font-semibold">Invoicing</legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Field label="New clients are invoiced">
                <Select value={form.cycle} onValueChange={(v) => set("cycle", v)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="weekly">Weekly</SelectItem>
                    <SelectItem value="monthly">Monthly</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Weekly run on" hint="For the 7 days before it">
                <Select value={String(form.weekday)} onValueChange={(v) => set("weekday", Number(v))}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {WEEKDAYS.map((d, i) => (
                      <SelectItem key={d} value={String(i)}>
                        {d}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="From (hour, India time)" hint="Monthly clients: the 1st, same hour">
                <Input type="number" min={0} max={23} value={form.run_hour} onChange={(e) => set("run_hour", Number(e.target.value))} />
              </Field>
              <Field label="Due after (days)">
                <Input type="number" min={0} value={form.due_days} onChange={(e) => set("due_days", Number(e.target.value))} />
              </Field>
              <Field label="Grace (days)">
                <Input type="number" min={0} value={form.grace_days} onChange={(e) => set("grace_days", Number(e.target.value))} />
              </Field>
              <Field label="When overdue">
                <Select value={form.overdue_action} onValueChange={(v) => set("overdue_action", v)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="admin_locked">{LEVELS.admin_locked.label}</SelectItem>
                    <SelectItem value="suspended">{LEVELS.suspended.label}</SelectItem>
                    <SelectItem value="none">No action</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <label className="flex items-center justify-between gap-3 text-sm">
              <span>Make the invoices automatically</span>
              <Switch checked={form.auto_generate} onCheckedChange={(v) => set("auto_generate", v)} />
            </label>
            <label className="flex items-center justify-between gap-3 text-sm">
              <span>
                Issue them at once <span className="text-muted-foreground">(off: drafts wait for you to check and issue)</span>
              </span>
              <Switch checked={form.auto_issue} onCheckedChange={(v) => set("auto_issue", v)} />
            </label>
            <p className="text-xs text-muted-foreground">Due dates, grace and the overdue action apply to clients added from now on; change a client’s own from its page.</p>
          </fieldset>

          <fieldset className="space-y-3 rounded-xl border p-4">
            <legend className="px-1 text-sm font-semibold">On every invoice</legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Our company name">
                <Input value={form.company.name} onChange={(e) => setCo("name", e.target.value)} />
              </Field>
              <Field label="Tax id (GSTIN, etc.)">
                <Input value={form.company.tax_id} onChange={(e) => setCo("tax_id", e.target.value)} />
              </Field>
              <Field label="Email">
                <Input value={form.company.email} onChange={(e) => setCo("email", e.target.value)} />
              </Field>
              <Field label="Phone">
                <Input value={form.company.phone} onChange={(e) => setCo("phone", e.target.value)} />
              </Field>
            </div>
            <Field label="Address">
              <Textarea rows={2} value={form.company.address} onChange={(e) => setCo("address", e.target.value)} />
            </Field>
            <Field label="How to pay (bank, UPI, wallet)">
              <Textarea rows={3} value={form.payment_details} onChange={(e) => set("payment_details", e.target.value)} />
            </Field>
            <Field label="Note at the bottom">
              <Input value={form.invoice_note} onChange={(e) => set("invoice_note", e.target.value)} />
            </Field>
          </fieldset>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending}>
              Save settings
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
