import { Readable } from "node:stream";
import { describe, expect, it } from "vitest";
import { BodyTooLargeError, readRawBody } from "./http";

describe("readRawBody", () => {
  it("concatenates chunks into a string, preserving multibyte characters across chunk boundaries", async () => {
    const bytes = Buffer.from('{"t":"café ☕"}', "utf8");
    const stream = Readable.from([bytes.subarray(0, 9), bytes.subarray(9)]);
    expect(await readRawBody(stream)).toBe('{"t":"café ☕"}');
  });

  it("returns an empty string for an empty body", async () => {
    expect(await readRawBody(Readable.from([]))).toBe("");
  });

  it("rejects once the limit is exceeded", async () => {
    const stream = Readable.from([Buffer.alloc(600), Buffer.alloc(600)]);
    await expect(readRawBody(stream, 1000)).rejects.toBeInstanceOf(BodyTooLargeError);
  });

  it("accepts a body exactly at the limit", async () => {
    expect((await readRawBody(Readable.from([Buffer.alloc(1000, 97)]), 1000)).length).toBe(1000);
  });
});
