// Local control panel: the real server on http://localhost:5070 with its own
// MongoDB in .local-data/ (kept between runs) and a generated MASTER_KEY.
//
//   npm run local               start (the first run creates the owner login)
//   npm run local -- --reset    wipe .local-data and start fresh
//
// The first run also registers two demo clients pointing at local panels
// (updated-backend `npm run local` on 5055, and a second copy on 5056) and
// writes their PLATFORM_* settings to LOCAL-ACCOUNTS.md.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const DATA = path.join(ROOT, ".local-data");
const ACCOUNTS = path.join(ROOT, "LOCAL-ACCOUNTS.md");
const PORT = Number(process.env.PORT) || 5070;
const MONGO_PORT = Number(process.env.LOCAL_DB_PORT) || 27040;

const start = async () => {
  if (process.argv.includes("--reset")) fs.rmSync(DATA, { recursive: true, force: true });
  fs.mkdirSync(path.join(DATA, "db"), { recursive: true });
  const keyFile = path.join(DATA, "master.key");
  if (!fs.existsSync(keyFile)) fs.writeFileSync(keyFile, crypto.randomBytes(32).toString("base64url"), { mode: 0o600 });

  const { MongoMemoryServer } = require("mongodb-memory-server");
  const mongo = await MongoMemoryServer.create({ instance: { dbPath: path.join(DATA, "db"), storageEngine: "wiredTiger", port: MONGO_PORT } });
  Object.assign(process.env, { MONGO_URL: mongo.getUri("control"), MASTER_KEY: fs.readFileSync(keyFile, "utf8").trim(), PORT: String(PORT) });

  const mongoose = require("mongoose");
  await mongoose.connect(process.env.MONGO_URL);
  const { Client, User } = require("../src/models");
  if (!(await User.exists({}))) {
    const { hashPassword } = require("../src/auth");
    const { encrypt, newPlatformKey } = require("../src/crypto");
    const password = `Owner-${crypto.randomBytes(6).toString("base64url")}`;
    await User.create({ name: "Owner", email: "owner@control.test", role: "owner", password: await hashPassword(password) });
    const demos = [
      { code: "demo-one", name: "Demo One (white label)", model: "white_label", port: 5055, plan: { share_percent: 20, share_basis: "ggr", monthly_fee: 25000 } },
      { code: "demo-two", name: "Demo Two (sold)", model: "sold", port: 5056, plan: { monthly_fee: 15000, share_percent: 0 } },
    ];
    const lines = [];
    for (const demo of demos) {
      const key = newPlatformKey();
      await Client.create({ code: demo.code, name: demo.name, model: demo.model, api_url: `http://localhost:${demo.port}`, key_enc: encrypt(key), plan: demo.plan, domains: { player: `http://localhost:${demo.port}`, admin: "" } });
      lines.push(`| ${demo.name} | ${demo.port} | \`PLATFORM_CLIENT_CODE=${demo.code} PLATFORM_KEY=${key}\` |`);
    }
    fs.writeFileSync(
      ACCOUNTS,
      `# Local control panel

For \`npm run local\` only (http://localhost:${PORT}; the web app in dev: http://localhost:5175).

| Account | Email | Password |
| --- | --- | --- |
| Owner | \`owner@control.test\` | \`${password}\` |

## Demo clients

Start each local panel with its settings, from \`updated-backend\`:

| Client | API port | Settings |
| --- | --- | --- |
${lines.join("\n")}

\`\`\`bash
PLATFORM_CLIENT_CODE=demo-one PLATFORM_KEY=<key above> npm run local
PLATFORM_CLIENT_CODE=demo-two PLATFORM_KEY=<key above> LOCAL_API_PORT=5056 LOCAL_DB_PORT=27031 npm run local
\`\`\`

\`npm run local -- --reset\` wipes the control panel's data and makes new logins and keys.
`,
    );
    console.log(`Created the owner and two demo clients (see ${path.basename(ACCOUNTS)}).`);
  }
  await mongoose.disconnect();
  require("../src/server").start();
};

start().catch((error) => {
  console.error(error);
  process.exit(1);
});
