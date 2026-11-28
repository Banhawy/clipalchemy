# Worker image. Build context is the REPO ROOT (see deploy/worker/docker-compose.yml):
#   docker build -f apps/worker/Dockerfile .
#
# - ffmpeg (also provides ffprobe) is required by the media layer (src/media) to compress
#   videos over the Gemini inline limit, and by the thumbnail step.
# - openssl + ca-certificates: Prisma's query engine needs libssl on node:22-slim, and
#   outbound HTTPS (apihut, Gemini, Vercel Blob, Neon) needs the CA bundle.
# - yt-dlp: the native video downloader (src/media/ytdlp-*). A PINNED official release binary
#   (standalone: no Python needed), verified against that release's SHA2-256SUMS. node (already in
#   this image) doubles as the JS runtime YouTube extraction needs.
FROM node:22-slim

# Bump to pick up a downloader fix: `docker compose build --no-cache --build-arg YT_DLP_VERSION=<tag>`
# (see deploy/worker/README.md "Keeping yt-dlp fresh"). Tags are dates, e.g. 2026.10.26.
ARG YT_DLP_VERSION=2026.10.26

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg openssl ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*

# Owned by `node` so the opt-in YTDLP_UPDATE_ON_START (`yt-dlp --update`) can replace the binary.
RUN set -eux; \
    case "$(dpkg --print-architecture)" in \
      amd64) asset=yt-dlp_linux ;; \
      arm64) asset=yt-dlp_linux_aarch64 ;; \
      *) echo "no yt-dlp build for this architecture" >&2; exit 1 ;; \
    esac; \
    base="https://github.com/yt-dlp/yt-dlp/releases/download/${YT_DLP_VERSION}"; \
    mkdir -p /opt/yt-dlp; \
    curl -fsSL -o "/opt/yt-dlp/${asset}" "${base}/${asset}"; \
    curl -fsSL -o /tmp/SHA2-256SUMS "${base}/SHA2-256SUMS"; \
    (cd /opt/yt-dlp && grep " ${asset}\$" /tmp/SHA2-256SUMS | sha256sum -c -); \
    mv "/opt/yt-dlp/${asset}" /opt/yt-dlp/yt-dlp; \
    chmod 755 /opt/yt-dlp/yt-dlp; \
    chown -R node:node /opt/yt-dlp; \
    rm -f /tmp/SHA2-256SUMS; \
    /opt/yt-dlp/yt-dlp --version
ENV YTDLP_PATH=/opt/yt-dlp/yt-dlp

# pnpm via corepack (version pinned by the root package.json `packageManager`).
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable

# Run as the unprivileged `node` user that ships with the base image.
RUN mkdir -p /app && chown node:node /app
USER node
WORKDIR /app

# Workspace manifests (+ .npmrc: its settings must match the lockfile's) and the packages the
# worker depends on. apps/web is deliberately absent; the filter below never touches it.
COPY --chown=node:node .npmrc pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY --chown=node:node packages ./packages
COPY --chown=node:node apps/worker ./apps/worker

# Installs the worker + its workspace deps. The lifecycle `postinstall` of @clipalchemy/db runs
# `prisma generate` here, so the Prisma client is generated INSIDE the image for the image's own
# platform/OpenSSL (never copied from the host). Dev dependencies stay: prisma is one, and the
# worker runs TypeScript source through tsx (a runtime dependency; there is no compile step).
RUN pnpm install --frozen-lockfile --filter "@clipalchemy/worker..."

ENV NODE_ENV=production
ENV PORT=8080
EXPOSE 8080

# Probe /health on the configured port (the compose file defines the same check).
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

# Run from the worker dir so `--import tsx` resolves from apps/worker/node_modules. Exec form, no
# pnpm/shell wrapper: node is PID 1's direct child (compose `init: true`) or PID 1 itself, so SIGTERM
# reaches the process's own handler (graceful shutdown in src/index.ts).
WORKDIR /app/apps/worker
CMD ["node", "--import", "tsx", "src/index.ts"]
