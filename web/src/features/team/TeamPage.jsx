import { useState } from "react";
import { Plus } from "lucide-react";

import { api } from "@/api/client";
import { useAction, useMe, useUsers } from "@/api/hooks";
import { useConfirm } from "@/app/confirm";
import { formatDateTime } from "@/lib/format";
import { DataTable } from "@/shared/data-table";
import { Field, PageHeader, Panel } from "@/shared/page";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/ui/dialog";
import { Input } from "@/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/select";

const ROLE_HELP = {
  owner: "Everything, including the team, client keys and archiving.",
  admin: "Clients, panel access switch, billing, every client's admin tools, bulk actions.",
  finance: "Billing and payments, the panel access switch, reports. Reads client panels.",
  support: "Every client's admin tools and their admin accounts. No billing, no switch.",
  viewer: "Reads everything it is shown; changes nothing.",
};

export default function TeamPage() {
  const { data, isLoading } = useUsers();
  const { data: me } = useMe();
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({});
  const save = useAction(() => (editing === "new" ? api.post("users", form) : api.patch(`users/${editing.id}`, { name: form.name, role: form.role, ...(form.password ? { password: form.password } : {}) })), { invalidate: ["users"], success: "Saved." });
  const toggle = useAction((u) => api.patch(`users/${u.id}`, { disabled: !u.disabled }), { invalidate: ["users"], success: "Saved." });
  const resetTwoFactor = useAction((u) => api.patch(`users/${u.id}`, { reset_two_factor: true }), { invalidate: ["users"], success: "Two-step sign-in reset. They set it up again at their next sign-in." });
  const confirm = useConfirm();
  const open = (user) => {
    setEditing(user);
    setForm(user === "new" ? { name: "", email: "", role: "support", password: "" } : { name: user.name, role: user.role, password: "" });
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Team"
        description="Your people and what each role may do. Every action is in the activity log under their name, here and on the client's panel."
        actions={
          <Button onClick={() => open("new")}>
            <Plus /> Add person
          </Button>
        }
      />
      <div className="grid gap-3 md:grid-cols-5">
        {Object.entries(ROLE_HELP).map(([role, help]) => (
          <div key={role} className="surface-panel p-4">
            <p className="text-sm font-semibold capitalize">{role}</p>
            <p className="mt-1 text-xs text-muted-foreground">{help}</p>
          </div>
        ))}
      </div>
      <Panel bodyClassName="p-0 pb-2">
        <DataTable
          loading={isLoading}
          rows={data?.data ?? []}
          rowKey={(u) => u.id}
          columns={[
            { key: "name", header: "Name", cell: (u) => <span className="font-medium">{u.name}</span> },
            { key: "email", header: "Email" },
            { key: "role", header: "Role", cell: (u) => <Badge variant="secondary">{u.role}</Badge> },
            { key: "state", header: "State", cell: (u) => <Badge variant={u.disabled ? "destructive" : "success"}>{u.disabled ? "Disabled" : "Active"}</Badge> },
            {
              key: "2fa",
              header: "Two-step",
              cell: (u) =>
                u.two_factor?.enabled ? <Badge variant="success">On</Badge> : <Badge variant={u.two_factor?.required ? "destructive" : "outline"}>{u.two_factor?.required ? "Not set up" : "Off"}</Badge>,
            },
            { key: "last", header: "Last sign-in", cell: (u) => formatDateTime(u.last_login_at) },
            {
              key: "actions",
              header: "",
              className: "text-right",
              cell: (u) => (
                <div className="flex justify-end gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => open(u)}>
                    Edit
                  </Button>
                  {u.id !== me?.user?.id && u.two_factor?.enabled && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () =>
                        (await confirm({ title: `Reset ${u.name}’s two-step sign-in?`, description: "For a lost phone. They are signed out and set it up again at their next sign-in.", confirmLabel: "Reset" })) && resetTwoFactor.mutate(u)
                      }
                    >
                      Reset 2FA
                    </Button>
                  )}
                  {u.id !== me?.user?.id && (
                    <Button size="sm" variant="ghost" onClick={() => toggle.mutate(u)}>
                      {u.disabled ? "Enable" : "Disable"}
                    </Button>
                  )}
                </div>
              ),
            },
          ]}
        />
      </Panel>
      <Dialog open={Boolean(editing)} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editing === "new" ? "Add a person" : `Edit ${editing?.email}`}</DialogTitle>
            <DialogDescription>Passwords need 10+ characters.</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await save.mutateAsync().catch(() => null)) setEditing(null);
            }}
          >
            <Field label="Name">
              <Input value={form.name ?? ""} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
            </Field>
            {editing === "new" && (
              <Field label="Email">
                <Input type="email" value={form.email ?? ""} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
              </Field>
            )}
            <Field label="Role" hint={ROLE_HELP[form.role]}>
              <Select value={form.role} onValueChange={(role) => setForm({ ...form, role })}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.keys(ROLE_HELP).map((r) => (
                    <SelectItem key={r} value={r}>
                      {r}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label={editing === "new" ? "Password" : "New password (optional)"}>
              <Input type="text" autoComplete="new-password" minLength={10} value={form.password ?? ""} onChange={(e) => setForm({ ...form, password: e.target.value })} required={editing === "new"} />
            </Field>
            <div className="flex justify-end">
              <Button type="submit" loading={save.isPending}>
                Save
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
