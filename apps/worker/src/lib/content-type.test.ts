import { describe, it, expect } from "vitest";
import { resolveContentType } from "./content-type";

describe("resolveContentType", () => {
  it("uses a video/* Content-Type header", () => {
    expect(resolveContentType({ "content-type": "video/webm" }, "https://x.com/a.mp4")).toBe(
      "video/webm",
    );
  });

  it("looks up headers case-insensitively and accepts string[]", () => {
    expect(resolveContentType({ "Content-Type": "video/quicktime" }, "https://x.com/a")).toBe(
      "video/quicktime",
    );
    expect(resolveContentType({ "CONTENT-TYPE": ["video/webm"] }, "https://x.com/a")).toBe(
      "video/webm",
    );
  });

  it("strips parameters from the header", () => {
    expect(
      resolveContentType({ "content-type": "video/mp4; charset=utf-8" }, "https://x.com/a"),
    ).toBe("video/mp4");
  });

  it("falls back to the extension for generic octet-stream types", () => {
    expect(
      resolveContentType({ "content-type": "application/octet-stream" }, "https://x.com/a.mov"),
    ).toBe("video/quicktime");
    expect(
      resolveContentType({ "content-type": "binary/octet-stream" }, "https://x.com/a.webm"),
    ).toBe("video/webm");
  });

  it("ignores non-video types like text/html", () => {
    expect(resolveContentType({ "content-type": "text/html" }, "https://x.com/a.mkv")).toBe(
      "video/x-matroska",
    );
  });

  it("infers from extension, ignoring query strings and case", () => {
    expect(resolveContentType({}, "https://cdn.x.com/v/clip.WEBM?token=abc.mp4&x=1")).toBe(
      "video/webm",
    );
    expect(resolveContentType({}, "https://cdn.x.com/clip.3gp#t=1")).toBe("video/3gpp");
    expect(resolveContentType({}, "https://cdn.x.com/clip.avi")).toBe("video/x-msvideo");
    expect(resolveContentType({}, "https://cdn.x.com/clip.m4v")).toBe("video/x-m4v");
  });

  it("defaults to video/mp4", () => {
    expect(resolveContentType({}, "https://cdn.x.com/stream")).toBe("video/mp4");
    expect(resolveContentType({}, "https://cdn.x.com/file.xyz")).toBe("video/mp4");
    expect(resolveContentType({ "content-type": undefined }, "not a url")).toBe("video/mp4");
  });
});
