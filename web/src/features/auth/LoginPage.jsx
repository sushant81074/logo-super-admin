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
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const r = await api.post("auth/login", form);
      qc.setQueryData(["me"], r.data);
    } catch (e) {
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
        <Field label="Email">
          <Input type="email" autoComplete="username" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
        </Field>
        <Field label="Password" error={error}>
          <Input type="password" autoComplete="current-password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />
        </Field>
        <Button type="submit" className="w-full" loading={busy}>
          Sign in
        </Button>
      </form>
    </div>
  );
}
