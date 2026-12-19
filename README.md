# Liberty Foods — Online Store & Admin Portal

Customer storefront and Admin DB management system built with Express, dual SQLite (local) / Neon Postgres (production) database adapter, Vercel Blob image uploads, Paystack Checkout, live geolocation delivery address detection, cross-device cart sync, and Google Sign-In.

## Local Development

```bash
npm install
cp .env.example .env   # then fill in JWT_SECRET and Paystack keys
npm start
```

- **Shop Portal**: `http://localhost:3000`
- **Admin Portal**: `http://localhost:4000`

Locally (when `DATABASE_URL` is unset), both portals share `HTML/data/libertyfoods.db`.

## Deploying Two Linked Portals to Vercel

Connect this GitHub repository to **two separate Vercel projects** (`Node.js` 26.x, auto-detected via `server.js` + `public/`) and link them to one shared **Neon Postgres** database + **Vercel Blob** store:

### Step 1: Create Shared Storage in Vercel
1. In Vercel Dashboard -> **Storage** -> **Create Database** -> **Neon (Serverless Postgres)** -> click **Connect Project** and connect **both** your Shop and Admin projects (this sets `DATABASE_URL` on both).
2. In Vercel Dashboard -> **Storage** -> **Create Database** -> **Blob** (Public) -> click **Connect Project** and connect your **Admin** project (and Shop if needed; sets `BLOB_READ_WRITE_TOKEN`).

### Step 2: Shop Portal (Vercel Project 1)
Environment Variables:
- `PORTAL_MODE` = `shop`
- `NODE_ENV` = `production`
- `JWT_SECRET` = strong 64-char random hex secret
- `PAYMENT_SECRET_KEY` = Paystack Secret Key
- `PAYSTACK_PUBLIC_KEY` = Paystack Public Key
- `GOOGLE_CLIENT_ID` = *(optional)* Google OAuth Web Client ID
- `ALLOWED_SHOP_ORIGINS` = *(optional)* comma-separated custom domains (`https://shop.example.com`)

### Step 3: Admin Portal (Vercel Project 2)
Environment Variables:
- `PORTAL_MODE` = `admin`
- `NODE_ENV` = `production`
- `JWT_SECRET` = strong 64-char random hex secret
- `ADMIN_EMAIL` = admin email (e.g. `admin@libertyfoods.com`)
- `ADMIN_PASSWORD` = strong admin password (seeded automatically on initial database creation)
- `ALLOWED_ADMIN_ORIGINS` = *(optional)* comma-separated custom admin domains
- `ADMIN_ALLOWED_IPS` = *(optional)* comma-separated IP allowlist to restrict admin access by IP
