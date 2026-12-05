import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";

// In development the control panel's API (and the client admin panel it
// serves at /panel-admin) are on the server (`npm run local` in ../server).
const api = process.env.CONTROL_API ?? "http://localhost:5070";

export default defineConfig({
  // "/" locally; "/control/" (or any path) when it is served under a path beside other apps.
  base: process.env.VITE_BASE ?? "/",
  plugins: [react()],
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "./src") } },
  server: { proxy: { "/api": api, "/panel-admin": api, "/panel-admin-matka": api } },
  build: { chunkSizeWarningLimit: 1600 },
});
