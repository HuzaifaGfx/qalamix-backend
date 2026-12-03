# Qalamix Backend

Qalamix app ka online backend + admin panel API (Node.js + Express).

Live: https://api.traceverisys.com/admin (admin panel) — API base: `https://api.traceverisys.com/api/qalamix`

## Kya hai isme

- **User auth** — phone app se register/login (`POST /api/qalamix/auth/register`, `/login`), JWT (30 din)
- **Templates** — server-side catalog; free templates seedha download, premium templates sirf logged-in premium user ko short-lived signed link se (`/templates/:id/signed-url`). Templates SVG mein store hote hain, lekin app ko PNG serve hota hai: server `rsvg-convert` (librsvg2-bin) se har SVG ko 1080px PNG + 480px thumbnail mein rasterize karta hai (`/templates/:id/thumbnail` preview ke liye, `/templates/:id/download` full file ke liye) — Flutter app SVG decode nahi kar sakta, is liye preview aur open dono ke liye PNG zaroori hai. Naye SVG upload par PNG + thumbnail upload ke waqt hi ban jate hain.
- **Sticker packs** — server se download
- **Announcements** — admin panel se sab users ko
- **Admin panel** — users list + search, block/delete, premium on/off with expiry, template upload (free/premium), sticker-pack upload, dashboard stats, announcements

## Run

```bash
npm install
node index.js        # port 3020 (PORT env se badal sakte hain)
```

Admin account banane ke liye (password stdin se, min 12 chars, sirf hash save hota hai):

```bash
printf '%s' '<password>' | node seed-admin.js admin
```

## Data

JSON files mein save hota hai (`data/` — repo mein nahi hai): `users.json`, `admins.json`, `templates.json`, `stickers.json`, `announcements.json`, `jwt-secret.txt` (server par generate hota hai, 0600).

## Deploy

Contabo server par systemd service `qalamix-backend` (port 3020); Apache `/api/qalamix/*` aur `/admin` ko is service par reverse-proxy karta hai. Uploads `uploads/` mein hain.
