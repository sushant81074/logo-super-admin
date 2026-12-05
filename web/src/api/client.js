import { at } from "@/lib/base";
import { queryClient } from "@/lib/query-client";

// The control panel's API (same origin; the sign-in is an httpOnly cookie).
// Every change carries `x-sa`, which the server requires (no other site can send it).
export class ApiError extends Error {
  constructor(message, status, data) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

const request = async (method, url, { body, query } = {}) => {
  const qs = query ? `?${new URLSearchParams(Object.entries(query).filter(([, v]) => v !== undefined && v !== null && v !== ""))}` : "";
  let res;
  try {
    res = await fetch(at(`api/${url}${qs}`), {
      method,
      credentials: "same-origin",
      headers: { "content-type": "application/json", "x-sa": "1" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("Can't reach the control panel. Check the connection.", 0);
  }
  const data = await res.json().catch(() => null);
  if (res.status === 401 && url !== "auth/login") {
    queryClient.setQueryData(["me"], null);
    throw new ApiError(data?.message ?? "Please sign in.", 401, data);
  }
  if (!res.ok || data?.status === false) throw new ApiError(data?.message ?? `Request failed (${res.status})`, res.status, data);
  return data;
};

export const api = {
  get: (url, query) => request("GET", url, { query }),
  post: (url, body = {}) => request("POST", url, { body }),
  put: (url, body = {}) => request("PUT", url, { body }),
  patch: (url, body = {}) => request("PATCH", url, { body }),
  delete: (url) => request("DELETE", url, {}),
};
