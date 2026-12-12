import { useState } from "react";
import { Activity, ArrowLeft, ExternalLink, KeyRound, LayoutPanelLeft, Pencil, Plus, ShieldAlert } from "lucide-react";
import { Link, useParams } from "react-router-dom";

import { api } from "@/api/client";
import { useAction, useCan, useClient, useClientAdmins, useClientInfo, useClientLogs, useClientReport, useClientShare, useClientTerms, useInvoices, usePayments, useStatement } from "@/api/hooks";
import { ChangeDealDialog, DealText, StageBadge, dayLabel, mondayOf, periodLabel, today } from "@/features/billing/deal";
import { useConfirm } from "@/app/confirm";
import { InvoiceTable, OneOffInvoiceDialog, PaymentDialog } from "@/features/billing/parts";
import { LEVELS, LevelBadge, ModelBadge, ProductBadge } from "@/lib/levels";
import { formatDateTime, formatNumber } from "@/lib/format";
import { formatINR } from "@/lib/utils";
import { DataTable } from "@/shared/data-table";
import { Field, PageHeader, Panel, StatCard } from "@/shared/page";
import { useRange } from "@/shared/range";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/ui/dialog";
import { Input } from "@/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/ui/tabs";

import { BrandTab } from "./BrandTab";
import { ClientDialog, KeyDialog, StateDialog } from "./dialogs";
import { SiteLinks, sitesLabel } from "./sites";

function Business({ client }) {
  const [range, picker] = useRange("30d");
  const { data: rep, isFetching, error } = useClientReport(client.id, range.from, range.to);
  const t = rep?.totals ?? {};
  const deal = client.deal;
  const base = Math.max(0, t[deal?.basis ?? "ggr"] ?? 0);
  const share = deal?.our_share > 0 ? (base * deal.our_share) / 100 : 0;
  return (
    <div className="space-y-4">
      {picker}
      {error && <p className="text-sm text-destructive">{error.message}</p>}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Turnover" value={formatINR(t.turnover)} />
        <StatCard label="GGR" value={formatINR(t.ggr)} tone={t.ggr < 0 ? "danger" : "default"} hint={t.turnover > 0 ? `Hold ${((t.ggr / t.turnover) * 100).toFixed(2)}%` : undefined} />
        <StatCard label="NGR" value={formatINR(t.ngr)} hint={`Bonuses ${formatINR(t.bonuses)}`} />
        <StatCard label="Our share" value={formatINR(share)} tone="warning" hint={deal?.our_share > 0 ? `${deal.our_share}% of ${deal.basis.toUpperCase()} · theirs ${formatINR(base - share)} (${deal.their_share}%)` : "No revenue share in the deal"} />
        <StatCard label="Deposits" value={formatINR(t.deposits)} hint={`${formatNumber(t.deposit_count, 0)} deposits`} />
        <StatCard label="Withdrawals paid" value={formatINR(t.withdrawals)} hint={`Pending ${formatINR(rep?.pending?.withdrawals?.amount)} (${rep?.pending?.withdrawals?.count ?? 0})`} />
        <StatCard label="Players" value={formatNumber(rep?.players?.active, 0)} hint={`active · ${formatNumber(rep?.players?.new, 0)} new · ${formatNumber(rep?.players?.total, 0)} total`} />
        <StatCard label="Player balances now" value={formatINR(rep?.balances?.main)} hint={`${client.product === "matka" ? "Not yet withdrawable" : "Bonus"} ${formatINR(rep?.balances?.bonus)}`} />
      </div>
      <Panel title={client.product === "matka" ? "Markets" : "Games"} bodyClassName="p-0 pb-2">
        <DataTable
          loading={isFetching && !rep}
          rows={rep?.games ?? []}
          rowKey={(g) => g.game}
          empty="No play in this range"
          columns={[
            { key: "name", header: "Game", cell: (g) => <span className="font-medium">{g.name}</span> },
            { key: "bets", header: "Bets", className: "text-right tabular-nums", cell: (g) => formatNumber(g.bets, 0) },
            { key: "turnover", header: "Turnover", className: "text-right tabular-nums", cell: (g) => formatINR(g.turnover) },
            { key: "wins", header: "Paid out", className: "text-right tabular-nums", cell: (g) => formatINR(g.wins) },
            { key: "ggr", header: "GGR", className: "text-right tabular-nums", cell: (g) => <span className={g.ggr < 0 ? "text-destructive" : ""}>{formatINR(g.ggr)}</span> },
          ]}
        />
      </Panel>
    </div>
  );
}

// The roles a client's own admins can have, per product (each panel enforces its own).
const ADMIN_ROLES = {
  games: [
    ["owner", "Owner: everything, manages the team"],
    ["admin", "Admin: everything, manages roles below it"],
    ["manager", "Manager: approvals, players, agents"],
    ["agent", "Agent: only their own players"],
    ["finance", "Finance: deposits, withdrawals, balances"],
    ["support", "Support: players and bans"],
    ["viewer", "Viewer: reads only"],
  ],
  matka: [
    ["superadmin", "Super admin: everything"],
    ["admin", "Admin: everything, manages roles below it"],
    ["manager", "Manager: results, approvals, players, agents"],
    ["operator", "Operator: results, markets, players"],
    ["finance", "Finance: deposits and withdrawals"],
  ],
};

function RoleSelect({ product, value, onChange, disabled }) {
  const roles = ADMIN_ROLES[product] ?? ADMIN_ROLES.games;
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger className="h-8">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {roles.map(([v, label]) => (
          <SelectItem key={v} value={v}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Admins({ client }) {
  const can = useCan();
  const confirm = useConfirm();
  const { data, error, isLoading } = useClientAdmins(client.id);
  const [adding, setAdding] = useState(false);
  const [resetting, setResetting] = useState(null);
  const defaultRole = (ADMIN_ROLES[client.product] ?? ADMIN_ROLES.games)[0][0];
  const [form, setForm] = useState({ name: "", email: "", password: "", role: defaultRole });
  const create = useAction(() => api.post(`clients/${client.id}/admins`, form), { invalidate: ["client-admins"], success: "Admin added." });
  const update = useAction(({ id, body }) => api.patch(`clients/${client.id}/admins/${id}`, body), { invalidate: ["client-admins"], success: "Saved." });
  const operate = can("panel.operate");
  return (
    <Panel
      title="The client's admin accounts"
      description="Add one, reset a forgotten password, or disable one. Passwords never pass through this page afterwards."
      actions={
        operate && (
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus /> Add admin
          </Button>
        )
      }
      bodyClassName="p-0 pb-2"
    >
      {error && <p className="p-5 text-sm text-destructive">{error.message}</p>}
      <DataTable
        loading={isLoading}
        rows={data ?? []}
        rowKey={(a) => a.id}
        columns={[
          { key: "name", header: "Name", cell: (a) => <span className="font-medium">{a.name}</span> },
          { key: "email", header: "Email" },
          {
            key: "role",
            header: "Role",
            cell: (a) =>
              operate ? (
                <div className="w-56">
                  <RoleSelect product={client.product} value={a.role ?? defaultRole} onChange={(role) => update.mutate({ id: a.id, body: { role } })} />
                </div>
              ) : (
                <Badge variant="outline">{a.role ?? defaultRole}</Badge>
              ),
          },
          { key: "state", header: "State", cell: (a) => <Badge variant={a.disabled ? "destructive" : "success"}>{a.disabled ? "Disabled" : "Active"}</Badge> },
          { key: "created", header: "Since", cell: (a) => formatDateTime(a.created_at) },
          operate && {
            key: "actions",
            header: "",
            className: "text-right",
            cell: (a) => (
              <div className="flex justify-end gap-1.5">
                <Button size="sm" variant="outline" onClick={() => setResetting(a)}>
                  Reset password
                </Button>
                <Button size="sm" variant={a.disabled ? "success" : "ghost"} onClick={async () => (a.disabled || (await confirm({ title: `Disable ${a.email}?`, description: "They are signed out at once.", tone: "danger", confirmLabel: "Disable" }))) && update.mutate({ id: a.id, body: { disabled: !a.disabled } })}>
                  {a.disabled ? "Enable" : "Disable"}
                </Button>
              </div>
            ),
          },
        ].filter(Boolean)}
      />
      <Dialog open={adding || Boolean(resetting)} onOpenChange={(o) => !o && (setAdding(false), setResetting(null), setForm({ name: "", email: "", password: "", role: defaultRole }))}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{resetting ? `New password for ${resetting.email}` : "Add an admin to this panel"}</DialogTitle>
            <DialogDescription>Give it to them over a safe channel; they can change it in their panel.</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = resetting ? await update.mutateAsync({ id: resetting.id, body: { password: form.password } }).catch(() => null) : await create.mutateAsync().catch(() => null);
              if (ok) {
                setAdding(false);
                setResetting(null);
                setForm({ name: "", email: "", password: "", role: defaultRole });
              }
            }}
          >
            {!resetting && (
              <>
                <Field label="Name">
                  <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
                </Field>
                <Field label="Email">
                  <Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
                </Field>
                <Field label="Role">
                  <RoleSelect product={client.product} value={form.role} onChange={(role) => setForm({ ...form, role })} />
                </Field>
              </>
            )}
            <Field label="Password" hint="8 characters or more.">
              <Input type="text" autoComplete="new-password" minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />
            </Field>
            <div className="flex justify-end">
              <Button type="submit" loading={create.isPending || update.isPending}>
                Save
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </Panel>
  );
}

function ActivityTab({ client }) {
  const { data, isLoading } = useClientLogs(client.id);
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Panel title="On the panel" description="What was done there through this control panel (the panel's own record)." bodyClassName="p-0 pb-2">
        {data?.panel_error && <p className="p-5 text-sm text-destructive">{data.panel_error}</p>}
        <DataTable
          loading={isLoading}
          rows={data?.panel ?? []}
          rowKey={(r, i) => `${r.at}-${i}`}
          columns={[
            { key: "at", header: "When", cell: (r) => <span className="text-xs">{formatDateTime(r.at)}</span> },
            { key: "actor", header: "Who", cell: (r) => <span className="text-xs">{r.actor}</span> },
            { key: "action", header: "What", cell: (r) => <span className="text-xs">{r.action === "admin-call" ? `${r.detail.method} ${r.detail.path.replace("/api/v1", "")}` : r.action === "state" ? `${r.detail.from} → ${r.detail.to}${r.detail.reason ? ` (${r.detail.reason})` : ""}` : r.action}</span> },
          ]}
        />
      </Panel>
      <Panel title="Here" description="This control panel's record for the client." bodyClassName="p-0 pb-2">
        <DataTable
          loading={isLoading}
          rows={data?.control ?? []}
          rowKey={(r) => r._id}
          columns={[
            { key: "at", header: "When", cell: (r) => <span className="text-xs">{formatDateTime(r.createdAt)}</span> },
            { key: "actor", header: "Who", cell: (r) => <span className="text-xs">{r.actor}</span> },
            { key: "action", header: "What", cell: (r) => <span className="text-xs">{r.action}{r.detail?.level ? ` → ${r.detail.level}` : ""}{r.detail?.path ? ` ${r.detail.method} ${r.detail.path.replace("/api/v1", "")}` : ""}</span> },
          ]}
        />
      </Panel>
    </div>
  );
}

function Billing({ client }) {
  const { data: invoices, isLoading } = useInvoices({ client: client.id });
  const { data: payments } = usePayments({ client: client.id });
  const { data: terms } = useClientTerms(client.id);
  const { data: statement } = useStatement(client.id);
  const weekFrom = mondayOf(today());
  const { data: week, error: weekError, isFetching: weekLoading } = useClientShare(client.id, weekFrom, today());
  const can = useCan();
  const confirm = useConfirm();
  const [oneOff, setOneOff] = useState(false);
  const [onAccount, setOnAccount] = useState(false);
  const [changing, setChanging] = useState(false);
  const removeDeal = useAction((id) => api.delete(`clients/${client.id}/terms/${id}`), { invalidate: ["client-terms", "client", "clients", "billing-summary", "client-share"] });
  const p = client.plan ?? {};
  const c = client.contract ?? {};
  const w = client.billing_window ?? {};
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Owed now" value={formatINR(client.billing?.due)} tone={client.billing?.overdue > 0 ? "danger" : "default"} hint={client.billing?.overdue > 0 ? `${formatINR(client.billing.overdue)} overdue` : "Nothing overdue"} />
        <StatCard
          label="Deal now (ours / theirs)"
          value={client.deal?.our_share > 0 ? `${client.deal.our_share} / ${client.deal.their_share} ${client.deal.basis.toUpperCase()}` : "No share"}
          hint={[client.deal?.fee ? `+ ${formatINR(client.deal.fee)}/${client.deal.per}` : null, client.deal?.minimum ? `min ${formatINR(client.deal.minimum)}/${client.deal.per}` : null, client.deal?.legacy ? "from its plan" : `since ${dayLabel(client.deal?.effective_from)}`].filter(Boolean).join(" · ")}
        />
        <StatCard label="Invoiced" value={p.cycle === "monthly" ? "Monthly" : "Weekly"} hint={`${p.cycle === "monthly" ? "On the 1st" : "Every Monday"} · due in ${p.due_days} days, ${p.grace_days} grace`} />
        <StatCard label="When overdue" value={p.overdue_action === "none" ? "No action" : LEVELS[p.overdue_action]?.label} hint={statement ? `Statement balance ${formatINR(statement.balance)}` : undefined} />
      </div>

      <Panel title="Contract" actions={<StageBadge stage={c.stage} />}>
        <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-3 xl:grid-cols-6">
          {[
            ["Panel provided", dayLabel(c.provided_on)],
            ["Live", dayLabel(c.live_on)],
            ["Billed from", w.from ? dayLabel(w.from) : "Start"],
            ["Ends", c.ends_on ? dayLabel(c.ends_on) : "Open-ended"],
            ["Agreement", c.reference || "—"],
            ["Account manager", c.manager || "—"],
            ["Setup fee", c.setup_fee ? formatINR(c.setup_fee) : "—"],
            client.model === "sold" && ["Sale price", c.sale_price ? formatINR(c.sale_price) : "—"],
            ["Contact", [client.contact?.name, client.contact?.phone, client.contact?.email].filter(Boolean).join(" · ") || "—"],
            ["Added here", formatDateTime(client.createdAt)],
          ]
            .filter(Boolean)
            .map(([k, v]) => (
              <div key={k} className="min-w-0">
                <dt className="text-xs text-muted-foreground">{k}</dt>
                <dd className="truncate font-medium">{v}</dd>
              </div>
            ))}
        </dl>
      </Panel>

      <Panel title={`This week so far · ${periodLabel(weekFrom, today())}`} description="Worked out live from their panel with the deal in force each day. Nothing is saved; Monday’s invoice uses the full week.">
        {weekError ? (
          <p className="text-sm text-destructive">{weekError.message}</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <StatCard label="Turnover" value={weekLoading && !week ? "…" : formatINR(week?.shares?.totals?.turnover)} />
            <StatCard label={(client.deal?.basis ?? "ggr").toUpperCase()} value={weekLoading && !week ? "…" : formatINR(week?.shares?.totals?.[client.deal?.basis ?? "ggr"])} />
            <StatCard label="Our share" tone="warning" value={weekLoading && !week ? "…" : formatINR(week?.shares?.ours)} />
            <StatCard label="Their share" value={weekLoading && !week ? "…" : formatINR(week?.shares?.theirs)} />
            <StatCard label="Invoice so far" tone="success" value={weekLoading && !week ? "…" : formatINR(week?.total)} hint={week?.lines?.length ? `${week.lines.length} line(s) incl. fees` : undefined} />
          </div>
        )}
      </Panel>

      <Panel
        title="Deals"
        description="Each deal counts from its first day until the next one starts. Deals already invoiced can’t be removed (void those invoices first)."
        bodyClassName="p-0 pb-2"
        actions={
          can("billing.manage") && (
            <Button size="sm" onClick={() => setChanging(true)}>
              Change deal
            </Button>
          )
        }
      >
        <DataTable
          rows={[...(terms?.terms ?? [])].reverse()}
          rowKey={(t) => t.id ?? t.effective_from}
          empty="No deal yet"
          columns={[
            { key: "from", header: "From", cell: (t) => (t.legacy ? "The start" : dayLabel(t.effective_from)) },
            { key: "split", header: "Ours / theirs", cell: (t) => <span className="tabular-nums"><span className="font-semibold text-primary">{t.our_share}%</span> / {t.their_share}% of {t.basis.toUpperCase()}</span> },
            { key: "fee", header: "Fixed fee", className: "text-right tabular-nums", cell: (t) => (t.fee ? `${formatINR(t.fee)}/${t.per}` : "—") },
            { key: "min", header: "Minimum", className: "text-right tabular-nums", cell: (t) => (t.minimum ? `${formatINR(t.minimum)}/${t.per}` : "—") },
            { key: "note", header: "Note", cell: (t) => <span className="text-xs text-muted-foreground">{t.note || "—"}</span> },
            { key: "by", header: "By", cell: (t) => <span className="text-xs">{t.by || "—"}</span> },
            {
              key: "x",
              header: "",
              className: "text-right",
              cell: (t) =>
                (terms?.current?.id === t.id ? <Badge variant="success">In force</Badge> : !t.legacy && !t.locked && can("billing.manage") ? (
                  <Button size="sm" variant="ghost" onClick={async () => (await confirm({ title: "Remove this deal?", description: `The deal from ${dayLabel(t.effective_from)} goes; the one before it carries on.`, tone: "danger", confirmLabel: "Remove" })) && removeDeal.mutate(t.id)}>
                    Remove
                  </Button>
                ) : null),
            },
          ]}
        />
      </Panel>

      <Panel
        title="Invoices"
        bodyClassName="p-0 pb-2"
        actions={
          can("billing.manage") && (
            <>
              <Button size="sm" variant="outline" onClick={() => setOnAccount(true)}>
                Payment on account
              </Button>
              <Button size="sm" onClick={() => setOneOff(true)}>
                <Plus /> One-off invoice
              </Button>
            </>
          )
        }
      >
        <InvoiceTable invoices={invoices} loading={isLoading} showClient={false} />
      </Panel>
      <Panel title="Statement" description="Issued invoices and money received, oldest first, with the running balance." bodyClassName="p-0 pb-2">
        <DataTable
          rows={statement?.rows ?? []}
          rowKey={(r) => r.kind + r.id}
          empty="Nothing issued or received yet"
          columns={[
            { key: "at", header: "Date", cell: (r) => formatDateTime(r.at) },
            { key: "ref", header: "Ref", cell: (r) => <span className="font-mono text-xs">{r.ref}</span> },
            { key: "text", header: "", cell: (r) => <span className="text-xs text-muted-foreground">{r.text}</span> },
            { key: "debit", header: "Billed", className: "text-right tabular-nums", cell: (r) => (r.debit ? formatINR(r.debit) : "") },
            { key: "credit", header: "Received", className: "text-right tabular-nums text-success", cell: (r) => (r.credit ? formatINR(r.credit) : "") },
            { key: "bal", header: "Balance", className: "text-right tabular-nums font-medium", cell: (r) => formatINR(r.balance) },
          ]}
        />
      </Panel>
      <Panel title="Payments received" bodyClassName="p-0 pb-2">
        <DataTable
          rows={payments ?? []}
          rowKey={(p) => p.id}
          empty="No payments yet"
          columns={[
            { key: "at", header: "Received", cell: (p) => formatDateTime(p.received_at) },
            { key: "amount", header: "Amount", className: "text-right tabular-nums", cell: (p) => formatINR(p.amount) },
            { key: "method", header: "Method", cell: (p) => p.method.toUpperCase() },
            { key: "ref", header: "Reference", cell: (p) => p.reference || "—" },
            { key: "inv", header: "Invoice", cell: (p) => p.invoice_number ?? "On account" },
            { key: "by", header: "By", cell: (p) => <span className="text-xs">{p.by}</span> },
          ]}
        />
      </Panel>
      <OneOffInvoiceDialog open={oneOff} onOpenChange={setOneOff} clientId={client.id} />
      <PaymentDialog open={onAccount} onOpenChange={setOnAccount} clientId={client.id} />
      <ChangeDealDialog open={changing} onOpenChange={setChanging} client={client} current={terms?.current} />
    </div>
  );
}

function Settings({ client }) {
  const can = useCan();
  const confirm = useConfirm();
  const [editing, setEditing] = useState(false);
  const [secret, setSecret] = useState(null);
  const rotate = useAction(() => api.post(`clients/${client.id}/rotate-key`), { invalidate: ["client"], success: "New key made." });
  const archive = useAction(() => api.post(`clients/${client.id}/archive`, { archived: !client.archived }), { invalidate: ["clients", "client"] });
  const row = (label, value) => (
    <div className="flex justify-between gap-4 border-b py-2 text-sm last:border-0">
      <span className="text-muted-foreground">{label}</span>
      <span className="text-right">{value || "—"}</span>
    </div>
  );
  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <Panel
        title="Details"
        actions={
          can("clients.manage") && (
            <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
              <Pencil /> Edit
            </Button>
          )
        }
      >
        {row("Code", <span className="font-mono">{client.code}</span>)}
        {row("Panel API", client.api_url)}
        {client.sites?.length ? row(sitesLabel(client.sites.length), <SiteLinks sites={client.sites} className="text-right" />) : row("Player site", client.domains?.player)}
        {row("Admin site", client.domains?.admin)}
        {row("Contact", [client.contact?.name, client.contact?.email, client.contact?.phone].filter(Boolean).join(" · "))}
        {row("Notes", client.notes)}
        {row("Added", formatDateTime(client.createdAt))}
      </Panel>
      {can("clients.keys") && (
        <Panel title="Key" description="The panel obeys only requests signed with its key. Rotate it if it may have leaked; the panel refuses this control panel until its .env has the new one.">
          {row("Last rotated", client.key_rotated_at ? formatDateTime(client.key_rotated_at) : "Never")}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={async () => {
                if (!(await confirm({ title: "Make a new key?", description: "The old one stops working at once: put the new one in the panel's .env and restart it.", tone: "danger", confirmLabel: "Rotate" }))) return;
                const r = await rotate.mutateAsync().catch(() => null);
                if (r) setSecret({ env: r.data.env });
              }}
            >
              <KeyRound /> Rotate key
            </Button>
            <Button variant="ghost" onClick={async () => (await confirm({ title: client.archived ? "Restore this client?" : "Archive this client?", description: "Archived clients are left out of reports, billing and bulk actions. The panel itself is not touched.", confirmLabel: client.archived ? "Restore" : "Archive" })) && archive.mutate()}>
              {client.archived ? "Restore" : "Archive"}
            </Button>
          </div>
        </Panel>
      )}
      <ClientDialog open={editing} onOpenChange={setEditing} client={client} />
      <KeyDialog secret={secret} onClose={() => setSecret(null)} />
    </div>
  );
}

export default function ClientPage() {
  const { id } = useParams();
  const can = useCan();
  const { data: client, isLoading, error } = useClient(id);
  const { data: info, refetch: recheck, isFetching: checking } = useClientInfo(id);
  const [stateOpen, setStateOpen] = useState(false);
  if (isLoading) return null;
  if (error) return <p className="text-sm text-destructive">{error.message}</p>;
  const live = info?.state ?? null;
  return (
    <div className="space-y-6">
      <Link to="/clients" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Clients
      </Link>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            {client.name} <ProductBadge product={client.product} /> <ModelBadge model={client.model} /> <LevelBadge level={live?.level ?? client.status?.level} reachable={info ? true : client.status?.reachable} />
          </span>
        }
        description={live && live.level !== "active" ? `${LEVELS[live.level]?.label} since ${formatDateTime(live.since)} by ${live.by}: “${live.reason}”` : client.sites?.length ? `Multi-panel: ${sitesLabel(client.sites.length)} on one backend and admin panel` : client.domains?.player || client.api_url}
        actions={
          <>
            <Button variant="outline" onClick={() => recheck()} loading={checking}>
              <Activity /> Check
            </Button>
            {!client.sites?.length && client.domains?.player && (
              <Button variant="outline" asChild>
                <a href={client.domains.player} target="_blank" rel="noreferrer">
                  <ExternalLink /> Site
                </a>
              </Button>
            )}
            {can("state.change") && (
              <Button variant="outline" onClick={() => setStateOpen(true)}>
                <ShieldAlert /> Panel access
              </Button>
            )}
            <Button asChild>
              <Link to={`/clients/${client.id}/panel`}>
                <LayoutPanelLeft /> Open admin panel
              </Link>
            </Button>
          </>
        }
      />
      {info && (
        <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
          <span>Version {info.version}</span>
          <span>Up {Math.round(info.uptime_s / 3600)}h</span>
          <span>{formatNumber(info.players, 0)} players · {info.admins} admins</span>
          {info.product !== "matka" && <span>Sports {info.sportsbook ? `on (tenant ${info.sports_tenant})` : "off"}</span>}
          <span>
            {info.games.total - info.games.off.length}/{info.games.total} {info.product === "matka" ? "markets" : "games"} on
          </span>
          <span>Database {info.db ? "ok" : "down"}</span>
        </div>
      )}
      {client.sites?.length > 0 && (
        <Panel title="Sites" description="Player sites this client's panel serves (one backend, one admin panel). Players are tagged with the site they joined on.">
          <SiteLinks sites={client.sites} inline />
        </Panel>
      )}
      {client.billing_lock && (
        <div className="rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm">Locked automatically on {formatDateTime(client.billing_lock.at)} for an overdue invoice. Recording the payment reopens it.</div>
      )}
      <Tabs defaultValue="business">
        <TabsList>
          <TabsTrigger value="business">Business</TabsTrigger>
          {can("billing.read") && <TabsTrigger value="billing">Billing</TabsTrigger>}
          {can("panel.read") && <TabsTrigger value="admins">Admins</TabsTrigger>}
          {can("panel.read") && <TabsTrigger value="brand">Brand</TabsTrigger>}
          {can("audit.read") && <TabsTrigger value="activity">Activity</TabsTrigger>}
          <TabsTrigger value="settings">Settings</TabsTrigger>
        </TabsList>
        <TabsContent value="business" className="mt-4">
          <Business client={client} />
        </TabsContent>
        <TabsContent value="billing" className="mt-4">
          <Billing client={client} />
        </TabsContent>
        <TabsContent value="admins" className="mt-4">
          <Admins client={client} />
        </TabsContent>
        <TabsContent value="brand" className="mt-4">
          <BrandTab client={client} />
        </TabsContent>
        <TabsContent value="activity" className="mt-4">
          <ActivityTab client={client} />
        </TabsContent>
        <TabsContent value="settings" className="mt-4">
          <Settings client={client} />
        </TabsContent>
      </Tabs>
      <StateDialog open={stateOpen} onOpenChange={setStateOpen} clients={[client]} initial={live?.level === "active" ? "admin_locked" : "active"} onDone={() => recheck()} />
    </div>
  );
}
