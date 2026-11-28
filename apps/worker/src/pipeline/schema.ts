import { Type, type Schema } from "@google/genai";
import type { ResponseSchema } from "@clipalchemy/contract";

const TYPE_MAP: Record<ResponseSchema["type"], Type> = {
  object: Type.OBJECT,
  array: Type.ARRAY,
  string: Type.STRING,
  number: Type.NUMBER,
  integer: Type.INTEGER,
  boolean: Type.BOOLEAN,
};

/**
 * The contract's `ResponseSchema` is plain JSON-Schema (lowercase `type`).
 * `@google/genai`'s `responseSchema` is typed as the OpenAPI-style `Schema`
 * whose `type` is the uppercase `Type` enum. This is the single adapter.
 * Pure; returns a fresh object.
 */
export function toGeminiSchema(schema: ResponseSchema): Schema {
  const out: Schema = { type: TYPE_MAP[schema.type] };
  if (schema.description !== undefined) out.description = schema.description;
  if (schema.required !== undefined) out.required = [...schema.required];
  if (schema.items !== undefined) out.items = toGeminiSchema(schema.items);
  if (schema.properties !== undefined) {
    out.properties = Object.fromEntries(
      Object.entries(schema.properties).map(([key, value]) => [key, toGeminiSchema(value)]),
    );
  }
  return out;
}
