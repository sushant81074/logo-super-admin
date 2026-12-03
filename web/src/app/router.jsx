import { lazy, Suspense } from "react";
import { BrowserRouter, Navigate, Outlet, Route, Routes } from "react-router-dom";
import { Loader2 } from "lucide-react";

import { useMe } from "@/api/hooks";
import { Shell } from "@/app/Shell";

const LoginPage = lazy(() => import("@/features/auth/LoginPage"));
const OverviewPage = lazy(() => import("@/features/overview/OverviewPage"));
const ClientsPage = lazy(() => import("@/features/clients/ClientsPage"));
const ClientPage = lazy(() => import("@/features/clients/ClientPage"));
const PanelPage = lazy(() => import("@/features/clients/PanelPage"));
const GamesPage = lazy(() => import("@/features/games/GamesPage"));
const BillingPage = lazy(() => import("@/features/billing/BillingPage"));
const TeamPage = lazy(() => import("@/features/team/TeamPage"));
const AuditPage = lazy(() => import("@/features/audit/AuditPage"));

const Loading = () => (
  <div className="flex min-h-[50vh] items-center justify-center">
    <Loader2 className="size-6 animate-spinner text-primary" />
  </div>
);

function SignedIn() {
  const { data, isLoading } = useMe();
  if (isLoading) return <Loading />;
  return data ? <Outlet /> : <Navigate to="/login" replace />;
}

function SignedOut() {
  const { data, isLoading } = useMe();
  if (isLoading) return <Loading />;
  return data ? <Navigate to="/" replace /> : <Outlet />;
}

export function AppRouter() {
  return (
    <BrowserRouter>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route element={<SignedOut />}>
            <Route path="/login" element={<LoginPage />} />
          </Route>
          <Route element={<SignedIn />}>
            <Route element={<Shell />}>
              <Route index element={<OverviewPage />} />
              <Route path="/clients" element={<ClientsPage />} />
              <Route path="/clients/:id" element={<ClientPage />} />
              <Route path="/clients/:id/panel" element={<PanelPage />} />
              <Route path="/games" element={<GamesPage />} />
              <Route path="/billing" element={<BillingPage />} />
              <Route path="/team" element={<TeamPage />} />
              <Route path="/audit" element={<AuditPage />} />
            </Route>
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  );
}
