const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const DATA = path.join(ROOT, ".local-data");
const ACCOUNTS = path.join(ROOT, "LOCAL-ACCOUNTS.md");
const PORT = Number(process.env.PORT) || 5070;
const MONGO_PORT = Number(process.env.LOCAL_DB_PORT) || 27040;

// Local panels (updated-backend `npm run local`, one copy per port).
const DEMOS = [
  { code: "demo-one", name: "Demo One (white label)", model: "white_label", port: 5055, db: 27030, plan: { share_percent: 20, share_basis: "ggr", monthly_fee: 25000 } },
  { code: "demo-two", name: "Demo Two (sold)", model: "sold", port: 5056, db: 27031, plan: { monthly_fee: 15000, share_percent: 0 } },
  { code: "demo-three", name: "Demo Three (white label, NGR)", model: "white_label", port: 5057, db: 27032, plan: { share_percent: 15, share_basis: "ngr", monthly_fee: 0, minimum: 10000 } },
  // A matka panel (delhi-matka-api on 4100, its own database delhi_matka_demo).
  { code: "demo-matka", name: "Demo Matka (white label)", product: "matka", model: "white_label", port: 4100, db: "delhi_matka_demo", plan: { share_percent: 18, share_basis: "ggr", monthly_fee: 10000 } },
];

const start = async () => {
  if (process.argv.includes("--reset")) fs.rmSync(DATA, { recursive: true, force: true });
  fs.mkdirSync(path.join(DATA, "db"), { recursive: true });
  const keyFile = path.join(DATA, "master.key");
  if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, crypto.randomBytes(32).toString("base64url"), { mode: 0o600 });

  const { MongoMemoryServer } = require("mongodb-memory-server");
  const mongo = await MongoMemoryServer.create({ instance: { dbPath: path.join(DATA, "db"), storageEngine: "wiredTiger", port: MONGO_PORT } });
  Object.assign(process.env, { MONGO_URL: mongo.getUri("control"), MASTER_KEY: fs.readFileSync(keyFile, "utf8").trim(), PORT: String(PORT) });
  // The local sportsbook (launch config "sportsbook", port 4200) with its development provider key.
  process.env.SPORTSBOOK_URL ??= "http://localhost:4200";
  process.env.SPORTSBOOK_PROVIDER_KEY ??= "dev-only-sportsbook-provider-key-change-me";
  // The local odds-collector (launch config "odds-collector", port 4000): virtual cricket is
  // signed with its own VIRTUAL_CONTROL_KEY, read from its .env so the key lives in one place.
  process.env.ODDS_COLLECTOR_URL ??= "http://localhost:4000";
  if (!process.env.ODDS_COLLECTOR_CONTROL_KEY) {
    const ocEnv = path.resolve(ROOT, "../../odds-collector/backend/.env");
    const line = fs.existsSync(ocEnv) ? fs.readFileSync(ocEnv, "utf8").match(/^VIRTUAL_CONTROL_KEY=(.+)$/m) : null;
    if (line) process.env.ODDS_COLLECTOR_CONTROL_KEY = line[1].trim();
  }

  const mongoose = require("mongoose");
  await mongoose.connect(process.env.MONGO_URL);
  const { Client, User } = require("../src/models");
  const { encrypt, newPlatformKey } = require("../src/crypto");
  if (!(await User.exists({}))) {
    const { hashPassword } = require("../src/auth");
    const password = "superadmin@123"; // the local owner; test passwords are "<role>@123"
    await User.create({ name: "Owner", email: "owner@control.test", role: "owner", password: await hashPassword(password) });
    fs.writeFileSync(
      ACCOUNTS,
      `# Local control panel

For \`npm run local\` only (http://localhost:${PORT}; the web app in dev: http://localhost:5175).

| Account | Email | Password |
| --- | --- | --- |
| Owner | \`owner@control.test\` | \`${password}\` |

## Demo clients

Start each local panel with its settings, from \`updated-backend\`
(\`PLATFORM_CLIENT_CODE=<code> PLATFORM_KEY=<key> LOCAL_API_PORT=<port> LOCAL_DB_PORT=<db> npm run local\`):

| Client | API port | DB port | Settings |
| --- | --- | --- | --- |
`,
    );
    console.log(`Created the owner (see ${path.basename(ACCOUNTS)}).`);
  }
  // Register any demo client that isn't there yet (a later run adds new ones).
  for (const demo of DEMOS) {
    if (await Client.exists({ code: demo.code })) continue;
    const key = newPlatformKey();
    await Client.create({ code: demo.code, name: demo.name, product: demo.product ?? "games", model: demo.model, api_url: `http://localhost:${demo.port}`, key_enc: encrypt(key), plan: demo.plan, domains: { player: `http://localhost:${demo.port}`, admin: "" } });
    fs.appendFileSync(ACCOUNTS, `| ${demo.name} | ${demo.port} | ${demo.db} | \`PLATFORM_CLIENT_CODE=${demo.code} PLATFORM_KEY=${key}\` |\n`);
    console.log(`Registered demo client ${demo.code} (settings in ${path.basename(ACCOUNTS)}).`);
  }
  await mongoose.disconnect();
  require("../src/server").start();
};

start().catch((error) => {
  console.error(error);
  process.exit(1);
});
