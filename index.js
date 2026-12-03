'use strict';
/* Qalamix online backend — Express + JSON file storage.
 * Serves: public user API under /api/qalamix/*, admin API under
 * /api/qalamix/admin/*, and the admin panel SPA at /admin.
 * Apache reverse-proxies /api/qalamix/* and /admin to this service (port 3020).
 */
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const multer = require('multer');
const { execFileSync } = require('child_process');

const PORT = process.env.PORT || 3020;
const HOST = '127.0.0.1';
const BASE_DIR = __dirname;
const DATA_DIR = path.join(BASE_DIR, 'data');
const UPLOAD_DIR = path.join(BASE_DIR, 'uploads');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// ---- JWT secret: generated once, persisted server-side only (0600) ----
const SECRET_FILE = path.join(DATA_DIR, 'jwt-secret.txt');
let JWT_SECRET = process.env.JWT_SECRET || null;
if (!JWT_SECRET) {
  if (fs.existsSync(SECRET_FILE)) {
    JWT_SECRET = fs.readFileSync(SECRET_FILE, 'utf8').trim();
  } else {
    JWT_SECRET = crypto.randomBytes(48).toString('hex');
    fs.writeFileSync(SECRET_FILE, JWT_SECRET, { mode: 0o600 });
  }
}

// ---- AES-256-GCM encryption at rest for the JSON data files ----
// One random 256-bit key, generated on first start, stored server-side only
// in data/aes-key (0600). Never in the repo, never in code. Files are stored
// as "ENC1:" + base64(iv || authTag || ciphertext), one fresh random IV per
// save. Plaintext JSON files from before encryption are auto-migrated to
// encrypted form on first load, so no data is lost.
// Passwords stay bcrypt-hashed; JWT handling is unchanged.
const AES_KEY_FILE = path.join(DATA_DIR, 'aes-key');
let AES_KEY;
if (fs.existsSync(AES_KEY_FILE)) {
  AES_KEY = Buffer.from(fs.readFileSync(AES_KEY_FILE, 'utf8').trim(), 'hex');
} else {
  AES_KEY = crypto.randomBytes(32);
  fs.writeFileSync(AES_KEY_FILE, AES_KEY.toString('hex'), { mode: 0o600 });
}
if (AES_KEY.length !== 32) throw new Error('bad AES key length');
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

// ---- Tiny JSON store (encrypted at rest) ----
function load(name, fallback) {
  const f = path.join(DATA_DIR, name);
  try {
    if (!fs.existsSync(f)) return fallback;
    const raw = fs.readFileSync(f, 'utf8');
    if (raw.startsWith('ENC1:')) return JSON.parse(decryptText(raw));
    // Plaintext file from before encryption: parse and migrate to encrypted.
    const data = JSON.parse(raw);
    save(name, data);
    return data;
  } catch (e) { console.error('load', name, e.message); }
  return fallback;
}
function save(name, data) {
  const f = path.join(DATA_DIR, name);
  const tmp = f + '.tmp';
  fs.writeFileSync(tmp, encryptText(JSON.stringify(data, null, 2)));
  fs.renameSync(tmp, f);
}
let users = load('users.json', []);
let templates = load('templates.json', []);
let stickers = load('stickers.json', []);
let announcements = load('announcements.json', []);
let admins = load('admins.json', []);

function persistUsers() { save('users.json', users); }
function persistAdmins() { save('admins.json', admins); }
function persistTemplates() { save('templates.json', templates); }
function persistStickers() { save('stickers.json', stickers); }
function persistAnnouncements() { save('announcements.json', announcements); }

// ---- Seed sample content: a large template catalog generated programmatically.
// Only ~5 basic templates are FREE; the large majority are PREMIUM (isPremium).
// Files are simple generated SVG placeholders — nothing copied from app assets.
const SEED_TEMPLATES = [
  // FREE basics (5)
  { name: 'Simple Birthday Card', category: 'Birthday', premium: false },
  { name: 'Eid Mubarak Poster', category: 'Festive', premium: false },
  { name: 'Thank You Note', category: 'Greeting', premium: false },
  { name: 'Business Card Classic', category: 'Business', premium: false },
  { name: 'Good Morning Wishes', category: 'Greeting', premium: false },
  // PREMIUM
  { name: 'Wedding Invitation Gold', category: 'Wedding', premium: true },
  { name: 'Wedding Invitation Floral', category: 'Wedding', premium: true },
  { name: 'Nikah Ceremony Card', category: 'Wedding', premium: true },
  { name: 'Engagement Announcement', category: 'Wedding', premium: true },
  { name: 'Mehndi Night Poster', category: 'Wedding', premium: true },
  { name: 'Birthday Bash Neon', category: 'Birthday', premium: true },
  { name: 'Birthday Balloons Gold', category: 'Birthday', premium: true },
  { name: 'Kids Birthday Party', category: 'Birthday', premium: true },
  { name: 'Ramadan Kareem Poster', category: 'Islamic', premium: true },
  { name: 'Islamic Calligraphy Art', category: 'Islamic', premium: true },
  { name: 'Jummah Mubarak Design', category: 'Islamic', premium: true },
  { name: 'Quran Quote Frame', category: 'Islamic', premium: true },
  { name: 'Eid ul Adha Greetings', category: 'Festive', premium: true },
  { name: 'Diwali Lights Poster', category: 'Festive', premium: true },
  { name: 'New Year Celebration', category: 'Festive', premium: true },
  { name: 'Pakistan Day Poster', category: 'Festive', premium: true },
  { name: 'Independence Day Design', category: 'Festive', premium: true },
  { name: 'Restaurant Menu Elegant', category: 'Business', premium: true },
  { name: 'Shop Opening Flyer', category: 'Business', premium: true },
  { name: 'Real Estate Listing', category: 'Business', premium: true },
  { name: 'Sale Offer Banner', category: 'Business', premium: true },
  { name: 'Job Ad Poster', category: 'Business', premium: true },
  { name: 'School Admission Flyer', category: 'Education', premium: true },
  { name: 'Exam Result Card', category: 'Education', premium: true },
  { name: 'Graduation Day Poster', category: 'Education', premium: true },
  { name: 'Tuition Academy Ad', category: 'Education', premium: true },
  { name: 'Instagram Post Minimal', category: 'Social', premium: true },
  { name: 'Instagram Story Promo', category: 'Social', premium: true },
  { name: 'YouTube Thumbnail Bold', category: 'Social', premium: true },
  { name: 'Facebook Cover Design', category: 'Social', premium: true },
  { name: 'WhatsApp Status Frame', category: 'Social', premium: true },
  { name: 'Get Well Soon Card', category: 'Greeting', premium: true },
  { name: 'Congratulations Card', category: 'Greeting', premium: true },
  { name: 'Anniversary Gold Card', category: 'Greeting', premium: true },
  { name: 'Baby Shower Invite', category: 'Greeting', premium: true },
  { name: 'Farewell Party Poster', category: 'Greeting', premium: true },
];
const PALETTE = ['#F59E0B', '#B45309', '#1F2937', '#7C3AED', '#0E7490', '#BE185D', '#166534', '#9D174D', '#1E40AF', '#92400E'];
function escXml(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function seedSvg(t, i) {
  const c = PALETTE[i % PALETTE.length];
  const c2 = PALETTE[(i + 3) % PALETTE.length];
  const words = t.name.split(' ');
  const mid = Math.ceil(words.length / 2);
  const line1 = words.slice(0, mid).join(' ');
  const line2 = words.slice(mid).join(' ');
  return '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1000" viewBox="0 0 800 1000">'
    + '<rect width="800" height="1000" fill="' + c + '"/>'
    + '<circle cx="650" cy="150" r="180" fill="' + c2 + '" opacity="0.35"/>'
    + '<circle cx="120" cy="850" r="150" fill="#ffffff" opacity="0.12"/>'
    + '<rect x="40" y="40" width="720" height="920" rx="24" fill="none" stroke="#ffffff" stroke-width="4" opacity="0.5"/>'
    + '<text x="400" y="430" font-family="sans-serif" font-size="58" font-weight="bold" fill="#ffffff" text-anchor="middle">' + escXml(line1) + '</text>'
    + (line2 ? '<text x="400" y="510" font-family="sans-serif" font-size="58" font-weight="bold" fill="#ffffff" text-anchor="middle">' + escXml(line2) + '</text>' : '')
    + '<text x="400" y="600" font-family="sans-serif" font-size="28" fill="#ffffff" text-anchor="middle" opacity="0.85">' + escXml(t.category) + (t.premium ? '  •  Premium' : '  •  Free') + '</text>'
    + '<text x="400" y="900" font-family="sans-serif" font-size="24" fill="#ffffff" text-anchor="middle" opacity="0.7">Qalamix Sample Template</text></svg>';
}
function seedIfEmpty() {
  if (templates.length === 0) {
    const now = new Date().toISOString();
    SEED_TEMPLATES.forEach((s, i) => {
      const file = 'tpl-' + String(i + 1).padStart(2, '0') + '.svg';
      const fp = path.join(UPLOAD_DIR, file);
      if (!fs.existsSync(fp)) fs.writeFileSync(fp, seedSvg(s, i));
      templates.push({ id: crypto.randomUUID(), name: s.name, category: s.category, file, originalName: file, mimeType: 'image/svg+xml', size: fs.statSync(fp).size, isPremium: s.premium, enabled: true, createdAt: now });
    });
    persistTemplates();
    console.log('seeded ' + templates.length + ' templates (' + templates.filter(t => !t.isPremium).length + ' free, ' + templates.filter(t => t.isPremium).length + ' premium)');
  }
  if (stickers.length === 0) {
    const f = 'seed-islamic-stickers.svg';
    if (fs.existsSync(path.join(UPLOAD_DIR, f))) {
      stickers.push({ id: crypto.randomUUID(), name: 'Islamic Calligraphy Pack', category: 'Islamic', file: f, originalName: f, mimeType: 'image/svg+xml', size: fs.statSync(path.join(UPLOAD_DIR, f)).size, isPremium: false, enabled: true, createdAt: new Date().toISOString() });
      persistStickers();
    }
  }
}
seedIfEmpty();

// ---- Helpers ----
const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));

function todayStr(d) { return (d || new Date()).toISOString().slice(0, 10); }
function effectivePremium(u) {
  if (!u.premium) return false;
  if (u.premiumUntil && new Date(u.premiumUntil) < new Date()) return false;
  return true;
}
function publicUser(u) {
  return { id: u.id, name: u.name, email: u.email, premium: effectivePremium(u), premiumUntil: u.premiumUntil || null, premiumPlan: u.premiumPlan || null };
}
function adminUserView(u) {
  return { id: u.id, name: u.name, email: u.email, premium: effectivePremium(u), premiumUntil: u.premiumUntil || null, premiumPlan: u.premiumPlan || null, blocked: !!u.blocked, createdAt: u.createdAt, lastActiveAt: u.lastActiveAt || null };
}
function baseUrl(req) {
  const host = req.get('host') || 'api.traceverisys.com';
  const scheme = host.includes('traceverisys.com') ? 'https' : req.protocol;
  return scheme + '://' + host;
}
// ---- Template rasterization (SVG -> PNG, server-side) ----
// The Android app renders remote thumbnails with Flutter Image.network
// and only opens RASTER bytes (PNG/JPG/GIF/WebP) after a download — it
// cannot decode SVG at all. All seeded templates are SVG, so the server
// rasterizes each one to PNG with rsvg-convert (librsvg2-bin, installed
// on the server) and serves PNGs to the app; the SVG originals stay on
// disk as the source of truth / backup.
// Naming convention (also used for admin uploads, whose stored filenames
// are UUIDs): <base>.svg -> <base>.png (full, width 1080, aspect kept)
// and <base>-thumb.png (thumbnail, width 480).
function rasterizeTemplateSvg(file) {
  // Returns { pngFile, thumbFile } when generated, else nulls.
  // Never throws: a failed conversion must never break an upload.
  const out = { pngFile: null, thumbFile: null };
  if (!/\.svg$/i.test(file || '')) return out;
  const src = path.join(UPLOAD_DIR, file);
  const base = file.replace(/\.[^.]+$/, '');
  try {
    execFileSync('rsvg-convert', ['-w', '1080', src, '-o', path.join(UPLOAD_DIR, base + '.png')], { timeout: 30000, stdio: 'ignore' });
    out.pngFile = base + '.png';
  } catch (e) { console.error('rasterize full PNG failed for ' + file + ': ' + e.message); return out; }
  try {
    execFileSync('rsvg-convert', ['-w', '480', src, '-o', path.join(UPLOAD_DIR, base + '-thumb.png')], { timeout: 30000, stdio: 'ignore' });
    out.thumbFile = base + '-thumb.png';
  } catch (e) { console.error('rasterize thumb PNG failed for ' + file + ': ' + e.message); }
  return out;
}
function templateDerivedFiles(t) {
  // Resolve the rasterized files for a template record: stored fields win,
  // otherwise the naming convention from t.file. Only files that exist on
  // disk are returned, so records without PNGs keep serving the original.
  const base = String(t.file || '').replace(/\.[^.]+$/, '');
  const full = t.pngFile || (base + '.png');
  const thumb = t.thumbFile || (base + '-thumb.png');
  return {
    full: full && fs.existsSync(path.join(UPLOAD_DIR, full)) ? full : null,
    thumb: thumb && fs.existsSync(path.join(UPLOAD_DIR, thumb)) ? thumb : null,
  };
}
function templateServeFile(t) {
  // Full image served for a download: the PNG when rasterized, else the
  // stored original (SVG or a directly-uploaded raster file).
  const { full } = templateDerivedFiles(t);
  return full || t.file;
}
function templateThumbFile(t) {
  // Thumbnail image: thumb PNG, else full PNG, else the stored original.
  const { full, thumb } = templateDerivedFiles(t);
  return thumb || full || t.file;
}
// ---- Template design JSON (real layered templates) ----
// Each template also ships a layered design document (tpl-XX.design.json)
// that the Flutter app opens as editable layers instead of a flat image:
// page background + circle accents + frame + text lines, all with the
// exact positions/sizes/colors from the SVG it was derived from.
// Schema v1:
//   { version: 1, templateId, name,
//     page: { width, height, backgroundColor },
//     layers: [ { id, name, type: 'shape'|'text', shapeKind?, x, y, width,
//                 height, textColor?, opacity?, borderRadius?,
//                 shapeStrokeColor?, shapeStrokeWidth?, text?, fontFamily?,
//                 fontSize?, fontWeight?, textAlign?, isRtl?, lineHeight? } ] }
// Layer ids: deco-circle-1/2, frame, text-1..n. Text layers are centered
// (x=40, width=720 on an 800-wide page); y = SVG baseline - font-size.
function _svgAttr(tag, name) {
  const m = tag.match(new RegExp(name + '="([^"]*)"'));
  return m ? m[1] : null;
}
function _svgNum(v, dflt) { const n = parseFloat(v); return Number.isFinite(n) ? n : dflt; }
function _svgUnesc(s) {
  return String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
}
function svgToDesign(svg, templateId, name) {
  const vb = (svg.match(/viewBox="([^"]+)"/) || [])[1] || '';
  const parts = vb.trim().split(/\s+/).map(Number);
  let pageW = parts[2] || 0, pageH = parts[3] || 0;
  if (!pageW || !pageH) {
    pageW = _svgNum((svg.match(/<svg[^>]*\swidth="([^"]+)"/) || [])[1], 800);
    pageH = _svgNum((svg.match(/<svg[^>]*\sheight="([^"]+)"/) || [])[1], 1000);
  }
  const bgM = svg.match(/<rect[^>]*>/);
  let bgColor = '#FFFFFF';
  if (bgM) {
    const f = _svgAttr(bgM[0], 'fill');
    if (f && f.toLowerCase() !== 'none') bgColor = f;
  }
  const layers = [];
  const circles = [...svg.matchAll(/<circle[^>]*>/g)];
  circles.forEach((m, i) => {
    const cx = _svgNum(_svgAttr(m[0], 'cx'), 0), cy = _svgNum(_svgAttr(m[0], 'cy'), 0);
    const r = _svgNum(_svgAttr(m[0], 'r'), 0);
    layers.push({
      id: 'deco-circle-' + (i + 1), name: 'Circle accent', type: 'shape',
      shapeKind: 'circle', x: cx - r, y: cy - r, width: 2 * r, height: 2 * r,
      textColor: _svgAttr(m[0], 'fill') || '#FFFFFF',
      opacity: _svgNum(_svgAttr(m[0], 'opacity'), 1),
    });
  });
  const frameM = svg.match(/<rect[^>]*fill="none"[^>]*>/);
  if (frameM) {
    layers.push({
      id: 'frame', name: 'Frame', type: 'shape', shapeKind: 'rect',
      x: _svgNum(_svgAttr(frameM[0], 'x'), 0), y: _svgNum(_svgAttr(frameM[0], 'y'), 0),
      width: _svgNum(_svgAttr(frameM[0], 'width'), 0), height: _svgNum(_svgAttr(frameM[0], 'height'), 0),
      borderRadius: _svgNum(_svgAttr(frameM[0], 'rx'), 0),
      textColor: 'transparent',
      shapeStrokeColor: _svgAttr(frameM[0], 'stroke') || '#FFFFFF',
      shapeStrokeWidth: _svgNum(_svgAttr(frameM[0], 'stroke-width'), 1),
      opacity: _svgNum(_svgAttr(frameM[0], 'opacity'), 1),
    });
  }
  const textTags = [...svg.matchAll(/<text([^>]*)>(.*?)<\/text>/g)];
  textTags.forEach((m, i) => {
    const tag = '<text' + m[1] + '>';
    const size = _svgNum(_svgAttr(tag, 'font-size'), 24);
    const baseline = _svgNum(_svgAttr(tag, 'y'), 0);
    const bold = (_svgAttr(tag, 'font-weight') || '').toLowerCase() === 'bold';
    const text = _svgUnesc(m[2]);
    const layer = {
      id: 'text-' + (i + 1), name: 'Title line ' + (i + 1), type: 'text',
      x: 40, y: baseline - size, width: 720, height: size * 1.5,
      text, fontFamily: 'PlusJakartaSans', fontSize: size,
      fontWeight: bold ? 700 : 400, textAlign: 'center',
      textColor: _svgAttr(tag, 'fill') || '#FFFFFF',
      opacity: _svgNum(_svgAttr(tag, 'opacity'), 1),
    };
    if (/[\u0600-\u06FF]/.test(text)) { layer.isRtl = true; layer.fontFamily = 'NotoNastaliqUrdu'; layer.lineHeight = 2.0; }
    layers.push(layer);
  });
  return { version: 1, templateId, name, page: { width: pageW, height: pageH, backgroundColor: bgColor }, layers };
}
function generateTemplateDesign(file, templateId, name) {
  // Parses an uploaded/stored SVG and writes <base>.design.json next to it.
  // Returns the design filename, or null on failure. Never throws: a
  // failed conversion must never break an upload.
  if (!/\.svg$/i.test(file || '')) return null;
  try {
    const svg = fs.readFileSync(path.join(UPLOAD_DIR, file), 'utf8');
    const design = svgToDesign(svg, templateId, name);
    const designFile = file.replace(/\.[^.]+$/, '') + '.design.json';
    fs.writeFileSync(path.join(UPLOAD_DIR, designFile), JSON.stringify(design, null, 2) + '\n');
    return designFile;
  } catch (e) { console.error('design JSON failed for ' + file + ': ' + e.message); return null; }
}
function templateDesignFile(t) {
  // Resolve the design JSON for a template record: stored field wins,
  // otherwise the naming convention from t.file. Only a file that exists
  // on disk is returned.
  const base = String(t.file || '').replace(/\.[^.]+$/, '');
  const design = t.designFile || (base + '.design.json');
  return design && fs.existsSync(path.join(UPLOAD_DIR, design)) ? design : null;
}
function templateView(t, req) {
  // Thumbnails are PNG previews for EVERY template (free and premium) —
  // the app shows the preview before download, and Flutter Image.network
  // can only decode raster images, so the thumbnail endpoint serves the
  // rasterized thumb PNG. The full file stays protected for premium:
  // fileUrl is the SIGNED-URL endpoint, never a direct file path — the
  // app must call it (with the user's Bearer token) to get a short-lived
  // download link. FREE templates: plain direct download (PNG).
  const thumb = baseUrl(req) + '/api/qalamix/templates/' + t.id + '/thumbnail';
  const designUrl = baseUrl(req) + '/api/qalamix/templates/' + t.id + '/design';
  if (t.isPremium) {
    return { id: t.id, name: t.name, category: t.category, thumbnailUrl: thumb, fileUrl: baseUrl(req) + '/api/qalamix/templates/' + t.id + '/signed-url', designUrl, isPremium: true, enabled: !!t.enabled };
  }
  const dl = baseUrl(req) + '/api/qalamix/templates/' + t.id + '/download';
  return { id: t.id, name: t.name, category: t.category, thumbnailUrl: thumb, fileUrl: dl, designUrl, isPremium: false, enabled: !!t.enabled };
}
function stickerView(s, req) {
  const dl = baseUrl(req) + '/api/qalamix/stickers/' + s.id + '/download';
  return { id: s.id, name: s.name, category: s.category, thumbnailUrl: dl, fileUrl: dl, isPremium: !!s.isPremium, enabled: !!s.enabled };
}
function signToken(payload) {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: '30d' });
}
function authUser(req, res, next) {
  const h = req.get('Authorization') || '';
  const m = h.match(/^Bearer\s+(.+)$/);
  if (!m) return res.status(401).json({ error: 'Missing token' });
  try {
    const p = jwt.verify(m[1], JWT_SECRET);
    if (p.role !== 'user') return res.status(401).json({ error: 'Invalid token' });
    const u = users.find(x => x.id === p.sub);
    if (!u) return res.status(401).json({ error: 'User not found' });
    if (u.blocked) return res.status(403).json({ error: 'Account blocked' });
    req.user = u;
    next();
  } catch (e) { return res.status(401).json({ error: 'Invalid or expired token' }); }
}
function authAdmin(req, res, next) {
  const h = req.get('Authorization') || '';
  const m = h.match(/^Bearer\s+(.+)$/);
  if (!m) return res.status(401).json({ error: 'Missing token' });
  try {
    const p = jwt.verify(m[1], JWT_SECRET);
    if (p.role !== 'admin') return res.status(401).json({ error: 'Invalid token' });
    const a = admins.find(x => x.username === p.sub);
    if (!a) return res.status(401).json({ error: 'Admin not found' });
    req.admin = a;
    next();
  } catch (e) { return res.status(401).json({ error: 'Invalid or expired token' }); }
}
function touchActive(u) {
  u.lastActiveAt = new Date().toISOString();
  persistUsers();
}

// ---- Public auth ----
app.post('/api/qalamix/auth/register', (req, res) => {
  const { name, email, password } = req.body || {};
  if (!name || !email || !password) return res.status(400).json({ error: 'name, email and password are required' });
  if (String(password).length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
  const em = String(email).trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) return res.status(400).json({ error: 'Invalid email' });
  if (users.some(u => u.email.toLowerCase() === em)) return res.status(400).json({ error: 'Email already registered' });
  const now = new Date().toISOString();
  const u = { id: crypto.randomUUID(), name: String(name).trim(), email: em, passwordHash: bcrypt.hashSync(String(password), 10), premium: false, premiumUntil: null, blocked: false, createdAt: now, lastActiveAt: now };
  users.push(u);
  persistUsers();
  const token = signToken({ sub: u.id, role: 'user' });
  res.status(201).json({ token, user: publicUser(u) });
});

app.post('/api/qalamix/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'email and password are required' });
  const u = users.find(x => x.email.toLowerCase() === String(email).trim().toLowerCase());
  if (!u || !bcrypt.compareSync(String(password), u.passwordHash)) return res.status(401).json({ error: 'Invalid email or password' });
  if (u.blocked) return res.status(403).json({ error: 'Account blocked' });
  touchActive(u);
  const token = signToken({ sub: u.id, role: 'user' });
  res.json({ token, user: publicUser(u) });
});

app.get('/api/qalamix/me', authUser, (req, res) => {
  touchActive(req.user);
  res.json(publicUser(req.user));
});

// ---- Public content ----
app.get('/api/qalamix/announcements', (req, res) => {
  const list = [...announcements].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json(list.map(a => ({ id: a.id, title: a.title, body: a.body, createdAt: a.createdAt })));
});

app.get('/api/qalamix/templates', (req, res) => {
  res.json(templates.filter(t => t.enabled).map(t => templateView(t, req)));
});

// Signed download link for a PREMIUM template (valid 5 minutes, bound to this
// template only). Caller must be a logged-in premium user, or an admin.
// Returns { url, expiresAt, expiresIn } — the app then GETs `url` (no auth
// header needed; the signature is in the query string).
app.get('/api/qalamix/templates/:id/signed-url', (req, res) => {
  const t = templates.find(x => x.id === req.params.id);
  if (!t || !t.enabled) return res.status(404).json({ error: 'Template not found' });
  if (!t.isPremium) {
    // Free templates need no signature — hand back the plain download URL.
    return res.json({ url: baseUrl(req) + '/api/qalamix/templates/' + t.id + '/download', expiresAt: null, expiresIn: null });
  }
  const h = req.get('Authorization') || '';
  const m = h.match(/^Bearer\s+(.+)$/);
  if (!m) return res.status(401).json({ error: 'Login required for premium templates' });
  try {
    const p = jwt.verify(m[1], JWT_SECRET);
    if (p.role === 'admin') {
      if (!admins.some(a => a.username === p.sub)) return res.status(401).json({ error: 'Admin not found' });
    } else if (p.role === 'user') {
      const u = users.find(x => x.id === p.sub);
      if (!u) return res.status(401).json({ error: 'User not found' });
      if (u.blocked) return res.status(403).json({ error: 'Account blocked' });
      if (!effectivePremium(u)) return res.status(403).json({ error: 'Premium subscription required for this template' });
    } else {
      return res.status(401).json({ error: 'Invalid token' });
    }
  } catch (e) { return res.status(401).json({ error: 'Invalid or expired token' }); }
  const sig = jwt.sign({ purpose: 'template-download', tid: t.id, nonce: crypto.randomUUID() }, JWT_SECRET, { expiresIn: '5m' });
  const url = baseUrl(req) + '/api/qalamix/templates/' + t.id + '/download?sig=' + encodeURIComponent(sig);
  res.json({ url, expiresAt: new Date(Date.now() + 5 * 60 * 1000).toISOString(), expiresIn: 300 });
});

app.get('/api/qalamix/templates/:id/download', (req, res) => {
  const t = templates.find(x => x.id === req.params.id);
  if (!t || !t.enabled) return res.status(404).json({ error: 'Template not found' });
  // PREMIUM templates: ONLY via a short-lived signed link (?sig=...).
  // A bare/direct URL, or a plain user Bearer token, does NOT work.
  // FREE templates: downloadable by anyone, logged in or not.
  if (t.isPremium) {
    const sig = (req.query.sig || '').toString();
    if (!sig) return res.status(403).json({ error: 'Premium template requires a signed download link — request one via the signed-url endpoint' });
    try {
      const p = jwt.verify(sig, JWT_SECRET);
      if (p.purpose !== 'template-download' || p.tid !== t.id) return res.status(403).json({ error: 'Invalid download link' });
    } catch (e) { return res.status(403).json({ error: 'Expired or invalid download link' }); }
  }
  const serveFile = templateServeFile(t);
  const fp = path.join(UPLOAD_DIR, serveFile);
  if (!fs.existsSync(fp)) return res.status(404).json({ error: 'File missing' });
  const dlName = serveFile !== t.file ? serveFile : (t.originalName || t.file);
  res.setHeader('Content-Disposition', 'attachment; filename="' + dlName + '"');
  res.sendFile(fp);
});

// Public thumbnail preview (PNG) for a template — free and premium alike,
// so the app can show what the template looks like before downloading.
// The preview is only a 480px raster; the full file stays behind the
// signed link for premium templates.
app.get('/api/qalamix/templates/:id/thumbnail', (req, res) => {
  const t = templates.find(x => x.id === req.params.id);
  if (!t || !t.enabled) return res.status(404).json({ error: 'Template not found' });
  const file = templateThumbFile(t);
  const fp = path.join(UPLOAD_DIR, file);
  if (!fs.existsSync(fp)) return res.status(404).json({ error: 'Thumbnail missing' });
  res.sendFile(fp);
});

// Layered design JSON for a template — the app opens this as editable
// layers (background + shapes + text) instead of a flat image.
// Protection mirrors the signed-url flow: FREE templates are public;
// PREMIUM templates need a logged-in premium user (or admin). No token
// -> 401, logged-in free user -> 403. A premium design is never served
// to a free user.
app.get('/api/qalamix/templates/:id/design', (req, res) => {
  const t = templates.find(x => x.id === req.params.id);
  if (!t || !t.enabled) return res.status(404).json({ error: 'Template not found' });
  if (t.isPremium) {
    const h = req.get('Authorization') || '';
    const m = h.match(/^Bearer\s+(.+)$/);
    if (!m) return res.status(401).json({ error: 'Login required for premium templates' });
    try {
      const p = jwt.verify(m[1], JWT_SECRET);
      if (p.role === 'admin') {
        if (!admins.some(a => a.username === p.sub)) return res.status(401).json({ error: 'Admin not found' });
      } else if (p.role === 'user') {
        const u = users.find(x => x.id === p.sub);
        if (!u) return res.status(401).json({ error: 'User not found' });
        if (u.blocked) return res.status(403).json({ error: 'Account blocked' });
        if (!effectivePremium(u)) return res.status(403).json({ error: 'Premium subscription required for this template' });
      } else {
        return res.status(401).json({ error: 'Invalid token' });
      }
    } catch (e) { return res.status(401).json({ error: 'Invalid or expired token' }); }
  }
  let designFile = templateDesignFile(t);
  if (!designFile && /\.svg$/i.test(t.file || '')) {
    // No design JSON yet (e.g. an older SVG upload): generate it on the fly.
    const generated = generateTemplateDesign(t.file, t.id, t.name);
    if (generated) { t.designFile = generated; persistTemplates(); designFile = generated; }
  }
  if (!designFile) return res.status(404).json({ error: 'Design not available for this template' });
  res.sendFile(path.join(UPLOAD_DIR, designFile));
});

app.get('/api/qalamix/stickers', (req, res) => {
  res.json(stickers.filter(s => s.enabled).map(s => stickerView(s, req)));
});

app.get('/api/qalamix/stickers/:id/download', (req, res) => {
  const s = stickers.find(x => x.id === req.params.id);
  if (!s || !s.enabled) return res.status(404).json({ error: 'Sticker pack not found' });
  const fp = path.join(UPLOAD_DIR, s.file);
  if (!fs.existsSync(fp)) return res.status(404).json({ error: 'File missing' });
  res.setHeader('Content-Disposition', 'attachment; filename="' + (s.originalName || s.file) + '"');
  res.sendFile(fp);
});

app.get('/api/qalamix/health', (req, res) => res.json({ ok: true, service: 'qalamix-backend' }));

// ---- Uploads ----
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase().replace(/[^a-z0-9.]/g, '') || '.bin';
    cb(null, crypto.randomUUID() + ext);
  },
});
const upload = multer({ storage, limits: { fileSize: 20 * 1024 * 1024 } });

// ---- Admin auth ----
app.post('/api/qalamix/admin/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return res.status(400).json({ error: 'username and password are required' });
  const a = admins.find(x => x.username === String(username).trim());
  if (!a || !bcrypt.compareSync(String(password), a.passwordHash)) return res.status(401).json({ error: 'Invalid username or password' });
  const token = signToken({ sub: a.username, role: 'admin' });
  res.json({ token, admin: { username: a.username } });
});

// Change the signed-in admin's own password. Requires a valid admin token;
// verifies the current password first, then stores only the new bcrypt hash.
app.post('/api/qalamix/admin/change-password', authAdmin, (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!currentPassword || !newPassword) return res.status(400).json({ error: 'currentPassword and newPassword are required' });
  if (String(newPassword).length < 6) return res.status(400).json({ error: 'New password must be at least 6 characters' });
  if (!bcrypt.compareSync(String(currentPassword), req.admin.passwordHash)) return res.status(401).json({ error: 'Current password is incorrect' });
  req.admin.passwordHash = bcrypt.hashSync(String(newPassword), 10);
  persistAdmins();
  res.json({ ok: true });
});

// ---- Admin: stats & users ----
app.get('/api/qalamix/admin/stats', authAdmin, (req, res) => {
  const today = todayStr();
  res.json({
    totalUsers: users.length,
    newToday: users.filter(u => todayStr(new Date(u.createdAt)) === today).length,
    activeToday: users.filter(u => u.lastActiveAt && todayStr(new Date(u.lastActiveAt)) === today).length,
    premiumCount: users.filter(u => effectivePremium(u)).length,
  });
});

app.get('/api/qalamix/admin/users', authAdmin, (req, res) => {
  const q = (req.query.search || '').toString().trim().toLowerCase();
  let list = [...users].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (q) list = list.filter(u => u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q));
  res.json(list.map(adminUserView));
});

// Admin creates a user directly (e.g. for a customer who can't register in-app).
// Only the bcrypt hash is stored; the password itself is never returned.
app.post('/api/qalamix/admin/users', authAdmin, (req, res) => {
  const name = (req.body.name || '').toString().trim();
  const email = (req.body.email || '').toString().trim().toLowerCase();
  const password = req.body.password ? String(req.body.password) : '';
  if (!name) return res.status(400).json({ error: 'Name is required' });
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ error: 'A valid email is required' });
  if (!password || password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
  if (users.some(u => u.email.toLowerCase() === email)) return res.status(400).json({ error: 'A user with this email already exists' });
  const now = new Date().toISOString();
  const u = { id: crypto.randomUUID(), name, email, passwordHash: bcrypt.hashSync(password, 10), premium: false, premiumUntil: null, premiumPlan: null, blocked: false, createdAt: now, lastActiveAt: null };
  users.push(u);
  persistUsers();
  res.status(201).json(adminUserView(u));
});

// Premium plans: duration in months (lifetime = no expiry). Granting premium
// with a plan sets premiumUntil from today; an explicit `until` date means
// a custom plan. Removing premium clears plan and expiry.
const PREMIUM_PLANS = { monthly: 1, quarterly: 3, halfyearly: 6, yearly: 12, lifetime: 0 };
app.post('/api/qalamix/admin/users/:id/premium', authAdmin, (req, res) => {
  const u = users.find(x => x.id === req.params.id);
  if (!u) return res.status(404).json({ error: 'User not found' });
  const premium = !!req.body.premium;
  if (!premium) {
    u.premium = false; u.premiumUntil = null; u.premiumPlan = null;
    persistUsers();
    return res.json(adminUserView(u));
  }
  const plan = String(req.body.plan || '').trim();
  const until = req.body.until || req.body.premiumUntil || null;
  if (plan && Object.prototype.hasOwnProperty.call(PREMIUM_PLANS, plan)) {
    u.premiumPlan = plan;
    if (plan === 'lifetime') u.premiumUntil = null;
    else { const d = new Date(); d.setMonth(d.getMonth() + PREMIUM_PLANS[plan]); u.premiumUntil = d.toISOString(); }
  } else if (until) {
    u.premiumPlan = 'custom';
    u.premiumUntil = new Date(until).toISOString();
  } else {
    u.premiumPlan = 'lifetime';
    u.premiumUntil = null;
  }
  u.premium = true;
  persistUsers();
  res.json(adminUserView(u));
});

app.post('/api/qalamix/admin/users/:id/block', authAdmin, (req, res) => {
  const u = users.find(x => x.id === req.params.id);
  if (!u) return res.status(404).json({ error: 'User not found' });
  u.blocked = !!req.body.blocked;
  persistUsers();
  res.json(adminUserView(u));
});

// Admin resets any user's password (e.g. when the user forgot it).
// Only the bcrypt hash is stored; the password itself is never returned.
app.post('/api/qalamix/admin/users/:id/reset-password', authAdmin, (req, res) => {
  const u = users.find(x => x.id === req.params.id);
  if (!u) return res.status(404).json({ error: 'User not found' });
  const { newPassword } = req.body || {};
  if (!newPassword || String(newPassword).length < 6) return res.status(400).json({ error: 'New password must be at least 6 characters' });
  u.passwordHash = bcrypt.hashSync(String(newPassword), 10);
  persistUsers();
  res.json(adminUserView(u));
});

app.delete('/api/qalamix/admin/users/:id', authAdmin, (req, res) => {
  const i = users.findIndex(x => x.id === req.params.id);
  if (i === -1) return res.status(404).json({ error: 'User not found' });
  users.splice(i, 1);
  persistUsers();
  res.json({ ok: true });
});

// ---- Admin: templates ----
app.get('/api/qalamix/admin/templates', authAdmin, (req, res) => {
  res.json(templates.map(t => templateView(t, req)));
});
app.post('/api/qalamix/admin/templates', authAdmin, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'file is required (multipart field "file")' });
  const name = (req.body.name || '').toString().trim() || req.file.originalname;
  const category = (req.body.category || '').toString().trim() || 'General';
  const isPremium = req.body.isPremium === true || req.body.isPremium === 'true' || req.body.isPremium === '1';
  const t = { id: crypto.randomUUID(), name, category, file: req.file.filename, originalName: req.file.originalname, mimeType: req.file.mimetype, size: req.file.size, isPremium, enabled: true, createdAt: new Date().toISOString() };
  // SVG uploads are rasterized to PNG + thumbnail right away so the app
  // can preview and open them; a failed conversion never fails the upload.
  if (/\.svg$/i.test(req.file.filename)) {
    const { pngFile, thumbFile } = rasterizeTemplateSvg(req.file.filename);
    if (pngFile) t.pngFile = pngFile;
    if (thumbFile) t.thumbFile = thumbFile;
    // Same rule for the layered design JSON: parsed from the SVG so the
    // app can open the template as editable layers; failures never fail
    // the upload.
    const designFile = generateTemplateDesign(req.file.filename, t.id, t.name);
    if (designFile) t.designFile = designFile;
  }
  templates.push(t);
  persistTemplates();
  res.status(201).json(templateView(t, req));
});
app.patch('/api/qalamix/admin/templates/:id', authAdmin, (req, res) => {
  const t = templates.find(x => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: 'Template not found' });
  if (typeof req.body.enabled === 'boolean') t.enabled = req.body.enabled;
  if (typeof req.body.name === 'string' && req.body.name.trim()) t.name = req.body.name.trim();
  if (typeof req.body.category === 'string' && req.body.category.trim()) t.category = req.body.category.trim();
  if (typeof req.body.isPremium === 'boolean') t.isPremium = req.body.isPremium;
  persistTemplates();
  res.json(templateView(t, req));
});
app.delete('/api/qalamix/admin/templates/:id', authAdmin, (req, res) => {
  const i = templates.findIndex(x => x.id === req.params.id);
  if (i === -1) return res.status(404).json({ error: 'Template not found' });
  const [t] = templates.splice(i, 1);
  persistTemplates();
  const designFile = templateDesignFile(t);
  try { fs.unlinkSync(path.join(UPLOAD_DIR, t.file)); } catch (e) { /* already gone */ }
  const { full, thumb } = templateDerivedFiles(t);
  if (full) { try { fs.unlinkSync(path.join(UPLOAD_DIR, full)); } catch (e) { /* already gone */ } }
  if (thumb) { try { fs.unlinkSync(path.join(UPLOAD_DIR, thumb)); } catch (e) { /* already gone */ } }
  if (designFile) { try { fs.unlinkSync(path.join(UPLOAD_DIR, designFile)); } catch (e) { /* already gone */ } }
  res.json({ ok: true });
});

// ---- Admin: stickers ----
app.get('/api/qalamix/admin/stickers', authAdmin, (req, res) => {
  res.json(stickers.map(s => stickerView(s, req)));
});
app.post('/api/qalamix/admin/stickers', authAdmin, upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'file is required (multipart field "file")' });
  const name = (req.body.name || '').toString().trim() || req.file.originalname;
  const category = (req.body.category || '').toString().trim() || 'General';
  const isPremium = req.body.isPremium === true || req.body.isPremium === 'true' || req.body.isPremium === '1' || req.body.isPremium === 'on';
  const s = { id: crypto.randomUUID(), name, category, file: req.file.filename, originalName: req.file.originalname, mimeType: req.file.mimetype, size: req.file.size, isPremium, enabled: true, createdAt: new Date().toISOString() };
  stickers.push(s);
  persistStickers();
  res.status(201).json(stickerView(s, req));
});
app.patch('/api/qalamix/admin/stickers/:id', authAdmin, (req, res) => {
  const s = stickers.find(x => x.id === req.params.id);
  if (!s) return res.status(404).json({ error: 'Sticker pack not found' });
  if (typeof req.body.enabled === 'boolean') s.enabled = req.body.enabled;
  if (typeof req.body.isPremium === 'boolean') s.isPremium = req.body.isPremium;
  if (typeof req.body.name === 'string' && req.body.name.trim()) s.name = req.body.name.trim();
  if (typeof req.body.category === 'string' && req.body.category.trim()) s.category = req.body.category.trim();
  persistStickers();
  res.json(stickerView(s, req));
});
app.delete('/api/qalamix/admin/stickers/:id', authAdmin, (req, res) => {
  const i = stickers.findIndex(x => x.id === req.params.id);
  if (i === -1) return res.status(404).json({ error: 'Sticker pack not found' });
  const [s] = stickers.splice(i, 1);
  persistStickers();
  try { fs.unlinkSync(path.join(UPLOAD_DIR, s.file)); } catch (e) { /* already gone */ }
  res.json({ ok: true });
});

// ---- Admin: announcements ----
app.get('/api/qalamix/admin/announcements', authAdmin, (req, res) => {
  const list = [...announcements].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  res.json(list.map(a => ({ id: a.id, title: a.title, body: a.body, createdAt: a.createdAt })));
});
app.post('/api/qalamix/admin/announcements', authAdmin, (req, res) => {
  const { title, body } = req.body || {};
  if (!title || !body) return res.status(400).json({ error: 'title and body are required' });
  const a = { id: crypto.randomUUID(), title: String(title).trim(), body: String(body).trim(), createdAt: new Date().toISOString() };
  announcements.push(a);
  persistAnnouncements();
  res.status(201).json({ id: a.id, title: a.title, body: a.body, createdAt: a.createdAt });
});
app.delete('/api/qalamix/admin/announcements/:id', authAdmin, (req, res) => {
  const i = announcements.findIndex(x => x.id === req.params.id);
  if (i === -1) return res.status(404).json({ error: 'Announcement not found' });
  announcements.splice(i, 1);
  persistAnnouncements();
  res.json({ ok: true });
});

// ---- Admin panel SPA ----
app.get(['/admin', '/admin/'], (req, res) => {
  res.sendFile(path.join(BASE_DIR, 'public', 'admin.html'));
});

app.use((req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: err.message || 'Server error' });
});

app.listen(PORT, HOST, () => {
  console.log('qalamix-backend listening on ' + HOST + ':' + PORT);
});
