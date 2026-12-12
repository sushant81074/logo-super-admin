import { useEffect, useState } from "react";
import { Copy, KeyRound, Lock, Power, ShieldOff } from "lucide-react";

import { api } from "@/api/client";
import { useAction, useBillingSettings, useClients } from "@/api/hooks";
import { LEVELS } from "@/lib/levels";
import { notifySuccess } from "@/lib/notify";
import { cn } from "@/lib/utils";
import { Field } from "@/shared/page";
import { Button } from "@/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/ui/dialog";
import { Input } from "@/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/select";
import { Textarea } from "@/ui/textarea";
import { BLANK_DEAL, DealFields, DealText, STAGES } from "@/features/billing/deal";

import { SitesEditor, cleanSites } from "./sites";

const BLANK = {
  code: "",
  name: "",
  model: "white_label",
  product: "games",
  api_url: "https://",
  api_base: "/api/v1",
  domains: { player: "", admin: "" },
  sites: [],
  contact: { name: "", email: "", phone: "" },
  contract: { stage: "onboarding", provided_on: "", live_on: "", billing_from: "", ends_on: "", reference: "", manager: "", sale_price: 0, setup_fee: 0 },
  plan: { currency: "INR", cycle: "weekly", due_days: 7, grace_days: 3, overdue_action: "admin_locked" },
  notes: "",
  tags: [],
};

const NumberInput = ({ value, onChange, ...props }) => <Input type="number" inputMode="decimal" value={value ?? ""} onChange={(e) => onChange(e.target.value === "" ? 0 : Number(e.target.value))} {...props} />;

/** A phone number keeps digits, dashes and one leading +. */
const cleanPhone = (value) => String(value ?? "").replace(/[^\d+-]/g, "").replace(/(?!^)\+/g, "").slice(0, 20);

/** A code suggested from the name: "Reddy Anna" → "reddy-anna". */
const codeFrom = (name) => String(name ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 31);

/** What is wrong with the Panel API value, or null. The server takes the origin only. */
const apiUrlProblem = (value) => {
  let url;
  try {
    url = new URL(String(value));
  } catch {
    return "Give a URL such as https://api.client.com";
  }
  if (!["http:", "https:"].includes(url.protocol)) return "Start with https:// (or http:// on a private network).";
  if (url.pathname !== "/" || url.search || url.hash) return `Origin only: ${url.origin} (put the path in API path). The player site's address is not the API.`;
  return null;
};

const sameUrl = (a, b) => String(a ?? "").replace(/\/+$/, "").toLowerCase() === String(b ?? "").replace(/\/+$/, "").toLowerCase();

// What happens when an invoice is still unpaid after the grace days.
const OVERDUE = [
  { value: "admin_locked", label: "Admin panel off", help: "Players carry on; the client's admins can't sign in." },
  { value: "suspended", label: "Admin and player panels off", help: "Both are closed. Bets already placed still settle." },
  { value: "none", label: "Do nothing", help: "Only the overdue invoice shows here." },
];

/** Add a client, or edit one (`client`). On create, shows the key once. `product` presets a new one. */
export function ClientDialog({ open, onOpenChange, client, onCreated, product = "games" }) {
  const [form, setForm] = useState(BLANK);
  const [deal, setDeal] = useState(BLANK_DEAL);
  const [tried, setTried] = useState(false);
  const { data: billing } = useBillingSettings();
  const { data: clients } = useClients();
  const std = billing?.settings;
  useEffect(() => {
    if (!open) return;
    // A new client starts on the standard invoicing terms.
    const plan = std ? { ...BLANK.plan, cycle: std.cycle, due_days: std.due_days, grace_days: std.grace_days, overdue_action: std.overdue_action } : BLANK.plan;
    const blank = { ...BLANK, product, api_base: "/api/v1", plan };
    setForm(client ? { ...blank, ...client, api_base: client.api_base || "/api/v1", domains: { ...BLANK.domains, ...client.domains }, sites: (client.sites ?? []).map((x) => ({ key: x.key, name: x.name, domain: x.domain })), contact: { ...BLANK.contact, ...client.contact }, contract: { ...BLANK.contract, ...Object.fromEntries(Object.entries(client.contract ?? {}).map(([k, v]) => [k, v ?? ""])) }, plan: { ...BLANK.plan, ...client.plan } } : blank);
    setDeal(BLANK_DEAL);
    setTried(false);
  }, [open, client, product, std]);
  const set = (path, value) =>
    setForm((f) => {
      const [group, key] = path.split(".");
      return key ? { ...f, [group]: { ...f[group], [key]: value } } : { ...f, [group]: value };
    });

  const save = useAction(
    () => {
      const plan = { cycle: form.plan.cycle, due_days: form.plan.due_days, grace_days: form.plan.grace_days, overdue_action: form.plan.overdue_action };
      const body = { name: form.name, model: form.model, product: form.product, api_url: form.api_url, api_base: form.api_base, domains: form.domains, sites: cleanSites(form.sites), contact: form.contact, contract: form.contract, plan, notes: form.notes, tags: form.tags };
      return client ? api.patch(`clients/${client.id}`, body) : api.post("clients", { ...body, code: form.code, term: deal });
    },
    {
      invalidate: ["clients", "client", "billing-summary", "client-terms"],
      success: () => (client ? "Client saved." : "Client added."),
    },
  );

  const apiProblem = client ? null : apiUrlProblem(form.api_url);
  // One backend holds one PLATFORM_CLIENT_CODE and key, so it can be only one client.
  const sharedWith = client ? null : (clients ?? []).find((c) => sameUrl(c.api_url, form.api_url) && sameUrl(c.api_base || "/api/v1", form.api_base || "/api/v1"));

  const submit = async (event) => {
    event.preventDefault();
    setTried(true);
    if (apiProblem || sharedWith) return;
    const r = await save.mutateAsync().catch(() => null);
    if (!r) return;
    onOpenChange(false);
    if (!client) onCreated?.(r.data);
  };

  const white = form.model === "white_label";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-4xl overflow-y-auto p-4 sm:p-6 [&>*]:min-w-0">
        <DialogHeader>
          <DialogTitle>{client ? `Edit ${client.name}` : `Add a ${form.product === "matka" ? "matka" : "games"} panel`}</DialogTitle>
          <DialogDescription>{client ? "The code and key are fixed here; rotate the key from the client's page. Change the deal from the client's Billing tab." : "Each client is one panel (backend, player site and admin panel). Add as many games and matka panels as you sell."}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="min-w-0 space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Name">
              <Input value={form.name} onChange={(e) => set("name", e.target.value)} onBlur={() => !client && !form.code && set("code", codeFrom(form.name))} required />
            </Field>
            <Field label="Code" hint="Lowercase, digits, dashes. Becomes the panel's PLATFORM_CLIENT_CODE.">
              <Input value={form.code} onChange={(e) => set("code", e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""))} disabled={Boolean(client)} pattern="[a-z0-9][a-z0-9\-]{1,30}" placeholder={codeFrom(form.name) || "e.g. reddy-anna"} required />
            </Field>
            <Field label="Business model">
              <Select value={form.model} onValueChange={(v) => set("model", v)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="white_label">White label (we run it, revenue share)</SelectItem>
                  <SelectItem value="sold">Sold (client owns it; hosting fee optional)</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Product" hint={client ? "Fixed once the client is registered." : "Which panel the client runs."}>
              <Select value={form.product} onValueChange={(v) => set("product", v)} disabled={Boolean(client)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="games">Games panel (casino games, sports, fantasy)</SelectItem>
                  <SelectItem value="matka">Matka panel (Delhi Matka markets)</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field label="Panel API" hint="The backend's origin, no path, e.g. https://api.client.com" error={form.api_url !== "https://" || tried ? apiProblem ?? (sharedWith && `${sharedWith.name} already uses this backend. One backend holds one key: edit that client, or give this panel its own backend first.`) : null}>
              <Input value={form.api_url} onChange={(e) => set("api_url", e.target.value.trim())} aria-invalid={Boolean(apiProblem || sharedWith)} required />
            </Field>
            <Field label="API path" hint="/api/v1 normally; another when it is served under a path (e.g. /matka-api/v1)">
              <Input value={form.api_base} onChange={(e) => set("api_base", e.target.value)} placeholder="/api/v1" />
            </Field>
            <Field label="Player site" hint={form.sites.length ? "Optional for a multi-panel client: its sites are listed below." : undefined}>
              <Input value={form.domains.player} onChange={(e) => set("domains.player", e.target.value)} placeholder="https://client.com" />
            </Field>
            <Field label="Admin site">
              <Input value={form.domains.admin} onChange={(e) => set("domains.admin", e.target.value)} placeholder="https://admin.client.com" />
            </Field>
          </div>

          <fieldset className="min-w-0 space-y-3 rounded-xl border p-3 sm:p-4">
            <legend className="px-1 text-sm font-semibold">Player sites (multi-panel)</legend>
            <p className="text-xs text-muted-foreground">Only when this one backend and admin panel serve several player sites. Use the same keys and domains as the panel's SITES; leave empty for a single site.</p>
            <SitesEditor value={form.sites} onChange={(sites) => set("sites", sites)} />
          </fieldset>

          <fieldset className="min-w-0 space-y-3 rounded-xl border p-3 sm:p-4">
            <legend className="px-1 text-sm font-semibold">Contract</legend>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Stage" hint={form.contract.stage === "onboarding" && form.contract.live_on && form.contract.live_on <= new Date().toISOString().slice(0, 10) ? "Live on has passed: set Stage to Live?" : undefined}>
                <Select value={form.contract.stage} onValueChange={(v) => set("contract.stage", v)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(STAGES).map(([k, v]) => (
                      <SelectItem key={k} value={k}>
                        {v.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Provided on">
                <Input type="date" value={form.contract.provided_on} onChange={(e) => set("contract.provided_on", e.target.value)} />
              </Field>
              <Field label="Live on">
                <Input type="date" value={form.contract.live_on} onChange={(e) => set("contract.live_on", e.target.value)} />
              </Field>
              <Field label="Bill from" hint="Blank: from live, else provided">
                <Input type="date" value={form.contract.billing_from} onChange={(e) => set("contract.billing_from", e.target.value)} />
              </Field>
              <Field label="Ends on" hint="Blank: open-ended">
                <Input type="date" value={form.contract.ends_on} onChange={(e) => set("contract.ends_on", e.target.value)} />
              </Field>
              <Field label="Agreement ref" hint="Contract number or link">
                <Input value={form.contract.reference} onChange={(e) => set("contract.reference", e.target.value)} />
              </Field>
              <Field label="Account manager" hint="Who on our side looks after them">
                <Input value={form.contract.manager} onChange={(e) => set("contract.manager", e.target.value)} />
              </Field>
              <Field label="Setup fee (one-off)" hint="Record only; bill it as a one-off invoice">
                <NumberInput value={form.contract.setup_fee} onChange={(v) => set("contract.setup_fee", v)} min={0} />
              </Field>
              {!white && (
                <Field label="Sale price" hint="Record only">
                  <NumberInput value={form.contract.sale_price} onChange={(v) => set("contract.sale_price", v)} min={0} />
                </Field>
              )}
            </div>
          </fieldset>

          <fieldset className="min-w-0 space-y-3 rounded-xl border p-3 sm:p-4">
            <legend className="px-1 text-sm font-semibold">Deal & invoicing</legend>
            {client ? (
              <p className="text-sm">
                Deal now: <DealText deal={client.deal} /> <span className="text-muted-foreground">· change it from the Billing tab (from a day you choose).</span>
              </p>
            ) : (
              <>
                <DealFields value={deal} onChange={setDeal} sold={!white} />
                <p className="text-xs text-muted-foreground">Billing and this deal start on Bill from; if that is blank, on Live on, then Provided on, else today.</p>
              </>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-6">
              <Field className="lg:col-span-2" label="Invoiced">
                <Select value={form.plan.cycle} onValueChange={(v) => set("plan.cycle", v)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="weekly">Weekly (Mondays)</SelectItem>
                    <SelectItem value="monthly">Monthly (on the 1st)</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Field label="Due after (days)">
                <NumberInput value={form.plan.due_days} onChange={(v) => set("plan.due_days", v)} min={0} />
              </Field>
              <Field label="Grace (days)">
                <NumberInput value={form.plan.grace_days} onChange={(v) => set("plan.grace_days", v)} min={0} />
              </Field>
              <Field className="sm:col-span-2" label="If still unpaid after grace" hint={OVERDUE.find((o) => o.value === form.plan.overdue_action)?.help}>
                <Select value={form.plan.overdue_action} onValueChange={(v) => set("plan.overdue_action", v)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {OVERDUE.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
          </fieldset>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Field label="Contact name">
              <Input value={form.contact.name} onChange={(e) => set("contact.name", e.target.value)} />
            </Field>
            <Field label="Contact email">
              <Input type="email" value={form.contact.email} onChange={(e) => set("contact.email", e.target.value)} />
            </Field>
            <Field label="Contact phone">
              <Input type="tel" inputMode="tel" autoComplete="tel" value={form.contact.phone} onChange={(e) => set("contact.phone", cleanPhone(e.target.value))} pattern="\+?[0-9][0-9\-]{5,18}" title="Digits and dashes, with an optional + in front" placeholder="+91-98765-43210" />
            </Field>
          </div>
          <Field label="Notes">
            <Textarea rows={2} value={form.notes} onChange={(e) => set("notes", e.target.value)} />
          </Field>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" loading={save.isPending}>
              {client ? "Save" : "Add client"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Shows a client's new key and the .env lines, once. */
export function KeyDialog({ secret, onClose }) {
  const copy = async () => {
    await navigator.clipboard.writeText(secret.env);
    notifySuccess("Copied.");
  };
  return (
    <Dialog open={Boolean(secret)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="size-5 text-primary" /> The panel’s key
          </DialogTitle>
          <DialogDescription>Put these lines in the client panel’s backend .env and restart it. This is the only time the key is shown; anyone holding it can act as you on that one panel.</DialogDescription>
        </DialogHeader>
        <pre className="overflow-x-auto rounded-lg border bg-secondary/50 p-4 text-xs leading-relaxed">{secret?.env}</pre>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={copy}>
            <Copy /> Copy
          </Button>
          <Button onClick={onClose}>Done</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

const LEVEL_OPTIONS = [
  { level: "active", icon: Power, tone: "border-success/50 bg-success/10" },
  { level: "admin_locked", icon: Lock, tone: "border-warning/50 bg-warning/10" },
  { level: "suspended", icon: ShieldOff, tone: "border-destructive/50 bg-destructive/10" },
];

/**
 * The provider's switch for one client (`clients` has one entry) or many.
 * Calls `onDone(result)` after it ran.
 */
export function StateDialog({ open, onOpenChange, clients = [], initial = "admin_locked", onDone }) {
  const [level, setLevel] = useState(initial);
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (open) {
      setLevel(initial);
      setReason("");
      setMessage("");
    }
  }, [open, initial]);

  const one = clients.length === 1;
  const run = useAction(
    () => (one ? api.put(`clients/${clients[0].id}/state`, { level, reason, message }) : api.post("bulk/state", { clients: clients.map((c) => c.id), level, reason, message })),
    {
      invalidate: ["clients", "client", "overview", "billing-summary"],
      success: (r) => (one ? r.message : `${r.data.done} done${r.data.failed ? `, ${r.data.failed} failed` : ""}.`),
    },
  );

  const submit = async (event) => {
    event.preventDefault();
    const r = await run.mutateAsync().catch(() => null);
    if (r) {
      onOpenChange(false);
      onDone?.(r);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Panel access</DialogTitle>
          <DialogDescription>{one ? clients[0].name : `${clients.length} clients: ${clients.map((c) => c.name).join(", ")}`}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-2">
            {LEVEL_OPTIONS.map(({ level: key, icon: Icon, tone }) => (
              <button key={key} type="button" onClick={() => setLevel(key)} className={cn("flex items-start gap-3 rounded-xl border p-3 text-left transition-colors", level === key ? tone : "hover:bg-accent")}>
                <Icon className="mt-0.5 size-4 shrink-0" />
                <span>
                  <span className="block text-sm font-semibold">{LEVELS[key].label}</span>
                  <span className="block text-xs text-muted-foreground">{LEVELS[key].help}</span>
                </span>
              </button>
            ))}
          </div>
          {level !== "active" && (
            <>
              <Field label="Reason (kept in both logs)">
                <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Invoice INV-2026-00012 unpaid" required />
              </Field>
              <Field label={level === "suspended" ? "What players see" : "What the client's admins see"} hint="Leave empty for the standard wording.">
                <Input value={message} onChange={(e) => setMessage(e.target.value)} />
              </Field>
            </>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" variant={level === "suspended" ? "destructive" : level === "active" ? "success" : "default"} loading={run.isPending}>
              {level === "active" ? "Reopen" : level === "suspended" ? "Suspend now" : "Lock admins"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
