import { BlobNotFoundError, type head, type put } from "@vercel/blob";
import { describe, expect, it, vi } from "vitest";
import { blobKeys } from "./keys";
import { createVercelBlobStore, parseCachedAnalysis, type CachedAnalysis } from "./storage";

const SRC = "https://www.instagram.com/reel/abc/";
const PROMPT = "write a recipe";

const entry: CachedAnalysis = {
  title: "Pasta",
  output: "# Pasta",
  model: "gemini-2.5-flash-lite",
  ingredients: [{ name: "pasta", quantity: "200", unit: "g" }],
  transcriptEnglish: "hello",
  transcriptOtherLanguage: "hola",
  thumbnailUrl: "https://blob.test/t.jpg",
  videoUrl: "https://blob.test/v.mp4",
  mimeType: "video/mp4",
  cachedAt: "2026-01-01T00:00:00.000Z",
};

/** In-memory fake of the three SDK functions the store uses. */
function fakeSdk() {
  const objects = new Map<string, { body: unknown; opts: Record<string, unknown> }>();
  const putCalls: { pathname: string; opts: Record<string, unknown> }[] = [];
  const headCalls: string[] = [];
  const putFn = vi.fn(async (pathname: string, body: unknown, opts: Record<string, unknown>) => {
    putCalls.push({ pathname, opts });
    objects.set(pathname, { body, opts });
    return { url: `https://store.blob.test/${pathname}` };
  });
  const headFn = vi.fn(async (pathname: string) => {
    headCalls.push(pathname);
    if (!objects.has(pathname)) throw new BlobNotFoundError();
    return { url: `https://store.blob.test/${pathname}` };
  });
  const fetchFn = vi.fn(async (url: string | URL | Request) => {
    const pathname = String(url).replace("https://store.blob.test/", "");
    const obj = objects.get(pathname);
    return obj ? new Response(String(obj.body)) : new Response("", { status: 404 });
  });
  return {
    objects,
    putCalls,
    headCalls,
    deps: {
      put: putFn as unknown as typeof put,
      head: headFn as unknown as typeof head,
      fetch: fetchFn as unknown as typeof fetch,
      readFile: async () => Buffer.from("video"),
    },
  };
}

describe("createVercelBlobStore", () => {
  it("round-trips a cache entry with ingredients and transcripts intact", async () => {
    const sdk = fakeSdk();
    const store = createVercelBlobStore("tok", sdk.deps);
    await store.putCache(SRC, PROMPT, entry);
    expect(await store.getCache(SRC, PROMPT)).toEqual(entry);
  });

  it("reads and writes the cache through the SAME key builder", async () => {
    const sdk = fakeSdk();
    const store = createVercelBlobStore("tok", sdk.deps);
    await store.putCache(SRC, PROMPT, entry);
    await store.getCache(SRC, PROMPT);
    const expected = blobKeys.analysisCache(SRC, PROMPT);
    expect(sdk.putCalls.map((c) => c.pathname)).toEqual([expected]);
    expect(sdk.headCalls).toEqual([expected]);
  });

  it("treats a different prompt for the same video as a miss", async () => {
    const sdk = fakeSdk();
    const store = createVercelBlobStore("tok", sdk.deps);
    await store.putCache(SRC, PROMPT, entry);
    expect(await store.getCache(SRC, "another prompt")).toBeNull();
  });

  it("returns null on a miss (BlobNotFoundError) but rethrows other errors", async () => {
    const sdk = fakeSdk();
    expect(await createVercelBlobStore("tok", sdk.deps).getCache(SRC, PROMPT)).toBeNull();
    const boom = createVercelBlobStore("tok", {
      ...sdk.deps,
      head: (async () => {
        throw new Error("network down");
      }) as unknown as typeof head,
    });
    await expect(boom.getCache(SRC, PROMPT)).rejects.toThrow("network down");
  });

  it("treats corrupt or unfetchable cache blobs as a miss", async () => {
    const sdk = fakeSdk();
    sdk.objects.set(blobKeys.analysisCache(SRC, PROMPT), { body: "{not json", opts: {} });
    const store = createVercelBlobStore("tok", sdk.deps);
    expect(await store.getCache(SRC, PROMPT)).toBeNull();
    sdk.objects.set(blobKeys.analysisCache(SRC, PROMPT), { body: JSON.stringify({ title: "x" }), opts: {} });
    expect(await store.getCache(SRC, PROMPT)).toBeNull();
  });

  it("uploads video and thumbnail under the shared key builders, deterministic and overwritable", async () => {
    const sdk = fakeSdk();
    const store = createVercelBlobStore("tok", sdk.deps);
    const videoUrl = await store.putVideo(SRC, "/tmp/v.mp4", "video/mp4");
    const thumbUrl = await store.putThumbnail(SRC, Buffer.from("jpg"));
    expect(videoUrl).toBe(`https://store.blob.test/${blobKeys.video(SRC)}`);
    expect(thumbUrl).toBe(`https://store.blob.test/${blobKeys.thumbnail(SRC)}`);
    for (const call of sdk.putCalls) {
      expect(call.opts).toMatchObject({ access: "public", token: "tok", addRandomSuffix: false, allowOverwrite: true });
    }
    expect(sdk.putCalls[0]!.opts.contentType).toBe("video/mp4");
    expect(sdk.putCalls[1]!.opts.contentType).toBe("image/jpeg");
  });

  it("propagates upload errors (the orchestrator decides they are non-fatal)", async () => {
    const sdk = fakeSdk();
    const store = createVercelBlobStore("tok", {
      ...sdk.deps,
      put: (async () => {
        throw new Error("blob 500");
      }) as unknown as typeof put,
    });
    await expect(store.putThumbnail(SRC, Buffer.from("x"))).rejects.toThrow("blob 500");
  });
});

describe("parseCachedAnalysis", () => {
  it("accepts a full entry and a minimal one", () => {
    expect(parseCachedAnalysis(entry)).toEqual(entry);
    const min = { title: "t", output: "o", model: "m", cachedAt: "2026-01-01T00:00:00.000Z" };
    expect(parseCachedAnalysis(min)).toEqual(min);
  });

  it.each([null, "x", [], {}, { title: "t", output: "o", model: "m" }, { title: "", output: "o", model: "m", cachedAt: "c" }])(
    "rejects %j",
    (raw) => {
      expect(parseCachedAnalysis(raw)).toBeNull();
    },
  );

  it("rejects malformed ingredients", () => {
    expect(parseCachedAnalysis({ ...entry, ingredients: "eggs" })).toBeNull();
    expect(parseCachedAnalysis({ ...entry, ingredients: [{ quantity: "1" }] })).toBeNull();
  });
});
