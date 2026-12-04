// Prints the current two-step sign-in code for a secret (local testing only):
//   node scripts/code.js <BASE32 SECRET>
// Real accounts use an authenticator app; never keep a real secret in a file.
const totp = require("../src/totp");

const secret = process.argv[2];
if (!secret) {
  console.error("Usage: node scripts/code.js <BASE32 SECRET>");
  process.exit(2);
}
const left = 30 - (Math.floor(Date.now() / 1000) % 30);
console.log(`${totp.now(secret)}  (valid ${left}s more)`);
