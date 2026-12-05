import { useQuery } from "@tanstack/react-query";

import { api } from "@/api/client";
import { cn } from "@/lib/utils";

// The book of a virtual match, beside its plan: what every client's open bets would win on each
// outcome, from the sportsbook (server: routes/sports.js → GET /provider/vcricket/book), and what
// the plan as it stands earns or costs the house. The odds-collector says how the plan settles
// each market (GET virtual/matches/:id → markets[].planned); the two are joined by market id
// (the book's market `ref` is the odds-collector's market id).

const money = (n) => `₹${Math.abs(Number(n ?? 0)).toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
/** The house's result: + earns, − costs. */
export const house = (n) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${money(n)}`;
export const houseTone = (n) => (n > 0 ? "text-success" : n < 0 ? "text-destructive" : "text-muted-foreground");

export const useBook = (matchId) =>
  useQuery({
    queryKey: ["vcricket-book", matchId],
    queryFn: () => api.get("sports/vcricket/book", { ref: matchId }).then((r) => r.data),
    enabled: Boolean(matchId),
    refetchInterval: 3_000,
    retry: false,
  });

export const useMatchDetail = (matchId, planVersion) =>
  useQuery({
    queryKey: ["virtual-match", matchId, planVersion],
    queryFn: () => api.get(`virtual/matches/${matchId}`).then((r) => r.data),
    enabled: Boolean(matchId),
    refetchInterval: 5_000,
  });

/** Totals of several matches at once, for the match list. */
export const useBooks = (refs) =>
  useQuery({
    queryKey: ["vcricket-books", refs],
    queryFn: () => api.get("sports/vcricket/books", { refs: refs.join(",") }).then((r) => Object.fromEntries(r.data.books.map((b) => [b.ref, b]))),
    enabled: refs.length > 0,
    refetchInterval: 5_000,
    retry: false,
  });

/** The house's result on one book market for one planned outcome (the worst where the plan leaves a range); null if undecided. */
function onOutcome(bm, planned) {
  if (!planned) return null;
  if (planned.kind === "VOID") return 0;
  if (planned.kind === "WINNER") return Math.min(...planned.refs.map((r) => bm.selections.find((s) => s.ref === r)?.house_if_wins ?? 0));
  const bands = (bm.line?.bands ?? []).filter((b) => b.from <= planned.high && (b.to === null || b.to >= planned.low));
  return bands.length ? Math.min(...bands.map((b) => b.house)) : 0;
}

/** What a plan (its markets' planned outcomes) earns or costs on the book: the same sums as the odds-collector's house mode. */
export function valueOn(book, plannedMarkets) {
  const byId = new Map((plannedMarkets ?? []).map((m) => [m.id, m]));
  const out = { house: 0, decided: 0, stakes: 0, undecided: { markets: 0, worst: 0, best: 0 }, byMarket: {} };
  for (const bm of book?.markets ?? []) {
    if (!bm.open_bets) continue;
    const h = onOutcome(bm, byId.get(bm.ref)?.planned ?? null);
    out.byMarket[bm.ref] = h;
    if (h === null) {
      out.undecided.markets++;
      out.undecided.worst += bm.worst;
      out.undecided.best += bm.best;
    } else {
      out.house += h;
      out.decided++;
      out.stakes += bm.stakes;
    }
  }
  return out;
}

const plannedRef = (planned) => (planned?.kind === "WINNER" ? planned.refs : []);
const inBand = (b, planned) => planned?.kind === "LINE" && b.from <= planned.high && (b.to === null || b.to >= planned.low);
const bandLabel = (b) => (b.to === null ? `${b.from}+` : b.from === b.to ? `${b.from}` : `${b.from}–${b.to}`);

function Figure({ label, children, hint }) {
  return (
    <div className="rounded-md border bg-card px-3 py-2">
      <p className="text-[11px] uppercase tracking-wider text-muted-foreground">{label}</p>
      <p className="font-display text-lg font-semibold tabular-nums">{children}</p>
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function MarketRow({ bm, planned, onPlan }) {
  const refs = plannedRef(planned);
  return (
    <div className="border-b py-2.5 last:border-0">
      <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-medium">
          {bm.name} {bm.status !== "OPEN" && <span className="text-[11px] font-normal text-muted-foreground">· {bm.status.toLowerCase()}</span>}
        </p>
        <p className="text-[11px] text-muted-foreground tabular-nums">
          {bm.open_bets} bet{bm.open_bets === 1 ? "" : "s"} · {money(bm.stakes)} staked
          {onPlan !== null && onPlan !== undefined ? (
            <>
              {" "}· on plan <b className={houseTone(onPlan)}>{house(onPlan)}</b>
            </>
          ) : (
            bm.open_bets > 0 && <> · drawn live</>
          )}
        </p>
      </div>
      {bm.kind === "RUNNERS" ? (
        <div className="flex flex-wrap gap-1.5">
          {bm.selections.map((s) => (
            <div key={s.ref} className={cn("min-w-24 rounded-md border px-2 py-1 text-xs", refs.includes(s.ref) && "border-primary bg-primary/5")} title={`${s.bets} bets, ${money(s.stakes)} staked; pays ${money(s.payout_if_wins)} if it wins`}>
              <div className="truncate text-muted-foreground">
                {s.name}
                {refs.includes(s.ref) && <span className="text-primary"> · planned</span>}
              </div>
              <div className={cn("font-semibold tabular-nums", houseTone(s.house_if_wins))}>{house(s.house_if_wins)}</div>
            </div>
          ))}
        </div>
      ) : bm.line?.bands.length ? (
        <div className="flex flex-wrap gap-1.5">
          {bm.line.bands.map((b) => (
            <div key={b.from} className={cn("min-w-20 rounded-md border px-2 py-1 text-xs", inBand(b, planned) && "border-primary bg-primary/5")} title={`Final value ${bandLabel(b)}: pays ${money(b.payout)}`}>
              <div className="text-muted-foreground">
                {bandLabel(b)} runs{inBand(b, planned) && <span className="text-primary"> · planned</span>}
              </div>
              <div className={cn("font-semibold tabular-nums", houseTone(b.house))}>{house(b.house)}</div>
            </div>
          ))}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">No open bets.</p>
      )}
    </div>
  );
}

/** The book beside a match's plan. */
export function BookPanel({ m, detail }) {
  const { data: book, error, isLoading } = useBook(m.matchId);
  if (isLoading) return <p className="text-sm text-muted-foreground">Reading the book…</p>;
  if (error) {
    const msg = error.status === 404 ? "The sportsbook has no bets on this match yet (it lists a match once the odds-collector publishes it)." : error.message;
    return <p className="text-sm text-muted-foreground">{msg}</p>;
  }
  const v = valueOn(book, detail?.markets);
  const planned = new Map((detail?.markets ?? []).map((x) => [x.id, x.planned]));
  const withBets = book.markets.filter((x) => x.open_bets > 0);
  const quiet = book.markets.length - withBets.length;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <Figure label="Open bets" hint={`${money(book.totals.stakes)} staked, ${book.tenants.length} client${book.tenants.length === 1 ? "" : "s"}`}>
          {book.totals.open_bets}
        </Figure>
        <Figure label="On the plan as it stands" hint={v.undecided.markets ? `+ next ball, drawn live: ${house(v.undecided.worst)} to ${house(v.undecided.best)}` : `${v.decided} market${v.decided === 1 ? "" : "s"} the plan decides`}>
          <span className={houseTone(v.house)}>{detail ? house(v.house) : "…"}</span>
        </Figure>
        <Figure label="Worst case" hint="Every market against the house">
          <span className={houseTone(book.totals.worst_case)}>{house(book.totals.worst_case)}</span>
        </Figure>
        <Figure label="Best case" hint="Every market for the house">
          <span className={houseTone(book.totals.best_case)}>{house(book.totals.best_case)}</span>
        </Figure>
      </div>
      {book.tenants.length > 0 && (
        <div className="overflow-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <th className="py-1 pr-2 font-medium">Client</th>
                <th className="pr-2 text-right font-medium">Bets</th>
                <th className="pr-2 text-right font-medium">Staked</th>
                <th className="text-right font-medium">Worst case</th>
              </tr>
            </thead>
            <tbody>
              {book.tenants.map((t) => (
                <tr key={t.tenant_id} className="border-b last:border-0">
                  <td className="py-1 pr-2">{t.name}</td>
                  <td className="pr-2 text-right tabular-nums">{t.open_bets}</td>
                  <td className="pr-2 text-right tabular-nums">{money(t.stakes)}</td>
                  <td className={cn("text-right tabular-nums", houseTone(t.worst_case))}>{house(t.worst_case)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div>
        {withBets.length ? (
          withBets.map((bm) => <MarketRow key={bm.ref} bm={bm} planned={planned.get(bm.ref) ?? null} onPlan={v.byMarket[bm.ref]} />)
        ) : (
          <p className="text-sm text-muted-foreground">No open bets on this match yet: any result costs the house nothing.</p>
        )}
        {quiet > 0 && withBets.length > 0 && <p className="pt-1 text-[11px] text-muted-foreground">{quiet} other open market{quiet === 1 ? "" : "s"} with no bets.</p>}
      </div>
      <p className="text-[11px] text-muted-foreground">
        + the house earns, − it pays out. A framed box is where the plan lands. Open bets only, every client together{book.totals.currencies.length > 1 ? ` (${book.totals.currencies.join(", ")} added as they are)` : ""}.
      </p>
    </div>
  );
}

/** For the result dialog: what each winner costs on match odds, and the plan now. */
export function WinnerCosts({ m, detail, book }) {
  const mo = (detail?.markets ?? []).find((x) => x.type === "MATCH_ODDS");
  const bm = mo && book?.markets.find((x) => x.ref === mo.id);
  if (!book) return null;
  const now = valueOn(book, detail?.markets);
  return (
    <div className="rounded-md border bg-muted/30 p-3 text-xs">
      <p className="mb-1.5 font-medium">The book (every client&apos;s open bets)</p>
      {bm && bm.open_bets > 0 ? (
        <div className="flex flex-wrap gap-3">
          {["home", "away"].map((side) => {
            const h = bm.selections.find((s) => s.ref === side)?.house_if_wins ?? 0;
            return (
              <span key={side}>
                {side === "home" ? m.home.name : m.away.name} wins: <b className={houseTone(h)}>{house(h)}</b> on match odds
              </span>
            );
          })}
        </div>
      ) : (
        <p className="text-muted-foreground">No open match-odds bets.</p>
      )}
      <p className="mt-1">
        The plan as it stands: <b className={houseTone(now.house)}>{house(now.house)}</b> across the {now.decided} market{now.decided === 1 ? "" : "s"} it decides.
      </p>
    </div>
  );
}

export function BookCell({ b }) {
  if (!b) return <span className="text-muted-foreground">—</span>;
  if (!b.open_bets) return <span className="text-muted-foreground">No bets</span>;
  return (
    <div className="tabular-nums">
      <div>
        {b.open_bets} · {money(b.stakes)}
      </div>
      <div className={cn("text-[11px]", houseTone(b.worst_case))}>worst {house(b.worst_case)}</div>
    </div>
  );
}

