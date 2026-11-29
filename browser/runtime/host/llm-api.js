// Compiled from llm-api.ts by build/typescript.mjs; edit that file.
/* One generation against the host's model, independent of page state and data.
   The server owns credentials and request validation. A failed request is never
   retried here: it may already have incurred a charge. A widget asks through
   `Generate` (widget-services.js). */
import { offlineInteractive, pageUrl } from "../state/context.js";
import { requestJson } from "../transport/layer-client.js";
import { readPart } from "../state/semantic-state.js";

const live = readPart((root) => root.document.live);

export async function generate(request) {
  if (offlineInteractive || !live())
    throw new Error("LLM generation is available in live pages.");
  return requestJson(
    pageUrl("api/llm"),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request),
    },
    "LLM generation",
  );
}
