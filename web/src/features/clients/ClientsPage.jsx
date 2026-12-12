import { useState } from "react";
import { Activity, Plus, ShieldAlert } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";
import { useCan, useClients } from "@/api/hooks";
import { LevelBadge, ModelBadge, ProductBadge } from "@/lib/levels";
import { notifyError, notifySuccess } from "@/lib/notify";
import { formatDateTime, formatNumber } from "@/lib/format";
import { formatINR } from "@/lib/utils";
import { DataTable } from "@/shared/data-table";
import { PageHeader, Panel } from "@/shared/page";
import { Button } from "@/ui/button";
import { Checkbox } from "@/ui/checkbox";
import { Input } from "@/ui/input";

import { DealText, StageBadge, dayLabel } from "@/features/billing/deal";
import { cn } from "@/lib/utils";

import { ClientDialog, KeyDialog, StateDialog } from "./dialogs";
import { sitesLabel } from "./sites";

const PRODUCTS = [
  ["all", "All panels"],
  ["games", "Games"],
  ["matka", "Matka"],
];

export default function ClientsPage() {
  const { data: clients = [], isLoading } = useClients();
  const can = useCan();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [selected, setSelected] = useState(new Set());
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(null);
  const [product, setProduct] = useState("all");
  const [secret, setSecret] = useState(null);
  const [stateFor, setStateFor] = useState(null);
  const [checking, setChecking] = useState(false);

  const shown = clients.filter((c) => (product === "all" || (c.product ?? "games") === product) && `${c.name} ${c.code} ${c.domains?.player ?? ""} ${(c.sites ?? []).map((s) => `${s.name} ${s.domain}`).join(" ")} ${c.contact?.name ?? ""}`.toLowerCase().includes(search.toLowerCase()));
  const count = (p) => (p === "all" ? clients.length : clients.filter((c) => (c.product ?? "games") === p).length);
  const chosen = clients.filter((c) => selected.has(c.id));
  const toggle = (id) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const checkAll = async () => {
    setChecking(true);
    try {
      const r = await api.post("health");
      const down = r.data.filter((c) => !c.status.reachable);
      notifySuccess(down.length ? `${down.length} panel(s) unreachable.` : "Every panel answered.");
      qc.invalidateQueries({ queryKey: ["clients"] });
    } catch (e) {
      notifyError(e.message);
    } finally {
      setChecking(false);
    }
  };

  const columns = [
    {
      key: "pick",
      header: <Checkbox checked={shown.length > 0 && shown.every((c) => selected.has(c.id))} onCheckedChange={(v) => setSelected(v ? new Set(shown.map((c) => c.id)) : new Set())} aria-label="Select all" />,
      className: "w-10",
      cell: (c) => <Checkbox checked={selected.has(c.id)} onCheckedChange={() => toggle(c.id)} onClick={(e) => e.stopPropagation()} aria-label={`Select ${c.name}`} />,
    },
    {
      key: "name",
      header: "Client",
      cell: (c) => (
        <div className="min-w-0">
          <p className="truncate font-medium">{c.name}</p>
          <p className="truncate text-xs text-muted-foreground">
            {c.code} ·{" "}
            {c.sites?.length ? (
              <span title={c.sites.map((s) => `${s.name}: https://${s.domain}`).join("\n")}>{sitesLabel(c.sites.length)}</span>
            ) : (
              c.domains?.player || c.api_url
            )}
          </p>
        </div>
      ),
    },
    { key: "product", header: "Product", cell: (c) => <ProductBadge product={c.product} /> },
    { key: "model", header: "Model", cell: (c) => <ModelBadge model={c.model} /> },
    {
      key: "status",
      header: "Panel",
      cell: (c) => (
        <div className="space-y-1">
          <LevelBadge level={c.status?.level} reachable={c.status?.reachable} />
          {c.billing_lock && <p className="text-[11px] text-warning">Locked for an unpaid invoice</p>}
          {c.status?.reachable === false && <p className="max-w-[14rem] truncate text-[11px] text-muted-foreground" title={c.status.error}>{c.status.error}</p>}
        </div>
      ),
    },
    { key: "deal", header: "Deal (ours / theirs)", cell: (c) => <div className="text-xs"><DealText deal={c.deal} /><p className="text-muted-foreground">{c.plan?.cycle === "monthly" ? "Monthly" : "Weekly"}</p></div> },
    { key: "contract", header: "Contract", cell: (c) => <div className="space-y-0.5 text-xs"><StageBadge stage={c.contract?.stage} /><p className="text-muted-foreground">{c.contract?.provided_on ? `Provided ${dayLabel(c.contract.provided_on)}` : "—"}</p></div> },
    { key: "players", header: "Players", className: "text-right tabular-nums", cell: (c) => (c.status?.players == null ? "—" : formatNumber(c.status.players, 0)) },
    {
      key: "due",
      header: "Owed to us",
      className: "text-right tabular-nums",
      cell: (c) => (c.billing?.due > 0 ? <span className={c.billing.overdue > 0 ? "font-semibold text-destructive" : ""}>{formatINR(c.billing.due)}</span> : <span className="text-muted-foreground">—</span>),
    },
    { key: "version", header: "Version", cell: (c) => <span className="text-xs text-muted-foreground">{c.status?.version || "—"}</span> },
    { key: "checked", header: "Checked", cell: (c) => <span className="text-xs text-muted-foreground">{formatDateTime(c.status?.checked_at)}</span> },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Clients"
        description="Every games and matka panel you run or sold: when it was provided, its deal and what it owes. Select clients to lock, suspend or reopen them together."
        actions={
          <>
            <Button variant="outline" onClick={checkAll} loading={checking}>
              <Activity /> Check all
            </Button>
            {can("clients.manage") && (
              <>
                <Button variant="outline" onClick={() => setAdding("matka")}>
                  <Plus /> Add matka panel
                </Button>
                <Button onClick={() => setAdding("games")}>
                  <Plus /> Add games panel
                </Button>
              </>
            )}
          </>
        }
      />

      {chosen.length > 0 && can("state.change") && (
        <div className="sticky top-[calc(var(--shell-topbar-height)+8px)] z-20 flex flex-wrap items-center gap-3 rounded-xl border border-primary/40 bg-card/95 p-3 shadow-lg backdrop-blur">
          <ShieldAlert className="size-4 text-warning" />
          <span className="text-sm font-medium">{chosen.length} selected</span>
          <div className="ml-auto flex flex-wrap gap-2">
            <Button size="sm" variant="success" onClick={() => setStateFor({ clients: chosen, level: "active" })}>
              Reopen
            </Button>
            <Button size="sm" variant="outline" onClick={() => setStateFor({ clients: chosen, level: "admin_locked" })}>
              Lock admins
            </Button>
            <Button size="sm" variant="destructive" onClick={() => setStateFor({ clients: chosen, level: "suspended" })}>
              Suspend
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
              Clear
            </Button>
          </div>
        </div>
      )}

      <Panel
        title={
          <span className="flex flex-wrap rounded-lg border bg-secondary/40 p-0.5">
            {PRODUCTS.map(([key, text]) => (
              <button key={key} type="button" onClick={() => setProduct(key)} className={cn("rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground", product === key && "bg-background text-foreground shadow-sm")}>
                {text} <span className="tabular-nums opacity-70">{count(key)}</span>
              </button>
            ))}
          </span>
        }
        actions={<Input className="h-8 w-56" placeholder="Search name, code, domain, contact" value={search} onChange={(e) => setSearch(e.target.value)} />}
        bodyClassName="p-0 pb-2"
      >
        <DataTable columns={columns} rows={shown} loading={isLoading} rowKey={(c) => c.id} onRowClick={(c) => navigate(`/clients/${c.id}`)} empty="No clients yet. Add the first one." />
      </Panel>

      <ClientDialog open={Boolean(adding)} onOpenChange={(o) => !o && setAdding(null)} product={adding ?? "games"} onCreated={(data) => setSecret({ env: data.env })} />
      <KeyDialog secret={secret} onClose={() => setSecret(null)} />
      <StateDialog open={Boolean(stateFor)} onOpenChange={(open) => !open && setStateFor(null)} clients={stateFor?.clients ?? []} initial={stateFor?.level} onDone={() => setSelected(new Set())} />
    </div>
  );
}
