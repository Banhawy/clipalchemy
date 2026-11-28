import type { IncomingMessage, RequestListener } from "node:http";
import type { Readable } from "node:stream";
import type { JobHandler, Logger } from "./handler";

export const MAX_BODY_BYTES = 1024 * 1024; // 1 MB — job requests are a few hundred bytes.

export class BodyTooLargeError extends Error {
  constructor(readonly limit: number) {
    super(`Request body exceeds ${limit} bytes`);
    this.name = "BodyTooLargeError";
  }
}

/** Read a stream into a UTF-8 string, rejecting as soon as `limit` bytes are exceeded. */
export async function readRawBody(stream: Readable, limit = MAX_BODY_BYTES): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string);
    size += buf.length;
    if (size > limit) throw new BodyTooLargeError(limit);
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString("utf8");
}

export interface RequestListenerDeps {
  handleJob: JobHandler;
  health: () => unknown;
  log: Logger;
  maxBodyBytes?: number;
}

/** Thin node:http adapter: `/health` + delegates everything else to the framework-free handler. */
export function createRequestListener(deps: RequestListenerDeps): RequestListener {
  const { handleJob, health, log, maxBodyBytes = MAX_BODY_BYTES } = deps;

  const sendJson = (
    res: Parameters<RequestListener>[1],
    status: number,
    body: unknown,
    headers: Record<string, string> = {},
  ) => {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(JSON.stringify(body));
  };

  return async (req: IncomingMessage, res) => {
    try {
      const path = (req.url ?? "/").split("?")[0] ?? "/";

      if (path === "/health" && req.method === "GET") {
        sendJson(res, 200, health());
        return;
      }

      const declared = Number(req.headers["content-length"]);
      if (Number.isFinite(declared) && declared > maxBodyBytes) {
        sendJson(res, 413, { error: "payload_too_large" }, { connection: "close" });
        return;
      }

      let rawBody = "";
      if (req.method === "POST") {
        try {
          rawBody = await readRawBody(req, maxBodyBytes);
        } catch (error) {
          if (error instanceof BodyTooLargeError) {
            sendJson(res, 413, { error: "payload_too_large" }, { connection: "close" });
            return;
          }
          throw error;
        }
      }

      const response = await handleJob({
        method: req.method ?? "GET",
        path,
        headers: req.headers,
        rawBody,
      });
      sendJson(res, response.status, response.body, response.headers);
    } catch (error) {
      log.error("unhandled request error", {
        error: error instanceof Error ? { name: error.name, message: error.message } : String(error),
      });
      if (!res.headersSent) sendJson(res, 500, { error: "internal_error" });
      else res.end();
    }
  };
}
