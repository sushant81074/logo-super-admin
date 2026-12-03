export const formatDate = (value) => (value ? new Date(value).toLocaleDateString("en-IN") : "—");

export const formatDateTime = (value) =>
  value ? new Date(Number.isFinite(Number(value)) && String(value).length >= 12 ? Number(value) : value).toLocaleString("en-IN") : "—";

export const formatTime = (value) => (value ? new Date(Number(value) || value).toLocaleTimeString("en-IN") : "—");

export const formatNumber = (value, digits = 2) => Number(value ?? 0).toLocaleString("en-IN", { maximumFractionDigits: digits });

export const truncate = (value, limit = 6) => (value && value.length > limit ? `${value.substring(0, limit)}...` : value);

// YYYY-MM-DD for <input type="date"> and API date filters.
export const isoDay = (date) => {
  const d = new Date(date);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

export const daysAgo = (days) => {
  const d = new Date();
  d.setDate(d.getDate() - days);
  return d;
};

// "mm:ss" until a timestamp (0 when past).
export const countdown = (until) => {
  const seconds = Math.max(0, Math.ceil((Number(until) - Date.now()) / 1000));
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
};
