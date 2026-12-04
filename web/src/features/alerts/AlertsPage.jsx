import { BellRing, Check, RefreshCw, Send } from "lucide-react";
import { Link } from "react-router-dom";

import { api } from "@/api/client";
import { useAction, useAlerts, useCan } from "@/api/hooks";
import { formatDateTime } from "@/lib/format";
import { DataTable } from "@/shared/data-table";
import { PageHeader, Panel } from "@/shared/page";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";

const KINDS = {
  down: "Not answering",
  db: "Database",
  errors: "Server errors",
  overdue: "Invoice overdue",
  withdrawals: "Withdrawals waiting",
};

const clientCell = (a) => (a.client ? <Link className="font-medium text-primary hover:underline" to={`/clients/${a.client.id}`}>{a.client.name}</Link> : "—");

const minutesSince = (date) => {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(date).getTime()) / 60000));
  return minutes < 60 ? `${minutes} min` : minutes < 2880 ? `${Math.round(minutes / 60)} h` : `${Math.round(minutes / 1440)} days`;
};

export default function AlertsPage() {
  const can = useCan();
  const { data, isLoading } = useAlerts();
  const check = useAction(() => api.post("alerts/check"), { invalidate: ["alerts"] });
  const test = useAction(() => api.post("alerts/test"));
  const ack = useAction((id) => api.post(`alerts/${id}/ack`), { invalidate: ["alerts"] });
  const channels = data?.channels ?? [];
  return (
    <div className="space-y-6">
      <PageHeader
        title="Alerts"
        description="A panel not answering, its database down, many server errors, an overdue invoice or a lot of withdrawals waiting. Checked every 3 minutes; each alert clears by itself when the problem does."
        actions={
          <>
            {can("clients.manage") && channels.length > 0 && (
              <Button variant="outline" onClick={() => test.mutate()} loading={test.isPending}>
                <Send /> Send a test
              </Button>
            )}
            <Button onClick={() => check.mutate()} loading={check.isPending}>
              <RefreshCw /> Check now
            </Button>
          </>
        }
      />
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <BellRing className="size-4" />
        {channels.length ? (
          <span>
            Sent to {channels.join(" and ")} when an alert opens, every few hours until someone acknowledges it, and when it clears.
          </span>
        ) : (
          <span>Shown here only: set ALERT_TELEGRAM_TOKEN and ALERT_TELEGRAM_CHAT (or ALERT_SMTP_URL and ALERT_EMAIL_TO) in the server’s .env to get them on your phone.</span>
        )}
      </div>
      <Panel title={`Open (${data?.open?.length ?? 0})`} bodyClassName="p-0 pb-2">
        <DataTable
          loading={isLoading}
          rows={data?.open ?? []}
          rowKey={(a) => a.id}
          empty="Nothing needs attention."
          columns={[
            { key: "severity", header: "", cell: (a) => <Badge variant={a.severity === "critical" ? "destructive" : "default"}>{a.severity === "critical" ? "Critical" : "Warning"}</Badge> },
            { key: "client", header: "Client", cell: clientCell },
            {
              key: "what",
              header: "What",
              cell: (a) => (
                <div className="space-y-0.5">
                  <p className="font-medium">{a.title}</p>
                  <p className="text-xs text-muted-foreground">{a.detail}</p>
                </div>
              ),
            },
            { key: "since", header: "For", cell: (a) => <span className="whitespace-nowrap text-xs" title={formatDateTime(a.opened_at)}>{minutesSince(a.opened_at)}</span> },
            {
              key: "ack",
              header: "",
              className: "text-right",
              cell: (a) =>
                a.acked_at ? (
                  <span className="text-xs text-muted-foreground">Seen by {a.acked_by}</span>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => ack.mutate(a.id)}>
                    <Check /> Seen
                  </Button>
                ),
            },
          ]}
        />
      </Panel>
      <Panel title="Cleared" description="The latest alerts that cleared by themselves." bodyClassName="p-0 pb-2">
        <DataTable
          loading={isLoading}
          rows={data?.closed ?? []}
          rowKey={(a) => a.id}
          empty="None yet."
          columns={[
            { key: "client", header: "Client", cell: clientCell },
            { key: "kind", header: "Kind", cell: (a) => <Badge variant="outline">{KINDS[a.kind] ?? a.kind}</Badge> },
            { key: "title", header: "What", cell: (a) => <span className="text-sm">{a.title}</span> },
            { key: "opened", header: "Opened", cell: (a) => <span className="whitespace-nowrap text-xs">{formatDateTime(a.opened_at)}</span> },
            { key: "resolved", header: "Cleared", cell: (a) => <span className="whitespace-nowrap text-xs">{a.resolved_at ? formatDateTime(a.resolved_at) : "—"}</span> },
          ]}
        />
      </Panel>
    </div>
  );
}
