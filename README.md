# ClipAlchemy

Turn videos from social platforms into detailed, actionable content (recipes, face-mask
instructions, DIY guides, or user-defined custom analyses).

This is the Next.js monorepo rewrite of ClipAlchemy. See [`docs/adr/0002-rewrite-to-nextjs-monorepo.md`](docs/adr/0002-rewrite-to-nextjs-monorepo.md)
for the architecture and rationale, and [`CONTEXT.md`](CONTEXT.md) for the domain glossary.
The previous Wasp/OpenSaaS implementation is preserved on the `archive/wasp` branch.

## Layout

```
apps/
  web/        Next.js app (Vercel)
  worker/     Dockerized Node/TS video processor (Hostinger VPS, behind Caddy)
packages/
  db/         Shared Prisma client + schema (Neon Postgres)
  contract/   Shared Zod job/result/status types
```

## Prerequisites

- Node `>=20` (see `.nvmrc` → 22)
- pnpm `8.10.2` (pinned via `packageManager`)
- A Postgres connection string in `packages/db/.env` (`DATABASE_URL`) for DB work

## Commands

```bash
pnpm install        # install all workspaces (runs prisma generate)
pnpm dev            # run all dev servers (turbo)
pnpm build          # build every workspace
pnpm lint           # lint the whole monorepo
pnpm test           # run all tests (vitest)
pnpm typecheck      # typecheck every workspace
```

Per-workspace: `pnpm --filter @clipalchemy/web dev`, etc.

## Status

Greenfield rewrite in progress, tracked as slices in GitHub issues `#29`–`#42`
(parent PRD: `#15`).
