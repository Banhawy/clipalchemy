import { describe, expect, it } from "vitest";
import { MediaError } from "./errors";
import { parseApihutResponse, scrapeVideoUrl } from "./scrape";
import { jsonResponse, noSleep, recordingSleep, scriptedFetch } from "./test-utils";

const IG = "https://www.instagram.com/reel/abc/";
const DIRECT = "https://cdn.example.com/v.mp4";
const ok = () => jsonResponse({ success: 1, data: [{ url: DIRECT, thumbnail: "t", type: "video" }] });

describe("parseApihutResponse", () => {
  it("returns the first url", () => {
    expect(parseApihutResponse({ data: [{ url: DIRECT }, { url: "https://x.test/2.mp4" }] })).toBe(DIRECT);
  });
  it.each([null, "x", {}, { data: [] }, { data: [{}] }, { data: [{ url: 5 }] }, { data: [{ url: "ftp://x/y" }] }, { data: [{ url: "nope" }] }])(
    "returns null for %j",
    (input) => expect(parseApihutResponse(input)).toBeNull(),
  );
});

describe("scrapeVideoUrl", () => {
  it("posts video_url + platform with the api key header", async () => {
    const fetch = scriptedFetch([ok()]);
    await expect(scrapeVideoUrl(IG, { fetch, apiKey: "k", sleep: noSleep })).resolves.toBe(DIRECT);
    expect(fetch.calls).toHaveLength(1);
    const call = fetch.calls[0]!;
    expect(call.url).toBe("https://apihut.in/api/download/videos");
    expect(call.init?.method).toBe("POST");
    expect(call.init?.headers).toMatchObject({ "X-Avatar-Key": "k", "Content-Type": "application/json" });
    expect(JSON.parse(call.init?.body as string)).toEqual({ video_url: IG, type: "instagram" });
  });

  it("retries 5xx / network errors then succeeds, with exponential backoff", async () => {
    const fetch = scriptedFetch([new Response("x", { status: 503 }), new TypeError("fetch failed"), ok()]);
    const { sleep, delays } = recordingSleep();
    await expect(scrapeVideoUrl(IG, { fetch, apiKey: "k", sleep, backoffMs: 100 })).resolves.toBe(DIRECT);
    expect(fetch.calls).toHaveLength(3);
    expect(delays).toEqual([100, 200]);
  });

  it("retries 429 and empty results", async () => {
    const fetch = scriptedFetch([new Response("", { status: 429 }), jsonResponse({ data: [] }), ok()]);
    await expect(scrapeVideoUrl(IG, { fetch, apiKey: "k", sleep: noSleep })).resolves.toBe(DIRECT);
    expect(fetch.calls).toHaveLength(3);
  });

  it("fails with scrape_failed once retries are exhausted", async () => {
    const fetch = scriptedFetch([new Response("x", { status: 500 })]);
    const err = await scrapeVideoUrl(IG, { fetch, apiKey: "k", sleep: noSleep, retries: 2 }).catch((e) => e);
    expect(err).toBeInstanceOf(MediaError);
    expect(err.code).toBe("scrape_failed");
    expect(fetch.calls).toHaveLength(3);
  });

  it("honours retries = 0", async () => {
    const fetch = scriptedFetch([new Response("x", { status: 500 })]);
    await expect(scrapeVideoUrl(IG, { fetch, apiKey: "k", sleep: noSleep, retries: 0 })).rejects.toMatchObject({ code: "scrape_failed" });
    expect(fetch.calls).toHaveLength(1);
  });

  it.each([400, 401, 403, 404])("does not retry a %i", async (status) => {
    const fetch = scriptedFetch([new Response("no", { status })]);
    await expect(scrapeVideoUrl(IG, { fetch, apiKey: "k", sleep: noSleep })).rejects.toMatchObject({ code: "scrape_failed" });
    expect(fetch.calls).toHaveLength(1);
  });

  it("never leaks the api key or url in the user-facing message", async () => {
    const fetch = scriptedFetch([new Response("x", { status: 500 })]);
    const err = (await scrapeVideoUrl(IG, { fetch, apiKey: "secret-key", sleep: noSleep }).catch((e) => e)) as MediaError;
    expect(err.message).not.toContain("secret-key");
    expect(err.message).not.toContain("instagram.com");
  });

  it("rejects an unsupported platform without any network call", async () => {
    const fetch = scriptedFetch([ok()]);
    await expect(scrapeVideoUrl("https://example.com/v", { fetch, apiKey: "k" })).rejects.toMatchObject({ code: "unsupported_platform" });
    expect(fetch.calls).toHaveLength(0);
  });
});
