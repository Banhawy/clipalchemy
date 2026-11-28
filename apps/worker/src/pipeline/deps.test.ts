import { describe, expect, it } from "vitest";
import { createProcessJobDeps, createSources } from "./deps";
import { loadAcquisitionConfig } from "../config";

const full = {
  GEMINI_API_KEY: "g",
  BLOB_READ_WRITE_TOKEN: "b",
};

describe("createProcessJobDeps", () => {
  it("wires every dependency from a complete env", () => {
    const deps = createProcessJobDeps(full);
    expect(deps.prepareVideo).toBeTypeOf("function");
    expect(deps.analyzeVideo).toBeTypeOf("function");
    expect(deps.extractThumbnail).toBeTypeOf("function");
    expect(deps.store.getCache).toBeTypeOf("function");
    expect(deps.now()).toBeInstanceOf(Date);
  });

  it("throws naming every missing variable", () => {
    expect(() => createProcessJobDeps({})).toThrow(
      "GEMINI_API_KEY, BLOB_READ_WRITE_TOKEN",
    );
    expect(() => createProcessJobDeps({ ...full, GEMINI_API_KEY: undefined })).toThrow(/GEMINI_API_KEY/);
    expect(() => createProcessJobDeps({ ...full, BLOB_READ_WRITE_TOKEN: "  " })).toThrow(/BLOB_READ_WRITE_TOKEN/);
  });

  it("does not leak values into the error", () => {
    try {
      createProcessJobDeps({ GEMINI_API_KEY: "super-secret" });
    } catch (e) {
      expect((e as Error).message).not.toContain("super-secret");
    }
  });

  it("does not require a fallback key", () => {
    expect(() => createProcessJobDeps(full)).not.toThrow();
  });

  it("fails fast when the selected source order has no usable source", () => {
    expect(() => createProcessJobDeps({ ...full, VIDEO_SOURCES: "importly" })).toThrow(/IMPORTLY_API_KEY/);
  });

  it("only wires YouTube-direct when it is switched on", () => {
    expect(createProcessJobDeps(full).planDirect).toBeUndefined();
    expect(createProcessJobDeps(full).analyzeUrl).toBeUndefined();
    const on = createProcessJobDeps({ ...full, YOUTUBE_DIRECT: "true" });
    expect(on.analyzeUrl).toBeTypeOf("function");
    expect(on.planDirect?.("https://youtu.be/dQw4w9WgXcQ")).toMatchObject({ kind: "youtube-direct" });
    expect(on.planDirect?.("https://www.tiktok.com/@a/video/1")).toBeNull();
  });

  it("GEMINI_MODEL is optional", () => {
    expect(() => createProcessJobDeps({ ...full, GEMINI_MODEL: "gemini-x" })).not.toThrow();
  });
});

describe("createSources", () => {
  const sourcesFor = (env: Record<string, string>) => createSources(loadAcquisitionConfig(env)).sources.map((s) => s.name);
  const keys = { IMPORTLY_API_KEY: "i", APIHUT_API_KEY: "a" };

  it("orders the chain from configuration", () => {
    expect(sourcesFor({})).toEqual(["native"]);
    expect(sourcesFor({ IMPORTLY_API_KEY: "i" })).toEqual(["native", "importly"]);
    expect(sourcesFor(keys)).toEqual(["native", "importly", "apihut"]);
    expect(sourcesFor({ ...keys, VIDEO_SOURCES: "importly,native" })).toEqual(["importly", "native"]);
    expect(sourcesFor({ ...keys, VIDEO_SOURCES: "native,apihut" })).toEqual(["native", "apihut"]);
    expect(sourcesFor({ ...keys, VIDEO_SOURCES: "native" })).toEqual(["native"]);
    expect(sourcesFor({ ...keys, VIDEO_SOURCES: "importly" })).toEqual(["importly"]);
  });
});
