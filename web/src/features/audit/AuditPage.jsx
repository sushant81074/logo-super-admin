import { useState } from "react";
import { Link } from "react-router-dom";

import { useAudit } from "@/api/hooks";
import { formatDateTime } from "@/lib/format";
import { DataTable } from "@/shared/data-table";
import { PageHeader, Panel } from "@/shared/page";
import { Badge } from "@/ui/badge";
import { Input } from "@/ui/input";

const summary = (r) => {
  const d = r.detail ?? {};
  if (r.action === "client.state") return `${d.level}${d.reason ? ` · ${d.reason}` : ""}${d.source && d.source !== "manual" ? ` (${d.source})` : ""}${d.ok === false ? ` · failed: ${d.error}` : ""}`;
  if (r.action === "panel.call") return `${d.method} ${String(d.path ?? "").replace("/api/v1", "")} → ${d.status}`;
  if (r.action === "bulk.game_switch") return `${d.game} ${d.on ? "on" : "off"} on ${d.done} panel(s)${d.failed ? `, ${d.failed} failed` : ""}`;
  if (r.action === "bulk.call") return `${d.method} ${d.path} on ${d.done} panel(s)`;
  if (r.action.startsWith("billing.")) return [d.number, d.amount ?? d.total, d.month, d.reference].filter(Boolean).join(" · ");
  return Object.entries(d)
    .filter(([, v]) => typeof v !== "object")
    .map(([k, v]) => `${k}: ${v}`)
    .join(" · ");
};

export default function AuditPage() {
  const [action, setAction] = useState("");
  const { data, isLoading } = useAudit({ action, limit: 500 });
  return (
    <div className="space-y-6">
      <PageHeader title="Activity log" description="Everything your team did here: sign-ins, panel switches, admin actions on client panels, billing." />
      <Panel actions={<Input className="h-8 w-64" placeholder="Filter by action (e.g. client.state, billing)" value={action} onChange={(e) => setAction(e.target.value)} />} bodyClassName="p-0 pb-2">
        <DataTable
          loading={isLoading}
          rows={data ?? []}
          rowKey={(r) => r.id}
          columns={[
            { key: "at", header: "When", cell: (r) => <span className="whitespace-nowrap text-xs">{formatDateTime(r.at)}</span> },
            { key: "actor", header: "Who", cell: (r) => <span className="text-xs">{r.actor}</span> },
            { key: "action", header: "Action", cell: (r) => <Badge variant="outline">{r.action}</Badge> },
            { key: "client", header: "Client", cell: (r) => (r.client ? <Link className="text-primary hover:underline" to={`/clients/${r.client.id}`}>{r.client.name}</Link> : "—") },
            { key: "detail", header: "Detail", cell: (r) => <span className="text-xs text-muted-foreground">{summary(r)}</span> },
          ]}
        />
      </Panel>
    </div>
  );
}
