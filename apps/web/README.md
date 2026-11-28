# @clipalchemy/web

Next.js 16 (App Router) front end, deployed on Vercel. Auth is Auth.js v5
(`next-auth@beta`) with the Prisma adapter: passwordless magic-link (Resend) and
Google OAuth, JWT sessions.

```bash
pnpm --filter @clipalchemy/web dev        # next dev
pnpm --filter @clipalchemy/web build
pnpm --filter @clipalchemy/web typecheck
pnpm --filter @clipalchemy/web test
```

Routes: `/` (landing), `/signin`, `/signin/check-email`, `/account` (protected),
`/api/auth/[...nextauth]`.

## Human setup (HITL)

Sign-in cannot work until these external pieces exist. None of this is automated.

- [ ] **Database**: create the Neon database and set `DATABASE_URL` in `apps/web/.env.local`
      (and `packages/db/.env` for Prisma CLI). Apply migrations:
      `pnpm --filter @clipalchemy/db db:deploy`.
- [ ] **AUTH_SECRET**: generate with `npx auth secret` (or `openssl rand -base64 33`) and set it.
- [ ] **Google OAuth client** (Google Cloud Console → APIs & Services → Credentials → OAuth client ID,
      type "Web application"). Add authorized redirect URIs:
  - `http://localhost:3000/api/auth/callback/google`
  - `https://<production-domain>/api/auth/callback/google`

  Set `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET`.
- [ ] **Resend**: verify a sending domain, create an API key → `AUTH_RESEND_KEY`; set `EMAIL_FROM`
      to an address on that verified domain (e.g. `ClipAlchemy <login@yourdomain.com>`).
- [ ] **Vercel**: add the same variables to the Vercel project (Production + Preview). Set `AUTH_URL`
      only if the inferred host is wrong.
- [ ] **Smoke test**: sign in with a magic link and with Google, reload (session persists),
      visit `/account`, sign out.

See `.env.example` for the full variable list. Never commit real values.

## Payments: Stripe (HITL)

Routes: `/pricing` (public; sign-in required to purchase), server actions in
`app/actions/billing.ts` (`startCheckout`, `openCustomerPortal`), webhook at
`POST /api/stripe/webhook`. Plans: `hobby` and `pro` (monthly subscriptions → unlimited analyses),
`credits10` (one-time, +10 credits). Real Checkout / portal / webhook behaviour has **not** been
verified without keys and products; walk through the checklist below.

### Human setup (HITL): Stripe

- [ ] **Products & prices** (Stripe dashboard → Product catalogue, test mode first): create
      *Hobby* (recurring, monthly), *Pro* (recurring, monthly) and *10 Credits* (one-time).
      Match the prices shown in `lib/stripe/plans.ts` (`$3.99`, `$9.99`, `$5.00`) or edit that copy.
      Each product needs exactly ONE price (the webhook rejects multi-line-item events).
- [ ] **Env vars**: set `STRIPE_SECRET_KEY`, `STRIPE_PRICE_ID_HOBBY`, `STRIPE_PRICE_ID_PRO`,
      `STRIPE_PRICE_ID_CREDITS10` (the `price_...` ids) and `NEXT_PUBLIC_APP_URL` in
      `apps/web/.env.local` and on Vercel. Optional: `STRIPE_AUTOMATIC_TAX=true` once Stripe Tax is set up.
- [ ] **Apply the migration** `..._processed_stripe_events` (webhook idempotency):
      `pnpm --filter @clipalchemy/db db:deploy`.
- [ ] **Webhook endpoint** (Developers → Webhooks → Add endpoint):
      `https://<production-domain>/api/stripe/webhook`, events: `checkout.session.completed`,
      `invoice.paid`, `customer.subscription.updated`, `customer.subscription.deleted`.
      Copy the signing secret into `STRIPE_WEBHOOK_SECRET`. Without it the route returns 500 and
      processes nothing.
- [ ] **Customer portal**: Settings → Billing → Customer portal → activate it (allow cancelling and
      switching between the Hobby/Pro prices) in both test and live mode.
- [ ] **Local testing**: `stripe listen --forward-to localhost:3000/api/stripe/webhook`, put the
      printed `whsec_...` in `STRIPE_WEBHOOK_SECRET`, then buy with test card `4242 4242 4242 4242`.
      `stripe trigger invoice.paid` is not enough on its own: the fixture's price id is not one of ours.
- [ ] **Smoke test**: subscribe (Account shows the plan and "Unlimited"), open *Manage subscription*,
      cancel (status → `cancel_at_period_end`, still unlimited), buy credits (+10 once even if the
      event is redelivered: Developers → Webhooks → resend).
