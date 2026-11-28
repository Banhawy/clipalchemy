import { describe, expect, it } from "vitest";
import { collectAcquisitionConfig, DEFAULT_ATTEMPT_TIMEOUT_MS } from "./acquisition-config";

function parse(env: Record<string, string | undefined>) {
  const missing: string[] = [];
  const invalid: string[] = [];
  const config = collectAcquisitionConfig(env, missing, invalid);
  return { config, missing, invalid };
}

describe("collectAcquisitionConfig", () => {
  it("defaults to native-only, with no problems, when no fallback key is set", () => {
    const { config, missing, invalid } = parse({});
    expect(config.sourceOrder).toEqual(["native"]);
    expect([missing, invalid]).toEqual([[], []]);
  });

  it("defaults to native then each fallback whose key is set, Importly before apihut", () => {
    expect(parse({ IMPORTLY_API_KEY: "i" }).config.sourceOrder).toEqual(["native", "importly"]);
    expect(parse({ APIHUT_API_KEY: "a" }).config.sourceOrder).toEqual(["native", "apihut"]);
    expect(parse({ IMPORTLY_API_KEY: "i", APIHUT_API_KEY: "a" }).config.sourceOrder).toEqual(["native", "importly", "apihut"]);
  });

  it("keeps cookies, proxy, YouTube-direct and update-on-start off by default", () => {
    expect(parse({})).toMatchObject({
      config: {
        cookiesFile: undefined,
        proxy: undefined,
        youtubeDirect: false,
        ytdlpUpdateOnStart: false,
        ytdlpPath: "yt-dlp",
        attemptTimeoutMs: DEFAULT_ATTEMPT_TIMEOUT_MS,
      },
    });
  });

  it("accepts any ordered list of distinct sources, tolerating spaces and case", () => {
    const keys = { IMPORTLY_API_KEY: "i", APIHUT_API_KEY: "a" };
    for (const [raw, expected] of [
      ["native,importly,apihut", ["native", "importly", "apihut"]],
      ["importly, native", ["importly", "native"]],
      ["APIHUT,Native", ["apihut", "native"]],
      ["native", ["native"]],
      ["importly", ["importly"]],
    ] as const) {
      const { config, missing, invalid } = parse({ VIDEO_SOURCES: raw, ...keys });
      expect(config.sourceOrder, raw).toEqual(expected);
      expect([missing, invalid]).toEqual([[], []]);
    }
  });

  it("lets an operator run native-only even with keys present", () => {
    expect(parse({ VIDEO_SOURCES: "native", IMPORTLY_API_KEY: "i" }).config.sourceOrder).toEqual(["native"]);
  });

  it("fails, naming the key, when the selected order has no usable source", () => {
    expect(parse({ VIDEO_SOURCES: "importly" }).missing).toEqual(["IMPORTLY_API_KEY"]);
    expect(parse({ VIDEO_SOURCES: "apihut" }).missing).toEqual(["APIHUT_API_KEY"]);
    expect(parse({ VIDEO_SOURCES: "importly,apihut" }).missing).toEqual(["IMPORTLY_API_KEY", "APIHUT_API_KEY"]);
    // One usable key is enough: the other is just skipped.
    expect(parse({ VIDEO_SOURCES: "importly,apihut", APIHUT_API_KEY: "a" }).missing).toEqual([]);
  });

  it("tolerates key-gated sources without a key when native is in the list", () => {
    for (const raw of ["native,importly", "importly,native", "native,importly,apihut"]) {
      const { missing, invalid } = parse({ VIDEO_SOURCES: raw });
      expect([missing, invalid], raw).toEqual([[], []]);
    }
  });

  it("rejects unknown names, duplicates and empty entries, and lists the valid sources", () => {
    for (const raw of ["yolo", "native,native", "native,,importly", "native-first", ","]) {
      const { invalid } = parse({ VIDEO_SOURCES: raw });
      expect(invalid, raw).toHaveLength(1);
      expect(invalid[0]).toContain("VIDEO_SOURCES");
      expect(invalid[0]).toContain("importly");
    }
  });

  it("parses the optional settings", () => {
    const { config, invalid } = parse({
      YTDLP_PATH: "/opt/yt-dlp/yt-dlp",
      YTDLP_COOKIES_FILE: "/run/secrets/cookies.txt",
      YTDLP_PROXY: "http://user:pw@proxy.example.com:8080",
      SOURCE_TIMEOUT_MS: "45000",
      YOUTUBE_DIRECT: "true",
      YTDLP_UPDATE_ON_START: "1",
    });
    expect(invalid).toEqual([]);
    expect(config).toMatchObject({
      ytdlpPath: "/opt/yt-dlp/yt-dlp",
      cookiesFile: "/run/secrets/cookies.txt",
      proxy: "http://user:pw@proxy.example.com:8080",
      attemptTimeoutMs: 45_000,
      youtubeDirect: true,
      ytdlpUpdateOnStart: true,
    });
  });

  it("treats blank values as unset", () => {
    const { config, invalid } = parse({ YTDLP_COOKIES_FILE: "  ", YTDLP_PROXY: "", VIDEO_SOURCES: " ", YOUTUBE_DIRECT: "" });
    expect(invalid).toEqual([]);
    expect(config).toMatchObject({ cookiesFile: undefined, proxy: undefined, youtubeDirect: false });
  });

  it.each(["abc", "100", "999999", "60000.5"])("rejects an invalid SOURCE_TIMEOUT_MS %s", (value) => {
    expect(parse({ SOURCE_TIMEOUT_MS: value }).invalid.join()).toContain("SOURCE_TIMEOUT_MS");
  });

  it.each(["maybe", "2"])("rejects a non-boolean YOUTUBE_DIRECT %s", (value) => {
    expect(parse({ YOUTUBE_DIRECT: value }).invalid.join()).toContain("YOUTUBE_DIRECT");
  });

  it("rejects a malformed proxy without echoing it (it may hold credentials)", () => {
    for (const proxy of ["not a url", "ftp://u:secretpw@host:1", "file:///etc/passwd"]) {
      const { invalid, config } = parse({ YTDLP_PROXY: proxy });
      expect(invalid.join()).toContain("YTDLP_PROXY");
      expect(invalid.join()).not.toMatch(/secretpw|passwd/);
      expect(config.proxy).toBeUndefined();
    }
  });

  it("accepts socks proxies", () => {
    expect(parse({ YTDLP_PROXY: "socks5h://127.0.0.1:9050" }).config.proxy).toBe("socks5h://127.0.0.1:9050");
  });

  it("never puts an API key into a problem message", () => {
    const { missing, invalid } = parse({ APIHUT_API_KEY: "topsecret", IMPORTLY_API_KEY: "topsecret2", VIDEO_SOURCES: "bad", SOURCE_TIMEOUT_MS: "x" });
    expect([...missing, ...invalid].join()).not.toContain("topsecret");
  });
});
