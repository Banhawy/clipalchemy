# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

ClipAlchemy turns a social-media video URL into a structured markdown **Output** (recipe, face-mask guide, DIY guide, or user-defined custom analysis). This repo is a **greenfield Next.js/pnpm/Turborepo rewrite** of an earlier Wasp/OpenSaaS app (preserved on the `archive/wasp` branch). The rewrite is in progress, tracked as slices in GitHub issues `#29`–`#42` (parent PRD `#15`), so much of the code is still placeholder (see "Current state").

Read these before making architectural decisions:
- `docs/adr/0002-rewrite-to-nextjs-monorepo.md` — target architecture and rationale (authoritative).
- `CONTEXT.md` — domain glossary. Use its terms exactly: **Analysis** (stored record), **Output** (the markdown), **Category** (user-facing grouping) vs **Analysis Type** (the technical `cooking | face-masks | diy | custom` value; every Custom Category collapses to `custom`), **Video Processor**.

## Commands

Package manager is pnpm `8.10.2` (pinned), Node 22 (`.nvmrc`), run from the repo root:

```bash
pnpm install        # also runs `prisma generate` via packages/db postinstall
pnpm dev            # turbo: all dev servers
pnpm build          # turbo: build every workspace
pnpm lint           # eslint . (flat config, typescript-eslint)
pnpm typecheck      # turbo: tsc --noEmit per workspace
pnpm test           # turbo: vitest run per workspace
pnpm format         # prettier --write
```

Per workspace / single test:

```bash
pnpm --filter @clipalchemy/web dev
pnpm --filter @clipalchemy/worker test
pnpm --filter @clipalchemy/contract exec vitest run src/index.test.ts
pnpm --filter @clipalchemy/contract exec vitest run -t "test name"
```

Database (`packages/db`; needs `DATABASE_URL` in `packages/db/.env`, see `.env.example`): `pnpm --filter @clipalchemy/db db:migrate | db:deploy | db:studio | db:generate`. `prisma generate` does not need a DB connection; `migrate`/`studio` do.

CI (`.github/workflows/ci.yml`) runs `install --frozen-lockfile` → `lint` → `build` → `test`. Note `turbo` `test`/`typecheck` depend on `^build`, so `packages/db` must generate its Prisma client first.

## Architecture

Two deploy targets sharing one typed contract:

- **`apps/web`** — Next.js 16 (App Router, React 19) deployed on **Vercel**. Planned: Auth.js v5 (magic-link + Google), Resend email, Stripe, Vercel Cron for daily stats. Triggering an analysis **enqueues a job and the UI polls the Analysis `status`**; the web tier never does video work in-process.
- **`apps/worker`** — Dockerized Node/TS HTTP service on a **Hostinger VPS behind Caddy**. Pipeline: receive signed **Upstash QStash** delivery → acquire the video through an ordered **source chain** (native `yt-dlp` first, then optional paid fallbacks Importly and/or apihut; public YouTube can skip this and go to Gemini by URL) → ffmpeg compress → Gemini via Google's direct API (structured output) → upload to Vercel Blob → write `status`/Output back to the DB. Built with `tsx` (no compile step); `Dockerfile` build context is the **repo root** (`pnpm install --filter "@clipalchemy/worker..."`).
- **`packages/db`** — shared Prisma client + schema (Neon Postgres). Exports a singleton `prisma` and re-exports all `@prisma/client` types/enums, so both apps import everything from `@clipalchemy/db`.
- **`packages/contract`** — shared Zod schemas for job dispatch, results, and Analysis status. Single source of truth for the web↔worker shape; drift should be a type error.

Analysis lifecycle: `pending → processing → complete | failed`. An Analysis exists before it has an Output.

Workspace packages are consumed as **TypeScript source** (`exports: "./src/index.ts"`), not built artifacts; their `build` scripts are just `tsc --noEmit`. TS config extends `tsconfig.base.json` (`strict`, `noUncheckedIndexedAccess`, `moduleResolution: Bundler`).

### Behaviors to preserve or fix when porting from the old app
- The old `socialMediaUrl`-uniqueness cache-hit path **skipped the credit charge** — do not port that bug (ADR 0002).
- Processor cache key was `sha256(video_url + ":" + prompt)`, so the same video under a different prompt is a cache miss.
- Shared auth secret was `X_API_KEY` (app) / `API_KEY` (processor) — same value, two names; the QStash signing model replaces this.

## Current state (verify before relying on it)

All slices #29–#42 are implemented and unit-tested, but **nothing has run against real services** (Neon, Gemini, Vercel Blob, apihut, QStash, Stripe, Google/Resend). Live verification is tracked as open checklist items in each GitHub issue, and `apps/web/README.md` + `deploy/worker/README.md` list the human setup (env vars, migrations, VPS).

Where things live:
- **Pure/injectable cores** are the unit-test target: `packages/db/src` (`status.ts` state machine, `credits.ts` gate + `completeAnalysis` charge-once, `stripe-events.ts` + `stripe-idempotency.ts`, `daily-stats.ts`, `*-queries.ts`, `custom-categories.ts`, `public-analysis.ts`) take a minimal injectable client interface that the real `PrismaClient` satisfies. Follow that style for new DB logic.
- `packages/contract`: Zod job/result/status schemas, `resolveAnalysisConfig` (the one home for Analysis Type → prompt/system instruction/response schema; `diy` returns `supported: false`), `detectPlatform`, shared form-input schemas (web has no direct zod dependency).
- `apps/worker`: `src/receiver` (signed QStash `POST /jobs`, idempotent) → `src/pipeline` (`processJob`: cache → optional YouTube-direct → `src/media` acquire/ffmpeg → Gemini → Blob). `PROCESSOR=stub` is the only way to get the stub processor. Docker image installs ffmpeg + openssl + a **pinned yt-dlp** release binary and runs as non-root.
- **Video acquisition (`apps/worker/src/media`)**: every source implements `VideoSource` (`source.ts`); `chain.ts` (`acquireVideo`) is pure orchestration: retryable failure → next source, terminal (`video_unavailable`, `video_too_large`, `unsupported_platform`, or an explicit `MediaError.terminal`) → stop, all fail → most informative error, shared time budget, per-attempt work dir removed on failure. Adapters: `ytdlp-source.ts` (spawn shell around pure `ytdlp-args.ts` + `ytdlp-errors.ts`), `importly-source.ts` (async submit → poll → signed-URL download; pure request builder/parser/classifier; written from docs, not yet run against the live API) and `apihut-source.ts` (the old scrape + download, SSRF guard kept). Settings live in `src/acquisition-config.ts` (`VIDEO_SOURCES` is an ordered comma list of `native,importly,apihut`; `IMPORTLY_API_KEY` / `APIHUT_API_KEY` optional, `YTDLP_COOKIES_FILE`, `YTDLP_PROXY`, `SOURCE_TIMEOUT_MS`, `YOUTUBE_DIRECT`, `YTDLP_UPDATE_ON_START`); the composition root is `pipeline/deps.ts`. `lib/youtube-direct.ts` (pure) plans the Gemini-by-URL path; `process-job.ts` falls back to the chain if Gemini rejects the URL. Result metadata records `source` / `downloaderVersion`; failed Analyses record `metadata.failureCode` / `failureCategory`; `/health` reports the yt-dlp version.
- `apps/web`: Auth.js v5 (JWT sessions), `lib/start-analysis.ts` (dispatch core), categories/custom categories/public share (`/c/[id]`), `/pricing` + `app/api/stripe/webhook`, `/admin` + `app/api/cron/daily-stats` (bearer `CRON_SECRET`).
- Two migrations are prepared offline (`init`, `processed_stripe_events`); none has been applied to a database.

`docs/video-analysis.md` and `docs/adr/0001-*` describe the **old Wasp + Firebase** implementation (paths like `src/categories/operations.ts`, `processVideo`); ADR 0001 is superseded. Treat them as behavioral reference for the pipeline (limits: 20MB Gemini inline cap → ffmpeg compress, 40MB download cap, `gemini-2.5-flash-lite`), not as a map of this repo.

yt-dlp gotchas (verified against 2026.10.26): `--use-extractors` entries are case-insensitive **prefix** regexes, so the allowlist in `ytdlp-args.ts` is anchored (`^youtube$`, ...) to keep `tiktok:user` / `youtube:tab` (profiles, playlists) out; the generic extractor is excluded on purpose, which means `fb.watch` and Facebook `/share/` links are unsupported natively and fall through to apihut. This yt-dlp says `No suitable extractor found for URL` (older: `Unsupported URL`); the error parser matches both. `--max-filesize` skips an oversized video with exit 0 and no file. YouTube needs a JS runtime: we pass `--js-runtimes node`. `YOUTUBE_DIRECT` is off by default: Gemini's YouTube-URL input is a preview feature and the `generateContent` + `fileData` + structured-output combination was not confirmed in the docs (only the newer Interactions API is shown), so verify it live before enabling. The macOS PyInstaller yt-dlp binary takes ~10s per cold start (Gatekeeper); the real-binary test (`media/ytdlp-integration.test.ts`, set `YTDLP_PATH`) is skipped when it is absent.

Local dev gotchas: the default ports 3000 and 8080 may be taken by unrelated processes; run the worker with `PORT=<free port>` and check `lsof -iTCP -sTCP:LISTEN`. `ffmpeg` is not required for tests (the real-ffmpeg integration test skips without it).
