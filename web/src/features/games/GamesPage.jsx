import { useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";

import { api } from "@/api/client";
import { useAction, useCan, useGameMatrix } from "@/api/hooks";
import { useConfirm } from "@/app/confirm";
import { cn } from "@/lib/utils";
import { PageHeader, Panel } from "@/shared/page";
import { Button } from "@/ui/button";
import { Input } from "@/ui/input";
import { Switch } from "@/ui/switch";
import { LoadingOverlay } from "@/ui/spinner-overlay";

// Every game's on/off switch on every client, with "all clients" per game.
// Switching a game off refunds its open bets on that panel at once.
export default function GamesPage() {
  const { data, isFetching, refetch } = useGameMatrix();
  const can = useCan();
  const confirm = useConfirm();
  const [search, setSearch] = useState("");
  const operate = can("panel.operate") && can("bulk.run");
  const flip = useAction(({ game, on, clients, reason }) => api.put("bulk/game-switch", { game, on, clients, reason }), {
    invalidate: ["game-matrix"],
    success: (r) => `${r.data.done} panel${r.data.done === 1 ? "" : "s"} updated${r.data.failed ? `, ${r.data.failed} failed` : ""}.`,
  });

  const clients = data?.clients ?? [];
  const games = useMemo(() => (data?.games ?? []).filter((g) => `${g.name} ${g.key} ${g.group}`.toLowerCase().includes(search.toLowerCase())), [data, search]);

  const set = async (game, on, which) => {
    const many = which === "all";
    if (!on && !(await confirm({ title: `Switch ${game.name} off${many ? " on every client" : ""}?`, description: "Open bets on it are refunded to players at once.", tone: "danger", confirmLabel: "Switch off" }))) return;
    flip.mutate({ game: game.key, on, clients: which, reason: on ? "" : "Switched off by the provider" });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Games across clients"
        description="Turn a game on or off for one client or for all of them at once (e.g. a game with a problem). Off refunds its open bets on that panel."
        actions={
          <>
            <Input className="h-9 w-56" placeholder="Search games" value={search} onChange={(e) => setSearch(e.target.value)} />
            <Button variant="outline" onClick={() => refetch()} loading={isFetching}>
              <RefreshCw /> Refresh
            </Button>
          </>
        }
      />
      {clients.some((c) => !c.ok) && <p className="text-sm text-destructive">Not answering: {clients.filter((c) => !c.ok).map((c) => c.name).join(", ")}</p>}
      <Panel bodyClassName="p-0">
        <LoadingOverlay loading={isFetching && !data} className="min-h-40">
          <div className="max-h-[70vh] overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-card">
                <tr className="border-b">
                  <th className="px-4 py-3 text-left font-medium text-muted-foreground">Game</th>
                  {operate && <th className="px-3 py-3 text-center font-medium text-muted-foreground">All clients</th>}
                  {clients.map((c) => (
                    <th key={c.id} className="whitespace-nowrap px-3 py-3 text-center font-medium text-muted-foreground">
                      {c.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {games.map((g) => {
                  const states = clients.filter((c) => c.ok && g.key in c.switches).map((c) => c.switches[g.key]);
                  const allOn = states.length > 0 && states.every(Boolean);
                  const allOff = states.length > 0 && states.every((s) => !s);
                  return (
                    <tr key={g.key} className="border-b last:border-0 hover:bg-accent/40">
                      <td className="px-4 py-2">
                        <p className="font-medium">{g.name}</p>
                        <p className="text-[11px] text-muted-foreground">{g.group}</p>
                      </td>
                      {operate && (
                        <td className="px-3 py-2 text-center">
                          <div className="inline-flex gap-1">
                            <Button size="sm" variant={allOn ? "secondary" : "outline"} className="h-7 px-2 text-[11px]" disabled={allOn || flip.isPending} onClick={() => set(g, true, "all")}>
                              All on
                            </Button>
                            <Button size="sm" variant="outline" className={cn("h-7 px-2 text-[11px]", !allOff && "hover:border-destructive/60 hover:text-destructive")} disabled={allOff || flip.isPending} onClick={() => set(g, false, "all")}>
                              All off
                            </Button>
                          </div>
                        </td>
                      )}
                      {clients.map((c) => (
                        <td key={c.id} className="px-3 py-2 text-center">
                          {c.ok && g.key in c.switches ? <Switch checked={c.switches[g.key]} disabled={!operate || flip.isPending} onCheckedChange={(on) => set(g, on, [c.id])} aria-label={`${g.name} on ${c.name}`} /> : <span className="text-muted-foreground">—</span>}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </LoadingOverlay>
      </Panel>
    </div>
  );
}
