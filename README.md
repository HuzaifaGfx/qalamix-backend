# Qalamix Backend

Qalamix app ka online backend + admin panel API (Node.js + Express).

Live: https://api.traceverisys.com/admin (admin panel) — API base: `https://api.traceverisys.com/api/qalamix`

## Kya hai isme

- **User auth** — phone app se register/login (`POST /api/qalamix/auth/register`, `/login`), JWT (30 din)
- **Templates** — server-side catalog; free templates seedha download, premium templates sirf logged-in premium user ko short-lived signed link se (`/templates/:id/signed-url`). Templates SVG mein store hote hain, lekin app ko PNG serve hota hai: server `rsvg-convert` (librsvg2-bin) se har SVG ko 1080px PNG + 480px thumbnail mein rasterize karta hai (`/templates/:id/thumbnail` preview ke liye, `/templates/:id/download` full file ke liye) — Flutter app SVG decode nahi kar sakta, is liye preview aur open dono ke liye PNG zaroori hai. Naye SVG upload par PNG + thumbnail upload ke waqt hi ban jate hain.
- **Layered template designs** — har template ke saath ek design JSON bhi hota hai (`tpl-XX.design.json`, SVG se derive hota hai) jo app mein editable layers ke tor par khulta hai — flat image nahi, balkay background + shapes + text layers. Endpoint: `GET /api/qalamix/templates/:id/design`. Protection signed-url jaisi hai: free templates public, premium templates sirf logged-in premium user ya admin ko (no token → 401, free user → 403). Design JSON format (v1):
  ```json
  { "version": 1, "templateId": "<template id>", "name": "<template name>",
    "page": { "width": 800, "height": 1000, "backgroundColor": "#F59E0B" },
    "layers": [
      { "id": "deco-circle-1", "name": "Circle accent", "type": "shape", "shapeKind": "circle",
        "x": 470, "y": -30, "width": 360, "height": 360, "textColor": "#7C3AED", "opacity": 0.35 },
      { "id": "frame", "name": "Frame", "type": "shape", "shapeKind": "rect",
        "x": 40, "y": 40, "width": 720, "height": 920, "borderRadius": 24,
        "textColor": "transparent", "shapeStrokeColor": "#ffffff", "shapeStrokeWidth": 4, "opacity": 0.5 },
      { "id": "text-1", "name": "Title line 1", "type": "text",
        "x": 40, "y": 372, "width": 720, "height": 87, "text": "Simple Birthday",
        "fontFamily": "PlusJakartaSans", "fontSize": 58, "fontWeight": 700,
        "textAlign": "center", "textColor": "#ffffff", "opacity": 1 }
    ] }
  ```
  Mapping: SVG ka background `<rect>` → `page.backgroundColor`; `<circle>` → `shape`/`circle` layer (x/y = center − radius); border `<rect fill="none">` → `frame` layer; har `<text>` → `text` layer (x=40, width=720, centered; y = baseline − font-size, height = font-size × 1.5; bold → fontWeight 700). Arabic text wali layer mein `isRtl: true`, `fontFamily: "NotoNastaliqUrdu"`, `lineHeight: 2.0` hota hai. Naye SVG upload par design JSON bhi auto-generate hota hai (PNG + thumbnail ke saath); template delete par design JSON bhi delete hoti hai. Template list (`templateView`) mein `designUrl` bhi milta hai.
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
