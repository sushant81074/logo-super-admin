import { ArrowLeft, ExternalLink } from "lucide-react";
import { Link, useParams } from "react-router-dom";

import { useCan, useClient } from "@/api/hooks";
import { LevelBadge, panelAdminPath } from "@/lib/levels";
import { Button } from "@/ui/button";

// The client's own admin panel (built in control mode), run from here: every
// admin tool of that client, signed in as you. Changes are logged on both sides.
export default function PanelPage() {
  const { id } = useParams();
  const { data: client } = useClient(id);
  const can = useCan();
  if (!client) return null;
  const src = `${panelAdminPath(client.product)}?client=${encodeURIComponent(id)}#/`;
  return (
    <div className="flex h-[calc(100vh-var(--shell-topbar-height))] flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b bg-card/60 px-4 py-2">
        <Link to={`/clients/${id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> {client?.name ?? "Client"}
        </Link>
        {client && <LevelBadge level={client.status?.level} reachable={client.status?.reachable} />}
        <span className="text-xs text-muted-foreground">{can("panel.operate") ? "Full admin access as you; every change is logged." : "Read-only for your role."}</span>
        <Button variant="ghost" size="sm" className="ml-auto" asChild>
          <a href={src} target="_blank" rel="noreferrer">
            <ExternalLink /> New tab
          </a>
        </Button>
      </div>
      <iframe title={`${client?.name ?? "Client"} admin panel`} src={src} className="w-full flex-1 border-0 bg-background" />
    </div>
  );
}
