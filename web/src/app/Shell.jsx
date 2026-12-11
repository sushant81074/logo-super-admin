import { useState } from "react";
import { Bell, ClipboardList, Dices, Gamepad2, LayoutDashboard, LogOut, Menu, MonitorPlay, ReceiptText, ShieldCheck, Trophy, UserRound, Users, Building2 } from "lucide-react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";
import { useAlerts, useCan, useMe } from "@/api/hooks";
import { cn } from "@/lib/utils";
import { BrandBadge, BrandLogo, BRAND } from "@/ui/brand";
import { Button } from "@/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/ui/sheet";

const NAV = [
  { to: "/", label: "Overview", icon: LayoutDashboard, end: true, need: "reports.read" },
  { to: "/clients", label: "Clients", icon: Building2, need: "clients.read" },
  { to: "/players", label: "Players", icon: UserRound, need: "panel.read" },
  { to: "/games", label: "Games across clients", icon: Gamepad2, need: "panel.read" },
  { to: "/matka", label: "Matka", icon: Dices, need: "panel.read" },
  { to: "/sports", label: "Sports & fantasy", icon: Trophy, need: "panel.read" },
  { to: "/virtual-cricket", label: "Virtual cricket", icon: MonitorPlay, need: "panel.read" },
  { to: "/alerts", label: "Alerts", icon: Bell, need: "clients.read", badge: "alerts" },
  { to: "/billing", label: "Billing & commission", icon: ReceiptText, need: "billing.read" },
  { to: "/team", label: "Team", icon: Users, need: "users.manage" },
  { to: "/audit", label: "Activity log", icon: ClipboardList, need: "audit.read" },
];

function Nav({ onNavigate }) {
  const can = useCan();
  const { data: alerts } = useAlerts();
  const open = alerts?.open ?? [];
  const critical = open.some((a) => a.severity === "critical");
  return (
    <div className="flex h-full flex-col">
      <Link to="/" onClick={onNavigate} className="flex h-[var(--shell-topbar-height)] items-center gap-3 border-b border-sidebar-border px-5" title={`${BRAND} control panel`}>
        <BrandLogo className="h-9" />
      </Link>
      <p className="px-6 pb-1 pt-4 text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground/70">Control panel</p>
      <nav className="flex-1 space-y-0.5 px-3 pb-3">
        {NAV.filter((item) => can(item.need)).map(({ to, label, icon: Icon, end, badge }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            onClick={onNavigate}
            className={({ isActive }) => cn("group flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold text-sidebar-foreground transition-colors hover:bg-accent hover:text-foreground", isActive && "bg-accent text-foreground [&_svg]:text-foreground")}
          >
            <Icon className="size-4" />
            {label}
            {badge === "alerts" && open.length > 0 && (
              <span className={cn("ml-auto rounded-full px-1.5 py-0.5 text-[11px] font-semibold leading-none", critical ? "bg-destructive text-destructive-foreground" : "bg-primary text-primary-foreground")}>{open.length}</span>
            )}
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
        <header className="sticky top-0 z-30 flex h-[var(--shell-topbar-height)] items-center gap-3 border-b border-sidebar-border bg-card/95 px-4 shadow-[0_4px_12px_-6px_rgba(0,0,0,0.5)] backdrop-blur-xl lg:px-8">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setOpen(true)} aria-label="Open navigation">
            <Menu className="size-5" />
          </Button>
          <Link to="/" className="lg:hidden" aria-label={BRAND}>
            <BrandBadge className="size-8" />
          </Link>
          <div className="ml-auto flex items-center gap-3">
            <div className="text-right leading-tight">
              <p className="text-sm font-semibold">{me?.user?.name}</p>
              <p className="text-[11px] uppercase tracking-wider text-muted-foreground">{me?.user?.role}</p>
            </div>
            <Button variant="ghost" size="sm" asChild>
              <Link to="/security" title="Sign-in security">
                <ShieldCheck /> {me?.two_factor?.enabled ? "2FA on" : "Set up 2FA"}
              </Link>
            </Button>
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
