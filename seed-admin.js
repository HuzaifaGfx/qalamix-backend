'use strict';
/* One-time admin seeder. Reads the password from STDIN (never from argv,
 * never logged, never written to disk in plaintext) and stores only the
 * bcrypt hash in data/admins.json. The file is AES-256-GCM encrypted at rest
 * (same data/aes-key and ENC1: format as index.js); plaintext files are read
 * as-is and re-saved encrypted. Usage:
 *   printf '%s' '<password>' | node seed-admin.js [username]
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const DATA_DIR = path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const username = process.argv[2] || 'admin';

// Same AES-256-GCM key as index.js (generated once, 0600, server-side only).
const AES_KEY_FILE = path.join(DATA_DIR, 'aes-key');
let AES_KEY;
if (fs.existsSync(AES_KEY_FILE)) {
  AES_KEY = Buffer.from(fs.readFileSync(AES_KEY_FILE, 'utf8').trim(), 'hex');
} else {
  AES_KEY = crypto.randomBytes(32);
  fs.writeFileSync(AES_KEY_FILE, AES_KEY.toString('hex'), { mode: 0o600 });
}
function encryptText(plain) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', AES_KEY, iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return 'ENC1:' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
}
function decryptText(stored) {
  const raw = Buffer.from(stored.slice(5), 'base64');
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const ct = raw.subarray(28);
  const d = crypto.createDecipheriv('aes-256-gcm', AES_KEY, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(ct), d.final()]).toString('utf8');
}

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
  try {
    if (fs.existsSync(file)) {
      const raw = fs.readFileSync(file, 'utf8');
      admins = JSON.parse(raw.startsWith('ENC1:') ? decryptText(raw) : raw);
    }
  } catch (e) { admins = []; }
  const hash = bcrypt.hashSync(password, 10);
  const i = admins.findIndex((a) => a.username === username);
  if (i >= 0) admins[i] = { username, passwordHash: hash, createdAt: admins[i].createdAt || new Date().toISOString() };
  else admins.push({ username, passwordHash: hash, createdAt: new Date().toISOString() });
  fs.writeFileSync(file, encryptText(JSON.stringify(admins, null, 2)));
  console.log('admin account ready: ' + username);
});
