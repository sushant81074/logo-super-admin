const http = require("http");
const mongoose = require("mongoose");

const config = require("./config");
const { createApp } = require("./app");
const { startAlerts } = require("./alerts");
const { startPlayerSync } = require("./players");
const { backfillPeriods, startClock, startEnforcer } = require("./billing.service");
const { Client } = require("./models");
const panel = require("./panel");

const problems = () => {
  const out = [];
  if (!config.mongoUrl) out.push("MONGO_URL is not set.");
  if (!config.masterKey || config.masterKey.length < 32) out.push("MASTER_KEY must be at least 32 random characters.");
  return out;
};

const start = async () => {
  const found = problems();
  if (found.length) {
    console.error(`Refusing to start:\n - ${found.join("\n - ")}`);
    process.exit(1);
  }
  await mongoose.connect(config.mongoUrl);
  const server = http.createServer(createApp());
  server.listen(config.port, () => console.log(`Control panel on http://localhost:${config.port}`));

  await backfillPeriods().catch((e) => console.error("Billing: old invoices not updated:", e.message));
  startEnforcer();
  startClock();
  startAlerts();
  startPlayerSync();
  // Every panel's health every 2 minutes, so the client list stays current.
  const sweep = async () => panel.forEachClient(await Client.find({ archived: false }), (c) => panel.check(c)).catch((e) => console.error("Health sweep failed:", e.message));
  setInterval(sweep, 2 * 60 * 1000).unref();
  setTimeout(sweep, 5000).unref();

  const shutdown = () => server.close(() => mongoose.disconnect().finally(() => process.exit(0)));
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
};

process.on("unhandledRejection", (reason) => console.error("Unhandled rejection:", reason?.message ?? reason));

if (require.main === module) start();

module.exports = { start };
