import { at } from "@/lib/base";
import { beginHandshake, clearChannel, forgetChannel, openEnvelope, sealRequest, syncClock } from "@/lib/channel";
import { queryClient } from "@/lib/query-client";

// The control panel's API (same origin; the sign-in is an httpOnly cookie).
// Every change carries `x-sa`, which the server requires (no other site can send it).
//
// Signed-in requests and their replies are encrypted (lib/channel.js; the
// server side is server/src/channel.js): the body and query travel only inside
// the envelope, and every reply comes back as `{ enc }`. Signing in sets up
// the key (`client_key` out, `channel` back).
export class ApiError extends Error {
  constructor(message, status, data) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

const SIGN_IN = new Set(["auth/login", "auth/login/code"]);

const signedOut = (message = "Please sign in.", data) => {
  clearChannel();
  queryClient.setQueryData(["me"], null);
  return new ApiError(message, 401, data);
};

const request = async (method, url, { body, query } = {}, retried = {}) => {
  const params = Object.fromEntries(Object.entries(query ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== ""));
  const address = at(`api/${url}`);
  const headers = { "content-type": "application/json", "x-sa": "1" };
  let payload = body;
  let search = "";
  let handshake = null;
  let sealed = null;
  if (SIGN_IN.has(url)) {
    handshake = await beginHandshake();
    payload = { ...body, client_key: handshake.clientKey };
  } else if (url === "auth/logout") {
    search = Object.keys(params).length ? `?${new URLSearchParams(params)}` : "";
  } else {
    // The path the server checks: from "/api/" on (the panel may be served under /control/).
    const pathname = new URL(address, window.location.origin).pathname;
    sealed = await sealRequest({ method, path: pathname.slice(pathname.indexOf("/api/")), body: body ?? null, query: params });
    if (!sealed) throw signedOut();
    if (method === "GET" || method === "DELETE") {
      headers["x-enc"] = sealed.envelope;
      payload = undefined;
    } else payload = { enc: sealed.envelope };
  }

  let res;
  try {
    res = await fetch(`${address}${search}`, {
      method,
      credentials: "same-origin",
      headers,
      body: payload === undefined ? undefined : JSON.stringify(payload),
    });
  } catch {
    throw new ApiError("Can't reach the control panel. Check the connection.", 0);
  }
  let data = await res.json().catch(() => null);
  if (sealed && data?.enc) {
    try {
      data = await openEnvelope(data.enc, sealed.nonce);
    } catch {
      throw signedOut("Your sign-in is out of date. Please sign in again.");
    }
  }
  if (handshake && res.ok && data?.channel) await handshake.finish(data.channel);
  if (url === "auth/logout") clearChannel();

  if (data?.code === "BAD_ENVELOPE" && sealed) {
    // This computer's clock is off: correct it and try once more.
    if (data.server_time && !retried.clock) {
      syncClock(data.server_time);
      return request(method, url, { body, query }, { ...retried, clock: true });
    }
    // The key in memory is out of date (a sign-in in another tab): read the stored one and try again.
    if (!retried.channel) {
      forgetChannel();
      return request(method, url, { body, query }, { ...retried, channel: true });
    }
    throw signedOut("Your sign-in is out of date. Please sign in again.", data);
  }
  if (res.status === 401 && !SIGN_IN.has(url)) throw signedOut(data?.message ?? "Please sign in.", data);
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
