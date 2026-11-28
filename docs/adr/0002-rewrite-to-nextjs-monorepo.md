---
status: accepted
---

# Rewrite ClipAlchemy from Wasp/OpenSaaS to a Next.js monorepo

We are rewriting the app from Wasp (OpenSaaS template) to a Next.js monorepo, big-bang, while it is still pre-launch (1 user, 6 analyses, 0 paying customers — no production traffic to protect). The drivers: Wasp's DSL/generated-code model is opaque to work in, velocity is much higher in a familiar React/Next.js stack, and we want the Vercel ecosystem without Wasp's version treadmill. We explicitly accept that a stack change does **not** fix code quality — that is a discipline goal carried into the new repo, not a side effect of the move.

Feature parity is preserved (auth, core video analysis, payments/credits, admin/analytics, file upload). The one capability that is re-implemented rather than ported is the video Processor, which is being taken off Firebase entirely (see "Processing" below and [ADR 0001](./0001-offload-video-processing-to-firebase.md), now superseded).

## Target architecture

**Monorepo** (Turborepo/pnpm), new repo; the Wasp app is archived.

- `apps/web` — Next.js on **Vercel**. Auth.js v5 with **magic-link + Google** (passwordless — no hashing/verification/reset to maintain). **Resend** for email. **Stripe** ported over largely as-is. Daily-stats job → **Vercel Cron**. Triggering an analysis enqueues a job and the UI **polls** the Analysis `status`.
- `apps/worker` — Dockerized Node/TS service on a **Hostinger VPS**, behind **Caddy** (automatic TLS) at a worker subdomain. Receives signed **Upstash QStash** deliveries. Runs the pipeline: scrape (apihut) → ffmpeg compress → **Gemini via Google's direct AI API** (structured output) → upload artifacts → write `status`/Output back to the database.
- `packages/db` — shared **Prisma** client/schema (ported near-verbatim; `Analysis` gains a `pending → processing → complete → failed` lifecycle).
- `packages/contract` — shared **Zod** job + result types, imported by both `web` and `worker`.

**Data plane:** **Neon** Postgres, **Vercel Blob** for videos/thumbnails/analysis cache, **Upstash QStash** as the queue.

## Considered options

- **Stay on Wasp / refactor in place** — rejected: doesn't address the DSL/velocity/ecosystem pain that motivated the change.
- **Single Next.js app on a long-running Node host** — viable and simpler, but gives up the Vercel-native web experience we want; the heavy media work is the only reason a plain Vercel deploy doesn't suffice.
- **ffmpeg inside Vercel serverless (Fluid Compute)** — rejected: bundle-size, CPU, `/tmp`, and duration limits make ~200s video work fragile.
- **Vercel web + separate container worker (chosen)** — keeps the web tier serverless and Vercel-native while the long, memory-heavy ffmpeg+AI job runs on a host built for it.

## Consequences

- **The Processor separation was vindicated, not removed.** The async web+worker split re-derives ADR 0001's separation from first principles. The real reason was never Firebase — it was that a 200s/2GiB/ffmpeg job cannot live in the web request path. ADR 0001's original rationale (Firebase AI/Storage native, reusable across clients) is obsolete.
- **Analysis is now asynchronous.** It has a lifecycle and exists before it has an Output; all UI that previously awaited a result must poll. The `socialMediaUrl`-uniqueness dedup and the credit-charge timing both need re-examination against the job model (the old cache-hit path skipped the credit charge — do not port that bug).
- **We own worker uptime.** The VPS has no managed failover; QStash retries absorb transient outages, but sustained downtime stalls all analysis. Railway/Render remain a drop-in fallback since the worker is just a Docker image.
- **Two deploy targets, one contract.** `packages/contract` is the single source of truth for the job shape; divergence is now a type error rather than a silent cross-repo drift.
