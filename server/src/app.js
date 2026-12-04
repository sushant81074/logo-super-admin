require("express-async-errors");

const fs = require("fs");
const path = require("path");
const cookieParser = require("cookie-parser");
const express = require("express");
const helmet = require("helmet");
const rateLimit = require("express-rate-limit");

const config = require("./config");
const { requireUser } = require("./auth");

// Checked per request, not once at start: a build being redone (its folder emptied for
// a moment) must not leave the path falling through to this panel's own app until a restart.
const serveSpa = (app, urlPath, directory) => {
  const index = path.join(directory, "index.html");
  app.use(urlPath, express.static(directory, { index: "index.html" }));
  app.get(urlPath === "/" ? "*" : [urlPath, `${urlPath}/*`], (req, res, next) => (req.path.startsWith("/api/") || !fs.existsSync(index) ? next() : res.sendFile(index)));
};

const createApp = () => {
  const app = express();
  app.set("trust proxy", 1);
  app.get("/healthz", (req, res) => res.json({ ok: require("mongoose").connection.readyState === 1 }));
  // Optional allow-list: nobody else reaches the control panel at all.
  if (config.allowedIps.length) {
    app.use((req, res, next) => (config.allowedIps.includes(req.ip?.replace(/^::ffff:/, "")) ? next() : res.status(403).json({ status: false, message: "Not allowed from this address." })));
  }
  // The client admin panel (in an iframe here) loads its images from the client's panel through /api/clients/.../panel.
  app.use(helmet({ contentSecurityPolicy: false, frameguard: { action: "sameorigin" } }));
  app.use("/api/auth/login", rateLimit({ windowMs: 5 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false, message: { status: false, message: "Too many sign-in attempts. Wait 5 minutes." } }));
  // The raw body is forwarded as is to client panels (it is what their signature covers).
  app.use(express.json({ limit: "1mb", verify: (req, res, buf) => (req.rawBody = buf) }));
  app.use(cookieParser());

  app.use("/api", require("./routes/account"));
  // Everything below needs a sign-in.
  app.use("/api", requireUser);
  app.use("/api", require("./routes/clients").router);
  app.use("/api", require("./routes/bulk").router);
  app.use("/api", require("./routes/reports"));
  app.use("/api", require("./routes/billing"));
  app.use("/api", require("./routes/alerts"));
  app.use("/api", require("./routes/sports"));
  app.use("/api", require("./routes/players"));
  app.use("/api", require("./routes/matka"));
  app.use("/api", require("./routes/virtual"));
  app.use("/api", require("./routes/proxy"));
  app.use("/api", (req, res) => res.status(404).json({ status: false, message: "Not found." }));

  // Built front ends: the client admin panel (control mode), then this one.
  serveSpa(app, "/panel-admin", config.panelAdminDir);
  serveSpa(app, "/panel-admin-matka", config.matkaAdminDir);
  serveSpa(app, "/", config.webDir);

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.name === "ValidationError") return res.status(400).json({ status: false, message: Object.values(error.errors).map((e) => e.message).join(", ") });
    if (error.code === 11000) return res.status(400).json({ status: false, message: `That ${Object.keys(error.keyValue ?? {})[0] ?? "value"} is already used.` });
    if (error.type === "entity.parse.failed") return res.status(400).json({ status: false, message: "Bad JSON." });
    console.error(error);
    res.status(500).json({ status: false, message: "Something went wrong." });
  });
  return app;
};

module.exports = { createApp };
