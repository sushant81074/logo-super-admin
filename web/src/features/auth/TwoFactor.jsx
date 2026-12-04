import { useState } from "react";
import { Copy, KeyRound, LogOut, ShieldCheck, Smartphone } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";
import { useMe } from "@/api/hooks";
import { Field, PageHeader, Panel } from "@/shared/page";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Input } from "@/ui/input";

const codeInput = (value, onChange, props = {}) => (
  <Input
    inputMode="numeric"
    autoComplete="one-time-code"
    className="text-center font-mono text-lg tracking-[0.4em]"
    value={value}
    onChange={(e) => onChange(e.target.value.replace(/[^\d]/g, "").slice(0, 6))}
    placeholder="000000"
    required
    {...props}
  />
);

/** The recovery codes, shown once. */
function RecoveryCodes({ codes, onDone }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Keep these somewhere safe, away from your phone. Each one signs you in once if you lose the phone. They won’t be shown again.
      </p>
      <div className="grid grid-cols-2 gap-2 rounded-xl border bg-muted/30 p-4 font-mono text-sm">
        {codes.map((c) => (
          <span key={c}>{c}</span>
        ))}
      </div>
      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={async () => {
            await navigator.clipboard?.writeText(codes.join("\n")).catch(() => {});
            setCopied(true);
          }}
        >
          <Copy /> {copied ? "Copied" : "Copy"}
        </Button>
        <Button type="button" className="ml-auto" onClick={onDone}>
          I’ve saved them
        </Button>
      </div>
    </div>
  );
}

/** Scan, confirm with a code, save the recovery codes. */
function Enrol({ onDone }) {
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const start = async () => {
    setBusy(true);
    setError("");
    try {
      setSetup((await api.post("auth/2fa/setup")).data);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (codes) return <RecoveryCodes codes={codes} onDone={onDone} />;
  if (!setup) {
    return (
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          You’ll need an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, Authy, 1Password…). Each sign-in then asks for the 6-digit code it shows.
        </p>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button onClick={start} loading={busy}>
          <Smartphone /> Set it up
        </Button>
      </div>
    );
  }
  return (
    <form
      className="space-y-5"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          setCodes((await api.post("auth/2fa/enable", { code })).data.recovery_codes);
        } catch (err) {
          setError(err.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
        <img src={setup.qr} alt="QR code for your authenticator app" className="size-44 rounded-xl bg-white p-2" />
        <div className="space-y-2 text-sm">
          <p>1. In the app, add an account and scan this code.</p>
          <p className="text-muted-foreground">Can’t scan? Type this key instead:</p>
          <p className="break-all rounded-lg border bg-muted/30 px-3 py-2 font-mono text-xs">{setup.secret.match(/.{1,4}/g).join(" ")}</p>
          <p>2. Enter the 6-digit code it shows.</p>
        </div>
      </div>
      <Field label="Code from the app" error={error}>
        {codeInput(code, setCode, { autoFocus: true })}
      </Field>
      <Button type="submit" className="w-full" loading={busy} disabled={code.length !== 6}>
        Turn on two-step sign-in
      </Button>
    </form>
  );
}

/** Shown instead of the app when the person's role needs two-step sign-in and it isn't set up. */
export function TwoFactorRequired() {
  const qc = useQueryClient();
  const { data: me } = useMe();
  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <div className="surface-panel w-full max-w-lg space-y-5 p-7">
        <div className="space-y-2">
          <span className="flex size-12 items-center justify-center rounded-2xl bg-primary/15 text-primary">
            <ShieldCheck className="size-6" />
          </span>
          <h1 className="text-xl font-semibold">Set up two-step sign-in</h1>
          <p className="text-sm text-muted-foreground">
            Your role ({me?.user?.role}) can lock and suspend clients’ panels, so it needs a code from your phone as well as your password.
          </p>
        </div>
        <Enrol onDone={() => qc.invalidateQueries({ queryKey: ["me"] })} />
        <button
          type="button"
          className="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
          onClick={async () => {
            await api.post("auth/logout").catch(() => {});
            qc.setQueryData(["me"], null);
          }}
        >
          <LogOut className="size-3.5" /> Sign out
        </button>
      </div>
    </div>
  );
}

/** Your own two-step sign-in: status, new recovery codes, turning it off where the role allows. */
export default function SecurityPage() {
  const qc = useQueryClient();
  const { data: me } = useMe();
  const tf = me?.two_factor ?? {};
  const [mode, setMode] = useState(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [codes, setCodes] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ["me"] });

  const run = async (fn) => {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader title="Sign-in security" description="Two-step sign-in asks for a code from your phone after your password." />
      <Panel
        title={
          <span className="flex items-center gap-2">
            Two-step sign-in <Badge variant={tf.enabled ? "success" : "outline"}>{tf.enabled ? "On" : "Off"}</Badge>
            {tf.required && <Badge variant="secondary">Required for {me?.user?.role}</Badge>}
          </span>
        }
      >
        <div className="max-w-lg space-y-4">
          {!tf.enabled && <Enrol onDone={refresh} />}
          {tf.enabled && codes && <RecoveryCodes codes={codes} onDone={() => (setCodes(null), setMode(null), refresh())} />}
          {tf.enabled && !codes && (
            <>
              <p className="text-sm text-muted-foreground">
                <KeyRound className="mr-1 inline size-4" />
                {tf.recovery_codes_left ?? 0} recovery code{tf.recovery_codes_left === 1 ? "" : "s"} left.
              </p>
              {mode === null && (
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" onClick={() => setMode("codes")}>
                    New recovery codes
                  </Button>
                  {!tf.required && (
                    <Button variant="ghost" onClick={() => setMode("off")}>
                      Turn off
                    </Button>
                  )}
                </div>
              )}
              {mode === "codes" && (
                <form className="space-y-3" onSubmit={(e) => (e.preventDefault(), run(async () => setCodes((await api.post("auth/2fa/recovery-codes", { code })).data.recovery_codes)))}>
                  <Field label="Current code from the app" error={error} hint="The old recovery codes stop working.">
                    {codeInput(code, setCode, { autoFocus: true })}
                  </Field>
                  <div className="flex gap-2">
                    <Button type="submit" loading={busy}>
                      Make new codes
                    </Button>
                    <Button type="button" variant="ghost" onClick={() => setMode(null)}>
                      Cancel
                    </Button>
                  </div>
                </form>
              )}
              {mode === "off" && (
                <form
                  className="space-y-3"
                  onSubmit={(e) => (e.preventDefault(), run(async () => (await api.post("auth/2fa/disable", { password, code }), setMode(null), refresh())))}
                >
                  <Field label="Password">
                    <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
                  </Field>
                  <Field label="Current code from the app" error={error}>
                    {codeInput(code, setCode)}
                  </Field>
                  <div className="flex gap-2">
                    <Button type="submit" variant="destructive" loading={busy}>
                      Turn off
                    </Button>
                    <Button type="button" variant="ghost" onClick={() => setMode(null)}>
                      Cancel
                    </Button>
                  </div>
                </form>
              )}
            </>
          )}
        </div>
      </Panel>
    </div>
  );
}
