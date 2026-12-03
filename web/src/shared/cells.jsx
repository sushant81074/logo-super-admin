import { Badge } from "@/ui/badge";
import { formatINR } from "@/lib/utils";

export const Money = ({ value, className }) => <span className={className ?? "tabular-nums"}>{formatINR(value)}</span>;

export function PlayerCell({ name, mobile, email }) {
  return (
    <div className="min-w-0">
      <p className="truncate font-medium">{name || "—"}</p>
      <p className="truncate text-xs text-muted-foreground">{mobile ?? email ?? ""}</p>
    </div>
  );
}

const REQUEST_STATUS = {
  under_process: { label: "Pending", variant: "default" },
  approved: { label: "Approved", variant: "success" },
  rejected: { label: "Rejected", variant: "destructive" },
};

export function RequestStatus({ status }) {
  const item = REQUEST_STATUS[status] ?? { label: status, variant: "outline" };
  return <Badge variant={item.variant}>{item.label}</Badge>;
}

export const ActiveBadge = ({ active, on = "Active", off = "Blocked" }) => <Badge variant={active ? "success" : "destructive"}>{active ? on : off}</Badge>;

// A player's account state: Active, or Banned (with its end, if temporary).
export const BanBadge = ({ player }) => {
  if (player?.status !== false) return <Badge variant="success">Active</Badge>;
  const until = player.ban?.until ? new Date(player.ban.until) : null;
  return (
    <Badge variant="destructive" title={player.ban?.reason ?? undefined}>
      {until ? `Banned · until ${until.toLocaleDateString(undefined, { day: "numeric", month: "short" })}` : "Banned"}
    </Badge>
  );
};
