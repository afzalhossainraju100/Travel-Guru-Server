# JR Tour & Travels API

REST API for JR Tour & Travels — tour packages, bookings, custom-tour quotes, payments, guides and admin tools for travel in Bangladesh.

**Stack:** Node 20+, Express 5, MongoDB (native driver), Firebase Admin (auth), Stripe (payments), Zod (validation).

## Quick start

```bash
npm install
cp .env.example .env      # fill in the values (see below)
npm run dev               # http://localhost:3000/api/health
npm test                  # integration tests on an in-memory MongoDB
```

## Environment variables

| Variable | Required | Purpose |
|---|---|---|
| `MONGODB_URI`, `DB_NAME` | yes | MongoDB connection |
| `FIREBASE_SERVICE_KEY` | yes | base64 service-account JSON — `npm run encode:firebase-key` |
| `FRONTEND_ORIGINS` | prod | comma-separated allowed origins (localhost is always allowed in dev) |
| `SUPER_ADMIN_EMAILS` | yes | verified emails that are always admin — bootstraps the first admin |
| `ADMIN_REQUEST_CODE` | yes | code travelers enter to request admin access (existing admins still approve) |
| `STRIPE_SECRET_KEY` | for card payments | `sk_test_…` from the Stripe dashboard |
| `STRIPE_WEBHOOK_SECRET` | optional | only if you add a webhook to `/api/payments/webhook` |
| `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL` | optional | any OpenAI-compatible API; free key at console.groq.com. Without it the assistant uses rule-based answers |

## Architecture (MVC)

```
index.js                 entry (local server + Vercel export)
src/
  app.js                 middleware stack: helmet, CORS allow-list, rate limits, body sanitizing
  config/                env, MongoDB connection + indexes, Firebase Admin
  middleware/            auth (verifyToken / requireAdmin), validate (zod), security, errors
  models/                collection access, booking state machine, DTO normalizers (legacy data)
  validators/            zod schemas for every request body / query
  controllers/           request handlers per resource
  services/              booking transitions, notifications, Stripe, AI agent
  routes/index.js        every endpoint with its auth level — audit access control here
scripts/                 migrate-legacy.js, encode-service-key.js
tests/                   supertest + mongodb-memory-server
```

## Authentication & roles

The client sends `Authorization: Bearer <Firebase ID token>`. `verifyToken` verifies it with Firebase Admin and loads the user profile from MongoDB; `requireAdmin` checks `role === "admin"` **on the server**. Passwords are never stored — Firebase owns credentials.

- First admin: put your (verified) email in `SUPER_ADMIN_EMAILS`.
- More admins: a traveler submits the `ADMIN_REQUEST_CODE` + reason → any admin approves/rejects in the dashboard, or promotes users directly in *Users & roles*.

## Booking workflow

```
custom:  quote_requested → quoted → pending_approval → approved → confirmed → completed
package:                            pending_approval → approved → confirmed → completed
         (pre-payment) → cancelled | rejected        quoted → declined
```

- Prices are always computed on the server (package price × travelers, or the admin's quote).
- Every transition is atomic (the update filter includes the current status) and appended to `timeline`.
- `approved` opens payment. Card payments are verified with Stripe before the booking becomes `confirmed`; admins can also record cash/bKash/Nagad/bank payments.
- Guides can be assigned once a booking is approved or confirmed. Travelers and admins get in-app notifications for every step.

## API overview

All routes are under `/api`. 🔓 public · 🔑 signed in · 🛡️ admin

| Area | Endpoints |
|---|---|
| Auth | 🔑 `POST /auth/sync` · 🔑 `GET/PATCH /users/me` |
| Packages | 🔓 `GET /packages?search&category&minPrice&maxPrice&sort&page` · 🔓 `GET /packages/:id` · 🛡️ `POST /packages` · 🛡️ `PATCH /packages/:id` · 🛡️ `PATCH /packages/:id/visibility` · 🛡️ `DELETE /packages/:id` (archives if booked) |
| Reviews | 🔓 `GET /packages/:id/reviews` · 🔑 `POST /packages/:id/reviews` (paid travelers only) · 🔑 `DELETE /packages/:id/reviews/:reviewId` |
| Bookings | 🔑 `POST /bookings` · 🔑 `POST /bookings/custom` · 🔑 `GET /bookings/mine` · 🔑 `GET /bookings/:id` · 🔑 `POST /bookings/:id/quote/accept` · `/quote/decline` · `/cancel` |
| Payments | 🔑 `POST /payments/create-intent` · 🔑 `POST /payments/confirm` · `POST /payments/webhook` (Stripe-signed) |
| Wishlist | 🔑 `GET /wishlist` · `GET /wishlist/ids` · `PUT/DELETE /wishlist/:packageId` |
| Notifications | 🔑 `GET /notifications` · `PATCH /notifications/:id/read` · `POST /notifications/read-all` |
| Blogs | 🔓 `GET /blogs` · 🛡️ `POST/PATCH/DELETE /blogs/:id` |
| Admin access | 🔑 `POST /admin-requests` · 🔑 `GET /admin-requests/mine` |
| AI assistant | 🔓 `POST /ai/chat` (uses the traveler's bookings when signed in) |
| Admin | 🛡️ `GET /admin/stats` · `GET /admin/users` · `PATCH /admin/users/:id/role` · `GET /admin/bookings` · `POST /admin/bookings/:id/{quote,approve,reject,assign-guide,complete,offline-payment}` · `GET/POST/PATCH/DELETE /admin/guides` · `GET /admin/admin-requests` · `POST /admin/admin-requests/:id/{approve,reject}` |

## Upgrading existing data

Profiles created by the old app are linked automatically on the user's next sign-in (verified email required) and their plaintext `password` field is removed. To clean everything at once:

```bash
npm run migrate:legacy            # dry run — prints counts only
npm run migrate:legacy -- --apply # removes stored passwords, normalizes emails & old bookings
```

## Deploying to Vercel

`vercel.json` routes everything to `index.js`. Set all env vars in the Vercel project (including `FRONTEND_ORIGINS` with your client URL). Rate limiting is in-memory per instance — move to a shared store (e.g. Upstash Redis) when traffic grows.
