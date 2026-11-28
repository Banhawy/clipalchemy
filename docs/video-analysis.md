# How a video gets analyzed

End-to-end reference for ClipAlchemy's core capability: a user pastes a social-media video URL, and the system returns a structured, readable **Output** (a recipe, a face-mask guide, or a custom analysis). Terminology follows [CONTEXT.md](../CONTEXT.md). For *why* the heavy lifting lives in a separate repo, see [ADR 0001](./adr/0001-offload-video-processing-to-firebase.md).

## The two halves

The work spans two codebases connected by one HTTP call:

| | Where | Responsibility |
|---|---|---|
| **App** | this repo — `src/categories/operations.ts` (`generateVideoAnalysis`) | Gate on credits/subscription, resolve the prompt, call the Processor, persist the **Analysis**. |
| **Video Processor** | `~/Developer/personal/firebase` — `functions/src/index.ts` (`processVideo`) | Scrape the real video, compress it, run Gemini, store artifacts, cache, and return the result. |

```
User → CategoriesPage → generateVideoAnalysis (Wasp action)
                              │  POST { video_url, prompt, type }
                              │  header x-api-key: X_API_KEY
                              ▼
                    processVideo (Firebase Cloud Function)
                      ├─ auth check (API_KEY)
                      ├─ analysis cache hit? ──► return cached
                      ├─ ensureVideoExists → apihut scrape → download
                      ├─ compress if > 20MB (ffmpeg)
                      ├─ Gemini (gemini-2.5-flash-lite, structured JSON)
                      ├─ extract + upload thumbnail
                      ├─ upload video, save analysis cache
                      └─ return { success, title, output, thumbnail_url, ingredients?, metadata }
                              │
                              ▼
                    persist VideoAnalysis + UserVideoAnalysis, decrement credit
```

## Step 1 — The app side (`generateVideoAnalysis`)

1. **Gate.** If the user isn't subscribed and has `credits <= 0`, throw `402`.
2. **Resolve the prompt from the Analysis Type.** A `switch` on `type` picks the prompt text:
   - `cooking` → "write a detailed recipe and cooking instructions…"
   - `face-masks` → "write the ingredients and measurements plus benefits and instructions…"
   - `diy` → "write a step-by-step guide for the DIY project…"
   - `custom` → load the chosen **Prompt Template** (must belong to the calling user) and use its `prompt`; otherwise default to "Describe this video".
3. **Call the Processor.** `POST https://processvideo-ttn5cmpe7q-uc.a.run.app` with body `{ video_url, prompt, type }` and header `x-api-key: process.env.X_API_KEY`.
4. **Persist** (see Step 4).

Input is validated with Zod: `platform ∈ {instagram, facebook, youtube, tiktok}`, `type ∈ {cooking, face-masks, diy, custom}`, optional `customCategoryId` / `promptTemplateId`.

## Step 2 — The Processor pipeline (`processVideo`)

A Firebase Cloud Function v2: `timeoutSeconds: 200`, `memory: 2GiB`, CORS enabled, secrets `API_KEY` + `API_HUT_KEY`.

1. **Auth.** `x-api-key` header (or `api_key` query) must equal the `API_KEY` secret, else `401`.
2. **Validate** `video_url`, `prompt`, `type`; detect platform from the URL substring (`unknown` → `400`).
3. **Analysis cache check.** Key = `analysis_cache/<sha256(video_url + ":" + prompt)>.json` in Firebase Storage. On hit, return immediately with `metadata.cached = true`. *The prompt is part of the key, so the same video under a different prompt is a cache miss.*
4. **Ensure the raw video exists** (`ensureVideoExists`):
   - Look for `videos/<base64(url).slice(0,10)>.mp4` in Storage.
   - On miss, **scrape** via `apihut.in/api/download/videos` (header `X-Avatar-Key: API_HUT_KEY`, 2 retries with backoff) to get a direct video URL, then **download** it (`axios`, 60s timeout, 50MB `maxContentLength`, 2 retries).
   - Reject downloads over **40MB**. Detect/normalize MIME type from headers or extension.
5. **Compress if needed** (`compressVideoIfNeeded`): if over **20MB** (the Gemini inline limit), re-encode with ffmpeg to libx264/aac, 480p, 24fps, CRF 28, targeting ~90% of 20MB. If still over 20MB after, error out.
6. **Run Gemini** (`gemini-2.5-flash-lite`):
   - **System instruction** is chosen by `type` (cooking analyzer / face-mask analyzer / generic custom analyzer).
   - **Response schema** is chosen by `type` and forces structured JSON (`responseMimeType: application/json`):
     - `cooking` / `face-masks` → `{ output, title, ingredients[] }`
     - `custom` → `{ output, title, transcriptEnglish, transcriptOtherLanguage? }`
   - The video is sent **inline as base64** alongside the prompt.
7. **Thumbnail.** Extract the frame at 5s (ffmpeg), resize to 320×240 (sharp), upload to `thumbnails/…` and make public. Failure here is non-fatal.
8. **Persist artifacts & cache.** Upload the video to `videos/<platform>/<hash>.mp4` (public), and save the result to the analysis cache (non-blocking).
9. **Return** `{ success, title, output, thumbnail_url, ingredients?, transcriptEnglish?, transcriptOtherLanguage?, metadata }`, where `metadata` includes `video_url` (public URL), `mime_type`, `model_used`, `has_thumbnail`, `cached`, and compression stats.

## Step 3 — The HTTP contract

**Request** (app → Processor):

```json
{ "video_url": "https://…", "prompt": "<resolved prompt text>", "type": "cooking" }
```
Header: `x-api-key: <shared secret>`.

**Response** (Processor → app), success:

```json
{
  "success": true,
  "title": "…",
  "output": "# markdown …",
  "thumbnail_url": "https://storage.googleapis.com/…",
  "ingredients": [{ "name": "…", "quantity": "…", "unit": "…" }],
  "metadata": { "video_url": "https://…", "mime_type": "video/mp4", "cached": false, … }
}
```
Errors return `{ success: false, error, details }` with status `400/401/503/500`.

## Step 4 — Back in the app: persistence

On `success`:
- **Dedup by `socialMediaUrl`.** If a `VideoAnalysis` already exists for this URL, it is returned as-is (see sharp edge below).
- Otherwise create a `VideoAnalysis` (title, output, thumbnail, `videoUrl` = the Processor's public URL, `platform`, `mimeType`, `type`, `customJsonData` = JSON of ingredients, optional `customCategory` link) plus a `UserVideoAnalysis` join row.
- **Charge a credit:** non-subscribed users get `credits` decremented by 1, in the same `$transaction` as the join row.

## Sharp edges (known, intentional to document)

These are real behaviors in the current code — call them out before "fixing" them:

- **`diy` would throw in the Processor.** The app sends `type: "diy"`, but `processVideo`'s `getResponseSchema`/`getSystemInstructions` only handle `cooking | face-masks | custom`; `diy` hits the `default` and throws "Unknown video type". This is masked today because DIY is shown as **"Coming Soon"** in the UI and isn't actually invoked.
- **Two names for one secret.** `X_API_KEY` (app) must equal `API_KEY` (Processor). Rotating one without the other breaks all analysis with a `401`.
- **Prompt logic is split across both repos.** The app decides the *prompt text* per type; the Processor independently decides the *system instruction + JSON schema* per type. Adding a new Analysis Type means editing both repos.
- **Raw-video cache read/write paths differ.** `ensureVideoExists` looks under `videos/<hash>.mp4`, but uploads land at `videos/<platform>/<hash>.mp4` — so the raw-video reuse cache never hits. (The sha256 *analysis* cache still short-circuits most repeats.)
- **Cache-hit path skips the per-user record and the credit charge.** When the app finds an existing `VideoAnalysis` for a URL, it returns that row directly — it does **not** create a `UserVideoAnalysis` for the current user, does not decrement their credit, and the returned row's `createdBy` is whoever first analyzed that URL.

## Configuration

| Secret | Repo | Purpose |
|---|---|---|
| `X_API_KEY` | app (`.env.server`) | Auth header sent to the Processor. |
| `API_KEY` | Firebase | The value the Processor checks `x-api-key` against. Must match `X_API_KEY`. |
| `API_HUT_KEY` | Firebase | Auth for the apihut.in scraping API. |
| Firebase AI / project config | Firebase | Gemini access + Storage bucket for videos, thumbnails, and caches. |
