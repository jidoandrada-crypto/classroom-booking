// Run once with: npm run seed
// Creates the first admin account using the values in .env, so there's a
// way to log in before any signup has happened (public signup deliberately
// does not offer the admin role).
require('dotenv').config();
const bcrypt = require('bcryptjs');
const pool = require('./db');

async function main() {
  const email = process.env.ADMIN_EMAIL;
  const username = process.env.ADMIN_USERNAME;
  const password = process.env.ADMIN_PASSWORD;
  const first_name = process.env.ADMIN_FIRST_NAME || 'System';
  const last_name = process.env.ADMIN_LAST_NAME || 'Administrator';

  if (!email || !username || !password) {
    console.error('Set ADMIN_EMAIL, ADMIN_USERNAME, and ADMIN_PASSWORD in .env first.');
    process.exit(1);
  }

  const [[existing]] = await pool.query('SELECT user_id FROM users WHERE username=? OR email=?', [username, email]);
  if (existing) {
    console.log(`An account with that username/email already exists (user_id ${existing.user_id}). Nothing to do.`);
    process.exit(0);
  }

  const [[roleRow]] = await pool.query("SELECT role_id FROM roles WHERE role_name='admin'");
  if (!roleRow) {
    console.error("No 'admin' role found — did you run backend/sql/05_app_extensions.sql?");
    process.exit(1);
  }

  const passwordHash = await bcrypt.hash(password, 10);
  const idNumber = `AD-${Date.now()}`;
  await pool.query(
    `INSERT INTO users (id_number, first_name, last_name, email, username, password_hash, role_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [idNumber, first_name, last_name, email, username, passwordHash, roleRow.role_id]
  );

  console.log(`Admin account created. Log in with username "${username}" and the password from .env.`);
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
