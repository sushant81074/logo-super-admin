import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { api } from "@/api/client";
import { notifyError, notifySuccess } from "@/lib/notify";

// ---- The signed-in person ----

export const useMe = () =>
  useQuery({
    queryKey: ["me"],
    queryFn: () => api.get("auth/me").then((r) => r.data).catch((e) => (e.status === 401 ? null : Promise.reject(e))),
    staleTime: 60_000,
    retry: false,
  });

/** `can("billing.manage")` for the signed-in person. */
export const useCan = () => {
  const { data } = useMe();
  return (permission) => Boolean(data?.permissions?.includes(permission));
};

// ---- Reads ----

export const useClients = () => useQuery({ queryKey: ["clients"], queryFn: () => api.get("clients").then((r) => r.data), refetchInterval: 60_000 });
export const useClient = (id) => useQuery({ queryKey: ["client", id], queryFn: () => api.get(`clients/${id}`).then((r) => r.data), enabled: Boolean(id) });
export const useOverview = (from, to) => useQuery({ queryKey: ["overview", from, to], queryFn: () => api.get("reports/overview", { from, to }).then((r) => r.data), staleTime: 60_000 });
export const useClientReport = (id, from, to) => useQuery({ queryKey: ["client-report", id, from, to], queryFn: () => api.get(`clients/${id}/report`, { from, to }).then((r) => r.data), enabled: Boolean(id) });
export const useClientInfo = (id) => useQuery({ queryKey: ["client-info", id], queryFn: () => api.get(`clients/${id}/info`).then((r) => r.data), enabled: Boolean(id), retry: false });
export const useClientBrand = (id) => useQuery({ queryKey: ["client-brand", id], queryFn: () => api.get(`clients/${id}/brand`).then((r) => r.data), enabled: Boolean(id), retry: false });
export const useClientAdmins = (id) => useQuery({ queryKey: ["client-admins", id], queryFn: () => api.get(`clients/${id}/admins`).then((r) => r.data), enabled: Boolean(id), retry: false });
export const useClientLogs = (id) => useQuery({ queryKey: ["client-logs", id], queryFn: () => api.get(`clients/${id}/logs`).then((r) => r.data), enabled: Boolean(id) });
export const useBillingSummary = () => useQuery({ queryKey: ["billing-summary"], queryFn: () => api.get("billing/summary").then((r) => r.data) });
export const useInvoices = (query = {}) => useQuery({ queryKey: ["invoices", query], queryFn: () => api.get("invoices", query).then((r) => r.data) });
export const usePayments = (query = {}) => useQuery({ queryKey: ["payments", query], queryFn: () => api.get("payments", query).then((r) => r.data) });
export const useBillingSettings = () => useQuery({ queryKey: ["billing-settings"], queryFn: () => api.get("billing/settings").then((r) => r.data), staleTime: 60_000 });
export const useBillingRuns = () => useQuery({ queryKey: ["billing-runs"], queryFn: () => api.get("billing/runs").then((r) => r.data) });
export const useEarnings = (query = {}) => useQuery({ queryKey: ["earnings", query], queryFn: () => api.get("billing/earnings", query).then((r) => r.data) });
export const useInvoice = (id) => useQuery({ queryKey: ["invoice", id], queryFn: () => api.get(`invoices/${id}`).then((r) => r.data), enabled: Boolean(id) });
export const useClientTerms = (id) => useQuery({ queryKey: ["client-terms", id], queryFn: () => api.get(`clients/${id}/terms`).then((r) => r.data), enabled: Boolean(id) });
export const useClientShare = (id, from, to) => useQuery({ queryKey: ["client-share", id, from, to], queryFn: () => api.get(`clients/${id}/share`, { from, to }).then((r) => r.data), enabled: Boolean(id && from && to), retry: false });
export const useStatement = (id) => useQuery({ queryKey: ["statement", id], queryFn: () => api.get(`clients/${id}/statement`).then((r) => r.data), enabled: Boolean(id) });
export const useEnforcePreview = () => useQuery({ queryKey: ["enforce-preview"], queryFn: () => api.get("billing/enforce").then((r) => r.data) });
export const useGameMatrix = () => useQuery({ queryKey: ["game-matrix"], queryFn: () => api.get("bulk/game-switches").then((r) => r.data), staleTime: 30_000 });
export const useUsers = () => useQuery({ queryKey: ["users"], queryFn: () => api.get("users") });
// Alerts: refreshed every minute (the nav shows how many are open).
export const useAlerts = () => useQuery({ queryKey: ["alerts"], queryFn: () => api.get("alerts").then((r) => r.data), refetchInterval: 60_000 });
export const useAudit = (query = {}) => useQuery({ queryKey: ["audit", query], queryFn: () => api.get("audit", query).then((r) => r.data) });

// ---- Changes ----

/**
 * A mutation that toasts its outcome and refreshes `invalidate` (query key
 * prefixes) afterwards. `fn` gets the variables and returns the API promise.
 */
export const useAction = (fn, { invalidate = [], success } = {}) => {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (data, vars) => {
      const message = typeof success === "function" ? success(data, vars) : success ?? data?.message;
      notifySuccess(message);
      for (const key of invalidate) qc.invalidateQueries({ queryKey: [key] });
    },
    onError: (error) => notifyError(error.message),
  });
};
