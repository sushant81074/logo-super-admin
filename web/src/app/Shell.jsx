import { useState } from "react";
import { ClipboardList, Gamepad2, LayoutDashboard, LogOut, Menu, ReceiptText, ShieldCheck, Users, Building2 } from "lucide-react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";
import { useCan, useMe } from "@/api/hooks";
import { cn } from "@/lib/utils";
import { Button } from "@/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/ui/sheet";

const NAV = [
  { to: "/", label: "Overview", icon: LayoutDashboard, end: true, need: "reports.read" },
  { to: "/clients", label: "Clients", icon: Building2, need: "clients.read" },
  { to: "/games", label: "Games across clients", icon: Gamepad2, need: "panel.read" },
  { to: "/billing", label: "Billing & commission", icon: ReceiptText, need: "billing.read" },
  { to: "/team", label: "Team", icon: Users, need: "users.manage" },
  { to: "/audit", label: "Activity log", icon: ClipboardList, need: "audit.read" },
];

function Nav({ onNavigate }) {
  const can = useCan();
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-[var(--shell-topbar-height)] items-center gap-2.5 border-b border-sidebar-border px-5">
        <span className="flex size-9 items-center justify-center rounded-xl bg-primary/15 text-primary">
          <ShieldCheck className="size-5" />
        </span>
        <div>
          <p className="font-display text-base font-semibold leading-tight">Control Panel</p>
          <p className="text-[11px] text-muted-foreground">All client panels</p>
        </div>
      </div>
      <nav className="flex-1 space-y-1 p-3">
        {NAV.filter((item) => can(item.need)).map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            onClick={onNavigate}
            className={({ isActive }) => cn("flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-sidebar-foreground transition-colors hover:bg-accent hover:text-foreground", isActive && "bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary")}
          >
            <Icon className="size-4" />
            {label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

export function Shell() {
  const [open, setOpen] = useState(false);
  const { data: me } = useMe();
  const qc = useQueryClient();
  const { pathname } = useLocation();
  // The client's own admin panel fills the page.
  const full = /^\/clients\/[^/]+\/panel/.test(pathname);
  const logout = async () => {
    await api.post("auth/logout").catch(() => {});
    qc.setQueryData(["me"], null);
  };
  return (
    <div className="min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[var(--shell-sidebar-width)] border-r border-sidebar-border bg-sidebar lg:block">
        <Nav />
      </aside>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" className="w-[var(--shell-sidebar-width)] p-0">
          <SheetTitle className="sr-only">Navigation</SheetTitle>
          <SheetDescription className="sr-only">Control panel sections</SheetDescription>
          <Nav onNavigate={() => setOpen(false)} />
        </SheetContent>
      </Sheet>
      <div className="flex min-h-screen flex-col lg:pl-[var(--shell-sidebar-width)]">
        <header className="sticky top-0 z-30 flex h-[var(--shell-topbar-height)] items-center gap-3 border-b bg-background/80 px-4 backdrop-blur-xl lg:px-8">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setOpen(true)} aria-label="Open navigation">
            <Menu className="size-5" />
          </Button>
          <div className="ml-auto flex items-center gap-3">
            <div className="text-right leading-tight">
              <p className="text-sm font-semibold">{me?.user?.name}</p>
              <p className="text-[11px] uppercase tracking-wider text-muted-foreground">{me?.user?.role}</p>
            </div>
            <Button variant="outline" size="sm" onClick={logout}>
              <LogOut /> Sign out
            </Button>
          </div>
        </header>
        <main className={cn("mx-auto w-full flex-1", full ? "p-0" : "max-w-[1600px] px-4 py-6 lg:px-8")}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
