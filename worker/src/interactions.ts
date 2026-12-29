/**
 * The edge's projection of a browser interaction batch into its log record.
 *
 * A batch is admitted by the schema the local server admits it by
 * (`interactionBatch` in `server/records/interaction-batch.ts`), so both doors take
 * the same batches, and one that fails is refused whole. The record then holds what
 * `server/records/interaction-batch.schema.json` lists (`filterKept`),
 * as a page's own trace does on a user's machine. A sample's capability and document
 * identity are logged only as support handles, and the user agent is left to
 * Cloudflare's own record of the request.
 */

import {
  admitInteractionBatch,
  filterKept,
} from "../../server/records/interaction-batch";
import { SAMPLE_ADDRESS_RE } from "../../server/source/page-paths";
import { sessionReference } from "./routing";

export function sampleInteractionReference(page: unknown): string | null {
  if (typeof page !== "string" || page.length > 4096 || !SAMPLE_ADDRESS_RE.test(page))
    return null;
  const segment = page.split("/").at(-1)?.split("~")[0];
  return segment ? sessionReference(segment) : null;
}

export type InteractionProjection = {
  tab: string;
  entries: Record<string, unknown>[];
};

// The batch as the edge logs it, or null when the batch is refused.
export function projectInteractionBatch(value: unknown): InteractionProjection | null {
  const admitted = admitInteractionBatch(value);
  if (admitted._tag === "Failure") return null;
  const { tab, entries } = admitted.success;
  return {
    tab,
    entries: entries.map(
      ({ observed_at, monotonic_ms, sequence, visibility, type, ...open }) => {
        const {
          sample,
          document,
          userAgent: _userAgent,
          ...held
        } = filterKept(open) as {
          sample?: string;
          document?: string;
          userAgent?: string;
        };
        return {
          observed_at,
          monotonic_ms,
          sequence,
          visibility,
          type,
          ...held,
          ...(sample && { sampleReference: sampleInteractionReference(sample) }),
          ...(document && {
            documentReference: sessionReference(document.replaceAll("-", "")),
          }),
        };
      },
    ),
  };
}

// Whether the visitor focused a text box, which the runtime's interaction log marks
// with `textBox`. Whatever they type there is about to be a write.
export function startsTyping(batch: InteractionProjection): boolean {
  return batch.entries.some(
    (entry) => entry.type === "focusin" && entry.textBox === true,
  );
}
