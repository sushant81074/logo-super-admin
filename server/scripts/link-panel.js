// Links a panel that runs on this same server to the control panel, without the key ever
// being shown: registers the client (if its code is new) and writes PLATFORM_CLIENT_CODE and
// PLATFORM_KEY straight into the panel's .env (a backup of it is kept next to it).
// Run as the user that may write that .env, then restart the panel.
//
//   node scripts/link-panel.js link --code logo-games --name "LOGO games" --product games \
//     --api http://127.0.0.1:5055 [--base /api/v1] --env /var/www/logo/.env \
//     [--player https://…/player/] [--admin https://…/admin/] [--from 2026-12-05] [--stage live]
//   node scripts/link-panel.js check [--code logo-games]      (asks each panel for its state)
//
// A panel on another server (it already has its PLATFORM_KEY): give --key-stdin instead of
// --env and pipe the key in; it is stored encrypted and never printed, and no .env is written.
//   … | node scripts/link-panel.js link --code 1xbt --name "1xbt" --api https://api.example.com \
//     --key-stdin yes [--our-share 70] [--stage live] [--from 2026-12-11]
//
// A new client gets the standard deal from Billing → Settings (or --our-share), from --from (else today).
require("dotenv").config();
const fs = require("fs");
const mongoose = require("mongoose");

const args = (() => {
  const out = { _: [] };
  const list = process.argv.slice(2);
  for (let i = 0; i < list.length; i += 1) {
    if (list[i].startsWith("--")) out[list[i].slice(2)] = list[i + 1], i += 1;
    else out._.push(list[i]);
  }
  return out;
})();

const writeEnv = (file, code, key) => {
  const before = fs.readFileSync(file, "utf8");
  const stamp = new Date().toISOString().replace(/[-:]/g, "").slice(0, 15);
  fs.writeFileSync(`${file}.bak-${stamp}`, before, { mode: 0o600 });
  const kept = before.split("\n").filter((line) => !/^\s*PLATFORM_(CLIENT_CODE|KEY)\s*=/.test(line));
  while (kept.length && kept.at(-1).trim() === "") kept.pop();
  const mode = fs.statSync(file).mode & 0o777;
  fs.writeFileSync(file, `${kept.join("\n")}\n# Linked to the control panel ${new Date().toISOString().slice(0, 10)}\nPLATFORM_CLIENT_CODE=${code}\nPLATFORM_KEY=${key}\n`, { mode });
  return `${file}.bak-${stamp}`;
};

const link = async () => {
  const { Client, Term, Audit } = require("../src/models");
  const svc = require("../src/clients.service");
  const deals = require("../src/deals");
  const { decrypt } = require("../src/crypto");
  const code = String(args.code ?? "").toLowerCase();
  if (!svc.CODE.test(code)) throw new Error("--code: 2-31 lowercase letters, digits or dashes.");
  const remote = Boolean(args["key-stdin"]);
  let given = null;
  if (remote) {
    given = fs.readFileSync(0, "utf8").trim();
    if (given.length < 32 || /\s/.test(given)) throw new Error("--key-stdin: the panel's PLATFORM_KEY (32+ characters, no spaces) on standard input.");
  } else if (!args.env || !fs.existsSync(args.env)) throw new Error("--env: the panel's .env file.");
  let client = await Client.findOne({ code });
  let key;
  if (client && remote) {
    if (decrypt(client.key_enc) !== given) throw new Error(`${code}: already registered with another key; rotate it in the control panel instead.`);
    console.log(`${code}: already registered with this key; nothing to do.`);
    return;
  } else if (client) {
    key = decrypt(client.key_enc);
    console.log(`${code}: already registered; writing its key again.`);
  } else {
    if (!args.name) throw new Error("--name is required for a new client.");
    const api = svc.checkApiUrl(args.api);
    if (api.error) throw new Error(api.error);
    const base = svc.checkApiBase(args.base);
    if (base.error) throw new Error(base.error);
    const product = args.product === "matka" ? "matka" : "games";
    const settings = await deals.billingSettings();
    const from = deals.DAY.test(args.from ?? "") ? args.from : deals.dayIn();
    const fresh = remote ? { key: given, key_enc: require("../src/crypto").encrypt(given) } : svc.fresh();
    key = fresh.key;
    client = await Client.create({
      code, name: args.name, product, model: "white_label", api_url: api.url, api_base: base.base, key_enc: fresh.key_enc,
      domains: { player: args.player ?? "", admin: args.admin ?? "" },
      contract: { stage: ["onboarding", "live", "paused", "ended"].includes(args.stage) ? args.stage : "onboarding", provided_on: from, live_on: args.stage === "live" ? from : null },
      plan: { cycle: settings.cycle, currency: settings.currency, due_days: settings.due_days, grace_days: settings.grace_days, overdue_action: settings.overdue_action, share_percent: args["our-share"] === undefined ? settings.standard_our_share : Number(args["our-share"]), share_basis: settings.basis },
    });
    const checked = deals.checkTerm(args["our-share"] === undefined ? {} : { our_share: args["our-share"] }, settings, { needDate: false });
    if (checked.error) throw new Error(checked.error);
    await Term.create({ ...checked.term, client: client._id, effective_from: from, by: "link-panel" });
    await Audit.create({ actor: "link-panel (server)", action: "client.create", client: client._id, detail: { code, product, our_share: checked.term.our_share } }).catch(() => {});
    console.log(`${code}: registered (${product}, ${api.url}${base.base}), deal ${checked.term.our_share}/${100 - checked.term.our_share} from ${from}.`);
  }
  if (remote) {
    console.log(`${code}: key stored (encrypted); the panel already has it in its .env.`);
    return;
  }
  const backup = writeEnv(args.env, code, key);
  console.log(`${code}: key written to ${args.env} (backup ${backup}). Restart the panel now.`);
};

const check = async () => {
  const svc = require("../src/clients.service");
  const panel = require("../src/panel");
  const clients = await svc.pick(args.code ? [args.code] : "all");
  for (const client of clients) {
    const r = await panel.check(client, "link-panel (server)");
    console.log(`${client.code}: ${r.ok ? `reachable, ${r.status.level}, ${r.status.latency_ms} ms` : `NOT reachable: ${r.error}`}`);
  }
};

(async () => {
  if (!process.env.MONGO_URL) throw new Error("MONGO_URL is not set.");
  await mongoose.connect(process.env.MONGO_URL);
  try {
    if (args._[0] === "link") await link();
    else if (args._[0] === "check") await check();
    else throw new Error("Say link or check.");
  } finally {
    await mongoose.disconnect();
  }
})().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
