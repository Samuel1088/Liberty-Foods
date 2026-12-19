# Liberty Foods — Online Store & Admin Portal

Customer storefront and Admin DB management system built with Express, `node:sqlite`, Paystack Checkout, live geolocation delivery address detection, cross-device cart sync, and Google Sign-In.

## Local Development

```bash
npm install
cp .env.example .env   # then fill in JWT_SECRET and Paystack keys
npm start
```

- **Shop Portal**: `http://localhost:3000`
- **Admin Portal**: `http://localhost:4000`

## Deploying Two Isolated Portals to Vercel

Connect this GitHub repository to **two separate Vercel projects** (`Node.js` 26.x, default framework detection via `server.js` + `public/`):

### 1. Shop Portal (Vercel Project 1)
Set these **Environment Variables** in Vercel Project Settings:
- `PORTAL_MODE=shop`
- `NODE_ENV=production`
- `JWT_SECRET` — strong 64-char random hex secret (same secret is NOT required across portals, keep each project secret distinct or identical if desired)
- `PAYMENT_SECRET_KEY` — Paystack Secret Key
- `PAYSTACK_PUBLIC_KEY` — Paystack Public Key
- `GOOGLE_CLIENT_ID` — (optional) Google OAuth Web Client ID
- `ALLOWED_SHOP_ORIGINS` — (optional) comma-separated custom domains (`https://shop.example.com`)

### 2. Admin Portal (Vercel Project 2)
Set these **Environment Variables** in Vercel Project Settings:
- `PORTAL_MODE=admin`
- `NODE_ENV=production`
- `JWT_SECRET` — strong 64-char random hex secret
- `ADMIN_EMAIL` — admin account email (e.g. `admin@libertyfoods.com`)
- `ADMIN_PASSWORD` — strong admin account password (seeded automatically on cold start)
- `ALLOWED_ADMIN_ORIGINS` — (optional) comma-separated custom admin domains
- `ADMIN_ALLOWED_IPS` — (optional) comma-separated IP allowlist to restrict admin access by IP

> **Note on Serverless Persistence (`/tmp` fallback):** On Vercel, local SQLite writes to `/tmp/libertyfoods.db` and image uploads write to `/tmp/libertyfoods-uploads`. Seeded catalog products and `ADMIN_EMAIL` / `ADMIN_PASSWORD` work out of the box, while runtime database mutations and uploaded files are ephemeral across serverless cold starts until connected to a hosted database (e.g., Turso/Neon Postgres) and object storage (e.g., Vercel Blob).
