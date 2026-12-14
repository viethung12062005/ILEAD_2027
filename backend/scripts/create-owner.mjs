// Creates (or resets) an owner account directly in the database. Use it once to get the first
// owner; after that owners add everyone else from the admin Team tab.
//
//   DATABASE_URL=... node scripts/create-owner.mjs admin "Your Name"   (a user name or an e-mail address)
//
// The password is typed at a hidden prompt, never passed on the command line, never printed.
import { createDb } from "../src/db.js";
import { hashPassword, normAdminEmail, validAdminLogin, MIN_PASSWORD } from "../src/admin_auth.js";

const [emailArg, ...nameParts] = process.argv.slice(2);
const email = normAdminEmail(emailArg);
const name = nameParts.join(" ").trim();
if (!validAdminLogin(email) || !name) {
  console.error('Usage: DATABASE_URL=... node scripts/create-owner.mjs <user> "<name>"  (user: 3-40 letters, digits, . _ - or an e-mail)');
  process.exit(2);
}
if (!process.stdin.isTTY) {
  console.error("Run this in a terminal: the password is typed at a hidden prompt.");
  process.exit(2);
}

function askHidden(label) {
  return new Promise((resolve) => {
    process.stdout.write(label);
    const { stdin } = process;
    let value = "";
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    const onData = (ch) => {
      for (const c of ch) {
        if (c === "\r" || c === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          process.stdout.write("\n");
          return resolve(value);
        }
        if (c === "\u0003") process.exit(130);
        if (c === "\u007f") value = value.slice(0, -1);
        else value += c;
      }
    };
    stdin.on("data", onData);
  });
}

const password = await askHidden(`Password (min ${MIN_PASSWORD} characters): `);
const again = await askHidden("Repeat the password: ");
if (password !== again) {
  console.error("The two passwords differ.");
  process.exit(1);
}
if (password.length < MIN_PASSWORD || password.length > 200) {
  console.error(`The password needs ${MIN_PASSWORD} to 200 characters.`);
  process.exit(1);
}

const db = createDb({ max: 1 });
try {
  const hash = await hashPassword(password);
  const r = await db.query(
    `INSERT INTO admin_users (email, name, password_hash, role, created_by)
     VALUES ($1, $2, $3, 'owner', 'create-owner script')
     ON CONFLICT (lower(email)) DO UPDATE
       SET password_hash = EXCLUDED.password_hash, role = 'owner', active = true, password_changed_at = now()
     RETURNING (xmax = 0) AS created`,
    [email, name, hash]
  );
  console.log(r.rows[0].created ? `Owner account created for ${email}.` : `Owner account for ${email} updated (password reset, role owner, active).`);
} finally {
  await db.close();
}
