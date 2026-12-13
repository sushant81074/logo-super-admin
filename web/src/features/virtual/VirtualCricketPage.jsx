import { Fragment, useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, Pause, Play, Plus, RefreshCw, Settings2 } from "lucide-react";

import { api } from "@/api/client";
import { useAction, useCan } from "@/api/hooks";
import { useConfirm } from "@/app/confirm";
import { cn } from "@/lib/utils";
import { Field, PageHeader, Panel, StatCard } from "@/shared/page";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/ui/dialog";
import { EmptyState } from "@/ui/empty-state";
import { Input } from "@/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/select";
import { Switch } from "@/ui/switch";
import { LoadingOverlay } from "@/ui/spinner-overlay";

import { BookCell, BookPanel, house, houseTone, useBook, useBooks, useMatchDetail, valueOn, WinnerCosts } from "./MatchBook";

// Virtual cricket: the odds-collector's director plays every match by itself to a plan
// decided in advance (toss, winner, and each over's runs, wickets, wides and no-balls).
// From here: change a result, an over or its exact balls until the lock (the last overs
// of the chase), set up a match, call one off, and tune the director. Server: routes/virtual.js.
// Beside each plan, the book (MatchBook.jsx): what every client's open bets would win on each
// outcome, and what the plan as it stands earns or costs. House mode is in the settings.

const FORMATS = ["T20", "T10", "ODI"];
const useVirtual = () => useQuery({ queryKey: ["virtual"], queryFn: () => api.get("virtual").then((r) => r.data), refetchInterval: 3_000 });

const time = (t) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const sideName = (m, side) => (side === "home" ? m.home.name : m.away.name);

/** "Sharks by 12 runs" / "Falcons by 4 wickets", from the plan. */
function plannedResult(m) {
  const [a, b] = m.plan.totals;
  const winner = sideName(m, m.plan.winner);
  return m.plan.winner === m.plan.innings[0].battingSide ? `${winner} by ${a.runs - b.runs} runs` : `${winner} by ${10 - b.wickets} wickets`;
}

function ControlBadge({ m }) {
  if (m.director === "CANCELLED")
    return (
      <Badge variant="destructive" className="whitespace-nowrap">
        Called off
      </Badge>
    );
  if (m.director === "DONE") return <Badge variant="secondary">Finished</Badge>;
  if (m.locked)
    return (
      <Badge variant="outline" className="whitespace-nowrap">
        Locked
      </Badge>
    );
  return (
    <Badge variant="success" className="whitespace-nowrap">
      Open
    </Badge>
  );
}

/** Opens the clicked match's details in a row right under it, scrolled into view. */
function DetailRow({ cols, children }) {
  const ref = useRef(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, []);
  return (
    <tr ref={ref} className="border-b bg-primary/5">
      <td colSpan={cols} className="p-2 sm:p-3">
        {children}
      </td>
    </tr>
  );
}

function MatchTable({ rows, open, onOpen, books, detail }) {
  const cols = books ? 7 : 6;
  return (
    <div className="overflow-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-left text-muted-foreground">
            <th className="px-4 py-3 font-medium">Format</th>
            <th className="px-3 py-3 font-medium">Match</th>
            <th className="px-3 py-3 font-medium">Score</th>
            <th className="px-3 py-3 font-medium">Start – end</th>
            <th className="px-3 py-3 font-medium">Planned result</th>
            {books && <th className="px-3 py-3 font-medium">Book</th>}
            <th className="px-3 py-3 font-medium">Control</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <Fragment key={m.matchId}>
              <tr
                className={cn("cursor-pointer border-b hover:bg-accent/30", open === m.matchId ? "bg-primary/5" : "last:border-0")}
                onClick={() => onOpen(open === m.matchId ? null : m.matchId)}
                aria-expanded={open === m.matchId}
              >
                <td className="px-4 py-3">
                  <span className="flex items-center gap-2">
                    <ChevronDown
                      className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open === m.matchId && "rotate-180 text-primary")}
                    />
                    <Badge variant="outline">{m.format}</Badge>
                  </span>
                </td>
                <td className="px-3 py-3">
                  <p className="font-medium">{m.name}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {m.origin === "MANUAL" ? `Set up by ${m.createdBy ?? "an operator"}` : "Scheduled by the director"}
                  </p>
                </td>
                <td className="px-3 py-3 text-xs tabular-nums">
                  <div>{m.summary.home || "—"}</div>
                  <div>{m.summary.away || ""}</div>
                  <div className="text-muted-foreground">{m.summary.status}</div>
                </td>
                <td className="whitespace-nowrap px-3 py-3 text-xs">
                  {time(m.startTime)} – ~{time(m.projectedEndAt)}
                </td>
                <td className="px-3 py-3 text-xs">{plannedResult(m)}</td>
                {books && (
                  <td className="px-3 py-3 text-xs">
                    <BookCell b={books[m.matchId]} />
                  </td>
                )}
                <td className="px-3 py-3">
                  <ControlBadge m={m} />
                </td>
              </tr>
              {open === m.matchId && detail && <DetailRow cols={cols}>{detail(m)}</DetailRow>}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---- One match: its plan over by over ----

function MatchPanel({ m, operate, onClose }) {
  const confirm = useConfirm();
  const [editing, setEditing] = useState(null); // { k, i }
  const [resultOpen, setResultOpen] = useState(false);
  const canChange = operate && m.director === "ACTIVE" && !m.locked;
  const { data: detail } = useMatchDetail(m.matchId, m.planVersion);
  const callOff = useAction(() => api.post(`virtual/matches/${m.matchId}/cancel`, { reason: "Called off from the control panel" }), {
    invalidate: ["virtual"],
    success: "Called off; every market is voided.",
  });

  return (
    <Panel
      title={
        <span>
          {m.name}{" "}
          <span className="font-normal text-muted-foreground">
            · {m.format} · plan v{m.planVersion}
          </span>
        </span>
      }
      actions={
        <>
          {canChange && (
            <Button size="sm" onClick={() => setResultOpen(true)}>
              Change result
            </Button>
          )}
          {operate && m.director === "ACTIVE" && (
            <Button
              size="sm"
              variant="destructive"
              loading={callOff.isPending}
              onClick={async () =>
                (await confirm({
                  title: `Call off ${m.name}?`,
                  description: "The match stops and every market on it is voided on every client.",
                  tone: "danger",
                  confirmLabel: "Call off",
                })) && callOff.mutate()
              }
            >
              Call off
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={onClose}>
            Close
          </Button>
        </>
      }
    >
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,28rem)]">
        <div>
          <p className="mb-4 text-sm">
            Toss: <b>{sideName(m, m.plan.toss.wonBy)}</b> chose to {m.plan.toss.decision.toLowerCase()}. Planned result: <b>{plannedResult(m)}</b>.{" "}
            {m.locked ? (
              <span className="text-warning">Locked: no more changes.</span>
            ) : (
              <span className="text-muted-foreground">Changes stop at over {m.lockFromOver} of the chase.</span>
            )}
          </p>
          {m.plan.innings.map((inn, k) => (
            <div key={k} className="mb-4">
              <p className="mb-1.5 text-sm font-medium">
                Innings {k + 1}: {sideName(m, inn.battingSide)} — planned {m.plan.totals[k].runs}/{m.plan.totals[k].wickets}
                {m.actual[k] && (
                  <span className="font-normal text-muted-foreground">
                    {" "}
                    · now {m.actual[k].runs}/{m.actual[k].wickets} ({Math.floor(m.actual[k].legalBalls / 6)}.{m.actual[k].legalBalls % 6} ov)
                  </span>
                )}
              </p>
              <div className="flex flex-wrap gap-1">
                {inn.overs.map((o, i) => {
                  const bowled = k < m.position.innings || (k === m.position.innings && i < m.position.over);
                  const current = k === m.position.innings && i === m.position.over && m.status === "LIVE";
                  const locked = k === 1 && i + 1 >= m.lockFromOver;
                  const editable = canChange && !bowled && !locked;
                  const actual = m.actual[k]?.overs[i];
                  return (
                    <button
                      key={i}
                      type="button"
                      disabled={!editable}
                      onClick={() => setEditing({ k, i })}
                      title={`Over ${i + 1}: ${o.runs} runs, ${o.wickets} wkt, ${o.wides} wd, ${o.noBalls} nb${o.balls ? ` · balls ${o.balls.join(" ")}` : ""}`}
                      className={cn(
                        "w-12 rounded-md border px-1 py-0.5 text-center text-xs leading-tight transition-colors",
                        bowled ? "bg-muted/40 text-muted-foreground" : "bg-card",
                        current && "border-primary ring-1 ring-primary",
                        o.pinned && "border-sky-500",
                        editable && "hover:border-primary",
                        locked && "opacity-60",
                      )}
                    >
                      <div className="text-[10px] text-muted-foreground">{i + 1}</div>
                      <div className="font-semibold tabular-nums">
                        {o.runs}
                        {o.wickets ? <span className="text-destructive">/{o.wickets}</span> : null}
                      </div>
                      {(bowled || current) && actual && <div className="text-[10px] text-muted-foreground">{actual.runs}</div>}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
          <p className="text-xs text-muted-foreground">
            Each box is an over: planned runs/wickets, and under it the runs actually scored. A blue border means an operator set it. Click an over still to
            come to change it.
          </p>
        </div>
        <div className="border-t pt-4 xl:border-l xl:border-t-0 xl:pl-6 xl:pt-0">
          <p className="mb-2 text-sm font-medium">The book</p>
          <BookPanel m={m} detail={detail} />
        </div>
      </div>
      {editing && <OverDialog m={m} k={editing.k} i={editing.i} onClose={() => setEditing(null)} />}
      {resultOpen && <ResultDialog m={m} detail={detail} onClose={() => setResultOpen(false)} />}
    </Panel>
  );
}

function OverDialog({ m, k, i, onClose }) {
  const o = m.plan.innings[k].overs[i];
  const [v, setV] = useState({
    runs: String(o.runs),
    wickets: String(o.wickets),
    wides: String(o.wides),
    noBalls: String(o.noBalls),
    balls: o.balls?.join(" ") ?? "",
  });
  const exact = Boolean(v.balls.trim());
  const save = useAction(
    () =>
      api.post(
        `virtual/matches/${m.matchId}/over`,
        exact
          ? { innings: k + 1, over: i + 1, balls: v.balls.trim() }
          : { innings: k + 1, over: i + 1, runs: +v.runs, wickets: +v.wickets, wides: +v.wides, noBalls: +v.noBalls },
      ),
    { invalidate: ["virtual"], success: `Over ${i + 1} set; the rest of the innings was re-planned around it.` },
  );
  const fields = [
    ["runs", "Runs"],
    ["wickets", "Wickets"],
    ["wides", "Wides"],
    ["noBalls", "No-balls"],
  ];
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            Innings {k + 1}, over {i + 1}
          </DialogTitle>
          <DialogDescription>
            The other overs still to come in this innings are re-planned so the innings total, and the result, stay as planned.
          </DialogDescription>
        </DialogHeader>
        <div className="grid grid-cols-4 gap-2">
          {fields.map(([f, label]) => (
            <Field key={f} label={label}>
              <Input type="number" min={0} value={v[f]} disabled={exact} onChange={(e) => setV({ ...v, [f]: e.target.value })} />
            </Field>
          ))}
        </div>
        <Field label="Or the exact balls" hint="0-6 runs, W wicket, wd wide, nb / nb4 no-ball, b1 / lb2 byes. Six legal balls, e.g. 1 4 W 0 wd 6 2">
          <Input value={v.balls} placeholder="Leave empty to let the director draw them" onChange={(e) => setV({ ...v, balls: e.target.value })} />
        </Field>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={save.isPending} onClick={async () => (await save.mutateAsync().catch(() => null)) && onClose()}>
            Set over
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function ResultDialog({ m, detail, onClose }) {
  const firstBat = m.plan.innings[0].battingSide;
  const firstInningsOpen = m.position.innings === 0;
  const [winner, setWinner] = useState(m.plan.winner);
  const [margin, setMargin] = useState("");
  const [total, setTotal] = useState("");
  const [preview, setPreview] = useState(null); // { body, plan, value }
  const { data: book } = useBook(m.matchId);
  const bodyOf = () => {
    const body = { winner };
    if (total && firstInningsOpen) body.firstInningsTotal = +total;
    if (margin) body[winner === firstBat ? "marginRuns" : "marginWickets"] = +margin;
    return body;
  };
  const look = useAction(async () => {
    const body = bodyOf();
    const r = await api.post(`virtual/matches/${m.matchId}/preview`, body);
    setPreview({ key: JSON.stringify(body), plan: r.data.plan, value: valueOn(book, r.data.markets) });
    return r;
  });
  const shown = preview && preview.key === JSON.stringify(bodyOf()) ? preview : null;
  const now = valueOn(book, detail?.markets);
  const save = useAction(() => api.post(`virtual/matches/${m.matchId}/result`, bodyOf()), {
    invalidate: ["virtual"],
    success: "Result changed; the overs still to come were re-planned.",
  });
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Change the result</DialogTitle>
          <DialogDescription>
            Overs already bowled stay as they are. The overs still to come are re-planned to land on this result from where the match stands.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Winner">
            <Select value={winner} onValueChange={setWinner}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="home">{m.home.name}</SelectItem>
                <SelectItem value="away">{m.away.name}</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field label={winner === firstBat ? "By runs" : "By wickets"} hint="Empty: random">
            <Input type="number" min={1} value={margin} onChange={(e) => setMargin(e.target.value)} />
          </Field>
          <Field label="First innings total" hint={firstInningsOpen ? "Empty: keep" : "Already decided"}>
            <Input
              type="number"
              min={20}
              value={total}
              disabled={!firstInningsOpen}
              placeholder={String(m.plan.totals[0].runs)}
              onChange={(e) => setTotal(e.target.value)}
            />
          </Field>
        </div>
        <WinnerCosts m={m} detail={detail} book={book} />
        {shown && (
          <div className="rounded-md border border-primary/40 bg-primary/5 p-3 text-xs">
            <p>
              One way to land it: innings totals {shown.plan.totals[0].runs}/{shown.plan.totals[0].wickets} and {shown.plan.totals[1].runs}/
              {shown.plan.totals[1].wickets}. On the book: <b className={houseTone(shown.value.house)}>{house(shown.value.house)}</b> (the plan now:{" "}
              <span className={houseTone(now.house)}>{house(now.house)}</span>).
            </p>
            <p className="mt-1 text-muted-foreground">
              Margins and totals left empty are drawn again when you change the result, so the figure can move a little; set them to fix it.
            </p>
          </div>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button variant="outline" loading={look.isPending} disabled={!book} onClick={() => look.mutate()}>
            What would it cost?
          </Button>
          <Button loading={save.isPending} onClick={async () => (await save.mutateAsync().catch(() => null)) && onClose()}>
            Change result
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ---- A new match ----

const RANDOM = "random";

function NewMatchDialog({ teams, onClose }) {
  const [v, setV] = useState({
    format: "T20",
    home: RANDOM,
    away: RANDOM,
    startInMin: "10",
    tossWonBy: RANDOM,
    decision: "BAT",
    winner: RANDOM,
    total: "",
    margin: "",
  });
  const set = (k, val) => setV({ ...v, [k]: val });
  const firstBat = v.tossWonBy === RANDOM ? null : v.decision === "BAT" ? v.tossWonBy : v.tossWonBy === "home" ? "away" : "home";
  const create = useAction(
    () => {
      const result = {};
      if (v.winner !== RANDOM) result.winner = v.winner;
      if (v.tossWonBy !== RANDOM) result.toss = { wonBy: v.tossWonBy, decision: v.decision };
      if (v.total) result.firstInningsTotal = +v.total;
      if (v.margin && v.winner !== RANDOM && firstBat) result[v.winner === firstBat ? "marginRuns" : "marginWickets"] = +v.margin;
      return api.post("virtual/matches", {
        format: v.format,
        homeTeamId: v.home === RANDOM ? undefined : v.home,
        awayTeamId: v.away === RANDOM ? undefined : v.away,
        startInMin: +v.startInMin,
        result,
      });
    },
    { invalidate: ["virtual"], success: "Match set up with its result planned." },
  );
  const pick = (key, options) => (
    <Select value={v[key]} onValueChange={(val) => set(key, val)}>
      <SelectTrigger>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map(([value, label]) => (
          <SelectItem key={value} value={value}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
  const teamOptions = [[RANDOM, "Any free team"], ...teams.map((t) => [t.id, t.name])];
  const sides = [
    [RANDOM, "Random"],
    ["home", "Home"],
    ["away", "Away"],
  ];
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>New virtual match</DialogTitle>
          <DialogDescription>Anything left random is picked when the match is made. The result can still be changed until the lock.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Format">
            {pick(
              "format",
              FORMATS.map((f) => [f, f]),
            )}
          </Field>
          <Field label="Home">{pick("home", teamOptions)}</Field>
          <Field label="Away">{pick("away", teamOptions)}</Field>
          <Field label="Starts in (minutes)">
            <Input type="number" min={1} value={v.startInMin} onChange={(e) => set("startInMin", e.target.value)} />
          </Field>
          <Field label="Toss won by">{pick("tossWonBy", sides)}</Field>
          <Field label="And chose to">
            <Select value={v.decision} disabled={v.tossWonBy === RANDOM} onValueChange={(val) => set("decision", val)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="BAT">Bat</SelectItem>
                <SelectItem value="BOWL">Bowl</SelectItem>
              </SelectContent>
            </Select>
          </Field>
          <Field label="Winner">{pick("winner", sides)}</Field>
          <Field label="First innings total" hint="Empty: around par">
            <Input type="number" value={v.total} onChange={(e) => set("total", e.target.value)} />
          </Field>
          <Field
            label={v.winner !== RANDOM && firstBat ? (v.winner === firstBat ? "Win by runs" : "Win by wickets") : "Margin"}
            hint={v.winner !== RANDOM && firstBat ? "Empty: random" : "Pick the toss and the winner first"}
          >
            <Input type="number" value={v.margin} disabled={v.winner === RANDOM || !firstBat} onChange={(e) => set("margin", e.target.value)} />
          </Field>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={create.isPending} onClick={async () => (await create.mutateAsync().catch(() => null)) && onClose()}>
            Set up match
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

// ---- The director's settings ----

/** An ISO time as the value of a datetime-local input (this browser's time zone). */
const toLocalInput = (iso) => {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
};

function SettingsDialog({ settings, onClose }) {
  const [s, setS] = useState(settings);
  const num = (val) => (val === "" ? 0 : Number(val));
  const fmt = (f, key, val) => setS({ ...s, formats: { ...s.formats, [f]: { ...s.formats[f], [key]: val } } });
  const save = useAction(() => api.put("virtual/settings", { settings: s }), { invalidate: ["virtual"], success: "Settings saved." });
  const top = [
    ["minLive", "At least in play"],
    ["scheduleAheadMin", "Schedule ahead (min)"],
    ["preMatchMin", "Listed before start (min)"],
    ["staggerMin", "Starts apart (min)"],
    ["marginPct", "Market margin %"],
  ];
  const sec = (f, key) => (
    <Input type="number" step="0.5" value={s.formats[f][key] / 1000} onChange={(e) => fmt(f, key, Math.round(num(e.target.value) * 1000))} />
  );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Director settings</DialogTitle>
          <DialogDescription>
            How many matches run at once and how each format is timed. Timings apply to the next ball; a match already planned keeps its overs.
          </DialogDescription>
        </DialogHeader>
        <label className="flex items-center gap-3 text-sm">
          <Switch checked={s.enabled} onCheckedChange={(enabled) => setS({ ...s, enabled })} />
          Schedule new matches by itself
        </label>
        <div className="grid gap-3 sm:grid-cols-5">
          {top.map(([key, label]) => (
            <Field key={key} label={label}>
              <Input type="number" value={s[key]} onChange={(e) => setS({ ...s, [key]: num(e.target.value) })} />
            </Field>
          ))}
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Run until (no match starts after this; empty = no end)">
            <Input
              type="datetime-local"
              value={s.runUntil ? toLocalInput(s.runUntil) : ""}
              onChange={(e) => setS({ ...s, runUntil: e.target.value ? new Date(e.target.value).toISOString() : null })}
            />
          </Field>
          <Field label="Drama (new matches)">
            <select
              className="h-9 w-full rounded-md border bg-background px-2 text-sm"
              value={s.drama ?? 0}
              onChange={(e) => setS({ ...s, drama: Number(e.target.value) })}
            >
              <option value={0}>0: plain</option>
              <option value={1}>1: some swings</option>
              <option value={2}>2: big swings, close finishes</option>
              <option value={3}>3: every chase swings and goes to the wire</option>
            </select>
          </Field>
        </div>
        <div className="overflow-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="py-1 pr-2">Format</th>
                <th className="pr-2">Share</th>
                <th className="pr-2">Ball (s)</th>
                <th className="pr-2">Outcome after (s)</th>
                <th className="pr-2">Over break (s)</th>
                <th className="pr-2">Innings break (s)</th>
                <th className="pr-2">Wicket pause (s)</th>
                <th>Lock: last overs</th>
              </tr>
            </thead>
            <tbody>
              {FORMATS.map((f) => (
                <tr key={f}>
                  <td className="py-1 pr-2 font-medium">{f}</td>
                  <td className="pr-2">
                    <Input type="number" value={s.formats[f].weight} onChange={(e) => fmt(f, "weight", num(e.target.value))} />
                  </td>
                  <td className="pr-2">{sec(f, "ballMs")}</td>
                  <td className="pr-2">{sec(f, "revealMs")}</td>
                  <td className="pr-2">{sec(f, "overBreakMs")}</td>
                  <td className="pr-2">{sec(f, "inningsBreakMs")}</td>
                  <td className="pr-2">{sec(f, "wicketMs")}</td>
                  <td>
                    <Input type="number" value={s.formats[f].lockOvers} onChange={(e) => fmt(f, "lockOvers", num(e.target.value))} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <HouseSettings house={s.house} onChange={(h) => setS({ ...s, house: { ...s.house, ...h } })} />
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button loading={save.isPending} onClick={async () => (await save.mutateAsync().catch(() => null)) && onClose()}>
            Save
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** House mode: off unless turned on. The director then re-plans to the result that pays least, within these limits. */
function HouseSettings({ house: h, onChange }) {
  if (!h) return null;
  const num = (key) => (
    <Input
      type="number"
      min={0}
      value={h[key]}
      disabled={!h.enabled}
      onChange={(e) => onChange({ [key]: e.target.value === "" ? 0 : Number(e.target.value) })}
    />
  );
  const flag = (key, label) => (
    <label className="flex items-center gap-2 text-sm">
      <Switch checked={h[key]} disabled={!h.enabled} onCheckedChange={(v) => onChange({ [key]: v })} />
      {label}
    </label>
  );
  return (
    <div className="space-y-3 rounded-md border p-4">
      <label className="flex items-center gap-3 text-sm font-medium">
        <Switch checked={h.enabled} onCheckedChange={(enabled) => onChange({ enabled })} />
        House mode
      </label>
      <p className="text-xs text-muted-foreground">
        At the points below, the director reads the book and re-plans the match to the result that pays least, as a change made from here would: never once the
        lock has started, and every change in the activity log with the figures.
      </p>
      <div className="flex flex-wrap gap-x-6 gap-y-2">
        {flag("atInningsBreak", "At the innings break")}
        {flag("beforeLock", "Before the lock")}
        {flag("allowWinnerChange", "May change the winner")}
      </div>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="Overs before the lock" hint="When to look before it">
          {num("leadOvers")}
        </Field>
        <Field label="Only from stakes of (₹)" hint="On the markets the plan decides">
          {num("minStake")}
        </Field>
        <Field label="Only for a gain of (₹)" hint="Over the plan as it stands">
          {num("minGain")}
        </Field>
        <Field label="Re-plans tried" hint="Per winner">
          {num("tries")}
        </Field>
      </div>
    </div>
  );
}

// ---- The page ----

export default function VirtualCricketPage() {
  const { data: d, isFetching, isLoading, error, refetch } = useVirtual();
  const can = useCan();
  const confirm = useConfirm();
  const operate = can("panel.operate") && can("bulk.run");
  const [open, setOpen] = useState(null);
  const [dialog, setDialog] = useState(null); // "new" | "settings"
  const toggle = useAction((running) => api.put("virtual/settings", { running }), {
    invalidate: ["virtual"],
    success: (r) => (r.data.running ? "Resumed." : "Paused: no new balls until resumed."),
  });

  const active = d?.matches.filter((m) => m.director === "ACTIVE") ?? [];
  const finished = d?.matches.filter((m) => m.director !== "ACTIVE") ?? [];
  const { data: books } = useBooks(active.map((m) => m.matchId));
  // The open match's plan and book, shown in a row right under it.
  const detail = (m) => <MatchPanel key={m.matchId} m={m} operate={operate} onClose={() => setOpen(null)} />;

  const pauseOrResume = async () => {
    if (
      d.running &&
      !(await confirm({
        title: "Pause every virtual match?",
        description: "Matches in play stop where they are (markets stay suspended between balls) until you resume.",
        tone: "danger",
        confirmLabel: "Pause",
      }))
    )
      return;
    toggle.mutate(!d.running);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Virtual cricket"
        description="Matches the director plays by itself to a plan decided in advance, at least a few always in play. Change a result, an over or its exact balls until the lock in the last overs of the chase."
        actions={
          <>
            {d && (
              <>
                <Badge variant={d.running && d.settings.enabled ? "success" : "outline"}>
                  {!d.running ? "Paused" : d.settings.enabled ? "Running" : "Not scheduling new matches"}
                </Badge>
                {d.settings.house?.enabled && <Badge variant="secondary">House mode on</Badge>}
                {d.settings.runUntil && <Badge variant="outline">Until {new Date(d.settings.runUntil).toLocaleString()}</Badge>}
                {d.settings.drama > 0 && <Badge variant="outline">Drama {d.settings.drama}</Badge>}
              </>
            )}
            {d && operate && (
              <>
                <Button variant="outline" loading={toggle.isPending} onClick={pauseOrResume}>
                  {d.running ? <Pause /> : <Play />} {d.running ? "Pause" : "Resume"}
                </Button>
                <Button variant="outline" onClick={() => setDialog("settings")}>
                  <Settings2 /> Settings
                </Button>
                <Button onClick={() => setDialog("new")}>
                  <Plus /> New match
                </Button>
              </>
            )}
            <Button variant="ghost" size="icon" onClick={() => refetch()} aria-label="Refresh">
              <RefreshCw className={cn(isFetching && "animate-spin")} />
            </Button>
          </>
        }
      />
      {error && !d && <p className="text-sm text-destructive">{error.message}</p>}
      {d && (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="In play"
            value={d.live}
            hint={`At least ${d.settings.minLive} kept in play`}
            tone={d.live >= d.settings.minLive ? "success" : "warning"}
          />
          <StatCard label="Coming up" value={d.upcoming} hint={`Scheduled up to ${d.settings.scheduleAheadMin} min ahead`} />
          <StatCard label="Finished (last 3 h)" value={finished.filter((m) => m.director === "DONE").length} />
          <StatCard
            label="Director"
            value={d.leader ? "Active" : "Standby"}
            hint={d.leader ? "This odds-collector runs the matches" : "Another odds-collector instance runs them"}
          />
        </div>
      )}
      <Panel title="In play and coming up" bodyClassName="p-0">
        <LoadingOverlay loading={isLoading} className="min-h-40">
          {d && !active.length ? (
            <EmptyState title="No virtual matches yet" description="While the director is running it schedules matches within seconds." />
          ) : (
            d && <MatchTable rows={active} open={open} onOpen={setOpen} books={books} detail={detail} />
          )}
        </LoadingOverlay>
      </Panel>
      {finished.length > 0 && (
        <Panel title="Finished and called off" bodyClassName="p-0">
          <MatchTable rows={finished} open={open} onOpen={setOpen} detail={detail} />
        </Panel>
      )}
      {dialog === "new" && d && <NewMatchDialog teams={d.teams} onClose={() => setDialog(null)} />}
      {dialog === "settings" && d && <SettingsDialog settings={d.settings} onClose={() => setDialog(null)} />}
    </div>
  );
}
