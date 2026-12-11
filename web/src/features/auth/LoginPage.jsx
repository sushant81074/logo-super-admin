import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";
import { Field } from "@/shared/page";
import { BrandBadge } from "@/ui/brand";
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
    <div className="relative flex min-h-screen items-center justify-center overflow-hidden p-4">
      {/* a faint wall of our badge behind the card, darker towards the middle */}
      <div aria-hidden className="brand-wall absolute inset-0 opacity-[0.07]" />
      <div aria-hidden className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,rgba(14,18,21,0.92)_0%,rgba(14,18,21,0.55)_55%,rgba(14,18,21,0.2)_100%)]" />
      <form onSubmit={submit} className="relative w-full max-w-[440px] space-y-5 rounded-[18px] border border-border/60 bg-card p-7 shadow-[0_24px_60px_-20px_rgba(0,0,0,0.8)] sm:p-8">
        <div className="space-y-3 text-center">
          <BrandBadge className="mx-auto h-24 w-24" />
          <div>
            <h1 className="text-[22px] font-bold tracking-[-0.02em]">Super admin panel</h1>
            <p className="mt-1 text-[15px] text-muted-foreground">The control panel for every client panel.</p>
          </div>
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
            <Button type="submit" size="lg" className="w-full" loading={busy}>
              Sign in
            </Button>
          </>
        )}
      </form>
    </div>
  );
}
