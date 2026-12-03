'use strict';
/* One-time admin seeder. Reads the password from STDIN (never from argv,
 * never logged, never written to disk in plaintext) and stores only the
 * bcrypt hash in data/admins.json. Usage:
 *   printf '%s' '<password>' | node seed-admin.js [username]
 */
const fs = require('fs');
const path = require('path');
const bcrypt = require('bcryptjs');

const DATA_DIR = path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const username = process.argv[2] || 'admin';

let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (c) => { input += c; });
process.stdin.on('end', () => {
  const password = input.replace(/\r?\n$/, '');
  if (password.length < 12) {
    console.error('password too short (min 12 chars)');
    process.exit(1);
  }
  const file = path.join(DATA_DIR, 'admins.json');
  let admins = [];
  try { if (fs.existsSync(file)) admins = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { admins = []; }
  const hash = bcrypt.hashSync(password, 10);
  const i = admins.findIndex((a) => a.username === username);
  if (i >= 0) admins[i] = { username, passwordHash: hash, createdAt: admins[i].createdAt || new Date().toISOString() };
  else admins.push({ username, passwordHash: hash, createdAt: new Date().toISOString() });
  fs.writeFileSync(file, JSON.stringify(admins, null, 2));
  console.log('admin account ready: ' + username);
});
