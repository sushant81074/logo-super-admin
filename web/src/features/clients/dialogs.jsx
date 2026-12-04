import { useEffect, useState } from "react";
import { Copy, KeyRound, Lock, Power, ShieldOff } from "lucide-react";

import { api } from "@/api/client";
import { useAction } from "@/api/hooks";
import { LEVELS } from "@/lib/levels";
import { notifySuccess } from "@/lib/notify";
import { cn } from "@/lib/utils";
import { Field } from "@/shared/page";
import { Button } from "@/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/ui/dialog";
import { Input } from "@/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/select";
import { Textarea } from "@/ui/textarea";

const BLANK = {
  code: "",
  name: "",
  model: "white_label",
  product: "games",
  api_url: "https://",
  domains: { player: "", admin: "" },
  contact: { name: "", email: "", phone: "" },
  plan: { currency: "INR", share_basis: "ggr", share_percent: 20, monthly_fee: 0, minimum: 0, due_days: 7, grace_days: 3, overdue_action: "admin_locked" },
  notes: "",
  tags: [],
};

const NumberInput = ({ value, onChange, ...props }) => <Input type="number" inputMode="decimal" value={value ?? ""} onChange={(e) => onChange(e.target.value === "" ? 0 : Number(e.target.value))} {...props} />;

/** Add a client, or edit one (`client`). On create, shows the key once. */
export function ClientDialog({ open, onOpenChange, client, onCreated }) {
  const [form, setForm] = useState(BLANK);
  useEffect(() => {
    if (!open) return;
    setForm(client ? { ...BLANK, ...client, domains: { ...BLANK.domains, ...client.domains }, contact: { ...BLANK.contact, ...client.contact }, plan: { ...BLANK.plan, ...client.plan } } : BLANK);
  }, [open, client]);
  const set = (path, value) =>
    setForm((f) => {
      const [group, key] = path.split(".");
      return key ? { ...f, [group]: { ...f[group], [key]: value } } : { ...f, [group]: value };
    });

  const save = useAction(
    () => {
      const body = { name: form.name, model: form.model, product: form.product, api_url: form.api_url, domains: form.domains, contact: form.contact, plan: form.plan, notes: form.notes, tags: form.tags };
      return client ? api.patch(`clients/${client.id}`, body) : api.post("clients", { ...body, code: form.code });
    },
    {
      invalidate: ["clients", "client", "billing-summary"],
      success: () => (client ? "Client saved." : "Client added."),
    },
  );

  const submit = async (event) => {
    event.preventDefault();
    const r = await save.mutateAsync().catch(() => null);
    if (!r) return;
    onOpenChange(false);
    if (!client) onCreated?.(r.data);
  };

  const white = form.model === "white_label";
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{client ? `Edit ${client.name}` : "Add a client"}</DialogTitle>
          <DialogDescription>{client ? "The code and key are fixed here; rotate the key from the client's page." : "Each client is one panel (backend, player site and admin panel) on its own domain."}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name">
              <Input value={form.name} onChange={(e) => set("name", e.target.value)} required />
            </Field>
            <Field label="Code" hint="Lowercase, digits, dashes. Becomes the panel's PLATFORM_CLIENT_CODE.">
              <Input value={form.code} onChange={(e) => set("code", e.target.value.toLowerCase())} disabled={Boolean(client)} pattern="[a-z0-9][a-z0-9-]{1,30}" required />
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
            <Field label="Panel API" hint="Origin only, e.g. https://api.client.com">
              <Input value={form.api_url} onChange={(e) => set("api_url", e.target.value)} required />
            </Field>
            <Field label="Player site">
              <Input value={form.domains.player} onChange={(e) => set("domains.player", e.target.value)} placeholder="https://client.com" />
            </Field>
            <Field label="Admin site">
              <Input value={form.domains.admin} onChange={(e) => set("domains.admin", e.target.value)} placeholder="https://admin.client.com" />
            </Field>
          </div>

          <fieldset className="space-y-3 rounded-xl border p-4">
            <legend className="px-1 text-sm font-semibold">Plan & billing</legend>
            <div className="grid gap-4 sm:grid-cols-3">
              {white && (
                <>
                  <Field label="Revenue share %">
                    <NumberInput value={form.plan.share_percent} onChange={(v) => set("plan.share_percent", v)} min={0} max={100} step="0.1" />
                  </Field>
                  <Field label="Share of">
                    <Select value={form.plan.share_basis} onValueChange={(v) => set("plan.share_basis", v)}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ggr">GGR (before bonuses)</SelectItem>
                        <SelectItem value="ngr">NGR (after bonuses)</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                </>
              )}
              <Field label={white ? "Monthly platform fee" : "Monthly hosting / maintenance"}>
                <NumberInput value={form.plan.monthly_fee} onChange={(v) => set("plan.monthly_fee", v)} min={0} />
              </Field>
              <Field label="Monthly minimum">
                <NumberInput value={form.plan.minimum} onChange={(v) => set("plan.minimum", v)} min={0} />
              </Field>
              <Field label="Due after (days)">
                <NumberInput value={form.plan.due_days} onChange={(v) => set("plan.due_days", v)} min={0} />
              </Field>
              <Field label="Grace (days)">
                <NumberInput value={form.plan.grace_days} onChange={(v) => set("plan.grace_days", v)} min={0} />
              </Field>
            </div>
            <Field label="When an invoice is overdue (after due + grace)">
              <Select value={form.plan.overdue_action} onValueChange={(v) => set("plan.overdue_action", v)}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="admin_locked">Lock the client’s admins out (players carry on)</SelectItem>
                  <SelectItem value="suspended">Suspend the whole panel</SelectItem>
                  <SelectItem value="none">Do nothing automatically</SelectItem>
                </SelectContent>
              </Select>
            </Field>
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Contact name">
              <Input value={form.contact.name} onChange={(e) => set("contact.name", e.target.value)} />
            </Field>
            <Field label="Contact email">
              <Input type="email" value={form.contact.email} onChange={(e) => set("contact.email", e.target.value)} />
            </Field>
            <Field label="Contact phone">
              <Input value={form.contact.phone} onChange={(e) => set("contact.phone", e.target.value)} />
            </Field>
          </div>
          <Field label="Notes">
            <Textarea rows={2} value={form.notes} onChange={(e) => set("notes", e.target.value)} />
          </Field>
          <div className="flex justify-end gap-2">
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
  { level: "admin_locked", icon: Lock, tone: "border-primary/50 bg-primary/10" },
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
