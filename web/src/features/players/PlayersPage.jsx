import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Ban, Download, Plus, RefreshCw, Search, ShieldOff, Trash2, Undo2 } from "lucide-react";
import { Link } from "react-router-dom";

import { api } from "@/api/client";
import { useAction, useCan, useClients } from "@/api/hooks";
import { useConfirm } from "@/app/confirm";
import { formatDateTime, formatNumber } from "@/lib/format";
import { formatINR } from "@/lib/utils";
import { DataTable } from "@/shared/data-table";
import { Field, PageHeader, Panel, StatCard } from "@/shared/page";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/ui/dialog";
import { Input } from "@/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/ui/tabs";
import { at } from "@/lib/base";
import { SiteLink, siteOf } from "@/features/clients/sites";

const STATUS = {
  active: ["Active", "success"],
  banned: ["Banned", "destructive"],
  disabled: ["Disabled", "outline"],
  deleted: ["Deleted", "outline"],
};
const StatusBadge = ({ status }) => {
  const [label, variant] = STATUS[status] ?? [status, "outline"];
  return <Badge variant={variant}>{label}</Badge>;
};
/** One stored value as text: nested lists and objects summarised, never "[object Object]". */
const show = (v) => {
  if (v === true) return "yes";
  if (v === false) return "no";
  if (v == null || v === "") return "—";
  if (Array.isArray(v)) return `${v.length} item${v.length === 1 ? "" : "s"}`;
  if (typeof v === "object") return Object.values(v).filter((x) => x != null && typeof x !== "object").join(", ") || "on file";
  if (typeof v === "number") return formatNumber(v);
  if (/^\d{4}-\d{2}-\d{2}T/.test(String(v))) return formatDateTime(v);
  return String(v);
};
const words = (key) => key.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
const phone = (p) => (p.mobile ? `${p.dial_code ?? ""} ${p.mobile}`.trim() : "—");
const ago = (date) => {
  if (!date) return "never";
  const minutes = Math.max(0, Math.round((Date.now() - new Date(date).getTime()) / 60000));
  return minutes < 60 ? `${minutes} min ago` : minutes < 2880 ? `${Math.round(minutes / 60)} h ago` : `${Math.round(minutes / 1440)} days ago`;
};

const ClientCell = ({ client }) =>
  client ? (
    <div className="text-xs">
      <Link className="font-medium text-primary hover:underline" to={`/clients/${client.id}`} onClick={(e) => e.stopPropagation()}>
        {client.name}
      </Link>
      {(client.archived || client.level !== "active") && <p className="text-muted-foreground">{client.archived ? "archived" : client.level.replace("_", " ")}</p>}
    </div>
  ) : (
    "—"
  );

/** The player site a player joined on (multi-panel clients), linked; its key if the client no longer lists it. */
const SiteCell = ({ player }) => {
  if (!player.site) return <span className="text-xs text-muted-foreground">—</span>;
  const site = siteOf(player.client, player.site);
  return site ? <SiteLink site={site} className="text-xs" /> : <span className="font-mono text-xs">{player.site}</span>;
};

// ---- One player ----

function BanDialog({ player, onOpenChange }) {
  const [form, setForm] = useState({ reason: "", hours: "" });
  const ban = useAction(() => api.post(`players/${player.id}/ban`, { reason: form.reason, hours: form.hours ? Number(form.hours) : null }), { invalidate: ["players", "player"] });
  return (
    <Dialog open={Boolean(player)} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Ban {player?.name || phone(player ?? {})}</DialogTitle>
          <DialogDescription>On {player?.client?.name}: they are signed out at once and can’t sign in until it ends or is lifted.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await ban.mutateAsync().catch(() => null)) onOpenChange(false);
          }}
        >
          <Field label="Reason" hint="The player sees it.">
            <Input value={form.reason} minLength={3} maxLength={300} required onChange={(e) => setForm({ ...form, reason: e.target.value })} />
          </Field>
          <Field label="For how many hours" hint="Empty: until lifted.">
            <Input type="number" min="1" value={form.hours} onChange={(e) => setForm({ ...form, hours: e.target.value })} />
          </Field>
          <div className="flex justify-end">
            <Button type="submit" variant="destructive" loading={ban.isPending}>
              <Ban /> Ban
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function GlobalBanDialog({ open, onOpenChange, initial }) {
  const [form, setForm] = useState(initial ?? { kind: "mobile", value: "", reason: "" });
  const add = useAction(() => api.post("bans", form), { invalidate: ["bans", "players", "player", "players-summary", "duplicates"] });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Ban everywhere</DialogTitle>
          <DialogDescription>Every client’s panel bans whoever has this number or email, and refuses it at sign-up and sign-in. Panels that are down get it when they answer again.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await add.mutateAsync().catch(() => null)) onOpenChange(false);
          }}
        >
          <div className="grid grid-cols-[8rem_1fr] gap-3">
            <Field label="What">
              <Select value={form.kind} onValueChange={(kind) => setForm({ ...form, kind })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="mobile">Phone</SelectItem>
                  <SelectItem value="email">Email</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label={form.kind === "email" ? "Email" : "Phone number"}>
              <Input value={form.value} required onChange={(e) => setForm({ ...form, value: e.target.value })} placeholder={form.kind === "email" ? "name@example.com" : "98xxxxxxxx"} />
            </Field>
          </div>
          <Field label="Reason" hint="Shown to the player and kept in the activity log.">
            <Input value={form.reason} minLength={3} maxLength={300} required onChange={(e) => setForm({ ...form, reason: e.target.value })} />
          </Field>
          <div className="flex justify-end">
            <Button type="submit" variant="destructive" loading={add.isPending}>
              <ShieldOff /> Ban everywhere
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Row({ label, children }) {
  return (
    <div className="grid grid-cols-[9rem_1fr] gap-3 py-1.5 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <span className="min-w-0 break-words">{children ?? "—"}</span>
    </div>
  );
}

function PlayerSheet({ id, onOpenChange }) {
  const can = useCan();
  const confirm = useConfirm();
  const { data, isLoading } = useQuery({ queryKey: ["player", id], queryFn: () => api.get(`players/${id}`).then((r) => r.data), enabled: Boolean(id) });
  const [banning, setBanning] = useState(null);
  const [globalBan, setGlobalBan] = useState(null);
  const unban = useAction(() => api.post(`players/${id}/unban`, {}), { invalidate: ["players", "player"] });
  const p = data?.player;
  return (
    <Sheet open={Boolean(id)} onOpenChange={onOpenChange}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
        {isLoading || !p ? (
          <p className="p-6 text-sm text-muted-foreground">Loading…</p>
        ) : (
          <div className="space-y-5">
            <div>
              <SheetTitle className="flex items-center gap-2">
                {p.name || phone(p)} <StatusBadge status={p.status} />
              </SheetTitle>
              <SheetDescription>
                On {p.client?.name ?? "—"}. Copied {ago(p.synced_at)}
                {p.client && p.client.level !== "active" ? ` (the panel is ${p.client.archived ? "archived" : p.client.level.replace("_", " ")})` : ""}.
              </SheetDescription>
            </div>
            {can("panel.operate") && (
              <div className="flex flex-wrap gap-2">
                {/* Listed everywhere: the panel refuses both until the global ban is removed. */}
                {data.global_bans.length > 0 ? null : p.status === "banned" ? (
                  <Button size="sm" variant="outline" loading={unban.isPending} onClick={async () => (await confirm({ title: "Lift the ban?", description: `${p.name || phone(p)} can sign in to ${p.client?.name} again.`, confirmLabel: "Lift" })) && unban.mutate()}>
                    <Undo2 /> Lift ban
                  </Button>
                ) : (
                  <Button size="sm" variant="destructive" onClick={() => setBanning(p)}>
                    <Ban /> Ban on {p.client?.name}
                  </Button>
                )}
                {can("clients.manage") && p.mobile && data.global_bans.length === 0 && (
                  <Button size="sm" variant="outline" onClick={() => setGlobalBan({ kind: "mobile", value: p.mobile, reason: "" })}>
                    <ShieldOff /> Ban this number everywhere
                  </Button>
                )}
              </div>
            )}
            {data.global_bans.length > 0 && (
              <p className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm text-destructive">
                Banned everywhere: {data.global_bans.map((b) => `${b.kind === "mobile" ? "number" : "email"} ${b.value} (${b.reason})`).join("; ")}. To let them back in, remove it under Banned everywhere.
              </p>
            )}
            <div className="divide-y rounded-lg border px-4">
              {p.site && (
                <Row label="Site">
                  <SiteCell player={p} />
                </Row>
              )}
              <Row label="Phone">{phone(p)}</Row>
              <Row label="Email">{p.email}</Row>
              <Row label="Balance">{formatINR(p.balance)}</Row>
              <Row label="Bonus balance">{formatINR(p.bonus_balance)}</Row>
              <Row label="Verified">{p.verified ? "Yes" : "No"}</Row>
              {p.ban && (
                <Row label="Ban">
                  {p.ban.reason}
                  {p.ban.until ? `, until ${formatDateTime(p.ban.until)}` : ", until lifted"}
                  {p.ban.source === "platform" ? (p.ban.blocklist ? " (ban everywhere)" : " (by us)") : " (by the client)"}
                </Row>
              )}
              <Row label="Referral code">{p.referral_code}</Row>
              <Row label="Referred by">{p.referred_by}</Row>
              {p.kyc && (p.kyc.on_file ? <Row label="KYC">On file</Row> : Object.entries(p.kyc).map(([k, v]) => <Row key={`kyc-${k}`} label={`KYC: ${k.replace(/_/g, " ")}`}>{show(v)}</Row>))}
              <Row label="Joined">{formatDateTime(p.joined_at)}</Row>
              <Row label="Last change">{formatDateTime(p.changed_at)}</Row>
              {p.last_login_at && <Row label="Last sign-in">{formatDateTime(p.last_login_at)}</Row>}
              {Object.entries(p.extra ?? {})
                .filter(([, v]) => v != null && v !== "")
                .map(([k, v]) => (
                  <Row key={`extra-${k}`} label={words(k)}>
                    {/balance|withdrawal/.test(k) && typeof v === "number" ? formatINR(v) : show(v)}
                  </Row>
                ))}
              <Row label="Id on the panel">
                <span className="font-mono text-xs">{p.panel_id}</span>
              </Row>
            </div>
            {data.others.length > 0 && (
              <Panel title="Same person elsewhere" description="Accounts with this phone number or email on other clients." bodyClassName="p-0 pb-2">
                <DataTable
                  rows={data.others}
                  rowKey={(o) => o.id}
                  columns={[
                    { key: "client", header: "Client", cell: (o) => <ClientCell client={o.client} /> },
                    { key: "name", header: "Name", cell: (o) => <span className="text-xs">{o.name || "—"}</span> },
                    { key: "balance", header: "Balance", className: "text-right", cell: (o) => formatINR(o.balance) },
                    { key: "status", header: "", cell: (o) => <StatusBadge status={o.status} /> },
                  ]}
                />
              </Panel>
            )}
          </div>
        )}
        <BanDialog player={banning} onOpenChange={(o) => !o && setBanning(null)} />
        {globalBan && <GlobalBanDialog open initial={globalBan} onOpenChange={(o) => !o && setGlobalBan(null)} />}
      </SheetContent>
    </Sheet>
  );
}

// ---- Tabs ----

function AllPlayers({ onOpen }) {
  const can = useCan();
  const { data: clients } = useClients();
  const [filter, setFilter] = useState({ q: "", client: "", site: "", status: "" });
  const [typed, setTyped] = useState("");
  const [page, setPage] = useState(1);
  const query = { ...Object.fromEntries(Object.entries(filter).filter(([, v]) => v)), page, limit: 50 };
  const { data, isLoading } = useQuery({ queryKey: ["players", query], queryFn: () => api.get("players", query).then((r) => r.data), placeholderData: (previous) => previous });
  const set = (changes) => {
    setFilter((f) => ({ ...f, ...changes }));
    setPage(1);
  };
  // A multi-panel client's sites: filter by one, and a Site column while any are shown.
  const sites = (clients ?? []).find((c) => c.id === filter.client)?.sites ?? [];
  const withSites = sites.length > 0 || (!filter.client && (clients ?? []).some((c) => c.sites?.length)) || (data?.players ?? []).some((p) => p.site);
  const exportUrl = at(`api/players/export.csv?${new URLSearchParams(Object.fromEntries(Object.entries(filter).filter(([, v]) => v)))}`);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <form
          className="flex items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            set({ q: typed.trim() });
          }}
        >
          <Input className="h-9 w-64" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Phone, email, name, referral code" />
          <Button type="submit" size="sm" variant="outline">
            <Search /> Search
          </Button>
        </form>
        <Select value={filter.client || "all"} onValueChange={(v) => set({ client: v === "all" ? "" : v, site: "" })}>
          <SelectTrigger className="h-9 w-52">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All clients</SelectItem>
            {(clients ?? []).map((c) => (
              <SelectItem key={c.id} value={c.id}>
                {c.name}
                {c.archived ? " (archived)" : ""}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {sites.length > 0 && (
          <Select value={filter.site || "all"} onValueChange={(v) => set({ site: v === "all" ? "" : v })}>
            <SelectTrigger className="h-9 w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All sites</SelectItem>
              {sites.map((x) => (
                <SelectItem key={x.key} value={x.key}>
                  {x.name}
                </SelectItem>
              ))}
              <SelectItem value="none">No site</SelectItem>
            </SelectContent>
          </Select>
        )}
        <Select value={filter.status || "all"} onValueChange={(v) => set({ status: v === "all" ? "" : v })}>
          <SelectTrigger className="h-9 w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Any status</SelectItem>
            {Object.entries(STATUS).map(([value, [label]]) => (
              <SelectItem key={value} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {can("clients.manage") && (
          <Button size="sm" variant="outline" asChild>
            <a href={exportUrl}>
              <Download /> Export
            </a>
          </Button>
        )}
        <span className="ml-auto text-xs text-muted-foreground">{data ? `${formatNumber(data.total, 0)} players` : ""}</span>
      </div>
      <Panel bodyClassName="p-0 pb-2">
        <DataTable
          loading={isLoading}
          rows={data?.players ?? []}
          rowKey={(p) => p.id}
          onRowClick={(p) => onOpen(p.id)}
          empty={filter.q ? "No player matches." : "No players copied yet."}
          pager={{ page, hasNext: data?.has_next, hasPrev: page > 1, setPage }}
          columns={[
            {
              key: "player",
              header: "Player",
              cell: (p) => (
                <div className="min-w-0">
                  <p className="truncate font-medium">{p.name || "—"}</p>
                  <p className="truncate text-xs text-muted-foreground">{[phone(p), p.email].filter((v) => v && v !== "—").join(" · ")}</p>
                </div>
              ),
            },
            { key: "client", header: "Client", cell: (p) => <ClientCell client={p.client} /> },
            ...(withSites ? [{ key: "site", header: "Site", cell: (p) => <SiteCell player={p} /> }] : []),
            { key: "balance", header: "Balance", className: "text-right", cell: (p) => formatINR(p.balance) },
            { key: "status", header: "Status", cell: (p) => <StatusBadge status={p.status} /> },
            { key: "joined", header: "Joined", cell: (p) => <span className="whitespace-nowrap text-xs text-muted-foreground">{formatDateTime(p.joined_at)}</span> },
          ]}
        />
      </Panel>
    </div>
  );
}

function SharedNumbers({ onOpen }) {
  const [kind, setKind] = useState("mobile");
  const { data, isLoading } = useQuery({ queryKey: ["duplicates", kind], queryFn: () => api.get("players/duplicates", { kind }).then((r) => r.data) });
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Select value={kind} onValueChange={setKind}>
          <SelectTrigger className="h-9 w-48">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="mobile">Same phone number</SelectItem>
            <SelectItem value="email">Same email</SelectItem>
          </SelectContent>
        </Select>
        <p className="text-sm text-muted-foreground">People with accounts on more than one client.</p>
      </div>
      {isLoading && <p className="text-sm text-muted-foreground">Loading…</p>}
      {data?.groups.length === 0 && <p className="text-sm text-muted-foreground">Nobody is on more than one client.</p>}
      <div className="space-y-3">
        {(data?.groups ?? []).map((g) => (
          <Panel
            key={g.value}
            title={
              <span className="flex items-center gap-2">
                {g.value} {g.globally_banned && <Badge variant="destructive">Banned everywhere</Badge>}
              </span>
            }
            description={`${g.clients} clients`}
            bodyClassName="p-0 pb-2"
          >
            <DataTable
              rows={g.players}
              rowKey={(p) => p.id}
              onRowClick={(p) => onOpen(p.id)}
              columns={[
                { key: "client", header: "Client", cell: (p) => <ClientCell client={p.client} /> },
                { key: "name", header: "Name", cell: (p) => p.name || "—" },
                { key: "balance", header: "Balance", className: "text-right", cell: (p) => formatINR(p.balance) },
                { key: "status", header: "", cell: (p) => <StatusBadge status={p.status} /> },
                { key: "joined", header: "Joined", cell: (p) => <span className="text-xs text-muted-foreground">{formatDateTime(p.joined_at)}</span> },
              ]}
            />
          </Panel>
        ))}
      </div>
    </div>
  );
}

function GlobalBans() {
  const can = useCan();
  const confirm = useConfirm();
  const [adding, setAdding] = useState(false);
  const { data, isLoading } = useQuery({ queryKey: ["bans"], queryFn: () => api.get("bans").then((r) => r.data) });
  const remove = useAction((id) => api.delete(`bans/${id}`), { invalidate: ["bans", "players", "player", "duplicates"] });
  return (
    <Panel
      title="Banned everywhere"
      description="Phone numbers and emails no client’s panel may serve. Each panel bans the matching players and refuses them at sign-up and sign-in. Removing one lifts only the bans it caused."
      actions={
        can("clients.manage") && (
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus /> Ban a number or email
          </Button>
        )
      }
      bodyClassName="p-0 pb-2"
    >
      <DataTable
        loading={isLoading}
        rows={data?.bans ?? []}
        rowKey={(b) => b.id}
        empty="Nobody is banned everywhere."
        columns={[
          { key: "value", header: "Phone or email", cell: (b) => <span className="font-medium">{b.value}</span> },
          { key: "reason", header: "Reason", cell: (b) => <span className="text-sm">{b.reason}</span> },
          { key: "accounts", header: "Accounts", className: "text-right", cell: (b) => formatNumber(b.accounts, 0) },
          { key: "by", header: "By", cell: (b) => <span className="text-xs text-muted-foreground">{b.by}</span> },
          { key: "at", header: "When", cell: (b) => <span className="whitespace-nowrap text-xs text-muted-foreground">{formatDateTime(b.at)}</span> },
          can("clients.manage") && {
            key: "remove",
            header: "",
            className: "text-right",
            cell: (b) => (
              <Button size="sm" variant="ghost" onClick={async () => (await confirm({ title: `Lift the ban on ${b.value}?`, description: "Every panel lifts the bans this caused. Bans a client set itself stay.", confirmLabel: "Lift" })) && remove.mutate(b.id)}>
                <Trash2 /> Lift
              </Button>
            ),
          },
        ].filter(Boolean)}
      />
      {adding && <GlobalBanDialog open onOpenChange={setAdding} />}
    </Panel>
  );
}

function SyncStatus({ summary }) {
  const can = useCan();
  const sync = useAction((body) => api.post("players/sync", body), {
    invalidate: ["players", "players-summary", "duplicates"],
    success: (r) => {
      const results = r.data.results;
      const failed = results.filter((x) => !x.ok);
      return failed.length ? `Read ${results.length - failed.length} of ${results.length}; not answering: ${failed.map((x) => x.client.name).join(", ")}.` : `Read ${formatNumber(results.reduce((n, x) => n + x.read, 0), 0)} changed players.`;
    },
  });
  return (
    <Panel
      title="Copies by client"
      description="Read from each panel every 5 minutes. Kept as last read when a panel is locked, suspended, archived or gone."
      actions={
        can("panel.operate") && (
          <Button size="sm" variant="outline" loading={sync.isPending} onClick={() => sync.mutate({})}>
            <RefreshCw /> Read all now
          </Button>
        )
      }
      bodyClassName="p-0 pb-2"
    >
      <DataTable
        rows={summary?.clients ?? []}
        rowKey={(c) => c.client.id}
        columns={[
          { key: "client", header: "Client", cell: (c) => <ClientCell client={c.client} /> },
          { key: "players", header: "Players", className: "text-right", cell: (c) => formatNumber(c.players, 0) },
          { key: "banned", header: "Banned", className: "text-right", cell: (c) => formatNumber(c.by_status?.banned ?? 0, 0) },
          { key: "balance", header: "Their balances", className: "text-right", cell: (c) => formatINR(c.balance) },
          {
            key: "synced",
            header: "Copied",
            cell: (c) => (
              <div className="text-xs">
                <span className={c.sync_error ? "text-destructive" : "text-muted-foreground"}>{ago(c.synced_at)}</span>
                {c.sync_error && <p className="text-destructive">{c.sync_error}</p>}
                {c.blocklist_error && <p className="text-destructive">Ban list not delivered: {c.blocklist_error}</p>}
              </div>
            ),
          },
          can("panel.operate") && {
            key: "read",
            header: "",
            className: "text-right",
            cell: (c) =>
              !c.client.archived && (
                <Button size="sm" variant="ghost" onClick={() => sync.mutate({ client: c.client.id })}>
                  <RefreshCw /> Read
                </Button>
              ),
          },
        ].filter(Boolean)}
      />
    </Panel>
  );
}

export default function PlayersPage() {
  const [open, setOpen] = useState(null);
  const { data: summary } = useQuery({ queryKey: ["players-summary"], queryFn: () => api.get("players/summary").then((r) => r.data), refetchInterval: 60_000 });
  return (
    <div className="space-y-6">
      <PageHeader title="Players" description="Every client’s players in one place: our own copy, kept whatever happens to their panel. Ban on one client, or a number or email on every client." />
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Players" value={formatNumber(summary?.players ?? 0, 0)} hint={`${summary?.clients?.length ?? 0} clients`} />
        <StatCard label="Their balances" value={formatINR((summary?.clients ?? []).reduce((n, c) => n + c.balance, 0))} hint="As last copied" />
        <StatCard label="On more than one client" value={formatNumber(summary?.shared_numbers ?? 0, 0)} hint="Phone numbers" tone={summary?.shared_numbers ? "warning" : "default"} />
        <StatCard label="Banned everywhere" value={formatNumber(summary?.global_bans ?? 0, 0)} hint="Numbers and emails" />
      </div>
      <Tabs defaultValue="all">
        <TabsList>
          <TabsTrigger value="all">All players</TabsTrigger>
          <TabsTrigger value="shared">On several clients</TabsTrigger>
          <TabsTrigger value="bans">Banned everywhere</TabsTrigger>
          <TabsTrigger value="sync">By client</TabsTrigger>
        </TabsList>
        <TabsContent value="all" className="mt-4">
          <AllPlayers onOpen={setOpen} />
        </TabsContent>
        <TabsContent value="shared" className="mt-4">
          <SharedNumbers onOpen={setOpen} />
        </TabsContent>
        <TabsContent value="bans" className="mt-4">
          <GlobalBans />
        </TabsContent>
        <TabsContent value="sync" className="mt-4">
          <SyncStatus summary={summary} />
        </TabsContent>
      </Tabs>
      <PlayerSheet id={open} onOpenChange={(o) => !o && setOpen(null)} />
    </div>
  );
}
