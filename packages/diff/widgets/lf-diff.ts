/* lf-diff: a unified patch, or the change between two texts of a file, drawn file by
 * file with Pierre's static renderer (pierre.js) by an Effect UI component
 * (runtime/effect-widget.js) in the element's own tree, so the rendered lines take
 * selection anchors and the authored notes read between them.
 *
 * Sources. Every source form, an inline or bound patch text, a file manifest or a
 * file's two texts (`before` and `after`), becomes one list of per-file records
 * (`recordsOf`), parsed once per source, so a closed file renders only when it opens,
 * whichever form supplied it; the alternative, a second pipeline for patch text that
 * rendered every file eagerly, drifted from the manifest's on every fix. Pierre parses
 * file paths, modes and hunks; Leaf checks that every source file and its evidence can
 * be represented before any listing appears. When a manifest entry supplies its
 * preimage text (`before`), `applyPatch` derives the postimage and `hydratePartialDiff`
 * attaches both sides so hidden lines can expand; if `applyPatch` cannot apply the
 * preimage (for instance under `git diff -w` or a textconv driver), the file keeps its
 * valid partial parse without failing. Two compared texts parse directly through
 * `parseDiffFromFile` for the same reason.
 * A patch text is parsed strictly, so a malformed hunk never becomes incomplete
 * evidence, and its failure refuses the whole source, which the root shows in a box
 * of its own until a good source replaces it. A manifest's patches are parsed one by
 * one, so a patch this widget cannot draw refuses only its own file. Native operations
 * and textual hunks are independent: a metadata-only file has a commentable row
 * without an empty disclosure, and a file-type replacement keeps one file identity.
 *
 * Hidden lines. A hydrated or compared file draws expandable separators with Leaf's
 * inline text presses (`Show 20 ↓`, `Show 20 ↑`, `Show all` when more than 20 hidden
 * lines remain, or `Show all` alone at 20 or fewer — there is no standard `ACTIONS`
 * symbol for directional N-line expansion, so the controls use inline word labels with
 * directional arrows). Expanded lines persist in the tab as 1-based inclusive base-file
 * line ranges, so a revision that inserts or splits a hunk keeps the same lines open.
 * An authored note, an unresolved inline thread, or a trip (`WidgetReveal`) to a line
 * inside a collapsed gap expands that gap with two lines of surrounding context. A
 * separator's count of hidden lines and Pierre's "No newline at end of file" are the
 * page's words, as a file's change counts are, so a comment can point at them.
 *
 * Rendering. An open file's lines are drawn by a Subscription the component holds
 * while the file is wanted and its current rendering is missing (`subscriptions`), and
 * come back as data, each line's attributes and markup, which the Model keeps by path
 * (`rendered`) and the view draws. A file's first lines come in plain ink, so the page
 * shows them before any highlighting, and their syntax colours follow in batches of files
 * (`landing`), without moving a line. Each file's `DiffHunksRenderer` stays cached
 * beside its parse (`prepared`), so the Subscription that draws a file again with more
 * of its hidden lines re-slices the already highlighted rows rather than
 * highlighting them anew. Every line draws whole, so the reader, find in page and a
 * comment's passage reach all of its words; a line longer than Pierre's tokenize limit
 * draws uncoloured, since highlighting a minified line can take seconds. A press on a
 * separator leaves the user on what it showed once those rows arrive, while the press's
 * gesture still stands (`pressed`, held as a step's is by keyed Subscriptions). A revision keeps a
 * file's rendering where its parse is unchanged. A changed open file shows its previous
 * rows until its current ones arrive, so the reader's place holds. A closed or
 * filtered-out one draws none of them, and drops them as it comes into view (`inView`),
 * so neither find in page nor Leaf's travel to a passage reaches a previous revision's
 * words. Leaf's presentation waits on each open file while it renders, with a keyed
 * `Busy` of its own, so a file one cause opens never lands as another's. Rows
 * are keyed by the names their comments keep them by (`lineNames`), so an unchanged line
 * keeps its nodes, and a selection or focus in it, across a revision or expansion. Line conversations follow
 * the visible reader width while source lines may scroll sideways. Each source row owns
 * its gutter control; ordinary block flow places conversations and notes between rows.
 *
 * Folds. Each file's fold is bound to `entry.open` (`.open(open)` + `.on("toggle", ...)`),
 * so the view keeps `<details>` in step with `model.folds` while Effect UI preserves
 * browser-initiated toggles across redraws. The tab keeps the folds that differ from how
 * the source has its files (`foldsOf`), so a file that arrives in its default state keeps
 * nothing. A closed file seats no thread on its lines, so a fold says `lf-layout`.
 *
 * The filter. A source of two files or more draws a search over them; one file draws
 * none, since there is nothing to filter or open all of, and its count would restate
 * the file's own header. The search reserves its current source's longest count label,
 * so filtering files leaves its field and controls in place. A quiet press after the
 * count opens every file the filter shows, or closes them once all are open. A file
 * the filter leaves out is hidden until found, so find in page and Leaf's travel to a
 * passage in it show it again (`beforematch`). `view="file"` draws one active file for
 * a separate navigator; a datum reveal selects it without changing file or line
 * identities.
 *
 * Thread outlets. Each line or file with a non-outdated thread or active exact comment
 * anchored comment box renders a section holding `ThreadCards(h, { key, props: { datum } })` from
 * `/runtime/threads.js`. Unmounting a seat rescues any active anchored comment box or live reply
 * editor synchronously before DOM removal so focus, caret, and unsent words survive
 * patch refreshes without blur. Unresolved threads in collapsed gaps auto-expand their
 * gap and retain that expansion in `model.threadExpanded` across remote resolution.
 *
 * Notes. The view places each authored `<lf-diff-note>` in a `.lf-diff-note-outlet`
 * wrapper (`data-lf-authored`) under its line via `drawSource`, reading note addresses
 * directly from `props.children`. A closed file keeps its notes in its disclosure until
 * its source rows exist. A note whose coordinate is missing stays readable at the file's
 * foot, or the diff's foot when the file itself is absent, under the address that could
 * not be placed, which its outlet states. Author notes use the same coordinate resolver
 * as cross-widget navigation.
 *
 * Keys and walks. `]` and `[` step through hunks, `}` and `{` through files, `/` goes
 * to the filter and Escape clears it, then leaves it. A step starts in the file the user
 * is in (`FindStep`) and lands at once where its destination is drawn. One that reaches
 * a closed or rendering file opens it and keeps its destination in the Model; keyed
 * Subscriptions hold the pressing gesture's intent (`retainUserIntent`) and report
 * whether it still stands once the destination is drawn, and only then does the step
 * land (`Land`). A press on a separator waits on the same hold. Each landing stands
 * Leaf's walk stop (`WalkStop`) on the stop it reached, with its place among the hunks
 * of its file or the files the walk crosses, which Leaf's panel says. */
import {
  Atom,
  Command,
  Component,
  Effect,
  Equal,
  Html,
  HtmlCommand,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  afterPresentation,
  asSearchField,
  focusDestination,
  langForPath,
  onCurrentLocation,
  onPress,
  retainUserIntent,
  scrollerFor,
  scrollIntoView,
} from "/runtime/widget-api.js";
import { ComposeThread, ThreadCards, readThreads } from "/runtime/threads.js";
import {
  Announce,
  asReadingRegion,
  Busy,
  datumMarks,
  defineWidget,
  type DrawnKeys,
  drawRoot,
  drawSource,
  InputReading,
  Kept,
  ShowFailure,
  type SourceElement,
  SourceElementRef,
  type SourceNode,
  SourceNodes,
  WalkStop,
  type WidgetKeys,
  WidgetOutput,
  widgetProps,
  WidgetReveal,
  withKeys,
} from "/runtime/effect-widget.js";
import {
  actionPress,
  offerAttributes,
  pressAttributes,
  searchFieldMarks,
  searchFieldView,
} from "/runtime/lib/controls.js";
import { valueDigest } from "/runtime/lib/digest.js";
import { contents, noop, strictRef } from "/runtime/lib/effect-helpers.js";
import { keeps, layoutPx } from "/runtime/lib/keeps.js";
import { ensureSyntaxLanguage, hangColumns } from "/runtime/lib/syntax-tokens.js";
import { describeFailure } from "/runtime/lib/exception.js";
import { reportFailure } from "/runtime/lib/failure.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";
import {
  applyPatch,
  hydratePartialDiff,
  parseDiffFromFile,
  parsePatchFiles,
} from "/vendor/pierre-parser.esm.js";
import {
  diffFileKey as fileKey,
  diffLocationKey,
  findDiffFile,
  findDiffLine,
  lineNames,
  readDiffCoordinate,
} from "./diff-coordinates.js";
import type { DiffCoordinate } from "./diff-coordinates.js";
import { pierre } from "./pierre.js";
import type {
  DiffHunksRenderer as PierreDiffHunksRenderer,
  DiffHunksRendererOptions,
  ExpandedHunksMap,
  ExpansionDirections,
  FileDiffMetadata,
  ParseDiffOptions,
  RowSpec,
} from "@pierre/diffs";
import type { View } from "effect/ui";
import type { CreatePatchOptionsNonabortable } from "diff";
import type {
  DataFileList,
  DataTextDocument,
  DataUnifiedDiff,
} from "../../../browser/types/contract.js";

// ---------------------------------------------------------------------------
// Sources: one list of per-file records for every form
// ---------------------------------------------------------------------------

type FileRecord = {
  path: string;
  previousPath?: string;
  operation: "copy" | "rename" | "add" | "delete" | "modify";
  hunkCount: number;
  binary: boolean;
  oldMode?: string;
  newMode?: string;
  additions: number;
  deletions: number;
};
type ParsedFile = FileDiffMetadata & { record: FileRecord };
type FileSummary = Pick<FileRecord, "path"> & Partial<Omit<FileRecord, "path">>;
/** A file of the source: its parse, with the key its rendering goes by, or the error
 *  that refused it. */
type SourceFile = { path: string } & (
  | { file: ParsedFile; fileKey: string }
  | { error: unknown }
);
type ParsedSource = Extract<SourceFile, { file: ParsedFile }>;
/** A source's files, or the error that refused the whole source. */
type Records =
  | { files: readonly SourceFile[] }
  | { error: unknown; text: string | null };

/** Two texts of one file, `before` and `after` as bound, which the widget compares. */
type Comparison = { before: DataTextDocument; after: DataTextDocument };
type DiffSource = DataUnifiedDiff | Comparison;

// What a file with no name is called.
const UNNAMED = "(unnamed file)";

const hunkCounts = (hunks: FileDiffMetadata["hunks"]) =>
  hunks.reduce(
    (counts, hunk) => ({
      additions: counts.additions + hunk.additionLines,
      deletions: counts.deletions + hunk.deletionLines,
    }),
    { additions: 0, deletions: 0 },
  );

function recordFile(patch: string, path: string, before?: string) {
  const [file, extra] = parsedFiles(patch).map(({ file }) => file);
  if (!file || extra || file.name !== path)
    throw new Error(`the patch for ${path} does not contain that one file`);
  if (
    before !== undefined &&
    file.isPartial &&
    file.hunks.length > 0 &&
    (file.type === "change" || file.type === "rename-changed")
  ) {
    const after = applyPatch(before, patch);
    if (after !== false) {
      hydratePartialDiff("merge", file, {
        oldFile: { name: file.prevName ?? file.name, contents: before },
        newFile: { name: file.name, contents: after },
      });
    }
  }
  return file;
}

// The records every source form renders from, one per file, each holding its parsed
// file or the error that refused it. A manifest's producer leaves judging a patch to
// this widget, so a patch it cannot draw refuses only its own file; the path keys a
// record in either form; the contract refuses a manifest that repeats one, and
// `parsedFiles` refuses a patch text that does. Two compared texts parse directly
// through Pierre (`comparedFiles`) so their unchanged lines stay expandable.
function sourceFiles(source: DiffSource): SourceFile[] {
  if (typeof source === "object" && "after" in source) return comparedFiles(source);
  if (typeof source === "string")
    return parsedFiles(source).map(({ file, text }) => keyed(file.name, file, text));
  return source.files.map(({ path, patch, before }) => {
    try {
      return keyed(path, recordFile(patch, path, before), [patch, before ?? null]);
    } catch (error) {
      return { path, error };
    }
  });
}

// A file's rendering is keyed by what its rows show, so a revision that leaves a file's
// text alone keeps its rows, and the key names the render a Subscription runs.
function keyed(path: string, file: ParsedFile, shown: unknown): SourceFile {
  return { path, file, fileKey: `${valueDigest(shown)}:${path}` };
}

// Two texts of one file compare with Git's three lines of context, and draw no file
// where they are identical. The file takes the name the current text gives it, or else
// the earlier text's, or else `UNNAMED`, since two plain strings still compare. Passing
// both whole texts to `parseDiffFromFile` keeps `isPartial: false` so hidden lines can
// expand between and around hunks.
function comparedFiles({ before, after }: Comparison): SourceFile[] {
  const oldText = typeof before === "string" ? before : before.text;
  const newText = typeof after === "string" ? after : after.text;
  if (oldText === newText) return [];
  const named = [after, before].find((side) => typeof side === "object");
  const name = (typeof named === "object" && named.name) || UNNAMED;
  const file = joinChangeRuns(
    parseDiffFromFile(
      { name, contents: oldText },
      { name, contents: newText },
      { context: 3, preferredDiffLib: "jsdiff" },
      true,
    ),
  );
  const { additions, deletions } = hunkCounts(file.hunks);
  const record: FileRecord = {
    path: name,
    operation: "modify",
    hunkCount: file.hunks.length,
    binary: false,
    additions,
    deletions,
  };
  return [keyed(name, { ...file, record }, [oldText, newText])];
}

// The files each reading of a diff's source holds, parsed once for each: a patch under
// its reading, two compared texts under the current text's reading and then the
// earlier text's, so diffs that compare one text against different earlier texts each
// keep their own. A parse is a function of its readings alone, which stay the same
// objects while the data they read does (host/data.js), so it is kept while they stand
// and goes with them. Every draw and update of a diff and its `standIn` option read the
// one parse, however many diffs the page holds, and its files keep their identity for
// `h.lazy` and their highlighting (`prepared`). A view that mounts again once its
// readings have gone parses its source again.
const parsed = new WeakMap<
  object,
  { patch?: Records; readonly against: WeakMap<object, Records> }
>();

type SourceProps = {
  readonly value?: InputReading<DataUnifiedDiff> | undefined;
  readonly beforeText?: InputReading<DataTextDocument> | undefined;
  readonly afterText?: InputReading<DataTextDocument> | undefined;
};

/** The page source each text came from: a patch's, or each compared text's. A removed
 *  line shows the earlier text, so it names `before` where two texts are compared. */
type Origins = {
  readonly before: string | null;
  readonly after: string | null;
};

/** Where the texts the props hold came from, read from their readings, which a parse of
 *  the same text read through another source leaves as they are. */
function originsOf({ value, beforeText, afterText }: SourceProps): Origins {
  const sourceOf = (reading: InputReading | undefined) =>
    reading?.origin?.source ?? null;
  const patch = sourceOf(value);
  return beforeText?.value != null && afterText?.value != null
    ? { before: sourceOf(beforeText), after: sourceOf(afterText) }
    : { before: patch, after: patch };
}

/** The files of the source the props hold, or null while there is none (`parsed`). */
function recordsOf({ value, beforeText, afterText }: SourceProps): Records | null {
  const held: { reading: object; before?: object; source: DiffSource } | null =
    beforeText?.value != null && afterText?.value != null
      ? {
          reading: afterText,
          before: beforeText,
          source: { before: beforeText.value, after: afterText.value },
        }
      : value?.value != null
        ? { reading: value, source: value.value }
        : null;
  if (!held) return null;
  const { reading, before, source } = held;
  let byReading = parsed.get(reading);
  if (!byReading) parsed.set(reading, (byReading = { against: new WeakMap() }));
  const hit = before ? byReading.against.get(before) : byReading.patch;
  if (hit) return hit;
  let records: Records;
  try {
    records = { files: sourceFiles(source) };
  } catch (error) {
    records = { error, text: typeof source === "string" ? source : null };
  }
  if (before) byReading.against.set(before, records);
  else byReading.patch = records;
  return records;
}

// A manifest's patch must describe its keyed logical file, including both native
// sections of a file-type replacement. All display metadata comes from this parse.
function fileRecord(file: FileDiffMetadata, section: string): FileRecord {
  const copyFrom = /^copy from /m.test(section);
  const copyTo = /^copy to /m.test(section);
  const renameFrom = /^rename from /m.test(section);
  const renameTo = /^rename to /m.test(section);
  if (copyFrom !== copyTo || renameFrom !== renameTo)
    throw new Error("diff has incomplete copy or rename headers");
  if (/^old mode /m.test(section) !== /^new mode /m.test(section))
    throw new Error("diff has incomplete mode headers");
  if (copyFrom || renameFrom) {
    // Pierre resolves a path from the source headers too. Read its metadata alone
    // to catch a conflicting copy or rename source without decoding Git paths here.
    const header = section.slice(
      0,
      section.search(/^--- /m) < 0 ? section.length : section.search(/^--- /m),
    );
    const metadata = parsePatchFiles(header, { throwOnError: true }).flatMap(
      (patch) => patch.files,
    )[0];
    if (metadata?.prevName !== file.prevName || metadata?.name !== file.name)
      throw new Error("diff has conflicting copy or rename paths");
  }
  const operation = copyFrom
    ? "copy"
    : renameFrom
      ? "rename"
      : file.type === "new"
        ? "add"
        : file.type === "deleted"
          ? "delete"
          : "modify";
  const binary = /^(?:Binary files .+ differ|GIT binary patch)$/m.test(section);
  // A file header without hunks would silently omit its source evidence.
  if (!file.hunks.length && /^(?:---|\+\+\+) /m.test(section))
    throw new Error("diff has source headers without textual hunks");
  const oldMode = operation === "add" ? undefined : (file.prevMode ?? file.mode);
  const newMode = operation === "delete" ? undefined : file.mode;
  const { additions, deletions } = hunkCounts(file.hunks);
  return {
    path: file.name,
    ...(file.prevName ? { previousPath: file.prevName } : {}),
    operation,
    hunkCount: file.hunks.length,
    binary,
    ...(oldMode ? { oldMode } : {}),
    ...(newMode ? { newMode } : {}),
    additions,
    deletions,
  };
}

function replacementFile(files: readonly [ParsedFile, ...ParsedFile[]]): ParsedFile {
  const deleted = files.find((file) => file.record.operation === "delete");
  const added = files.find((file) => file.record.operation === "add");
  const oldMode = deleted?.record.oldMode;
  const newMode = added?.record.newMode;
  if (
    files.length !== 2 ||
    !deleted ||
    !added ||
    !oldMode ||
    !newMode ||
    (parseInt(oldMode, 8) & 0o170000) === (parseInt(newMode, 8) & 0o170000)
  )
    throw new Error(`unified diff repeats file path ${files[0].name}`);
  const hunkCount = Number(files.some((file) => file.record.hunkCount > 0));
  // A different file type consumes the old object and produces the new one, even
  // when both carry identical text. jsdiff's comparator keeps that meaning. Pierre
  // passes it on to jsdiff, though its options type lists only @pierre/patches' keys.
  const everyLineChanges: ParseDiffOptions & CreatePatchOptionsNonabortable = {
    preferredDiffLib: "jsdiff",
    comparator: () => false,
  };
  const side = (file: ParsedFile, lines: readonly string[]) =>
    file.record.binary ? null : { name: file.name, contents: lines.join("") };
  const file = hunkCount
    ? parseDiffFromFile(
        side(deleted, deleted.deletionLines),
        side(added, added.additionLines),
        everyLineChanges,
        true,
      )
    : { ...added, hunks: [] };
  const record: FileRecord = {
    path: added.name,
    operation: "modify",
    hunkCount,
    binary: deleted.record.binary || added.record.binary,
    oldMode,
    newMode,
    additions: added.record.additions,
    deletions: deleted.record.deletions,
  };
  return { ...file, record };
}

// What the widget can present, which it alone judges: the diff package's
// `patch_manifest.ts` preserves the evidence, and an entry refused here reports when
// its listing appears, even when its textual file stays closed.
// `tests/diff_patch_cases.json` is the table of cases.
function parsedFiles(source: string): { file: ParsedFile; text: string }[] {
  const files = parsePatchFiles(source, { throwOnError: true }).flatMap(
    (patch) => patch.files,
  );
  const sections = source
    .split(/(?=^diff --git )/m)
    .filter((section) => section.startsWith("diff --git "));
  if (!files.length) throw new Error("empty diff");
  const alignmentError = () =>
    new Error(
      "Expected a Git patch with a diff --git header for each file; preserve the file headers from git diff.",
    );
  const owners = new Map<
    string,
    { files: [ParsedFile, ...ParsedFile[]]; text: string }
  >();
  const parsed = files.values();
  for (const section of sections) {
    const next = parsed.next();
    if (next.done) throw alignmentError();
    const file = { ...next.value, record: fileRecord(next.value, section) };
    const owned = owners.get(file.name);
    if (owned) {
      owned.files.push(file);
      owned.text += section;
    } else owners.set(file.name, { files: [file], text: section });
  }
  if (!parsed.next().done) throw alignmentError();
  return [...owners.values()].map(({ files, text }) => ({
    file: joinChangeRuns(files.length === 1 ? files[0] : replacementFile(files)),
    text,
  }));
}

// Pierre splits a change whose deleted and added line counts differ into pieces, so
// its most similar lines pair up (`realignChangeContentBySimilarity`, run by
// `parsePatchFiles` since @pierre/diffs 1.3.0). That serves a split view, which Leaf
// never draws. In the unified view it interleaves a rewrite's deleted lines among its
// added ones, cutting the new code apart and painting the text it paired as changed
// words. Leaf joins the pieces back into the one
// change git wrote, its deletions above its additions. A git patch never puts two
// changes side by side without context, so a one-sided change beside another is always
// such a piece. The rows, line numbers and comment coordinates are the same either way.
function joinChangeRuns<T extends FileDiffMetadata>(file: T): T {
  for (const hunk of file.hunks) {
    const content: FileDiffMetadata["hunks"][number]["hunkContent"] = [];
    for (const part of hunk.hunkContent) {
      const last = content.at(-1);
      if (
        part.type !== "change" ||
        last?.type !== "change" ||
        ![part, last].some((change) => !change.deletions || !change.additions)
      ) {
        content.push({ ...part });
        continue;
      }
      last.deletions += part.deletions;
      last.additions += part.additions;
    }
    hunk.hunkContent = content;
  }
  return file;
}

// ---------------------------------------------------------------------------
// Lines and their names
// ---------------------------------------------------------------------------

type Side = "both" | "old" | "new";
type SourceLine = {
  path: string;
  hunk: number;
  side: Side;
  oldLine?: number;
  newLine?: number;
};

// Each line carries the index of the hunk it came out of. A hunk is the unit a reviewer
// moves in — one `@@` header is one place the author changed something — and it is
// knowable only here, where the parse is still grouped.
function sourceLines(file: FileDiffMetadata): SourceLine[] {
  const lines: SourceLine[] = [];
  for (const [hunk, chunk] of file.hunks.entries()) {
    let oldLine = chunk.deletionStart;
    let newLine = chunk.additionStart;
    for (const part of chunk.hunkContent) {
      if (part.type === "context") {
        for (let index = 0; index < part.lines; index++)
          lines.push({
            path: file.name,
            hunk,
            side: "both",
            oldLine: oldLine++,
            newLine: newLine++,
          });
        continue;
      }
      for (let index = 0; index < part.deletions; index++)
        lines.push({ path: file.name, hunk, side: "old", oldLine: oldLine++ });
      for (let index = 0; index < part.additions; index++)
        lines.push({ path: file.name, hunk, side: "new", newLine: newLine++ });
    }
  }
  return lines;
}

// Each side's lines by the names a comment keeps them by (`lineNames`): those of the
// patch's hunks, or every line where the file came whole, so expanding hidden lines
// renames none. Only a removed line goes by its name in the old text.
type LineNames = Readonly<Record<"old" | "new", ReadonlyMap<number, string>>> & {
  /** The line each name is, by its numbers. */
  readonly lines: ReadonlyMap<string, DiffCoordinate>;
};
const namesByFile = new WeakMap<ParsedFile, LineNames>();
function namesOf(file: ParsedFile): LineNames {
  let found = namesByFile.get(file);
  if (!found) {
    const path = file.name;
    const given = sourceLines(file);
    const named = (side: "old" | "new", words: readonly string[]) => {
      const numbers = file.isPartial
        ? given.flatMap((line) => (side === "old" ? line.oldLine : line.newLine) ?? [])
        : words.map((_, index) => index + 1);
      return lineNames(
        path,
        side,
        numbers.map((line, index) => [line, words[index]!.replace(/\r?\n$/, "")]),
      );
    };
    const removed = named("old", file.deletionLines);
    const current = named("new", file.additionLines);
    const old = new Map<number, string>();
    const lines = new Map<string, DiffCoordinate>();
    for (const [newLine, name] of current)
      lines.set(name, { path, side: "new", newLine });
    for (const line of given) {
      const name =
        line.side === "old" ? removed.get(line.oldLine!)! : current.get(line.newLine!)!;
      if (line.side === "old") old.set(line.oldLine!, name);
      lines.set(name, line);
    }
    found = { old, new: current, lines };
    namesByFile.set(file, found);
  }
  return found;
}

const lineKey = (
  file: ParsedFile,
  { side, oldLine, newLine }: Pick<DiffCoordinate, "side" | "oldLine" | "newLine">,
) =>
  side === "old"
    ? namesOf(file).old.get(oldLine ?? 0)
    : namesOf(file).new.get(newLine ?? 0);

/** `coordinate` by its line's number in `file`, which its text alone gives a line named
 *  by its words, or null where the file no longer holds that line. */
function numbered(file: ParsedFile, coordinate: DiffCoordinate): DiffCoordinate | null {
  const { name } = coordinate;
  return name === undefined ? coordinate : (namesOf(file).lines.get(name) ?? null);
}

// The first line of each hunk: the places `]` and `[` land, read off the parse, so a
// file not yet drawn has them too.
const heads = new WeakMap<ParsedFile, string[]>();
const hunkHeads = (file: ParsedFile) => {
  let found = heads.get(file);
  if (!found) {
    found = sourceLines(file)
      .filter((line, index, lines) => line.hunk !== lines[index - 1]?.hunk)
      .map((line) => lineKey(file, line)!);
    heads.set(file, found);
  }
  return found;
};

const lineLabel = ({ path, side, oldLine, newLine }: DiffCoordinate) => {
  const file = path || UNNAMED;
  if (side === "old") return `${file} · old line ${oldLine}`;
  if (side === "new") return `${file} · new line ${newLine}`;
  return `${file} · old line ${oldLine} · new line ${newLine}`;
};

// A line number's name holds the numbers its gutter shows in the order it shows them,
// so a user who speaks what they see reaches it (WCAG 2.5.3, Label in Name).
const gutterLabel = (coordinate: DiffCoordinate) =>
  coordinate.side === "both"
    ? `${coordinate.path || UNNAMED} · old and new line ${coordinate.oldLine} ${coordinate.newLine}`
    : lineLabel(coordinate);

const fileLabel = ({ path }: { path: string }) => `${path || UNNAMED} · file`;

// The file of the diff's data a key names something of, by the parse its view draws
// from (`recordsOf`), and what the key names there: null while there is no data, and no
// `entry` where the data holds no such file.
function heldFor(key: string, data: SourceProps) {
  const records = recordsOf(data);
  if (!records || !("files" in records)) return null;
  const coordinate = readDiffCoordinate(key);
  const entry = findDiffFile(
    records.files.map((source) => ({
      path: source.path,
      record: "file" in source ? source.file.record : { path: source.path },
      parsed: "file" in source ? source.file : null,
    })),
    coordinate,
  );
  return { coordinate, entry };
}

// What Leaf calls a datum (`datumLabel`, an option of `defineWidget`): a line by its
// number, as its row's label does, whether or not the row is drawn, and one the data no
// longer holds by its words.
const datumLabel = (key: string, data: SourceProps) => {
  const coordinate = readDiffCoordinate(key);
  if (!coordinate || coordinate.source) return null;
  if (coordinate.file) return fileLabel(coordinate);
  const file = heldFor(key, data)?.entry?.parsed;
  const at = file && numbered(file, coordinate);
  if (at) return lineLabel(at);
  const { side, by } = coordinate;
  const words = String(by).trim();
  const line =
    typeof by === "number" ? `${side} line ${by}` : words ? `“${words}”` : "blank line";
  return `${coordinate.path || UNNAMED} · ${line}`;
};

// Where a key the diff hasn't drawn stands (`standIn`, an option of `defineWidget`): on
// its file's head, as a folded file shows its head alone, or, for an address by number
// (`source`), on the row drawn for its line. A line the file no longer holds, such as a
// removed line put back, is gone from there. A file the data can't parse keeps every line
// it held.
const standIn = (key: string, data: SourceProps) => {
  const held = heldFor(key, data);
  if (!held) return [key];
  const { coordinate, entry } = held;
  if (!coordinate || !entry) return [];
  const head = fileKey(entry.path);
  if (!entry.parsed) return [key, head];
  if (!coordinate.source)
    return numbered(entry.parsed, coordinate) ? [key, head] : [head];
  const line = findDiffLine(sourceLines(entry.parsed), coordinate);
  return line ? [key, lineKey(entry.parsed, line)!, head] : [key, head];
};

export function patchHolds(patch: InputReading<DataUnifiedDiff>, key: string): boolean {
  const { coordinate, entry } = heldFor(key, { value: patch }) ?? {};
  const file = entry?.parsed;
  return Boolean(
    file &&
    coordinate &&
    (findDiffLine(sourceLines(file), coordinate) ?? expansionForLine(file, coordinate)),
  );
}

function operationWord(record: FileSummary) {
  return record.operation === "add"
    ? "added"
    : record.operation === "delete"
      ? "deleted"
      : record.operation === "rename"
        ? "renamed"
        : record.operation === "copy"
          ? "copied"
          : "";
}

function evidenceWords(record: Partial<FileRecord>) {
  const words = [];
  if (record.binary) words.push("binary content");
  // Added/deleted ordinary files need no mode label; retain every actual mode
  // change and the type or executable bit of a file with only one side.
  if ((record.oldMode ?? "100644") !== (record.newMode ?? "100644")) {
    words.push(
      record.oldMode && record.newMode
        ? `mode ${record.oldMode} → ${record.newMode}`
        : `mode ${record.newMode ?? record.oldMode}`,
    );
  }
  return words.join(" · ");
}

const metadataWords = (record: FileSummary) =>
  [operationWord(record), evidenceWords(record)].filter(Boolean).join(" · ");

// ---------------------------------------------------------------------------
// Hidden-line expansion: base-file line ranges and gap lookup
// ---------------------------------------------------------------------------

const EXPAND_CHUNK = 20;

type LineRange = { readonly start: number; readonly end: number };
type FileExpansion = readonly LineRange[];

const EMPTY_EXPANSION: FileExpansion = Object.freeze([]);

// Pierre's hunk boundary convention: a pure-insertion or pure-deletion side with count 0
// anchors at `start`, while a non-empty side begins at `start - 1`.
const hunkBoundary = (start: number, count: number) =>
  count === 0 ? start : start - 1;

function gapKeyOf(file: FileDiffMetadata, hunkIndex: number): string {
  const hunk = file.hunks[hunkIndex];
  if (!hunk) return "tail";
  return `before:${hunkBoundary(hunk.deletionStart, hunk.deletionCount) + 1}`;
}

type Gap = {
  readonly hunkIndex: number;
  readonly oldStart: number;
  readonly oldEnd: number;
  readonly newStart: number;
  readonly newEnd: number;
  readonly size: number;
  readonly first: boolean;
  readonly last: boolean;
};

function fileGaps(file: FileDiffMetadata): Gap[] {
  if (file.isPartial || !file.hunks.length) return [];
  const gaps: Gap[] = [];
  let prevOldEnd = 0;
  let prevNewEnd = 0;
  const push = (
    hunkIndex: number,
    oldStart: number,
    oldEnd: number,
    newStart: number,
    newEnd: number,
    first: boolean,
    last: boolean,
  ) => {
    const size = Math.min(oldEnd - oldStart + 1, newEnd - newStart + 1);
    if (size > 0)
      gaps.push({
        hunkIndex,
        oldStart,
        oldEnd: oldStart + size - 1,
        newStart,
        newEnd: newStart + size - 1,
        size,
        first,
        last,
      });
  };
  for (const [index, hunk] of file.hunks.entries()) {
    const oldEnd = hunkBoundary(hunk.deletionStart, hunk.deletionCount);
    const newEnd = hunkBoundary(hunk.additionStart, hunk.additionCount);
    push(index, prevOldEnd + 1, oldEnd, prevNewEnd + 1, newEnd, index === 0, false);
    prevOldEnd = oldEnd + hunk.deletionCount;
    prevNewEnd = newEnd + hunk.additionCount;
  }
  push(
    file.hunks.length,
    prevOldEnd + 1,
    file.deletionLines.length,
    prevNewEnd + 1,
    file.additionLines.length,
    false,
    true,
  );
  return gaps;
}

// The Model keeps each file's expanded 1-based base-file line ranges, so Story tests see
// every expansion and revisions inserting hunks keep the same lines open; the file's
// Subscription re-slices the cached renderer from those ranges.
function mergeRanges(
  a: FileExpansion | undefined,
  b: FileExpansion | undefined,
): FileExpansion {
  const all = [...(a ?? []), ...(b ?? [])]
    .filter(({ start, end }) => start >= 1 && start <= end)
    .sort((x, y) => x.start - y.start || x.end - y.end);
  if (!all.length) return EMPTY_EXPANSION;
  const merged: { start: number; end: number }[] = [];
  for (const range of all) {
    const last = merged.at(-1);
    if (last && range.start <= last.end + 1) last.end = Math.max(last.end, range.end);
    else merged.push({ start: range.start, end: range.end });
  }
  return merged;
}

const sameRanges = (a: FileExpansion | undefined, b: FileExpansion) =>
  (a?.length ?? 0) === b.length &&
  b.every((range, index) => {
    const prev = a?.[index];
    return prev?.start === range.start && prev.end === range.end;
  });

/** Project a file's expanded base-file line ranges onto Pierre's per-hunk expansion map. */
export function toExpandedMap(
  file: FileDiffMetadata,
  expanded: FileExpansion | undefined,
): ExpandedHunksMap {
  const map: ExpandedHunksMap = new Map();
  if (!expanded?.length) return map;
  for (const gap of fileGaps(file)) {
    let fromStart = 0;
    let fromEnd = 0;
    for (const { start, end } of expanded) {
      const s = Math.max(start, gap.oldStart);
      const e = Math.min(end, gap.oldEnd);
      if (s > e) continue;
      if (gap.first) fromEnd = Math.max(fromEnd, gap.oldEnd - s + 1);
      else if (gap.last) fromStart = Math.max(fromStart, e - gap.oldStart + 1);
      else if (s === gap.oldStart)
        fromStart = Math.max(fromStart, e - gap.oldStart + 1);
      else if (e === gap.oldEnd) fromEnd = Math.max(fromEnd, gap.oldEnd - s + 1);
      else if (e - gap.oldStart <= gap.oldEnd - s)
        fromStart = Math.max(fromStart, e - gap.oldStart + 1);
      else fromEnd = Math.max(fromEnd, gap.oldEnd - s + 1);
    }
    if (fromStart > 0 || fromEnd > 0) map.set(gap.hunkIndex, { fromStart, fromEnd });
  }
  return map;
}

function fileExpandedKey(
  file: FileDiffMetadata | null,
  expanded: FileExpansion | undefined,
): string {
  if (!file || !expanded?.length) return "";
  const parts: string[] = [];
  for (const [index, { fromStart, fromEnd }] of toExpandedMap(file, expanded))
    parts.push(`${index}:${fromStart},${fromEnd}`);
  return parts.join(";");
}

/** The 1-based base-file line range that brings a collapsed `coordinate` into view with
 *  two lines of surrounding context, or null when the line is not hidden in a gap. */
export function expansionForLine(
  file: FileDiffMetadata | null | undefined,
  coordinate: DiffCoordinate | null | undefined,
): LineRange | null {
  if (!file || file.isPartial || !file.hunks.length || !coordinate || coordinate.file)
    return null;
  for (const gap of fileGaps(file)) {
    let offset: number;
    if (coordinate.side === "old") {
      if (
        coordinate.oldLine == null ||
        coordinate.oldLine < gap.oldStart ||
        coordinate.oldLine > gap.oldEnd
      )
        continue;
      offset = coordinate.oldLine - gap.oldStart + 1;
    } else if (coordinate.side === "new") {
      if (
        coordinate.newLine == null ||
        coordinate.newLine < gap.newStart ||
        coordinate.newLine > gap.newEnd
      )
        continue;
      offset = coordinate.newLine - gap.newStart + 1;
    } else {
      return null;
    }
    const pad = 2;
    const line = gap.oldStart + offset - 1;
    if (gap.first)
      return { start: Math.max(gap.oldStart, line - pad), end: gap.oldEnd };
    if (gap.last) return { start: gap.oldStart, end: Math.min(gap.oldEnd, line + pad) };
    return offset <= gap.size / 2
      ? { start: gap.oldStart, end: Math.min(gap.oldEnd, line + pad) }
      : { start: Math.max(gap.oldStart, line - pad), end: gap.oldEnd };
  }
  return null;
}

// ---------------------------------------------------------------------------
// Rendering: Pierre's rows as data
// ---------------------------------------------------------------------------

type Attributes = Readonly<Record<string, string>>;
type LineRow = {
  readonly kind: "line";
  readonly key: string;
  readonly side: Side;
  readonly oldLine: number | null;
  readonly newLine: number | null;
  readonly head: boolean;
  readonly hang: number;
  readonly attrs: Attributes;
  readonly html: string;
};
type SeparatorRow = {
  readonly kind: "separator";
  readonly gapKey: string;
  readonly start: number;
  readonly end: number;
  readonly lines: number;
  readonly up: boolean;
  readonly down: boolean;
  readonly chunked: boolean;
  readonly attrs: Attributes;
};
type ChromeRow = {
  readonly kind: "chrome";
  readonly attrs: Attributes;
  readonly html: string;
};
type Row = LineRow | SeparatorRow | ChromeRow;
/** A file's drawn rows, and the parse and expansions they were drawn from. */
type Rendering = {
  readonly fileKey: string;
  readonly expandedKey: string;
  readonly digits: number;
  readonly columns: 1 | 2;
  readonly rows: readonly Row[];
  /** Whether the rows have the syntax colours they will ever have. */
  readonly coloured: boolean;
};

const OPTIONS: Readonly<DiffHunksRendererOptions> = Object.freeze({
  diffStyle: "unified",
  diffIndicators: "classic",
  disableLineNumbers: false,
  disableFileHeader: true,
  hunkSeparators: "line-info-basic",
  lineDiffType: "word-alt",
  expansionLineCount: EXPAND_CHUNK,
});

type HastElement = RowSpec["content"];
type HastContent = HastElement["children"][number];
type PierreModule = typeof import("/vendor/pierre-diffs.esm.js");

function isSyntaxStyle(style: string, foreground: string): boolean {
  for (const decl of style.split(";")) {
    const colon = decl.indexOf(":");
    if (colon < 0) continue;
    const prop = decl.slice(0, colon).trim().toLowerCase();
    const value = decl.slice(colon + 1).trim();
    if (!value) continue;
    if (
      (prop === "color" && value !== foreground) ||
      prop === "font-style" ||
      prop === "font-weight" ||
      prop === "text-decoration"
    )
      return true;
  }
  return false;
}

function rowAttrs(
  properties: HastElement["properties"],
  attributeFor: PierreModule["attributeFor"],
): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const [key, value] of Object.entries(properties)) {
    const attr = attributeFor(key, value);
    if (attr) attrs[attr.name] = attr.value;
  }
  return attrs;
}

function hastText(nodes: readonly HastContent[]): string {
  let text = "";
  for (const node of nodes) {
    if (node.type === "text") text += node.value;
    else if (node.type === "element") text += hastText(node.children);
  }
  return text;
}

// Keep Shiki styles intact; `data-lf-syn` lets the render check inspect themed glyphs.
function markSyntax(nodes: readonly HastContent[], foreground: string): void {
  for (const node of nodes) {
    if (node.type !== "element") continue;
    if (
      node.tagName === "span" &&
      typeof node.properties.style === "string" &&
      isSyntaxStyle(node.properties.style, foreground)
    )
      node.properties["data-lf-syn"] = true;
    markSyntax(node.children, foreground);
  }
}

type PreparedFile = {
  readonly renderer: PierreDiffHunksRenderer;
  readonly attributeFor: PierreModule["attributeFor"];
  readonly hastToHtml: PierreModule["hastToHtml"];
  readonly foreground: string;
  readonly digits: number;
};

// Each parsed file's Pierre renderer, kept beside its parse so expanding hidden lines
// re-slices the cached highlight synchronously without re-tokenizing.
const prepared = new WeakMap<ParsedFile, PreparedFile>();

function lineFromAttrs(attrs: Attributes): {
  side: Side;
  oldLine: number | null;
  newLine: number | null;
} {
  const lineType = attrs["data-line-type"];
  const lineNum = Number(attrs["data-line"]);
  const altNum =
    attrs["data-alt-line"] !== undefined ? Number(attrs["data-alt-line"]) : null;
  if (lineType === "change-deletion") {
    return {
      side: "old",
      oldLine: lineNum,
      newLine: null,
    };
  }
  if (lineType === "change-addition") {
    return {
      side: "new",
      oldLine: null,
      newLine: lineNum,
    };
  }
  const oldLine = altNum ?? lineNum;
  return {
    side: "both",
    oldLine,
    newLine: lineNum,
  };
}

function hasNestedLine(
  nodes: readonly HastContent[],
  attributeFor: PierreModule["attributeFor"],
): boolean {
  for (const node of nodes) {
    if (node.type !== "element") continue;
    for (const [key, value] of Object.entries(node.properties))
      if (attributeFor(key, value)?.name === "data-line") return true;
    if (hasNestedLine(node.children, attributeFor)) return true;
  }
  return false;
}

// The file as its renderer draws it in `lang`. Pierre keeps the words it last marked up
// for as long as it is asked for the same `cacheKey`.
const inLanguage = (file: ParsedFile, lang: string): FileDiffMetadata => ({
  ...file,
  lang,
  cacheKey: lang,
});

function drawRows(
  source: ParsedSource,
  { renderer, attributeFor, hastToHtml, foreground, digits }: PreparedFile,
  lang: string,
  expanded: FileExpansion,
  coloured: boolean,
): Rendering {
  const expandedMap = toExpandedMap(source.file, expanded);
  renderer.setExpandedHunksMap(expandedMap);
  const result = renderer.renderDiff(inLanguage(source.file, lang));
  if (!result) throw new Error(`Pierre drew no rows of ${source.path}`);
  const { file } = source;
  const headSet = new Set(hunkHeads(file));
  const gapsByHunk = new Map(fileGaps(file).map((gap) => [gap.hunkIndex, gap]));
  const unifiedHunks = result.hunkData.filter((hunk) => hunk.type === "unified");
  let sepIndex = 0;
  let lineCount = 0;
  let matchedHeads = 0;
  const rows: Row[] = [];
  for (const { content: node } of result.columns.unified ?? []) {
    if (hasNestedLine(node.children, attributeFor))
      throw new Error(`Pierre nested a line of ${file.name}`);
    const attrs = rowAttrs(node.properties, attributeFor);
    if ("data-line" in attrs) {
      const line = lineFromAttrs(attrs);
      const key = lineKey(file, coordinateOf(file.name, line));
      if (key === undefined) throw new Error(`Pierre drew no line of ${file.name}`);
      const head = headSet.has(key);
      if (head) matchedHeads++;
      lineCount++;
      const text = hastText(node.children);
      markSyntax(node.children, foreground);
      rows.push({
        kind: "line",
        key,
        side: line.side,
        oldLine: line.oldLine,
        newLine: line.newLine,
        head,
        // The diff keeps CSS's default tab stops, every 8 columns.
        hang: hangColumns(text, 8),
        attrs,
        // Pierre represents an empty source row with a newline placeholder.
        html: text === "\n" ? "" : hastToHtml(node.children),
      });
      continue;
    }
    if ("data-separator" in attrs) {
      const hunk = unifiedHunks[sepIndex++];
      if (hunk?.expandable) {
        delete attrs["data-expand-index"];
        const gap = gapsByHunk.get(hunk.hunkIndex);
        const region = expandedMap.get(hunk.hunkIndex);
        const start = (gap?.oldStart ?? 1) + (region?.fromStart ?? 0);
        const end = (gap?.oldEnd ?? start + hunk.lines - 1) - (region?.fromEnd ?? 0);
        rows.push({
          kind: "separator",
          gapKey: gapKeyOf(file, hunk.hunkIndex),
          start,
          end,
          lines: hunk.lines,
          up: hunk.expandable.up,
          down: hunk.expandable.down,
          chunked: hunk.expandable.chunked && hunk.lines > EXPAND_CHUNK,
          attrs,
        });
        continue;
      }
    }
    markSyntax(node.children, foreground);
    rows.push({
      kind: "chrome",
      attrs,
      html: hastToHtml(node.children),
    });
  }
  if (matchedHeads !== headSet.size)
    throw new Error(
      `Pierre matched ${matchedHeads} hunk heads for ${file.name}; expected ${headSet.size}`,
    );
  if (file.isPartial) {
    const expected = sourceLines(file).length;
    if (lineCount !== expected)
      throw new Error(
        `Pierre returned ${lineCount} source lines for ${file.name}; expected ${expected}`,
      );
  }
  const { fileKey } = source;
  // Both backing arrays hold every line the file can ever show (hunk lines on a partial
  // patch; full sides once hydrated or compared), so expanding a hidden gap never adds a
  // second column and shifts the code.
  const columns: 1 | 2 =
    file.deletionLines.length > 0 && file.additionLines.length > 0 ? 2 : 1;
  const expandedKey = fileExpandedKey(file, expanded);
  return { fileKey, expandedKey, digits, columns, rows, coloured };
}

// Pierre owns parsing, highlighting and word differences. Leaf gives each source line
// one native row, drawn from what Pierre made of it: its attributes and its marked-up
// words. Leaf's own block layout needs neither Pierre's parallel-column DOM nor its
// layout stylesheet and resize manager.
async function prepareFile(file: ParsedFile): Promise<PreparedFile> {
  const [{ DiffHunksRenderer, attributeFor, hastToHtml }, { themeName, foreground }] =
    await Promise.all([pierre(), ensureSyntaxLanguage(null)]);
  const renderer = new DiffHunksRenderer({
    ...OPTIONS,
    theme: themeName,
    useTokenTransformer: false,
  });
  // Pierre cuts a line longer than its tokenize limit and ends it with a "Show full
  // line" button, which only Pierre's interaction manager answers, and Leaf draws
  // without that manager (pierre.js).
  renderer.getLineCutLength = () => Infinity;
  await renderer.initializeHighlighter(["text"]);
  const hunkLargest = sourceLines(file).reduce(
    (max, line) => Math.max(max, line.oldLine ?? 0, line.newLine ?? 0),
    0,
  );
  const largest = file.isPartial
    ? hunkLargest
    : Math.max(file.deletionLines.length, file.additionLines.length, hunkLargest);
  return {
    renderer,
    attributeFor,
    hastToHtml,
    foreground,
    digits: String(largest).length,
  };
}

async function prepare(file: ParsedFile) {
  const ready = prepared.get(file) ?? (await prepareFile(file));
  prepared.set(file, ready);
  return ready;
}

async function loadLanguage({ renderer }: PreparedFile, lang: string) {
  await ensureSyntaxLanguage(lang);
  await renderer.initializeHighlighter([lang]);
}

// Highlights a file, which Pierre keeps for the drawing in colour that follows. That
// holds the main thread, so each file's is a task of its own, which input can come
// between. One whose language fails to load says so as it draws (`renderFile`).
async function highlight(file: ParsedFile, signal: AbortSignal) {
  const lang = langForPath(file.name);
  if (!lang) return;
  const ready = await prepare(file);
  await loadLanguage(ready, lang);
  await new Promise((resolve) => setTimeout(resolve));
  if (!signal.aborted) ready.renderer.renderDiff(inLanguage(file, lang));
}

// A file whose colours fail stays readable in plain ink.
async function renderFile(
  source: ParsedSource,
  expanded: FileExpansion,
  coloured: boolean,
) {
  const lang = langForPath(source.file.name);
  const ready = await prepare(source.file);
  if (coloured && lang)
    try {
      await loadLanguage(ready, lang);
      return drawRows(source, ready, lang, expanded, true);
    } catch (error) {
      reportError(error);
    }
  return drawRows(source, ready, "text", expanded, coloured || !lang);
}

// ---------------------------------------------------------------------------
// The component's data
// ---------------------------------------------------------------------------

const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null;
const RenderingSchema = strictRef((value): value is Rendering => isObject(value));
// An authored note's address, its `SourceElement`, and its index in `props.children`.
const Note = Schema.Struct({
  place: Schema.Number,
  node: SourceElementRef,
  file: Schema.NullOr(Schema.String),
  side: Schema.NullOr(Schema.String),
  at: Schema.String,
});
type Note = typeof Note.Type;

const DiffProps = Schema.Struct({
  ...widgetProps,
  // Why the markup can't be drawn, which the root shows in place of the files.
  refusal: Schema.NullOr(Schema.String),
  singleFile: Schema.Boolean,
  collapsed: Schema.Boolean,
  pinned: Schema.Boolean,
  commentable: Schema.Boolean,
  seatDatums: Schema.optional(Schema.Array(Schema.String)),
  unresolvedDatums: Schema.optional(Schema.Array(Schema.String)),
  notes: Schema.Array(Note),
  value: Schema.optional(InputReading<DataUnifiedDiff>()),
  beforeText: Schema.optional(InputReading<DataTextDocument>()),
  afterText: Schema.optional(InputReading<DataTextDocument>()),
});
type DiffProps = typeof DiffProps.Type;

// How the user looks at the diff in this tab — the filter's words, the folds they made,
// the hidden-line gaps they expanded and the active file in `view="file"` — is kept in
// the tab (`Kept`, extending-leaf.md, "Where a widget keeps its state"), so a diff that
// mounts again, on reload or in a thread view closed and opened again, comes back as
// they left it. The first draw starts from what the tab kept of each (`kept`).
function keptFolds(kept: unknown): Record<string, boolean> {
  return isObject(kept)
    ? Object.fromEntries(
        Object.entries(kept).filter(([, open]) => typeof open === "boolean"),
      )
    : {};
}
const LineRangeSchema = Schema.Struct({
  start: Schema.Number,
  end: Schema.Number,
});
const ExpandedRecord = Schema.Record(Schema.String, Schema.Array(LineRangeSchema));
const decodeExpanded = Schema.decodeUnknownOption(ExpandedRecord);
const ExpansionDirection = Schema.Literals(["up", "down", "both"]);

function keptExpanded(kept: unknown): Record<string, readonly LineRange[]> {
  const decoded = Option.getOrNull(decodeExpanded(kept));
  if (!decoded) return {};
  const result: Record<string, readonly LineRange[]> = {};
  for (const [path, ranges] of Object.entries(decoded)) {
    const merged = mergeRanges(ranges, EMPTY_EXPANSION);
    if (merged.length) result[path] = merged;
  }
  return result;
}

const Unit = Schema.Literals(["hunk", "file"]);
/** A step whose destination is still to be drawn, numbered so the Mount that holds its
 *  gesture's intent tells one step from the next. */
const Step = Schema.Struct({
  id: Schema.Number,
  unit: Unit,
  path: Schema.String,
  key: Schema.String,
});

// `query` is the filter's words and `hold` the height the files keep while it applies;
// `folds` the browser's folds as it reported them; `expanded` the hidden-line regions
// the user or a datum reveal opened, and `threadExpanded` those an unresolved thread
// opened in this tab (retained across remote resolution so a line and its seat stay put
// while the user reads or replies); `active` the file `view="file"` shows; `rendered`
// and `refused` what Pierre made of each file's parse; `highlighted` the parses, by
// `fileKey`, whose colours came ready after their plain rows, in the order they did;
// `step` a step awaiting its
// destination, `pressed` a separator press awaiting the rows it showed, and `walk` the
// stop the last step reached, numbered from one count (`steps`); `trip` the last trip
// to a file or line of the diff (`WidgetReveal`); `arrived` whether the files have
// stood drawn, after which the author's patch never shows in their place again.
const DiffModel = Schema.Struct({
  query: Schema.String,
  hold: Schema.String,
  active: Schema.NullOr(Schema.String),
  folds: Schema.Record(Schema.String, Schema.Boolean),
  expanded: ExpandedRecord,
  threadExpanded: ExpandedRecord,
  rendered: Schema.Record(Schema.String, RenderingSchema),
  highlighted: Schema.Array(Schema.String),
  refused: Schema.Record(
    Schema.String,
    Schema.Struct({ fileKey: Schema.String, message: Schema.String }),
  ),
  step: Schema.NullOr(Step),
  steps: Schema.Number,
  walk: Schema.NullOr(Step),
  trip: Schema.NullOr(Schema.Struct({ id: Schema.Number, key: Schema.String })),
  pressed: Schema.NullOr(
    Schema.Struct({
      id: Schema.Number,
      path: Schema.String,
      // The parse the pressed separator was drawn from.
      fileKey: Schema.NullOr(Schema.String),
      gapKey: Schema.String,
      direction: ExpansionDirection,
      start: Schema.Number,
      end: Schema.Number,
    }),
  ),
  arrived: Schema.Boolean,
});
type DiffModel = typeof DiffModel.Type;

export const DiffMessage = UiSchema.TaggedEnum({
  Searched: { query: Schema.String, hold: Schema.String },
  PressedSearchKey: {},
  PressedClearFilter: {},
  PressedLeaveFilter: {},
  PressedFoldAll: {},
  ToggledFile: { path: Schema.String, open: Schema.Boolean },
  RevealedFile: { path: Schema.String },
  PressedExpand: {
    path: Schema.String,
    gapKey: Schema.String,
    direction: ExpansionDirection,
    start: Schema.Number,
    end: Schema.Number,
  },
  Asked: { id: Schema.Number, key: Schema.String },
  RenderedFile: { path: Schema.String, rendering: RenderingSchema },
  Highlighted: { fileKey: Schema.String },
  FailedRenderFile: {
    path: Schema.String,
    fileKey: Schema.String,
    message: Schema.String,
  },
  PressedLineComment: { path: Schema.String, key: Schema.String },
  PressedFileComment: { path: Schema.String },
  PressedStep: { unit: Unit, back: Schema.Boolean },
  FoundStep: { unit: Unit, path: Schema.String, key: Schema.String },
  CheckedStep: { id: Schema.Number, stands: Schema.Boolean },
  Landed: { words: Schema.String, unit: Unit, path: Schema.String, key: Schema.String },
  DrewFiles: {},
  Revised: {},
});
type DiffMessage = typeof DiffMessage.Type;
type H = Html.H<DiffMessage>;

// ---------------------------------------------------------------------------
// What the props and the Model say about each file
// ---------------------------------------------------------------------------

type Entry = {
  readonly path: string;
  readonly source: SourceFile;
  readonly record: FileSummary;
  /** Whether the file draws a disclosure of text, rather than a metadata row. */
  readonly textual: boolean;
  /** Why the file can't be drawn, which the view shows in place of its lines. */
  readonly error: string | null;
  /** The failure Leaf hears of, which stands whether or not the view shows it yet. */
  readonly failure: string | null;
  /** Hidden-line regions expanded for this file (user clicks, reveals, notes, and
   *  unresolved threads). */
  readonly expanded: FileExpansion;
  readonly expandedKey: string;
  readonly open: boolean;
  readonly filtered: boolean;
  /** The rows the view draws for the file. */
  readonly rendering: Rendering | null;
  /** Whether `rendering` is of the file's current parse. */
  readonly current: boolean;
  /** Whether the rows last drawn for the file have the colours they will ever have. */
  readonly coloured: boolean;
  /** Whether the colours of the file's parse are ready to draw. */
  readonly highlighted: boolean;
  readonly wanted: boolean;
};

type Derived = {
  readonly records: Records | null;
  /** Where the texts the props hold came from (`originsOf`). */
  readonly origins: Origins;
  readonly entries: readonly Entry[];
  readonly shown: readonly Entry[];
  readonly active: string | null;
  readonly tools: boolean;
  /** Whether every file the user wants drawn is drawn from its current parse. */
  readonly settled: boolean;
  /** The parses, by `fileKey`, whose colours are drawn now. Each landing lays the page
   *  out again, so they land once 1, 2, 4, 8 and so on are ready, and once all are. */
  readonly landing: ReadonlySet<string>;
};

const needleOf = (query: string) => query.trim().toLocaleLowerCase();

const noteCoordinate = ({ file, side, at }: Note) =>
  file !== null && side !== null
    ? readDiffCoordinate(diffLocationKey(file, side, Number(at)))
    : null;

/** Hidden-line expansions implied by coordinates targeting lines outside initial hunks. */
function coordinateExpansions(
  coordinates: Iterable<DiffCoordinate | null>,
  files: readonly { path: string; file: ParsedFile; record: FileRecord }[],
): Map<string, FileExpansion> {
  const map = new Map<string, LineRange[]>();
  for (const coordinate of coordinates) {
    if (!coordinate || coordinate.file) continue;
    const owner = findDiffFile(files, coordinate);
    if (!owner) continue;
    const found = expansionForLine(owner.file, numbered(owner.file, coordinate));
    if (!found) continue;
    const ranges = map.get(owner.path) ?? [];
    ranges.push(found);
    map.set(owner.path, ranges);
  }
  return new Map(
    [...map.entries()].map(([path, ranges]) => [
      path,
      mergeRanges(ranges, EMPTY_EXPANSION),
    ]),
  );
}

// What `derive` last made of each Model, with the props it made it from. One update of
// a diff asks for the same derivation several times over, with the same two objects:
// the branch that takes its message, `subscriptions`, the view and the `files` member
// each call `derive`, which walks every file. Each call after the first reads the
// derivation here. It is kept by Model rather than as the one last call, since the
// updates of several diffs on a page interleave, and a Model that is let go takes its
// entry with it.
const derivations = new WeakMap<DiffModel, { props: DiffProps; derived: Derived }>();

const foldedFiles = (shown: number, total: number) =>
  shown === total ? "all files" : "the files shown";

function derive(props: DiffProps, model: DiffModel): Derived {
  const last = derivations.get(model);
  if (last?.props === props) return last.derived;
  const records = recordsOf(props);
  const files = records && "files" in records ? records.files : [];
  const active = files.some(({ path }) => path === model.active)
    ? model.active
    : (files[0]?.path ?? null);
  const needle = needleOf(model.query);
  const parsedEntries = files.flatMap((source) =>
    "file" in source
      ? [{ path: source.path, file: source.file, record: source.file.record }]
      : [],
  );
  const fromNotes = coordinateExpansions(
    props.notes.map(noteCoordinate),
    parsedEntries,
  );
  const fromThreads = coordinateExpansions(
    (props.unresolvedDatums ?? []).map(readDiffCoordinate),
    parsedEntries,
  );
  const highlighted = new Set(model.highlighted);
  const entries = files.map((source): Entry => {
    const { path } = source;
    const parsed = "file" in source ? source : null;
    const record: FileSummary = parsed ? parsed.file.record : { path };
    const failure = model.refused[path];
    const refused =
      parsed && failure && failure.fileKey === parsed.fileKey ? failure.message : null;
    const error = parsed
      ? refused
      : describeFailure("error" in source ? source.error : null);
    const textual = !parsed || parsed.file.record.hunkCount > 0 || error !== null;
    // In file view every file arrives open, and only the active one renders.
    const open =
      model.folds[path] ?? (props.singleFile || error !== null || !props.collapsed);
    const filtered = props.singleFile
      ? path !== active
      : Boolean(
          needle &&
          ![path, record.previousPath ?? ""]
            .join("\n")
            .toLocaleLowerCase()
            .includes(needle),
        );
    const expanded = mergeRanges(
      mergeRanges(
        mergeRanges(model.expanded[path], model.threadExpanded[path]),
        fromNotes.get(path),
      ),
      open && !filtered ? fromThreads.get(path) : undefined,
    );
    const expKey = fileExpandedKey(parsed?.file ?? null, expanded);
    const drawn = model.rendered[path] ?? null;
    const current =
      drawn !== null &&
      drawn.fileKey === parsed?.fileKey &&
      drawn.expandedKey === expKey;
    const wanted =
      parsed !== null &&
      parsed.file.record.hunkCount > 0 &&
      error === null &&
      (props.singleFile ? path === active : open);
    return {
      path,
      source,
      record,
      textual,
      error,
      failure: error,
      expanded,
      expandedKey: expKey,
      open,
      filtered,
      // An earlier parse's rows stand only in an open file the reader can see.
      rendering: current || (open && !filtered) ? drawn : null,
      current,
      coloured: drawn?.coloured ?? false,
      highlighted: parsed !== null && highlighted.has(parsed.fileKey),
      wanted,
    };
  });
  const wanted = entries.filter((entry) => entry.wanted);
  const parses = new Set(
    wanted.flatMap(({ source }) => ("file" in source ? [source.fileKey] : [])),
  );
  const ready = model.highlighted.filter((fileKey) => parses.has(fileKey));
  const batch = wanted.every((entry) => entry.coloured || entry.highlighted)
    ? ready.length
    : 2 ** Math.floor(Math.log2(ready.length));
  const derived = {
    records,
    origins: originsOf(props),
    entries,
    shown: entries.filter((entry) => !entry.filtered),
    active,
    tools: !props.singleFile && entries.length > 1,
    settled: wanted.every((entry) => entry.current),
    landing: new Set(ready.slice(0, batch)),
  };
  derivations.set(model, { props, derived });
  return derived;
}

// The files a hunk or file walk crosses: the shown ones, or every file in file view.
const walked = (props: DiffProps, derived: Derived) =>
  props.singleFile ? derived.entries : derived.shown;

// Where the stop the last step reached (`walk`) stands among its list: a hunk among its
// file's hunks, by key, and a file among the files the walk crosses, by path, with the
// stops that bound the list. Null where what the diff draws holds the stop no longer.
function walkAt(props: DiffProps, derived: Derived, walk: DiffModel["walk"]) {
  if (!walk) return null;
  const file = walk.unit === "file";
  const entry = derived.entries.find(({ path }) => path === walk.path);
  const parsed = entry && "file" in entry.source ? entry.source.file : null;
  const stops = file
    ? walked(props, derived).map(({ path }) => path)
    : parsed
      ? hunkHeads(parsed)
      : [];
  const index = stops.indexOf(file ? walk.path : walk.key);
  const [first, last] = [stops[0], stops.at(-1)];
  if (index < 0 || first === undefined || last === undefined) return null;
  const noun = file ? "File" : "Hunk";
  return {
    noun,
    position: index + 1,
    total: stops.length,
    ends: [first, last] as const,
  };
}

// The Model a change leaves, without its walk where the change took the walk's stop
// away, as a filter that hides its file does, so the stop drawn again is no new step.
function keptWalk(props: DiffProps, model: DiffModel): DiffModel {
  const { walk } = model;
  return walk && !walkAt(props, derive(props, model), walk)
    ? { ...model, walk: null }
    : model;
}

// Where a note stands: after its line, at its file's foot, or at the diff's foot, and
// the address it lost where its line or file is absent. `place` is its index in
// `props.children`, and `node` is its authored `SourceElement`.
type NotePlace = {
  readonly place: number;
  readonly node: SourceElement;
  readonly path: string | null;
  readonly after: string | null;
  readonly unmatched: string | null;
};
function placeNotes(notes: readonly Note[], entries: readonly Entry[]): NotePlace[] {
  return notes.map((note) => {
    const { place, node, file, side, at } = note;
    const coordinate = noteCoordinate(note);
    const entry = findDiffFile(entries, coordinate);
    // Rows drawn, current or not, are the file's lines until its next parse is drawn.
    const loaded = entry?.rendering != null && entry.error === null && entry.textual;
    const lines = (entry?.rendering?.rows ?? []).filter(
      (row): row is LineRow => row.kind === "line",
    );
    const line = loaded
      ? findDiffLine(
          lines.map((row) => ({
            ...row,
            oldLine: row.oldLine ?? undefined,
            newLine: row.newLine ?? undefined,
          })),
          coordinate,
        )
      : null;
    const unmatched = !entry || (loaded && !line);
    return {
      place,
      node,
      path: entry?.textual ? entry.path : null,
      after: line?.key ?? null,
      unmatched: unmatched ? `${file} · ${side} ${at} — line unavailable` : null,
    };
  });
}

// ---------------------------------------------------------------------------
// Refs, and the acts on the drawn nodes
// ---------------------------------------------------------------------------

// The diff's own element, `<lf-diff>`, which a step reads the user's place in and the
// keyboard returns to.
const DiffRoot = Renderer.ref<HTMLElement>("Diff.root");
const BodyRef = Html.ref("Diff.body", "div");
const SearchRef = Html.ref("Diff.search", "input");

const SEARCH = searchFieldMarks("lf-diff-tools lf-diff-search", {
  name: "diff-search",
  label: "Filter diff files",
  placeholder: "Filter files…",
});

// The file node's header: its disclosure's summary, or its metadata row.
const headerOf = (file: Element) =>
  file.querySelector<HTMLElement>(
    ":scope > .lf-diff-fold > .lf-diff-head, :scope > .lf-diff-metadata",
  );
const headsIn = (file: Element) => [
  ...file.querySelectorAll<HTMLElement>("[data-lf-hunk-head]"),
];

// With nothing focused inside the diff — the element itself is focused, which is where
// an in-page link to the diff's id lands — every hunk counts as beyond, in either
// direction, so a backward walk lands on the last hunk.
const beyond = (node: Node, here: Node | null, back: boolean) =>
  !here ||
  Boolean(
    here.compareDocumentPosition(node) &
    (back ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING),
  );

// The place a step landed at among `stops`, as a listener hears it, "Hunk 2 of 5".
function placeWords(noun: string, stops: readonly Element[], stop: Element) {
  return `${noun} ${stops.indexOf(stop) + 1} of ${stops.length}`;
}

// Arrival: scrolled to the band the document declares landable, which the pinned
// header's own room has been added to, and then the focus without the browser
// scrolling a second time. The landing moves only vertically, in every box that
// scrolls it, so neither the file nor a region around it loses its sideways place. A
// file step aligns the file's box rather than its header: a header pinned at the
// window's top is already where it is going.
function land(box: Element, node: Element) {
  scrollIntoView(box, { block: "start", sideways: false });
  focusDestination(node, "move");
}

// The files' entries, the body's children, those the filter hides included where
// `every` is set.
const filesIn = (body: Element, every: boolean) =>
  [...body.querySelectorAll<HTMLElement>(":scope > .lf-diff-file")].filter(
    (file) => every || !file.hidden,
  );

// A file's entry. Each entry is drawn by a component of its own (`DiffFile`), and a
// ref resolves only within the instance that drew it, so the diff's Commands find a
// file's nodes here. The path is compared as written, since a selector can't name
// every path a document may carry, such as one holding a NUL.
const fileIn = (body: Element | null, path: string) =>
  (body && filesIn(body, true).find((file) => file.dataset.lfPath === path)) ?? null;

/** Land on the hunk head `key` or the file `path` heads, and say where. */
function landOn(
  body: Element,
  unit: "hunk" | "file",
  path: string,
  key: string,
  every: boolean,
) {
  const file = fileIn(body, path);
  if (!file) return null;
  if (unit === "hunk") {
    const stops = headsIn(file);
    const head = stops.find((node) => node.dataset.lfDatum === key);
    if (!head) return null;
    land(head, head);
    return `${placeWords("Hunk", stops, head)}: ${path}`;
  }
  land(file, headerOf(file) ?? file);
  return `${placeWords("File", filesIn(body, every), file)}: ${path}`;
}

/** Where `]`, `[`, `}` or `{` goes from where the user is: landed at once where the
 *  destination is drawn, and otherwise named for the update to open and wait on. */
export const FindStep = Command.make(
  "FindDiffStep",
  {
    args: {
      unit: Unit,
      back: Schema.Boolean,
      every: Schema.Boolean,
      files: Schema.Array(
        Schema.Struct({
          path: Schema.String,
          drawn: Schema.Boolean,
          first: Schema.NullOr(Schema.String),
          last: Schema.NullOr(Schema.String),
        }),
      ),
    },
  },
  ({ unit, back, every, files }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const body = Option.getOrNull(yield* refs.lookup(BodyRef));
      if (!body) return Component.noop;
      const host = Option.getOrNull(yield* refs.lookup(DiffRoot));
      const root = body.getRootNode();
      const active =
        root instanceof ShadowRoot || root instanceof Document
          ? root.activeElement
          : null;
      // Where the user is in the diff, past the element itself (`beyond`).
      const here = active !== host && host?.contains(active) ? active : null;
      const nodes = filesIn(body, true);
      const nodeOf = (path: string) =>
        nodes.find((node) => node.dataset.lfPath === path) ?? null;
      const order = back ? [...files].reverse() : files;
      const at = here
        ? order.findIndex(({ path }) => nodeOf(path)?.contains(here))
        : -1;
      // A step lands where it says, and a step with nowhere further to go stands again
      // on the stop the user is still on, saying no words, and on none where they stand
      // on no stop of the list.
      const landed = (unit: typeof Unit.Type, path: string, key: string) => {
        const words = landOn(body, unit, path, key, every);
        return words === null
          ? Component.noop
          : DiffMessage.Landed({ words, unit, path, key });
      };
      const around = here ? nodes.find((node) => node.contains(here)) : null;
      const stays = (unit: typeof Unit.Type, key: string) =>
        around?.dataset.lfPath === undefined
          ? Component.noop
          : DiffMessage.Landed({ words: "", unit, path: around.dataset.lfPath, key });
      if (unit === "file") {
        // The whole file is the unit, so a step out of one starts past it, and a user
        // in the tools row, which belongs to no file, steps to the first or the last.
        const next = order[at + 1];
        if (!next)
          return around && filesIn(body, every).includes(around)
            ? stays("file", "")
            : Component.noop;
        return next.drawn
          ? landed("file", next.path, "")
          : DiffMessage.FoundStep({ unit, path: next.path, key: "" });
      }
      // The walk starts in the file the user is in and goes on through the ones after
      // it, so a closed file opens only once the step has reached it: a user on the
      // last hunk of the third file opens the fourth and stops.
      for (const file of order.slice(Math.max(at, 0))) {
        const node = nodeOf(file.path);
        if (!node || file.first === null) continue;
        if (file.drawn) {
          const stops = back ? headsIn(node).reverse() : headsIn(node);
          const head = stops.find((stop) => beyond(stop, here, back));
          if (!head?.dataset.lfDatum) continue;
          return landed("hunk", file.path, head.dataset.lfDatum);
        }
        const key = back ? file.last : file.first;
        if (key) return DiffMessage.FoundStep({ unit, path: file.path, key });
      }
      const head =
        around && here ? headsIn(around).find((stop) => stop === here) : null;
      return head?.dataset.lfDatum
        ? stays("hunk", head.dataset.lfDatum)
        : Component.noop;
    }),
);

/** Land a step whose destination has since been drawn. */
export const Land = Command.make(
  "LandDiffStep",
  {
    args: {
      unit: Unit,
      path: Schema.String,
      key: Schema.String,
      every: Schema.Boolean,
    },
  },
  ({ unit, path, key, every }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const body = Option.getOrNull(yield* refs.lookup(BodyRef));
      const words = body && landOn(body, unit, path, key, every);
      return words ? DiffMessage.Landed({ words, unit, path, key }) : Component.noop;
    }),
);

/** Put the user on what a press left them on in the file at `path`, since the control
 *  they pressed went: the `Show all` of the gap `gap`, or the line `line`. */
export const FocusRow = Command.make(
  "FocusDiffRow",
  {
    args: {
      path: Schema.String,
      gap: Schema.NullOr(Schema.String),
      line: Schema.NullOr(Schema.String),
    },
  },
  ({ path, gap, line }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const file = fileIn(Option.getOrNull(yield* refs.lookup(BodyRef)), path);
      const target = file?.querySelector(
        gap !== null
          ? `[data-lf-gap="${CSS.escape(gap)}"] [data-lf-expand="both"]`
          : `[data-lf-hunk-row] > [data-lf-datum="${CSS.escape(line ?? "")}"]`,
      );
      if (target) focusDestination(target, "return");
      return Component.noop;
    }),
);

/** Hand the user back to the filter, or to the patch it filters: a blur alone would
 *  drop them out of this widget's scope with no ring anywhere. */
export const ReturnFocus = Command.make(
  "ReturnDiffFocus",
  { args: { toSearch: Schema.Boolean } },
  ({ toSearch }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const search = toSearch ? Option.getOrNull(yield* refs.lookup(SearchRef)) : null;
      const to = search ?? Option.getOrNull(yield* refs.lookup(DiffRoot));
      if (to) focusDestination(to, "return");
      return Component.noop;
    }),
);

// ---------------------------------------------------------------------------
// Mounts: what the view's nodes hear and what Leaf reads off the element
// ---------------------------------------------------------------------------

// A step or separator press waiting on its destination: its id, whether its destination
// stands drawn, and the Model's record of it (`step` or `pressed`).
type Step = { readonly id: number; readonly ready: boolean; readonly held: object };

// The gesture behind a step or separator press waiting on its destination, by the
// Model's record of it, captured synchronously as the step starts (`hold`) and asked
// once the destination stands drawn — or is gone — (`check`) so it lands only while
// that gesture still stands.
const stepIntents = new WeakMap<object, ReturnType<typeof retainUserIntent>>();
function stepSubscriptions(
  kind: "step" | "press",
  pending: Step | null,
): readonly Subscription.Subscription<DiffMessage>[] {
  if (!pending) return [];
  const { id, ready, held } = pending;
  return [
    Subscription.direct(`${kind}-hold`, id, undefined, () => {
      stepIntents.set(held, retainUserIntent());
      return () => {
        stepIntents.delete(held);
      };
    }),
    ...(ready
      ? [
          Subscription.make(`${kind}-check`, id, () =>
            Stream.fromEffect(
              Effect.sync(() => {
                const stands = stepIntents.get(held)?.() ?? false;
                stepIntents.delete(held);
                return DiffMessage.CheckedStep({ id, stands });
              }),
            ),
          ),
        ]
      : []),
  ];
}

/** Each file as the view drew it. */
const ConnectFile = Schema.Struct({
  path: Schema.String,
  filtered: Schema.Boolean,
  loaded: Schema.Boolean,
  open: Schema.Boolean,
  expanded: Schema.String,
  parse: Schema.NullOr(Schema.String),
});
type ConnectFile = typeof ConnectFile.Type;

// While a file's row cuts its path short, its `title` is its whole text, computed
// lazily on pointer entry; a path the row shows whole has none. A part is cut where
// its words run past its box, measured by a Range to the layout unit (`scrollWidth`
// rounds to whole pixels, while the ellipsis is drawn for a fraction of one).
const runsPast = (part: Element) => {
  const words = new Range();
  words.selectNodeContents(part);
  return words.getBoundingClientRect().width > part.getBoundingClientRect().width;
};
const PARTS = ".lf-diff-dir, .lf-diff-base";

// Scrolls the file a press on its row is about to close to where the row is pinned, so
// the row stays there. Leaf's `holdPlace` can't: it measures before the closing fold
// (disclosure.css) shrinks, and lands a stand-in at the reading line.
const meetRow = (event: Event) => {
  const row = event.target instanceof Element && event.target.closest(".lf-diff-head");
  const fold = row && row.parentElement;
  if (!fold) return;
  const start = fold.getBoundingClientRect().top + fold.clientTop;
  const past = row.getBoundingClientRect().top - start;
  if (past > 0) scrollerFor(fold).scrollBy({ top: -past, behavior: "instant" });
};

const answering = ({ type, target }: Event) => {
  if (!(target instanceof Element)) return;
  const outlet = target.closest(".lf-diff-file-thread-outlet");
  const stuck = document.querySelector(".lf-diff-answering");
  if (stuck !== outlet || (type === "pointerdown" && !stuck?.matches(":focus-within")))
    stuck?.classList.remove("lf-diff-answering");
  const writing = target.closest("[data-lf-anchored-comment-box-row]");
  if (type !== "focusin" || !outlet || !writing) return;
  const { top } = outlet.getBoundingClientRect();
  const name = outlet.parentElement?.querySelector(".lf-diff-head");
  const lines = top - (name?.getBoundingClientRect().bottom ?? top);
  // A finger's keyboard covers the window's lower half. The box lies over the file's
  // lines, so a file with few of them in view keeps it after the last.
  const foot = matchMedia("(pointer: coarse)").matches ? innerHeight / 2 : innerHeight;
  if (top > foot && lines > innerHeight / 4) outlet.classList.add("lf-diff-answering");
};

// What the files' box hears for as long as it stands: find-in-page reveals, presses on a
// file's row or in its conversation, taps on a Comment that slid from under the finger and
// lazy path tooltips.
// What a datum is called and what stands for one not drawn are the module's
// (`datumLabel`, `standIn`).
//
// It also hands the user on where a new patch takes away the node they stood on in a
// file, which drops them to the page's body: Effect UI keeps only the nodes it still
// draws. They land on the file's head where the file still stands, as one whose
// evidence turns between a pure rename and a change, whose head is another element,
// else on the head of the nearest file still shown, after theirs where there is one, so
// the keys that walk the diff go on from there. A separator press takes away the control
// it was made on too, and lands the user itself once its rows stand (`pressed`), so
// while one waits (`pressing`) the user is left where the draw put them.
const Connect = Mount.makeStream(
  "ConnectDiff",
  {
    args: {
      files: Schema.Array(ConnectFile),
      pressing: Schema.Boolean,
    },
  },
  (body: HTMLDivElement, args, changes) =>
    Stream.callback<DiffMessage>((queue) =>
      Effect.gen(function* () {
        const send = (message: DiffMessage) => Queue.offerUnsafe(queue, message);
        let current = args;

        const matched = (event: Event) => {
          const file =
            event.target instanceof Element
              ? event.target.closest(".lf-diff-file")
              : null;
          const path = file instanceof HTMLElement ? file.dataset.lfPath : undefined;
          if (path !== undefined) send(DiffMessage.RevealedFile({ path }));
        };
        const entered = (event: Event) => {
          const row = event.target;
          if (!(row instanceof Element) || !row.matches(".lf-diff-head")) return;
          const cut = [...row.querySelectorAll(PARTS)].some(runsPast);
          keeps(
            row,
            "title",
            cut ? (row.querySelector(".lf-diff-path")?.textContent ?? "") : null,
          );
        };
        let tap: PointerEvent | null = null;
        const stopPresses = onPress((start) => {
          tap = null;
          return (_end, completed) => {
            if (completed) tap = start;
          };
        });
        const lifted = (event: TouchEvent) => {
          const control =
            event.target instanceof Element
              ? event.target.closest<HTMLElement>(".lf-diff-comment")
              : null;
          if (!tap || !control) return;
          if (control.contains(document.elementFromPoint(tap.clientX, tap.clientY)))
            return;
          event.preventDefault();
          control.click();
        };
        body.addEventListener("beforematch", matched);
        body.addEventListener("touchend", lifted, { passive: false });
        body.addEventListener("click", meetRow);
        body.addEventListener("focusin", answering);
        body.addEventListener("pointerdown", answering);
        body.addEventListener("pointerenter", entered, {
          capture: true,
          passive: true,
        });
        // The node the user stands on in a file, and the file's path. Leaf carries them
        // itself where they stand in a thread.
        let standing: { node: Element; path: string } | null = null;
        const stopStanding = onCurrentLocation((at, cause) => {
          if (cause === "drop") return;
          const file = at?.closest<HTMLElement>(".lf-diff-file");
          standing =
            at &&
            file?.parentElement === body &&
            file.dataset.lfPath !== undefined &&
            !at.closest(".lf-diff-thread-outlet")
              ? { node: at, path: file.dataset.lfPath }
              : null;
        });
        const handOn = (was: readonly ConnectFile[]) => {
          if (current.pressing || !standing || standing.node.isConnected) return;
          const active = document.activeElement;
          if (active && active !== document.body) return;
          const order = was.map(({ path }) => path);
          const at = order.indexOf(standing.path);
          const nearest = [
            standing.path,
            ...order.slice(at + 1),
            ...order.slice(0, Math.max(at, 0)).reverse(),
          ];
          for (const path of nearest) {
            const file = fileIn(body, path);
            const head = file && !file.hidden ? headerOf(file) : null;
            if (head && focusDestination(head, "return")) return;
          }
          // Nothing of the diff stands to take them: a later patch leaves them where the
          // browser put them.
          standing = null;
        };
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            stopStanding();
            stopPresses();
            body.removeEventListener("beforematch", matched);
            body.removeEventListener("touchend", lifted);
            body.removeEventListener("click", meetRow);
            body.removeEventListener("focusin", answering);
            body.removeEventListener("pointerdown", answering);
            body.removeEventListener("pointerenter", entered, true);
          }),
        );

        yield* Stream.runForEach(Stream.drop(changes, 1), (next) =>
          Effect.sync(() => {
            const was = current;
            current = next;
            handOn(was.files);
          }),
        );
      }),
    ),
);

// The search field: Leaf's search field (`asSearchField`), whose words reach the
// Model as the user types, with the height the files keep while a query applies: the
// height the body reached on screen, down to the window's foot, so what follows the
// diff in view stays put, and near the page's end the scroll cannot clamp the field out
// from under the caret. Mounted on the field's container, which holds its Expand all
// control too.
const Search = Mount.makeStream("SearchDiffFiles", {}, (box: HTMLElement) =>
  Stream.callback<DiffMessage>((queue) =>
    Effect.gen(function* () {
      const field = box.querySelector<HTMLInputElement>("input");
      if (!field) return;
      asSearchField(field);
      const typed = () => {
        const query = field.value ?? "";
        const body = field.closest(".lf-diff-body");
        let hold = "";
        if (body && needleOf(query)) {
          const { top, height } = body.getBoundingClientRect();
          hold = layoutPx(Math.max(0, Math.min(height, innerHeight - top)));
        }
        Queue.offerUnsafe(queue, DiffMessage.Searched({ query, hold }));
      };
      field.addEventListener("input", typed);
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => field.removeEventListener("input", typed)),
      );
    }),
  ),
);

/** A failure the root reports, once each time it arrives. */
const Failure = Schema.Struct({ key: Schema.String, message: Schema.String });
// The files as threads stand in them: those the filter shows, each with whether its rows
// stand open, which expansion they show, and its parse, which says what lines a file
// holds that draws none of them.
const seating = (files: readonly ConnectFile[]) =>
  files
    .filter((file) => !file.filtered)
    .map(({ path, open, loaded, expanded, parse }) =>
      [path, open && loaded, expanded, parse].join("\t"),
    )
    .join("\n");
// What Leaf hears off the element, `<lf-diff>`, once each draw has committed: that the
// files first stood drawn (`drawn`), `lf-layout` as the shown files, their folds or
// their patches change, and each new failure of a file as the element's `error`. A diff
// that can't be read at all says so in its view (`ShowFailure`).
const Tell = Mount.makeStream(
  "TellDiff",
  {
    args: {
      drawn: Schema.Boolean,
      files: Schema.Array(ConnectFile),
      failures: Schema.Array(Failure),
    },
  },
  (host: HTMLElement, args, changes) =>
    Stream.callback<DiffMessage>((queue) =>
      Effect.gen(function* () {
        let previous: typeof args | null = null;
        const tell = (next: typeof args) => {
          if (next.drawn && !previous?.drawn)
            Queue.offerUnsafe(queue, DiffMessage.DrewFiles());
          if (previous && seating(previous.files) !== seating(next.files))
            layoutChanged(host);
          const reported = new Set(previous?.failures.map(({ key }) => key));
          for (const { key, message } of next.failures)
            if (!reported.has(key)) reportFailure(host, new Error(message));
          previous = next;
        };
        tell(args);
        yield* Stream.runForEach(Stream.drop(changes, 1), (next) =>
          Effect.sync(() => tell(next)),
        );
      }),
    ),
);

// ---------------------------------------------------------------------------
// The view
// ---------------------------------------------------------------------------

// A path separates its folders from the basename. A narrow row cuts folders first, from
// their start, so repeated basenames keep the folders nearest them; a rename shares the
// space between both basenames before folders (styles/diff-drawn.css).
// Where a path wraps, as in a rename's row, it breaks after its slashes before
// anywhere else: with no break in it but the one the stylesheet forces, a narrow row
// cut names mid-word ("skills/wor|ktrunk", "preview.|rs"). A <wbr> adds only the
// opportunity.
function pathParts(h: H, path: string, cut: "ltr" | "rtl" = "rtl") {
  const slash = () => h.wbr.class("lf-diff-break");
  const folders = path.split("/");
  const base = folders.pop();
  const dirs = folders.flatMap((folder) => [`${folder}/`, slash()]);
  const whole = () => h.bdi.attr("dir", "ltr");
  return [
    dirs.length
      ? h.span.class("lf-diff-dir").attr("dir", "rtl").children(whole().children(dirs))
      : null,
    base
      ? h.span.class("lf-diff-base").attr("dir", cut).children(whole().children(base))
      : null,
  ];
}

const basename = (path: string) => path.slice(path.lastIndexOf("/") + 1);

function filePath(h: H, { path, previousPath }: FileSummary) {
  const [before, after] = [basename(previousPath ?? ""), basename(path)];
  const moved = before === after && path.includes("/");
  const source = (moved && previousPath?.slice(0, -after.length)) || previousPath;
  const apart = [...before].findIndex((letter, at) => letter !== after[at]);
  const cut = apart >= 0 && apart < before.length / 2 ? "ltr" : undefined;
  return h.span
    .key(JSON.stringify([path, previousPath ?? null]))
    .class("lf-diff-path")
    .children(
      source
        ? [
            h.span.class("lf-diff-source-path").children(pathParts(h, source, cut)),
            h.span.class("lf-diff-arrow").children(" → "),
            h.span.class("lf-diff-destination-path").children(pathParts(h, path, cut)),
          ]
        : pathParts(h, path || UNNAMED),
    );
}

// A line's numbers: two cells, the old file's number and the new file's, when the file
// has lines on both sides (one column would mix counts that drift apart once a hunk adds
// or removes lines), with a space between them so they read as two words. When only one
// side has lines, one cell holds that line's number. They offer Comment while a surface
// is registered.
function gutter(
  h: H,
  row: LineRow,
  coordinate: DiffCoordinate,
  opener: boolean,
  columns: 1 | 2,
) {
  const cells =
    columns === 1
      ? [h.span.children(String(row.oldLine ?? row.newLine ?? ""))]
      : [
          h.span.children(row.oldLine === null ? "" : String(row.oldLine)),
          " ",
          h.span.children(row.newLine === null ? "" : String(row.newLine)),
        ];
  if (!opener)
    return h.span
      .attrs(offerAttributes("span", "lf-diff-line-number"))
      .attr("data-lf-echo", "")
      .children(cells);
  return h.button
    .attrs(
      pressAttributes(
        "gutter",
        "lf-diff-line-number lf-diff-comment lf-diff-line-comment",
      ),
    )
    .attr("tabindex", "-1")
    .attr("aria-label", `Comment on ${gutterLabel(coordinate)}`)
    .attr("data-lf-echo", "")
    .on(
      "click",
      DiffMessage.PressedLineComment({ path: coordinate.path, key: row.key }),
    )
    .children(cells);
}

const coordinateOf = (
  path: string,
  { side, oldLine, newLine }: Pick<LineRow, "side" | "oldLine" | "newLine">,
): DiffCoordinate => ({
  path,
  side,
  ...(oldLine !== null && { oldLine }),
  ...(newLine !== null && { newLine }),
});

// A source line's row: its numbers, and the line Pierre highlighted, which is the datum,
// of the page source `source`.
function lineRow(
  h: H,
  row: LineRow,
  path: string,
  opener: boolean,
  source: string | null,
  headId: string | undefined,
  walk: FileWalk | undefined,
  noteIds: string | undefined,
  columns: 1 | 2,
) {
  const coordinate = coordinateOf(path, row);
  return h.div
    .key(`row:${row.key}`)
    .class("lf-diff-line")
    .attr("data-line-type", row.attrs["data-line-type"])
    .attr("data-lf-hunk-row", "")
    .attr("aria-details", noteIds)
    .children(
      gutter(h, row, coordinate, opener, columns),
      h.div
        .attrs({
          ...row.attrs,
          style: `--lf-code-hang: ${row.hang}`,
          ...datumMarks(row.key, source === null ? null : { source }, {
            label: lineLabel(coordinate),
          }),
          ...(row.head && { "data-lf-hunk-head": "" }),
          ...(headId && { id: headId }),
          tabindex: "-1",
        })
        .prop("innerHTML", row.html)
        .pipe((line) => (walk ? line.onMount(WalkStop(placeOf(walk))) : line)),
    );
}

// An outlet seating a datum's inline threads and comment box via `ThreadCards`
// (`/runtime/threads.js`), rescuing any active anchored comment box or live reply synchronously
// before DOM removal.
function threadOutlet(h: H, key: string, about: DiffCoordinate) {
  return h.section
    .key(`outlet:${key}`)
    .attr(
      "class",
      `lf-diff-thread-outlet lf-ui${about.file ? " lf-diff-file-thread-outlet" : ""}`,
    )
    .attr("data-lf-gen", "1")
    .attr("data-lf-thread-datum", key)
    .attr("aria-label", `Thread on ${about.file ? fileLabel(about) : lineLabel(about)}`)
    .children(ThreadCards(h, { key: `cards:${key}`, props: { datum: key } }));
}

// The wrapper of an authored `<lf-diff-note>` under its line or at a foot. Keeping
// `data-lf-authored` on the generated outlet rather than on `<lf-diff-note>` itself
// stops `diff-drawn.css`'s `@scope` without making `authoredHolder` or `passages.ts`
// treat the first note's words as `<lf-diff>`'s own label. Where the note's line or file
// is absent, the wrapper states the address it lost, which heads the note's card (notes.css).
const drawNote = (h: H, node: SourceElement, unmatched: string | null = null) =>
  h.div
    .key(`note:${node.key}`)
    .class("lf-diff-note-outlet")
    .attr("data-lf-authored", "")
    .attr("data-lf-unmatched", unmatched ?? undefined)
    .attr(
      "style",
      unmatched === null ? undefined : `--lf-diff-unmatched: ${cssString(unmatched)}`,
    )
    .children(drawSource(h, node));
const noteNodeAt = (
  children: readonly SourceNode[] | undefined,
  place: number,
): SourceElement | null => {
  const node = children?.[place];
  return node && typeof node !== "string" ? node : null;
};
const cssString = (text: string) =>
  `"${text.replace(/[\\"]/g, "\\$&").replace(/[\n\r\f]/g, "\\a ")}"`;

// Lists `h.lazy` compares as one value each: lines joined, and a pair's halves by a tab,
// which a datum key, being JSON, never holds unescaped.
const joined = (items: readonly string[]) => items.join("\n");
const listed = (text: string) => (text ? text.split("\n") : []);

// An expandable separator bar between or around hunks, drawn with Leaf's native inline
// controls rather than Pierre's stripped icon divs.
function separatorRow(h: H, row: SeparatorRow, path: string) {
  // An excerpt of a patch leaves out hunks too, so nothing says these lines are unchanged.
  const count = `${row.lines} more line${row.lines === 1 ? "" : "s"}`;
  const expand = (
    direction: ExpansionDirections,
    start: number,
    end: number,
    label: string,
    text: string,
    arrow?: string,
  ) =>
    actionPress(
      h,
      "inline",
      "lf-diff-expand",
      undefined,
      { key: `expand:${direction}` },
      (press) =>
        press
          .attr("aria-label", label)
          .attr("data-lf-expand", direction)
          .on(
            "click",
            DiffMessage.PressedExpand({
              path,
              gapKey: row.gapKey,
              direction,
              start,
              end,
            }),
          )
          .children(
            text,
            arrow ? h.span.attr("aria-hidden", "true").children(` ${arrow}`) : null,
          ),
    );
  const actions = row.chunked
    ? [
        row.up
          ? expand(
              "up",
              row.start,
              Math.min(row.end, row.start + EXPAND_CHUNK - 1),
              `Show ${EXPAND_CHUNK} lines down`,
              `Show ${EXPAND_CHUNK}`,
              "↓",
            )
          : null,
        row.down
          ? expand(
              "down",
              Math.max(row.start, row.end - EXPAND_CHUNK + 1),
              row.end,
              `Show ${EXPAND_CHUNK} lines up`,
              `Show ${EXPAND_CHUNK}`,
              "↑",
            )
          : null,
        expand("both", row.start, row.end, `Show all ${count}`, "Show all"),
      ]
    : [expand("both", row.start, row.end, `Show all ${count}`, "Show all")];
  return h.div
    .key(`sep:${row.gapKey}`)
    .attrs(row.attrs)
    .attr("data-lf-gap", row.gapKey)
    .children(
      h.div
        .class("lf-diff-separator-bar")
        .children(
          h.span.class("lf-diff-separator-count").children(count),
          h.span.class("lf-diff-separator-actions").children(actions),
        ),
    );
}

// A file's rows: each line, the notes under it (`notes`, each a note's index in
// `children` and the line it follows) and its threads' outlet (`ThreadCards`).
function fileRows(
  h: H,
  rendering: Rendering,
  path: string,
  opener: boolean,
  origins: Origins,
  seats: string,
  notes: string,
  children: readonly SourceNode[] | undefined,
  walk: FileWalk | null,
) {
  const { digits, columns } = rendering;
  // While a hunk of this file holds the walk stop, the heads that bound its hunks bear
  // the ids its place names them by.
  const headId = (key: string) =>
    key === walk?.heads?.[0]
      ? walk.list[0]
      : key === walk?.heads?.[1]
        ? walk.list[1]
        : undefined;
  const seated = new Set(listed(seats));
  const under = Map.groupBy(
    listed(notes).map((note) => note.split("\t")),
    ([, after]) => after,
  );
  let chrome = 0;
  type Row = View.Content<
    DiffMessage,
    View.Requirements<ReturnType<typeof drawNote> | ReturnType<typeof threadOutlet>>
  >;
  const rows = rendering.rows.flatMap((row): (Row | null)[] => {
    if (row.kind === "separator") return [h.lazy(separatorRow, row, path)];
    if (row.kind === "chrome")
      return [
        h.div.key(`chrome:${chrome++}`).attrs(row.attrs).prop("innerHTML", row.html),
      ];
    const seat = seated.has(row.key);
    const docked = (under.get(row.key) ?? []).flatMap(([place = ""]) => {
      const node = noteNodeAt(children, Number(place));
      return node ? [node] : [];
    });
    const noteIds =
      docked
        .map((node) => node.attrs.id)
        .filter((id): id is string => Boolean(id))
        .join(" ") || undefined;
    return [
      h.lazy(
        lineRow,
        row,
        path,
        opener,
        row.side === "old" ? origins.before : origins.after,
        headId(row.key),
        walk?.key === row.key ? walk : undefined,
        noteIds,
        columns,
      ),
      ...docked.map((node) => drawNote(h, node)),
      seat ? threadOutlet(h, row.key, coordinateOf(path, row)) : null,
    ];
  });
  // The block is its source's overlay focus face (surfaces.css, `data-lf-focus-face="over"`):
  // the ring stands over the rows the source scrolls, outside its scrollport.
  return h.pre
    .key("rows")
    .class("lf-diff-code")
    .attr("data-lf-focus-face", "over")
    .children(
      h.code
        .attr("data-code", "")
        .attr("data-lf-focus-face", "control")
        .class("lf-text-scroller")
        .pipe(asReadingRegion({ name: "" }))
        .attr("role", "region")
        .attr("aria-label", path || "diff")
        .children(
          h.div
            .class("lf-diff-rows")
            .attr(
              "style",
              `--lf-diff-digits: ${digits}ch; --lf-diff-gutter: calc(${columns * (digits + 1)}ch + ${opener ? "var(--lf-diff-opener)" : "var(--lf-diff-head-inset)"});`,
            )
            .children(rows),
        ),
    );
}

function fileStat(h: H, summary: FileSummary) {
  const word = operationWord(summary);
  return h.span
    .class("lf-diff-stat")
    .attr("data-lf-gen", "1")
    .children(
      h.span.class("lf-diff-additions").children(`+${summary.additions ?? 0}`),
      " ",
      h.span.class("lf-diff-deletions").children(`−${summary.deletions ?? 0}`),
      h.span.class("lf-diff-metadata-words").children(word ? ` · ${word}` : ""),
    );
}

// How many notes the author left in the file. A closed file hides them, so without this
// a reader opens every file to find the ones the author remarked on.
function fileNoted(h: H, count: number) {
  return h.span
    .class("lf-diff-noted")
    .attr("data-lf-gen", "1")
    .children(`${count} ${count === 1 ? "note" : "notes"}`);
}

// A file's entry: its row, a disclosure or a metadata line, beside its comment
// control. The press cannot go inside the <summary>: a disclosure is itself a control,
// and a control nested in one is announced as a single thing — the serious
// `nested-interactive` finding the corpus's axe sweep reports, once per file. They are
// siblings in this wrapper instead, the press first, and styles/diff-drawn.css draws it
// back onto the summary line. First because the line pins: the summary sticks at the
// window's top while its rows go past, and the press sticks with it only as a box in
// the flow ahead of the disclosure. Only the header represents the file datum. The
// body holds independently addressed lines and authored prose, whose comments must
// not inherit its identity. It is the view of the file's own component (`DiffFile`).
function fileEntry(h: H, props: FileProps) {
  const {
    id,
    walk,
    source,
    rendering,
    before,
    after,
    error,
    open,
    filtered,
    opener,
    runStart,
    runEnd,
    seats,
    lineNotes,
    footNotes,
    children,
  } = props;
  const { path } = source;
  const summary: FileSummary = "file" in source ? source.file.record : { path };
  const verified = error === null;
  const head = datumMarks(fileKey(path), after === null ? null : { source: after }, {
    label: fileLabel({ path }),
  });
  const fileSeat = fileKey(path);
  const lineSeats = joined(listed(seats).filter((key) => key !== fileSeat));
  const counted = verified;
  const words = counted ? evidenceWords(summary) : "";
  const noted = listed(lineNotes).length + listed(footNotes).length;
  const textual = !verified || "error" in source || summary.hunkCount !== 0;
  const fold = h.details.key("fold").class("lf-diff-fold");
  const body = textual
    ? fold
        .open(open)
        // The browser reports a fold the diff drew as it reports one the user pressed.
        .on("toggle", ({ open: now }) =>
          now === open ? undefined : DiffMessage.ToggledFile({ path, open: now }),
        )
        .children(
          h.summary
            .key("head")
            .class("lf-diff-head lf-disclosure-marker")
            .attrs(head)
            .children(
              filePath(h, counted ? summary : { path }),
              noted > 0 ? fileNoted(h, noted) : null,
              counted ? fileStat(h, summary) : null,
            ),
          // Header counts and the short operation keep their columns. Longer mode and
          // binary evidence belongs with the disclosed text, where it can wrap without
          // hiding a path.
          words
            ? h.div
                .key("evidence")
                .class("lf-diff-evidence")
                .attr("data-lf-gen", "1")
                .children(words)
            : null,
          // The box takes the place of the file's lines.
          error !== null
            ? h.div
                .key("error")
                .class("lf-callout lf-error")
                .attr("data-lf-tone", "danger")
                .attr("data-lf-gen", "1")
                .children(`That file's diff cannot be shown: ${error}`)
            : rendering
              ? fileRows(
                  h,
                  rendering,
                  path,
                  opener,
                  { before, after },
                  lineSeats,
                  lineNotes,
                  children,
                  walk,
                )
              : null,
          listed(footNotes).map((note) => {
            const [place, unmatched] = JSON.parse(note) as [number, string | null];
            const node = noteNodeAt(children, place);
            return node ? drawNote(h, node, unmatched) : null;
          }),
        )
    : h.div
        .key("metadata")
        .class("lf-diff-metadata")
        .attr("data-lf-gen", "1")
        .attrs(head)
        .children(
          filePath(h, summary),
          h.span.class("lf-diff-stat").children(metadataWords(summary)),
        );
  return (
    h.div
      .key(`file:${path}`)
      .class(
        ["lf-diff-file", runStart && "lf-diff-run-start", runEnd && "lf-diff-run-end"]
          .filter(Boolean)
          .join(" "),
      )
      .attr("id", id ?? undefined)
      .attr("data-lf-gen", "1")
      .attr("data-lf-path", path)
      .attr("data-lf-address", fileSeat)
      // Clicking between a file's lines enters this file and the diff's key scope without
      // adding a Tab stop, as clicking a line does.
      .attr("tabindex", "-1")
      // A file the filter leaves out is hidden until found, so the browser's find and
      // Leaf's travel to a passage in it show it again (`beforematch`).
      .attr("hidden", filtered ? "until-found" : undefined)
      .children(
        h.div
          .key("actions")
          .attrs(offerAttributes("div", "lf-diff-file-actions"))
          .children(
            opener
              ? actionPress(
                  h,
                  "symbol",
                  "lf-diff-comment lf-diff-file-comment",
                  `Comment on ${path || "file"}`,
                  { key: `comment:${path}`, action: "comment" },
                  (press) =>
                    press.on("click", DiffMessage.PressedFileComment({ path })),
                )
              : null,
          ),
        body,
        listed(seats).includes(fileSeat)
          ? threadOutlet(h, fileSeat, { path, file: true })
          : null,
      )
      .pipe((file) => (walk?.key === "" ? file.onMount(WalkStop(placeOf(walk))) : file))
  );
}

// The place a walk stop in the file holds, without where in the file it stands.
const placeOf = ({ key: _, heads: __, ...place }: FileWalk) => place;

// The filter and its count, and Expand all after the count: a quiet symbol, since
// opening every file is rare beside opening one (styles/diff-drawn.css). Filtering changes
// the count inside its room, never its containing field. With no query, Escape in the
// box, its Expand all included, hands the user back to the patch: the box's own keys,
// which apply only while the user is in it.
function tools(h: H, derived: Derived, query: string, review: WidgetKeys) {
  const total = derived.entries.length;
  const all = `${total} file${total === 1 ? "" : "s"}`;
  const shown = derived.shown.length;
  const folds = derived.shown.filter((entry) => entry.textual);
  const expand = folds.some((entry) => !entry.open);
  // The filter's keys stand on its field, where ArrowDown and Enter come before the keys
  // the text claims: ArrowDown lands on the first matching file header without toggling
  // it, and Enter reuses the hunk walk (opening a collapsed match and landing on its
  // first hunk, or landing on the file header when only metadata files match). They
  // stand on the filter's box too, whose Expand all control counts as in it, so Escape
  // there leaves the filter.
  const filterKeys: DrawnKeys<DiffMessage> = {
    title: "In a diff review's filter",
    rows: [
      {
        id: "diff.search.files",
        keys: ["ArrowDown"],
        title: "to the first file",
        travels: true,
        when: shown > 0,
        message: DiffMessage.PressedStep({ unit: "file", back: false }),
      },
      {
        id: "diff.search.open",
        keys: ["Enter"],
        title: "open first file",
        travels: true,
        when: shown > 0,
        message: DiffMessage.PressedStep({
          unit: folds.length > 0 ? "hunk" : "file",
          back: false,
        }),
      },
      {
        id: "diff.search.leave",
        keys: ["Escape"],
        title: "leave filter",
        when: query === "",
        message: DiffMessage.PressedLeaveFilter(),
      },
    ],
  };
  return withKeys(h, filterKeys, (keys) =>
    keys
      .scope(
        searchFieldView(h, SEARCH, {
          value: query,
          input: (input) => keys.scope(input).ref(SearchRef).prop("value", query),
          onClear: DiffMessage.PressedClearFilter(),
        }),
      )
      .key("search")
      .onMount(Search())
      .children(
        h.span
          .class("lf-diff-progress")
          .attr("data-lf-gen", "1")
          .attr("data-lf-room", `${all}\n${total} of ${total}`)
          .children(h.span.children(shown === total ? all : `${shown} of ${total}`)),
        // No number: the count beside it also counts files that have nothing to open.
        // With nothing to open it keeps its room, so the count beside it stays put.
        actionPress(
          h,
          "symbol",
          "lf-diff-fold-all",
          `${expand ? "Expand" : "Collapse"} ${foldedFiles(shown, total)}`,
          { key: "fold-all", action: expand ? "expand-all" : "collapse-all" },
          (press) =>
            press
              .attr("data-lf-focus-face", "control")
              .attr("inert", folds.length ? undefined : "")
              .on("click", DiffMessage.PressedFoldAll()),
        ),
        // The key that opens the filter, on the field's corner (diff-drawn.css).
        review.badge(h.span, "diff.search"),
      ),
  );
}

// The files the filter shows are drawn as one bordered list, which a file's own
// conversations break: they hang under that file in a box of their own, so the list
// runs on from the next file the filter shows (styles/diff-drawn.css). Only the view knows
// which file that is, since CSS reads a file's sibling before it, which may be hidden,
// and not the nearest shown one.
function files(
  h: H,
  props: DiffProps,
  model: DiffModel,
  derived: Derived,
  places: readonly NotePlace[],
) {
  // The walk stop the last step reached (`WalkStop`), whose place names the stops that
  // bound its list by ids they bear while it stands: the end files of a file walk, and
  // the first and last hunk heads of the file a hunk walk stands in.
  const { walk } = model;
  const placed = walkAt(props, derived, walk);
  const idOf = (path: string) => `lf-walk${h.id("file", path)}`;
  const onFile = walk?.unit === "file";
  const stop: FileWalk | null = walk &&
    placed && {
      key: onFile ? "" : walk.key,
      noun: placed.noun,
      position: placed.position,
      total: placed.total,
      step: walk.id,
      list: onFile
        ? [idOf(placed.ends[0]), idOf(placed.ends[1])]
        : [
            `${idOf(walk.path)}-first`,
            `${idOf(walk.path)}-${placed.total > 1 ? "last" : "first"}`,
          ],
      heads: onFile ? null : placed.ends,
    };
  const seats = Map.groupBy(
    (props.seatDatums ?? []).flatMap((key) => {
      const path = readDiffCoordinate(key)?.path;
      return path === undefined ? [] : [{ path, key }];
    }),
    ({ path }) => path,
  );
  const noted = Map.groupBy(
    places.filter((place) => place.path !== null),
    ({ path }) => path,
  );
  const seatsFor = (entry: Entry) => {
    if (entry.filtered) return [];
    const fileSeat = fileKey(entry.path);
    return (seats.get(entry.path) ?? [])
      .map(({ key }) => key)
      .filter((key) => key === fileSeat || entry.open);
  };
  const talks = (entry: Entry | undefined) =>
    Boolean(entry && seatsFor(entry).includes(fileKey(entry.path)));
  const { shown } = derived;
  let at = -1;
  return derived.entries.map((entry) => {
    if (!entry.filtered) at += 1;
    const notes = noted.get(entry.path) ?? [];
    return DiffFile(h, {
      key: entry.path,
      props: {
        id: onFile && placed?.ends.includes(entry.path) ? idOf(entry.path) : null,
        walk: walk?.path === entry.path ? stop : null,
        source: entry.source,
        rendering: entry.rendering && Equal.byReferenceUnsafe(entry.rendering),
        before: derived.origins.before,
        after: derived.origins.after,
        error: entry.error,
        open: entry.open,
        filtered: entry.filtered,
        opener: props.commentable,
        runStart: at === 0 || talks(shown[at - 1]),
        runEnd: at === shown.length - 1 || talks(entry),
        seats: joined(seatsFor(entry)),
        lineNotes: joined(
          notes.flatMap(({ place, after }) =>
            after === null ? [] : [`${place}\t${after}`],
          ),
        ),
        footNotes: joined(
          notes.flatMap(({ place, after, unmatched }) =>
            after === null ? [JSON.stringify([place, unmatched])] : [],
          ),
        ),
        // The authored `SourceNode[]`, passed only to files with notes so unchanged files
        // keep identical props across draws.
        ...(notes.length > 0 && props.children && { children: props.children }),
      },
      onEmit: (message) => message,
    });
  });
}

// The walk stop a file holds: the place of the step that reached it, on the hunk head
// `key` names, or on the file itself where `key` is empty, and the keys of the hunk
// heads that bear its list's ids (`heads`), for a hunk's place.
const FileWalk = Schema.Struct({
  key: Schema.String,
  noun: Schema.String,
  position: Schema.Number,
  total: Schema.Number,
  step: Schema.Number,
  list: Schema.Tuple([Schema.String, Schema.String]),
  heads: Schema.NullOr(Schema.Tuple([Schema.String, Schema.String])),
});
type FileWalk = typeof FileWalk.Type;

// What a file's entry draws from (`fileEntry`). Each is a value the props compare as
// itself or by its words, so a draw of the diff that leaves a file as it was leaves
// its component alone.
const FileProps = Schema.Struct({
  // The file's id, while it bounds the files a walk stop's place names.
  id: Schema.NullOr(Schema.String),
  walk: Schema.NullOr(FileWalk),
  source: Schema.declare((value): value is SourceFile => isObject(value)),
  rendering: Schema.NullOr(RenderingSchema),
  // The page source each text came from.
  before: Schema.NullOr(Schema.String),
  after: Schema.NullOr(Schema.String),
  error: Schema.NullOr(Schema.String),
  open: Schema.Boolean,
  filtered: Schema.Boolean,
  opener: Schema.Boolean,
  runStart: Schema.Boolean,
  runEnd: Schema.Boolean,
  seats: Schema.String,
  lineNotes: Schema.String,
  footNotes: Schema.String,
  children: Schema.optional(SourceNodes),
});
type FileProps = typeof FileProps.Type;

// Each file's entry is a component of its own, keyed by its path. A component is Effect
// UI's memo boundary, while `h.lazy` keeps, for each instance, only the calls the last
// draw made, so a file's rows cached inside a reused `h.lazy` of the file would go.
// A draw of the diff that leaves a file's props as they were doesn't run the file's
// view, and one that changes them, as a thread on one of its lines does, runs that view
// alone: it asks for every row, so the rows nothing changed come from its cache. A press
// in the entry is the diff's own message, which it hands up.
export const DiffFile = Html.component({
  name: "DiffFile",
  props: FileProps,
  model: Schema.Null,
  message: DiffMessage,
  events: DiffMessage,
}).make({
  init: () => null,
  update: ($, message) => $.emit(message),
  view: (h) => fileEntry(h, h.props),
});

function keysOf(
  props: DiffProps,
  model: DiffModel,
  derived: Derived,
): DrawnKeys<DiffMessage> {
  const walk = walked(props, derived);
  const hunks = derived.shown.some((entry) => entry.textual);
  const step = (unit: "hunk" | "file", back: boolean) =>
    DiffMessage.PressedStep({ unit, back });
  return {
    title: "In a diff review",
    at: "host",
    rows: [
      // The walk leads the scope, so the command reference lists it first: moving is
      // what a user on a diff row does next, where "filter files" is the press for
      // someone who has not started reading yet. `]` and `[` are the reviewer's own
      // step, and `}` and `{` the same step one unit out: bracket pairs, because that
      // is what an editor and a review tool already spell this walk with, and
      // punctuation spends none of the page's small alphabet.
      {
        id: "diff.next-hunk",
        keys: ["]"],
        title: "next hunk",
        travels: true,
        when: hunks,
        message: step("hunk", false),
      },
      {
        id: "diff.previous-hunk",
        keys: ["["],
        title: "previous hunk",
        travels: true,
        when: hunks,
        message: step("hunk", true),
      },
      {
        id: "diff.next-file",
        keys: ["}"],
        title: "next file",
        travels: true,
        when: walk.length > 1,
        message: step("file", false),
      },
      {
        id: "diff.previous-file",
        keys: ["{"],
        title: "previous file",
        travels: true,
        when: walk.length > 1,
        message: step("file", true),
      },
      // A diff of one file has no filter, so `/` there searches the page. The filter is a
      // layer of this widget, so its way out is read off the filter rather than off the
      // press that put it on: a live query goes first, from anywhere in the patch, and
      // then the box itself (`tools`).
      ...(derived.tools
        ? [
            {
              id: "diff.search",
              keys: ["/"],
              title: "filter files",
              message: DiffMessage.PressedSearchKey(),
            },
            {
              id: "diff.search.back",
              keys: ["Escape"],
              title: "show all files",
              when: model.query !== "",
              message: DiffMessage.PressedClearFilter(),
            },
          ]
        : []),
    ],
  };
}

// A step's destination is drawn once its file is shown and drawn from its current
// parse, open for a hunk step.
function stepReady(step: DiffModel["step"], derived: Derived): Step | null {
  if (!step) return null;
  const entry = derived.entries.find(({ path }) => path === step.path);
  const ready =
    !entry ||
    (!entry.filtered &&
      (step.unit === "file"
        ? !entry.wanted || entry.current
        : entry.open && entry.current));
  return { id: step.id, ready, held: step };
}

// Whether the rows a press asked for stand, or nothing will draw them: the file is gone,
// closed, filtered out or refused.
function pressReady(pressed: DiffModel["pressed"], derived: Derived): Step | null {
  if (!pressed) return null;
  const entry = derived.entries.find(({ path }) => path === pressed.path);
  const ready = !entry || entry.filtered || !entry.wanted || entry.current;
  return { id: pressed.id, ready, held: pressed };
}

// What refuses the whole diff, its markup or its source, with the patch text the box
// quotes; a manifest or two compared texts have none to quote.
function refusalOf(props: DiffProps, derived: Derived) {
  const { records } = derived;
  if (props.refusal !== null) return { message: props.refusal, text: null };
  return records && "error" in records
    ? { message: describeFailure(records.error), text: records.text }
    : null;
}

function failuresOf(props: DiffProps, derived: Derived) {
  const refused = refusalOf(props, derived);
  if (refused) return [{ key: `\n${refused.message}`, message: refused.message }];
  return derived.entries.flatMap(({ path, failure }) =>
    failure === null ? [] : [{ key: `${path}\n${failure}`, message: failure }],
  );
}

// The inventory belongs to this parse, rather than to any particular navigator. Keys
// are opaque addresses in this widget's existing datum space; consumers neither parse
// patches nor know how a diff encodes a file identity.
function outputOf(props: DiffProps, derived: Derived): DataFileList | null {
  if (!derived.records || "error" in derived.records) return null;
  const status = (operation: FileSummary["operation"]) =>
    operation === "add"
      ? "added"
      : operation === "delete"
        ? "deleted"
        : operation === "modify"
          ? "modified"
          : operation === "rename"
            ? "renamed"
            : null;
  return {
    ...(props.singleFile && derived.active !== null ? { current: derived.active } : {}),
    files: derived.entries.map(({ path, record }) => {
      const said = status(record.operation);
      const { additions, deletions } = record;
      return {
        path,
        key: fileKey(path),
        ...(said && { status: said }),
        ...(additions !== undefined && { additions }),
        ...(deletions !== undefined && { deletions }),
      };
    }),
  };
}

// The diff's `files` member: the inventory once the files stand drawn or the diff is
// refused, and null until then.
const filesOf = (model: DiffModel, props: DiffProps) => {
  const derived = derive(props, model);
  return model.arrived || derived.settled || refusalOf(props, derived) !== null
    ? outputOf(props, derived)
    : null;
};

export const DiffSummarySchema = Schema.Struct({
  files: Schema.Number,
  additions: Schema.Number,
  deletions: Schema.Number,
  binaryFiles: Schema.Number,
});
export type DiffSummary = typeof DiffSummarySchema.Type;

export const DiffSummaryReport = Schema.Struct({
  summary: Schema.NullOr(DiffSummarySchema),
});
export type DiffSummaryReport = typeof DiffSummaryReport.Type;

/** Optional Effect UI share provided by a host (such as `<lf-worktree>`) so nested
 *  `<lf-diff>` widgets report parsed file/line/binary totals without DOM queries. */
export const DiffSummaryShare = Component.sharedKey({
  name: "DiffSummary",
  schema: Schema.Null,
  reports: DiffSummaryReport,
});

export function summaryOf(model: DiffModel, props: DiffProps): DiffSummary | null {
  const derived = derive(props, model);
  if (
    refusalOf(props, derived) !== null ||
    !derived.records ||
    "error" in derived.records
  )
    return null;
  let additions = 0;
  let deletions = 0;
  let binaryFiles = 0;
  for (const { record } of derived.entries) {
    additions += record.additions ?? 0;
    deletions += record.deletions ?? 0;
    if (record.binary) binaryFiles += 1;
  }
  return {
    files: derived.entries.length,
    additions,
    deletions,
    binaryFiles,
  };
}

/** The diff's kept folds: each fold the Model holds that differs from how the source has
 *  its files, which is closed in a `collapsed` diff that lists them all and open in any
 *  other. A file drawn open says so as it arrives (`toggle`), which is no fold of the
 *  user's and keeps nothing. */
export const foldsOf = (
  { folds }: Pick<DiffModel, "folds">,
  { singleFile, collapsed }: Pick<DiffProps, "singleFile" | "collapsed">,
) =>
  Object.fromEntries(
    Object.entries(folds).filter(([, open]) => open !== (singleFile || !collapsed)),
  );

function view(h: H, props: DiffProps, model: DiffModel) {
  const derived = derive(props, model);
  const { records } = derived;
  const places = placeNotes(props.notes, derived.entries);
  const ready = model.arrived || derived.settled;
  const failed = refusalOf(props, derived);
  const shown = derived.entries.map((entry) => ({
    path: entry.path,
    filtered: entry.filtered,
    loaded: entry.rendering !== null,
    open: entry.open,
    // The expansion the drawn rows show, which can trail the Model's while the file
    // draws again.
    expanded: entry.rendering?.expandedKey ?? "",
    parse: "file" in entry.source ? entry.source.fileKey : null,
  }));
  const body = h.div
    .key("body")
    .ref(BodyRef)
    .class("lf-diff-body")
    .attr("data-lf-gen", "1")
    .attr("data-lf-pinned", props.pinned ? "" : undefined)
    .style({ minBlockSize: model.hold })
    .onMount(Connect({ files: shown, pressing: model.pressed !== null }));
  const drawn = (keys: WidgetKeys) =>
    failed
      ? body.children(files(h, props, model, derived, places))
      : !ready
        ? // Keep the body mounted while its `Busy`s wait for the first open files.
          body
        : records && derived.entries.length === 0
          ? // Two compared texts that are the same have no files, and say so where
            // the files would stand.
            body.children(
              h.p
                .key("empty")
                .attrs(offerAttributes("p", "lf-rows-empty"))
                .children("No changes."),
              files(h, props, model, derived, places),
            )
          : body.children(
              derived.tools ? tools(h, derived, model.query, keys) : null,
              derived.tools && derived.shown.length === 0
                ? h.p
                    .key("unmatched")
                    .attrs(offerAttributes("p", "lf-rows-empty"))
                    .children("Nothing matches.")
                : null,
              files(h, props, model, derived, places),
            );
  return drawRoot(h, (root) =>
    root
      .ref(DiffRoot)
      .onMount(
        Tell({
          drawn: ready || failed !== null,
          files: shown,
          failures: ready && !failed ? failuresOf(props, derived) : [],
        }),
      )
      .children(
        // The review's keys stand on its own element, so they work wherever in it the
        // user is.
        withKeys(h, keysOf(props, model, derived), (keys) =>
          contents(h, [
            ...(failed
              ? [
                  ShowFailure(h, {
                    key: "failure",
                    props: { reason: failed.message, source: failed.text ?? undefined },
                  }),
                ]
              : derived.entries.flatMap(({ source, wanted, current }) =>
                  "file" in source && wanted && !current
                    ? [Busy(h, { key: `busy:${source.path}` })]
                    : [],
                )),
            drawn(keys),
            // The author's patch stands until the files take its place.
            ...(ready || failed
              ? [
                  h.div
                    .key("foot")
                    .children(
                      places
                        .filter((place) => place.path === null)
                        .map(({ node, unmatched }) => drawNote(h, node, unmatched)),
                    ),
                ]
              : (props.children ?? []).map((node) => drawSource(h, node))),
          ]),
        ),
      ),
  );
}

// ---------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------

// Whether the user has words of the file at `path` selected, or is pressing on one of its
// lines, as at the start of the drag that selects them.
const heldByUser = (path: string) => {
  const selection = getSelection();
  const ends = selection?.isCollapsed
    ? []
    : [selection?.anchorNode, selection?.focusNode].map((node) =>
        node instanceof Element ? node : node?.parentElement,
      );
  return [document.querySelector(".lf-diff-line:active"), ...ends].some(
    (node) => node?.closest<HTMLElement>(".lf-diff-file")?.dataset.lfPath === path,
  );
};

// Colours replace the nodes that hold a line's words, which would cut short a selection
// ending in them, so a file the user has one in keeps its plain ink until it goes.
const userLeaves = (path: string) =>
  Stream.mergeAll(
    ["selectionchange", "pointerup", "pointercancel", "keyup"].map((type) =>
      Stream.fromEventListener(document, type),
    ),
    { concurrency: "unbounded" },
  ).pipe(
    // A line is `:active` until the event that ends the press has been handled.
    Stream.tap(() => Effect.yieldNow),
    Stream.merge(Stream.succeed(null)),
    Stream.takeUntil(() => !heldByUser(path)),
    Stream.runDrain,
  );

const attempt = <A>(work: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: (error) => error });

// A file's rows drawn by Pierre while the file is wanted and its rows of its current
// text and expansion state are missing, in a Subscription named by that text
// (`fileKey`) and expansion, so a revision or expansion closes an older drawing before
// it lands. Once the colours of plain rows land, another draws the rows in them. Rows
// that replace coloured ones come coloured, in the task their text arrives in, since Leaf
// keeps the user's place only until the next frame.
// An expansion of plain rows stays plain, since the user may have words of them selected.
const renderOne = (
  { expanded, expandedKey, current, coloured }: Entry,
  source: ParsedSource,
) => {
  const { fileKey, path } = source;
  return Subscription.make(
    `${current ? "colour" : "render"}:${fileKey}:${expandedKey}`,
    Stream.suspend(() => {
      const first = current ? userLeaves(path) : Effect.void;
      return Stream.fromEffect(
        first.pipe(
          Effect.andThen(
            attempt(() => renderFile(source, expanded, current || coloured)),
          ),
          Effect.match({
            onSuccess: (rendering) => DiffMessage.RenderedFile({ path, rendering }),
            onFailure: (error) =>
              DiffMessage.FailedRenderFile({
                path,
                fileKey,
                message: describeFailure(error),
              }),
          }),
        ),
      );
    }),
  );
};

// Gets ready the colours of a file whose rows stand in plain ink.
const highlightOne = ({ file, fileKey }: ParsedSource) =>
  Subscription.make(
    `highlight:${fileKey}`,
    Stream.suspend(() =>
      Stream.fromEffect(
        attempt((signal) => afterPresentation(() => highlight(file, signal))).pipe(
          Effect.ignore,
          Effect.as(DiffMessage.Highlighted({ fileKey })),
        ),
      ),
    ),
  );

/** `model.rendered` once `paths` come into view: a file that was closed or filtered
 *  out across a revision drops the rows its earlier parse drew, so it shows its
 *  current rows as they arrive and never a previous revision's. */
const inView = (props: DiffProps, model: DiffModel, paths: readonly string[]) => {
  const earlier = new Set(
    derive(props, model).entries.flatMap((entry) =>
      paths.includes(entry.path) && model.rendered[entry.path] && !entry.current
        ? [entry.path]
        : [],
    ),
  );
  return earlier.size
    ? Object.fromEntries(
        Object.entries(model.rendered).filter(([path]) => !earlier.has(path)),
      )
    : model.rendered;
};

/** Where a press on the separator `gapKey` of `path` leaves the user once `rendering`
 *  draws what it showed: on the gap's `Show all` where a step leaves too few hidden
 *  lines for another step, since the pressed control goes; on the first line the press
 *  showed where the gap is gone; and where the pressed control stays, on it. */
function pressedFocus(
  { path, gapKey, direction, start, end }: NonNullable<DiffModel["pressed"]>,
  rendering: Rendering,
) {
  const remaining = rendering.rows.find(
    (row): row is SeparatorRow => row.kind === "separator" && row.gapKey === gapKey,
  );
  if (remaining)
    return direction !== "both" && !remaining.chunked
      ? FocusRow.make({ path, gap: gapKey, line: null })
      : null;
  const shown = rendering.rows.find(
    (row): row is LineRow =>
      row.kind === "line" &&
      row.oldLine !== null &&
      row.oldLine >= start &&
      row.oldLine <= end,
  );
  return shown ? FocusRow.make({ path, gap: null, line: shown.key }) : null;
}

/** Where a press leaves the user once its hold has asked after its gesture: nowhere
 *  where the gesture no longer stands, or where the file's rows are not yet current or
 *  are of another parse than the rows the press was made on. */
export function pressLanding(
  pressed: NonNullable<DiffModel["pressed"]>,
  entry: Pick<Entry, "current" | "rendering"> | undefined,
  stands: boolean,
) {
  const rendering = entry?.current ? entry.rendering : null;
  return stands && rendering && rendering.fileKey === pressed.fileKey
    ? pressedFocus(pressed, rendering)
    : null;
}

const parsedOf = ({ source }: Entry) => ("file" in source ? source.file : null);

// What a coordinate names in a file as it is now parsed, by its line's number.
const numberedIn = (entry: Entry, coordinate: DiffCoordinate | null) => {
  const file = parsedOf(entry);
  return file && coordinate && numbered(file, coordinate);
};

// The line of a file's current rows that a numbered coordinate names.
const lineOf = (entry: Entry, coordinate: DiffCoordinate | null) =>
  entry.current && entry.rendering
    ? findDiffLine(
        entry.rendering.rows.filter((row) => row.kind === "line"),
        coordinate,
      )
    : null;

// What the last trip to this diff came to (`WidgetReveal`): the row or the file that
// shows its place, once the file is shown, its fold stands open and its current rows are
// drawn; or nothing, where the source holds no such file or line. A file's threads are
// seated once the view hears its fold open, whoever opened it, so the answer waits for
// that too.
function shownFor(props: DiffProps, model: DiffModel) {
  if (!model.trip) return null;
  const { id, key } = model.trip;
  const coordinate = readDiffCoordinate(key);
  const entry = findDiffFile(derive(props, model).entries, coordinate);
  if (!coordinate || !entry) return { id, at: null };
  if (entry.filtered || (entry.textual && !entry.open)) return null;
  if (entry.wanted && !entry.current) return null;
  if (coordinate.file) return { id, at: fileKey(entry.path) };
  const at = numberedIn(entry, coordinate);
  const line = lineOf(entry, at);
  if (line) return { id, at: line.key };
  return expansionForLine(parsedOf(entry), at) ? null : { id, at: null };
}

type DiffUpdate = Component.Update<DiffModel, DiffMessage, never, DiffProps>;

function setActive($: DiffUpdate, path: string) {
  if (!$.props.singleFile || $.model.active === path) return $;
  const next = $.evolve({
    active: path,
    rendered: inView($.props, $.model, [path]),
  });
  const write = keepDiff($.props, "active", path);
  return write ? next.run(write) : next;
}

// Show the file at `path` where the filter, or the one file drawn at a time, leaves it
// out.
function revealFile($: DiffUpdate, path: string) {
  if ($.props.singleFile) return setActive($, path);
  if (!$.model.query) return $;
  const next = $.evolve({ query: "", hold: "" });
  const write = keepDiff($.props, "filter", "");
  return write ? next.run(write) : next;
}

// Show the hidden lines `gap` of the file at `path`.
function expandLines($: DiffUpdate, path: string, gap: LineRange) {
  const current = $.model.expanded[path];
  const ranges = mergeRanges(current, [gap]);
  if (sameRanges(current, ranges)) return $;
  const expanded = { ...$.model.expanded, [path]: ranges };
  const next = $.evolve({ expanded });
  const write = keepDiff($.props, "expanded", expanded);
  return write ? next.run(write) : next;
}

function setFold($: DiffUpdate, path: string, open: boolean) {
  if ($.model.folds[path] === open) return $;
  const folds = { ...$.model.folds, [path]: open };
  const next = $.evolve({
    folds,
    rendered: open ? inView($.props, $.model, [path]) : $.model.rendered,
  });
  const write = keepDiff($.props, "folds", foldsOf({ folds }, $.props));
  return write ? next.run(write) : next;
}

function mergeThreadExpanded(
  props: DiffProps,
  current: Record<string, FileExpansion>,
): Record<string, FileExpansion> {
  const datums = props.unresolvedDatums;
  if (!datums?.length) return current;
  const records = recordsOf(props);
  if (!records || !("files" in records) || !records.files.length) return current;
  const parsedEntries = records.files.flatMap((source) =>
    "file" in source
      ? [{ path: source.path, file: source.file, record: source.file.record }]
      : [],
  );
  const fromThreads = coordinateExpansions(
    datums.map(readDiffCoordinate),
    parsedEntries,
  );
  let next: Record<string, FileExpansion> | null = null;
  for (const [path, ranges] of fromThreads) {
    const merged = mergeRanges(current[path], ranges);
    if (!sameRanges(current[path], merged)) {
      next ??= { ...current };
      next[path] = merged;
    }
  }
  return next ?? current;
}

const keepDiff = (
  props: DiffProps,
  name: "filter" | "folds" | "expanded" | "active",
  value: unknown,
) => {
  const id = props.id ?? props.attrs?.id ?? "";
  return id ? Kept.set({ id, name, scope: props.scope }, value) : null;
};

export const Diff = Html.component({
  name: "Diff",
  props: DiffProps,
  model: DiffModel,
  message: DiffMessage,
  reads: {
    output: {
      provider: WidgetOutput,
      optional: true,
      // The file inventory, which a navigator beside the diff lists.
      report: (model, props) => ({
        files: filesOf(model, props),
        patch: props.value?.value ?? null,
      }),
    },
    summaryHost: {
      provider: DiffSummaryShare,
      optional: true,
      report: (model, props) => ({
        summary: summaryOf(model, props),
      }),
    },
    reveal: {
      provider: WidgetReveal,
      optional: true,
      onChange: (trip) => (trip ? DiffMessage.Asked(trip) : undefined),
      report: (model, props) => shownFor(props, model),
    },
  },
}).make({
  init: ({ props }) => ({
    query: typeof props.kept?.filter === "string" ? props.kept.filter : "",
    hold: "",
    active: typeof props.kept?.active === "string" ? props.kept.active : null,
    folds: keptFolds(props.kept?.folds),
    expanded: keptExpanded(props.kept?.expanded),
    threadExpanded: mergeThreadExpanded(props, {}),
    rendered: {},
    highlighted: [],
    refused: {},
    step: null,
    steps: 0,
    walk: null,
    trip: null,
    pressed: null,
    arrived: false,
  }),
  // A revision of the files, unresolved threads, or view mode may take away the walk
  // stop (`keptWalk`) or expand gaps for new unresolved threads.
  onPropsChange: (props, previous) =>
    props.value === previous.value &&
    props.beforeText === previous.beforeText &&
    props.afterText === previous.afterText &&
    props.singleFile === previous.singleFile &&
    props.unresolvedDatums === previous.unresolvedDatums
      ? undefined
      : DiffMessage.Revised(),
  subscriptions: ($) => {
    const derived = derive($.props, $.model);
    return [
      ...derived.entries.flatMap((entry) => {
        const { source, wanted, current, coloured, highlighted, rendering } = entry;
        if (!("file" in source) || !wanted) return [];
        const { fileKey } = source;
        const lands = !coloured && derived.landing.has(fileKey);
        const plain = !coloured && !highlighted && rendering?.fileKey === fileKey;
        return [
          ...(!current || lands ? [renderOne(entry, source)] : []),
          ...(plain ? [highlightOne(source)] : []),
        ];
      }),
      ...stepSubscriptions("step", stepReady($.model.step, derived)),
      ...stepSubscriptions("press", pressReady($.model.pressed, derived)),
    ];
  },
  update: {
    Searched: ($, { query, hold }) => {
      const next = $.set(keptWalk($.props, { ...$.model, query, hold }));
      const write = keepDiff($.props, "filter", query);
      return write ? next.run(write) : next;
    },
    Revised: ($) => {
      const threadExpanded = mergeThreadExpanded($.props, $.model.threadExpanded);
      const updated =
        threadExpanded === $.model.threadExpanded
          ? $.model
          : { ...$.model, threadExpanded };
      return $.set(keptWalk($.props, updated));
    },
    PressedSearchKey: ($) =>
      $.run(HtmlCommand.focus(SearchRef, noop)).run(
        HtmlCommand.scrollIntoView(SearchRef, noop, { block: "nearest" }),
      ),
    PressedClearFilter: ($) => {
      const next = $.evolve({ query: "", hold: "" }).run(
        ReturnFocus.make({ toSearch: true }),
      );
      const write = keepDiff($.props, "filter", "");
      return write ? next.run(write) : next;
    },
    PressedLeaveFilter: ($) => $.run(ReturnFocus.make({ toSearch: false })),
    PressedFoldAll: ($) => {
      const derived = derive($.props, $.model);
      const textual = derived.shown.filter((entry) => entry.textual);
      const paths = textual.map((entry) => entry.path);
      const open = textual.some((entry) => !entry.open);
      const folds = {
        ...$.model.folds,
        ...Object.fromEntries(paths.map((path) => [path, open])),
      };
      const next = $.evolve({
        folds,
        rendered: open ? inView($.props, $.model, paths) : $.model.rendered,
      }).run(
        Announce.make({
          words: `${open ? "Expanded" : "Collapsed"} ${foldedFiles(derived.shown.length, derived.entries.length)}`,
        }),
      );
      const write = keepDiff($.props, "folds", foldsOf({ folds }, $.props));
      return write ? next.run(write) : next;
    },
    ToggledFile: ($, { path, open }) => setFold($, path, open),
    RevealedFile: ($, { path }) => revealFile($, path),
    Asked: ($, { id, key }) => {
      const trip = () => ({ id, key });
      const coordinate = readDiffCoordinate(key);
      const entry = findDiffFile(derive($.props, $.model).entries, coordinate);
      if (!entry) return $.evolve({ trip });
      const { path } = entry;
      const at = numberedIn(entry, coordinate);
      const gap = lineOf(entry, at) ? null : expansionForLine(parsedOf(entry), at);
      return $.combine(
        ($) => $.evolve({ trip }),
        ($) => (entry.filtered ? revealFile($, path) : $),
        ($) => (gap ? expandLines($, path, gap) : $),
        ($) => (entry.textual && !entry.open ? setFold($, path, true) : $),
      );
    },
    PressedExpand: ($, { path, gapKey, direction, start, end }) => {
      const expanded = {
        ...$.model.expanded,
        [path]: mergeRanges($.model.expanded[path], [{ start, end }]),
      };
      const id = $.model.steps + 1;
      const fileKey = $.model.rendered[path]?.fileKey ?? null;
      const next = $.evolve({
        expanded,
        steps: id,
        pressed: { id, path, fileKey, gapKey, direction, start, end },
      });
      const write = keepDiff($.props, "expanded", expanded);
      return write ? next.run(write) : next;
    },
    RenderedFile: ($, { path, rendering }) =>
      $.evolve({ rendered: (rendered) => ({ ...rendered, [path]: rendering }) }),
    Highlighted: ($, { fileKey }) =>
      $.evolve({ highlighted: (highlighted) => [...highlighted, fileKey] }),
    FailedRenderFile: ($, { path, fileKey, message }) =>
      $.evolve({
        refused: (refused) => ({ ...refused, [path]: { fileKey, message } }),
      }),
    PressedLineComment: ($, { key }) => $.run(ComposeThread.make({ datum: key })),
    PressedFileComment: ($, { path }) =>
      $.run(ComposeThread.make({ datum: fileKey(path) })),
    PressedStep: ($, { unit, back }) => {
      const derived = derive($.props, $.model);
      return $.run(
        FindStep.make({
          unit,
          back,
          every: $.props.singleFile,
          files: walked($.props, derived).map((entry) => {
            const parsed = "file" in entry.source ? entry.source.file : null;
            const found =
              parsed && entry.textual && !entry.error ? hunkHeads(parsed) : [];
            return {
              path: entry.path,
              drawn:
                !entry.filtered && (unit === "file" || (entry.open && entry.current)),
              first: found[0] ?? null,
              last: found.at(-1) ?? null,
            };
          }),
        }),
      );
    },
    FoundStep: ($, { unit, path, key }) =>
      $.combine(
        ($) =>
          $.evolve({
            step: { id: $.model.steps + 1, unit, path, key },
            steps: (steps) => steps + 1,
          }),
        ($) => setActive($, path),
        ($) => setFold($, path, true),
      ),
    CheckedStep: ($, { id, stands }) => {
      const { step, pressed } = $.model;
      // A press's rows stand: where its gesture still does, they leave the user on what
      // the press showed.
      if (pressed?.id === id) {
        const cleared = $.evolve({ pressed: null });
        const entry = derive($.props, $.model).entries.find(
          ({ path }) => path === pressed.path,
        );
        const focus = pressLanding(pressed, entry, stands);
        return focus ? cleared.run(focus) : cleared;
      }
      if (step?.id !== id) return $.model;
      const cleared = $.evolve({ step: null });
      return stands
        ? cleared.run(
            Land.make({
              unit: step.unit,
              path: step.path,
              key: step.key,
              every: $.props.singleFile,
            }),
          )
        : cleared;
    },
    // The stop a step reached, which the view stands Leaf's walk stop on, numbered from
    // the steps' count so a step onto the stop the last one reached is a step of its own.
    Landed: ($, { words, unit, path, key }) => {
      const id = $.model.steps + 1;
      const next = $.evolve({ walk: { id, unit, path, key }, steps: id });
      return words ? next.run(Announce.make({ words })) : next;
    },
    DrewFiles: ($) => ($.model.arrived ? $.model : $.evolve({ arrived: true })),
  },
  view: (h, model) => view(h, h.props, model),
});

type DiffThreadInfo = Readonly<{
  commentable: boolean;
  seatDatums: readonly string[];
  unresolvedDatums: readonly string[];
}>;
const EMPTY_STRING_LIST: readonly string[] = Object.freeze([]);
const EMPTY_THREAD_INFO: DiffThreadInfo = Object.freeze({
  commentable: false,
  seatDatums: EMPTY_STRING_LIST,
  unresolvedDatums: EMPTY_STRING_LIST,
});
const EMPTY_THREAD_INFO_ATOM = Atom.make<DiffThreadInfo>(EMPTY_THREAD_INFO);
const sameStringList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((value, index) => value === b[index]);

const DiffThreads = UiAtom.family(
  Atom.family((regionId: string): Atom.Atom<DiffThreadInfo> => {
    if (!regionId) return EMPTY_THREAD_INFO_ATOM;
    return Atom.make((get): DiffThreadInfo => {
      const scoped = readThreads(get, regionId);
      const commentable = Boolean(scoped.commentable);
      const composing = scoped.composing;
      const seatSet = new Set<string>();
      const unresolvedSet = new Set<string>();
      for (const thread of scoped.threads) {
        const datum = scoped.datums.get(thread.id);
        if (!datum) continue;
        seatSet.add(datum);
        if (!thread.resolved) unresolvedSet.add(datum);
      }
      if (
        composing &&
        composing.exact &&
        composing.anchor.element === regionId &&
        composing.anchor.datum
      ) {
        seatSet.add(composing.anchor.datum);
      }
      return Object.freeze({
        commentable,
        seatDatums: Object.freeze([...seatSet].sort()),
        unresolvedDatums: Object.freeze([...unresolvedSet].sort()),
      });
    }).pipe(
      Atom.withEquality(
        (a: DiffThreadInfo, b: DiffThreadInfo) =>
          a.commentable === b.commentable &&
          sameStringList(a.seatDatums, b.seatDatums) &&
          sameStringList(a.unresolvedDatums, b.unresolvedDatums),
      ),
    );
  }),
  { name: "Diff.threads" },
);

const NO_NOTES: readonly Note[] = Object.freeze([]);
const notesCache = new WeakMap<readonly SourceNode[], readonly Note[]>();
const authoredNotesOf = (
  children: readonly SourceNode[] | undefined,
): readonly Note[] => {
  if (!children?.length) return NO_NOTES;
  let cached = notesCache.get(children);
  if (!cached) {
    const notes: Note[] = [];
    for (const [place, child] of children.entries()) {
      if (typeof child === "string" || child.tag !== "lf-diff-note") continue;
      notes.push({
        place,
        node: child,
        file: child.attrs.file ?? null,
        side: child.attrs.side ?? null,
        at: child.attrs.at ?? "",
      });
    }
    cached = Object.freeze(notes);
    notesCache.set(children, cached);
  }
  return cached;
};

const DiffHostProps = Schema.Struct({
  ...widgetProps,
  value: Schema.optional(InputReading<DataUnifiedDiff>()),
  beforeText: Schema.optional(InputReading<DataTextDocument>()),
  afterText: Schema.optional(InputReading<DataTextDocument>()),
});

const DiffHost = Html.component({
  name: "DiffHost",
  props: DiffHostProps,
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    threads: {
      provider: DiffThreads,
      select: (_model, props) => props.id ?? props.attrs?.id ?? "",
    },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const props = h.props;
    const attrs = props.attrs ?? {};
    const authored = Object.hasOwn(attrs, "overflow") ? (attrs.overflow ?? null) : null;
    const hasPre = (props.children ?? []).some(
      (child) => typeof child !== "string" && child.tag === "pre",
    );
    const refusal =
      Object.hasOwn(attrs, "before") && hasPre
        ? "a diff comparing two texts holds no patch <pre>"
        : authored !== null && authored !== "wrap"
          ? `Unsupported diff overflow: ${authored}`
          : null;
    const { commentable, seatDatums, unresolvedDatums } = h.reads.threads;
    return Diff(h, {
      key: "diff",
      props: {
        ...props,
        refusal,
        singleFile: attrs.view === "file",
        collapsed: Object.hasOwn(attrs, "collapsed"),
        // Pin file headers only on the page (`styles/diff-drawn.css`).
        pinned: (props.surface ?? "page") !== "message",
        commentable,
        seatDatums,
        unresolvedDatums,
        notes: authoredNotesOf(props.children),
      },
    });
  },
});

export default defineWidget("lf-diff", DiffHost, {
  kept: ["filter", "folds", "expanded", "active"],
  datumLabel,
  standIn,
});
