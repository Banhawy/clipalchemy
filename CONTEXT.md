# ClipAlchemy — Video Analysis

The language of ClipAlchemy's core capability: turning a social-media video into structured, readable instructions. This glossary covers the terms that span the Wasp app and the standalone Firebase **Video Processor**.

## Language

**Analysis**:
A request to turn one source video into an Output for one Category, plus the result once ready — its title, Output, thumbnail, and source URL. An Analysis has a **lifecycle** and exists before it has an Output (see Status); it is not synonymous with a finished result.
_Avoid_: result, report, generation

**Status**:
Where an Analysis is in its lifecycle: **pending** (queued) → **processing** (worker running ffmpeg + AI) → **complete** (Output ready) or **failed**. The client learns of completion by polling.
_Avoid_: state, stage

**Output**:
The markdown body the AI produces, stored on the Analysis and rendered to the user.
_Avoid_: response, text, content

**Category**:
The user-facing grouping chosen on the Categories page. Either **Built-in** (Cooking, Face Masks, DIY) or a **Custom Category**.
_Avoid_: kind, genre

**Custom Category**:
A user-defined Category (`CustomCategory`) that owns Prompt Templates and may be published as public.
_Avoid_: custom type

**Prompt Template**:
A named prompt belonging to a Custom Category; the selected one supplies the prompt text for an Analysis.
_Avoid_: template

**Analysis Type**:
The technical `type` value (`cooking | face-masks | diy | custom`) sent to the Video Processor that selects the AI's system instruction and response schema. Built-in Categories map to a type 1:1; **every Custom Category collapses to `custom`**.
_Avoid_: category (when you mean the `type` field)

**Video Processor**:
The standalone service that scrapes the source video, compresses it, runs the AI to produce an Output, and stores the artifacts. Deployed separately from the web tier and reached asynchronously; the web tier never does this work in-process.
_Avoid_: the API, the backend, Gemini (Gemini is the model it calls, not the Processor)

## Relationships

- A **Category** determines the **Analysis Type** the **Video Processor** receives.
- A **Custom Category** has many **Prompt Templates**; the chosen one supplies the prompt.
- The **Video Processor** produces an **Output**, persisted with metadata as an **Analysis**.
- An **Analysis** belongs to exactly one source video URL (unique per Analysis).

## Example dialogue

> **Dev:** "When a user runs one of their Custom Categories, what Analysis Type does the Processor see?"
> **Domain expert:** "Always `custom`. The Custom Category only swaps the prompt via its Prompt Template — the Processor uses the generic custom schema regardless of which Custom Category it was."

## Flagged ambiguities

- "analysis" was used for the stored record, the act of generating, and the markdown body — resolved: **Analysis** = the stored record, **Output** = the markdown, **Video Processor** = the function that produces it.
- "category" was used for both the user-facing grouping and the `type` field — resolved: **Category** (user-facing) vs **Analysis Type** (technical selector).
- The shared auth secret is named `X_API_KEY` on the app side and `API_KEY` on the Processor side — same value, two names.
