import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { BookOpen, Clock, Gavel, RefreshCw } from "lucide-react";

import { api } from "@/api/client";
import { useAction, useCan } from "@/api/hooks";
import { useConfirm } from "@/app/confirm";
import { isoDay } from "@/lib/format";
import { cn, formatINR } from "@/lib/utils";
import { Field, PageHeader, Panel, StatCard } from "@/shared/page";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Checkbox } from "@/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/ui/dialog";
import { EmptyState } from "@/ui/empty-state";
import { Input } from "@/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/select";
import { Switch } from "@/ui/switch";
import { LoadingOverlay } from "@/ui/spinner-overlay";

// Matka across every matka client: markets side by side, results declared once
// for many clients, market switches and times, and the book before a result.
// Everything goes to each client's own matka admin (server: routes/matka.js).

const useMarkets = (date) => useQuery({ queryKey: ["matka-markets", date], queryFn: () => api.get("matka/markets", { date }).then((r) => r.data), staleTime: 15_000 });
const useBook = (slug, date, session) =>
  useQuery({ queryKey: ["matka-book", slug, date, session], queryFn: () => api.get("matka/book", { slug, date, session }).then((r) => r.data), enabled: Boolean(slug), staleTime: 10_000 });

const GAME = { delhi: "Delhi", kalyan: "Kalyan" };
const TIME_LABELS = {
  betOpenTime: "Betting opens",
  openCloseTime: "Open session closes",
  openResultTime: "Open panna declared",
  betCloseTime: "Betting closes",
  resultTime: "Result declared",
};
const KALYAN_ONLY = ["openCloseTime", "openResultTime"];

// ---- Small parts ----

function ResultBadge({ round }) {
  if (!round) return <Badge variant="outline">No round</Badge>;
  const result = round.display_result ?? round.result_number;
  switch (round.result_state) {
    case "declared":
      return <Badge variant="success">Declared {result}</Badge>;
    case "open_declared":
      return <Badge variant="default">Open {round.open_panna}</Badge>;
    case "void":
      return <Badge variant="destructive">Void</Badge>;
    default:
      return <Badge variant="secondary">{round.next_declaration ? "Due now" : "Pending"}</Badge>;
  }
}

const OUTCOME = {
  ready: { label: "Ready", variant: "default" },
  declared: { label: "Declared", variant: "success" },
  saved: { label: "Saved", variant: "success" },
  already_declared: { label: "Already declared", variant: "secondary" },
  betting_open: { label: "Betting still open", variant: "outline" },
  no_round: { label: "No round", variant: "outline" },
  no_market: { label: "No such market", variant: "outline" },
  failed: { label: "Failed", variant: "destructive" },
};
const OutcomeBadge = ({ state }) => {
  const o = OUTCOME[state] ?? { label: state, variant: "outline" };
  return <Badge variant={o.variant}>{o.label}</Badge>;
};

/** Ticks for which clients an action goes to. */
function ClientPicker({ clients, value, onChange }) {
  const toggle = (id, on) => onChange(on ? [...new Set([...value, id])] : value.filter((v) => v !== id));
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium">Clients</span>
        <div className="flex gap-2 text-xs">
          <button type="button" className="text-primary hover:underline" onClick={() => onChange(clients.map((c) => c.id))}>
            All
          </button>
          <button type="button" className="text-muted-foreground hover:underline" onClick={() => onChange([])}>
            None
          </button>
        </div>
      </div>
      <div className="max-h-40 space-y-1 overflow-auto rounded-lg border p-2">
        {clients.map((c) => (
          <label key={c.id} className="flex items-center gap-2 rounded px-1.5 py-1 text-sm hover:bg-accent/40">
            <Checkbox checked={value.includes(c.id)} onCheckedChange={(on) => toggle(c.id, Boolean(on))} />
            <span className="flex-1">{c.name}</span>
            {c.note && <span className="text-xs text-muted-foreground">{c.note}</span>}
          </label>
        ))}
      </div>
    </div>
  );
}

/** Per-client outcome of an action (declare, switch, times). */
function OutcomeTable({ rows, extra }) {
  return (
    <div className="max-h-64 overflow-auto rounded-lg border">
      <table className="w-full text-sm">
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-b last:border-0">
              <td className="px-3 py-2 font-medium">{r.name}</td>
              <td className="px-3 py-2">
                <OutcomeBadge state={r.state} />
              </td>
              <td className="px-3 py-2 text-xs text-muted-foreground">{r.error ?? (extra ? extra(r) : "")}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const pickerClients = (market, clients) =>
  clients.filter((c) => c.ok && market.clients.some((x) => x.client === c.id)).map((c) => {
    const row = market.clients.find((x) => x.client === c.id);
    return { ...c, note: row?.round ? (row.round.result_state === "declared" ? `Declared ${row.round.display_result ?? ""}` : row.round.result_state === "open_declared" ? `Open ${row.round.open_panna}` : "") : "No round" };
  });

// ---- Declare ----

function DeclareDialog({ market, clients, date, onClose }) {
  const kalyan = market.game_type === "kalyan";
  const choices = pickerClients(market, clients);
  const [form, setForm] = useState({ date, session: kalyan ? (market.clients.some((c) => c.round?.open_panna) ? "close" : "open") : "", value: "", confirm: "", clients: choices.filter((c) => !c.note.startsWith("Declared")).map((c) => c.id) });
  const [preview, setPreview] = useState(null);
  const [done, setDone] = useState(null);
  const body = { slug: market.slug, date: form.date, session: kalyan ? form.session : undefined, value: form.value.trim(), clients: form.clients };
  const runPreview = useAction(() => api.post("matka/results/preview", body), { success: () => null });
  // Declared only on the clients the preview found ready.
  const declare = useAction(({ clients: ready }) => api.post("matka/results/declare", { ...body, clients: ready, confirm: form.confirm.trim() }), { invalidate: ["matka-markets", "matka-book"] });
  const set = (patch) => {
    // A changed form needs a fresh preview (and confirmation) before it can be declared.
    if ("confirm" in patch) return setForm({ ...form, ...patch });
    setForm({ ...form, ...patch, confirm: "" });
    setPreview(null);
  };
  const ready = preview?.results.filter((r) => r.state === "ready") ?? [];

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>Declare {market.name}</DialogTitle>
          <DialogDescription>
            {kalyan ? "A Kalyan market: declare the open panna, then the close panna." : "A Delhi market: one 2-digit result."} Each client declares on its own panel and settles its bets at once. A declared result can’t be undone from here.
          </DialogDescription>
        </DialogHeader>
        {done ? (
          <div className="space-y-3">
            <OutcomeTable rows={done.results} extra={(r) => (r.settlement ? `Paid ${formatINR(r.settlement.total_payout)} to ${r.settlement.paid_users} players` : "")} />
            <div className="flex justify-end">
              <Button onClick={onClose}>Done</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Day">
                <Input type="date" value={form.date} onChange={(e) => set({ date: e.target.value })} />
              </Field>
              {kalyan && (
                <Field label="Session">
                  <Select value={form.session} onValueChange={(v) => set({ session: v })}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="open">Open</SelectItem>
                      <SelectItem value="close">Close</SelectItem>
                    </SelectContent>
                  </Select>
                </Field>
              )}
              <Field label={kalyan ? "Panna (3 digits)" : "Result (2 digits)"}>
                <Input inputMode="numeric" maxLength={kalyan ? 3 : 2} value={form.value} onChange={(e) => set({ value: e.target.value.replace(/\D/g, "") })} placeholder={kalyan ? "128" : "47"} />
              </Field>
            </div>
            <ClientPicker clients={choices} value={form.clients} onChange={(v) => set({ clients: v })} />
            {preview && (
              <div className="space-y-2">
                <div className="grid grid-cols-3 gap-2 text-sm">
                  <div className="rounded-lg border p-2">
                    <p className="text-xs text-muted-foreground">Staked (open bets)</p>
                    <p className="font-semibold tabular-nums">{formatINR(preview.totals.stake)}</p>
                  </div>
                  <div className="rounded-lg border p-2">
                    <p className="text-xs text-muted-foreground">This result pays</p>
                    <p className="font-semibold tabular-nums">{formatINR(preview.totals.payout)}</p>
                  </div>
                  <div className="rounded-lg border p-2">
                    <p className="text-xs text-muted-foreground">House keeps</p>
                    <p className={cn("font-semibold tabular-nums", preview.totals.net < 0 ? "text-destructive" : "text-success")}>{formatINR(preview.totals.net)}</p>
                  </div>
                </div>
                <OutcomeTable
                  rows={preview.results}
                  extra={(r) => (r.preview ? `Pays ${formatINR(r.preview.payout)} on ${r.preview.bets} bets · stake ${formatINR(r.preview.total_stake)}${r.preview.rank_by_cost ? ` · #${r.preview.rank_by_cost} most costly` : ""}${r.preview.jodi ? ` · jodi ${r.preview.jodi}` : ""}` : "")}
                />
              </div>
            )}
            {preview && ready.length > 0 && (
              <Field label={`Type ${preview.value} again to declare it on ${ready.length} client${ready.length === 1 ? "" : "s"}`}>
                <Input inputMode="numeric" value={form.confirm} onChange={(e) => set({ confirm: e.target.value.replace(/\D/g, "") })} />
              </Field>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button variant="outline" loading={runPreview.isPending} disabled={!form.value || !form.clients.length} onClick={async () => setPreview((await runPreview.mutateAsync().catch(() => null))?.data ?? null)}>
                Preview
              </Button>
              <Button
                variant="destructive"
                loading={declare.isPending}
                disabled={!preview || !ready.length || form.confirm.trim() !== preview.value}
                onClick={async () => {
                  const r = await declare.mutateAsync({ clients: ready.map((x) => x.id) }).catch(() => null);
                  if (r) setDone(r.data);
                }}
              >
                <Gavel /> Declare
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ---- Times ----

function TimesDialog({ market, clients, onClose }) {
  const kalyan = market.game_type === "kalyan";
  const choices = pickerClients(market, clients).map((c) => ({ ...c, note: Object.values(market.clients.find((x) => x.client === c.id)?.times ?? {}).filter(Boolean).join(" · ") }));
  const first = market.clients[0]?.times ?? {};
  const fields = Object.keys(TIME_LABELS).filter((k) => kalyan || !KALYAN_ONLY.includes(k));
  const [times, setTimes] = useState(Object.fromEntries(fields.map((k) => [k, first[k] ?? ""])));
  const [which, setWhich] = useState(choices.map((c) => c.id));
  const [done, setDone] = useState(null);
  const save = useAction(() => api.put("matka/markets/times", { slug: market.slug, clients: which, times }), {
    invalidate: ["matka-markets"],
    success: (r) => `${r.data.done} client${r.data.done === 1 ? "" : "s"} updated${r.data.failed ? `, ${r.data.failed} failed` : ""}.`,
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Times of {market.name}</DialogTitle>
          <DialogDescription>24-hour times in IST. They apply from the next round; today’s round keeps its times. Each client’s panel checks the schedule again.</DialogDescription>
        </DialogHeader>
        {done ? (
          <div className="space-y-3">
            <OutcomeTable rows={done.results} extra={(r) => r.data?.note ?? ""} />
            <div className="flex justify-end">
              <Button onClick={onClose}>Done</Button>
            </div>
          </div>
        ) : (
          <form
            className="space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              const r = await save.mutateAsync().catch(() => null);
              if (r) setDone(r.data);
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              {fields.map((k) => (
                <Field key={k} label={TIME_LABELS[k]}>
                  <Input type="time" value={times[k]} onChange={(e) => setTimes({ ...times, [k]: e.target.value })} />
                </Field>
              ))}
            </div>
            <ClientPicker clients={choices} value={which} onChange={setWhich} />
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button type="submit" loading={save.isPending} disabled={!which.length}>
                Save on {which.length} client{which.length === 1 ? "" : "s"}
              </Button>
            </div>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ---- The book ----

function BookPanel({ market, date, onClose }) {
  const kalyan = market.game_type === "kalyan";
  const [session, setSession] = useState("");
  const [find, setFind] = useState("");
  const { data, isFetching, refetch, error } = useBook(market.slug, date, session || undefined);
  const outcomes = (data?.outcomes ?? []).filter((o) => !find || o.result.includes(find));
  return (
    <Panel
      title={`Book: ${market.name} on ${date}`}
      description="Open bets on every client added up: what each result would pay, and what is staked on each number. Settled bets are not in it."
      actions={
        <>
          {kalyan && (
            <Select value={session || data?.session || "open"} onValueChange={setSession}>
              <SelectTrigger className="h-9 w-40">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="open">Open session</SelectItem>
                <SelectItem value="close">Close session</SelectItem>
              </SelectContent>
            </Select>
          )}
          <Button variant="outline" size="sm" onClick={() => refetch()} loading={isFetching}>
            <RefreshCw /> Refresh
          </Button>
          <Button variant="ghost" size="sm" onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      <LoadingOverlay loading={isFetching && !data} className="min-h-32 space-y-4">
        {error && <p className="text-sm text-destructive">{error.message}</p>}
        {data && (
          <>
            <div className="grid gap-3 sm:grid-cols-3">
              <StatCard label="Staked (open bets)" value={formatINR(data.total_stake)} hint={`${data.total_bets} bets`} />
              <StatCard label="Costliest result" value={data.worst ? `${data.worst.result} · ${formatINR(data.worst.payout)}` : "—"} tone="danger" hint={data.worst ? `House ${data.worst.net < 0 ? "loses" : "keeps"} ${formatINR(Math.abs(data.worst.net))}` : ""} />
              <StatCard label="Clients in the book" value={`${data.clients.filter((c) => c.ok).length} of ${data.clients.length}`} hint={data.clients.filter((c) => !c.ok).map((c) => `${c.name}: ${c.error}`).join(" · ")} />
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold">{kalyan ? `If the ${data.session} panna is…` : "If the result is…"}</p>
                  <Input className="h-8 w-28" placeholder="Find" value={find} onChange={(e) => setFind(e.target.value.replace(/\D/g, ""))} />
                </div>
                <div className="max-h-96 overflow-auto rounded-lg border">
                  <table className="w-full whitespace-nowrap text-sm">
                    <thead className="sticky top-0 bg-card">
                      <tr className="border-b text-xs text-muted-foreground">
                        <th className="px-3 py-2 text-left">Result</th>
                        <th className="px-3 py-2 text-right">Winning bets</th>
                        <th className="px-3 py-2 text-right">Pays</th>
                        <th className="px-3 py-2 text-right">House</th>
                      </tr>
                    </thead>
                    <tbody>
                      {outcomes.map((o) => (
                        <tr key={o.result} className="border-b last:border-0">
                          <td className="px-3 py-1.5 font-medium tabular-nums">
                            {o.result}
                            {o.ank != null && <span className="ml-1 text-xs text-muted-foreground">ank {o.ank}</span>}
                          </td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{o.bets}</td>
                          <td className="px-3 py-1.5 text-right tabular-nums">{formatINR(o.payout)}</td>
                          <td className={cn("px-3 py-1.5 text-right tabular-nums", o.net < 0 ? "text-destructive" : "text-success")}>{formatINR(o.net)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
              <div className="space-y-2">
                <p className="text-sm font-semibold">Staked on each number</p>
                {data.selections.length === 0 ? (
                  <EmptyState title="No open bets" />
                ) : (
                  <div className="max-h-96 overflow-auto rounded-lg border">
                    <table className="w-full whitespace-nowrap text-sm">
                      <thead className="sticky top-0 bg-card">
                        <tr className="border-b text-xs text-muted-foreground">
                          <th className="px-3 py-2 text-left">Bet on</th>
                          <th className="px-3 py-2 text-right">Bets</th>
                          <th className="px-3 py-2 text-right">Stake</th>
                          <th className="px-3 py-2 text-right">Pays if it wins</th>
                        </tr>
                      </thead>
                      <tbody>
                        {data.selections.map((s) => (
                          <tr key={s.key} className="border-b last:border-0">
                            <td className="px-3 py-1.5">
                              <span className="font-medium">{s.label}</span> <span className="text-xs text-muted-foreground">{s.bet_type}</span>
                            </td>
                            <td className="px-3 py-1.5 text-right tabular-nums">{s.bets}</td>
                            <td className="px-3 py-1.5 text-right tabular-nums">{formatINR(s.stake)}</td>
                            <td className="px-3 py-1.5 text-right tabular-nums">{formatINR(s.payout)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </LoadingOverlay>
    </Panel>
  );
}

// ---- The page ----

const timesText = (t = {}) => [t.betOpenTime && `${t.betOpenTime}–${t.betCloseTime ?? "?"}`, t.resultTime && `result ${t.resultTime}`].filter(Boolean).join(" · ");

export default function MatkaPage() {
  const [date, setDate] = useState(isoDay(new Date()));
  const { data, isFetching, refetch } = useMarkets(date);
  const can = useCan();
  const confirm = useConfirm();
  const operate = can("panel.operate") && can("bulk.run");
  const [dialog, setDialog] = useState(null); // { kind: "declare" | "times", market }
  const [bookOf, setBookOf] = useState(null);
  const flip = useAction(({ slug, on, clients }) => api.put("matka/markets/switch", { slug, on, clients }), {
    invalidate: ["matka-markets"],
    success: (r) => `${r.data.done} client${r.data.done === 1 ? "" : "s"} updated${r.data.failed ? `, ${r.data.failed} failed` : ""}.`,
  });

  const clients = useMemo(() => data?.clients ?? [], [data]);
  const markets = data?.markets ?? [];
  const down = clients.filter((c) => !c.ok);
  const book = bookOf && markets.find((m) => m.slug === bookOf);

  const setSwitch = async (market, on, which) => {
    const many = which === "all";
    if (!on && !(await confirm({ title: `Switch ${market.name} off${many ? " on every client" : ""}?`, description: "It leaves the app at once, today's round included. Bets already placed stay until that round is declared or voided.", tone: "danger", confirmLabel: "Switch off" }))) return;
    flip.mutate({ slug: market.slug, on, clients: many ? market.clients.map((c) => c.client) : which });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Matka across clients"
        description="Every matka client's markets side by side. Declare a result once for many clients, switch markets, change their times, and see the book before you declare."
        actions={
          <>
            <Input type="date" className="h-9 w-40" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} />
            <Button variant="outline" onClick={() => refetch()} loading={isFetching}>
              <RefreshCw /> Refresh
            </Button>
          </>
        }
      />
      {down.length > 0 && (
        <p className="text-sm text-destructive">
          Not answering: {down.map((c) => `${c.name} (${c.error})`).join(", ")}
        </p>
      )}
      <Panel bodyClassName="p-0">
        <LoadingOverlay loading={isFetching && !data} className="min-h-40">
          {data && !markets.length ? (
            <EmptyState title={clients.length ? "No markets found" : "No matka clients yet"} description={clients.length ? undefined : "Register a client with the product Matka to run it from here."} />
          ) : (
            <div className="max-h-[70vh] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 z-10 bg-card">
                  <tr className="border-b">
                    <th className="px-4 py-3 text-left font-medium text-muted-foreground">Market</th>
                    <th className="px-3 py-3 text-left font-medium text-muted-foreground">{operate ? "Actions" : ""}</th>
                    {clients
                      .filter((c) => c.ok)
                      .map((c) => (
                        <th key={c.id} className="whitespace-nowrap px-3 py-3 text-left font-medium text-muted-foreground">
                          {c.name}
                        </th>
                      ))}
                  </tr>
                </thead>
                <tbody>
                  {markets.map((m) => {
                    const states = m.clients.map((c) => c.on);
                    return (
                      <tr key={m.slug} className={cn("border-b align-top last:border-0 hover:bg-accent/30", bookOf === m.slug && "bg-primary/5")}>
                        <td className="px-4 py-3">
                          <p className="font-medium">{m.name}</p>
                          <p className="text-[11px] text-muted-foreground">
                            {GAME[m.game_type] ?? m.game_type} · {m.slug}
                          </p>
                        </td>
                        <td className="px-3 py-3">
                          <div className="flex flex-wrap gap-1">
                            <Button size="sm" variant="outline" className="h-7 px-2 text-[11px]" onClick={() => setBookOf(bookOf === m.slug ? null : m.slug)}>
                              <BookOpen /> Book
                            </Button>
                            {operate && (
                              <>
                                <Button size="sm" className="h-7 px-2 text-[11px]" onClick={() => setDialog({ kind: "declare", market: m })}>
                                  <Gavel /> Declare
                                </Button>
                                <Button size="sm" variant="outline" className="h-7 px-2 text-[11px]" onClick={() => setDialog({ kind: "times", market: m })}>
                                  <Clock /> Times
                                </Button>
                                <Button size="sm" variant="outline" className="h-7 px-2 text-[11px]" disabled={states.every(Boolean) || flip.isPending} onClick={() => setSwitch(m, true, "all")}>
                                  All on
                                </Button>
                                <Button size="sm" variant="outline" className="h-7 px-2 text-[11px] hover:border-destructive/60 hover:text-destructive" disabled={states.every((s) => !s) || flip.isPending} onClick={() => setSwitch(m, false, "all")}>
                                  All off
                                </Button>
                              </>
                            )}
                          </div>
                        </td>
                        {clients
                          .filter((c) => c.ok)
                          .map((c) => {
                            const row = m.clients.find((x) => x.client === c.id);
                            if (!row) return <td key={c.id} className="px-3 py-3 text-muted-foreground">—</td>;
                            return (
                              <td key={c.id} className="px-3 py-3">
                                <div className="space-y-1.5">
                                  <div className="flex items-center gap-2">
                                    <Switch checked={row.on} disabled={!operate || flip.isPending} onCheckedChange={(on) => setSwitch(m, on, [c.id])} aria-label={`${m.name} on ${c.name}`} />
                                    <ResultBadge round={row.round} />
                                  </div>
                                  <p className="whitespace-nowrap text-[11px] text-muted-foreground">{timesText(row.times)}</p>
                                  {row.round && row.round.bets > 0 && (
                                    <p className="text-[11px] text-muted-foreground">
                                      {row.round.bets} bets · {formatINR(row.round.stake)}
                                    </p>
                                  )}
                                </div>
                              </td>
                            );
                          })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </LoadingOverlay>
      </Panel>
      {book && <BookPanel key={`${book.slug}:${date}`} market={book} date={date} onClose={() => setBookOf(null)} />}
      {dialog?.kind === "declare" && <DeclareDialog market={dialog.market} clients={clients} date={date} onClose={() => setDialog(null)} />}
      {dialog?.kind === "times" && <TimesDialog market={dialog.market} clients={clients} onClose={() => setDialog(null)} />}
    </div>
  );
}
