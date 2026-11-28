import { SignatureError } from "@upstash/qstash";
import { describe, expect, it, vi } from "vitest";
import { verifyQStashRequest, type ReceiverLike } from "./verify";

function fakeReceiver(impl: ReceiverLike["verify"]) {
  const verify = vi.fn(impl);
  return { receiver: { verify } as ReceiverLike, verify };
}

describe("verifyQStashRequest", () => {
  it("passes the raw body, signature and url to the receiver and returns true", async () => {
    const { receiver, verify } = fakeReceiver(async () => true);
    const raw = '{"a":1,  "b":2}'; // odd spacing must survive untouched
    const ok = await verifyQStashRequest(
      { rawBody: raw, signature: "jwt", url: "https://w.example.com/jobs" },
      { receiver },
    );
    expect(ok).toBe(true);
    expect(verify).toHaveBeenCalledWith({
      body: raw,
      signature: "jwt",
      url: "https://w.example.com/jobs",
    });
  });

  it("omits url when not provided", async () => {
    const { receiver, verify } = fakeReceiver(async () => true);
    await verifyQStashRequest({ rawBody: "{}", signature: "jwt" }, { receiver });
    expect(verify.mock.calls[0]?.[0]).not.toHaveProperty("url");
  });

  it("returns false without calling the receiver when the signature is missing/empty", async () => {
    const { receiver, verify } = fakeReceiver(async () => true);
    expect(await verifyQStashRequest({ rawBody: "{}", signature: undefined }, { receiver })).toBe(false);
    expect(await verifyQStashRequest({ rawBody: "{}", signature: "" }, { receiver })).toBe(false);
    expect(verify).not.toHaveBeenCalled();
  });

  it("returns false on a SignatureError", async () => {
    const { receiver } = fakeReceiver(async () => {
      throw new SignatureError("invalid signature");
    });
    expect(await verifyQStashRequest({ rawBody: "{}", signature: "bad" }, { receiver })).toBe(false);
  });

  it("rethrows non-signature errors so the caller fails closed", async () => {
    const { receiver } = fakeReceiver(async () => {
      throw new Error("No signing keys available");
    });
    await expect(verifyQStashRequest({ rawBody: "{}", signature: "x" }, { receiver })).rejects.toThrow(
      /No signing keys/,
    );
  });
});
