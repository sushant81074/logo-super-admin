import { useState } from "react";

import { Input } from "@/ui/input";
import { cn } from "@/lib/utils";

// Days are calendar days in India time (the panels' REPORT_TIMEZONE).
const TZ = "Asia/Kolkata";
export const dayIn = (date) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(date);
const shift = (days) => dayIn(new Date(Date.now() + days * 86400000));

const monthStart = (offset = 0) => {
  const [y, m] = dayIn(new Date()).split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1 + offset, 1));
  return d.toISOString().slice(0, 10);
};
const monthEnd = (offset = 0) => {
  const [y, m] = dayIn(new Date()).split("-").map(Number);
  return new Date(Date.UTC(y, m + offset, 0)).toISOString().slice(0, 10);
};

export const PRESETS = [
  { key: "today", label: "Today", range: () => [shift(0), shift(0)] },
  { key: "yesterday", label: "Yesterday", range: () => [shift(-1), shift(-1)] },
  { key: "7d", label: "7 days", range: () => [shift(-6), shift(0)] },
  { key: "30d", label: "30 days", range: () => [shift(-29), shift(0)] },
  { key: "month", label: "This month", range: () => [monthStart(0), shift(0)] },
  { key: "last-month", label: "Last month", range: () => [monthStart(-1), monthEnd(-1)] },
];

/** `[range, RangePicker]`: range is { from, to }. */
export function useRange(initial = "7d") {
  const [state, setState] = useState(() => {
    const [from, to] = PRESETS.find((p) => p.key === initial).range();
    return { preset: initial, from, to };
  });
  const picker = (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex flex-wrap rounded-lg border bg-secondary/40 p-0.5">
        {PRESETS.map((p) => (
          <button
            key={p.key}
            type="button"
            onClick={() => {
              const [from, to] = p.range();
              setState({ preset: p.key, from, to });
            }}
            className={cn("rounded-md px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground", state.preset === p.key && "bg-background text-foreground shadow-sm")}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div className="flex items-center gap-1.5">
        <Input type="date" className="h-8 w-[9.5rem] text-xs" value={state.from} max={state.to} onChange={(e) => e.target.value && setState((s) => ({ ...s, preset: null, from: e.target.value }))} />
        <span className="text-xs text-muted-foreground">to</span>
        <Input type="date" className="h-8 w-[9.5rem] text-xs" value={state.to} min={state.from} onChange={(e) => e.target.value && setState((s) => ({ ...s, preset: null, to: e.target.value }))} />
      </div>
    </div>
  );
  return [state, picker];
}
