---
status: superseded by ADR-0002
---

> **Superseded by [ADR 0002](./0002-rewrite-to-nextjs-monorepo.md).** The *decision* below — keep video processing in a standalone service, separate from the web tier — still holds and was re-derived from first principles in the rewrite. What changed: the **reasons** stated here (Firebase AI/Storage native, reusable across clients) are no longer why. The actual durable reason is that a ~200s, 2GiB, ffmpeg-bound job cannot run in the web request path. Firebase is being removed entirely; the Processor moves to a Dockerized worker (Hostinger VPS) fed by QStash, using Gemini's direct API and Vercel Blob.

# Offload video processing to a standalone Firebase function

The core capability — turning a social-media video into an Analysis — runs in a **separate Firebase Cloud Function** (`processVideo`, in the `firebase` repo), not in the Wasp server. The Wasp action `generateVideoAnalysis` resolves a prompt and makes a single authenticated HTTP POST to the function's Cloud Run URL, then persists what comes back.

We did this for two reasons: (1) the processor leans natively on **Firebase AI (Gemini)** and **Firebase Storage** for inference, video/thumbnail hosting, and result caching — wiring those GCP SDKs and credentials into the Fly.io-hosted Wasp web server would be awkward; and (2) the processor is meant to be a **reusable video→analysis service** callable by clients beyond this app (e.g. n8n workflows in the same Firebase project).

## Considered options

- **In the Wasp server** — rejected: heavy ffmpeg compression, 2GiB memory, and ~200s runtimes don't belong in the always-on web server, and it would couple the GCP/Gemini stack into the app.
- **A queue + worker** — rejected as overkill for current volume; the synchronous HTTP call is simpler and the function already caches to absorb repeats.
- **Standalone Firebase function (chosen)** — keeps the GCP-native work where the SDKs live and leaves the boundary reusable.

## Consequences

- The app treats analysis as an opaque remote call; the request/response contract (see [video-analysis.md](../video-analysis.md)) is the integration's source of truth and must be kept in sync across two repos.
- The shared auth secret is named `X_API_KEY` in the app and `API_KEY` in the function — same value, two names.
- Failures (scrape timeouts, oversized video, AI errors) surface to the user as a thrown error in the action; the function returns structured error codes the app currently does not branch on.
