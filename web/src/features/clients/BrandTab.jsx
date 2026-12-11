import { useEffect, useMemo, useState } from "react";
import { ImageUp, RotateCcw, Trash2 } from "lucide-react";

import { api } from "@/api/client";
import { useAction, useCan, useClientBrand } from "@/api/hooks";
import { Field, Panel } from "@/shared/page";
import { Button } from "@/ui/button";
import { Input } from "@/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/select";
import { at } from "@/lib/base";
import CASINO from "./casino-themes.json";

// The casino family (written by updated-frontend/scripts/make-casino-skins.mjs): each client's
// theme and the layout it is built for. Any casino theme can go on any casino layout.
const title = (key) => key.charAt(0).toUpperCase() + key.slice(1);
const CASINO_LAYOUTS = new Set(CASINO.layouts);
const CASINO_THEMES = Object.entries(CASINO.themes).map(([key, t]) => ({
  value: key,
  label: `${title(key)} (casino${t.layout === key ? "" : `, ${title(t.layout)} layout`}, ${t.mode}/${t.mode === "dark" ? "light" : "dark"})`,
}));

// Theme presets each product's sites know (the panel refuses any other).
const THEMES = {
  games: [
    { value: "midnight", label: "Midnight (dark casino)" },
    { value: "saffron", label: "Saffron (light exchange)" },
    { value: "reddyanna", label: "Reddy Anna (blue exchange)" },
    { value: "royalwin", label: "Royal Win (black & gold exchange)" },
    { value: "onexbt", label: "1xbt (navy & green sportsbook, light/dark)" },
    { value: "fairplay", label: "Fairplay (black & orange exchange, dark/light)" },
    { value: "hyper", label: "Hyper.EX.69 (slate & blue casino, dark/light)" },
    ...CASINO_THEMES,
  ],
  matka: [{ value: "default", label: "Default" }],
};
const LAYOUTS = [
  { value: "auto", label: "The theme’s own" },
  { value: "classic", label: "Classic (sidebar lobby)" },
  { value: "exchange", label: "Exchange (top menu, sports first)" },
  { value: "onex", label: "1xbt (three columns, rounded menu bar)" },
  { value: "fairplay", label: "Fairplay (black bar, tab strip, sports panel)" },
  { value: "hyper", label: "Hyper.EX.69 (folding rail, pill tabs, casino rows)" },
  ...CASINO.layouts.map((key) => ({ value: key, label: `${title(key)} (casino layout)` })),
];

// A casino client's own colours (the brand's `colors`), per mode. Page and Main colour are
// enough: the sites work out the rest. The others override what they work out.
const MAIN_COLOURS = [
  ["page", "Page", "The page background"],
  ["primary", "Main colour", "Sign up, log in, tabs, highlights"],
  ["alt", "Second colour", "Promotions and second buttons"],
];
const MORE_COLOURS = [
  ["bar", "Top bar"], ["barFg", "Top bar text"], ["panel", "Panels and menu"], ["head", "Panel heads"], ["cell", "Cards"],
  ["btn", "Buttons"], ["btnFg", "Button text"], ["edge", "Edges"], ["line", "Lines"], ["text", "Text"], ["heading", "Headings"],
  ["sub", "Faint text"], ["primaryFg", "Text on main colour"], ["altFg", "Text on second colour"], ["odds", "Odds"],
  ["back", "Back"], ["lay", "Lay"], ["success", "Success"], ["danger", "Danger"],
];
const MODES = ["dark", "light"];
const HEX = /^#[0-9a-fA-F]{6}$/;
const colorsOf = (c) => {
  // Stored as one set for both modes, or { dark, light }.
  const split = c && (c.dark || c.light);
  return Object.fromEntries(MODES.map((m) => [m, { ...(split ? c[m] : c) }]));
};
const colorsOut = (form) => {
  const out = {};
  for (const m of MODES) {
    const set = Object.fromEntries(Object.entries(form[m]).filter(([, v]) => HEX.test(v ?? "")));
    if (Object.keys(set).length) out[m] = set;
  }
  return Object.keys(out).length ? out : null;
};
const LIMITS = { logo: 256 * 1024, favicon: 64 * 1024 };
const SUPPORT = [
  ["whatsapp", "WhatsApp", "+91 98xxxxxxxx"],
  ["telegram", "Telegram", "@handle or link"],
  ["email", "Email", "support@client.com"],
  ["phone", "Phone", "+91 …"],
];

const fromBrand = (b) => ({
  name: b?.name ?? "",
  short_name: b?.short_name ?? "",
  theme: b?.theme ?? "",
  layout: !b || b.layout_auto ? "auto" : b.layout,
  primary: b?.primary ?? "",
  colors: colorsOf(b?.colors),
  domain: b?.domain ?? "",
  support: { whatsapp: "", telegram: "", email: "", phone: "", ...Object.fromEntries(Object.entries(b?.support ?? {}).map(([k, v]) => [k, v ?? ""])) },
});

const readImage = (file, max) =>
  new Promise((resolve, reject) => {
    if (file.size > max) return reject(new Error(`At most ${max / 1024} KB.`));
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("Couldn’t read that file."));
    reader.readAsDataURL(file);
  });

function ImageField({ label, hint, current, value, onChange, max }) {
  const [error, setError] = useState("");
  // value: undefined = unchanged, null = remove, "data:…" = new.
  const shown = value === undefined ? current : value;
  return (
    <Field label={label} hint={hint} error={error}>
      <div className="flex items-center gap-3">
        <div className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-lg border bg-muted/30">
          {shown ? <img src={shown} alt="" className="max-h-full max-w-full object-contain" /> : <span className="text-xs text-muted-foreground">None</span>}
        </div>
        <Button type="button" variant="outline" size="sm" asChild>
          <label className="cursor-pointer">
            <ImageUp /> Choose
            <input
              type="file"
              accept="image/png,image/webp,image/jpeg,image/svg+xml,image/x-icon"
              className="sr-only"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                e.target.value = "";
                if (!file) return;
                setError("");
                try {
                  onChange(await readImage(file, max));
                } catch (err) {
                  setError(err.message);
                }
              }}
            />
          </label>
        </Button>
        {shown && (
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange(null)}>
            <Trash2 /> Remove
          </Button>
        )}
      </div>
    </Field>
  );
}

/** One colour: a picker and its #rrggbb, or empty for the theme's own. */
function ColourField({ label, hint, value, onChange }) {
  const bad = value && !HEX.test(value);
  return (
    <Field label={label} hint={hint} error={bad ? "A colour like #c2410c." : ""}>
      <div className="flex items-center gap-2">
        <input type="color" aria-label={label} className="h-9 w-12 shrink-0 cursor-pointer rounded-md border bg-transparent" value={HEX.test(value) ? value : "#000000"} onChange={(e) => onChange(e.target.value)} />
        <Input className="w-28 font-mono" placeholder="Theme’s" value={value} onChange={(e) => onChange(e.target.value.trim())} />
        {value && (
          <Button type="button" variant="ghost" size="sm" onClick={() => onChange("")} aria-label={`${label}: theme’s own`}>
            <RotateCcw />
          </Button>
        )}
      </div>
    </Field>
  );
}

/** The client's brand: what its sites and admin panel call themselves and how they look. */
export function BrandTab({ client }) {
  const can = useCan();
  const operate = can("panel.operate");
  const { data: brand, error, isLoading } = useClientBrand(client.id);
  const [form, setForm] = useState(fromBrand(null));
  const [images, setImages] = useState({});
  useEffect(() => {
    if (brand) {
      setForm(fromBrand(brand));
      setImages({});
    }
  }, [brand]);

  const absolute = (url) => (url ? at(`api/clients/${client.id}/panel${url}`) : null);
  const original = useMemo(() => fromBrand(brand), [brand]);

  // Only what changed goes to the panel.
  const changes = useMemo(() => {
    const out = {};
    for (const key of ["name", "short_name", "theme", "primary", "domain"]) if (form[key] !== original[key]) out[key] = form[key];
    if (JSON.stringify(colorsOut(form.colors)) !== JSON.stringify(colorsOut(original.colors))) out.colors = colorsOut(form.colors) ?? "";
    if (form.layout !== original.layout) out.layout = form.layout === "auto" ? "" : form.layout;
    const support = Object.fromEntries(Object.entries(form.support).filter(([k, v]) => v !== original.support[k]));
    if (Object.keys(support).length) out.support = support;
    for (const [key, value] of Object.entries(images)) if (value !== undefined) out[key] = value;
    return out;
  }, [form, original, images]);
  const dirty = Object.keys(changes).length > 0;

  const save = useAction(() => api.put(`clients/${client.id}/brand`, changes), { invalidate: ["client-brand"], success: "Brand saved. The client’s sites pick it up on their next load." });
  const set = (key, value) => setForm((f) => ({ ...f, [key]: value }));
  const themes = THEMES[client.product] ?? THEMES.games;
  // Casino colours apply when the site shows a casino layout (chosen, or the theme's own).
  const shownLayout = form.layout === "auto" ? CASINO.themes[form.theme]?.layout : form.layout;
  const casino = client.product !== "matka" && CASINO_LAYOUTS.has(shownLayout);
  const setColour = (mode, key, value) => setForm((f) => ({ ...f, colors: { ...f.colors, [mode]: { ...f.colors[mode], [key]: value } } }));

  if (error) return <p className="text-sm text-destructive">{error.message}</p>;
  if (isLoading) return null;
  return (
    <form
      className="grid gap-4 xl:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <Panel title="Name and look" description="Shown on the client’s site, apps and admin panel. Empty fields use the panel’s defaults.">
        <fieldset disabled={!operate} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name" hint="Up to 40 characters.">
              <Input value={form.name} maxLength={40} onChange={(e) => set("name", e.target.value)} />
            </Field>
            <Field label="Short name" hint="On game art and app icons; up to 12.">
              <Input value={form.short_name} maxLength={12} onChange={(e) => set("short_name", e.target.value)} />
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Theme">
              <Select value={form.theme || themes[0].value} onValueChange={(v) => set("theme", v)} disabled={!operate}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {themes.map((t) => (
                    <SelectItem key={t.value} value={t.value}>
                      {t.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            {client.product !== "matka" && (
              <Field label="Layout">
                <Select value={form.layout} onValueChange={(v) => set("layout", v)} disabled={!operate}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {LAYOUTS.map((l) => (
                      <SelectItem key={l.value} value={l.value}>
                        {l.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            )}
          </div>
          {!casino && (
          <Field label="Accent colour" hint="Buttons, links and highlights. Clear it to use the theme’s own.">
            <div className="flex items-center gap-2">
              <input type="color" aria-label="Accent colour" className="h-9 w-12 cursor-pointer rounded-md border bg-transparent" value={form.primary || "#f5a524"} onChange={(e) => set("primary", e.target.value)} />
              <Input className="w-32 font-mono" placeholder="Theme’s own" value={form.primary} onChange={(e) => set("primary", e.target.value.trim())} pattern="#[0-9a-fA-F]{6}" />
              {form.primary && (
                <Button type="button" variant="ghost" size="sm" onClick={() => set("primary", "")}>
                  <RotateCcw /> Theme’s own
                </Button>
              )}
            </div>
          </Field>
          )}
          <Field label="Site address" hint="e.g. https://client.com">
            <Input value={form.domain} onChange={(e) => set("domain", e.target.value)} placeholder="https://" />
          </Field>
        </fieldset>
      </Panel>
      <div className="space-y-4">
        {casino && (
          <Panel title="Casino colours" description="The client’s own colours over the theme’s. Page and Main colour are enough; the site works out the rest. Empty = the theme’s own.">
            <fieldset disabled={!operate} className="grid gap-6 sm:grid-cols-2">
              {MODES.map((mode) => (
                <div key={mode} className="min-w-0 space-y-3">
                  <h3 className="text-sm font-semibold capitalize">{mode} mode</h3>
                  {MAIN_COLOURS.map(([key, label, hint]) => (
                    <ColourField key={key} label={label} hint={hint} value={form.colors[mode][key] ?? ""} onChange={(v) => setColour(mode, key, v)} />
                  ))}
                  <details className="group">
                    <summary className="cursor-pointer text-xs text-muted-foreground">More colours</summary>
                    <div className="mt-3 space-y-3">
                      {MORE_COLOURS.map(([key, label]) => (
                        <ColourField key={key} label={label} value={form.colors[mode][key] ?? ""} onChange={(v) => setColour(mode, key, v)} />
                      ))}
                    </div>
                  </details>
                </div>
              ))}
            </fieldset>
          </Panel>
        )}
        <Panel title="Logo and icon">
          <fieldset disabled={!operate} className="space-y-4">
            <ImageField label="Logo" hint="PNG, WebP, JPEG or SVG, up to 256 KB. A wide logo on a transparent background works best." current={absolute(brand?.logo_url)} value={images.logo} onChange={(v) => setImages((i) => ({ ...i, logo: v }))} max={LIMITS.logo} />
            <ImageField label="Favicon" hint="Square, up to 64 KB." current={absolute(brand?.favicon_url)} value={images.favicon} onChange={(v) => setImages((i) => ({ ...i, favicon: v }))} max={LIMITS.favicon} />
          </fieldset>
        </Panel>
        <Panel title="Support contacts" description="Where the client’s players are sent for help.">
          <fieldset disabled={!operate} className="grid gap-4 sm:grid-cols-2">
            {SUPPORT.map(([key, label, placeholder]) => (
              <Field key={key} label={label}>
                <Input value={form.support[key]} placeholder={placeholder} onChange={(e) => setForm((f) => ({ ...f, support: { ...f.support, [key]: e.target.value } }))} />
              </Field>
            ))}
          </fieldset>
        </Panel>
        {operate && (
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" disabled={!dirty} onClick={() => (setForm(original), setImages({}))}>
              Undo changes
            </Button>
            <Button type="submit" disabled={!dirty} loading={save.isPending}>
              Save brand
            </Button>
          </div>
        )}
      </div>
    </form>
  );
}
