import { ExternalLink, Plus, Trash2 } from "lucide-react";

import { cn } from "@/lib/utils";
import { Button } from "@/ui/button";
import { Input } from "@/ui/input";

// A multi-panel client: one backend and one admin panel serving several player sites (the
// panel's SITES env, key:domain:Name). Single-site clients have no sites (domains.player only).

export const siteUrl = (site) => `https://${site.domain}`;
export const sitesLabel = (n) => `${n} site${n === 1 ? "" : "s"}`;
/** A site of `client` by its key, or null. */
export const siteOf = (client, key) => (key ? client?.sites?.find((s) => s.key === key) ?? null : null);

/** One site: its name and its clickable https://domain. */
export function SiteLink({ site, className }) {
  return (
    <a href={siteUrl(site)} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className={cn("inline-flex items-center gap-1 text-primary hover:underline", className)} title={siteUrl(site)}>
      {site.name} <span className="text-muted-foreground">{site.domain}</span>
      <ExternalLink className="size-3" />
    </a>
  );
}

/** Every site of a client, one per line (or wrapped with `inline`). */
export function SiteLinks({ sites = [], inline = false, className }) {
  if (!sites.length) return null;
  return (
    <div className={cn(inline ? "flex flex-wrap gap-x-4 gap-y-1" : "space-y-1", "text-sm", className)}>
      {sites.map((s) => (
        <div key={s.key}>
          <SiteLink site={s} />
        </div>
      ))}
    </div>
  );
}

const BLANK_SITE = { key: "", name: "", domain: "" };

/** The panel's SITES text ("key:domain:Name,…") as a list. */
export const parseSites = (text) =>
  String(text ?? "")
    .split(",")
    .map((pair) => pair.trim())
    .filter(Boolean)
    .map((pair) => {
      const [key = "", domain = "", ...name] = pair.split(":");
      return { key: key.trim().toLowerCase(), domain: domain.trim(), name: name.join(":").trim() };
    });

/** Sites as sent to the server: blank rows dropped, keys and domains tidied. */
export const cleanSites = (sites) =>
  (sites ?? [])
    .map((s) => ({ key: String(s.key ?? "").trim().toLowerCase(), name: String(s.name ?? "").trim(), domain: String(s.domain ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/+$/, "") }))
    .filter((s) => s.key || s.name || s.domain);

/** Editing a client's sites: a row per site, plus pasting the panel's SITES value. */
export function SitesEditor({ value = [], onChange }) {
  const sites = value;
  const update = (i, field, v) => onChange(sites.map((s, j) => (j === i ? { ...s, [field]: v } : s)));
  return (
    <div className="space-y-2">
      {sites.map((s, i) => (
        <div key={i} className="grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2">
          <Input value={s.key} onChange={(e) => update(i, "key", e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))} placeholder="key" aria-label="Site key" pattern="[a-z0-9\-]{2,30}" maxLength={30} />
          <Input value={s.name} onChange={(e) => update(i, "name", e.target.value)} placeholder="Name" aria-label="Site name" maxLength={60} />
          <Input value={s.domain} onChange={(e) => update(i, "domain", e.target.value.trim())} placeholder="site.com" aria-label="Site domain" />
          <Button type="button" size="icon" variant="ghost" onClick={() => onChange(sites.filter((_, j) => j !== i))} aria-label="Remove site">
            <Trash2 />
          </Button>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" variant="outline" onClick={() => onChange([...sites, BLANK_SITE])}>
          <Plus /> Add site
        </Button>
        <Input
          className="h-8 min-w-0 flex-1"
          placeholder="…or paste the panel's SITES (key:domain:Name,…) and press Enter"
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            const pasted = parseSites(e.currentTarget.value);
            if (pasted.length) {
              onChange(pasted);
              e.currentTarget.value = "";
            }
          }}
        />
      </div>
    </div>
  );
}
