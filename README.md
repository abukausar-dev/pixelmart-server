# PixelMart — Digital Product Marketplace (Backend API)

The **PixelMart API** is a modular, production-ready Express & TypeScript REST backend powering the PixelMart multi-vendor digital asset marketplace. It handles catalog discovery, strict role-based access control, authoritative server-side pricing, Stripe Checkout verification, protected digital asset delivery, MongoDB aggregation analytics, and a live database-grounded AI concierge.

- **Live API Endpoint:** https://pixelmart-server-sepia.vercel.app
- **Live Web Application:** https://pixelmart-client-rho.vercel.app
- **Client Repository:** https://github.com/abukausar-dev/pixelmart-client

---

## What It Solves

Digital marketplaces fail when pricing, ownership, or role boundaries are trusted on the client. PixelMart's backend enforces every critical guarantee at the API layer:

- **Zero-Trust Auth Bridge:** Verifies BetterAuth-issued JWTs asymmetrically via remote JWKS (`jose`) without sharing private auth secrets, then validates live user roles and account status (`active` vs `blocked`) against MongoDB on every protected request.
- **Authoritative Commerce & 90/10 Splits:** Recomputes product totals and category coupon discounts strictly from MongoDB records before initiating Stripe Checkout; increments product sales, creator payouts (90% seller / 10% platform), and coupon usage idempotently only after backend payment verification.
- **Entitlement-Gated Downloads:** Strips private asset file keys from all public product endpoints and authorizes downloads exclusively for buyers with confirmed paid orders.
- **Data Integrity Safeguards:** Automatically soft-archives products with existing paid orders on seller deletion so buyer download history never breaks, prevents sellers from reviewing their own products, enforces one verified review per purchase, and protects the sole active administrator from accidental demotion or blocking.

---

## Architecture & Data Model

The server follows a clean **modular domain architecture** (`src/modules/*`) backed by a compact, indexed **6-collection MongoDB schema**:

```text
src/
├── config/db.ts              # Serverless-safe singleton MongoDB client & auto-indexes
├── middlewares/
│   ├── auth.middleware.ts    # JWKS JWT verification + live role & blocked-user guards
│   └── error.middleware.ts   # Structured ApiError, 404, and global error handler
├── modules/
│   ├── category/             # Active categories & embedded category coupons
│   ├── product/              # Public discovery, seller CRUD, admin moderation, protected downloads
│   ├── user/                 # Profiles, wishlist, creator applications, verification badges, admin users
│   ├── review/               # Verified purchaser reviews & real-time rating aggregation
│   ├── order/                # Server-calculated checkout orders, buyer receipts & seller ledgers
│   ├── payment/              # Stripe Checkout initiation, idempotent verification & audit logs
│   ├── dashboard/            # MongoDB aggregation pipelines for Buyer, Seller & Admin analytics
│   └── ai/                   # Multi-turn Gemini AI assistant grounded in live catalog & coupons
└── scripts/seed.ts           # Idempotent database seed script
```

### Core MongoDB Collections
1. **`users`** — Accounts, RBAC roles (`buyer`, `seller`, `admin`), embedded wishlist, seller application workflow, and verified creator badge metadata.
2. **`categories`** — Curated asset categories with embedded promo coupons and usage tracking.
3. **`products`** — Approved/pending/rejected/archived digital assets, private file keys, rating summaries, and version update notes.
4. **`orders`** — Immutable order snapshots with line-item 90/10 revenue split math and coupon records.
5. **`payments`** — Sanitized gateway audit logs linked to verified Stripe transactions.
6. **`reviews`** — Verified purchaser reviews indexed uniquely by `(productId, buyerId)`.

---

## API Overview

| Domain | Base Route | Highlights |
| --- | --- | --- |
| **Health** | `GET /api/health` | Service status & uptime probe |
| **Catalog** | `/api/products`, `/api/categories` | Combined search (title, creator, format, tags), multi-filter, sort, pagination, home sections, protected `/download` |
| **Users & Creators** | `/api/users` | Featured creators, public storefronts, profile updates, wishlist, seller applications, verification badges, paginated admin user controls |
| **Orders & Payments** | `/api/orders`, `/api/payments` | Authoritative checkout creation, coupon validation, Stripe session creation & verification, buyer receipts, seller sales ledger, admin audit logs |
| **Reviews** | `/api/reviews` | Verified purchaser CRUD with automatic rating recalculation, seller read-only feed, admin moderation with required reason |
| **Analytics** | `/api/dashboard` | Pure MongoDB aggregation pipelines for Buyer, Seller, and Admin KPIs & time-series charts |
| **AI Concierge** | `POST /api/ai/chat` | Multi-turn Gemini assistant grounded in live approved products, active coupons, creators, and platform policies with anti-hallucination ID hydration |

---

## Tech Stack

| Layer | Technologies |
| --- | --- |
| **Runtime & Framework** | Node.js, Express, TypeScript |
| **Database** | MongoDB Native Driver & Aggregation Framework |
| **Security & Validation** | `jose` (JWKS JWT verification), CORS, Zod |
| **Payments & AI** | Stripe Checkout REST API, Google Gemini API (with OpenAI & deterministic fallback support) |
| **Deployment** | Vercel Serverless Functions (Fluid Compute) |

---

## Local Development

### Setup
1. Clone the repository and install dependencies:
   ```bash
   git clone https://github.com/abukausar-dev/pixelmart-server.git
   cd pixelmart-server
   pnpm install
   ```
2. Copy `.env.example` to `.env` and configure your environment variables:
   - `PORT`, `NODE_ENV`
   - `MONGODB_URI`, `DB_NAME`
   - `CLIENT_URL`, `BETTER_AUTH_URL`
   - `STRIPE_SECRET_KEY`
   - `AI_API_KEY`
3. *(Optional)* Seed sample categories, creators, products, orders, and reviews:
   ```bash
   pnpm seed
   ```
4. Start the development server:
   ```bash
   pnpm dev
   ```
5. Build for production:
   ```bash
   pnpm build
   pnpm start
   ```
