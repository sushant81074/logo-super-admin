import { useCallback, useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Ban, EyeOff, Link2, Plus, Power, RefreshCw } from "lucide-react";
import { Link } from "react-router-dom";

import { api } from "@/api/client";
import { useAction, useCan } from "@/api/hooks";
import { useConfirm } from "@/app/confirm";
import { formatDateTime, formatNumber } from "@/lib/format";
import { notifyError, notifySuccess } from "@/lib/notify";
import { formatINR } from "@/lib/utils";
import { DataTable } from "@/shared/data-table";
import { Field, PageHeader, Panel, StatCard } from "@/shared/page";
import { useRange } from "@/shared/range";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/ui/dialog";
import { Input } from "@/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/select";
import { Switch } from "@/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/ui/tabs";

import { useSportsConsole } from "./console";

// The sports of the live feed, each on or off per client. A new one is off everywhere until switched on here.
const LIVE_SPORTS = [
  ["CRICKET", "Cricket"],
  ["FOOTBALL", "Football"],
  ["TENNIS", "Tennis"],
];

const useTenants = () => useQuery({ queryKey: ["sports-tenants"], queryFn: () => api.get("sports/tenants").then((r) => r.data), retry: false });
const tenantName = (tenants, id) => tenants?.find((t) => t.id === id)?.client?.name ?? tenants?.find((t) => t.id === id)?.name ?? id;

// ---- Clients: who has sports, the switches, the figures ----

function AddTenantDialog({ open, onOpenChange, unlinked, tenants }) {
  const [form, setForm] = useState({ client: "", tenant_id: "", api_key: "", token_secret: "", link: "" });
  const add = useAction(
    () =>
      api.post(
        "sports/tenants",
        form.link ? { client: form.client, tenant_id: form.link, link_only: true } : { client: form.client, tenant_id: form.tenant_id || undefined, api_key: form.api_key || undefined, token_secret: form.token_secret || undefined },
      ),
    { invalidate: ["sports-tenants"] },
  );
  const client = unlinked.find((c) => c.id === form.client);
  const unclaimed = tenants.filter((t) => !t.client);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Give a client sports</DialogTitle>
          <DialogDescription>Adds the client’s panel to the sportsbook, so its players bet from its wallet. The two values come from the panel’s .env (in its provisioning bundle).</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await add.mutateAsync().catch(() => null)) onOpenChange(false);
          }}
        >
          <Field label="Client">
            <Select value={form.client} onValueChange={(v) => setForm({ ...form, client: v, tenant_id: unlinked.find((c) => c.id === v)?.code ?? "" })}>
              <SelectTrigger>
                <SelectValue placeholder="Choose a games client" />
              </SelectTrigger>
              <SelectContent>
                {unlinked.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name} ({c.code})
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          {unclaimed.length > 0 && (
            <Field label="Or link it to a sportsbook client that already exists" hint="e.g. the panel that has used the sportsbook since before the control panel.">
              <Select value={form.link || "none"} onValueChange={(v) => setForm({ ...form, link: v === "none" ? "" : v })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No: add it as a new one</SelectItem>
                  {unclaimed.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.name} ({t.id})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          )}
          {!form.link && (
            <>
              <Field label="Sportsbook id" hint="Lower-case; the panel’s SPORTS_TENANT_ID must be the same.">
                <Input value={form.tenant_id} onChange={(e) => setForm({ ...form, tenant_id: e.target.value.toLowerCase() })} placeholder={client?.code ?? ""} />
              </Field>
              <Field label="Wallet key" hint="The panel’s SPORTSBOOK_API_KEY (16+ characters). Without it its players can’t bet.">
                <Input type="password" autoComplete="off" value={form.api_key} onChange={(e) => setForm({ ...form, api_key: e.target.value })} />
              </Field>
              <Field label="Token secret" hint="The panel’s SPORTS_TOKEN_SECRET (32+ characters). Without it its players and admins can’t connect.">
                <Input type="password" autoComplete="off" value={form.token_secret} onChange={(e) => setForm({ ...form, token_secret: e.target.value })} />
              </Field>
            </>
          )}
          <div className="flex justify-end">
            <Button type="submit" loading={add.isPending} disabled={!form.client}>
              {form.link ? <Link2 /> : <Plus />} {form.link ? "Link" : "Add"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function KeysDialog({ tenant, onOpenChange }) {
  const [form, setForm] = useState({ api_key: "", token_secret: "" });
  const save = useAction(() => api.patch(`sports/tenants/${tenant.id}`, Object.fromEntries(Object.entries(form).filter(([, v]) => v))), { invalidate: ["sports-tenants"], success: "Saved." });
  return (
    <Dialog open={Boolean(tenant)} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Keys for {tenant?.client?.name ?? tenant?.name}</DialogTitle>
          <DialogDescription>Set or rotate. They are never shown again; leave a field empty to keep it. Rotating the token secret signs its players and admins out of sports at once.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await save.mutateAsync().catch(() => null)) onOpenChange(false);
          }}
        >
          <Field label="Wallet key (SPORTSBOOK_API_KEY)">
            <Input type="password" autoComplete="off" value={form.api_key} onChange={(e) => setForm({ ...form, api_key: e.target.value })} />
          </Field>
          <Field label="Token secret (SPORTS_TOKEN_SECRET)">
            <Input type="password" autoComplete="off" value={form.token_secret} onChange={(e) => setForm({ ...form, token_secret: e.target.value })} />
          </Field>
          <div className="flex justify-end">
            <Button type="submit" loading={save.isPending} disabled={!form.api_key && !form.token_secret}>
              Save
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ClientsTab({ data }) {
  const can = useCan();
  const manage = can("clients.manage");
  const [range, picker] = useRange("7d");
  const { data: summary, error: summaryError } = useQuery({ queryKey: ["sports-summary", range.from, range.to], queryFn: () => api.get("sports/summary", { from: range.from, to: range.to }).then((r) => r.data), retry: false });
  const [adding, setAdding] = useState(false);
  const [keys, setKeys] = useState(null);
  const toggle = useAction(({ id, body }) => api.patch(`sports/tenants/${id}`, body), { invalidate: ["sports-tenants"], success: "Saved." });
  const figures = (id) => summary?.tenants?.find((t) => t.tenant_id === id);
  const all = summary?.tenants ?? [];
  const sum = (pick) => all.reduce((s, t) => s + (pick(t) || 0), 0);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {picker}
        {manage && data.unlinked.length > 0 && (
          <Button onClick={() => setAdding(true)}>
            <Plus /> Give a client sports
          </Button>
        )}
      </div>
      {summaryError && <p className="text-sm text-destructive">{summaryError.message}</p>}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Sports stakes" value={formatINR(sum((t) => t.sports.stakes))} hint={`${formatNumber(sum((t) => t.sports.bets_placed), 0)} bets placed`} />
        <StatCard label="Sports GGR" value={formatINR(sum((t) => t.sports.ggr))} tone={sum((t) => t.sports.ggr) < 0 ? "danger" : "default"} hint="Risked on settled bets less payouts" />
        <StatCard label="Open liability now" value={formatINR(sum((t) => t.sports.open_liability))} tone="warning" hint={`${formatNumber(sum((t) => t.sports.open_bets), 0)} open bets`} />
        <StatCard label="Fantasy GGR" value={formatINR(sum((t) => t.fantasy.ggr))} hint={`${formatNumber(sum((t) => t.fantasy.entries), 0)} entries, fees ${formatINR(sum((t) => t.fantasy.entry_fees))}`} />
      </div>
      <Panel title="Clients on the sportsbook" bodyClassName="p-0 pb-2">
        <DataTable
          rows={data.tenants}
          rowKey={(t) => t.id}
          columns={[
            {
              key: "client",
              header: "Client",
              cell: (t) => (
                <div>
                  {t.client ? (
                    <Link className="font-medium text-primary hover:underline" to={`/clients/${t.client.id}`}>
                      {t.client.name}
                    </Link>
                  ) : (
                    <span className="font-medium">{t.name}</span>
                  )}
                  <p className="text-xs text-muted-foreground">{t.id}</p>
                </div>
              ),
            },
            {
              key: "ready",
              header: "Connected",
              cell: (t) => (
                <div className="flex flex-wrap gap-1">
                  <Badge variant={t.wallet_ready ? "success" : "destructive"}>{t.wallet_ready ? "Wallet" : "No wallet key"}</Badge>
                  <Badge variant={t.tokens_ready ? "success" : "destructive"}>{t.tokens_ready ? "Sign-in" : "No token secret"}</Badge>
                </div>
              ),
            },
            { key: "sports", header: "Sports", cell: (t) => <Switch checked={t.sports_enabled} disabled={!manage} onCheckedChange={(v) => toggle.mutate({ id: t.id, body: { sports_enabled: v } })} aria-label="Sports on" /> },
            {
              key: "live",
              header: "Live sports",
              cell: (t) => (
                <div className="flex items-center gap-2">
                  <Switch checked={t.live_enabled === true} disabled={!manage} onCheckedChange={(v) => toggle.mutate({ id: t.id, body: { live_enabled: v } })} aria-label="Live sports on" />
                  <div className="flex gap-1">
                    {LIVE_SPORTS.map(([code, label]) => {
                      const sports = t.live_sports ?? [];
                      const on = sports.includes(code);
                      return (
                        <Button
                          key={code}
                          size="sm"
                          variant={on ? "default" : "outline"}
                          aria-pressed={on}
                          disabled={!manage || t.live_enabled !== true}
                          onClick={() => toggle.mutate({ id: t.id, body: { live_sports: on ? sports.filter((s) => s !== code) : [...sports, code] } })}
                        >
                          {label}
                        </Button>
                      );
                    })}
                  </div>
                </div>
              ),
            },
            { key: "vcricket", header: "V-Cricket", cell: (t) => <Switch checked={t.vcricket_enabled !== false} disabled={!manage} onCheckedChange={(v) => toggle.mutate({ id: t.id, body: { vcricket_enabled: v } })} aria-label="Virtual cricket on" /> },
            { key: "fantasy", header: "Fantasy", cell: (t) => <Switch checked={t.fantasy_enabled} disabled={!manage} onCheckedChange={(v) => toggle.mutate({ id: t.id, body: { fantasy_enabled: v } })} aria-label="Fantasy on" /> },
            { key: "stakes", header: "Stakes", className: "text-right", cell: (t) => formatINR(figures(t.id)?.sports.stakes) },
            { key: "ggr", header: "GGR", className: "text-right", cell: (t) => formatINR(figures(t.id)?.sports.ggr) },
            { key: "open", header: "Open liability", className: "text-right", cell: (t) => formatINR(figures(t.id)?.sports.open_liability) },
            { key: "vcricket-ggr", header: "V-Cricket GGR", className: "text-right", cell: (t) => formatINR(figures(t.id)?.vcricket?.ggr) },
            { key: "fantasy-ggr", header: "Fantasy GGR", className: "text-right", cell: (t) => formatINR(figures(t.id)?.fantasy.ggr) },
            manage && {
              key: "keys",
              header: "",
              className: "text-right",
              cell: (t) => (
                <Button size="sm" variant="outline" onClick={() => setKeys(t)}>
                  Keys
                </Button>
              ),
            },
          ].filter(Boolean)}
        />
      </Panel>
      {data.unlinked.length > 0 && <p className="text-xs text-muted-foreground">Games clients without sports: {data.unlinked.map((c) => c.name).join(", ")}.</p>}
      <AddTenantDialog open={adding} onOpenChange={setAdding} unlinked={data.unlinked} tenants={data.tenants} />
      <KeysDialog tenant={keys} onOpenChange={(o) => !o && setKeys(null)} />
    </div>
  );
}

// ---- The live console (provider session over the sportsbook's socket) ----

function ScopePicker({ tenants, value, onChange }) {
  return (
    <Select value={value || "all"} onValueChange={(v) => onChange(v === "all" ? "" : v)}>
      <SelectTrigger className="h-8 w-56">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="all">All clients</SelectItem>
        {tenants.map((t) => (
          <SelectItem key={t.id} value={t.id}>
            {t.client?.name ?? t.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function BookTab({ live, tenants }) {
  const confirm = useConfirm();
  const [scope, setScope] = useState("");
  const [overview, setOverview] = useState(null);
  const [fixtures, setFixtures] = useState([]);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    if (live.status !== "ready") return;
    setBusy(true);
    try {
      const payload = scope ? { tenantId: scope } : {};
      const [o, f] = await Promise.all([live.request("overview", payload), live.request("fixtures:list", payload)]);
      setOverview(o);
      setFixtures(f.fixtures);
    } catch (error) {
      notifyError(error.message);
    } finally {
      setBusy(false);
    }
  }, [live, scope]);
  useEffect(() => {
    load();
  }, [load]);
  // Matches and the book change all the time: refresh on the sportsbook's pushes (at most every 5 s).
  useEffect(() => {
    let last = 0;
    return live.subscribe((event) => {
      if (!["fixture", "exposure", "bet"].includes(event) || Date.now() - last < 5000) return;
      last = Date.now();
      load();
    });
  }, [live, load]);

  const act = async (event, payload, done) => {
    try {
      await live.request(event, payload);
      notifySuccess(done);
      load();
    } catch (error) {
      notifyError(error.message);
    }
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <ScopePicker tenants={tenants} value={scope} onChange={setScope} />
        <Button size="sm" variant="outline" onClick={load} loading={busy}>
          <RefreshCw /> Refresh
        </Button>
      </div>
      {overview && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="Open bets" value={formatNumber(overview.open.bets, 0)} hint={`Staked ${formatINR(overview.open.staked)}`} />
          <StatCard label="Open liability" value={formatINR(overview.open.liability)} tone="warning" />
          <StatCard label="Today’s stakes" value={formatINR(overview.today.staked)} hint={`${formatNumber(overview.today.bets, 0)} bets`} />
          <StatCard label="Today’s payouts" value={formatINR(overview.today.paid)} />
        </div>
      )}
      {overview?.providers?.length > 0 && (
        <div className="flex flex-wrap gap-2 text-xs">
          {overview.providers.map((p) => (
            <Badge key={p.provider ?? p.code ?? p.id} variant={p.isUp ?? p.up ? "success" : "destructive"}>
              Odds feed {p.provider ?? p.code}: {p.isUp ?? p.up ? "up" : "down"}
            </Badge>
          ))}
        </div>
      )}
      <Panel title="Matches" description="Off: no one can bet on it (every client). Hide: only that client’s players stop seeing it." bodyClassName="p-0 pb-2">
        <DataTable
          rows={fixtures}
          rowKey={(f) => f.id}
          empty={live.status === "ready" ? "No matches from the odds feed yet." : "Connecting…"}
          columns={[
            {
              key: "name",
              header: "Match",
              cell: (f) => (
                <div>
                  <p className="font-medium">{f.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {f.sport} · {f.competition} · {formatDateTime(f.startTime)}
                  </p>
                </div>
              ),
            },
            { key: "status", header: "Status", cell: (f) => <Badge variant={f.inPlay ? "success" : "outline"}>{f.inPlay ? "Live" : f.status}</Badge> },
            { key: "open", header: "Open bets", className: "text-right", cell: (f) => formatNumber(f.openBets, 0) },
            { key: "liability", header: "Liability", className: "text-right", cell: (f) => formatINR(f.openLiability) },
            { key: "hidden", header: "Hidden for", cell: (f) => <span className="text-xs text-muted-foreground">{(f.hiddenBy ?? []).map((id) => tenantName(tenants, id)).join(", ") || "—"}</span> },
            {
              key: "actions",
              header: "",
              className: "text-right",
              cell: (f) => (
                <div className="flex justify-end gap-1.5">
                  {scope && (
                    <Button size="sm" variant="outline" onClick={() => act("fixture:hide", { fixtureId: f.id, hidden: !f.hidden, tenantId: scope }, f.hidden ? "Shown again." : "Hidden for that client.")}>
                      <EyeOff /> {f.hidden ? "Show" : "Hide"}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant={f.isEnabled ? "ghost" : "success"}
                    onClick={async () =>
                      (!f.isEnabled || (await confirm({ title: `Switch off ${f.name}?`, description: "No client’s players can bet on it until it is switched on again. Bets already placed stay.", tone: "danger", confirmLabel: "Switch off" }))) &&
                      act("fixture:enable", { fixtureId: f.id, enabled: !f.isEnabled }, f.isEnabled ? "Switched off for everyone." : "Switched on.")
                    }
                  >
                    <Power /> {f.isEnabled ? "Off" : "On"}
                  </Button>
                </div>
              ),
            },
          ]}
        />
      </Panel>
    </div>
  );
}

const BET_STATUSES = ["ACCEPTED", "PENDING", "SETTLED", "REJECTED"];

const pad = (n) => String(n).padStart(2, "0");
const localInput = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;

/** Cancels a market's bets from a stretch of time, for one client or all: the odds source did so with its own after a wrong rate. */
function CancelByTimeDialog({ live, tenants, notice, onClose }) {
  const [form, setForm] = useState(() => ({ scope: "", from: localInput(notice.from ? new Date(notice.from) : new Date(Date.parse(notice.at) - 5 * 60_000)), to: localInput(new Date(notice.to ?? notice.at)), reason: notice.notice.slice(0, 200) }));
  const [found, setFound] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (key, value) => {
    setForm((f) => ({ ...f, [key]: value }));
    if (key !== "reason") setFound(null);
  };
  const send = async (confirm) => {
    setBusy(true);
    try {
      const reply = await live.request("bets:void-window", { marketId: notice.marketId, from: new Date(form.from).toISOString(), to: new Date(form.to).toISOString(), reason: form.reason.trim() || undefined, confirm, ...(form.scope && { tenantId: form.scope }) });
      if (!confirm) return setFound(reply.bets);
      notifySuccess(`${reply.voided} bet${reply.voided === 1 ? "" : "s"} cancelled, stakes returned.`);
      onClose();
    } catch (error) {
      notifyError(error.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Cancel bets by time</DialogTitle>
          <DialogDescription>
            {notice.fixtureName} · {notice.marketName}. Every bet placed or accepted between the two times gets its money back.
          </DialogDescription>
        </DialogHeader>
        <p className="rounded-lg border px-3 py-2 text-sm">{notice.notice}</p>
        <ScopePicker tenants={tenants} value={form.scope} onChange={(v) => set("scope", v)} />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="From">
            <Input type="datetime-local" step="1" value={form.from} onChange={(e) => set("from", e.target.value)} />
          </Field>
          <Field label="To">
            <Input type="datetime-local" step="1" value={form.to} onChange={(e) => set("to", e.target.value)} />
          </Field>
        </div>
        <Field label="Reason (kept in the audit log)">
          <Input value={form.reason} maxLength={200} onChange={(e) => set("reason", e.target.value)} />
        </Field>
        {found && (
          <div className="max-h-48 overflow-y-auto rounded-lg border p-2 text-xs">
            {found.length === 0 && <p className="text-muted-foreground">No bets in that time.</p>}
            {found.map((b) => (
              <p key={b.id} className="flex justify-between gap-3">
                <span className="truncate">
                  {tenantName(tenants, b.tenantId)} · {b.userName ?? b.userId} · {betText(b)}
                </span>
                <span>{formatINR(b.stake)}</span>
              </p>
            ))}
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" disabled={busy || !form.from || !form.to} onClick={() => send(false)}>
            Find bets
          </Button>
          <Button variant="destructive" disabled={busy || !found?.length || form.reason.trim().length < 3} onClick={() => send(true)}>
            Cancel {found?.length || ""} bets
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const betText = (b) => `${b.side ? `${b.side} ` : ""}${b.kind === "LINE" ? `${b.line} @ ${b.rate}` : `${b.selectionName} @ ${b.price}`}`;

function BetsTab({ live, tenants }) {
  const confirm = useConfirm();
  const [scope, setScope] = useState("");
  const [status, setStatus] = useState("ACCEPTED");
  const [rows, setRows] = useState([]);
  const [notices, setNotices] = useState([]);
  const [cancelling, setCancelling] = useState(null);
  const load = useCallback(async () => {
    if (live.status !== "ready") return;
    try {
      setRows((await live.request("bets:list", { ...(scope ? { tenantId: scope } : {}), ...(status ? { status } : {}), limit: 100 })).bets);
      setNotices((await live.request("notices:list", scope ? { tenantId: scope } : {})).notices);
    } catch (error) {
      notifyError(error.message);
    }
  }, [live, scope, status]);
  useEffect(() => {
    load();
  }, [load]);
  const voidBet = async (bet) => {
    const ok = await confirm({ title: `Void this bet of ${formatINR(bet.stake)}?`, description: `${bet.userName ?? bet.userId} (${tenantName(tenants, bet.tenantId)}) on ${bet.selectionName}, ${bet.marketName}. The stake goes back to the player’s wallet.`, tone: "danger", confirmLabel: "Void" });
    if (!ok) return;
    try {
      await live.request("bet:void", { betId: bet.id, reason: "Voided by the provider" });
      notifySuccess("Voided.");
      load();
    } catch (error) {
      notifyError(error.message);
    }
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <ScopePicker tenants={tenants} value={scope} onChange={setScope} />
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="h-8 w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {BET_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {s.toLowerCase()}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button size="sm" variant="outline" onClick={load}>
          <RefreshCw /> Refresh
        </Button>
      </div>
      {notices.length > 0 && (
        <Panel title="Notes from the odds source" description="When it showed a wrong rate it cancels its own bets from those seconds. Cancel ours for the same times, or they stand." bodyClassName="p-0">
          <ul className="max-h-72 divide-y overflow-y-auto">
            {notices.map((n) => (
              <li key={n.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
                <div className="min-w-0">
                  <p className="text-sm">{n.notice}</p>
                  <p className="text-xs text-muted-foreground">
                    {n.fixtureName} · {n.marketName} · {formatDateTime(n.at)} · {n.bets} bet{n.bets === 1 ? "" : "s"}
                  </p>
                </div>
                <Button size="sm" variant="outline" disabled={!n.bets} onClick={() => setCancelling(n)}>
                  Cancel bets by time
                </Button>
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {cancelling && (
        <CancelByTimeDialog
          live={live}
          tenants={tenants}
          notice={cancelling}
          onClose={() => {
            setCancelling(null);
            load();
          }}
        />
      )}
      <Panel bodyClassName="p-0 pb-2">
        <DataTable
          rows={rows}
          rowKey={(b) => b.id}
          empty="No bets."
          columns={[
            { key: "at", header: "Placed", cell: (b) => <span className="whitespace-nowrap text-xs">{formatDateTime(b.placedAt)}</span> },
            { key: "client", header: "Client", cell: (b) => <span className="text-xs">{tenantName(tenants, b.tenantId)}</span> },
            { key: "player", header: "Player", cell: (b) => <span className="text-xs">{b.userName ?? b.userId}</span> },
            {
              key: "bet",
              header: "Bet",
              cell: (b) => (
                <div className="text-xs">
                  <p className="font-medium">
                    {betText(b)}
                  </p>
                  <p className="text-muted-foreground">
                    {b.fixtureName} · {b.marketName}
                    {b.inPlay ? " · in play" : ""}
                  </p>
                </div>
              ),
            },
            { key: "stake", header: "Stake", className: "text-right", cell: (b) => formatINR(b.stake) },
            { key: "liability", header: "Liability", className: "text-right", cell: (b) => formatINR(b.liability) },
            { key: "status", header: "Status", cell: (b) => <Badge variant="outline">{String(b.outcome ?? b.status).toLowerCase()}</Badge> },
            {
              key: "void",
              header: "",
              className: "text-right",
              cell: (b) =>
                ["ACCEPTED", "SETTLED"].includes(b.status) && (
                  <Button size="sm" variant="ghost" onClick={() => voidBet(b)}>
                    <Ban /> Void
                  </Button>
                ),
            },
          ]}
        />
      </Panel>
    </div>
  );
}

const LIMIT_FIELDS = [
  ["minStake", "Min stake"],
  ["maxStake", "Max stake"],
  ["maxProfit", "Max profit per bet"],
  ["maxMarketLiability", "Max liability per market"],
  ["delayPrematchMs", "Delay before the match (ms)"],
  ["delayInplayMs", "Delay in play (ms)"],
];

function LimitsTab({ live, tenants }) {
  const [rows, setRows] = useState([]);
  const [editing, setEditing] = useState(null);
  const load = useCallback(async () => {
    if (live.status !== "ready") return;
    try {
      setRows((await live.request("limits:list")).limits);
    } catch (error) {
      notifyError(error.message);
    }
  }, [live]);
  useEffect(() => {
    load();
  }, [load]);
  const save = async () => {
    try {
      const body = { tenantId: editing.tenantId ?? null, sport: editing.sport.trim().toUpperCase() || null, marketType: editing.marketType.trim().toUpperCase() || null };
      for (const [key] of LIMIT_FIELDS) body[key] = Number(editing[key]);
      const reply = await live.request("limits:save", body);
      notifySuccess(reply.clamped?.length ? `Saved; tightened to the provider’s rule: ${reply.clamped.join(", ")}.` : "Saved.");
      setEditing(null);
      load();
    } catch (error) {
      notifyError(error.message);
    }
  };
  // A client's own general rule: without one it is on the standard.
  const reset = async (r) => {
    try {
      await live.request("limits:reset", { tenantId: r.tenantId });
      notifySuccess(`${tenantName(tenants, r.tenantId)} is back on the standard.`);
      load();
    } catch (error) {
      notifyError(error.message);
    }
  };
  const standard = rows.find((r) => !r.tenantId && !r.sport && !r.marketType);
  const start = (tenantId) => setEditing({ tenantId, sport: "", marketType: "", ...Object.fromEntries(LIMIT_FIELDS.map(([k]) => [k, standard?.[k] ?? ""])) });
  const scopeOf = (r) => [r.tenantId ? tenantName(tenants, r.tenantId) : "Every client", r.sport ?? "all sports", r.marketType ?? "all markets"].join(" · ");
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">“Every client · all sports · all markets” is the standard. A client’s own minimum and maximum stake, set here or in its admin, replace the standard’s, up to the most a player may risk on one market. Everything else, and a rule you add for one sport or market, is a ceiling: a client can only be stricter.</p>
      <Panel
        title="Stake limits"
        actions={
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={!tenants.length} onClick={() => start(tenants[0].id)}>
              <Plus /> Set a client’s limits
            </Button>
            <Button size="sm" onClick={() => start(null)}>
              <Plus /> Add a rule for every client
            </Button>
          </div>
        }
        bodyClassName="p-0 pb-2"
      >
        <DataTable
          rows={rows}
          rowKey={(r) => r.id}
          empty="No limits set: the sportsbook’s defaults apply."
          columns={[
            { key: "scope", header: "Applies to", cell: (r) => <span className="text-xs">{scopeOf(r)}</span> },
            ...LIMIT_FIELDS.map(([key, label]) => ({ key, header: label, className: "text-right", cell: (r) => (r[key] === null || r[key] === undefined ? "—" : key.startsWith("delay") ? formatNumber(r[key], 0) : formatINR(r[key])) })),
            {
              key: "edit",
              header: "",
              className: "text-right",
              cell: (r) => (
                <div className="flex justify-end gap-2">
                  {r.tenantId && !r.sport && !r.marketType && (
                    <Button size="sm" variant="ghost" onClick={() => reset(r)}>
                      Use the standard
                    </Button>
                  )}
                  <Button size="sm" variant="outline" onClick={() => setEditing({ ...r, sport: r.sport ?? "", marketType: r.marketType ?? "" })}>
                    Edit
                  </Button>
                </div>
              ),
            },
          ]}
        />
      </Panel>
      <Dialog open={Boolean(editing)} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing?.tenantId ? `Limits for ${tenantName(tenants, editing.tenantId)}` : "Limits for every client"}</DialogTitle>
            <DialogDescription>Empty sport or market type: all of them. Every value is needed. {editing?.tenantId ? "The client’s admin sees these and can change them." : "Clients can set their own for their players."}</DialogDescription>
          </DialogHeader>
          {editing && (
            <form
              className="grid gap-3 sm:grid-cols-2"
              onSubmit={(e) => {
                e.preventDefault();
                save();
              }}
            >
              {editing.tenantId && !editing.id && (
                <div className="sm:col-span-2">
                  <Field label="Client">
                    <Select value={editing.tenantId} onValueChange={(tenantId) => setEditing({ ...editing, tenantId })}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {tenants.map((t) => (
                          <SelectItem key={t.id} value={t.id}>
                            {t.client?.name ?? t.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                </div>
              )}
              <Field label="Sport">
                <Input disabled={Boolean(editing.id)} value={editing.sport} onChange={(e) => setEditing({ ...editing, sport: e.target.value })} placeholder="e.g. cricket" />
              </Field>
              <Field label="Market type">
                <Input disabled={Boolean(editing.id)} value={editing.marketType} onChange={(e) => setEditing({ ...editing, marketType: e.target.value })} placeholder="e.g. MATCH_ODDS" />
              </Field>
              {LIMIT_FIELDS.map(([key, label]) => (
                <Field key={key} label={label}>
                  <Input type="number" min={key.startsWith("delay") ? "0" : "1"} max={key.startsWith("delay") ? "30000" : undefined} required value={editing[key] ?? ""} onChange={(e) => setEditing({ ...editing, [key]: e.target.value })} />
                </Field>
              ))}
              <div className="flex justify-end sm:col-span-2">
                <Button type="submit">Save</Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function FantasyTab({ live, tenants }) {
  const confirm = useConfirm();
  const [scope, setScope] = useState("");
  const [rows, setRows] = useState([]);
  const load = useCallback(async () => {
    if (live.status !== "ready") return;
    try {
      setRows((await live.request("fantasy:contests:list", scope ? { tenantId: scope } : {})).contests);
    } catch (error) {
      notifyError(error.message);
    }
  }, [live, scope]);
  useEffect(() => {
    load();
  }, [load]);
  const cancel = async (c) => {
    if (!(await confirm({ title: `Cancel “${c.name}”?`, description: "Every entry fee is refunded to the players’ wallets.", tone: "danger", confirmLabel: "Cancel contest" }))) return;
    try {
      const reply = await live.request("fantasy:contest:cancel", { contestIds: [c.id], reason: "Cancelled by the provider" });
      notifySuccess(reply.notCancellable?.length ? "It can’t be cancelled any more." : "Cancelled and refunded.");
      load();
    } catch (error) {
      notifyError(error.message);
    }
  };
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <ScopePicker tenants={tenants} value={scope} onChange={setScope} />
        <Button size="sm" variant="outline" onClick={load}>
          <RefreshCw /> Refresh
        </Button>
      </div>
      <Panel title="Contests" bodyClassName="p-0 pb-2">
        <DataTable
          rows={rows}
          rowKey={(c) => c.id}
          empty="No contests."
          columns={[
            {
              key: "name",
              header: "Contest",
              cell: (c) => (
                <div>
                  <p className="font-medium">{c.name}</p>
                  <p className="text-xs text-muted-foreground">{c.fixtureName}</p>
                </div>
              ),
            },
            { key: "client", header: "Client", cell: (c) => <span className="text-xs">{tenantName(tenants, c.tenantId)}</span> },
            { key: "fee", header: "Entry", className: "text-right", cell: (c) => formatINR(c.entryFee) },
            { key: "entries", header: "Entries", className: "text-right", cell: (c) => `${formatNumber(c.entries, 0)} / ${formatNumber(c.maxEntries, 0)}` },
            { key: "pool", header: "Prize pool", className: "text-right", cell: (c) => formatINR(c.prizePool) },
            { key: "status", header: "Status", cell: (c) => <Badge variant="outline">{String(c.status).toLowerCase()}</Badge> },
            { key: "locks", header: "Locks", cell: (c) => <span className="whitespace-nowrap text-xs">{formatDateTime(c.locksAt)}</span> },
            {
              key: "cancel",
              header: "",
              className: "text-right",
              cell: (c) =>
                ["OPEN", "LOCKED", "UPCOMING"].includes(c.status) && (
                  <Button size="sm" variant="ghost" onClick={() => cancel(c)}>
                    Cancel
                  </Button>
                ),
            },
          ]}
        />
      </Panel>
    </div>
  );
}

function ActivityTab({ tenants }) {
  const { data, isLoading, error } = useQuery({ queryKey: ["sports-audit"], queryFn: () => api.get("sports/audit", { limit: 200 }).then((r) => r.data), retry: false });
  return (
    <Panel title="On the sportsbook" description="What the provider’s people and the clients’ admins changed there." bodyClassName="p-0 pb-2">
      {error && <p className="p-5 text-sm text-destructive">{error.message}</p>}
      <DataTable
        loading={isLoading}
        rows={data?.entries ?? []}
        rowKey={(r, i) => r.id ?? i}
        columns={[
          { key: "at", header: "When", cell: (r) => <span className="whitespace-nowrap text-xs">{formatDateTime(r.createdAt ?? r.created_at ?? r.at)}</span> },
          { key: "who", header: "Who", cell: (r) => <span className="text-xs">{r.actorName ?? r.actor_name ?? r.actor?.name ?? "—"}</span> },
          { key: "client", header: "Client", cell: (r) => <span className="text-xs">{r.tenantId ?? r.tenant_id ? tenantName(tenants, r.tenantId ?? r.tenant_id) : "Every client"}</span> },
          { key: "action", header: "Action", cell: (r) => <Badge variant="outline">{r.action}</Badge> },
          { key: "what", header: "On", cell: (r) => <span className="text-xs text-muted-foreground">{[r.entityType ?? r.entity_type, r.entityId ?? r.entity_id].filter(Boolean).join(" ")}</span> },
        ]}
      />
    </Panel>
  );
}

export default function SportsPage() {
  const can = useCan();
  const { data, error, isLoading } = useTenants();
  const [tab, setTab] = useState("clients");
  const liveTabs = ["book", "bets", "limits", "fantasy"];
  const operate = can("panel.operate");
  const live = useSportsConsole(Boolean(data) && operate && liveTabs.includes(tab));
  const tenants = useMemo(() => data?.tenants ?? [], [data]);
  return (
    <div className="space-y-6">
      <PageHeader
        title="Sports and fantasy"
        description="The central sportsbook every client’s sports run on: who has it, their figures, and the live book."
        actions={
          liveTabs.includes(tab) && (
            <Badge variant={live.status === "ready" ? "success" : live.status === "error" ? "destructive" : "outline"}>{live.status === "ready" ? "Live" : live.status === "error" ? "Not connected" : "Connecting…"}</Badge>
          )
        }
      />
      {error && <p className="text-sm text-destructive">{error.message}</p>}
      {live.error && liveTabs.includes(tab) && <p className="text-sm text-destructive">{live.error}</p>}
      {!isLoading && data && (
        <Tabs value={tab} onValueChange={setTab}>
          <TabsList>
            <TabsTrigger value="clients">Clients</TabsTrigger>
            {operate && <TabsTrigger value="book">Live book</TabsTrigger>}
            {operate && <TabsTrigger value="bets">Bets</TabsTrigger>}
            {operate && <TabsTrigger value="limits">Limits</TabsTrigger>}
            {operate && <TabsTrigger value="fantasy">Fantasy</TabsTrigger>}
            {can("audit.read") && <TabsTrigger value="activity">Activity</TabsTrigger>}
          </TabsList>
          <TabsContent value="clients" className="mt-4">
            <ClientsTab data={data} />
          </TabsContent>
          <TabsContent value="book" className="mt-4">
            <BookTab live={live} tenants={tenants} />
          </TabsContent>
          <TabsContent value="bets" className="mt-4">
            <BetsTab live={live} tenants={tenants} />
          </TabsContent>
          <TabsContent value="limits" className="mt-4">
            <LimitsTab live={live} tenants={tenants} />
          </TabsContent>
          <TabsContent value="fantasy" className="mt-4">
            <FantasyTab live={live} tenants={tenants} />
          </TabsContent>
          <TabsContent value="activity" className="mt-4">
            <ActivityTab tenants={tenants} />
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
