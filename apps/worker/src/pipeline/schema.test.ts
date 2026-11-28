import { Type } from "@google/genai";
import { describe, expect, it } from "vitest";
import { resolveAnalysisConfig, type ResponseSchema } from "@clipalchemy/contract";
import { toGeminiSchema } from "./schema";

describe("toGeminiSchema", () => {
  it("maps lowercase JSON-Schema types to the SDK Type enum, recursively", () => {
    const input: ResponseSchema = {
      type: "object",
      description: "d",
      properties: {
        a: { type: "string" },
        n: { type: "number" },
        i: { type: "integer" },
        b: { type: "boolean" },
        list: { type: "array", items: { type: "object", properties: { x: { type: "string" } }, required: ["x"] } },
      },
      required: ["a"],
    };
    expect(toGeminiSchema(input)).toEqual({
      type: Type.OBJECT,
      description: "d",
      properties: {
        a: { type: Type.STRING },
        n: { type: Type.NUMBER },
        i: { type: Type.INTEGER },
        b: { type: Type.BOOLEAN },
        list: {
          type: Type.ARRAY,
          items: { type: Type.OBJECT, properties: { x: { type: Type.STRING } }, required: ["x"] },
        },
      },
      required: ["a"],
    });
  });

  it("does not mutate its input or share the required array", () => {
    const input: ResponseSchema = { type: "object", properties: { a: { type: "string" } }, required: ["a"] };
    const snapshot = JSON.stringify(input);
    const out = toGeminiSchema(input);
    expect(JSON.stringify(input)).toBe(snapshot);
    expect(out.required).not.toBe(input.required);
  });

  it.each(["cooking", "face-masks", "custom"] as const)("converts the real %s schema with no lowercase types left", (type) => {
    const config = resolveAnalysisConfig(type, { prompt: "x" });
    if (!config.supported) throw new Error("expected supported");
    const json = JSON.stringify(toGeminiSchema(config.responseSchema));
    expect(json).not.toMatch(/"type":"(object|array|string|number|integer|boolean)"/);
    expect(json).toContain('"type":"OBJECT"');
  });
});
