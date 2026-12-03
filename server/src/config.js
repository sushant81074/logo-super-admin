const path = require("path");

require("dotenv").config();

const ROOT = path.resolve(__dirname, "..");

module.exports = {
  isProduction: process.env.NODE_ENV === "production",
  port: Number(process.env.PORT) || 5070,
  mongoUrl: process.env.MONGO_URL,
  // Encrypts every client's platform key at rest (AES-256-GCM). Losing it
  // means re-keying every client; changing it needs a re-encryption.
  masterKey: process.env.MASTER_KEY,
  // The super admin web app, and the client admin panel built in control
  // mode (updated-admin: `npm run build:control`), served when present.
  webDir: path.resolve(ROOT, process.env.WEB_DIR ?? "../web/dist"),
  panelAdminDir: path.resolve(ROOT, process.env.PANEL_ADMIN_DIR ?? "../../updated-admin/dist-control"),
  // Days in reports and billing months (should match the clients' REPORT_TIMEZONE).
  timezone: process.env.REPORT_TIMEZONE || "Asia/Kolkata",
  // The overdue-invoice job (auto lock / suspend when a client's plan says so).
  enforceBilling: process.env.ENFORCE_BILLING !== "false",
  // Sign-ins last this long from their latest use.
  sessionHours: Number(process.env.SESSION_HOURS) || 12,
};
