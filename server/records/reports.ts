/**
 * Worker reports: agent-declared state updates appended onto page widgets on
 * the active revision through event admission.
 */
import { Effect, type FileSystem, Path, type PlatformError } from "effect";
import {
  FileLock,
  type FileLockError,
  type LockTimeoutError,
} from "../platform/file-lock";
import {
  RefusedError,
  type StructuredFinding,
  formatFindingText,
  formatQuoted,
} from "../platform/refusals";
import { type RevisionCache, latestRevision } from "../source/revisions";
import { canonicalPath } from "../storage/files";
import { withActivatedPage } from "./activation";
import type { AgentVoice } from "./admission";
import type { EventRecord } from "./events";
import type { EventRefusedError } from "./findings";
import type { DuplicateEventIdError } from "./transaction";

const PLAIN_KEEPS = "a command does only what its arguments plainly say";

const detailFieldFinding = (field: string): StructuredFinding => {
  const said = `detail fields are name=value, got ${formatQuoted(field)}`;
  return {
    code: "detail-field",
    severity: "error",
    refuses: true,
    values: { field },
    said,
    keeps: PLAIN_KEEPS,
    text: formatFindingText(said, PLAIN_KEEPS),
  };
};

/** Parse `NAME=VALUE` detail field arguments for `leaf page report`. */
const parseReportFields = (
  fields: ReadonlyArray<string>,
): Effect.Effect<Readonly<Record<string, string>>, RefusedError> =>
  Effect.suspend(() => {
    const detail: Record<string, string> = {};
    for (const field of fields) {
      const eq = field.indexOf("=");
      if (eq <= 0) {
        const finding = detailFieldFinding(field);
        return Effect.fail(
          new RefusedError({
            reason: finding.text,
            findings: [finding],
          }),
        );
      }
      detail[field.slice(0, eq)] = field.slice(eq + 1);
    }
    return Effect.succeed(detail);
  });

/**
 * Activate saved source and append one admitted agent `report` event for
 * `widget` and `verb` with string `NAME=VALUE` detail fields.
 */
export const cmdReport = Effect.fn("reports.cmdReport")(function* (
  pageDir: string,
  widget: string,
  verb: string,
  fields: ReadonlyArray<string>,
  options?: { readonly voice?: AgentVoice | undefined },
): Effect.fn.Return<
  EventRecord,
  | RefusedError
  | EventRefusedError
  | DuplicateEventIdError
  | LockTimeoutError
  | FileLockError
  | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | FileLock | RevisionCache
> {
  const detail = yield* parseReportFields(fields);
  const pathService = yield* Path.Path;
  const fileLock = yield* FileLock;
  const canonicalDir = yield* canonicalPath(pageDir);

  return yield* fileLock.withLock(
    canonicalDir,
    () =>
      withActivatedPage(canonicalDir, ({ tx }) =>
        Effect.gen(function* () {
          const revision = latestRevision(tx.events);
          if (revision === null) {
            return yield* new RefusedError({
              reason: `no active revision; write ${pathService.join(tx.pageDir, "index.html")} first`,
            });
          }
          const { record } = yield* tx.appendAdmitted(
            {
              kind: "report",
              author: "agent",
              widget,
              verb,
              detail,
              revision,
            },
            options?.voice !== undefined ? { voice: options.voice } : undefined,
          );
          return record;
        }),
      ),
    { directory: true },
  );
});
