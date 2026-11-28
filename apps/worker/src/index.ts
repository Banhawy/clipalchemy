import { access, constants } from "node:fs/promises";
import { createServer } from "node:http";
import { prisma } from "@clipalchemy/db";
import { Receiver } from "@upstash/qstash";
import { ConfigError, loadConfig } from "./config";
import { healthPayload } from "./health";
import { getYtDlpVersion, updateYtDlp } from "./media";
import { createProcessor } from "./processor";
import {
  JOBS_PATH,
  createJobHandler,
  createRequestListener,
  verifyQStashRequest,
  type Logger,
} from "./receiver";

/** Max time to let in-flight jobs finish on SIGTERM. Keep < compose `stop_grace_period` (60s). */
const SHUTDOWN_GRACE_MS = 50_000;

const log: Logger = {
  info: (message, fields) => console.log(JSON.stringify({ level: "info", message, ...fields })),
  warn: (message, fields) => console.warn(JSON.stringify({ level: "warn", message, ...fields })),
  error: (message, fields) => console.error(JSON.stringify({ level: "error", message, ...fields })),
};

/**
 * Native-downloader startup checks (real processor only): optional update, then the version for
 * /health. Best effort and never fatal: a missing binary just means the native source fails per job
 * and the chain falls through. A configured-but-unreadable cookies file IS fatal (a bad mount would
 * otherwise show up as mysterious per-job login failures).
 */
async function prepareDownloader(config: ReturnType<typeof loadConfig>): Promise<string | undefined> {
  const acquisition = config.acquisition;
  if (!acquisition || !acquisition.sourceOrder.includes("native")) return undefined;

  if (acquisition.cookiesFile) {
    try {
      await access(acquisition.cookiesFile, constants.R_OK);
      log.info("downloader cookies enabled"); // never log the path's contents (or the secret)
    } catch {
      console.error("YTDLP_COOKIES_FILE is set but the file is not readable");
      process.exit(1);
    }
  }
  if (acquisition.proxy) log.info("downloader proxy enabled");
  if (acquisition.ytdlpUpdateOnStart) {
    const updated = await updateYtDlp(acquisition.ytdlpPath);
    log.info("downloader update on start", { updated });
  }

  const version = await getYtDlpVersion(acquisition.ytdlpPath);
  if (version) log.info("downloader ready", { downloader: "yt-dlp", version });
  else log.warn("yt-dlp not found or not working; native downloads will fail and fall through");
  return version;
}

async function main() {
  // Fail fast, naming every missing variable. (/health + unit tests never reach this file.)
  let config: ReturnType<typeof loadConfig>;
  try {
    config = loadConfig(process.env);
  } catch (error) {
    console.error(error instanceof ConfigError ? error.message : error);
    process.exit(1);
  }

  const receiver = new Receiver({
    currentSigningKey: config.qstashCurrentSigningKey,
    nextSigningKey: config.qstashNextSigningKey,
  });
  // Pin the signature's destination to our public URL when known (see WORKER_URL in config.ts).
  const expectedUrl = config.workerUrl ? `${config.workerUrl}${JOBS_PATH}` : undefined;
  if (!expectedUrl) log.warn("WORKER_URL not set: QStash signature destination (sub) is not checked");

  // Real pipeline (scrape -> compress -> Gemini -> Blob) unless PROCESSOR=stub. Config already
  // verified the pipeline env, so this only throws on a programming error.
  const downloaderVersion = await prepareDownloader(config);
  const processor = createProcessor(config, process.env, log);
  log.info("job processor selected", { processor: config.processor });

  const handleJob = createJobHandler({
    verify: ({ rawBody, signature }) =>
      verifyQStashRequest({ rawBody, signature, ...(expectedUrl && { url: expectedUrl }) }, { receiver }),
    // Prisma connects lazily on first query, so booting never requires the DB to be reachable.
    db: prisma,
    processor,
    log,
  });

  const server = createServer(createRequestListener({ handleJob, health: () => healthPayload({ downloaderVersion }), log }));
  server.listen(config.port, () => log.info("worker listening", { port: config.port }));

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info("shutting down", { signal });
    const force = setTimeout(() => {
      log.error("graceful shutdown timed out; exiting");
      process.exit(1);
    }, SHUTDOWN_GRACE_MS);
    force.unref();
    server.close(() => {
      prisma
        .$disconnect()
        .catch((error: unknown) => log.error("prisma disconnect failed", { error: String(error) }))
        .finally(() => process.exit(0));
    });
    server.closeIdleConnections();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}

main().catch((error: unknown) => {
  console.error("worker failed to start", error instanceof Error ? error.name : error);
  process.exit(1);
});
