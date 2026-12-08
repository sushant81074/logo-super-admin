import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Outlet, Route, Routes } from "react-router-dom";
import { Loader2 } from "lucide-react";

import { BASE } from "@/lib/base";

import { useMe } from "@/api/hooks";
import { Shell } from "@/app/Shell";

const LoginPage = lazy(() => import("@/features/auth/LoginPage"));
const OverviewPage = lazy(() => import("@/features/overview/OverviewPage"));
const ClientsPage = lazy(() => import("@/features/clients/ClientsPage"));
const ClientPage = lazy(() => import("@/features/clients/ClientPage"));
const PanelPage = lazy(() => import("@/features/clients/PanelPage"));
const GamesPage = lazy(() => import("@/features/games/GamesPage"));
const BillingPage = lazy(() => import("@/features/billing/BillingPage"));
const InvoicePage = lazy(() => import("@/features/billing/InvoicePage"));
const TeamPage = lazy(() => import("@/features/team/TeamPage"));
const AuditPage = lazy(() => import("@/features/audit/AuditPage"));
const AlertsPage = lazy(() => import("@/features/alerts/AlertsPage"));
const SportsPage = lazy(() => import("@/features/sports/SportsPage"));
const PlayersPage = lazy(() => import("@/features/players/PlayersPage"));
const MatkaPage = lazy(() => import("@/features/matka/MatkaPage"));
const VirtualCricketPage = lazy(() => import("@/features/virtual/VirtualCricketPage"));
const SecurityPage = lazy(() => import("@/features/auth/TwoFactor"));
const TwoFactorRequired = lazy(() => import("@/features/auth/TwoFactor").then((m) => ({ default: m.TwoFactorRequired })));

const Loading = () => (
  <div className="flex min-h-[50vh] items-center justify-center">
    <Loader2 className="size-6 animate-spinner text-primary" />
  </div>
);

function SignedIn() {
  const { data, isLoading } = useMe();
  if (isLoading) return <Loading />;
  if (!data) return <Navigate to="/login" replace />;
  // A role that needs two-step sign-in sets it up before anything else.
  if (data.two_factor?.setup_required) return <TwoFactorRequired />;
  return <Outlet />;
}

function SignedOut() {
  const { data, isLoading } = useMe();
  if (isLoading) return <Loading />;
  return data ? <Navigate to="/" replace /> : <Outlet />;
}

export function AppRouter() {
  return (
    <BrowserRouter basename={BASE.replace(/\/+$/, "") || undefined}>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route element={<SignedOut />}>
            <Route path="/login" element={<LoginPage />} />
          </Route>
          <Route element={<SignedIn />}>
            {/* Outside the shell: it prints as the invoice alone. */}
            <Route path="/billing/invoices/:id" element={<InvoicePage />} />
            <Route element={<Shell />}>
              <Route index element={<OverviewPage />} />
              <Route path="/clients" element={<ClientsPage />} />
              <Route path="/clients/:id" element={<ClientPage />} />
              <Route path="/clients/:id/panel" element={<PanelPage />} />
              <Route path="/games" element={<GamesPage />} />
              <Route path="/billing" element={<BillingPage />} />
              <Route path="/team" element={<TeamPage />} />
              <Route path="/audit" element={<AuditPage />} />
              <Route path="/alerts" element={<AlertsPage />} />
              <Route path="/sports" element={<SportsPage />} />
              <Route path="/players" element={<PlayersPage />} />
              <Route path="/matka" element={<MatkaPage />} />
              <Route path="/virtual-cricket" element={<VirtualCricketPage />} />
              <Route path="/security" element={<SecurityPage />} />
            </Route>
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
