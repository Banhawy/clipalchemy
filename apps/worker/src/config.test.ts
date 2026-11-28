import { describe, expect, it } from "vitest";
import { ConfigError, DEFAULT_PORT, REAL_PROCESSOR_ENV, loadConfig } from "./config";
import { REQUIRED_ENV } from "./pipeline/deps";

const processorEnv = {
  GEMINI_API_KEY: "gem_key",
  BLOB_READ_WRITE_TOKEN: "blob_token",
};

const valid = {
  ...processorEnv,
  DATABASE_URL: "postgresql://u:p@localhost:5432/db",
  QSTASH_CURRENT_SIGNING_KEY: "sig_current",
  QSTASH_NEXT_SIGNING_KEY: "sig_next",
};

describe("loadConfig", () => {
  it("parses a complete env and defaults the port", () => {
    expect(loadConfig(valid)).toEqual({
      processor: "real",
      port: DEFAULT_PORT,
      databaseUrl: valid.DATABASE_URL,
      qstashCurrentSigningKey: "sig_current",
      qstashNextSigningKey: "sig_next",
      workerUrl: undefined,
      acquisition: expect.objectContaining({ sourceOrder: ["native"], apihutApiKey: undefined, importlyApiKey: undefined }),
    });
  });

  it("does not require a fallback key, and uses Importly then apihut after native when keys are present", () => {
    expect(loadConfig(valid).acquisition?.sourceOrder).toEqual(["native"]);
    expect(loadConfig({ ...valid, IMPORTLY_API_KEY: "i", APIHUT_API_KEY: "a" }).acquisition).toMatchObject({
      sourceOrder: ["native", "importly", "apihut"],
      importlyApiKey: "i",
      apihutApiKey: "a",
    });
  });

  it("fails fast, naming the setting, when VIDEO_SOURCES leaves no usable source", () => {
    let error: unknown;
    try {
      loadConfig({ ...valid, VIDEO_SOURCES: "importly" });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ConfigError);
    expect((error as ConfigError).missing).toEqual(["IMPORTLY_API_KEY"]);
  });

  it("reports acquisition problems together with the other problems", () => {
    let error: unknown;
    try {
      loadConfig({ ...valid, PORT: "abc", YTDLP_PROXY: "nope", VIDEO_SOURCES: "bad" });
    } catch (e) {
      error = e;
    }
    const message = (error as ConfigError).message;
    expect(message).toMatch(/PORT/);
    expect(message).toMatch(/YTDLP_PROXY/);
    expect(message).toMatch(/VIDEO_SOURCES/);
  });

  it("honours PORT and strips a trailing slash from WORKER_URL", () => {
    const config = loadConfig({ ...valid, PORT: "8095", WORKER_URL: "https://worker.example.com/" });
    expect(config.port).toBe(8095);
    expect(config.workerUrl).toBe("https://worker.example.com");
  });

  it("names every missing variable at once", () => {
    let error: unknown;
    try {
      loadConfig({});
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ConfigError);
    const configError = error as ConfigError;
    expect(configError.missing).toEqual([
      "DATABASE_URL",
      "QSTASH_CURRENT_SIGNING_KEY",
      "QSTASH_NEXT_SIGNING_KEY",
      "GEMINI_API_KEY",
      "BLOB_READ_WRITE_TOKEN",
    ]);
    for (const name of configError.missing) expect(configError.message).toContain(name);
  });

  it("treats blank values as missing", () => {
    expect(() => loadConfig({ ...valid, QSTASH_NEXT_SIGNING_KEY: "   " })).toThrow(
      /QSTASH_NEXT_SIGNING_KEY/,
    );
  });

  it.each(["abc", "0", "70000", "80.5"])("rejects invalid PORT %s", (port) => {
    expect(() => loadConfig({ ...valid, PORT: port })).toThrow(/PORT/);
  });

  it("rejects a malformed WORKER_URL without echoing secrets", () => {
    expect(() => loadConfig({ ...valid, WORKER_URL: "not a url" })).toThrow(/WORKER_URL/);
    try {
      loadConfig({ ...valid, WORKER_URL: "ftp://x" });
    } catch (e) {
      expect((e as Error).message).not.toContain(valid.QSTASH_CURRENT_SIGNING_KEY);
    }
  });

  describe("PROCESSOR", () => {
    const base = {
      DATABASE_URL: valid.DATABASE_URL,
      QSTASH_CURRENT_SIGNING_KEY: valid.QSTASH_CURRENT_SIGNING_KEY,
      QSTASH_NEXT_SIGNING_KEY: valid.QSTASH_NEXT_SIGNING_KEY,
    };

    it("lists the same real-processor variables as the pipeline composition root", () => {
      expect([...REAL_PROCESSOR_ENV]).toEqual([...REQUIRED_ENV]);
    });

    it("defaults to the real processor and fails fast naming each missing pipeline variable", () => {
      let error: unknown;
      try {
        loadConfig(base);
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(ConfigError);
      expect((error as ConfigError).missing).toEqual([...REAL_PROCESSOR_ENV]);
      for (const name of REAL_PROCESSOR_ENV) expect((error as Error).message).toContain(name);
    });

    it("treats an explicit PROCESSOR=real the same as unset", () => {
      expect(() => loadConfig({ ...base, PROCESSOR: "real" })).toThrow(/GEMINI_API_KEY/);
      expect(loadConfig({ ...valid, PROCESSOR: "real" }).processor).toBe("real");
    });

    it("PROCESSOR=stub needs none of the pipeline variables", () => {
      expect(loadConfig({ ...base, PROCESSOR: "stub" }).processor).toBe("stub");
    });

    it("PROCESSOR=stub still requires the receiver variables", () => {
      expect(() => loadConfig({ PROCESSOR: "stub" })).toThrow(/DATABASE_URL/);
    });

    it("rejects an unknown PROCESSOR value", () => {
      expect(() => loadConfig({ ...valid, PROCESSOR: "fake" })).toThrow(/PROCESSOR/);
    });
  });
});
