import { useCallback, useEffect, useRef, useState } from "react";
import { io } from "socket.io-client";

import { api } from "@/api/client";

// The live console's connection to the central sportsbook, as the provider.
// Sessions last 10 minutes; a fresh one is fetched (and the socket reconnected)
// a minute before each runs out.

const RENEW_BEFORE_MS = 60_000;

export function useSportsConsole(enabled) {
  const [state, setState] = useState({ status: "idle", error: null });
  const socketRef = useRef(null);
  const listeners = useRef(new Set());

  useEffect(() => {
    if (!enabled) return undefined;
    let timer;
    let stopped = false;
    const connect = async () => {
      setState((s) => ({ ...s, status: s.status === "ready" ? "ready" : "connecting" }));
      let session;
      try {
        session = (await api.post("sports/session")).data;
      } catch (error) {
        if (!stopped) setState({ status: "error", error: error.message });
        return;
      }
      if (stopped) return;
      const socket = io(`${session.url}${session.namespace}`, { path: session.path, auth: { token: session.token }, transports: ["websocket"], reconnection: false });
      socket.on("connect", () => setState({ status: "ready", error: null }));
      socket.on("connect_error", (error) => setState({ status: "error", error: `Can't connect to the sportsbook (${error.message}).` }));
      socket.onAny((event, payload) => listeners.current.forEach((fn) => fn(event, payload)));
      const previous = socketRef.current;
      socketRef.current = socket;
      previous?.disconnect();
      timer = setTimeout(connect, Math.max(30_000, session.expires_in * 1000 - RENEW_BEFORE_MS));
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      socketRef.current?.disconnect();
      socketRef.current = null;
    };
  }, [enabled]);

  /** Sends an event; resolves with its reply, or throws with the sportsbook's message. */
  const request = useCallback(async (event, payload = {}) => {
    const socket = socketRef.current;
    if (!socket?.connected) throw new Error("Not connected to the sportsbook.");
    const reply = await socket.timeout(15000).emitWithAck(event, payload);
    if (!reply?.ok) throw new Error(reply?.message ?? "The sportsbook refused that.");
    return reply;
  }, []);

  /** Calls `fn(event, payload)` for every push from the sportsbook; returns the unsubscribe. */
  const subscribe = useCallback((fn) => {
    listeners.current.add(fn);
    return () => listeners.current.delete(fn);
  }, []);

  return { ...state, request, subscribe };
}
