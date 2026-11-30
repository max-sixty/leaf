/* lf-diff: a unified patch, or the change between two texts of a file, drawn file by
 * file with Pierre's static renderer (pierre.js) by an Effect UI component
 * (runtime/effect-widget.js) in the element's shadow root, so the rendered lines take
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
 * An authored note, an unresolved inline thread, or `lfRevealDatum` targeting a line
 * inside a collapsed gap expands that gap with two lines of surrounding context.
 *
 * Rendering. An open file's lines are highlighted by a Subscription the component holds
 * while the file is wanted and its current rendering is missing (`subscriptions`), and
 * come back as data, each line's attributes and highlighted markup, which the Model
 * keeps by path (`rendered`) and the view draws. Each file's `DiffHunksRenderer` stays
 * cached beside its parse (`prepared`), so the Subscription that draws a file again
 * with more of its hidden lines re-slices the already highlighted rows rather than
 * highlighting them anew. A press on a separator leaves the user on what it showed once
 * those rows arrive, while the press's gesture still stands (`pressed`, held as a step's
 * is by `StepHold`). A revision keeps a
 * file's rendering where its parse is unchanged. A changed open file shows its previous
 * rows until its current ones arrive, so the reader's place holds. A closed or
 * filtered-out one draws none of them, and drops them as it comes into view (`inView`),
 * so neither find in page nor Leaf's travel to a passage reaches a previous revision's
 * words. Until the first source's open files are drawn, the root shows the authored
 * children through a slot, so an inline patch stays readable while Pierre loads. Leaf's
 * presentation waits on that first drawing, and later on each file's while it renders,
 * as a hold of its own (`HoldPresentation`), so a file one cause opens never lands as
 * another's. The view holds on the authored slot until the files stand drawn, then on
 * a file's fold only while the file renders. Rows are keyed by their datum coordinate, so an unchanged
 * line keeps its nodes, and a selection or focus in it, across a revision or expansion.
 * Line conversations follow the visible reader width while source lines may scroll
 * sideways. Each source row owns its gutter control; ordinary block flow places
 * conversations and notes between rows.
 *
 * Folds. A file's fold is the browser's (root AGENTS.md): the view writes `open` as the
 * file arrives, as its source asks or as the user left it in this tab (`arrival`), and
 * the Model hears each fold (`toggle`) to know which files to render and what Expand
 * all says. Expand all, a walk and a datum reveal fold files through
 * their nodes. A closed file seats no thread on its lines, so a fold says `lf-layout`.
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
 * Thread outlets. `threadOutlets` seats each thread on a line or a file in an outlet
 * the view draws after that line, or at the file's foot, an element with no children of
 * the view's own. The Mount that declares it (`Connect`) sends the component the datum
 * keys Leaf's targets name that it doesn't draw yet, the update keeps in the Model
 * which outlets to draw, and the Mount answers Leaf's call once that draw has
 * committed, with null for a target whose datum isn't drawn, and with nulls for a call
 * still waiting as it leaves. An outlet goes only once Leaf's placement commits
 * without it (`onCommit`), after Leaf has moved its composer and cards out, so the
 * user writing in one keeps their focus, words and caret: `threadSurface(…).release`
 * would bring the composer back through a hide that blurs it in Chromium, and has no
 * way to move a card. So until then an outlet whose line a revision drops stands at
 * its rows' foot, and a file whose rows a revision takes away, by turning it to
 * metadata, refusing it or leaving it out, keeps its last rows (`kept`, `leaving`),
 * where nothing new is seated.
 *
 * Notes. Each authored lf-diff-note stays where the author wrote it, in the light DOM,
 * and shows through a slot of its own the view draws under its line (`Present` names
 * the slot on the note while the root stands, and puts back the note's own `slot` as
 * it leaves). A closed file keeps its notes in its disclosure until its source rows
 * exist. A note whose coordinate is missing stays readable at the file's foot, or the
 * diff's foot when the file itself is absent, with the address that could not be
 * placed. Author notes use the same coordinate resolver as cross-widget navigation.
 *
 * Keys and walks. `]` and `[` step through hunks, `}` and `{` through files, `/` goes
 * to the filter and Escape clears it, then leaves it. A step starts in the file the user
 * is in (`FindStep`) and lands at once where its destination is drawn. One that reaches
 * a closed or rendering file opens it and keeps its destination in the Model; the
 * Mount that holds the pressing gesture's intent (`StepHold`, `retainUserIntent`) says
 * whether it still stands once the destination is drawn, and only then does the step
 * land (`Land`). A press on a separator waits on the same hold. Each landing says where it stopped for Leaf's panel (`lf-walk`). */
import {
  Command,
  Component,
  Effect,
  Equivalence,
  Html,
  HtmlCommand,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  Subscription,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  asSearchField,
  focusDestination,
  keptInTab,
  langForPath,
  retainUserIntent,
  scrollIntoView,
  threadSurface,
} from "/runtime/portable-api.js";
import {
  declare,
  defineWidget,
  HoldPresentation,
  Keys,
  Outputs,
  widgetProps,
} from "/runtime/effect-widget.js";
import type { DrawnKeys } from "/runtime/effect-widget.js";
import { Announce, KeepInTab } from "/runtime/widget-services.js";
import {
  actionPress,
  offerAttributes,
  pressAttributes,
  searchFieldMarks,
} from "/runtime/lib/controls.js";
import { keeps, layoutPx } from "/runtime/lib/keeps.js";
import { sizeObserver } from "/runtime/lib/frame-pass.js";
import { ensureSyntaxLanguage } from "/runtime/lib/syntax-tokens.js";
import { describeFailure } from "/runtime/lib/exception.js";
import { reportFailure } from "/runtime/lib/failure.js";
import { closestAcross } from "/runtime/lib/shadow-tree.js";
import { layoutChanged } from "/runtime/lib/widget-events.js";
import {
  applyPatch,
  hydratePartialDiff,
  parseDiffFromFile,
  parsePatchFiles,
} from "/vendor/pierre-parser.esm.js";
import {
  diffDatumKey,
  diffLocationKey,
  findDiffFile,
  findDiffLine,
  readDiffCoordinate,
} from "./diff-coordinates.js";
import type { DiffCoordinate } from "./diff-coordinates.js";
import { overflowFor } from "./overflow.js";
// The search field's `wa-input`, which a plain page has no chrome to define.
import "/vendor/webawesome-chrome.js";
import { markSyntax, pierre } from "/widgets/pierre.js";
import type {
  DiffHunksRenderer as PierreDiffHunksRenderer,
  DiffHunksRendererOptions,
  ExpandedHunksMap,
  ExpansionDirections,
  FileDiffMetadata,
  HunksRenderResult,
  ParseDiffOptions,
  RowSpec,
} from "@pierre/diffs";
import type { View } from "@effect/ui";
import type { CreatePatchOptionsNonabortable } from "diff";
import type {
  DataFileList,
  DataTextDocument,
  DataUnifiedDiff,
} from "../../../browser/types/contract.js";

type ThreadOutlets = NonNullable<Element["threadOutlets"]>;
type OutletTarget = Parameters<ThreadOutlets>[0][number];
type OutletContext = Parameters<ThreadOutlets>[1];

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
/** A file of the source: its parse, with the text its rendering is keyed by, or the
 *  error that refused it. */
type SourceFile =
  | { path: string; file: ParsedFile; fileKey: string; serial: number }
  | { path: string; error: unknown };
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

/** @param {string} patch @param {string} path @param {string} [before] */
function recordFile(patch: string, path: string, before?: string) {
  const [file, extra] = parsedFiles(patch);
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
    return parsedFiles(source).map((file) => keyed(file.name, file));
  return source.files.map(({ path, patch, before }) => {
    try {
      return keyed(path, recordFile(patch, path, before));
    } catch (error) {
      return { path, error };
    }
  });
}

// A file's rendering is keyed by its whole parse, so a revision that leaves a file's
// parse alone keeps its rows. Each parse also takes a serial number, which names the
// render a Subscription runs: a diff parses a source once (`recordsOf`), so a file's
// serial changes only when its source does.
let parseCount = 0;
function keyed(path: string, file: ParsedFile): SourceFile {
  return { path, file, fileKey: JSON.stringify(file), serial: ++parseCount };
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
  return [keyed(name, { ...file, record })];
}

// The records of the source each diff last read, so every draw and update of it reads
// one parse, and its files keep their identity for `h.lazy` while the source stands. A
// comparison is keyed by its current text and the earlier text it was made against.
const parses = new WeakMap<
  object,
  { key: unknown; before: unknown; records: Records }
>();

type SourceProps = {
  readonly value?: DataUnifiedDiff | null | undefined;
  readonly beforeText?: DataTextDocument | null | undefined;
  readonly afterText?: DataTextDocument | null | undefined;
};

/** The source the props hold: two compared texts while both stand, else `value`. */
function sourceOf({ value, beforeText, afterText }: SourceProps) {
  if (beforeText != null && afterText != null)
    return {
      key: afterText,
      before: beforeText,
      source: { before: beforeText, after: afterText },
    };
  return value == null ? null : { key: value, before: undefined, source: value };
}

/** The files of the source the props hold, or null while there is none. */
function recordsOf(props: SourceProps & { readonly host: object }): Records | null {
  const held = sourceOf(props);
  if (!held) return null;
  const hit = parses.get(props.host);
  if (hit && hit.key === held.key && hit.before === held.before) return hit.records;
  let records: Records;
  try {
    records = { files: sourceFiles(held.source) };
  } catch (error) {
    records = {
      error,
      text: typeof held.source === "string" ? held.source : null,
    };
  }
  parses.set(props.host, { key: held.key, before: held.before, records });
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
// `patch_manifest.py` preserves the evidence, and an entry refused here reports when
// its listing appears, even when its textual file stays closed.
// `tests/diff_patch_cases.json` is the table of cases.
function parsedFiles(source: string): ParsedFile[] {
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
  const owners = new Map<string, [ParsedFile, ...ParsedFile[]]>();
  const parsed = files.values();
  for (const section of sections) {
    const next = parsed.next();
    if (next.done) throw alignmentError();
    const file = { ...next.value, record: fileRecord(next.value, section) };
    const owned = owners.get(file.name);
    if (owned) owned.push(file);
    else owners.set(file.name, [file]);
  }
  if (!parsed.next().done) throw alignmentError();
  return [...owners.values()].map((files) =>
    joinChangeRuns(files.length === 1 ? files[0] : replacementFile(files)),
  );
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
// knowable only here, where the parse is still grouped. `diffDatumKey` names only the
// fields that make a comment's coordinate, so a row knowing its hunk changes no anchor.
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

// The first line of each hunk: the places `]` and `[` land, read off the parse, so a
// file not yet drawn has them too.
const heads = new WeakMap<ParsedFile, string[]>();
const hunkHeads = (file: ParsedFile) => {
  let found = heads.get(file);
  if (!found) {
    found = sourceLines(file)
      .filter((line, index, lines) => line.hunk !== lines[index - 1]?.hunk)
      .map((line) => diffDatumKey(line));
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
const fileKey = (path: string) => diffDatumKey({ path, file: true });

// A datum's label is its coordinate's, so a thread on a line of a file not yet drawn
// is named as the drawn line will be.
const datumLabel = (key: string) => {
  const coordinate = readDiffCoordinate(key);
  if (!coordinate || coordinate.source) return null;
  return coordinate.file ? fileLabel(coordinate) : lineLabel(coordinate);
};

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
    if (coordinate.side === "both") {
      if (
        coordinate.oldLine == null ||
        coordinate.newLine == null ||
        coordinate.oldLine < gap.oldStart ||
        coordinate.oldLine > gap.oldEnd ||
        coordinate.newLine - gap.newStart !== coordinate.oldLine - gap.oldStart
      )
        continue;
      offset = coordinate.oldLine - gap.oldStart + 1;
    } else if (coordinate.side === "old") {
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
// Rendering: Pierre's highlighted rows as data
// ---------------------------------------------------------------------------

type Overflow = "wrap" | "scroll";
type Attributes = Readonly<Record<string, string>>;
type LineRow = {
  readonly kind: "line";
  readonly key: string;
  readonly side: Side;
  readonly oldLine: number | null;
  readonly newLine: number | null;
  readonly head: boolean;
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
/** A file's drawn rows, and the parse, reading mode and expansions they were drawn from. */
type Rendering = {
  readonly fileKey: string;
  readonly overflow: Overflow;
  readonly expandedKey: string;
  readonly digits: number;
  readonly rows: readonly Row[];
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

const attributesOf = (element: Element) => {
  const attributes: Record<string, string> = {};
  for (const { name, value } of element.attributes) attributes[name] = value;
  return attributes;
};

type PierreModule = Awaited<ReturnType<typeof pierre>>;
type PreparedFile = {
  readonly overflow: Overflow;
  readonly renderer: PierreDiffHunksRenderer;
  readonly foreground: string;
  readonly renderHTML: PierreModule["renderHTML"];
  readonly digits: number;
};

// Each parsed file's highlighted Pierre renderer, kept beside its parse so expanding
// hidden lines re-slices the cached highlight synchronously without re-tokenizing.
const prepared = new WeakMap<ParsedFile, PreparedFile>();

function lineFromNode(
  node: Element,
  path: string,
): {
  side: Side;
  oldLine: number | null;
  newLine: number | null;
  key: string;
} {
  const lineType = node.getAttribute("data-line-type");
  const lineNum = Number(node.getAttribute("data-line"));
  const altAttr = node.getAttribute("data-alt-line");
  const altNum = altAttr !== null ? Number(altAttr) : null;
  if (lineType === "change-deletion") {
    return {
      side: "old",
      oldLine: lineNum,
      newLine: null,
      key: diffDatumKey({ path, side: "old", oldLine: lineNum }),
    };
  }
  if (lineType === "change-addition") {
    return {
      side: "new",
      oldLine: null,
      newLine: lineNum,
      key: diffDatumKey({ path, side: "new", newLine: lineNum }),
    };
  }
  const oldLine = altNum ?? lineNum;
  return {
    side: "both",
    oldLine,
    newLine: lineNum,
    key: diffDatumKey({ path, side: "both", oldLine, newLine: lineNum }),
  };
}

function extractRendering(
  source: ParsedSource,
  overflow: Overflow,
  expandedMap: ExpandedHunksMap,
  expandedKey: string,
  highlighted: HunksRenderResult,
  foreground: string,
  renderHTML: PierreModule["renderHTML"],
  digits: number,
): Rendering {
  const { file } = source;
  const template = document.createElement("template");
  template.innerHTML = renderHTML(
    (highlighted.columns.unified ?? []).map((row: RowSpec) => row.content),
  );
  const content = template.content;
  content.querySelector("svg[data-icon-sprite]")?.remove();
  for (const chrome of content.querySelectorAll("[data-separator], [data-no-newline]"))
    chrome.classList.add("lf-ui");
  markSyntax(content, foreground);
  const headSet = new Set(hunkHeads(file));
  const gapsByHunk = new Map(fileGaps(file).map((gap) => [gap.hunkIndex, gap]));
  const unifiedHunks = highlighted.hunkData.filter((hunk) => hunk.type === "unified");
  let sepIndex = 0;
  let lineCount = 0;
  let matchedHeads = 0;
  const rows: Row[] = [];
  for (const node of content.children) {
    if (node.matches("[data-line]")) {
      lineCount += 1;
      const line = lineFromNode(node, file.name);
      const head = headSet.has(line.key);
      if (head) matchedHeads += 1;
      // Pierre represents an empty source row with a newline placeholder.
      if (node.textContent === "\n") node.replaceChildren();
      rows.push({
        kind: "line",
        key: line.key,
        side: line.side,
        oldLine: line.oldLine,
        newLine: line.newLine,
        head,
        attrs: attributesOf(node),
        html: node.innerHTML,
      });
      continue;
    }
    if (node.matches("[data-separator]")) {
      const hunk = unifiedHunks[sepIndex++];
      if (hunk?.expandable) {
        const attrs = attributesOf(node);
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
    rows.push({ kind: "chrome", attrs: attributesOf(node), html: node.innerHTML });
  }
  const drawn = content.querySelectorAll("[data-line]").length;
  if (drawn !== lineCount) throw new Error(`Pierre nested a line of ${file.name}`);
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
  return { fileKey: source.fileKey, overflow, expandedKey, digits, rows };
}

function resliceFile(
  source: ParsedSource,
  cached: PreparedFile,
  expanded: FileExpansion,
): Rendering | null {
  const expandedMap = toExpandedMap(source.file, expanded);
  cached.renderer.setExpandedHunksMap(expandedMap);
  const highlighted = cached.renderer.renderDiff();
  if (!highlighted) return null;
  return extractRendering(
    source,
    cached.overflow,
    expandedMap,
    fileExpandedKey(source.file, expanded),
    highlighted,
    cached.foreground,
    cached.renderHTML,
    cached.digits,
  );
}

// Pierre owns parsing, highlighting and word differences. Leaf gives each source line
// one native row, drawn from what Pierre made of it: its attributes and its highlighted
// markup. Prepared only from the dependency's highlighted source: Leaf's own block
// layout needs neither Pierre's parallel-column DOM nor its layout stylesheet and
// resize manager.
async function renderFile(
  source: ParsedSource,
  overflow: Overflow,
  expanded: FileExpansion,
): Promise<Rendering> {
  const { file } = source;
  const cached = prepared.get(file);
  if (cached && cached.overflow === overflow) {
    const resliced = resliceFile(source, cached, expanded);
    if (resliced) return resliced;
  }
  const lang = langForPath(file.name);
  const [{ DiffHunksRenderer, renderHTML }, { themeName, foreground }] =
    await Promise.all([pierre(), ensureSyntaxLanguage(lang)]);
  const renderer = new DiffHunksRenderer({
    ...OPTIONS,
    overflow,
    theme: themeName,
    useTokenTransformer: false,
  });
  const expandedMap = toExpandedMap(file, expanded);
  renderer.setExpandedHunksMap(expandedMap);
  const highlighted = await renderer.asyncRender({ ...file, lang: lang ?? "text" });
  const hunkLargest = sourceLines(file).reduce(
    (max, line) => Math.max(max, line.oldLine ?? 0, line.newLine ?? 0),
    0,
  );
  const largest = file.isPartial
    ? hunkLargest
    : Math.max(file.deletionLines.length, file.additionLines.length, hunkLargest);
  const digits = String(largest).length;
  prepared.set(file, { overflow, renderer, foreground, renderHTML, digits });
  return extractRendering(
    source,
    overflow,
    expandedMap,
    fileExpandedKey(file, expanded),
    highlighted,
    foreground,
    renderHTML,
    digits,
  );
}

// ---------------------------------------------------------------------------
// The component's data
// ---------------------------------------------------------------------------

const ElementNode = Schema.instanceOf(HTMLElement);
const Data = <T>(guard: (value: unknown) => value is T) => Schema.declare(guard);
const isObject = (value: unknown): value is object =>
  typeof value === "object" && value !== null;
const UnifiedDiff = Data(
  (value): value is DataUnifiedDiff => typeof value === "string" || isObject(value),
);
const TextDocument = Data(
  (value): value is DataTextDocument => typeof value === "string" || isObject(value),
);
const RenderingSchema = Data((value): value is Rendering => isObject(value));
const Note = Schema.Struct({
  node: ElementNode,
  file: Schema.NullOr(Schema.String),
  side: Schema.NullOr(Schema.String),
  at: Schema.String,
});
type Note = typeof Note.Type;

const DiffProps = Schema.Struct({
  ...widgetProps,
  host: ElementNode,
  // Why the markup can't be drawn, which the root shows in place of the files.
  refusal: Schema.NullOr(Schema.String),
  singleFile: Schema.Boolean,
  collapsed: Schema.Boolean,
  overflow: Schema.NullOr(Schema.Literals(["wrap", "scroll"])),
  pinned: Schema.Boolean,
  commentable: Schema.Boolean,
  notes: Schema.Array(Note),
  value: Schema.optional(Schema.NullOr(UnifiedDiff)),
  beforeText: Schema.optional(Schema.NullOr(TextDocument)),
  afterText: Schema.optional(Schema.NullOr(TextDocument)),
  // The filter's words, folds and expanded gaps this tab kept, which the first draw
  // starts from.
  savedQuery: Schema.NullOr(Schema.String),
  savedFolds: Schema.NullOr(Schema.String),
  savedExpanded: Schema.NullOr(Schema.String),
});
type DiffProps = typeof DiffProps.Type;

// How the user looks at the diff in this tab — the filter's words, the folds they made
// and the hidden-line gaps they expanded — is kept in the tab (`KeepInTab`,
// module-state.md, "State only this tab keeps"), so a diff that mounts again, as one in
// a thread view the user closes and opens again does, comes back as they left it.
const keepQuery = (query: string) =>
  KeepInTab.make({ name: "filter", value: query || null });
const keepFolds = (folds: Readonly<Record<string, boolean>>) =>
  KeepInTab.make({ name: "folds", value: JSON.stringify(folds) });
const keepExpanded = (expanded: Readonly<Record<string, FileExpansion>>) =>
  KeepInTab.make({
    name: "expanded",
    value: Object.keys(expanded).length ? JSON.stringify(expanded) : null,
  });
function savedFolds(text: string | null): Record<string, boolean> {
  try {
    const saved: unknown = JSON.parse(text ?? "{}");
    return isObject(saved)
      ? Object.fromEntries(
          Object.entries(saved).filter(([, open]) => typeof open === "boolean"),
        )
      : {};
  } catch {
    return {};
  }
}
const LineRangeSchema = Schema.Struct({
  start: Schema.Number,
  end: Schema.Number,
});
const ExpandedRecord = Schema.Record(Schema.String, Schema.Array(LineRangeSchema));
const decodeExpanded = Schema.decodeUnknownOption(ExpandedRecord);
const ExpansionDirection = Schema.Literals(["up", "down", "both"]);

function savedExpanded(text: string | null): Record<string, readonly LineRange[]> {
  let raw: unknown;
  try {
    raw = JSON.parse(text ?? "{}");
  } catch {
    return {};
  }
  const decoded = Option.getOrNull(decodeExpanded(raw));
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
// the user or a datum reveal opened; `active` the file `view="file"` shows; `rendered`
// and `refused` what Pierre made of each file's parse; `outlets` the datums whose
// thread outlets the view draws, and `seats` how many asks for them the update has
// heard; `step` a step awaiting its destination, and `pressed` a separator press
// awaiting the rows it showed, numbered from one count (`steps`); `arrived` whether the
// files have stood drawn, after which the authored slot never returns.
const DiffModel = Schema.Struct({
  query: Schema.String,
  hold: Schema.String,
  active: Schema.NullOr(Schema.String),
  folds: Schema.Record(Schema.String, Schema.Boolean),
  /** The folds this tab kept as the diff mounted, which each file arrives with. */
  arrival: Schema.Record(Schema.String, Schema.Boolean),
  expanded: ExpandedRecord,
  rendered: Schema.Record(Schema.String, RenderingSchema),
  refused: Schema.Record(
    Schema.String,
    Schema.Struct({ fileKey: Schema.String, message: Schema.String }),
  ),
  outlets: Schema.Array(Schema.String),
  seats: Schema.Number,
  step: Schema.NullOr(Step),
  steps: Schema.Number,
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
  FoldedAll: { paths: Schema.Array(Schema.String), open: Schema.Boolean },
  ToggledFile: { path: Schema.String, open: Schema.Boolean },
  RevealedFile: { path: Schema.String },
  PressedExpand: {
    path: Schema.String,
    gapKey: Schema.String,
    direction: ExpansionDirection,
    start: Schema.Number,
    end: Schema.Number,
  },
  ExpandedForLine: {
    path: Schema.String,
    start: Schema.Number,
    end: Schema.Number,
  },
  RenderedFile: { path: Schema.String, rendering: RenderingSchema },
  FailedRenderFile: {
    path: Schema.String,
    fileKey: Schema.String,
    message: Schema.String,
  },
  PressedLineComment: { path: Schema.String, key: Schema.String },
  PressedFileComment: { path: Schema.String },
  RequestedSeats: { keys: Schema.Array(Schema.String) },
  CommittedSeats: { keys: Schema.Array(Schema.String) },
  PressedStep: { unit: Unit, back: Schema.Boolean },
  FoundStep: { unit: Unit, path: Schema.String, key: Schema.String },
  CheckedStep: { id: Schema.Number, stands: Schema.Boolean },
  Landed: { words: Schema.String },
  DrewFiles: {},
});
type DiffMessage = typeof DiffMessage.Type;
type H = Html.H<DiffMessage>;

// ---------------------------------------------------------------------------
// What the props and the Model say about each file
// ---------------------------------------------------------------------------

type Entry = {
  readonly path: string;
  readonly index: number;
  readonly source: SourceFile;
  readonly record: FileSummary;
  /** Whether the file draws a disclosure of text, rather than a metadata row. */
  readonly textual: boolean;
  /** Why the file can't be drawn, which the view shows in place of its lines. */
  readonly error: string | null;
  /** The failure Leaf hears of, which stands whether or not the view shows it yet. */
  readonly failure: string | null;
  /** Whether the file keeps its last rows for the threads Leaf still seats there. */
  readonly kept: boolean;
  readonly overflow: Overflow;
  /** Hidden-line regions expanded for this file (user clicks, reveals, and notes). */
  readonly expanded: FileExpansion;
  readonly expandedKey: string;
  /** Whether the view writes `open` as the file arrives. */
  readonly openAtFirst: boolean;
  readonly open: boolean;
  readonly filtered: boolean;
  /** The rows the view draws for the file. */
  readonly rendering: Rendering | null;
  /** Whether `rendering` is of the file's current parse. */
  readonly current: boolean;
  readonly wanted: boolean;
};

type Derived = {
  readonly records: Records | null;
  readonly entries: readonly Entry[];
  /** Files the source no longer holds, drawn as they last stood while Leaf still
   *  seats threads in them. */
  readonly leaving: readonly Entry[];
  readonly shown: readonly Entry[];
  readonly active: string | null;
  readonly tools: boolean;
  /** Whether every file the user wants drawn is drawn from its current parse. */
  readonly settled: boolean;
};

const needleOf = (query: string) => query.trim().toLocaleLowerCase();

const noteCoordinate = ({ file, side, at }: Note) =>
  file !== null && side !== null
    ? readDiffCoordinate(diffLocationKey(file, side, Number(at)))
    : null;

/** Hidden-line expansions implied by authored `<lf-diff-note>` children targeting lines
 *  of an expandable file outside its initial hunks. */
function noteExpansions(
  notes: readonly Note[],
  files: readonly { path: string; file: ParsedFile; record: FileRecord }[],
): Map<string, FileExpansion> {
  const map = new Map<string, LineRange[]>();
  for (const note of notes) {
    const coordinate = noteCoordinate(note);
    const owner = findDiffFile(files, coordinate);
    if (!owner) continue;
    const found = expansionForLine(owner.file, coordinate);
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

function derive(props: DiffProps, model: DiffModel): Derived {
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
  const fromNotes = noteExpansions(props.notes, parsedEntries);
  // The paths of the threads the view seats, by the datum each outlet is for.
  const seated = Map.groupBy(
    model.outlets,
    (key) => readDiffCoordinate(key)?.path ?? "",
  );
  const entries = files.map((source, index): Entry => {
    const { path } = source;
    const parsed = "file" in source ? source : null;
    const record: FileSummary = parsed ? parsed.file.record : { path };
    const overflow = overflowFor(path, props.overflow);
    const expanded = mergeRanges(model.expanded[path], fromNotes.get(path));
    const expKey = fileExpandedKey(parsed?.file ?? null, expanded);
    const failure = model.refused[path];
    const refused =
      parsed && failure && failure.fileKey === parsed.fileKey ? failure.message : null;
    const error = parsed
      ? refused
      : describeFailure("error" in source ? source.error : null);
    const textual = !parsed || parsed.file.record.hunkCount > 0 || error !== null;
    // In file view every file arrives open, and the one the view shows is the one
    // drawn, so switching files writes no fold.
    const openAtFirst =
      error !== null || props.singleFile || (model.arrival[path] ?? !props.collapsed);
    const open = error !== null || (model.folds[path] ?? openAtFirst);
    // The rows Pierre drew for the file, of this parse or an earlier one, which a file
    // refused or turned to metadata keeps for the threads seated in them.
    const drawn = model.rendered[path] ?? null;
    const current =
      drawn !== null &&
      drawn.fileKey === parsed?.fileKey &&
      drawn.overflow === overflow &&
      drawn.expandedKey === expKey;
    const filtered = props.singleFile
      ? path !== active
      : Boolean(
          needle &&
          ![path, record.previousPath ?? ""]
            .join("\n")
            .toLocaleLowerCase()
            .includes(needle),
        );
    const wanted =
      parsed !== null &&
      parsed.file.record.hunkCount > 0 &&
      error === null &&
      (props.singleFile ? path === active : open);
    // A revision that takes away the rows a line's thread stands under, as a file
    // turned to metadata or refused does, leaves those rows drawn until Leaf's
    // placement has taken the thread and the user's box out of them.
    const kept =
      drawn !== null &&
      (!textual || error !== null) &&
      (seated.get(path) ?? []).some((key) => readDiffCoordinate(key)?.file !== true);
    return {
      path,
      index,
      source,
      record,
      textual: textual || kept,
      error: kept ? null : error,
      failure: error,
      kept,
      overflow,
      expanded,
      expandedKey: expKey,
      openAtFirst,
      open,
      filtered,
      // An earlier parse's rows stand only in an open file the reader can see, or
      // for the threads a file keeps them for.
      rendering: current || kept || (open && !filtered) ? drawn : null,
      current,
      wanted,
    };
  });
  // A file the source no longer holds stands as it last drew until Leaf's placement
  // has taken the threads it seated there, and the user's box, out of it.
  const held = new Set(files.map(({ path }) => path));
  const leaving = [...seated.keys()]
    .filter((path) => path !== "" && !held.has(path))
    .map((path): Entry => ({
      path,
      index: -1,
      source: { path, error: null },
      record: { path },
      textual: true,
      error: null,
      failure: null,
      kept: true,
      overflow: overflowFor(path, props.overflow),
      expanded: EMPTY_EXPANSION,
      expandedKey: "",
      openAtFirst: true,
      open: true,
      filtered: false,
      rendering: model.rendered[path] ?? null,
      current: false,
      wanted: false,
    }));
  return {
    records,
    entries,
    leaving,
    shown: entries.filter((entry) => !entry.filtered),
    active,
    tools: !props.singleFile && entries.length > 1,
    settled: entries.every((entry) => !entry.wanted || entry.current),
  };
}

// The files a hunk or file walk crosses: the shown ones, or every file in file view.
const walked = (props: DiffProps, derived: Derived) =>
  props.singleFile ? derived.entries : derived.shown;

// Where a note stands: after its line, at its file's foot, or at the diff's foot, and
// the address it lost where its line or file is absent.
type NotePlace = {
  readonly slot: string;
  readonly path: string | null;
  readonly after: string | null;
  readonly unmatched: string | null;
};
function placeNotes(notes: readonly Note[], entries: readonly Entry[]): NotePlace[] {
  return notes.map((note, index) => {
    const { file, side, at } = note;
    const slot = `lf-diff-note-${index}`;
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
      slot,
      path: entry?.textual ? entry.path : null,
      after: line?.key ?? null,
      unmatched: unmatched ? `${file} · ${side} ${at} — line unavailable` : null,
    };
  });
}

// ---------------------------------------------------------------------------
// Refs, and the acts on the drawn nodes
// ---------------------------------------------------------------------------

const BodyRef = Html.ref("Diff.body", "div");
const SearchRef = Html.ref("Diff.search", "wa-input");
const SearchField = Html.customElement({ tag: "wa-input" });

const SEARCH = searchFieldMarks("lf-diff-tools lf-diff-search", {
  name: "diff-search",
  label: "Filter diff files",
  placeholder: "Filter files…",
});

const noop = () => Component.noop;

// The file node's header: its disclosure's summary, or its metadata row.
const headerOf = (file: Element) =>
  file.querySelector<HTMLElement>(
    ":scope > .lf-diff-fold > .lf-diff-head, :scope > .lf-diff-metadata",
  );
const headsIn = (file: Element) => [
  ...file.querySelectorAll<HTMLElement>("[data-lf-hunk-head]"),
];

// With nothing focused inside the shadow tree — the host itself is focused, which is
// where an in-page link to the diff's id lands — every hunk counts as beyond, in either
// direction, so a backward walk lands on the last hunk.
const beyond = (node: Node, here: Node | null, back: boolean) =>
  !here ||
  Boolean(
    here.compareDocumentPosition(node) &
    (back ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING),
  );

// Where a step landed, said for Leaf's panel on the stop it landed on (`lf-walk`,
// module-input.md, "Walks"): each is a list on screen, which its first and last stops
// bound. Returns the place a listener hears, "Hunk 2 of 5". A step with nowhere
// further to go says the stop the user is still on, and none where they stand on no
// stop of the list.
function sayStep(noun: string, stops: readonly Element[], stop: Element | null) {
  const position = stop ? stops.indexOf(stop) + 1 : 0;
  if (!stop || !position) return null;
  const total = stops.length;
  stop.dispatchEvent(
    new CustomEvent("lf-walk", {
      bubbles: true,
      composed: true,
      detail: { noun, position, total, list: [stops[0], stops.at(-1)] },
    }),
  );
  return `${noun} ${position} of ${total}`;
}

// Arrival: scrolled to the band the document declares landable, which the pinned
// header's own room has been added to, and then the focus without the browser
// scrolling a second time. A row is not a tab stop — a patch is thousands of them — so
// focus lends it one for the landing. The landing moves only vertically, including
// through the shadow host, so neither the file nor a region around it loses its
// sideways place. A file step aligns the file's box rather than its header: a header
// pinned at the window's top is already where it is going.
function land(box: Element, node: Element) {
  scrollIntoView(box, { block: "start", behavior: "smooth", sideways: false });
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
    return `${sayStep("Hunk", stops, head)}: ${path}`;
  }
  land(file, headerOf(file) ?? file);
  return `${sayStep("File", filesIn(body, every), file)}: ${path}`;
}

/** Where `]`, `[`, `}` or `{` goes from where the user is: landed at once where the
 *  destination is drawn, and otherwise named for the update to wait on. A closed file
 *  the step reaches opens here. */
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
      const root = body.getRootNode();
      const here =
        root instanceof ShadowRoot || root instanceof Document
          ? root.activeElement
          : null;
      const nodes = filesIn(body, true);
      const nodeOf = (path: string) =>
        nodes.find((node) => node.dataset.lfPath === path) ?? null;
      const order = back ? [...files].reverse() : files;
      const at = here
        ? order.findIndex(({ path }) => nodeOf(path)?.contains(here))
        : -1;
      const landed = (words: string | null) =>
        words === null ? Component.noop : DiffMessage.Landed({ words });
      if (unit === "file") {
        // The whole file is the unit, so a step out of one starts past it, and a user
        // in the tools row, which belongs to no file, steps to the first or the last.
        const next = order[at + 1];
        if (!next) {
          const around = here ? nodes.find((node) => node.contains(here)) : null;
          sayStep("File", filesIn(body, every), around ?? null);
          return Component.noop;
        }
        return next.drawn
          ? landed(landOn(body, "file", next.path, "", every))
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
          return landed(landOn(body, "hunk", file.path, head.dataset.lfDatum, every));
        }
        const fold = node.querySelector<HTMLDetailsElement>(":scope > .lf-diff-fold");
        if (fold && !fold.open) fold.open = true;
        const key = back ? file.last : file.first;
        if (key) return DiffMessage.FoundStep({ unit, path: file.path, key });
      }
      const around = here ? nodes.find((node) => node.contains(here)) : null;
      sayStep("Hunk", around ? headsIn(around) : [], here);
      return Component.noop;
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
      return words ? DiffMessage.Landed({ words }) : Component.noop;
    }),
);

/** Open every file the filter shows, or close them once every one is open, so the
 *  press does what its face says, and say the fold it made. */
export const FoldAll = Command.make(
  "FoldDiffFiles",
  { args: { paths: Schema.Array(Schema.String) } },
  ({ paths }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const body = Option.getOrNull(yield* refs.lookup(BodyRef));
      // One pass over the entries, rather than one for each path.
      const files = new Map(
        (body ? filesIn(body, true) : []).map((file) => [file.dataset.lfPath, file]),
      );
      const folds = paths.flatMap((path) => {
        const fold = files
          .get(path)
          ?.querySelector<HTMLDetailsElement>(":scope > details.lf-diff-fold");
        return fold ? [fold] : [];
      });
      const open = folds.some((fold) => !fold.open);
      for (const fold of folds) if (fold.open !== open) fold.open = open;
      return DiffMessage.FoldedAll({ paths, open });
    }),
);

/** Open the comment box on a file's header, or on the line `key` names. */
export const OpenComment = Command.make(
  "OpenDiffComment",
  {
    args: { host: ElementNode, path: Schema.String, key: Schema.NullOr(Schema.String) },
  },
  ({ host, path, key }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const file = fileIn(Option.getOrNull(yield* refs.lookup(BodyRef)), path);
      const node = !file
        ? null
        : key === null
          ? headerOf(file)
          : file.querySelector(
              `[data-lf-hunk-row] > [data-lf-datum="${CSS.escape(key)}"]`,
            );
      if (node) threadSurface(host).open?.(node);
      return Component.noop;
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
  { args: { host: ElementNode, toSearch: Schema.Boolean } },
  ({ host, toSearch }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const search = toSearch ? Option.getOrNull(yield* refs.lookup(SearchRef)) : null;
      focusDestination(search ?? host, "return");
      return Component.noop;
    }),
);

// ---------------------------------------------------------------------------
// Mounts: what the view's nodes hear and what Leaf reads off the element
// ---------------------------------------------------------------------------

// Effect UI hands a Mount a later draw's args while it is still patching the nodes, so
// what reads the drawn nodes waits for that draw to commit, as `Keys` does: `Connect`
// answers Leaf with the outlets a draw holds and says `lf-layout` for the folds it
// changed, and `Present` tells the page what a draw shows.
const afterCommit = Effect.callback<void>((resume) => {
  queueMicrotask(() => resume(Effect.void));
});

type Step = { readonly id: number; readonly ready: boolean };

// The gesture behind a step waiting on its destination, captured as the step arrives
// and asked once the destination is drawn, or gone, so the step lands only while that
// gesture still stands. The view issues it while the step waits, on a node of its own
// that stands whether or not the destination does, so a revision that takes the
// destination away ends the step rather than leaving it to land when the file returns.
const StepHold = Mount.makeStream(
  "HoldDiffStep",
  { args: { id: Schema.Number, ready: Schema.Boolean } },
  (_node: HTMLElement, _args, changes) =>
    Stream.callback<DiffMessage>((queue) =>
      Stream.runForEach(
        changes,
        (() => {
          let intent: ReturnType<typeof retainUserIntent> | null = null;
          let intentFor: number | null = null;
          return ({ id, ready }: Step) =>
            Effect.sync(() => {
              if (id !== intentFor) {
                intentFor = id;
                intent = retainUserIntent();
              }
              if (!ready || !intent) return;
              const stands = intent();
              intent = null;
              Queue.offerUnsafe(queue, DiffMessage.CheckedStep({ id, stands }));
            });
        })(),
      ),
    ),
);

const ParsedFileRef = Schema.NullOr(
  Data((value): value is ParsedFile => isObject(value)).pipe(
    Schema.overrideToEquivalence(Equivalence.strictEqual),
  ),
);

/** Each file the element's declarations read, as the view drew it. */
const ConnectFile = Schema.Struct({
  path: Schema.String,
  // What a datum key names the file by (`findDiffFile`).
  record: Schema.Struct({
    path: Schema.String,
    previousPath: Schema.optional(Schema.String),
    operation: Schema.optional(Schema.String),
  }),
  parsed: ParsedFileRef,
  textual: Schema.Boolean,
  filtered: Schema.Boolean,
  loaded: Schema.Boolean,
  open: Schema.Boolean,
  expanded: Schema.String,
});
type ConnectFile = typeof ConnectFile.Type;

// What Leaf reads off the element for as long as it stands: the thread outlets, with
// Leaf's calls for them waiting on a draw, the datums a key names and their reveal,
// with the reveals waiting on a file's rows, each file's fold and find-in-page reveal
// heard, and `lf-layout` as the shown files or the folds change.
const Connect = Mount.makeStream(
  "ConnectDiff",
  {
    args: {
      host: ElementNode,
      files: Schema.Array(ConnectFile),
      outlets: Schema.Array(Schema.String),
      seats: Schema.Number,
    },
  },
  (body: HTMLDivElement, args, changes) =>
    Stream.callback<DiffMessage>((queue) =>
      Effect.gen(function* () {
        const send = (message: DiffMessage) => Queue.offerUnsafe(queue, message);
        const { host } = args;
        let current = args;
        const fileOf = (key: string) => {
          const coordinate = readDiffCoordinate(key);
          const entry = findDiffFile(current.files, coordinate);
          return coordinate && entry ? { coordinate, entry } : null;
        };
        const fileNode = (path: string) => fileIn(body, path);
        const lineNode = (path: string, coordinate: DiffCoordinate) => {
          const rows = [
            ...(fileNode(path)?.querySelectorAll<HTMLElement>(
              "[data-lf-hunk-row] > [data-lf-datum]",
            ) ?? []),
          ];
          const line = findDiffLine(
            rows.map((node) => {
              const {
                side = "",
                oldLine,
                newLine,
              } = readDiffCoordinate(node.dataset.lfDatum ?? "") ?? {};
              return { node, side, oldLine, newLine };
            }),
            coordinate,
          );
          return line?.node ?? null;
        };
        const dataDatum = (key: string, { outdated = false } = {}) => {
          const found = fileOf(key);
          if (!found) return null;
          const { coordinate, entry } = found;
          const node = fileNode(entry.path);
          if (coordinate.file) return node && headerOf(node);
          if (outdated || !entry.loaded || entry.filtered) return node;
          const line = lineNode(entry.path, coordinate);
          if (line) return line;
          return expansionForLine(entry.parsed, coordinate) ? node : null;
        };

        // Leaf's asks for outlets, each answered once the draw holding its outlets
        // commits, or with nulls as the Mount leaves.
        let asked = args.seats;
        const waiting: {
          seats: number;
          keys: readonly (string | null)[];
          resolve: (outlets: (HTMLElement | null)[]) => void;
        }[] = [];
        // The outlets drawn for `keys`, indexed by datum in one pass.
        const outletsFor = (keys: readonly (string | null)[]) => {
          const drawn = new Map(
            [...body.querySelectorAll<HTMLElement>("[data-lf-thread-datum]")].map(
              (outlet) => [outlet.dataset.lfThreadDatum, outlet],
            ),
          );
          return keys.map((key) => (key === null ? null : (drawn.get(key) ?? null)));
        };
        const seatOf = ({ anchor, placement }: OutletTarget) => {
          // A thread about the diff as a whole names no datum, and stays in the margin.
          const datum = anchor.datum;
          const found = datum ? fileOf(datum) : null;
          if (!datum || !found || found.entry.filtered) return null;
          const element = placement.datumElement;
          if (found.coordinate.file)
            return element && element === headerOf(fileNode(found.entry.path) ?? body)
              ? datum
              : null;
          const fold = element?.closest("details");
          return found.entry.loaded &&
            element?.getAttribute("data-lf-datum") === datum &&
            fold?.open &&
            body.contains(element)
            ? datum
            : null;
        };
        // A placement that seats what the outlets drawn hold, and commits what they
        // hold, draws nothing.
        const holds = (keys: readonly string[]) =>
          keys.every((key) => current.outlets.includes(key));
        const threadOutlets = (
          targets: readonly OutletTarget[],
          { collection, onCommit }: OutletContext,
        ) => {
          // Threads on lines inside collapsed gaps have placement.status !== "exact", so
          // Leaf withholds them from `targets` until their row exists. Scan only
          // unresolved threads for this diff not already in `targets`, and expand any
          // open hydrated file's gap that hides one (walking hunks, not the DOM).
          const exact = new Set(
            targets.flatMap(({ thread }) => (thread ? [thread.id] : [])),
          );
          for (const thread of collection?.threads ?? []) {
            if (
              thread.resolved ||
              thread.anchor?.section !== host.id ||
              exact.has(thread.id)
            )
              continue;
            const datum = thread.anchor.datum;
            const found = datum ? fileOf(datum) : null;
            if (
              !found ||
              found.coordinate.file ||
              found.entry.filtered ||
              !found.entry.loaded ||
              !found.entry.open
            )
              continue;
            const hidden = expansionForLine(found.entry.parsed, found.coordinate);
            if (hidden)
              send(
                DiffMessage.ExpandedForLine({
                  path: found.entry.path,
                  start: hidden.start,
                  end: hidden.end,
                }),
              );
          }
          const keys = targets.map(seatOf);
          const seated = [
            ...new Set(keys.filter((key): key is string => key !== null)),
          ];
          onCommit(() => {
            if (seated.length !== current.outlets.length || !holds(seated))
              send(DiffMessage.CommittedSeats({ keys: seated }));
          });
          if (holds(seated)) return outletsFor(keys);
          asked += 1;
          const seats = asked;
          send(DiffMessage.RequestedSeats({ keys: seated }));
          return new Promise<(HTMLElement | null)[]>((resolve) =>
            waiting.push({ seats, keys, resolve }),
          );
        };
        // A reveal Leaf asks for: the file selected or the filter cleared, the file
        // opened, any collapsed gap hiding the line expanded, and, where its lines are
        // yet to be drawn, a promise of them.
        const revealing: {
          path: string;
          coordinate: DiffCoordinate | null;
          done: () => void;
        }[] = [];
        const revealDatum = (key: string) => {
          const found = fileOf(key);
          if (!found) return null;
          const { coordinate, entry } = found;
          const fold = fileNode(entry.path)?.querySelector<HTMLDetailsElement>(
            ":scope > .lf-diff-fold",
          );
          // Leaf can ask again for a part it has shown, so each step does nothing once
          // done.
          if (entry.filtered) send(DiffMessage.RevealedFile({ path: entry.path }));
          if (fold && !fold.open) fold.open = true;
          const hidden =
            !coordinate.file && !lineNode(entry.path, coordinate)
              ? expansionForLine(entry.parsed, coordinate)
              : null;
          if (hidden)
            send(
              DiffMessage.ExpandedForLine({
                path: entry.path,
                start: hidden.start,
                end: hidden.end,
              }),
            );
          if (!entry.textual || (entry.loaded && !entry.filtered && !hidden))
            return null;
          return new Promise<void>((done) =>
            revealing.push({
              path: entry.path,
              coordinate: hidden ? coordinate : null,
              done,
            }),
          );
        };
        declare(body, {
          threadOutlets,
          lfDataDatum: dataDatum,
          lfElementsFor: (key: string) => {
            const found = fileOf(key);
            const node = found?.coordinate.file
              ? fileNode(found.entry.path)
              : dataDatum(key);
            return node ? [node] : [];
          },
          lfDatumLabel: datumLabel,
          lfRevealDatum: revealDatum,
        });

        const toggled = (event: Event) => {
          const fold = event.target;
          if (!(fold instanceof HTMLDetailsElement) || !fold.matches(".lf-diff-fold"))
            return;
          const path = fold.parentElement?.dataset.lfPath;
          if (path === undefined) return;
          send(DiffMessage.ToggledFile({ path, open: fold.open }));
        };
        const matched = (event: Event) => {
          const file =
            event.target instanceof Element
              ? event.target.closest(".lf-diff-file")
              : null;
          const path = file instanceof HTMLElement ? file.dataset.lfPath : undefined;
          if (path !== undefined) send(DiffMessage.RevealedFile({ path }));
        };
        body.addEventListener("toggle", toggled, true);
        body.addEventListener("beforematch", matched);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            body.removeEventListener("toggle", toggled, true);
            body.removeEventListener("beforematch", matched);
            for (const { keys, resolve } of waiting.splice(0))
              resolve(keys.map(() => null));
            for (const { done } of revealing.splice(0)) done();
          }),
        );

        yield* Stream.runForEach(Stream.drop(changes, 1), (next) =>
          Effect.andThen(
            afterCommit,
            Effect.sync(() => {
              const was = current;
              current = next;
              for (const ask of waiting.filter(({ seats }) => seats <= next.seats)) {
                waiting.splice(waiting.indexOf(ask), 1);
                ask.resolve(outletsFor(ask.keys));
              }
              const settled = ({
                path,
                coordinate,
              }: {
                path: string;
                coordinate: DiffCoordinate | null;
              }) => {
                const file = next.files.find((file) => file.path === path);
                if (!file || !file.textual) return true;
                if (!file.loaded || file.filtered) return false;
                if (!coordinate) return true;
                return (
                  Boolean(lineNode(path, coordinate)) ||
                  !expansionForLine(file.parsed, coordinate)
                );
              };
              for (const reveal of revealing.filter(settled)) {
                revealing.splice(revealing.indexOf(reveal), 1);
                reveal.done();
              }
              // The files shown, whether each seats threads on its lines, and their
              // expanded gaps: a file closed or still loading its rows seats none, nor
              // does a collapsed gap, so Leaf asks for the seats again once a file both
              // stands open and holds its rows. A file opening ahead of its rows changes
              // no seat, so Expand all, which folds every file in one draw and loads
              // their rows in another, asks once.
              const seating = (files: readonly ConnectFile[]) =>
                files
                  .filter((file) => !file.filtered)
                  .map(
                    (file) =>
                      `${file.path}\t${file.open && file.loaded}\t${file.expanded}`,
                  )
                  .join("\n");
              if (seating(was.files) !== seating(next.files)) layoutChanged(host);
            }),
          ),
        );
      }),
    ),
);

// The search field: Leaf's search field (`asSearchField`), whose words reach the
// Model as the user types, with the height the files keep while a query applies: the
// height the body reached on screen, down to the window's foot, so what follows the
// diff in view stays put, and near the page's end the scroll cannot clamp the field out
// from under the caret. The box holds its Expand all control, which counts as in the
// box for Escape.
const Search = Mount.makeStream(
  "SearchDiffFiles",
  {},
  (field: HTMLElementTagNameMap["wa-input"]) =>
    Stream.callback<DiffMessage>((queue) =>
      Effect.gen(function* () {
        // The field keeps the words the view drew in it, as a filter this tab kept.
        asSearchField(field, {
          ...SEARCH,
          properties: { ...SEARCH.properties, value: field.value ?? "" },
        });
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

// While a file's row cuts its path short, the row's preview is the whole path, which a
// resting pointer, the keyboard and a held press read (`lfPreview`,
// module-previews.md). A path the row shows whole previews nothing, since it would
// repeat it. Whether the row cuts the path changes only with the width of a part of
// it, the folders or the name (at a new window width, face or press beside it), so each
// part's size is watched rather than polled. A part is cut where its words run past its
// box, measured by a Range to the layout unit: `scrollWidth` rounds to whole pixels,
// and the ellipsis is drawn for a fraction of one. A folder region too small for this
// font's ellipsis is left blank: the browser otherwise paints a glyph sliver. Its CSS
// measurement box supplies the native width. Opacity elides only paint, leaving flex
// allocation and the full path for accessibility and the preview intact. One observer
// watches every file's row, so a delivery reads every row it names before writing any.
const runsPast = (part: Element) => {
  const words = new Range();
  words.selectNodeContents(part);
  return words.getBoundingClientRect().width > part.getBoundingClientRect().width;
};
const PARTS = ".lf-diff-dir, .lf-diff-base";
const pathSizes = sizeObserver((entries: readonly ResizeObserverEntry[]) => {
  const rows = new Set(
    entries.flatMap(({ target }) => {
      const row = target.closest(".lf-diff-head");
      return row ? [row] : [];
    }),
  );
  const readings = [...rows].map((row) => {
    const parts = [...row.querySelectorAll(PARTS)];
    return {
      row,
      cut: parts.some(runsPast),
      folders: parts
        .filter((part) => part.matches(".lf-diff-dir"))
        .map((part) => ({
          part,
          hidden:
            Number.parseFloat(getComputedStyle(part, "::before").width) >
            part.getBoundingClientRect().width,
        })),
    };
  });
  for (const { row, cut, folders } of readings) {
    row.toggleAttribute("data-lf-cut", cut);
    for (const { part, hidden } of folders)
      part.toggleAttribute("data-lf-folder-hidden", hidden);
  }
});
function cutPath(this: Element) {
  if (!this.hasAttribute("data-lf-cut")) return null;
  return { name: this.querySelector(".lf-diff-path")?.textContent ?? "" };
}
// A path is keyed by its names (`filePath`), so one that changes is a new node, and
// the Mount on it watches the parts it was drawn with.
const WatchPath = Mount.make("WatchDiffPath", {}, (path: HTMLElement) => {
  const watched = [...path.querySelectorAll(PARTS)];
  for (const part of watched) pathSizes.observe(part);
  return Effect.never.pipe(
    Effect.ensuring(
      Effect.sync(() => {
        for (const part of watched) pathSizes.unobserve(part);
      }),
    ),
  );
});

/** A failure the root reports, once each time it arrives. */
const Failure = Schema.Struct({ key: Schema.String, message: Schema.String });
/** A value compared as itself: a source by its identity, a text by its words. */
const Itself = Schema.Unknown.pipe(
  Schema.overrideToEquivalence(Equivalence.strictEqual),
);
// What Leaf hears of a drawing it can't read itself, once the draw has committed: each
// authored note named for the slot it shows in, or its lost address; each new failure
// as the element's `error`; whether a refusal of the whole diff stands in the root,
// as `data-lf-failed`, since page layout can't see that box and keeps a failed
// widget to the prose's measure; and the value the datums were drawn from (`drawn`,
// module-state.md, "Marking drawn data"), said only once every wanted file is drawn
// from its current parse (`marked`), so Leaf stamps the marks with the value they show.
// It says the files stand drawn as it starts, which keeps the authored slot from
// returning.
const Present = Mount.makeStream(
  "PresentDiff",
  {
    args: {
      host: ElementNode,
      notes: Schema.Array(Note),
      places: Schema.Array(
        Schema.Struct({ slot: Schema.String, unmatched: Schema.NullOr(Schema.String) }),
      ),
      failures: Schema.Array(Failure),
      marked: Schema.NullOr(Schema.String),
      value: Itself,
      compared: Schema.Boolean,
      rendered: Schema.Boolean,
      refused: Schema.Boolean,
    },
  },
  (_foot: HTMLDivElement, args, changes) =>
    Stream.callback<DiffMessage>((queue) =>
      Effect.gen(function* () {
        const { host } = args;
        // Each note's own `slot`, put back as the root leaves.
        const own = new Map<Element, string | null>();
        let previous: typeof args | null = null;
        const show = (next: typeof args) => {
          for (const [index, { node }] of next.notes.entries()) {
            if (!own.has(node)) own.set(node, node.getAttribute("slot"));
            const place = next.places[index];
            keeps(node, "slot", place?.slot ?? null);
            keeps(node, "data-lf-unmatched", place?.unmatched ?? null);
          }
          host.classList.toggle("lf-rendered", next.rendered);
          keeps(host, "data-lf-failed", next.refused ? "" : null);
          const reported = new Set(previous?.failures.map(({ key }) => key));
          for (const { key, message } of next.failures)
            if (!reported.has(key)) reportFailure(host, new Error(message));
          if (
            next.marked !== null &&
            (previous?.marked !== next.marked || previous.value !== next.value)
          )
            host.dispatchEvent(
              new CustomEvent("drawn", {
                detail: next.compared
                  ? { afterText: next.value }
                  : { value: next.value ?? null },
              }),
            );
          previous = next;
        };
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            for (const [node, slot] of own) keeps(node, "slot", slot);
            host.classList.toggle("lf-rendered", false);
            keeps(host, "data-lf-failed", null);
          }),
        );
        show(args);
        Queue.offerUnsafe(queue, DiffMessage.DrewFiles());
        yield* Stream.runForEach(Stream.drop(changes, 1), (next) =>
          Effect.andThen(
            afterCommit,
            Effect.sync(() => show(next)),
          ),
        );
      }),
    ),
);

// ---------------------------------------------------------------------------
// The view
// ---------------------------------------------------------------------------

// The marks that make a drawn file row or line a datum on a Leaf page
// (`module-state.md`, "Marking drawn data"). A manifest names the field each datum came
// from; a patch text's datums take the whole delivery's origin.
const marks = (key: string, label: string, origin: string | null): Attributes => ({
  "data-lf-datum": key,
  "data-lf-datum-label": label,
  ...(origin !== null && { "data-lf-origin-path": origin }),
});

// A path separates ancestors, the immediate parent, and the basename. A narrow row
// elides ancestors first so repeated basenames keep their distinguishing parent; a
// rename shares the space between both basenames before folders (widget-shadow.css).
// Where a path wraps, as in a rename's row, it breaks after its slashes before
// anywhere else: with no break in it but the one the stylesheet forces, a narrow row
// cut names mid-word ("skills/wor|ktrunk", "preview.|rs"). A <wbr> adds only the
// opportunity.
function pathParts(h: H, path: string) {
  const parts = path.split("/");
  const base = parts.pop() ?? "";
  const parent = parts.pop();
  return [
    parts.length
      ? h.span
          .class("lf-diff-dir lf-diff-dir-ancestor")
          .children(...parts.flatMap((part) => [`${part}/`, h.wbr]))
      : null,
    parent !== undefined
      ? h.span.class("lf-diff-dir lf-diff-dir-parent").children(`${parent}/`)
      : null,
    parent !== undefined ? h.wbr : null,
    h.span.class("lf-diff-base").children(base),
  ];
}

function filePath(h: H, { path, previousPath }: FileSummary) {
  return h.span
    .key(JSON.stringify([path, previousPath ?? null]))
    .class("lf-diff-path")
    .onMount(WatchPath())
    .children(
      ...(previousPath
        ? [
            h.span.class("lf-diff-source-path").children(...pathParts(h, previousPath)),
            h.span.class("lf-diff-arrow").children(" → "),
            h.span.class("lf-diff-destination-path").children(...pathParts(h, path)),
          ]
        : pathParts(h, path || UNNAMED)),
    );
}

// A line's numbers, two cells, the old file's number and the new file's, as a unified
// diff reads: one column holding whichever number a row has would mix the two files'
// counts, which drift apart once a hunk adds or removes lines. A space stands between
// the cells, where the gutter's grid draws nothing, so the numbers read as two words.
// They offer Comment while a surface is registered.
function gutter(h: H, row: LineRow, coordinate: DiffCoordinate, opener: boolean) {
  const cells = [
    h.span.children(row.oldLine === null ? "" : String(row.oldLine)),
    " ",
    h.span.children(row.newLine === null ? "" : String(row.newLine)),
  ];
  if (!opener)
    return h.span
      .attrs(offerAttributes("span", "lf-diff-line-number"))
      .attr("data-lf-echo", "")
      .children(...cells);
  return h.button
    .attrs(
      pressAttributes(
        "gutter",
        "lf-diff-line-number lf-diff-comment lf-diff-line-comment",
      ),
    )
    .attr("tabindex", "-1")
    .attr("aria-label", `Comment on ${gutterLabel(coordinate)}`)
    .attr("data-lf-line", row.key)
    .attr("data-lf-echo", "")
    .on(
      "click",
      DiffMessage.PressedLineComment({ path: coordinate.path, key: row.key }),
    )
    .children(...cells);
}

// A source line's row: its numbers, and the line Pierre highlighted, which is the datum.
function lineRow(
  h: H,
  row: LineRow,
  path: string,
  opener: boolean,
  origin: string | null,
) {
  const coordinate: DiffCoordinate = {
    path,
    side: row.side,
    ...(row.oldLine !== null && { oldLine: row.oldLine }),
    ...(row.newLine !== null && { newLine: row.newLine }),
  };
  return h.div
    .key(`row:${row.key}`)
    .class("lf-diff-line")
    .attr("data-line-type", row.attrs["data-line-type"])
    .attr("data-lf-hunk-row", "")
    .children(
      gutter(h, row, coordinate, opener),
      h.div
        .attrs({
          ...row.attrs,
          "data-lf-line": row.key,
          ...marks(row.key, lineLabel(coordinate), origin),
          ...(row.head && { "data-lf-hunk-head": "" }),
        })
        .prop("innerHTML", row.html),
    );
}

// An outlet Leaf seats a datum's threads in: an element the view gives no children,
// since Effect UI empties a node whose drawn children all go, which would take Leaf's
// cards and the user's comment box with them.
function outlet(h: H, key: string) {
  const file = readDiffCoordinate(key)?.file === true;
  return h.section
    .key(`outlet:${key}`)
    .attr(
      "class",
      `lf-diff-thread-outlet lf-ui${file ? " lf-diff-file-thread-outlet" : ""}`,
    )
    .attr("data-lf-gen", "1")
    .attr("data-lf-thread-datum", key)
    .attr(
      "aria-label",
      `Thread on ${datumLabel(key) ?? (file ? "file" : "diff line")}`,
    );
}

const noteSlot = (h: H, slot: string) => h.slot.key(`note:${slot}`).attr("name", slot);

// Lists `h.lazy` compares as one value each: lines joined, and a pair's halves by a tab,
// which a datum key, being JSON, never holds unescaped.
const joined = (items: readonly string[]) => items.join("\n");
const listed = (text: string) => (text ? text.split("\n") : []);

// An expandable separator bar between or around hunks, drawn with Leaf's native inline
// controls rather than Pierre's stripped icon divs.
function separatorRow(h: H, row: SeparatorRow, path: string) {
  const count = `${row.lines} unmodified line${row.lines === 1 ? "" : "s"}`;
  const expand = (
    direction: ExpansionDirections,
    start: number,
    end: number,
    label: string,
    text: string,
    arrow?: string,
  ) =>
    h.button
      .key(`expand:${direction}`)
      .attrs(pressAttributes("inline", "lf-diff-expand"))
      .attr("aria-label", label)
      .attr("data-lf-expand", direction)
      .on(
        "click",
        DiffMessage.PressedExpand({ path, gapKey: row.gapKey, direction, start, end }),
      )
      .children(
        text,
        arrow ? h.span.attr("aria-hidden", "true").children(` ${arrow}`) : null,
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
          h.span.class("lf-diff-separator-actions").children(...actions),
        ),
    );
}

// A file's rows: each line, the notes under it (`notes`, each a slot and the line it
// follows) and its threads' outlet, and at their foot the outlets whose line the rows
// no longer hold, which stand there until Leaf's placement lets them go.
function fileRows(
  h: H,
  rendering: Rendering,
  path: string,
  opener: boolean,
  origin: string | null,
  seats: string,
  notes: string,
) {
  const seated = new Set(listed(seats));
  const under = Map.groupBy(
    listed(notes).map((note) => note.split("\t")),
    ([, after]) => after,
  );
  const placed = new Set<string>();
  let chrome = 0;
  const rows = rendering.rows.flatMap((row): (View.Content<DiffMessage> | null)[] => {
    if (row.kind === "separator") return [h.lazy(separatorRow, row, path)];
    if (row.kind === "chrome")
      return [
        h.div.key(`chrome:${chrome++}`).attrs(row.attrs).prop("innerHTML", row.html),
      ];
    const seat = seated.has(row.key);
    if (seat) placed.add(row.key);
    return [
      h.lazy(lineRow, row, path, opener, origin),
      ...(under.get(row.key) ?? []).map(([slot = ""]) => noteSlot(h, slot)),
      seat ? outlet(h, row.key) : null,
    ];
  });
  const { digits } = rendering;
  // The block is its source's ring frame (surfaces.css, `.lf-ring-frame`): the ring
  // stands over the rows the source scrolls, outside its scrollport.
  return h.pre
    .key("rows")
    .class("lf-ring-frame")
    .attr("data-overflow", rendering.overflow)
    .children(
      h.code
        .attr("data-code", "")
        .class("lf-text-scroller")
        .attr("data-lf-scroll", "")
        .attr("role", "region")
        .attr("aria-label", path || "diff")
        .children(
          h.div
            .class("lf-diff-rows")
            .attr(
              "style",
              `--lf-diff-digits: ${digits}ch; --lf-diff-gutter: calc(${2 * digits + 2}ch + 28px);`,
            )
            .children(
              ...rows,
              ...[...seated]
                .filter((key) => !placed.has(key))
                .map((key) => outlet(h, key)),
            ),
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

// A file's entry: its row, a disclosure or a metadata line, beside its comment
// control. The press cannot go inside the <summary>: a disclosure is itself a control,
// and a control nested in one is announced as a single thing — the serious
// `nested-interactive` finding the corpus's axe sweep reports, once per file. They are
// siblings in this wrapper instead, the press first, and widget-shadow.css draws it
// back onto the summary line. First because the line pins: the summary sticks at the
// window's top while its rows go past, and the press sticks with it only as a box in
// the flow ahead of the disclosure. Only the header represents the file datum. The
// body holds independently addressed lines and authored prose, whose comments must
// not inherit its identity. It is the view of the file's own component (`DiffFile`).
function fileEntry(h: H, props: FileProps) {
  const {
    host,
    source,
    index,
    rendering,
    error,
    openAtFirst,
    preparing,
    kept,
    filtered,
    opener,
    manifest,
    runStart,
    runEnd,
    seats,
    lineNotes,
    footNotes,
  } = props;
  const { path } = source;
  const summary: FileSummary = "file" in source ? source.file.record : { path };
  const verified = error === null;
  const head = marks(
    fileKey(path),
    fileLabel({ path }),
    manifest ? JSON.stringify(["files", index, "path"]) : null,
  );
  const fileSeat = fileKey(path);
  const lineSeats = joined(listed(seats).filter((key) => key !== fileSeat));
  const counted = verified && !kept;
  const words = counted ? evidenceWords(summary) : "";
  const textual = kept || !verified || "error" in source || summary.hunkCount !== 0;
  const fold = h.details.key("fold").class("lf-diff-fold");
  const body = textual
    ? (preparing ? fold.onMount(HoldPresentation({ host })) : fold)
        // Open as it arrives; from then on the fold is the browser's, which no draw
        // writes.
        .attr("open", openAtFirst ? "" : undefined)
        .children(
          h.summary
            .key("head")
            .class("lf-diff-head lf-disclosure-marker")
            .attrs(head)
            .prop("lfPreview", cutPath)
            .children(
              filePath(h, counted ? summary : { path }),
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
                .class("lf-error")
                .attr("data-lf-gen", "1")
                .children(`That file's diff cannot be shown: ${error}`)
            : rendering
              ? fileRows(
                  h,
                  rendering,
                  path,
                  opener,
                  manifest ? JSON.stringify(["files", index, "patch"]) : null,
                  lineSeats,
                  lineNotes,
                )
              : null,
          ...listed(footNotes).map((slot) => noteSlot(h, slot)),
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
      .attr("data-lf-gen", "1")
      .attr("data-lf-path", path)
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
                  { action: "comment" },
                ).on("click", DiffMessage.PressedFileComment({ path }))
              : null,
          ),
        body,
        listed(seats).includes(fileSeat) ? outlet(h, fileSeat) : null,
      )
  );
}

// The filter and its count, and Expand all after the count: a quiet icon, since
// opening every file is rare beside opening one (widget-shadow.css). Filtering changes
// the count inside its room, never its containing field. With no query, Escape in the
// box, its Expand all included, hands the user back to the patch: the box's own keys,
// which apply only while the user is in it.
function tools(h: H, derived: Derived, query: string) {
  const total = derived.entries.length;
  const all = `${total} file${total === 1 ? "" : "s"}`;
  const shown = derived.shown.length;
  const folds = derived.shown.filter((entry) => entry.textual);
  const expand = folds.some((entry) => !entry.open);
  const leave = {
    id: "diff.search.leave",
    keys: ["Escape"],
    title: "leave filter",
    when: query === "",
    message: DiffMessage.PressedLeaveFilter(),
  };
  const field = SearchField(h)
    .key("search")
    .ref(SearchRef)
    .attrs(SEARCH.attributes)
    .prop("value", query)
    .onMount(Search())
    .children(
      h.span
        .class("lf-diff-progress")
        .attr("data-lf-gen", "1")
        .attr("slot", "end")
        .attr("data-lf-room", `${all}\n${total} of ${total}`)
        .children(h.span.children(shown === total ? all : `${shown} of ${total}`)),
      // No number: the count beside it also counts files that have nothing to open.
      // With nothing to open it keeps its room, so the count beside it stays put.
      actionPress(
        h,
        "symbol",
        "lf-diff-fold-all",
        `${expand ? "Expand" : "Collapse"} all files`,
        { action: expand ? "expand-all" : "collapse-all" },
      )
        .attr("slot", "end")
        .attr("inert", folds.length ? undefined : "")
        .on("click", DiffMessage.PressedFoldAll()),
    );
  return h.div
    .key("tools")
    .style({ display: "contents" })
    .onMount(Keys({ scope: { title: "In a diff review", rows: [leave] } }))
    .children(field);
}

// The files the filter shows are drawn as one bordered list, which a file's own
// conversations break: they hang under that file in a box of their own, so the list
// runs on from the next file the filter shows (widget-shadow.css). Only the view knows
// which file that is, since CSS reads a file's sibling before it, which may be hidden,
// and not the nearest shown one.
function files(
  h: H,
  props: DiffProps,
  model: DiffModel,
  derived: Derived,
  places: readonly NotePlace[],
) {
  const held = sourceOf(props);
  const manifest = held !== null && held.before === undefined && isObject(held.source);
  const seats = Map.groupBy(
    model.outlets.flatMap((key) => {
      const path = readDiffCoordinate(key)?.path;
      return path === undefined ? [] : [{ path, key }];
    }),
    ({ path }) => path,
  );
  const noted = Map.groupBy(
    places.filter((place) => place.path !== null),
    ({ path }) => path,
  );
  const talks = (entry: Entry | undefined) =>
    Boolean(
      entry && seats.get(entry.path)?.some(({ key }) => key === fileKey(entry.path)),
    );
  const { shown } = derived;
  let at = -1;
  return [...derived.entries, ...derived.leaving].map((entry) => {
    if (!entry.filtered && !(entry.kept && entry.index < 0)) at += 1;
    const notes = noted.get(entry.path) ?? [];
    return DiffFile(h, {
      key: entry.path,
      props: {
        host: props.host,
        source: entry.source,
        index: entry.index,
        rendering: entry.rendering,
        error: entry.error,
        openAtFirst: entry.openAtFirst,
        preparing: entry.wanted && !entry.current,
        kept: entry.kept,
        filtered: entry.filtered,
        opener: props.commentable,
        // A file the source no longer holds came from no field of it.
        manifest: manifest && entry.index >= 0,
        runStart: at === 0 || talks(shown[at - 1]),
        runEnd: at === shown.length - 1 || talks(entry),
        seats: joined((seats.get(entry.path) ?? []).map(({ key }) => key)),
        lineNotes: joined(
          notes.flatMap(({ slot, after }) =>
            after === null ? [] : [`${slot}\t${after}`],
          ),
        ),
        footNotes: joined(
          notes.flatMap(({ slot, after }) => (after === null ? [slot] : [])),
        ),
      },
      onEmit: (message) => message,
    });
  });
}

// What a file's entry draws from (`fileEntry`). Each is a value the props compare as
// itself or by its words, so a draw of the diff that leaves a file as it was leaves
// its component alone.
const FileProps = Schema.Struct({
  host: ElementNode,
  source: Data((value): value is SourceFile => isObject(value)),
  index: Schema.Number,
  rendering: Schema.NullOr(RenderingSchema),
  error: Schema.NullOr(Schema.String),
  openAtFirst: Schema.Boolean,
  preparing: Schema.Boolean,
  kept: Schema.Boolean,
  filtered: Schema.Boolean,
  opener: Schema.Boolean,
  manifest: Schema.Boolean,
  runStart: Schema.Boolean,
  runEnd: Schema.Boolean,
  seats: Schema.String,
  lineNotes: Schema.String,
  footNotes: Schema.String,
});
type FileProps = typeof FileProps.Type;

// Each file's entry is a component of its own, keyed by its path, since Effect UI keeps
// one cache of `h.lazy` nodes for each instance and drops from it every call a draw
// didn't make. A draw of the diff that leaves a file's props as they were doesn't run
// the file's view, and one that changes them, as a thread on one of its lines does,
// runs that view alone: it asks for every row, so the rows nothing changed come from
// its cache. A press in the entry is the diff's own message, which it hands up.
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
      {
        id: "diff.search",
        keys: ["/"],
        title: "filter files",
        when: derived.tools,
        message: DiffMessage.PressedSearchKey(),
      },
      // The filter is a layer of this widget, so its way out is read off the filter
      // rather than off the press that put it on: a live query goes first, from
      // anywhere in the patch, and then the box itself (`tools`).
      {
        id: "diff.search.back",
        keys: ["Escape"],
        title: "show all files",
        when: derived.tools && model.query !== "",
        message: DiffMessage.PressedClearFilter(),
      },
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
  return { id: step.id, ready };
}

// Whether the rows a press asked for stand, or nothing will draw them: the file is gone,
// closed, filtered out or refused.
function pressReady(pressed: DiffModel["pressed"], derived: Derived): Step | null {
  if (!pressed) return null;
  const entry = derived.entries.find(({ path }) => path === pressed.path);
  const ready = !entry || entry.filtered || !entry.wanted || entry.current;
  return { id: pressed.id, ready };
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
      return { path, key: fileKey(path), ...(said ? { status: said } : {}) };
    }),
  };
}

function view(h: H, props: DiffProps, model: DiffModel) {
  const derived = derive(props, model);
  const { records } = derived;
  const places = placeNotes(props.notes, derived.entries);
  const ready = model.arrived || derived.settled;
  const failed = refusalOf(props, derived);
  const body = h.div
    .key("body")
    .ref(BodyRef)
    .class("lf-diff-body")
    .attr("data-lf-pinned", props.pinned ? "" : undefined)
    .style({ minBlockSize: model.hold })
    .onMount(
      Connect({
        host: props.host,
        // A file kept for the threads leaving it names no datum, so Leaf seats
        // nothing more there.
        files: derived.entries
          .filter((entry) => !entry.kept)
          .map((entry) => ({
            path: entry.path,
            record: entry.record,
            parsed: "file" in entry.source ? entry.source.file : null,
            textual: entry.textual,
            filtered: entry.filtered,
            loaded: entry.rendering !== null,
            open: entry.open,
            // The expansion the drawn rows show, which can trail the Model's while
            // the file draws again, so a reveal waiting on a line of a gap, and the
            // seats for threads there, are asked again as those rows arrive.
            expanded: entry.rendering?.expandedKey ?? "",
          })),
        outlets: model.outlets,
        seats: model.seats,
      }),
    );
  const drawn = failed
    ? // The box quotes a patch text; a manifest or two compared texts have none to
      // quote. It lasts until another source draws.
      body.children(
        h.div
          .key("failed")
          .class("lf-error")
          .attr("data-lf-gen", "1")
          .children(
            `<lf-diff> failed: ${failed.message}`,
            failed.text ? h.pre.children(failed.text) : null,
          ),
        ...files(h, props, model, derived, places),
      )
    : !ready
      ? // Until the files stand drawn, the authored source shows through, and Leaf's
        // presentation waits on their drawing as one preparation.
        body.children(
          h.slot.key("authored").onMount(HoldPresentation({ host: props.host })),
        )
      : records && derived.entries.length === 0
        ? // Two compared texts that are the same have no files, and say so where
          // the files would stand.
          body.children(
            h.p
              .key("empty")
              .attrs(offerAttributes("p", "lf-rows-empty"))
              .children("No changes."),
            ...files(h, props, model, derived, places),
          )
        : body.children(
            derived.tools ? tools(h, derived, model.query) : null,
            ...files(h, props, model, derived, places),
          );
  const held = sourceOf(props);
  const compared = held !== null && held.before !== undefined;
  const step = stepReady(model.step, derived);
  const press = pressReady(model.pressed, derived);
  return h.div
    .style({ display: "contents" })
    .onMount(Keys({ scope: keysOf(props, model, derived) }))
    .children(
      drawn,
      step ? h.span.key("step").attr("hidden", "").onMount(StepHold(step)) : null,
      press ? h.span.key("press").attr("hidden", "").onMount(StepHold(press)) : null,
      ready || failed
        ? h.div
            .key("foot")
            .onMount(
              Present({
                host: props.host,
                notes: props.notes,
                places: places.map(({ slot, unmatched }) => ({ slot, unmatched })),
                failures: failuresOf(props, derived),
                marked: derived.settled
                  ? joined(
                      derived.entries.map(
                        ({ path, source, current, expandedKey: expKey }) =>
                          `${path}\t${current && "serial" in source ? `${source.serial}\t${expKey}` : ""}`,
                      ),
                    )
                  : null,
                value: compared ? props.afterText : (props.value ?? null),
                compared,
                rendered: records !== null && !failed,
                refused: failed !== null,
              }),
            )
            .children(
              ...places
                .filter((place) => place.path === null)
                .map((place) => noteSlot(h, place.slot)),
            )
        : null,
      // The `files` output, once the files it lists stand drawn, on a node of its own,
      // since every other node here holds a Mount.
      h.span
        .key("outputs")
        .attr("hidden", "")
        .onMount(Outputs({ files: ready || failed ? outputOf(props, derived) : null })),
    );
}

// ---------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------

// A file's rows, drawn by Pierre while the file is wanted and its rows of its current
// parse and expansion state are missing. The Subscription is named by that parse and
// expansion, so a revision or expansion closes an older drawing before it lands.
const renderOne = (
  source: ParsedSource,
  overflow: Overflow,
  expanded: FileExpansion,
  expKey: string,
) =>
  Subscription.make(
    `render:${source.path}:${overflow}:${source.serial}:${expKey}`,
    Stream.fromEffect(
      Effect.tryPromise({
        try: () => renderFile(source, overflow, expanded),
        catch: (error) => error,
      }).pipe(
        Effect.match({
          onSuccess: (rendering) =>
            DiffMessage.RenderedFile({ path: source.path, rendering }),
          onFailure: (error) =>
            DiffMessage.FailedRenderFile({
              path: source.path,
              fileKey: source.fileKey,
              message: describeFailure(error),
            }),
        }),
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

export const Diff = Html.component({
  name: "Diff",
  props: DiffProps,
  model: DiffModel,
  message: DiffMessage,
}).make({
  init: ({ props }) => ({
    query: props.savedQuery ?? "",
    hold: "",
    active: null,
    folds: savedFolds(props.savedFolds),
    arrival: savedFolds(props.savedFolds),
    expanded: savedExpanded(props.savedExpanded),
    rendered: {},
    refused: {},
    outlets: [],
    seats: 0,
    step: null,
    steps: 0,
    pressed: null,
    arrived: false,
  }),
  subscriptions: ($) =>
    derive($.props, $.model).entries.flatMap(
      ({ source, overflow, expanded, expandedKey: expKey, wanted, current }) =>
        "file" in source && wanted && !current
          ? [renderOne(source, overflow, expanded, expKey)]
          : [],
    ),
  update: {
    Searched: ($, { query, hold }) => $.evolve({ query, hold }).run(keepQuery(query)),
    PressedSearchKey: ($) =>
      $.run(HtmlCommand.focus(SearchRef, noop)).run(
        HtmlCommand.scrollIntoView(SearchRef, noop, { block: "nearest" }),
      ),
    PressedClearFilter: ($) =>
      $.evolve({ query: "", hold: "" }).run(
        ReturnFocus.make({ host: $.props.host, toSearch: true }),
        keepQuery(""),
      ),
    PressedLeaveFilter: ($) =>
      $.run(ReturnFocus.make({ host: $.props.host, toSearch: false })),
    PressedFoldAll: ($) =>
      $.run(
        FoldAll.make({
          paths: derive($.props, $.model)
            .shown.filter((entry) => entry.textual)
            .map((entry) => entry.path),
        }),
      ),
    FoldedAll: ($, { paths, open }) => {
      const folds = {
        ...$.model.folds,
        ...Object.fromEntries(paths.map((path) => [path, open])),
      };
      return $.evolve({
        folds,
        rendered: open ? inView($.props, $.model, paths) : $.model.rendered,
      }).run(
        Announce.make({ words: `${open ? "Expanded" : "Collapsed"} all files` }),
        keepFolds(folds),
      );
    },
    ToggledFile: ($, { path, open }) => {
      if ($.model.folds[path] === open) return $.model;
      // A file drawn open says so as it arrives, which is no fold of the user's.
      const was = derive($.props, $.model).entries.find((entry) => entry.path === path);
      const folds = { ...$.model.folds, [path]: open };
      const next = $.evolve({
        folds,
        rendered: open ? inView($.props, $.model, [path]) : $.model.rendered,
      });
      return was?.open === open ? next : next.run(keepFolds(folds));
    },
    RevealedFile: ($, { path }) =>
      $.props.singleFile
        ? $.evolve({ active: path, rendered: inView($.props, $.model, [path]) })
        : $.model.query
          ? $.evolve({ query: "", hold: "" }).run(keepQuery(""))
          : $.model,
    PressedExpand: ($, { path, gapKey, direction, start, end }) => {
      const expanded = {
        ...$.model.expanded,
        [path]: mergeRanges($.model.expanded[path], [{ start, end }]),
      };
      const id = $.model.steps + 1;
      const fileKey = $.model.rendered[path]?.fileKey ?? null;
      return $.evolve({
        expanded,
        steps: id,
        pressed: { id, path, fileKey, gapKey, direction, start, end },
      }).run(keepExpanded(expanded));
    },
    ExpandedForLine: ($, { path, start, end }) => {
      const current = $.model.expanded[path];
      const ranges = mergeRanges(current, [{ start, end }]);
      if (sameRanges(current, ranges)) return $.model;
      const expanded = { ...$.model.expanded, [path]: ranges };
      return $.evolve({ expanded }).run(keepExpanded(expanded));
    },
    RenderedFile: ($, { path, rendering }) =>
      $.evolve({ rendered: (rendered) => ({ ...rendered, [path]: rendering }) }),
    FailedRenderFile: ($, { path, fileKey, message }) =>
      $.evolve({
        refused: (refused) => ({ ...refused, [path]: { fileKey, message } }),
      }),
    PressedLineComment: ($, { path, key }) =>
      $.run(OpenComment.make({ host: $.props.host, path, key })),
    PressedFileComment: ($, { path }) =>
      $.run(OpenComment.make({ host: $.props.host, path, key: null })),
    RequestedSeats: ($, { keys }) =>
      $.evolve({
        outlets: (outlets) => [...new Set([...outlets, ...keys])],
        seats: (seats) => seats + 1,
      }),
    CommittedSeats: ($, { keys }) => $.evolve({ outlets: keys }),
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
                unit === "file"
                  ? !$.props.singleFile || entry.path === derived.active
                  : entry.open && entry.current,
              first: found[0] ?? null,
              last: found.at(-1) ?? null,
            };
          }),
        }),
      );
    },
    FoundStep: ($, { unit, path, key }) => {
      const folds = { ...$.model.folds, [path]: true };
      return $.evolve({
        step: { id: $.model.steps + 1, unit, path, key },
        steps: (steps) => steps + 1,
        folds,
        active: (active) => ($.props.singleFile ? path : active),
        rendered: inView($.props, $.model, [path]),
      }).run(keepFolds(folds));
    },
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
    Landed: ($, { words }) => $.run(Announce.make({ words })),
    DrewFiles: ($) => ($.model.arrived ? $.model : $.evolve({ arrived: true })),
  },
  view: (h, model) => view(h, h.props, model),
});

defineWidget("lf-diff", Diff, {
  shadow: true,
  // The patch text or file manifest, set by whoever hosts the widget: Leaf from the
  // bound source (the registry's `inputs.document.property`), or from the written
  // `<pre>`; null while a bound source has none. In its place, a file's two texts,
  // `beforeText` and `afterText`, each set from its own input, which the widget
  // compares while it holds both. Neither is named `before` or `after`, which every
  // element already answers as a method.
  properties: ["value", "beforeText", "afterText"],
  inputs: (host) => {
    // A diff comparing two texts draws no patch, and `page check` can't tell its
    // `<pre>` from one that an input beside it leaves in place, so the diff refuses to
    // draw rather than show a patch it was never meant to.
    const authored = host.getAttribute("overflow");
    const overflow = authored === "wrap" || authored === "scroll" ? authored : null;
    return {
      host,
      refusal:
        host.hasAttribute("before") && host.querySelector(":scope > pre")
          ? "a diff comparing two texts holds no patch <pre>"
          : authored !== overflow
            ? `Unsupported diff overflow: ${authored}`
            : null,
      singleFile: host.getAttribute("view") === "file",
      collapsed: host.hasAttribute("collapsed"),
      overflow,
      // A page diff's file header pins at `--lf-top`, the top of the page's box that
      // scrolls it; one an agent sent in a reply scrolls inside the panel's own list,
      // which declares no such edge. The theme cannot ask that question from inside a
      // shadow tree, so the view answers it from the chrome's own mark.
      pinned: !closestAcross(host, ".lf-chrome"),
      // Drawn files offer Comment while a surface is registered.
      commentable: Boolean(threadSurface(host).open),
      savedQuery: keptInTab(host, "filter"),
      savedFolds: keptInTab(host, "folds"),
      savedExpanded: keptInTab(host, "expanded"),
      notes: [...host.querySelectorAll<HTMLElement>(":scope > lf-diff-note")].map(
        (node) => ({
          node,
          file: node.getAttribute("file"),
          side: node.getAttribute("side"),
          at: node.getAttribute("at") ?? "",
        }),
      ),
    };
  },
});
