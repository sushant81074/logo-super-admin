// Where the control panel is served: "/" locally, or a path such as "/control/" when it shares a
// host with other apps behind nginx (built with VITE_BASE=/control/; nginx strips the prefix).
export const BASE = import.meta.env.BASE_URL || "/";

/** An address on the control panel's own server: "api/…", "panel-admin/…". */
export const at = (path) => `${BASE}${String(path).replace(/^\/+/, "")}`;
