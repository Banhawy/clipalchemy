# Worker deploy (Hostinger VPS + Caddy)

Deploys `apps/worker` (signed QStash receiver + the real media → Gemini → Blob pipeline) as a Docker container
behind Caddy, which terminates TLS automatically. See ADR 0002 and issues #34–#36.

> **Authoring note:** `apps/worker/Dockerfile` was built (`docker build -f apps/worker/Dockerfile .`) and the image
> smoke-tested locally with `PROCESSOR=stub` and dummy env (health 200, unsigned `/jobs` 401, non-root user, Prisma
> engine present, SIGTERM → clean exit in ~1s). `docker-compose.yml` and the `Caddyfile` were **not** run, and the
> Caddyfile was not validated: expect to debug those on first deploy (`docker compose config` first).
> Real Gemini / Vercel Blob / apihut / QStash / Neon behaviour has **not** been exercised with real credentials.

## Wire contract (what the worker expects)

- Web publishes with `@upstash/qstash` to `POST {WORKER_URL}/jobs`, JSON body = `JobRequestSchema`
  (`@clipalchemy/contract`), `retries: 3`. QStash signs each delivery (`Upstash-Signature`).
- The worker verifies the signature against the **raw body**, validates the job, drives the Analysis
  lifecycle in Neon (`pending → processing → complete | failed`) and answers:

  | Status | Meaning | QStash |
  | --- | --- | --- |
  | 200 | handled (complete, failed, or duplicate delivery no-op) | done |
  | 400 / 422 | malformed job / unknown Analysis (sent with `Upstash-NonRetryable-Error: true`) | discard |
  | 401 | missing/invalid signature (no side effects) | retries, then DLQ |
  | 500 | DB/infra error | retries |

  A redelivery while an Analysis is still `processing` **re-runs** the job (so a crashed worker doesn't strand
  it); completion/charging is idempotent.

## Worker environment

| Variable | Required | Notes |
| --- | --- | --- |
| `DATABASE_URL` | yes | Neon **pooled** connection string. |
| `QSTASH_CURRENT_SIGNING_KEY` | yes | QStash console → Signing Keys. |
| `QSTASH_NEXT_SIGNING_KEY` | yes | Same page; both keys are needed so rotation never drops deliveries. |
| `GEMINI_API_KEY` | yes\* | Google AI Studio key for the direct Gemini API. |
| `BLOB_READ_WRITE_TOKEN` | yes\* | Vercel Blob read/write token for the store holding videos, thumbnails and the analysis cache. |
| `IMPORTLY_API_KEY` | no | Enables the Importly **fallback** source (pay-as-you-go, [importly.io](https://www.importly.io); $3 free credit on signup). See [Video acquisition](#video-acquisition-native-yt-dlp-first). |
| `APIHUT_API_KEY` | no | Enables the apihut fallback source (flat monthly plan). Leave both keys unset to run native-only. |
| `GEMINI_MODEL` | no | Defaults to `gemini-2.5-flash-lite`. |
| `PROCESSOR` | no | Unset / `real` = the real pipeline (default). `stub` = hard-coded "Stub analysis" Output after ~4s; for smoke tests without AI keys. Any other value is a startup error. |
| `PORT` | no | Defaults to `8080`. Compose pins it to `8080`; Caddy proxies to that. |
| `WORKER_URL` | recommended | Public origin, e.g. `https://worker.yourdomain.com` (no path). When set, a signature minted for a different endpoint of your QStash account is rejected. Same value as on Vercel. |

\* Required unless `PROCESSOR=stub`. The worker **exits at startup naming every missing required variable**
(e.g. `missing required env var(s): GEMINI_API_KEY, BLOB_READ_WRITE_TOKEN`), so a mis-set
`.env.worker` shows up immediately in `docker compose logs worker` rather than on the first job.

Charging: a completion with `metadata.cached === true` (served from the Blob analysis cache, keyed by
`sha256(video_url + ":" + prompt)`) is never charged; failures are never charged; a retried delivery charges once.
`diy` is not implemented yet: such jobs end `failed` (`unsupported_type`) without touching media or AI.

## Human setup (HITL) checklist

Everything below needs a human with access to Hostinger, DNS, Upstash and Vercel.

- [ ] **1. DNS.** Create an `A` record `worker` → the VPS public IPv4 (and `AAAA` if the VPS has IPv6) at your DNS
  provider. Wait for it to resolve: `dig +short worker.yourdomain.com`. Caddy cannot get a certificate until it does.
- [ ] **2. Firewall.** Allow inbound TCP 80 and 443 (and UDP 443 for HTTP/3) on the VPS / Hostinger firewall.
  Port 8080 should **not** be open — only Caddy reaches the worker.
- [ ] **3. Docker.** On the VPS, install Docker Engine + the Compose plugin
  (https://docs.docker.com/engine/install/). Verify `docker compose version`.
- [ ] **4. Get the code.** `git clone <repo> clipalchemy && cd clipalchemy` (the Docker build context is the
  **repo root**, not `apps/worker`; the compose file already points at it). The root `.dockerignore` keeps the
  context to the root manifests, `packages/` and `apps/worker/`, and excludes all `.env*` files.
- [ ] **5. QStash project.** In the Upstash console create/select a QStash project; copy the **token**,
  **current signing key** and **next signing key**.
- [ ] **6. Env files (never committed).**
  ```sh
  cd deploy/worker
  cat > .env <<'ENV'
  WORKER_DOMAIN=worker.yourdomain.com
  ENV
  cat > .env.worker <<'ENV'
  DATABASE_URL=postgresql://...            # Neon
  QSTASH_CURRENT_SIGNING_KEY=...
  QSTASH_NEXT_SIGNING_KEY=...
  GEMINI_API_KEY=...
  BLOB_READ_WRITE_TOKEN=...
  IMPORTLY_API_KEY=...                     # optional fallback source (omit both keys to run native-only)
  # APIHUT_API_KEY=...                     # optional second fallback
  WORKER_URL=https://worker.yourdomain.com
  # PROCESSOR=stub                         # uncomment ONLY for the stub smoke test below
  ENV
  chmod 600 .env .env.worker
  ```
  Both names are covered by the repo's `.gitignore` (`.env`, `.env.*`) — confirm with
  `git check-ignore -v deploy/worker/.env deploy/worker/.env.worker`.
- [ ] **7. Build & run.**
  ```sh
  docker compose config            # lint the compose file + interpolation
  docker compose --env-file .env up -d --build
  docker compose ps                # worker should become "healthy"
  docker compose logs -f caddy     # watch the certificate being issued
  ```
- [ ] **8. TLS + health.** `curl -i https://worker.yourdomain.com/health` → `200 {"status":"ok",...}` with a valid cert.
- [ ] **9. Vercel env (web).** In the Vercel project (Production, and Preview if you test there) set
  `WORKER_URL=https://worker.yourdomain.com` and `QSTASH_TOKEN=<token from step 5>`; redeploy web.
- [ ] **10. Smoke test.** In order; stop at the first failure.
  1. **Health:** `curl -i https://worker.yourdomain.com/health` → `200 {"status":"ok",...}` (step 8), and
     `docker compose ps` shows `worker` **healthy**.
  2. **Unsigned must be rejected:**
     ```sh
     curl -i -X POST https://worker.yourdomain.com/jobs \
       -H 'content-type: application/json' \
       -d '{"analysisId":"x","videoUrl":"https://www.instagram.com/reel/abc/","platform":"instagram","type":"cooking"}'
     # → HTTP/2 401   {"error":"unauthorized"}
     ```
  3. **(Optional) Stub-mode end to end, no AI keys:** put `PROCESSOR=stub` in `.env.worker` (the three pipeline
     keys may be omitted), `docker compose up -d worker`, and check `docker compose logs worker` shows
     `"job processor selected","processor":"stub"`. Trigger an analysis from the web app: it should go
     `pending → processing → complete` with the "Stub analysis" Output, and the QStash console should show a
     `DELIVERED` (200) message. **Then remove `PROCESSOR=stub`** (and add the pipeline keys) and redeploy:
     leaving the stub on in production would "complete" every analysis, and charge a credit, with fake Output.
  4. **Real run:** with the real processor (log line `"processor":"real"`), analyze a short public Instagram/TikTok
     cooking video. Expect a real title/Output/ingredients, a thumbnail and stored video URL, and the Analysis
     `complete` (one credit charged). Analyze the **same URL** again: it should complete in seconds with
     `metadata.cached: true` and **no** second charge. A `diy` Analysis should end `failed` with a clear reason.

## Video acquisition (native yt-dlp first)

The worker gets each video through an ordered **chain of sources**: the native downloader (`yt-dlp`, inside the image)
first, then Importly and/or apihut as optional fallbacks (a source is only used when its API key is set). A *retryable* failure (platform blocked us, login wall, timeout, vendor
error) falls through to the next source; a *terminal* one (private/removed video, over the size limit, "no video in
this post") stops at once with a clear reason. If every source fails, the most informative error is reported. The
shared job budget bounds the whole chain, so a hung source cannot eat the job.

For **public YouTube links** the worker can skip downloading entirely and hand the URL to Gemini
(`YOUTUBE_DIRECT=true`). If Gemini rejects the URL for any reason, the job falls back to the normal chain.

| Variable | Default | Notes |
| --- | --- | --- |
| `VIDEO_SOURCES` | `native`, then `importly` and `apihut` if their keys are set | Comma-separated sources in the order to try them, from `native`, `importly`, `apihut` (e.g. `native,importly`, or `importly,native`). Change it and `docker compose up -d worker`: no code deploy. A list with no usable source (e.g. `importly` with no `IMPORTLY_API_KEY`) is a startup error naming the key; key-gated sources without a key are skipped when `native` is listed. |
| `IMPORTLY_API_KEY` | unset | Makes Importly available as a source. It fetches on its own servers, so the platform doesn't see the VPS's IP. Billed per MB downloaded (about $0.01-0.04 for a typical short video); failed imports are free. The worker asks for 480p H.264 and caps spend at the price of the 40MB limit. |
| `APIHUT_API_KEY` | unset | Makes apihut available as a source. |
| `SOURCE_TIMEOUT_MS` | `60000` | Longest a single attempt may take (5000-120000). Capped further by the remaining job budget. |
| `YOUTUBE_DIRECT` | `false` | Send plain public YouTube URLs to Gemini by URL (no download/compression/video upload). Off by default: Gemini's YouTube-URL input is a **preview** feature. Results then have no stored video; the thumbnail is YouTube's public `hqdefault.jpg`. |
| `YTDLP_COOKIES_FILE` | unset | Path *inside the container* to a Netscape `cookies.txt` for platforms that need a login. Off by default. Startup fails if it is set but unreadable. |
| `YTDLP_PROXY` | unset | `http(s)://` or `socks5://` proxy URL for downloader traffic (e.g. a residential proxy). Off by default. May embed credentials; never logged. |
| `YTDLP_UPDATE_ON_START` | `false` | Run `yt-dlp --update` once at startup. Opt-in: trades reproducibility for freshness. |
| `YTDLP_PATH` | `/opt/yt-dlp/yt-dlp` (set by the image) | Binary to run. |

### What to expect on a VPS (the central unknown)

Platforms often treat datacenter IPs as automated traffic. Likely, **to be confirmed in practice, not assumed**:
TikTok mostly works, YouTube is often blocked (hence `YOUTUBE_DIRECT`), Instagram often needs a login, Facebook is
mixed. Link shapes yt-dlp's allowlist does not cover natively (`fb.watch`, Facebook `/share/` links) fall through to
a fallback source when one is configured. Plan a short **evaluation window** after deploy (a handful of real URLs per platform).
Every completed Analysis records `metadata.source` (`native` | `importly` | `apihut` | `gemini-direct`) and, for native,
`metadata.downloaderVersion`; every failed one records `metadata.failureCode` and `metadata.failureCategory`
(`blocked` | `unavailable` | `too_large` | `timeout` | `unknown`). Query them, e.g.:

```sql
-- completion rate by acquisition source
SELECT metadata->>'source' AS source, count(*) FROM "Analysis" WHERE status = 'complete' GROUP BY 1;
-- why jobs fail
SELECT metadata->>'failureCategory' AS category, count(*) FROM "Analysis" WHERE status = 'failed' GROUP BY 1;
```

Use the numbers to decide whether a proxy or cookies are worth it, which fallback is worth paying for, and what the
fallback spend is (Importly: check `costInDollars` totals in its dashboard against the count of `source = 'importly'` rows).

The Importly adapter was written from its public docs and has **not** been run against the live API: with a real key,
check that a TikTok and an Instagram URL complete, that the file is an mp4 under the size cap, and the latency (jobs
are asynchronous; a 19-second audio-only example took about 90 seconds). If it is too slow for the 60s attempt, raise
`SOURCE_TIMEOUT_MS` or put it after apihut.

### Check the downloader version

`curl -s https://worker.yourdomain.com/health` includes `"downloader":{"name":"yt-dlp","version":"2026.10.26"}`
when the native downloader runs (absent if the binary is missing). Inside the container:
`docker compose exec worker /opt/yt-dlp/yt-dlp --version`.

### Keeping yt-dlp fresh

yt-dlp breaks periodically as platforms change; the fix is usually a newer release, so this is a redeploy, not a
code change. The image **pins** a release (`ARG YT_DLP_VERSION` in `apps/worker/Dockerfile`, verified against that
release's `SHA2-256SUMS`). To refresh:

```sh
# pick the newest tag at https://github.com/yt-dlp/yt-dlp/releases
cd deploy/worker
docker compose --env-file .env build --no-cache --build-arg YT_DLP_VERSION=2026.11.20 worker
docker compose --env-file .env up -d worker
```

Then commit the new default `YT_DLP_VERSION` so the next build matches. Schedule the rebuild (e.g. a weekly cron
on the VPS) if you want it hands-off, or set `YTDLP_UPDATE_ON_START=true` to self-update on every container start.

### Cookies (optional)

Use a **throwaway account**, never a personal one. Export a Netscape-format `cookies.txt`, put it on the VPS outside
the repo (e.g. `/srv/clipalchemy/cookies.txt`, `chmod 600`) and mount it read-only (uncomment the `volumes:` lines in
`docker-compose.yml`), then set `YTDLP_COOKIES_FILE=/run/secrets/cookies.txt` in `.env.worker`. The file is never
logged, never committed, and only the downloader reads it; it is sent only to the target platform. Note yt-dlp may
rewrite the file to refresh session cookies, so keep the mount writable if you want that (drop `:ro`).

### Proxy (optional)

Set `YTDLP_PROXY=http://user:pass@host:port` (or `socks5://...`) in `.env.worker`. Only the downloader uses it; Gemini,
Blob, Neon and apihut traffic does not.

## Operations

- **Logs:** `docker compose logs -f worker` (one JSON object per line).
- **Redeploy:** `git pull && docker compose --env-file .env up -d --build`. `stop_grace_period` is 60s so in-flight
  jobs can finish; whatever doesn't is retried by QStash (the job re-runs, completion is idempotent).
- **Key rotation:** rotate in the QStash console, update `QSTASH_*_SIGNING_KEY` in `.env.worker`, then
  `docker compose up -d worker`. Both keys are verified, so there is no delivery gap.
- **Shutdown:** the image runs `node --import tsx src/index.ts` (exec form, no pnpm/shell wrapper, as the
  non-root `node` user), so SIGTERM reaches the worker's own handler: it stops accepting requests, lets in-flight
  jobs finish (≤50s), disconnects Prisma and exits 0. `tsx` is a runtime `dependency` for this reason (the
  worker runs TypeScript source; there is no build step). If `docker compose stop` ever takes the full 60s, a
  job is still running past the grace period; QStash will redeliver it.
- **Image contents:** `ffmpeg`/`ffprobe`, a pinned `yt-dlp` release (`/opt/yt-dlp/yt-dlp`), `curl`, `openssl` (Prisma engine) and `ca-certificates`; the Prisma client is
  generated **during the image build** (`@clipalchemy/db` `postinstall`), so it always matches the image's platform.
- **Fallback hosts:** the worker is a plain Docker image; Railway/Render are drop-in alternatives (ADR 0002).

## Known caveats

- The QStash per-request response-time limit depends on your plan; the real pipeline can run ~200s. Check
  the limit before running real jobs in production, or move to a callback/async-ack pattern.
- Signature replay inside QStash's 5-minute validity window is not blocked; it is harmless because job
  handling is idempotent (terminal Analyses are no-ops, completion charges once).
