import { useState } from "react";
import { ShieldCheck } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";
import { Field } from "@/shared/page";
import { Button } from "@/ui/button";
import { Input } from "@/ui/input";

export default function LoginPage() {
  const qc = useQueryClient();
  const [form, setForm] = useState({ email: "", password: "" });
  // After the password, when two-step sign-in is on: the ticket and the code.
  const [ticket, setTicket] = useState(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (ticket) {
        const r = await api.post("auth/login/code", { ticket, code });
        qc.setQueryData(["me"], r.data);
        return;
      }
      const r = await api.post("auth/login", form);
      if (r.data.two_factor === "code") {
        setTicket(r.data.ticket);
        return;
      }
      qc.setQueryData(["me"], r.data);
    } catch (e) {
      // An expired ticket starts the sign-in again.
      if (e.data?.code === "TICKET_EXPIRED") {
        setTicket(null);
        setCode("");
      }
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center p-4">
      <form onSubmit={submit} className="surface-panel w-full max-w-sm space-y-5 p-7">
        <div className="space-y-2 text-center">
          <span className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-primary/15 text-primary">
            <ShieldCheck className="size-6" />
          </span>
          <h1 className="text-xl font-semibold">Control Panel</h1>
          <p className="text-sm text-muted-foreground">Every client panel, in one place.</p>
        </div>
        {ticket ? (
          <>
            <Field label="Code from your authenticator app" error={error} hint="Lost your phone? Enter one of your recovery codes instead.">
              <Input
                autoFocus
                inputMode="text"
                autoComplete="one-time-code"
                className="text-center font-mono text-lg tracking-[0.3em]"
                value={code}
                onChange={(e) => setCode(e.target.value.slice(0, 20))}
                placeholder="000000"
                required
              />
            </Field>
            <Button type="submit" className="w-full" loading={busy}>
              Verify
            </Button>
            <button type="button" className="w-full text-xs text-muted-foreground hover:text-foreground" onClick={() => (setTicket(null), setCode(""), setError(""))}>
              Use another account
            </button>
          </>
        ) : (
          <>
            <Field label="Email">
              <Input type="email" autoComplete="username" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
            </Field>
            <Field label="Password" error={error}>
              <Input type="password" autoComplete="current-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />
            </Field>
            <Button type="submit" className="w-full" loading={busy}>
              Sign in
            </Button>
          </>
        )}
      </form>
    </div>
  );
}
