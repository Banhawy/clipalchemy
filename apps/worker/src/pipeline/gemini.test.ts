import { ApiError } from "@google/genai";
import { describe, expect, it, vi } from "vitest";
import { resolveAnalysisConfig, type SupportedAnalysisConfig } from "@clipalchemy/contract";
import { analyzeVideo, analyzeYoutubeUrl, DEFAULT_GEMINI_MODEL, parseModelOutput, type GeminiClient } from "./gemini";
import { PipelineError } from "./errors";

function config(type: "cooking" | "face-masks" | "custom"): SupportedAnalysisConfig {
  const c = resolveAnalysisConfig(type, { prompt: "Summarize" });
  if (!c.supported) throw new Error("unsupported");
  return c;
}

const fileBytes = Buffer.from("video-bytes");
const readFile = async () => fileBytes;

function fakeClient(text: string | undefined | (() => Promise<{ text?: string }>)) {
  const generateContent = vi.fn<GeminiClient["models"]["generateContent"]>(
    typeof text === "function" ? text : async () => ({ text }),
  );
  const client: GeminiClient = { models: { generateContent } };
  const createClient = vi.fn<(apiKey: string) => GeminiClient>(() => client);
  return { generateContent, createClient };
}

const run = (c: SupportedAnalysisConfig, f: ReturnType<typeof fakeClient>, extra: { model?: string; timeoutMs?: number } = {}) =>
  analyzeVideo(
    { filePath: "/x.mp4", mimeType: "video/mp4", config: c, apiKey: "k", model: extra.model },
    { createClient: f.createClient, readFile, timeoutMs: extra.timeoutMs },
  );

const cookingJson = JSON.stringify({
  title: "Pasta",
  output: "# Pasta",
  ingredients: [{ name: "pasta", quantity: "200", unit: "g" }],
});

describe("analyzeYoutubeUrl", () => {
  const url = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
  const runUrl = (c: SupportedAnalysisConfig, f: ReturnType<typeof fakeClient>, extra: { timeoutMs?: number } = {}) =>
    analyzeYoutubeUrl({ url, config: c, apiKey: "k" }, { createClient: f.createClient, timeoutMs: extra.timeoutMs });

  it("sends the YouTube URL by reference with the same prompt, system instruction and schema", async () => {
    const f = fakeClient(cookingJson);
    const c = config("cooking");
    const out = await runUrl(c, f);

    const params = f.generateContent.mock.calls[0]![0];
    expect(params.model).toBe(DEFAULT_GEMINI_MODEL);
    const parts = (params.contents as { parts: unknown[] }[])[0]!.parts;
    expect(parts).toEqual([{ fileData: { fileUri: url } }, { text: c.prompt }]);
    expect(params.config).toMatchObject({
      systemInstruction: c.systemInstruction,
      responseMimeType: "application/json",
    });
    expect(out).toMatchObject({ title: "Pasta", model: DEFAULT_GEMINI_MODEL });
  });

  it("never sends inline bytes", async () => {
    const f = fakeClient(cookingJson);
    await runUrl(config("cooking"), f);
    expect(JSON.stringify(f.generateContent.mock.calls[0]![0])).not.toContain("inlineData");
  });

  it("maps a rejected URL (API 4xx) to model_error so the pipeline can fall back", async () => {
    const f = fakeClient(async () => {
      throw new ApiError({ message: "Invalid video URL", status: 400 });
    });
    await expect(runUrl(config("cooking"), f)).rejects.toMatchObject({ code: "model_error" });
  });

  it("times out like the inline path", async () => {
    const f = fakeClient(() => new Promise(() => {}));
    await expect(runUrl(config("cooking"), f, { timeoutMs: 20 })).rejects.toMatchObject({ code: "timeout" });
  });

  it("rejects a malformed model answer as invalid_model_response", async () => {
    const f = fakeClient("not json");
    await expect(runUrl(config("cooking"), f)).rejects.toMatchObject({ code: "invalid_model_response" });
  });

  it("fails without a key and without an injected client", async () => {
    await expect(analyzeYoutubeUrl({ url, config: config("cooking") })).rejects.toMatchObject({ code: "model_error" });
  });
});

describe("analyzeVideo", () => {
  it("sends the inline video, prompt, system instruction and converted schema", async () => {
    const f = fakeClient(cookingJson);
    const c = config("cooking");
    await run(c, f);

    expect(f.createClient).toHaveBeenCalledWith("k");
    const params = f.generateContent.mock.calls[0]![0];
    expect(params.model).toBe(DEFAULT_GEMINI_MODEL);
    const parts = (params.contents as { parts: unknown[] }[])[0]!.parts;
    expect(parts).toEqual([
      { inlineData: { mimeType: "video/mp4", data: fileBytes.toString("base64") } },
      { text: c.prompt },
    ]);
    expect(params.config?.systemInstruction).toBe(c.systemInstruction);
    expect(params.config?.responseMimeType).toBe("application/json");
    expect(JSON.stringify(params.config?.responseSchema)).toContain('"type":"OBJECT"');
  });

  it("honours a model override", async () => {
    const f = fakeClient(cookingJson);
    const out = await run(config("cooking"), f, { model: "gemini-x" });
    expect(f.generateContent.mock.calls[0]![0].model).toBe("gemini-x");
    expect(out.model).toBe("gemini-x");
  });

  it("maps a cooking response including ingredients", async () => {
    const out = await run(config("cooking"), fakeClient(cookingJson));
    expect(out).toEqual({
      title: "Pasta",
      output: "# Pasta",
      ingredients: [{ name: "pasta", quantity: "200", unit: "g" }],
      model: DEFAULT_GEMINI_MODEL,
    });
  });

  it("maps a custom response with transcripts", async () => {
    const json = JSON.stringify({
      title: "Talk",
      output: "notes",
      transcriptEnglish: "hello",
      transcriptOtherLanguage: "hola",
    });
    const out = await run(config("custom"), fakeClient(json));
    expect(out).toMatchObject({ transcriptEnglish: "hello", transcriptOtherLanguage: "hola" });
    expect(out.ingredients).toBeUndefined();
  });

  it("accepts JSON wrapped in a code fence", async () => {
    const out = await run(config("cooking"), fakeClient("```json\n" + cookingJson + "\n```"));
    expect(out.title).toBe("Pasta");
  });

  it.each([
    ["no text", undefined],
    ["blank text", "   "],
    ["non-JSON", "Sure! Here is your recipe"],
    ["a JSON array", "[]"],
    ["missing required ingredients (cooking)", JSON.stringify({ title: "t", output: "o" })],
    ["empty title", JSON.stringify({ title: " ", output: "o", ingredients: [] })],
    ["non-string output", JSON.stringify({ title: "t", output: 5, ingredients: [] })],
    ["ingredients not an array", JSON.stringify({ title: "t", output: "o", ingredients: "eggs" })],
    ["malformed ingredient", JSON.stringify({ title: "t", output: "o", ingredients: [{ quantity: "1" }] })],
  ])("rejects %s with invalid_model_response", async (_label, text) => {
    const err = await run(config("cooking"), fakeClient(text)).catch((e) => e);
    expect(err).toBeInstanceOf(PipelineError);
    expect(err.code).toBe("invalid_model_response");
  });

  it("requires transcriptEnglish for custom", async () => {
    const err = await run(config("custom"), fakeClient(JSON.stringify({ title: "t", output: "o" }))).catch((e) => e);
    expect(err).toMatchObject({ code: "invalid_model_response" });
  });

  it("maps API errors to model_error without leaking the message", async () => {
    const f = fakeClient(async () => {
      throw new ApiError({ message: "key=SECRET quota", status: 429 });
    });
    const err = await run(config("cooking"), f).catch((e) => e);
    expect(err).toMatchObject({ code: "model_error" });
    expect(err.message).not.toContain("SECRET");
  });

  it("maps a 504 / AbortError from the SDK to timeout", async () => {
    const e504 = fakeClient(async () => {
      throw new ApiError({ message: "deadline", status: 504 });
    });
    await expect(run(config("cooking"), e504)).rejects.toMatchObject({ code: "timeout" });
    const abort = fakeClient(async () => {
      throw Object.assign(new Error("aborted"), { name: "AbortError" });
    });
    await expect(run(config("cooking"), abort)).rejects.toMatchObject({ code: "timeout" });
  });

  it("times out a hung call even if the client ignores the abort signal", async () => {
    const f = fakeClient(() => new Promise(() => {}));
    await expect(run(config("cooking"), f, { timeoutMs: 20 })).rejects.toMatchObject({ code: "timeout" });
    expect((f.generateContent.mock.calls[0]![0].config?.abortSignal as AbortSignal).aborted).toBe(true);
  });

  it("fails with model_error when no API key and no injected client", async () => {
    await expect(
      analyzeVideo({ filePath: "/x", mimeType: "video/mp4", config: config("cooking") }, { readFile }),
    ).rejects.toMatchObject({ code: "model_error" });
  });

  it("fails with model_error when the file can't be read", async () => {
    const f = fakeClient(cookingJson);
    await expect(
      analyzeVideo(
        { filePath: "/missing", mimeType: "video/mp4", config: config("cooking"), apiKey: "k" },
        {
          createClient: f.createClient,
          readFile: async () => {
            throw new Error("ENOENT");
          },
        },
      ),
    ).rejects.toMatchObject({ code: "model_error" });
    expect(f.generateContent).not.toHaveBeenCalled();
  });

  it("refuses a file over the 20MB inline limit without calling the API", async () => {
    const f = fakeClient(cookingJson);
    await expect(
      analyzeVideo(
        { filePath: "/big", mimeType: "video/mp4", config: config("cooking"), apiKey: "k" },
        { createClient: f.createClient, readFile: async () => Buffer.alloc(21 * 1024 * 1024) },
      ),
    ).rejects.toMatchObject({ code: "video_too_large" });
    expect(f.generateContent).not.toHaveBeenCalled();
  });
});

describe("parseModelOutput", () => {
  it("coerces numeric quantities and defaults missing units", () => {
    const out = parseModelOutput(
      JSON.stringify({ title: "t", output: "o", ingredients: [{ name: "egg", quantity: 2 }] }),
      config("cooking"),
      "m",
    );
    expect(out.ingredients).toEqual([{ name: "egg", quantity: "2", unit: "" }]);
  });

  it("drops empty transcripts", () => {
    const out = parseModelOutput(
      JSON.stringify({ title: "t", output: "o", transcriptEnglish: "hi", transcriptOtherLanguage: "  " }),
      config("custom"),
      "m",
    );
    expect(out.transcriptOtherLanguage).toBeUndefined();
  });
});
