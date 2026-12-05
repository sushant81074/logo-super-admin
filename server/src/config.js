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
  // The matka admin panel in control mode (delhi-matka-admin: `npm run build:control`).
  matkaAdminDir: path.resolve(ROOT, process.env.MATKA_ADMIN_DIR ?? "../../delhi-matka/delhi-matka-admin/dist-control"),
  // Days in reports and billing months (should match the clients' REPORT_TIMEZONE).
  timezone: process.env.REPORT_TIMEZONE || "Asia/Kolkata",
  // The overdue-invoice job (auto lock / suspend when a client's plan says so).
  enforceBilling: process.env.ENFORCE_BILLING !== "false",
  // Sign-ins last this long from their latest use.
  sessionHours: Number(process.env.SESSION_HOURS) || 12,
  // Roles that must use two-step sign-in (an authenticator app code after the password).
  twoFactorRoles: (process.env.TWO_FACTOR_ROLES ?? "owner,admin,finance").split(",").map((r) => r.trim()).filter(Boolean),
  // Optional: only these addresses may reach the control panel at all (comma-separated IPs).
  allowedIps: (process.env.ALLOWED_IPS ?? "").split(",").map((ip) => ip.trim()).filter(Boolean),
  // The name shown in authenticator apps.
  issuer: process.env.TWO_FACTOR_ISSUER || "Control Panel",
  // The central sportsbook (updated-sportsbook): its provider API and key. SPORTSBOOK_PUBLIC_URL
  // is where browsers reach it for the live console (defaults to SPORTSBOOK_URL).
  sportsbook: {
    url: (process.env.SPORTSBOOK_URL || "").replace(/\/+$/, ""),
    publicUrl: (process.env.SPORTSBOOK_PUBLIC_URL || process.env.SPORTSBOOK_URL || "").replace(/\/+$/, ""),
    // The socket's path at that address when a proxy moves it (e.g. /sportsbook/socket.io behind nginx).
    publicPath: process.env.SPORTSBOOK_PUBLIC_PATH || "",
    providerKey: process.env.SPORTSBOOK_PROVIDER_KEY || "",
  },
  // Virtual cricket (odds-collector's /api/virtual): its address and the shared key every
  // call is signed with (the odds-collector's VIRTUAL_CONTROL_KEY).
  oddsCollector: {
    url: (process.env.ODDS_COLLECTOR_URL || "").replace(/\/+$/, ""),
    controlKey: process.env.ODDS_COLLECTOR_CONTROL_KEY || "",
  },
  // Alerts (src/alerts.js): where they are sent and when they are raised.
  alerts: {
    enabled: process.env.ALERTS !== "false",
    // Telegram: a bot's token (from @BotFather) and the chat (or group) id it posts to.
    telegramToken: process.env.ALERT_TELEGRAM_TOKEN || "",
    telegramChat: process.env.ALERT_TELEGRAM_CHAT || "",
    // Email: an SMTP URL (smtps://user:pass@host:465) and the addresses, comma-separated.
    smtpUrl: process.env.ALERT_SMTP_URL || "",
    emailFrom: process.env.ALERT_EMAIL_FROM || "",
    emailTo: (process.env.ALERT_EMAIL_TO ?? "").split(",").map((a) => a.trim()).filter(Boolean),
    // A panel unreachable for this many minutes.
    downMinutes: Number(process.env.ALERT_DOWN_MINUTES) || 5,
    // Withdrawals waiting, in rupees, per panel.
    pendingWithdrawals: Number(process.env.ALERT_PENDING_WITHDRAWALS) || 100000,
    // Server errors: at least this many in 15 minutes, and this share of requests.
    errorCount: Number(process.env.ALERT_ERROR_COUNT) || 20,
    errorRate: Number(process.env.ALERT_ERROR_RATE) || 0.05,
    // An open alert nobody has acknowledged is sent again after this many hours.
    repeatHours: Number(process.env.ALERT_REPEAT_HOURS) || 6,
  },
};
