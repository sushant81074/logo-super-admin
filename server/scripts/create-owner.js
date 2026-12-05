// Creates the first owner on a fresh control panel (production has no `npm run local` seed).
//   OWNER_EMAIL=... OWNER_PASSWORD=... [OWNER_NAME=...] node scripts/create-owner.js
// Reads MONGO_URL from .env. Does nothing if an owner already exists. The owner sets up
// two-step sign-in (an authenticator app) at first sign-in.
require("dotenv").config();
const mongoose = require("mongoose");

const run = async () => {
  const { OWNER_EMAIL: email, OWNER_PASSWORD: password, OWNER_NAME: name = "Owner" } = process.env;
  if (!process.env.MONGO_URL) throw new Error("MONGO_URL is not set.");
  if (!email || !password) throw new Error("Set OWNER_EMAIL and OWNER_PASSWORD.");
  await mongoose.connect(process.env.MONGO_URL);
  const { User } = require("../src/models");
  const { hashPassword } = require("../src/auth");
  if (await User.exists({ role: "owner" })) {
    console.log("An owner already exists; nothing changed.");
  } else {
    await User.create({ name, email: email.toLowerCase(), role: "owner", password: await hashPassword(password) });
    console.log(`Created the owner ${email.toLowerCase()}.`);
  }
  await mongoose.disconnect();
};

run().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
