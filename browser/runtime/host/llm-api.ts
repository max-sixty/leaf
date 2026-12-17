/* One generation against the host's model, independent of page state and data.
   The server owns credentials and request validation. A failed request is never
   retried here: it may already have incurred a charge. A widget asks through
   `Generate` (effect-widget.js). */
import { pageUrl, serverReachable } from "../state/context.js";
import { ServerClient } from "../transport/server-client.js";
import { getService } from "../base/document-context.js";
import type { JSONSchema7 } from "json-schema";

export async function generate(request: {
  input: string;
  instructions?: string;
  schema: JSONSchema7;
}) {
  if (!serverReachable()) throw new Error("LLM generation is available in live pages.");
  return getService(ServerClient).requestJson<{
    value: unknown;
    model: string;
    usage: { inputTokens: number | null; outputTokens: number | null };
    durationMs: number;
  }>(
    pageUrl("api/llm"),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    },
    "LLM generation",
  );
}
