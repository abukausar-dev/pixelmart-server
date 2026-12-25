# PixelMart — Backend API Server

**PixelMart** is a curated multi-vendor Digital Product Marketplace (Assignment-10_CAT_0006) where independent creators sell UI kits, website templates, source-code packages, vector graphics, guides, and presentation kits with backend-verified Stripe checkout and protected instant digital downloads.

- **Live API URL:** https://pixelmart-server-sepia.vercel.app
- **Live Client URL:** https://pixelmart-client-rho.vercel.app

---

## Key Features & Architecture

- **Strictly 6 Core MongoDB Collections:** `users`, `categories`, `products`, `orders`, `payments`, and `reviews` — with strategic full-text, compound, and unique indexes created automatically on boot (`src/config/db.ts`).
- **Role-Based Access Control (3 Roles):** `buyer`, `seller`, and `admin` enforced server-side on every protected route (`verifyToken`, `verifyAdmin`, `verifySeller`, `verifyBuyer`).
- **Challenge 1 & 2 — Combined Search, Multi-Filter, Sort & Pagination:** `GET /api/products` supports `q`, `category`, `minPrice`, `maxPrice`, `rating`, `fileType`, `sort`, and pagination (`totalCount`, `currentPage`, `totalPages`, `pageSize`). Paginated Admin tables on `/api/users/admin/all`, `/api/products/admin/all`, `/api/orders/admin/all`, `/api/payments/admin/all`, and `/api/reviews/admin/all`.
- **Challenge 3 — Pure MongoDB Aggregation Pipelines:** `/api/dashboard/buyer`, `/api/dashboard/seller`, and `/api/dashboard/admin` compute all KPIs, 90/10 creator earnings, monthly revenue charts, user registration trends, and category distributions directly in MongoDB.
- **Challenge 4 — BetterAuth JWKS → Express JWT Verification:** Stateless cryptographic JWT verification backed by live MongoDB user & `blocked` status validation.
- **Backend-Verified Stripe Checkout:** Authoritative server-side cart pricing, embedded category coupon validation (`categories.coupons[]`), idempotent `totalSales` & coupon usage increment, sanitized `payments` audit logs (zero card secrets), and ownership-verified protected downloads (`GET /api/products/:id/download`).
- **AI Product Concierge & Multi-Turn Chatbot:** `POST /api/ai/chat` and `POST /api/ai/recommendations` ground Gemini 3.5 Flash Lite (or OpenAI) in live approved MongoDB products, active categories, coupons, and verified creators with anti-hallucination ID hydration and a deterministic fallback.
- **5 Optional Differentiators (Embedded — Zero Extra Collections):** Wishlist (`users.wishlist[]`), 3-Product Compare, Category Coupons (`categories.coupons[]`), Verified Creator Badges (`users.sellerVerification`), and Product Version Update Notes (`products.updateNotes[]`).

---

## Challenge 4: BetterAuth JWKS → Express Verification Flow

1. User authenticates on `pixelmart-client` via **BetterAuth** (Email/Password or Google OAuth) configured with the `jwt()` plugin.
2. Client calls `authClient.token()` to retrieve a signed JWT and attaches `Authorization: Bearer <token>` on requests to `pixelmart-server`.
3. Express `verifyToken` middleware (`src/middlewares/auth.middleware.ts`):
   - Fetches and caches public signing keys from `${BETTER_AUTH_URL}/api/auth/jwks` using `jose` (`createRemoteJWKSet` + `jwtVerify`).
   - Validates signature and expiration (`401 Unauthorized` if missing, invalid, or expired).
   - Queries MongoDB `users` by token email (never trusting client-provided roles or IDs).
   - Immediately rejects accounts with `status === "blocked"` (`403 Forbidden`).
   - Attaches trusted `{ _id, email, name, role, status }` to `req.user`.
4. Dedicated role middlewares (`verifyAdmin`, `verifySeller`, `verifyBuyer`) enforce least-privilege RBAC (`403 Forbidden` on role mismatch).

---

## Installed NPM Packages

### Production Dependencies
- `express` (`^5.3.0`) — HTTP web framework & modular routing
- `mongodb` (`^7.10.1`) — Official MongoDB Node.js driver & Aggregation Pipelines
- `jose` (`^6.3.1`) — Remote JWKS fetching and JWT signature verification
- `cors` (`^2.8.6`) — Normalized origin CORS middleware
- `dotenv` (`^18.0.10`) — Environment variable loading
- `zod` (`^4.6.7`) — Runtime schema validation

### Development Dependencies
- `typescript` (`^7.1.2`), `tsx` (`^4.23.16`), `nodemon` (`^3.1.14`), `@types/express`, `@types/cors`, `@types/node`

---

## Local Setup & Scripts

1. Copy `.env.example` to `.env` and fill in your values.
2. Install dependencies and seed realistic marketplace data:
   ```bash
   pnpm install
   pnpm seed
   pnpm dev
   ```
3. Build for production:
   ```bash
   pnpm build
   pnpm start
   ```

## Render Deployment Configuration
- **Build Command:** `pnpm install && pnpm build`
- **Start Command:** `pnpm start`
- **Health Check Path:** `/api/health`
- **Required Env Vars:** `MONGODB_URI`, `DB_NAME`, `CLIENT_URL`, `BETTER_AUTH_URL`, `STRIPE_SECRET_KEY`, `AI_API_KEY`, `NODE_ENV=production`
