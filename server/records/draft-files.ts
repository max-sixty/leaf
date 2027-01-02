/**
 * A widget whose words the user edits (a `body` record, as `lf-draft` has) is the file
 * bound under the widget's own id (`leaf file bind PAGE ID PATH`).
 *
 * The page transaction writes the file in the same step as the event that changes the
 * words, whether a save, an undo or a new revision, so the file never waits for the agent
 * to hear of a save. It writes only over words the page held. An event of the user's that
 * finds others in the file is refused, which keeps their words in the open editor beside
 * the reason; a revision goes live, and its author hears (`draftsApart`). The words come
 * from the page alone, so a change to the file reaches the page only as a revision.
 */
import { Effect, FileSystem, type Path, type PlatformError } from "effect";
import type { FileLock } from "../platform/file-lock";
import type { RefusedError, StructuredFinding } from "../platform/refusals";
import { namedBindings, readFile, saveFile } from "../source/file-bindings";
import { elementDeclaration, stateSpecs } from "../source/registry";
import { type RevisionCache, latestRevision, loadRevision } from "../source/revisions";
import { type EventRecord, readEvents } from "./events";
import { eventRefused, makeCheckFinding, makeFinding } from "./findings";
import { rewrittenBodies } from "./projection";
import { type WorkReading, pageWork } from "./workflows";

/** The words the user can edit in each widget of `ids` that `work` holds. */
const editableWords = (
  { page, registry, thread }: WorkReading,
  ids: ReadonlyArray<string>,
): ReadonlyMap<string, string> => {
  const out = new Map<string, string>();
  const holders = [
    { byId: thread.byId, projection: thread.projection },
    ...(page === null
      ? []
      : [{ byId: page.document.byId, projection: page.projection }]),
  ];
  for (const { byId, projection } of holders) {
    const rewrites = rewrittenBodies(projection.actions);
    for (const id of ids) {
      const element = byId.get(id);
      const specs = element && stateSpecs(elementDeclaration(registry, element.tag));
      if (specs?.some(([, { record }]) => record?.kind === "body")) {
        out.set(id, rewrites.get(id)?.[1] ?? element!.body ?? "");
      }
    }
  }
  return out;
};

const loggedWords = Effect.fnUntraced(function* (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
  ids: ReadonlyArray<string>,
) {
  const revision = latestRevision(events);
  if (revision === null) return new Map<string, string>();
  const { reading } = yield* loadRevision(pageDir, revision, events);
  return editableWords(pageWork(events, reading, revision), ids);
});

// A file ends its last line, where a draft's words don't.
const same = (one: string, other: string) => one.trim() === other.trim();

/** Why `id`'s file, which held `was`, can't be given `words`, or null once it holds them. */
const writeWords = (pageDir: string, id: string, was: string, words: string) =>
  Effect.gen(function* () {
    const file = yield* readFile(pageDir, id);
    if (file === null) return "this page no longer has access to its file";
    if (same(file.text, words)) return null;
    const { label, revision, text } = file;
    if (!same(text, was)) return `${label} has other words in it than this had`;
    const end = /\n*$/.exec(text)![0];
    yield* saveFile(pageDir, id, { revision, text: words.replace(/\n*$/, end) });
    return null;
  }).pipe(
    Effect.catchTags({
      FileBindingError: ({ message }) => Effect.succeed(message),
      StaleFileError: ({ message }) => Effect.succeed(message),
    }),
  );

/** Write the files of the drafts whose words `records`, about to join `log`, change. */
export const writeDraftFiles = Effect.fn("draftFiles.writeDraftFiles")(function* (
  pageDir: string,
  log: ReadonlyArray<EventRecord>,
  records: ReadonlyArray<EventRecord>,
): Effect.fn.Return<
  void,
  RefusedError | PlatformError.PlatformError,
  FileSystem.FileSystem | Path.Path | RevisionCache | FileLock
> {
  const change = records.find(
    ({ activation, kind }) =>
      activation !== undefined || kind === "action" || kind === "undo",
  );
  if (change === undefined) return;
  const ids = [...(yield* namedBindings(pageDir)).keys()];
  if (ids.length === 0) return;
  const before = yield* loggedWords(pageDir, log, ids);
  const after = yield* loggedWords(pageDir, [...log, ...records], ids);
  for (const [id, words] of after) {
    const was = before.get(id);
    if (was === undefined || was === words) continue;
    const reason = yield* writeWords(pageDir, id, was, words);
    if (reason !== null && change.activation === undefined) {
      return yield* eventRefused(makeFinding("draft-file", { reason }), change);
    }
  }
});

/** The drafts of `work` whose files can't be read, or hold words that neither it nor the
 *  page live at `events` shows, so the user's next save is refused. */
export const draftsApart = Effect.fn("draftFiles.draftsApart")(function* (
  pageDir: string,
  events: ReadonlyArray<EventRecord>,
  work: WorkReading,
) {
  const named = yield* namedBindings(pageDir);
  const ids = [...named.keys()];
  const found: Array<StructuredFinding> = [];
  if (ids.length === 0) return found;
  const live = yield* loggedWords(pageDir, events, ids);
  for (const [element, words] of editableWords(work, ids)) {
    const file = yield* readFile(pageDir, element).pipe(
      Effect.orElseSucceed(() => null),
    );
    const held = [words, live.get(element) ?? words];
    if (file === null || !held.some((one) => same(file.text, one))) {
      const { path } = named.get(element)!;
      found.push(makeCheckFinding("draft-apart", "", { element, path }));
    }
  }
  return found;
});

/** Why the file at `path` can't be bound as `id`: the page shows other words there. */
export const bindingRefusal = Effect.fn("draftFiles.bindingRefusal")(function* (
  pageDir: string,
  id: string,
  path: string,
) {
  const shown = (yield* loggedWords(pageDir, yield* readEvents(pageDir), [id])).get(id);
  if (shown === undefined) return null;
  const fs = yield* FileSystem.FileSystem;
  // `bindFile` says what is wrong with a file that can't be read.
  const text = yield* fs.readFileString(path).pipe(Effect.orElseSucceed(() => shown));
  return same(text, shown)
    ? null
    : makeCheckFinding("draft-apart", "", { element: id, path });
});
