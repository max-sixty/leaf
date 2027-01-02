/* The explicitly bound UTF-8 files `source` names, one open at a time. Their
 * authoritative bytes live on disk, outside Leaf's event log; this owner keeps only
 * each file's editing buffer, acknowledged file revision and recoverable draft.
 * CodeMirror owns editing mechanics.
 *
 * The file on disk is what editors share. Every one autosaves to it within half a
 * second, so words are kept as a draft (`draft`) only while no save has put them there,
 * from each pause in the typing until a save lands (`wordsAtRisk`). The draft outlives
 * the page, and another device can open on it. An editor reads one only as it takes a
 * file up, and clears only what it kept itself, so two live buffers never meet in it,
 * with no log to settle between them. Where two editors leave words of one file
 * unsaved, the next to open has both, but for a line they each changed, which a later
 * one asks about (`keptWords`). Kept isn't saved, as the agent reads the file, so
 * leaving the page asks first.
 * A save can reach the file while its answer never reaches the page, as when a reload
 * cancels the request, so the draft also records the text it sent; a read or a stale
 * answer that then finds that text on disk takes it as the version the draft stands
 * over. Rejected: keeping the draft without that text, since the read then takes the
 * save's words as a write from elsewhere, and the line merge puts them in place of a
 * reader's later typing, or calls the reader's own save a conflict.
 *
 * The editor holds its files as its `files` output, each named by the label the
 * page's server gives it and keyed by its binding, with the open one `current`, so a
 * navigator beside it lists them, and the open file's name and its text as the reader
 * has it, saved or not, as its `text` output, so a reading bound to it, such as a
 * Markdown preview, follows their typing once it rests (`heldText`). Both are
 * published through `Leaf` (`filesOf`, `textOf`). A reveal of a
 * binding (`Navigate`, a link to `#<editor>:<binding>`) opens that file. Which
 * file is open is how this tab looks at the files, not a change to them, so it enters
 * no log; a reload opens the one its address names, else the one open as the page went
 * away, where it puts the reader back at their caret and scroll (`Place`), else the first.
 * Each file keeps its own text, selection, history and scroll while another is open,
 * and leaving a file, or the words, saves what it holds at once, since a version that
 * waited for the reader to leave may take the editor out. A file the reader has left
 * settles its requests as the open one does; a failure or conflict there is announced by
 * the file's name and stands in the status when it is opened.
 *
 * Autosave serializes snapshots, retaining later typing while each receipt adopts
 * exactly the submitted snapshot. A clean editor follows external revisions through
 * CodeMirror transactions. A dirty one takes in what an external revision changed on
 * lines the draft didn't, as a line merge would, so an agent writing one part of a file
 * while the reader types in another meets no conflict however the two requests
 * interleave. A line both changed keeps the draft's words and stands as a conflict, which
 * is that line's alone: every other goes on saving, and a choice settles only the lines
 * in conflict. Either way Undo goes on taking back the reader's own typing, and where
 * the version changed a line of it, brings that line back first (editor.js,
 * `writeFromElsewhere`). The lines the version changed stay marked until the next such
 * version or the reader's edit of them (editor.js, `written`), so a reader whose file
 * an agent edited sees where; a file's first reading marks nothing.
 * The editor reads every file it binds when it connects, and the open one when the tab
 * is shown again, when the reader opens it and when the page's state stamps its binding anew
 * (`boundFile().run`). A read asked for while another request on that file is in flight
 * stays owed until a later read or save covers it. A file whose last request failed
 * asks again, as Retry does, at each of these moments, at each pause in the typing and
 * as the browser comes back online, since a signal is soon back and the reader types on
 * without looking at the status.
 * At rest, a writable editor shows a quiet "Auto-saves" cue in the header's fixed
 * status slot once its file is loaded, and ordinary fast writes make no status
 * transition. A write pending for one second shows "Saving changes…" in that same slot
 * until the newest buffer is acknowledged. A failure and a conflict stand in that same
 * slot, so the editor's top and height measure the same in every state (`browser/AGENTS.md`, "The page holds still under the user's aim"). A
 * failure reads "Not saved" beside Retry, a symbol, with the error as the status's
 * tooltip and Retry's description. A conflict reads "Changed on disk", an inline press
 * in the warning's tone, opening a small menu of its choices: Compare, Save draft, Use
 * file version. Where no file could be read at all, the status reads "Unavailable" and the empty
 * editor shows why, as its placeholder. The page waits to present until the file it
 * opens with is read, so the text and the gutter's width are there when the reader
 * first has the page. A local page's read answers well within a second. Once a first
 * read has waited that second, as on leaf.page while a visitor's container starts, the
 * placeholder says "Loading file…" until the read answers and the page presents without
 * the file, whose text then lands as it is read; the page's own controls and the names
 * in its state don't wait for a server that is still starting.
 * Rejected: the word in the status slot, which sits at the header's far end from
 * the empty line the reader looks at; and never holding the page for the file,
 * since a file of a hundred lines widens the gutter under the reader as it lands.
 * The comparison of both versions opens below the editor only on the reader's Compare,
 * and shares the editing room with it. Rejected: a pane below the editor holding the
 * error, the choices and the comparison, which took the editor's room as each problem
 * arrived, and room held empty for that pane, which every reader would pay for the rare
 * one who meets a conflict. Each failure and conflict is announced once as it arrives,
 * except a closed file's failure that leaves none of the reader's words unsaved.
 * An in-document move retains the editor, its history and in-flight receipt. Removing
 * the component closes its editor and listeners. Reattaching it recovers drafts and
 * settles any submitted text through a fresh read, as a reload does. A newer trip to a
 * line replaces one still waiting on its file.
 */
import {
  Atom,
  AtomRegistry,
  Command,
  Component,
  Effect,
  Equal,
  Html,
  HtmlCommand,
  HtmlSubscription,
  ListNavigation,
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
  Announce,
  type WidgetComponent,
  Draft as LeafDraft,
  type RenderedKeys,
  renderHost,
  Focus,
  Kept as KeptInTab,
  Leaf,
  ReadFile,
  SaveFile,
  Tell,
  widgetProps,
  withKeys,
  boundFile,
  onLocationChange,
} from "/runtime/leaf.js";
import { buttonView, controlAttributes } from "/runtime/lib/controls.js";
import { listenEvents, noop } from "/runtime/lib/effect-helpers.js";
import { describeFailure } from "/runtime/lib/exception.js";
import { symbolSvg } from "/runtime/lib/symbols.js";
import {
  createEditor,
  followKept,
  isProse,
  mergeFileText,
  type KeptFile,
} from "./editor.js";

// Typing and the text reading both wait for this pause.
const PAUSE = 500;
const SECOND = 1000;
const Snapshot = ReadFile.success;
const SaveResult = SaveFile.success;
const Draft = Schema.Struct({
  base: Snapshot,
  text: Schema.String,
  sent: Schema.NullOr(Schema.String),
});
const decodeDraft = Schema.decodeUnknownOption(Draft);
type Kept = typeof Draft.Type & { from: string[] };
const Failure = Schema.Struct({
  kind: Schema.Literals(["read", "save"]),
  message: Schema.String,
});
const StatusControl = Schema.NullOr(Schema.Literals(["retry", "conflict"]));
const Request = Schema.Struct({
  id: Schema.Number,
  kind: Schema.Literals(["read", "save"]),
});

// The buffer is exposed here as words for request decisions. CodeMirror is the
// only owner of the live document, its selection, scroll and undo history.
const OpenFile = Schema.Struct({
  binding: Schema.String,
  base: Schema.NullOr(Snapshot),
  latest: Schema.NullOr(Snapshot),
  text: Schema.String,
  sent: Schema.NullOr(Schema.String),
  failure: Schema.NullOr(Failure),
  request: Schema.NullOr(Request),
  owed: Schema.Boolean,
  slow: Schema.Boolean,
  loading: Schema.Boolean,
  comparing: Schema.Boolean,
  generation: Schema.Number,
});
// Text the editor is to take in once, as `returned` and `jump` are requests it acts on
// once: each adoption has an id of its own, so one with the same text as the last
// reaches the editor as it is made rather than with a later change.
const Adoption = Schema.Struct({
  text: Schema.String,
  kind: Schema.Literals(["replace", "follow", "choose"]),
  id: Schema.Number,
});
type OpenFile = typeof OpenFile.Type;
type Snapshot = typeof Snapshot.Type;
type Request = typeof Request.Type;
const Props = Schema.Struct({
  id: Schema.optional(Schema.String),
  scope: Schema.optional(Schema.String),
  bindings: Schema.NonEmptyArray(Schema.String),
  left: Schema.optional(Schema.String),
  labels: Schema.Record(Schema.String, Schema.NullOr(Schema.String)),
  writable: Schema.Boolean,
  drafts: Schema.optional(Schema.Record(Schema.String, Schema.ObjectKeyword)),
});
type Props = typeof Props.Type;
// A trip to a file, and to a line of it (`Leaf`), and the trip's answer.
const Jump = Schema.Struct({ id: Schema.Number, line: Schema.NullOr(Schema.Number) });
const Shown = Schema.Struct({ id: Schema.Number, at: Schema.NullOr(Schema.String) });
const Model = Schema.Struct({
  open: OpenFile,
  closed: Schema.Record(Schema.String, OpenFile),
  opening: Schema.Boolean,
  initialRead: Schema.Literals(["waiting", "loading", "done"]),
  adoptions: Schema.Record(Schema.String, Adoption),
  // The words Leaf keeps for the page's next opening (`wordsAtRisk`).
  kept: Schema.Record(Schema.String, Draft),
  jump: Schema.NullOr(Jump),
  shown: Schema.NullOr(Shown),
  sequence: Schema.Number,
  typing: Schema.Boolean,
  heldText: Schema.NullOr(Schema.String),
  returned: Schema.NullOr(Schema.Number),
  // The status control focus stands on, as its own focus events tell.
  on: StatusControl,
  visible: Schema.NullOr(Schema.Boolean),
  menuOpen: Schema.Boolean,
  choice: Schema.Number,
});
type Model = typeof Model.Type;
const ChoiceKey = Schema.Literals(["ArrowUp", "ArrowDown", "Home", "End"]);
export const FileEditorMessage = UiSchema.TaggedEnum({
  Typed: { binding: Schema.String, text: Schema.String },
  Rested: { binding: Schema.String, generation: Schema.Number },
  SavePressed: {},
  RetryPressed: {},
  CameOnline: {},
  FileChanged: { binding: Schema.String },
  VisibilityChanged: { visible: Schema.Boolean },
  Asked: { id: Schema.Number, key: Schema.String },
  Jumped: { id: Schema.Number },
  Read: { binding: Schema.String, current: Snapshot },
  Saved: { binding: Schema.String, saved: SaveResult },
  RequestFailed: { binding: Schema.String, message: Schema.String },
  FocusedStatus: { on: StatusControl },
  LeftStatus: {},
  Waited: { binding: Schema.String, id: Schema.Number },
  MenuChanged: { open: Schema.Boolean },
  ChoiceFocused: { index: Schema.Number },
  MoveChoice: { key: ChoiceKey },
  CloseMenu: {},
  LeaveMenu: {},
  Compare: {},
  SaveDraft: {},
  UseFile: {},
});
const Msg = FileEditorMessage;
type Msg = typeof Msg.Type;
type Update = Component.Update<Model, Msg, never, Props>;

const onDisk = (file: OpenFile) => file.latest ?? file.base;
// What a save puts in the file: the reader's text, but for the lines a conflict stands on,
// which stay as the disk has them until the reader chooses.
const toSave = ({ base, latest, text }: OpenFile) =>
  base && latest ? mergeFileText(base.text, latest.text, text).text : text;
const dirty = (file: OpenFile) =>
  file.base !== null && toSave(file) !== onDisk(file)?.text;
const unsettled = (file: OpenFile) =>
  file.latest !== null || file.sent !== null || dirty(file);
const fileFor = ({ open, closed }: Model, binding: string) =>
  open.binding === binding ? open : closed[binding];
const label = (props: Props, file: OpenFile) =>
  props.labels[file.binding] ?? file.base?.label ?? file.binding;
const published = (file: OpenFile) => (file.base ? file.text : null);

// The `files` output: each file the page's server names, one row a path, with the open
// one `current`. The rows are built once for each set of labels, so a keystroke costs
// nothing here however many files the editor binds.
const rowsOf = new WeakMap<Props["labels"], { path: string; key: string }[]>();
const filesOf = (model: Model, { labels, bindings }: Props) => {
  let files = rowsOf.get(labels);
  if (!files) {
    const seen = new Set<string>();
    files = bindings.flatMap((key) => {
      const path = labels[key];
      if (!path || seen.has(path)) return [];
      seen.add(path);
      return [{ path, key }];
    });
    rowsOf.set(labels, files);
  }
  const current = labels[model.open.binding];
  return files.length ? { files, ...(current && { current }) } : null;
};

// The `text` output: the open file's name and its text as the reader has it.
const textOf = (model: Model, props: Props) =>
  model.heldText === null
    ? null
    : { key: model.open.binding, name: label(props, model.open), text: model.heldText };

function initialFile(binding: string, draft: Kept | undefined): OpenFile {
  return {
    binding,
    base: draft?.base ?? null,
    latest: null,
    text: draft?.text ?? "",
    sent: draft?.sent ?? null,
    failure: null,
    request: null,
    owed: false,
    slow: false,
    loading: false,
    comparing: false,
    generation: 0,
  };
}

function withFile(model: Model, file: OpenFile): Model {
  // Typing only replaces the open record. The work at each key is independent of
  // both the number of closed files and the number of editors on the page.
  return model.open.binding === file.binding
    ? { ...model, open: file }
    : { ...model, closed: { ...model.closed, [file.binding]: file } };
}

// The words of a file that a closed page would lose, as Leaf keeps them for its next
// opening, here or on another device: those no save has put in the file, as of the last
// pause in the typing, or what came of a request or the page being hidden since. Kept at
// each letter, a page opened elsewhere meanwhile takes up and saves half a line, over
// which the reader's own next save then stands as a conflict.
const wordsAtRisk = ({ open, closed }: Model): Model["kept"] =>
  Object.fromEntries(
    [open, ...Object.values(closed)].flatMap((file) => {
      const { binding, base, latest, text } = file;
      // What a save sent during a conflict isn't the version `text` stands over.
      const sent = latest ? null : file.sent;
      return base && unsettled(file) ? [[binding, { base, text, sent }]] : [];
    }),
  );
// Each document keeps its words in a field of the draft's payload named for it, so none
// takes away another's, and Leaf joins what two devices write at once.
const HERE = String(crypto.getRandomValues(new Uint32Array(2)));
export class KeepWords extends Command.Service<KeepWords>()("KeepFileWords", {
  // `from` names the documents whose words `words` now hold.
  args: {
    id: Schema.String,
    binding: Schema.String,
    words: Schema.NullOr(Draft),
    from: Schema.Array(Schema.String),
  },
}) {}
export const KeepWordsLayer = KeepWords.toLayer(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    return ({ id, binding, words, from }) =>
      Effect.sync(() => {
        const atom = LeafDraft.family({ id, verb: "file", unit: binding });
        const kept: Record<string, unknown> = { ...registry.get(atom)?.payload };
        for (const document of [HERE, ...from]) delete kept[document];
        if (words) kept[HERE] = words;
        registry.set(atom, { text: "", payload: kept });
      });
  }),
);
const keepWords = (args: {
  readonly id: string;
  readonly binding: string;
  readonly words: typeof Draft.Type | null;
  readonly from: readonly string[];
}) => KeepWords.make(args).pipe(Command.asNoop);
type Next = {
  readonly model: Model;
  readonly commands: readonly FileCommand[];
  // The kept words this step takes up.
  readonly taken?: Record<string, Kept>;
};
// `next`, with Leaf's keeping of its words brought up to it.
const keeping = ({ id }: Props, { model, commands, taken }: Next): Next => {
  if (!id) return { model, commands };
  const { kept } = model;
  const words = wordsAtRisk(model);
  const moved = Object.keys({ ...kept, ...words }).filter(
    (binding) => !Equal.equals(kept[binding], words[binding]),
  );
  return {
    model: { ...model, kept: words },
    commands: [
      ...commands,
      ...moved.map((binding) => {
        const from = taken?.[binding]?.from ?? [];
        return keepWords({ id, binding, words: words[binding] ?? null, from });
      }),
    ],
  };
};
const step = ($: Update, next: Next, ...others: readonly FileCommand[]) => {
  const { model, commands } = keeping($.props, next);
  return $.set(model).run(...commands, ...others);
};

// The words kept of each file the editor may write, by binding: every document's, put
// over the last one's version of the file. Those that differ from the last's on a line
// stay in the draft. By a later opening the file has the last's, and the two stand there
// as a conflict. It reads them only as it takes a file up, since a page that has the file
// open holds its own.
const keptWords = ({ id, writable, drafts }: Props, bindings: readonly string[]) => {
  const found: Record<string, Kept> = {};
  for (const binding of id && writable ? bindings : []) {
    for (const [document, kept] of Object.entries(drafts?.[binding] ?? {}).reverse()) {
      const words = Option.getOrNull(decodeDraft(kept));
      const last = found[binding];
      if (!words) continue;
      if (!last) found[binding] = { ...words, from: [document] };
      else {
        const { base, text, from } = last;
        const moved = mergeFileText(words.base.text, words.text, base.text);
        const both = mergeFileText(base.text, text, moved.text);
        if (moved.clash || both.clash) continue;
        found[binding] = { ...last, text: both.text, from: [...from, document] };
      }
    }
  }
  return found;
};

const announce = (words: string) => Announce.make({ words });

export const WaitForFile = Command.make(
  "WaitForFile",
  {
    args: { binding: Schema.String, id: Schema.Number },
    group: ["binding"],
  },
  (args) => Effect.as(Effect.sleep(SECOND), Msg.Waited(args)),
);

// Focus leaving a status control leaves it, unless the window lost it, as a switch to
// another tab does: the control stays the document's active element there, and the user
// on it.
const LeaveStatus = Command.make("LeaveFileStatus", {}, () =>
  Effect.sync(() =>
    document.hasFocus() ? Msg.FocusedStatus({ on: null }) : Component.noop,
  ),
);

const failed = (binding: string) => (error: Error) =>
  Msg.RequestFailed({ binding, message: describeFailure(error) });
const readFile = (binding: string) =>
  Command.match(ReadFile.make({ binding }), {
    onSuccess: (current) => Msg.Read({ binding, current }),
    onFailure: failed(binding),
  });
const saveFile = (binding: string, revision: string, text: string) =>
  Command.match(SaveFile.make({ binding, revision, text }), {
    onSuccess: (saved) => Msg.Saved({ binding, saved }),
    onFailure: failed(binding),
  });
type FileCommand =
  | Command.Interrupt
  | ReturnType<
      | typeof announce
      | typeof WaitForFile.make
      | typeof CloseChoices.make
      | typeof keepWords
      | typeof readFile
      | typeof saveFile
    >;

function begin(
  model: Model,
  file: OpenFile,
  props: Props,
  kind: Request["kind"],
  retry = false,
): { model: Model; commands: FileCommand[] } {
  if (file.failure && !retry) return again(model, file, props);
  const saving = kind === "save";
  if (saving) {
    if (!props.writable || file.request || !dirty(file)) return { model, commands: [] };
  } else if (file.request) {
    return { model: withFile(model, { ...file, owed: true }), commands: [] };
  }

  const { binding } = file;
  const request: Request = {
    id: model.sequence + 1,
    kind,
  };
  const disk = onDisk(file);
  const sent = saving ? toSave(file) : file.sent;
  const next = { ...file, request, owed: false, sent };
  const commands: FileCommand[] =
    saving && disk && sent !== null
      ? [saveFile(binding, disk.revision, sent)]
      : [readFile(binding)];
  if (saving ? !file.slow : !file.base)
    commands.push(WaitForFile.make({ binding, id: request.id }));
  return { model: withFile({ ...model, sequence: request.id }, next), commands };
}

// Asks again for a file whose last request failed.
function again(model: Model, file: OpenFile, props: Props) {
  // Read to settle a lost save before replacing its submitted words with a second send.
  const kind =
    file.failure?.kind === "save" && file.sent === null && dirty(file)
      ? "save"
      : "read";
  return begin(model, file, props, kind, true);
}

const retry = ($: Update) => step($, again($.model, $.model.open, $.props));

// The open file's request, and one for each other whose last failed.
function askEach($: Update, model: Model, kind: Request["kind"]) {
  const next = begin(model, model.open, $.props, kind);
  for (const file of Object.values(model.closed).filter((file) => file.failure)) {
    const more = begin(next.model, file, $.props, kind);
    next.model = more.model;
    next.commands.push(...more.commands);
  }
  return step($, next);
}

// `file` with `disk` as the version on disk and `text` as the reader's, over `base`, the
// text the two were written from. A conflict stands on the lines where `base` isn't the
// disk's, which are those both changed: `base` has taken in every other.
const over = (file: OpenFile, disk: Snapshot, base: string, text: string): OpenFile =>
  base === disk.text
    ? { ...file, base: disk, latest: null, text }
    : { ...file, base: { ...disk, text: base }, latest: disk, text };

// Takes `current`, written elsewhere, into the draft but for the lines both changed.
function merge(file: OpenFile, base: Snapshot, current: Snapshot): OpenFile {
  const merged = mergeFileText(base.text, file.text, current.text);
  return over(file, current, merged.base, merged.text);
}

// The reader's own save, now on disk: what it changed there is no longer theirs to save.
function landed(file: OpenFile, base: Snapshot, saved: Snapshot): OpenFile {
  const disk = file.latest ?? base;
  const under = mergeFileText(disk.text, base.text, saved.text).text;
  return over(file, saved, under, file.text);
}

// Whether settling `file` as `settled` hides the status control `on` names.
const hides = (file: OpenFile, settled: OpenFile, on: Model["on"]) =>
  on === "retry"
    ? Boolean(file.failure && !file.latest) && !(settled.failure && !settled.latest)
    : on === "conflict" && Boolean(file.latest) && !settled.latest;

// Arrange the next request only after settling the old one. The revision of a
// receipt is the submitted snapshot's, even if the reader has typed newer words.
function ended(
  $: Update,
  file: OpenFile,
  next: OpenFile,
  adoption?: Omit<typeof Adoption.Type, "id">,
) {
  const { model, props } = $;
  const open = model.open.binding === file.binding;
  // Words whose last save failed are late until one lands.
  const late = next.slow || Boolean(file.failure);
  const slow = late && dirty(next) && !next.failure && !next.latest;
  const settled = {
    ...next,
    slow,
    loading: false,
    request: null,
    comparing: Boolean(next.latest && next.comparing),
  };
  const commands: FileCommand[] = [
    Command.interrupt(WaitForFile, { binding: file.binding }),
  ];
  if (open && next.slow && !slow && !settled.failure && !settled.latest)
    commands.push(announce("Changes saved."));
  // Each failed request is news, but for a closed file only while it holds the reader's
  // words: one that holds none is asked for again as the reader opens it.
  if (settled.failure) {
    if (open || unsettled(settled))
      commands.push(
        announce(
          open
            ? `${settled.failure.message}${unsettled(settled) ? " The draft is kept." : ""}`
            : `${label(props, settled)} was not saved: ${settled.failure.message} The draft is kept.`,
        ),
      );
  } else if (settled.latest && !file.latest) {
    commands.push(
      announce(
        open
          ? "The file changed on disk. The draft is kept."
          : `${label(props, settled)} changed on disk. The draft is kept.`,
      ),
    );
  }
  let updated = withFile(model, settled);
  if (adoption) {
    const id = updated.sequence + 1;
    updated = {
      ...updated,
      sequence: id,
      adoptions: { ...updated.adoptions, [file.binding]: { ...adoption, id } },
    };
  }
  if (open) {
    updated = {
      ...updated,
      initialRead: "done",
      opening: false,
      heldText: model.typing ? model.heldText : published(settled),
      // Where focus still stands on a status control as a reply arrives whose draw
      // hides it, the user goes back to the editor, whichever request the reply
      // answers: a read the file's return started hides Retry as surely as the one a
      // press sent.
      ...(hides(file, settled, model.on) && {
        returned: file.request?.id ?? model.returned,
        on: null,
      }),
    };
  }
  // An owed read has priority over another save. It settles a failure too, so a save
  // that landed without its answer isn't left reading "Not saved". The delay for later
  // typing is still independent.
  const follow = settled.owed
    ? begin(updated, settled, props, "read", true)
    : settled.failure
      ? { model: updated, commands: [] }
      : begin(updated, settled, props, "save");
  // The old request's wait ends before the next one's begins.
  return step($, { ...follow, commands: [...commands, ...follow.commands] });
}

// Settles the open file's conflict: `text` stands over the version on disk.
function choose($: Update, text: string) {
  const { open, sequence, adoptions } = $.model;
  if (!open.latest) return $.run(CloseChoices.make({ restore: true }));
  const chosen = {
    ...over(open, open.latest, open.latest.text, text),
    failure: null,
    comparing: false,
    slow: false,
  };
  const id = sequence + 1;
  const model: Model = {
    ...$.model,
    open: chosen,
    heldText: text,
    typing: false,
    adoptions: { ...adoptions, [open.binding]: { kind: "choose", text, id } },
    returned: id,
    sequence: id,
    menuOpen: false,
  };
  // A save that went without an answer is settled by a read before another is sent.
  const next = begin(model, chosen, $.props, open.sent === null ? "save" : "read");
  return step($, next, CloseChoices.make({ restore: false }));
}

const MenuRef = Html.ref("FileEditor.choices", "div");
const Conflict = Html.ref("FileEditor.conflict", "button");
const Choice = Html.ref("FileEditor.choice", "button");
const focusChoice = (index: number) =>
  HtmlCommand.focus(Choice.at(String(index)), noop);

// Hide the native popover and return through the control that opened it. Tab keeps
// its native default, so it can leave the menu in either direction.
export const CloseChoices = Command.make(
  "CloseFileChoices",
  { args: { restore: Schema.Boolean } },
  ({ restore }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const menu = Option.getOrNull(yield* refs.lookup(MenuRef));
      if (menu?.matches(":popover-open")) menu.hidePopover();
      if (restore) {
        const control = Option.getOrNull(yield* refs.lookup(Conflict));
        if (control && !control.hidden) Focus.to(control, "return");
      }
      return Component.noop;
    }),
);

// Each time the page's state gives the file another label, or another run of its
// source, the tab's first answer included, the file is read again.
const fileStamp = Atom.family((binding: string) =>
  Atom.make((get) => {
    const { label, run } = boundFile(get, binding);
    return [label, run].join("\n");
  }),
);
const watchFile = (binding: string) =>
  Subscription.make("bound-file", binding, () =>
    Atom.toStream(fileStamp(binding)).pipe(
      Stream.drop(1),
      Stream.map(() => Msg.FileChanged({ binding })),
    ),
  );

const protectDraft = Subscription.make(
  "protect-file-draft",
  listenEvents<never>((_send, signal) => {
    window.addEventListener(
      "beforeunload",
      (event: BeforeUnloadEvent) => {
        event.preventDefault();
        event.returnValue = "";
      },
      { signal },
    );
  }),
);

export const FileEditor = Html.component({
  name: "FileEditor",
  props: Props,
  model: Model,
  message: Msg,
  reads: {
    leaf: {
      provider: Leaf,
      optional: true,
      onChange: (ask) =>
        ask?._tag === "Show" ? Msg.Asked({ id: ask.id, key: ask.key }) : undefined,
      report: (model, props) => ({
        outputs: {
          files: filesOf(model, props),
          text: textOf(model, props),
        },
        shown: model.shown,
      }),
    },
  },
}).make({
  init: ($) => {
    const { props } = $;
    const [at, named] = location.hash.slice(1).split(":");
    const among = (key?: string) => props.bindings.find((each) => each === key);
    const binding =
      among(at === props.id ? named : undefined) ??
      among(props.left) ??
      props.bindings[0];
    const bindings = props.bindings.filter((key) => key !== binding);
    const drafts = keptWords(props, props.bindings);
    let model: Model = {
      open: initialFile(binding, drafts[binding]),
      closed: Object.fromEntries(
        bindings.map((key) => [key, initialFile(key, drafts[key])]),
      ),
      opening: true,
      initialRead: "waiting",
      jump: null,
      shown: null,
      sequence: 0,
      typing: false,
      heldText: drafts[binding]?.text ?? null,
      adoptions: Object.fromEntries(
        Object.entries(drafts).map(([key, { text }]) => [
          key,
          { kind: "replace", text, id: 0 },
        ]),
      ),
      kept: {},
      returned: null,
      on: null,
      visible: null,
      menuOpen: false,
      choice: 0,
    };
    const commands: FileCommand[] = [];
    // Every file is read now, so one the reader opens later shows its text and its
    // gutter's width at once, rather than an empty line the read widens a moment later.
    for (const file of [model.open, ...Object.values(model.closed)]) {
      const next = begin(model, file, props, "read");
      model = next.model;
      commands.push(...next.commands);
    }
    // It keeps the words it takes up as its own, so they're its to clear.
    const next = keeping(props, { model, commands, taken: drafts });
    return $.set(next.model).run(...next.commands);
  },
  subscriptions: ({ model }) => [
    watchFile(model.open.binding),
    (unsettled(model.open) || Object.values(model.closed).some(unsettled)) &&
      protectDraft,
    HtmlSubscription.onVisibility((visible) => Msg.VisibilityChanged({ visible })),
    Subscription.make("file-editor-online", null, () =>
      Stream.as(Stream.fromEventListener(window, "online"), Msg.CameOnline()),
    ),
    model.typing &&
      Subscription.make("file-editor-pause", model.open.generation, () =>
        Stream.fromEffect(
          Effect.as(
            Effect.sleep(PAUSE),
            Msg.Rested({
              binding: model.open.binding,
              generation: model.open.generation,
            }),
          ),
        ),
      ),
  ],
  update: {
    Typed: ($, { binding, text }) => {
      const file = fileFor($.model, binding);
      if (!file || file.text === text) return $;
      const next = { ...file, text, generation: file.generation + 1 };
      const model = withFile($.model, next);
      const updated = {
        ...model,
        typing: model.open.binding === binding || model.typing,
      };
      return $.set(updated);
    },
    Rested: ($, { binding, generation }) => {
      const { open } = $.model;
      if (!$.model.typing || binding !== open.binding || generation !== open.generation)
        return $;
      const next = begin(
        { ...$.model, typing: false, heldText: published(open) },
        open,
        $.props,
        "save",
      );
      return step($, next);
    },
    SavePressed: ($) => {
      if ($.model.open.failure) return retry($);
      const next = begin($.model, $.model.open, $.props, "save");
      return step($, next);
    },
    RetryPressed: ($) => retry($),
    CameOnline: ($) => askEach($, $.model, "read"),
    FocusedStatus: ($, { on }) => $.evolve({ on }),
    LeftStatus: ($) => $.run(LeaveStatus.make({})),
    FileChanged: ($, { binding }) => {
      const file = $.model.open;
      if (file.binding !== binding) return $;
      return step($, begin($.model, file, $.props, "read"));
    },
    VisibilityChanged: ($, { visible }) => {
      const model = { ...$.model, visible };
      if ($.model.visible === null) return $.set(model);
      if ($.model.visible === visible) return $;
      return askEach($, model, visible ? "read" : "save");
    },
    Jumped: ($, { id }) =>
      $.model.jump?.id === id
        ? $.evolve({ shown: () => ({ id, at: $.model.open.binding }) })
        : $,
    Asked: ($, { id, key }) => {
      const { model, props } = $;
      const [binding = "", line] = key.split(":");
      // The editor takes up a file that a version has added as the reader opens it.
      const added = !fileFor(model, binding) && props.bindings.includes(binding);
      const taken = added ? keptWords(props, [binding]) : {};
      const draft = taken[binding];
      const file = added ? initialFile(binding, draft) : fileFor(model, binding);
      if (!file) return $.evolve({ shown: () => ({ id, at: null }) });
      const jump = { id, line: Number(line) || null };
      if (file === model.open) return $.evolve({ jump });
      const { [binding]: _opening, ...closed } = model.closed;
      const switched = {
        ...model,
        open: file,
        closed: { ...closed, [model.open.binding]: model.open },
        typing: false,
        heldText: published(file),
        jump,
        opening: true,
        returned: null,
        menuOpen: false,
        choice: 0,
        ...(draft && {
          adoptions: {
            ...model.adoptions,
            [binding]: { kind: "replace" as const, text: draft.text, id: 0 },
          },
        }),
      };
      const saved = begin(switched, model.open, props, "save");
      const opened = begin(saved.model, file, props, "read");
      const opening = opened.model.open.request !== null;
      return step(
        $,
        { model: { ...opened.model, opening }, commands: saved.commands, taken },
        ...opened.commands,
        CloseChoices.make({ restore: false }),
      );
    },
    Read: ($, { binding, current }) => {
      const file = fileFor($.model, binding);
      if (!file?.request) return $;
      let next: OpenFile;
      let adoption: Omit<typeof Adoption.Type, "id"> | undefined;
      if (!file.base) {
        next = over(file, current, current.text, current.text);
        adoption = { text: current.text, kind: "replace" };
      } else if (current.text === file.sent) {
        next = landed(file, file.base, current);
      } else {
        next = merge(file, file.base, current);
        if (next.text !== file.text) adoption = { text: next.text, kind: "follow" };
      }
      return ended($, file, { ...next, sent: null, failure: null }, adoption);
    },
    Saved: ($, { binding, saved }) => {
      const file = fileFor($.model, binding);
      if (!file?.request || !file.base) return $;
      let next: OpenFile = { ...file, sent: null, failure: null };
      let adoption: Omit<typeof Adoption.Type, "id"> | undefined;
      const current = "refused" in saved ? saved.current : saved;
      if (current && current.text === file.sent) {
        next = landed(next, file.base, current);
      } else if (current) {
        next = merge(next, file.base, current);
        if (next.text !== file.text) adoption = { text: next.text, kind: "follow" };
      } else if ("refused" in saved) {
        next = {
          ...next,
          failure: { kind: "save", message: saved.refused },
        };
      }
      return ended($, file, next, adoption);
    },
    RequestFailed: ($, { binding, message }) => {
      const file = fileFor($.model, binding);
      if (!file?.request) return $;
      const { kind } = file.request;
      return ended($, file, {
        ...file,
        failure: { kind, message },
      });
    },
    Waited: ($, { binding, id }) => {
      const file = fileFor($.model, binding);
      if (file?.request?.id !== id) return $;
      if (file.request.kind === "read") {
        return $.set({
          ...withFile($.model, { ...file, loading: true }),
          initialRead:
            file === $.model.open && $.model.initialRead === "waiting"
              ? "loading"
              : $.model.initialRead,
        });
      }
      const model = withFile($.model, { ...file, slow: true });
      const commands = file === $.model.open ? [announce("Saving changes.")] : [];
      return step($, { model, commands });
    },
    MenuChanged: ($, { open }) => {
      const step = $.evolve({ menuOpen: open, choice: 0 });
      return open ? step.run(focusChoice(0)) : step;
    },
    ChoiceFocused: ($, { index }) => $.evolve({ choice: index }),
    MoveChoice: ($, { key }) => {
      const next = ListNavigation.target(key, {
        at: $.model.choice,
        last: 2,
        loop: "none",
      })!;
      return $.evolve({ choice: next }).run(focusChoice(next));
    },
    CloseMenu: ($) => $.run(CloseChoices.make({ restore: true })),
    LeaveMenu: ($) => $.run(CloseChoices.make({ restore: false })),
    Compare: ($) =>
      $.evolve({ open: { ...$.model.open, comparing: !$.model.open.comparing } }).run(
        CloseChoices.make({ restore: true }),
      ),
    SaveDraft: ($) => choose($, $.model.open.text),
    UseFile: ($) => choose($, toSave($.model.open)),
  },
  view: (h, model) => draw(h, model, h.props),
});

const FilePlaceSchema = Schema.Struct({
  binding: Schema.String,
  anchor: Schema.Number,
  head: Schema.Number,
  from: Schema.Number,
  by: Schema.Number,
});
export const FileEditorPlace = KeptInTab.atom({
  key: "place",
  schema: Schema.UndefinedOr(FilePlaceSchema),
  defaultValue: () => undefined,
});

const BindEditor = Mount.makeStream(
  "BindFileEditor",
  {
    args: {
      // The attributes of the widget's keys, which the editor's text carries too.
      keys: Schema.Record(Schema.String, Schema.String),
      binding: Schema.String,
      name: Schema.String,
      readOnly: Schema.Boolean,
      placeholder: Schema.String,
      adoptions: Model.fields.adoptions,
      jump: Schema.NullOr(Jump),
      ready: Schema.Boolean,
      returned: Model.fields.returned,
      id: Props.fields.id,
      scope: Props.fields.scope,
    },
  },
  (node: HTMLElement, args, changes) =>
    Stream.callback<Msg, never, AtomRegistry.AtomRegistry>((queue) =>
      Effect.gen(function* () {
        const registry = yield* AtomRegistry.AtomRegistry;
        const view = node.closest("[data-lf-address]");
        const send = (message: Msg) => Queue.offerUnsafe(queue, message);
        const kept = new Map<string, KeptFile>();
        let current = args;
        let jumped: number | null = null;
        const editor = createEditor(node, {
          text: args.adoptions[args.binding]?.text ?? "",
          filename: args.name,
          keys: args.keys,
          readOnly: args.readOnly,
          onChange: (text) => send(Msg.Typed({ binding: current.binding, text })),
        });
        // Where the reader was in the file open as the page went away, for the next page to
        // put them back once it has read that file.
        const { id = "", scope } = args;
        const placeAtom = FileEditorPlace.family({ id, scope });
        let place = registry.get(placeAtom);
        const arrive = ({ binding, ready }: typeof args) => {
          if (!ready || place?.binding !== binding) return;
          editor.place = place;
          place = undefined;
        };
        const leave = () => {
          const { binding, ready } = current;
          if (ready) registry.set(placeAtom, { binding, ...editor.place });
        };
        window.addEventListener("pagehide", leave);
        arrive(args);
        for (const [binding, recovery] of Object.entries(args.adoptions)) {
          if (binding !== args.binding) kept.set(binding, editor.keep(recovery.text));
        }
        const returnToEditor = () => {
          Focus.to(editor.contentDOM, "return");
          editor.revealCaret();
        };

        // Under a finger, focus in the words would raise the keyboard over the line the
        // link names, so focus stays on `view` until the user taps to edit.
        const stopLanding = onLocationChange((at) => {
          if (!at || at !== view) return;
          if (matchMedia("(pointer: coarse)").matches) editor.revealCaret();
          else returnToEditor();
        });
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            window.removeEventListener("pagehide", leave);
            leave();
            stopLanding();
            editor.destroy();
          }),
        );

        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            const { binding: shown } = next;
            if (current.binding !== shown) {
              kept.set(current.binding, editor.suspend());
              editor.resume(
                kept.get(shown) ?? editor.keep(next.adoptions[shown]?.text ?? ""),
                next.name,
              );
              kept.delete(shown);
            }
            if (current.adoptions !== next.adoptions) {
              for (const [binding, adoption] of Object.entries(next.adoptions)) {
                if (current.adoptions[binding]?.id === adoption.id) continue;
                if (shown === binding) {
                  if (adoption.kind === "follow") editor.follow(adoption.text);
                  else if (adoption.kind === "choose") editor.choose(adoption.text);
                  else editor.value = adoption.text;
                } else {
                  const retained = kept.get(binding);
                  if (retained) kept.set(binding, followKept(retained, adoption.text));
                }
              }
            }
            arrive(next);
            editor.keys = next.keys;
            editor.readOnly = next.readOnly;
            editor.placeholder = next.placeholder;
            editor.setLabel(next.name);
            if (next.returned !== null && current.returned !== next.returned)
              returnToEditor();
            if (next.jump && next.jump.id !== jumped) {
              jumped = next.jump.id;
              if (next.jump.line && next.ready) editor.goToLine(next.jump.line);
              send(Msg.Jumped({ id: jumped }));
            }
            current = next;
          }),
        );
      }),
    ),
);

const CompareVersions = Mount.make(
  "CompareFileVersions",
  { args: { text: Schema.String, original: Schema.String, filename: Schema.String } },
  (node: HTMLElement, { text, original, filename }, changes) =>
    Effect.gen(function* () {
      const editor = createEditor(node, {
        text,
        original,
        filename,
        readOnly: true,
        label: "Compare versions",
        description: "Read only. Removed: on disk. Added: draft.",
      });
      yield* Effect.addFinalizer(() => Effect.sync(editor.destroy));
      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          editor.value = next.text;
          editor.setLabel(next.filename);
          editor.setConflict(next.original);
        }),
      );
      return Component.noop;
    }),
);

const CHOICE_KEYS = {
  ArrowUp: "Previous choice",
  ArrowDown: "Next choice",
  Home: "First choice",
  End: "Last choice",
};
const MENU_CHOICES = [
  { label: "Compare", message: Msg.Compare() },
  { label: "Save draft", message: Msg.SaveDraft() },
  { label: "Use file version", message: Msg.UseFile() },
];

function draw(h: Html.H<Msg>, model: Model, props: Props) {
  const { open, menuOpen, choice } = model;
  // The status's choices popover, named by an id no other editor gives its own.
  const choicesId = h.id("choices");
  const { id = "", writable } = props;
  const comparedId = `${id}--compared`;
  const { latest, failure, base, comparing, generation } = open;
  const busy = open.request !== null && writable;
  const name = label(props, open);
  const folders = name.slice(0, name.lastIndexOf("/") + 1);
  // Words no save is about to put in the file, in whichever file the reader left them.
  const unsaved = [open, ...Object.values(model.closed)].some(
    (file) => file.latest !== null || ((file.failure || file.slow) && dirty(file)),
  );
  const retryable = Boolean(failure && !latest && writable);
  const status = latest
    ? ""
    : failure
      ? base
        ? "Not saved"
        : "Unavailable"
      : open.slow
        ? "Saving changes…"
        : writable && base
          ? "Auto-saves"
          : "";
  // The file's name, its lines and the comparison are words a comment can quote
  // (`data-lf-said`); the status and the menu are controls.
  // Save stands on the widget and on the editor's text, where it comes before the keys
  // the text claims (`BindEditor`).
  const fileKeys: RenderedKeys<Msg> = {
    title: "In a file editor",
    at: "host",
    rows: [
      {
        id: "file.save",
        keys: ["Mod+s"],
        title: retryable ? "Retry" : "Save",
        when: writable,
        message: Msg.SavePressed(),
      },
    ],
  };
  const menuKeys: RenderedKeys<Msg> = {
    title: "In the file’s conflict menu",
    rows: [
      ...ChoiceKey.literals.map((key, index) => ({
        id: `file.choice.${key.toLowerCase()}`,
        keys: [key],
        title: CHOICE_KEYS[key],
        repeat: index < 2,
        message: Msg.MoveChoice({ key }),
      })),
      {
        id: "file.choice.close",
        keys: ["Escape"],
        title: "close",
        message: Msg.CloseMenu(),
      },
      {
        id: "file.choice.leave-forward",
        keys: ["Tab"],
        title: "leave forward",
        native: true,
        message: Msg.LeaveMenu(),
      },
      {
        id: "file.choice.leave-backward",
        keys: ["Shift+Tab"],
        title: "leave backward",
        native: true,
        message: Msg.LeaveMenu(),
      },
    ],
  };
  return withKeys(h, fileKeys, (keys) =>
    h.div
      .class(
        `lf-file-editor-view lf-ui${unsaved ? " lf-file-editor-unsaved" : ""}${comparing ? " lf-file-editor-split" : ""}${props.bindings.length > 1 ? "" : " lf-file-editor-one"}${isProse(name) ? " lf-file-editor-prose" : ""}`,
      )
      .attr("data-lf-gen", "1")
      .attr("data-lf-address", open.binding)
      .children(
        model.initialRead === "waiting" &&
          Tell(h, { key: "busy", props: { busy: true } }),
        h.div.class("lf-file-editor-head").children(
          h.span
            .class("lf-file-editor-name")
            .attr("data-lf-said", "")
            .children(
              folders &&
                h.span
                  .class("lf-file-editor-folders")
                  .children(folders.split(/(?<=\/)/).flatMap((part) => [part, h.wbr])),
              h.span.children(name.slice(folders.length)),
            ),
          h.span
            .attrs(controlAttributes("span", "lf-file-editor-status"))
            .attr("title", failure?.message)
            .children(
              status,
              retryable ? "\u00a0" : "",
              buttonView(
                h,
                "symbol",
                "lf-file-editor-retry",
                undefined,
                { key: "retry", action: "retry", detail: [failure?.message] },
                (press) =>
                  press
                    .attr("hidden", retryable ? undefined : "")
                    .attr("aria-description", failure?.message)
                    .attr("aria-disabled", busy ? "true" : undefined)
                    .on("click", Msg.RetryPressed())
                    .on("focusin", Msg.FocusedStatus({ on: "retry" }))
                    .on("focusout", Msg.LeftStatus()),
              ),
              buttonView(
                h,
                "inline",
                "lf-file-editor-conflict",
                undefined,
                { key: "conflict" },
                (press) =>
                  press
                    .ref(Conflict)
                    .attr("data-lf-tone", "warn")
                    .attr("hidden", latest ? undefined : "")
                    .attr("popovertarget", choicesId)
                    .attr("aria-haspopup", "menu")
                    // Leaf's native layer stack updates this attribute with the popover.
                    .attr("aria-expanded", "false")
                    .attr("tabindex", menuOpen ? "-1" : undefined)
                    .on("focusin", Msg.FocusedStatus({ on: "conflict" }))
                    .on("focusout", Msg.LeftStatus())
                    .children(
                      "Changed on disk",
                      symbolSvg(h, "down", "lf-file-editor-symbol"),
                    ),
              ),
            ),
        ),
        withKeys(h, menuKeys, (menu) =>
          menu
            .scope(h.div)
            .attrs(controlAttributes("div", "lf-file-editor-choices lf-popover"))
            .ref(MenuRef)
            .attr("id", choicesId)
            .attr("popover", "auto")
            .attr("role", "menu")
            .attr("aria-label", "The file changed on disk")
            .on("toggle", ({ open }) => Msg.MenuChanged({ open }))
            .children(
              MENU_CHOICES.map(({ label, message }, index) =>
                buttonView(
                  h,
                  "word",
                  "",
                  undefined,
                  { key: `choice:${index}` },
                  (press) =>
                    press
                      .ref(Choice.at(String(index)))
                      .attr("tabindex", choice === index ? "0" : "-1")
                      .attr("role", index === 0 ? "menuitemcheckbox" : "menuitem")
                      .attr(
                        "aria-checked",
                        index === 0 ? (comparing ? "true" : "false") : undefined,
                      )
                      .attr("aria-controls", index === 0 ? comparedId : undefined)
                      .on("focus", Msg.ChoiceFocused({ index }))
                      .on("click", message)
                      .children(label),
                ),
              ),
            ),
        ),
        h.div
          .class("lf-file-editor-edit")
          .attr("data-lf-said", "")
          .on("focusout", Msg.Rested({ binding: open.binding, generation }))
          .onMount(
            BindEditor({
              // Named, so a reload puts the reader back in the same file's text.
              keys: { ...keys.field, "data-lf-carry": open.binding },
              id: props.id,
              scope: props.scope,
              binding: open.binding,
              name,
              adoptions: model.adoptions,
              readOnly: !base || !writable,
              placeholder: base
                ? ""
                : (failure?.message ?? (open.loading ? "Loading file…" : "")),
              jump: model.opening ? null : model.jump,
              ready: base !== null,
              returned: model.returned,
            }),
          ),
        h.div
          .class("lf-file-editor-compared")
          .attr("data-lf-said", "")
          .attr("id", comparedId)
          .attr("hidden", comparing ? undefined : "")
          .children(
            h.p
              .class("lf-file-editor-legend")
              .children("Removed: on disk · Added: draft"),
            comparing &&
              latest &&
              h.div
                .key(open.binding)
                .class("lf-file-editor-comparison")
                .onMount(
                  CompareVersions({
                    text: open.text,
                    original: latest.text,
                    filename: name,
                  }),
                ),
          ),
      ),
  );
}

const FileEditorHostProps = Schema.Struct(widgetProps);

type BoundFilesReading = {
  readonly bindings: Props["bindings"];
  readonly labels: Props["labels"];
  readonly writable: boolean;
  readonly drafts: NonNullable<Props["drafts"]>;
};

const sameBoundFiles = (a: BoundFilesReading, b: BoundFilesReading) =>
  a.writable === b.writable &&
  a.bindings.length === b.bindings.length &&
  a.bindings.every((binding, index) => binding === b.bindings[index]) &&
  a.bindings.every(
    (binding) =>
      a.labels[binding] === b.labels[binding] &&
      a.drafts[binding] === b.drafts[binding],
  );

const BoundFiles = UiAtom.family(
  Atom.family(
    ({
      id,
      source,
    }: {
      readonly id: string;
      readonly source: string;
    }): Atom.Atom<BoundFilesReading> =>
      Atom.make((get): BoundFilesReading => {
        const [first, ...rest] = new Set(source.split(/\s+/).filter(Boolean));
        if (!first) throw new Error("file editor needs its binding");
        const bindings: Props["bindings"] = [first, ...rest];
        const writable = boundFile(get, first).writable;
        const labels = Object.fromEntries(
          bindings.map((binding) => [binding, boundFile(get, binding).label]),
        );
        const drafts: Record<string, object> = {};
        if (id && writable) {
          for (const binding of bindings) {
            const payload = get(
              LeafDraft.family({ id, verb: "file", unit: binding }),
            )?.payload;
            if (payload) drafts[binding] = payload;
          }
        }
        return { bindings, labels, writable, drafts };
      }).pipe(Atom.withEquality(sameBoundFiles)),
  ),
  { name: "lf-file-editor/BoundFiles" },
);

const FileEditorHost = Component.provide(
  Html.component({
    name: "FileEditorHost",
    props: FileEditorHostProps,
    model: Schema.Null,
    message: Schema.Never,
    reads: {
      bound: {
        provider: BoundFiles,
        select: (_model, props) => ({
          id: props.id ?? "",
          source: props.attrs.source ?? "",
        }),
      },
      place: {
        provider: FileEditorPlace,
        select: (_model, props) => props,
      },
    },
  }).make({
    init: () => null,
    update: {},
    view: (h) => {
      const bound = h.reads.bound;
      return renderHost(h, (root) =>
        root.children(
          FileEditor(h, {
            key: "editor",
            props: {
              ...(h.props.id !== undefined && { id: h.props.id }),
              ...(h.props.scope !== undefined && { scope: h.props.scope }),
              bindings: bound.bindings,
              left: h.reads.place?.binding,
              labels: bound.labels,
              // A read-only sample never takes the user's edits
              // (records/widget-descriptors.ts), and a save isn't an action that
              // the sample's read-only controller would refuse.
              writable: bound.writable && !h.props.readonly,
              drafts: bound.drafts,
            },
          }),
        ),
      );
    },
  }),
  [KeepWordsLayer],
);

export default FileEditorHost satisfies WidgetComponent;
