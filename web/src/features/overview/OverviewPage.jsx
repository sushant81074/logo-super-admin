import { AlertTriangle, ArrowDownToLine, ArrowUpFromLine, Coins, HandCoins, Percent, RefreshCw, TrendingUp, Users, Wallet } from "lucide-react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";
import { useOverview } from "@/api/hooks";
import { LevelBadge, ModelBadge } from "@/lib/levels";
import { formatINR } from "@/lib/utils";
import { formatNumber } from "@/lib/format";
import { DataTable } from "@/shared/data-table";
import { PageHeader, Panel, StatCard } from "@/shared/page";
import { useRange } from "@/shared/range";
import { Button } from "@/ui/button";

const short = (v) => {
  const n = Number(v) || 0;
  const a = Math.abs(n);
  if (a >= 1e7) return `${(n / 1e7).toFixed(1)}Cr`;
  if (a >= 1e5) return `${(n / 1e5).toFixed(1)}L`;
  if (a >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(Math.round(n));
};

const tone = (v) => (v < 0 ? "danger" : "default");

function DailyChart({ rows }) {
  if (!rows?.length) return <p className="py-12 text-center text-sm text-muted-foreground">No play in this range.</p>;
  return (
    <div className="h-72">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap={2}>
          <CartesianGrid vertical={false} stroke="hsl(var(--border))" />
          <XAxis dataKey="day" tickFormatter={(d) => d.slice(5)} tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }} axisLine={false} tickLine={false} minTickGap={16} />
          <YAxis tickFormatter={short} tick={{ fill: "hsl(var(--muted-foreground))", fontSize: 11 }} axisLine={false} tickLine={false} width={48} />
          <Tooltip
            cursor={{ fill: "hsl(var(--accent))" }}
            contentStyle={{ background: "hsl(var(--popover))", border: "1px solid hsl(var(--border))", borderRadius: 10, fontSize: 12 }}
            labelStyle={{ color: "hsl(var(--foreground))", fontWeight: 600 }}
            formatter={(value, name) => [formatINR(value), name === "ggr" ? "GGR" : name]}
          />
          <Bar dataKey="ggr" name="ggr" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} maxBarSize={36} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

export default function OverviewPage() {
  const [range, picker] = useRange("7d");
  const { data, isFetching } = useOverview(range.from, range.to);
  const qc = useQueryClient();
  const navigate = useNavigate();
  const t = data?.totals ?? {};

  const refresh = async () => {
    const fresh = await api.get("reports/overview", { from: range.from, to: range.to, fresh: 1 }).then((r) => r.data);
    qc.setQueryData(["overview", range.from, range.to], fresh);
  };

  const clientColumns = [
    {
      key: "name",
      header: "Client",
      cell: (r) => (
        <div className="min-w-0">
          <p className="truncate font-medium">{r.name}</p>
          <p className="text-xs text-muted-foreground">
            {r.code} · {r.product === "matka" ? "Matka" : "Games"}
          </p>
        </div>
      ),
    },
    { key: "model", header: "Model", cell: (r) => <ModelBadge model={r.model} /> },
    { key: "level", header: "Panel", cell: (r) => (r.ok ? <LevelBadge level={r.level} /> : <LevelBadge reachable={false} />) },
    { key: "turnover", header: "Turnover", className: "text-right tabular-nums", cell: (r) => (r.ok ? formatINR(r.totals.turnover) : "—") },
    { key: "ggr", header: "GGR", className: "text-right tabular-nums", cell: (r) => (r.ok ? <span className={r.totals.ggr < 0 ? "text-destructive" : ""}>{formatINR(r.totals.ggr)}</span> : "—") },
    { key: "ngr", header: "NGR", className: "text-right tabular-nums", cell: (r) => (r.ok ? formatINR(r.totals.ngr) : "—") },
    { key: "deposits", header: "Deposits", className: "text-right tabular-nums", cell: (r) => (r.ok ? formatINR(r.totals.deposits) : "—") },
    { key: "withdrawals", header: "Withdrawals", className: "text-right tabular-nums", cell: (r) => (r.ok ? formatINR(r.totals.withdrawals) : "—") },
    { key: "players", header: "Active / new", className: "text-right tabular-nums", cell: (r) => (r.ok ? `${formatNumber(r.players.active, 0)} / ${formatNumber(r.players.new, 0)}` : "—") },
    {
      key: "share",
      header: "Our share",
      className: "text-right tabular-nums",
      cell: (r) => (r.ok && r.share.amount > 0 ? <span title={`${r.share.percent}% of ${r.share.basis.toUpperCase()}`}>{formatINR(r.share.amount)}</span> : <span className="text-muted-foreground">—</span>),
    },
  ];

  const gameColumns = [
    { key: "name", header: "Game", cell: (g) => <span className="font-medium">{g.name}</span> },
    { key: "clients", header: "Clients", className: "text-right tabular-nums" },
    { key: "bets", header: "Bets", className: "text-right tabular-nums", cell: (g) => formatNumber(g.bets, 0) },
    { key: "turnover", header: "Turnover", className: "text-right tabular-nums", cell: (g) => formatINR(g.turnover) },
    { key: "ggr", header: "GGR", className: "text-right tabular-nums", cell: (g) => <span className={g.ggr < 0 ? "text-destructive" : ""}>{formatINR(g.ggr)}</span> },
    { key: "hold", header: "Hold", className: "text-right tabular-nums", cell: (g) => (g.turnover > 0 ? `${((g.ggr / g.turnover) * 100).toFixed(1)}%` : "—") },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Overview"
        description="Every client's business added up. GGR = stakes kept after wins and refunds; NGR = GGR less bonuses and commissions paid to players."
        actions={
          <Button variant="outline" size="sm" onClick={refresh} loading={isFetching}>
            <RefreshCw /> Refresh
          </Button>
        }
      />
      {picker}

      {data?.errors?.length > 0 && (
        <div className="flex items-start gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
          <div>
            <p className="font-medium">Not included: {data.errors.length} panel{data.errors.length === 1 ? "" : "s"} didn’t answer.</p>
            <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
              {data.errors.map((e) => (
                <li key={e.id}>
                  {e.name}: {e.error}
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Turnover" value={formatINR(t.turnover)} hint="Stakes less refunds" icon={Coins} />
        <StatCard label="GGR" value={formatINR(t.ggr)} tone={tone(t.ggr)} hint={t.turnover > 0 ? `Hold ${((t.ggr / t.turnover) * 100).toFixed(2)}%` : undefined} icon={TrendingUp} />
        <StatCard label="NGR" value={formatINR(t.ngr)} tone={tone(t.ngr)} hint={`Bonuses ${formatINR(t.bonuses)}`} icon={HandCoins} />
        <StatCard label="Our share" value={formatINR(t.our_share)} tone="warning" hint="Revenue share from white-label clients" icon={Percent} />
        <StatCard label="Deposits" value={formatINR(t.deposits)} hint={`${formatNumber(t.deposit_count, 0)} deposits`} icon={ArrowDownToLine} />
        <StatCard label="Withdrawals paid" value={formatINR(t.withdrawals)} hint={`Pending ${formatINR(data?.pending?.withdrawals)}`} icon={ArrowUpFromLine} />
        <StatCard label="Players" value={formatNumber(data?.players?.active, 0)} hint={`active · ${formatNumber(data?.players?.new, 0)} new · ${formatNumber(data?.players?.total, 0)} total`} icon={Users} />
        <StatCard label="Player balances now" value={formatINR(data?.balances?.main)} hint={`Bonus ${formatINR(data?.balances?.bonus)}`} icon={Wallet} />
      </div>

      <Panel title="GGR by day" description="All clients together, in India time.">
        <DailyChart rows={data?.daily} />
      </Panel>

      <Panel title="By client" bodyClassName="p-0 pb-2">
        <DataTable columns={clientColumns} rows={data?.clients ?? []} loading={isFetching && !data} rowKey={(r) => r.id} onRowClick={(r) => navigate(`/clients/${r.id}`)} empty="No clients yet" />
      </Panel>

      <Panel title="Games and matka markets across all clients" bodyClassName="p-0 pb-2">
        <DataTable columns={gameColumns} rows={data?.games ?? []} loading={isFetching && !data} rowKey={(g) => g.game} empty="No play in this range" />
      </Panel>
    </div>
  );
}
