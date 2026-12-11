/* The explicitly bound UTF-8 files `binding` names, one open at a time. Their
 * authoritative bytes live on disk, outside Leaf's event log; this owner keeps only
 * each file's editing buffer, acknowledged file revision and recoverable tab-local
 * draft. CodeMirror owns editing mechanics.
 *
 * The draft is tab-local because the file on disk is what tabs share: every tab
 * autosaves to it within half a second, and a copy shared across tabs would set two
 * live buffers against one file with no log to settle between them. The draft only
 * has to survive this tab's reloads, including the forced one when Leaf's layer
 * changes, which is what lets the editor say the draft is kept. A save can reach the
 * file while its answer never reaches the tab, as when a reload cancels the request, so
 * until a save is answered the draft also records the text it sent, and leaving the
 * page asks first; a read or a stale answer that then finds that text on disk takes it
 * as the version the draft stands over. Rejected: keeping the draft without that text,
 * since the read then takes the save's words as a write from elsewhere, and the line
 * merge puts them in place of a reader's later typing, or calls the reader's own save
 * a conflict.
 *
 * The editor holds its files as its `files` output, each named by the label the
 * page's server gives it and keyed by its binding, with the open one `current`, so a
 * navigator beside it lists them, and the open file's name and its text as the reader
 * has it, saved or not, as its `text` output, so a reading bound to it, such as a
 * Markdown preview, follows their typing once it rests (`heldText`). Both are
 * published through `WidgetOutput` (`filesOf`, `textOf`). A reveal of a
 * binding (`Navigate`, a link to `#<editor>:<binding>`) opens that file. Which
 * file is open is how this tab looks at the files, not a change to them, so it enters
 * no log; a reload opens the one its address names, else the first. Each file keeps
 * its own text, selection, history and scroll while another is open, and leaving a
 * file saves what it holds at once. A file the reader has left settles its requests as
 * the open one does; a failure or conflict there is announced by the file's name and
 * stands in the status when it is opened.
 *
 * Autosave serializes snapshots, retaining later typing while each receipt adopts
 * exactly the submitted snapshot. A clean editor follows external revisions through
 * CodeMirror transactions. A dirty one takes in an external revision that changed only
 * lines apart from the draft's, as a line merge would, so an agent writing one part of
 * a file while the reader types in another meets no conflict however the two requests
 * interleave; changes to the same or adjacent lines retain both versions for explicit
 * review. Either way the version taken in starts the file's undo history afresh, open
 * or kept (editor.js, `writeFromElsewhere`), and the lines it changed stay marked until
 * the next such version or the reader's edit of them (editor.js, `written`), so a
 * reader whose file an agent edited sees where; a file's first reading marks nothing.
 * The editor reads the open file when it connects, when the tab is shown again, when
 * the reader opens it and when the page's state stamps its binding anew
 * (`boundFile().run`). A read asked for while another request on that file is in
 * flight, while a conflict holds it, or while a failure holds it with a draft or a
 * save whose answer was lost, stays owed until a later read or save covers it; a
 * clean file whose last request failed, as before the page bound it, reads again.
 * At rest, a writable editor shows a quiet "Auto-saves" cue in the header's fixed
 * status slot once its file is loaded, and ordinary fast writes make no status
 * transition. A write pending for one second shows "Saving changes…" in that same slot
 * until the newest buffer is acknowledged. A failure and a conflict stand in that same
 * slot, so the editor's top and height measure the same in every state (`browser/AGENTS.md`, "The page holds still under the user's aim"). A
 * failure reads "Not saved" beside Retry, a symbol, with the error as the status's
 * tooltip and Retry's description. A conflict reads "Changed on disk", an inline press
 * in the warning's tone, opening a small menu of its choices: Compare, Save draft, Use
 * file version.
 * A Save draft that fails keeps that control, since Save draft is the retry and the
 * other choices still stand; it then reads "Not saved", the slot's one line having
 * no room for both, with the error as its description. Where no file
 * could be read at all, the status reads "Unavailable" and the empty editor shows
 * why, as its placeholder. The page waits to present until the file it opens with
 * is read, so the text and the gutter's width are there when the reader first has
 * the page. A local page's read answers well within a second. Once a first read
 * has waited that second, as on leaf.page while a visitor's container starts, the
 * placeholder says "Loading file…" until the read answers and the page presents
 * without the file, whose text then lands as an arrival; the page's own controls
 * and the names in its state don't wait for a server that is still starting.
 * Rejected: the word in the status slot, which sits at the header's far end from
 * the empty line the reader looks at; and never holding the page for the file,
 * since a file of a hundred lines widens the gutter under the reader as it lands.
 * The comparison of both versions opens below the editor only on the reader's
 * Compare, and shares the editing room with it. Rejected: a pane below
 * the editor holding the error, the choices and the comparison, which took the
 * editor's room as each problem arrived, and room held empty for that pane, which
 * every reader would pay for the rare one who meets a conflict. Each failure and
 * conflict is announced once as it arrives. The compared disk version stays fixed for
 * the reader's choice; saving the draft checks that revision again. An in-document
 * move retains the editor, its history and in-flight receipt. Removing the component
 * closes its editor and listeners. Reattaching it recovers drafts and settles any
 * submitted text through a fresh read, as a reload does. A new line reveal replaces
 * a pending reveal. The displaced promise settles without moving the caret.
 */
import {
  Atom,
  Command,
  Component,
  Effect,
  Html,
  HtmlCommand,
  HtmlSubscription,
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
  defineWidget,
  declare,
  HoldPresentation,
  Kept,
  Contribute,
  Announce,
  ReadFile,
  SaveFile,
  WidgetOutput,
  asReadingRegion,
  widgetProps,
} from "/runtime/effect-widget.js";
import { boundFile, focusDestination, onCurrentLocation } from "/runtime/widget-api.js";
import {
  actionPress,
  offerAttributes,
  pressAttributes,
} from "/runtime/lib/controls.js";
import { listenEvents, noop } from "/runtime/lib/effect-helpers.js";
import { describeFailure } from "/runtime/lib/exception.js";
import { iconSvg } from "/runtime/lib/icon-paths.js";
import { createEditor, followKept, mergeFileText, type KeptFile } from "./editor.js";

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
const Failure = Schema.Struct({
  kind: Schema.Literals(["read", "save"]),
  message: Schema.String,
  replace: Schema.Boolean,
});
const ReturnFrom = Schema.NullOr(Schema.Literals(["retry", "conflict"]));
const Request = Schema.Struct({
  id: Schema.Number,
  kind: Schema.Literals(["read", "save"]),
  replace: Schema.Boolean,
  lost: Schema.NullOr(Schema.String),
  owedBefore: Schema.Boolean,
  generation: Schema.Number,
  returnFrom: ReturnFrom,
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
  recovering: Schema.Boolean,
  generation: Schema.Number,
});
const Adoption = Schema.Struct({
  text: Schema.String,
  kind: Schema.Literals(["replace", "follow"]),
});
type OpenFile = typeof OpenFile.Type;
type Snapshot = typeof Snapshot.Type;
type Request = typeof Request.Type;
type ReturnFrom = typeof ReturnFrom.Type;
const Props = Schema.Struct({
  id: Schema.optional(Schema.String),
  scope: Schema.optional(Schema.String),
  bindings: Schema.NonEmptyArray(Schema.String),
  labels: Schema.Record(Schema.String, Schema.NullOr(Schema.String)),
  writable: Schema.Boolean,
  kept: widgetProps.kept,
});
type Props = typeof Props.Type;
const Jump = Schema.Struct({ id: Schema.Number, line: Schema.NullOr(Schema.Number) });
const Model = Schema.Struct({
  open: OpenFile,
  closed: Schema.Record(Schema.String, OpenFile),
  opening: Schema.Boolean,
  initialRead: Schema.Literals(["waiting", "loading", "done"]),
  adoptions: Schema.Record(Schema.String, Adoption),
  jump: Schema.NullOr(Jump),
  sequence: Schema.Number,
  typing: Schema.Boolean,
  heldText: Schema.NullOr(Schema.String),
  returned: Schema.NullOr(Schema.Number),
  visible: Schema.NullOr(Schema.Boolean),
  menuOpen: Schema.Boolean,
  choice: Schema.Number,
  choicesId: Schema.String,
});
let nextChoicesId = 0;
type Model = typeof Model.Type;
const ChoiceKey = Schema.Literals(["ArrowUp", "ArrowDown", "Home", "End"]);
export const FileEditorMessage = UiSchema.TaggedEnum({
  Typed: { binding: Schema.String, text: Schema.String },
  Rested: { binding: Schema.String, generation: Schema.Number },
  SavePressed: {},
  RetryPressed: {},
  FileChanged: { binding: Schema.String },
  VisibilityChanged: { visible: Schema.Boolean },
  RequestedFile: { binding: Schema.String, jump: Jump },
  Read: { binding: Schema.String, current: Snapshot, returnFocus: Schema.Boolean },
  Saved: { binding: Schema.String, saved: SaveResult, returnFocus: Schema.Boolean },
  RequestFailed: {
    binding: Schema.String,
    message: Schema.String,
    returnFocus: Schema.Boolean,
  },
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

const dirty = (file: OpenFile) => file.base !== null && file.text !== file.base.text;
const unsettled = (file: OpenFile) =>
  dirty(file) || file.latest !== null || file.sent !== null;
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

function initialFile(binding: string, draft: typeof Draft.Type | undefined): OpenFile {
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
    recovering: Boolean(draft),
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

// The drafts the tab kept, by binding, as it holds them. The editor takes up those
// of the files it names where it may write them, and the Model answers for those
// from then on; every other one stays the tab's.
const keptRecord = ({ kept }: Props): Record<string, unknown> =>
  typeof kept?.drafts === "object" && kept.drafts !== null ? { ...kept.drafts } : {};
const takesUp = ({ bindings, writable }: Props, binding: string) =>
  writable && bindings.includes(binding);

// What the tab keeps (`Kept`): the words of each file that are not yet the
// file's own, by binding, so a reload gives them back. Leaf keeps the record an entry
// to a key, so a keystroke writes the open file's draft alone, whatever the other
// files hold. A draft the editor didn't take up is given as the tab holds it, so the
// words come back when the file does, or when the editor may write it again.
export const draftsOf = ({ open, closed }: Model, props: Props) => ({
  ...Object.fromEntries(
    Object.entries(keptRecord(props)).filter(([binding]) => !takesUp(props, binding)),
  ),
  ...Object.fromEntries(
    [open, ...Object.values(closed)].flatMap((file) =>
      file.base && unsettled(file)
        ? [[file.binding, { base: file.base, text: file.text, sent: file.sent }]]
        : [],
    ),
  ),
});

const sameDraftState = (a: Model, b: Model) => {
  const entryOf = (file: OpenFile) =>
    file.base && (unsettled(file) || file.recovering) ? file : null;
  const filesA = [a.open, ...Object.values(a.closed)];
  const filesB = [b.open, ...Object.values(b.closed)];
  if (filesA.length !== filesB.length) return false;
  for (const fa of filesA) {
    const fb = fileFor(b, fa.binding);
    if (!fb) return false;
    const da = entryOf(fa);
    const db = entryOf(fb);
    if (da === null && db === null) continue;
    if (da === null || db === null) return false;
    if (
      da.base !== db.base ||
      da.text !== db.text ||
      da.sent !== db.sent ||
      da.recovering !== db.recovering
    )
      return false;
  }
  return true;
};

const keepDrafts = (before: Model, after: Model, props: Props) =>
  props.id && !sameDraftState(before, after)
    ? [
        Kept.set(
          { id: props.id, name: "drafts", tag: "lf-file-editor", scope: props.scope },
          draftsOf(after, props),
        ),
      ]
    : [];

// The drafts the editor takes up, by binding.
const keptDrafts = (props: Props) =>
  Object.fromEntries(
    Object.entries(keptRecord(props)).flatMap(([binding, kept]) =>
      takesUp(props, binding)
        ? Option.match(decodeDraft(kept), {
            onNone: () => [],
            onSome: (draft) => [[binding, draft] as const],
          })
        : [],
    ),
  );

const announce = (words: string) => Announce.make({ words }).pipe(Command.asNoop);

const Status = Html.ref("FileEditor.status", "span");
export const SayPreview = Command.make("RefreshFileStatusPreview", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const status = Option.getOrNull(yield* refs.lookup(Status));
    if (typeof status?.dispatchEvent === "function")
      status.dispatchEvent(
        new CustomEvent("lf-preview", { bubbles: true, composed: true }),
      );
    return Component.noop;
  }),
);

export const WaitForFile = Command.make(
  "WaitForFile",
  {
    args: { binding: Schema.String, id: Schema.Number },
    group: ["binding"],
  },
  (args) => Effect.as(Effect.sleep(SECOND), Msg.Waited(args)),
);

// Whether focus stands on the editor's `from` control, read in the file Command's
// reply, before its message can hide the control. The editor is the one its id names.
const focusOnStatus = (id: string, from: ReturnFrom) => {
  if (from === null) return false;
  let at = document.activeElement;
  while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
  return Boolean(
    at?.matches(`.lf-file-editor-${from}`) && at.closest("lf-file-editor")?.id === id,
  );
};

const failed = (binding: string, returnFocus: () => boolean) => (error: Error) =>
  Msg.RequestFailed({
    binding,
    message: describeFailure(error),
    returnFocus: returnFocus(),
  });
const readFile = (binding: string, returnFocus: () => boolean) =>
  Command.match(ReadFile.make({ binding }), {
    onSuccess: (current) => Msg.Read({ binding, current, returnFocus: returnFocus() }),
    onFailure: failed(binding, returnFocus),
  });
const saveFile = (
  binding: string,
  revision: string,
  text: string,
  returnFocus: () => boolean,
) =>
  Command.match(SaveFile.make({ binding, revision, text }), {
    onSuccess: (saved) => Msg.Saved({ binding, saved, returnFocus: returnFocus() }),
    onFailure: failed(binding, returnFocus),
  });
type FileCommand = ReturnType<
  | typeof announce
  | typeof SayPreview.make
  | typeof WaitForFile.make
  | typeof readFile
  | typeof saveFile
>;

function begin(
  model: Model,
  file: OpenFile,
  props: Props,
  kind: Request["kind"],
  {
    replace = false,
    returnFrom = null,
    retry = false,
  }: {
    replace?: boolean;
    returnFrom?: ReturnFrom;
    retry?: boolean;
  } = {},
): { model: Model; commands: FileCommand[] } {
  const saving = kind === "save";
  const against = replace ? (file.latest ?? file.base) : file.base;
  if (saving) {
    if (
      !props.writable ||
      file.request ||
      !against ||
      (file.failure && !retry) ||
      (file.latest && !replace) ||
      !(dirty(file) || (replace && file.latest))
    )
      return { model, commands: [] };
  } else if (
    file.request ||
    (!retry && (file.latest || (file.failure && (dirty(file) || file.sent !== null))))
  ) {
    return { model: withFile(model, { ...file, owed: true }), commands: [] };
  }

  const { binding } = file;
  const request: Request = {
    id: model.sequence + 1,
    kind,
    replace,
    lost: file.sent,
    owedBefore: file.owed,
    generation: file.generation,
    returnFrom,
  };
  const next = { ...file, request, owed: false, sent: saving ? file.text : file.sent };
  const returnFocus = () => focusOnStatus(props.id ?? "", returnFrom);
  const commands: FileCommand[] =
    saving && against
      ? [saveFile(binding, against.revision, file.text, returnFocus)]
      : [readFile(binding, returnFocus)];
  if (saving ? !file.slow : !file.base)
    commands.push(WaitForFile.make({ binding, id: request.id }));
  return { model: withFile({ ...model, sequence: request.id }, next), commands };
}

function retry($: Update, returnFrom: ReturnFrom) {
  const file = $.model.open;
  const replace = file.failure?.replace === true;
  // Read to settle a lost save before replacing its submitted words with a second send.
  const kind =
    file.failure?.kind === "save" &&
    file.sent === null &&
    (dirty(file) || (replace && file.latest))
      ? "save"
      : "read";
  const next = begin($.model, file, $.props, kind, {
    retry: true,
    replace,
    returnFrom,
  });
  return $.set(next.model).run(
    ...next.commands,
    ...keepDrafts($.model, next.model, $.props),
  );
}

function adopt(file: OpenFile, base: Snapshot, text: string): OpenFile {
  return { ...file, base, latest: null, text };
}

function merge(file: OpenFile, current: Snapshot): OpenFile {
  const text = file.base && mergeFileText(file.base.text, file.text, current.text);
  return text === null ? { ...file, latest: current } : adopt(file, current, text);
}

// Arrange the next request only after settling the old one. The revision of a
// receipt is the submitted snapshot's, even if the reader has typed newer words.
function ended(
  $: Update,
  file: OpenFile,
  next: OpenFile,
  returnFocus: boolean,
  adoption?: typeof Adoption.Type,
) {
  const { model, props } = $;
  const open = model.open.binding === file.binding;
  const slow = next.slow && dirty(next) && !next.failure && !next.latest;
  const settled = {
    ...next,
    slow,
    loading: false,
    request: null,
    comparing: Boolean(next.latest && next.comparing),
  };
  const commands: (FileCommand | Command.Interrupt)[] = [
    Command.interrupt(WaitForFile, { binding: file.binding }),
  ];
  if (open && next.slow && !slow && !settled.failure && !settled.latest)
    commands.push(announce("Changes saved."));
  // Each failed request is news. A disk version already announced is still the
  // same conflict until its revision changes.
  if (settled.failure) {
    commands.push(
      announce(
        open
          ? `${settled.failure.message}${dirty(settled) ? " The draft is kept." : ""}`
          : `${label(props, settled)} was not saved: ${settled.failure.message} The draft is kept.`,
      ),
    );
  } else if (
    !settled.failure &&
    settled.latest &&
    (file.failure || file.latest?.revision !== settled.latest.revision)
  ) {
    commands.push(
      announce(
        open
          ? "The file changed on disk. The draft is kept."
          : `${label(props, settled)} changed on disk. The draft is kept.`,
      ),
    );
  }
  if (open && file.failure?.message !== settled.failure?.message)
    commands.push(SayPreview.make());

  let updated = withFile(model, settled);
  if (adoption)
    updated = {
      ...updated,
      adoptions: { ...updated.adoptions, [file.binding]: adoption },
    };
  if (file.binding === props.bindings[0]) updated = { ...updated, initialRead: "done" };
  if (open) {
    updated = {
      ...updated,
      opening: false,
      heldText: model.typing ? model.heldText : published(settled),
      returned:
        returnFocus &&
        file.request &&
        (file.request.returnFrom === "retry"
          ? !settled.failure || Boolean(settled.latest)
          : !settled.latest)
          ? file.request.id
          : model.returned,
    };
  }
  // An owed read has priority over another save, provided the draft isn't held by
  // a conflict or failure. The delay for later typing is still independent.
  const follow = settled.owed
    ? begin(updated, settled, props, "read")
    : begin(updated, settled, props, "save");
  return $.set(follow.model).run(
    ...commands,
    ...follow.commands,
    ...keepDrafts(model, follow.model, props),
  );
}

const MenuRef = Html.ref("FileEditor.choices", "div");
const Conflict = Html.ref("FileEditor.conflict", "button");
const Choice = Html.ref("FileEditor.choice", "button");
const focusChoice = (index: number) =>
  HtmlCommand.focus(Choice.at(String(index)), noop);

// Hide the native popover and return through the control that opened it. Tab keeps
// its native default, so it can leave the menu in either direction.
const CloseChoices = Command.make(
  "CloseFileChoices",
  { args: { restore: Schema.Boolean } },
  ({ restore }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const menu = Option.getOrNull(yield* refs.lookup(MenuRef));
      if (menu?.matches(":popover-open")) menu.hidePopover();
      if (restore) {
        const control = Option.getOrNull(yield* refs.lookup(Conflict));
        if (control && !control.hidden) focusDestination(control, "return");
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
    output: {
      provider: WidgetOutput,
      optional: true,
      report: (model, props) => ({
        files: filesOf(model, props),
        text: textOf(model, props),
      }),
    },
  },
}).make({
  init: ($) => {
    const { props } = $;
    const [binding, ...bindings] = props.bindings;
    const drafts = keptDrafts(props);
    let model: Model = {
      open: initialFile(binding, drafts[binding]),
      closed: Object.fromEntries(
        bindings.map((key) => [key, initialFile(key, drafts[key])]),
      ),
      opening: true,
      initialRead: "waiting",
      jump: null,
      sequence: 0,
      typing: false,
      heldText: drafts[binding]?.text ?? null,
      adoptions: Object.fromEntries(
        Object.entries(drafts).map(([key, { text }]) => [
          key,
          { kind: "replace", text },
        ]),
      ),
      returned: null,
      visible: null,
      menuOpen: false,
      choice: 0,
      choicesId: `lf-file-choices-${++nextChoicesId}`,
    };
    const commands: FileCommand[] = [];
    for (const file of [
      model.open,
      ...Object.values(model.closed).filter((file) => file.recovering),
    ]) {
      const next = begin(model, file, props, "read");
      model = next.model;
      commands.push(...next.commands);
    }
    return $.set(model).run(...commands);
  },
  subscriptions: ({ model }) => [
    watchFile(model.open.binding),
    (unsettled(model.open) || Object.values(model.closed).some(unsettled)) &&
      protectDraft,
    HtmlSubscription.onVisibility((visible) => Msg.VisibilityChanged({ visible })),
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
      return $.set(updated).run(...keepDrafts($.model, updated, $.props));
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
      return $.set(next.model).run(
        ...next.commands,
        ...keepDrafts($.model, next.model, $.props),
      );
    },
    SavePressed: ($) => {
      if ($.model.open.failure) return retry($, null);
      const next = begin($.model, $.model.open, $.props, "save");
      return $.set(next.model).run(
        ...next.commands,
        ...keepDrafts($.model, next.model, $.props),
      );
    },
    RetryPressed: ($) => retry($, "retry"),
    FileChanged: ($, { binding }) => {
      const file = $.model.open;
      if (file.binding !== binding) return $;
      const next = begin($.model, file, $.props, "read");
      return $.set(next.model).run(...next.commands);
    },
    VisibilityChanged: ($, { visible }) => {
      const model = { ...$.model, visible };
      if ($.model.visible === null) return $.set(model);
      if ($.model.visible === visible) return $;
      const next = begin(model, model.open, $.props, visible ? "read" : "save");
      return $.set(next.model).run(
        ...next.commands,
        ...keepDrafts($.model, next.model, $.props),
      );
    },
    RequestedFile: ($, { binding, jump }) => {
      const { model, props } = $;
      const file = fileFor(model, binding);
      if (!file) return $;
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
      };
      const saved = begin(switched, model.open, props, "save");
      const opened = begin(saved.model, file, props, "read");
      const final = {
        ...opened.model,
        opening: opened.model.open.request !== null,
      };
      return $.set(final).run(
        ...saved.commands,
        ...opened.commands,
        ...keepDrafts(model, final, props),
        CloseChoices.make({ restore: false }),
        SayPreview.make(),
      );
    },
    Read: ($, { binding, current, returnFocus }) => {
      const file = fileFor($.model, binding);
      if (!file?.request) return $;
      let next: OpenFile;
      let adoption: typeof Adoption.Type | undefined;
      if (
        !file.base ||
        (!file.recovering &&
          !unsettled(file) &&
          file.request.generation === file.generation)
      ) {
        next = adopt(file, current, current.text);
        adoption = { text: current.text, kind: file.base ? "follow" : "replace" };
      } else if (
        current.text === file.text ||
        current.revision === file.base.revision ||
        current.text === file.sent
      ) {
        next = { ...file, base: current, latest: null };
      } else {
        next = merge(file, current);
        if (!next.latest) adoption = { text: next.text, kind: "follow" };
      }
      return ended(
        $,
        file,
        { ...next, recovering: false, sent: null, failure: null },
        returnFocus,
        adoption,
      );
    },
    Saved: ($, { binding, saved, returnFocus }) => {
      const file = fileFor($.model, binding);
      if (!file?.request) return $;
      const { replace, lost, owedBefore } = file.request;
      let next: OpenFile = { ...file, sent: null, failure: null };
      let adoption: typeof Adoption.Type | undefined;
      if (!("refused" in saved)) {
        next = { ...next, base: saved, latest: null };
      } else if (saved.current) {
        const current = saved.current;
        if (current.text === file.sent || current.text === lost)
          next = { ...next, base: current, latest: null };
        else if (replace) next = { ...next, latest: current };
        else {
          next = merge(next, current);
          if (!next.latest) adoption = { text: next.text, kind: "follow" };
        }
      } else {
        next = {
          ...next,
          owed: next.owed || owedBefore,
          failure: { kind: "save", message: saved.refused, replace },
        };
      }
      return ended($, file, next, returnFocus, adoption);
    },
    RequestFailed: ($, { binding, message, returnFocus }) => {
      const file = fileFor($.model, binding);
      if (!file?.request) return $;
      const { kind, replace, owedBefore } = file.request;
      return ended(
        $,
        file,
        {
          ...file,
          owed: file.owed || (kind === "save" && owedBefore),
          failure: { kind, message, replace },
        },
        returnFocus,
      );
    },
    Waited: ($, { binding, id }) => {
      const file = fileFor($.model, binding);
      if (file?.request?.id !== id) return $;
      if (file.request.kind === "read") {
        return $.set({
          ...withFile($.model, { ...file, loading: true }),
          initialRead:
            binding === $.props.bindings[0] && $.model.initialRead === "waiting"
              ? "loading"
              : $.model.initialRead,
        });
      }
      const next = $.set(withFile($.model, { ...file, slow: true }));
      return file === $.model.open ? next.run(announce("Saving changes.")) : next;
    },
    MenuChanged: ($, { open }) => {
      const step = $.evolve({ menuOpen: open, choice: 0 });
      return open ? step.run(focusChoice(0)) : step;
    },
    ChoiceFocused: ($, { index }) => $.evolve({ choice: index }),
    MoveChoice: ($, { key }) => {
      const { choice } = $.model;
      const next =
        key === "Home"
          ? 0
          : key === "End"
            ? 2
            : key === "ArrowUp"
              ? Math.max(0, choice - 1)
              : Math.min(2, choice + 1);
      return $.evolve({ choice: next }).run(focusChoice(next));
    },
    CloseMenu: ($) => $.run(CloseChoices.make({ restore: true })),
    LeaveMenu: ($) => $.run(CloseChoices.make({ restore: false })),
    Compare: ($) =>
      $.evolve({ open: { ...$.model.open, comparing: !$.model.open.comparing } }).run(
        CloseChoices.make({ restore: true }),
      ),
    SaveDraft: ($) => {
      const next = begin($.model, $.model.open, $.props, "save", {
        retry: true,
        replace: true,
        returnFrom: "conflict",
      });
      return $.set(next.model).run(
        CloseChoices.make({ restore: true }),
        ...next.commands,
        ...keepDrafts($.model, next.model, $.props),
      );
    },
    UseFile: ($) => {
      const { open, sequence } = $.model;
      if (!open.latest || open.request)
        return $.run(CloseChoices.make({ restore: true }));
      const taken = {
        ...adopt(open, open.latest, open.latest.text),
        failure: null,
        recovering: false,
        comparing: false,
        slow: false,
      };
      const model = {
        ...$.model,
        open: taken,
        heldText: published(taken),
        typing: false,
        adoptions: {
          ...$.model.adoptions,
          [open.binding]: { kind: "replace", text: taken.text },
        },
        returned: sequence + 1,
        sequence: sequence + 1,
        menuOpen: false,
      } satisfies Model;
      const next = taken.owed
        ? begin(model, taken, $.props, "read")
        : { model, commands: [] };
      return $.set(next.model).run(
        CloseChoices.make({ restore: false }),
        SayPreview.make(),
        ...next.commands,
        ...keepDrafts($.model, next.model, $.props),
      );
    },
  },
  view: (h, model) => draw(h, model, h.props),
});

const BindEditor = Mount.makeStream(
  "BindFileEditor",
  {
    args: {
      labels: Props.fields.labels,
      closed: Model.fields.closed,
      binding: Schema.String,
      name: Schema.String,
      readOnly: Schema.Boolean,
      placeholder: Schema.String,
      adoptions: Model.fields.adoptions,
      jump: Schema.NullOr(Jump),
      ready: Schema.Boolean,
      returned: Model.fields.returned,
    },
  },
  (node: HTMLElement, args, changes) =>
    Stream.callback<Msg>((queue) =>
      Effect.gen(function* () {
        const host = node.closest<HTMLElement>("lf-file-editor")!;
        const send = (message: Msg) => Queue.offerUnsafe(queue, message);
        const kept = new Map<string, KeptFile>();
        let current = args;
        let revealId = 0;
        let reveal: { id: number; resolve: () => void } | null = null;
        const editor = createEditor(node, {
          text: args.adoptions[args.binding]?.text ?? "",
          filename: args.name,
          readOnly: args.readOnly,
          onChange: (text) => send(Msg.Typed({ binding: current.binding, text })),
        });
        for (const [binding, recovery] of Object.entries(args.adoptions)) {
          if (binding !== args.binding) kept.set(binding, editor.keep(recovery.text));
        }
        const returnToEditor = () => {
          focusDestination(editor.contentDOM, "return");
          editor.revealCaret();
        };

        const undeclare = declare(node, {
          lfRevealDatum(key) {
            const [binding = "", line] = key.split(":");
            if (!Object.hasOwn(current.labels, binding)) return null;
            const jump = { id: ++revealId, line: Number(line) || null };
            reveal?.resolve();
            const { resolve, promise } = Promise.withResolvers<void>();
            reveal = { id: jump.id, resolve };
            send(Msg.RequestedFile({ binding, jump }));
            return promise;
          },
          lfElementsFor(key) {
            const [binding, line] = key.split(":");
            return binding === current.binding &&
              (!Number(line) || (current.ready && editor.caretOn(Number(line))))
              ? [host]
              : [];
          },
          lfDatumLabel(key) {
            const [binding = "", line] = key.split(":");
            if (!Object.hasOwn(current.labels, binding)) return null;
            const name =
              current.labels[binding] ??
              (binding === current.binding
                ? current.name
                : current.closed[binding]?.base?.label) ??
              binding;
            return line ? `${name}, line ${line}` : name;
          },
        });

        const stopLanding = onCurrentLocation((at) => {
          if (at === host) returnToEditor();
        });
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            stopLanding();
            undeclare();
            reveal?.resolve();
            editor.destroy();
          }),
        );

        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            const { binding: shown } = next;
            if (current.binding !== shown) {
              kept.set(current.binding, editor.suspend());
              editor.resume(
                kept.get(shown) ?? null,
                next.adoptions[shown]?.text ?? "",
                next.name,
              );
              kept.delete(shown);
            }
            if (current.adoptions !== next.adoptions) {
              for (const [binding, adoption] of Object.entries(next.adoptions)) {
                if (current.adoptions[binding] === adoption) continue;
                if (shown === binding) {
                  if (adoption.kind === "follow") editor.follow(adoption.text);
                  else editor.value = adoption.text;
                } else {
                  const retained = kept.get(binding);
                  if (retained) kept.set(binding, followKept(retained, adoption.text));
                }
              }
            }
            editor.readOnly = next.readOnly;
            editor.placeholder = next.placeholder;
            editor.setLabel(next.name);
            if (next.returned !== null && current.returned !== next.returned)
              returnToEditor();
            if (reveal && next.jump?.id === reveal.id) {
              if (next.jump.line && next.ready) editor.goToLine(next.jump.line);
              reveal.resolve();
              reveal = null;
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
        description: "Read only. Removed text is on disk. Added text is the draft.",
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
  const { open, menuOpen, choice, choicesId } = model;
  const { id = "", labels, writable } = props;
  const comparedId = `${id}--compared`;
  const { latest, failure, base, comparing } = open;
  const busy = open.request !== null && writable;
  const name = label(props, open);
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
  return h.div
    .class(`lf-file-editor-view lf-ui${comparing ? " lf-file-editor-split" : ""}`)
    .attr("data-lf-gen", "1")
    .onMount(
      Contribute<Msg>({
        keys: {
          title: "In a file editor",
          also: ".lf-file-editor-edit .cm-content",
          rows: [
            {
              id: "file.save",
              keys: ["Mod+s"],
              title: retryable ? "Retry" : "Save",
              when: writable,
              message: Msg.SavePressed(),
            },
          ],
        },
      }),
    )
    .children(
      model.initialRead === "waiting" && HoldPresentation(h, { key: "presented" }),
      model.initialRead !== "done" &&
        HoldPresentation(h, { key: "arrived", props: { until: "arrived" } }),
      h.div.class("lf-file-editor-head").children(
        h.span
          .class("lf-file-editor-name")
          .pipe(asReadingRegion({ name: "" }))
          .attr("data-lf-said", "")
          .children(name),
        h.span
          .ref(Status)
          .attrs(offerAttributes("span", "lf-file-editor-status"))
          .prop("lfPreview", () => (failure ? { detail: [failure.message] } : null))
          .children(
            status,
            retryable ? "\u00a0" : "",
            actionPress(h, "symbol", "lf-file-editor-retry", undefined, {
              action: "retry",
            })
              .attr("hidden", retryable ? undefined : "")
              .attr("aria-description", failure?.message)
              .attr("aria-disabled", busy ? "true" : undefined)
              .on("click", Msg.RetryPressed()),
            h.button
              .attrs(pressAttributes("inline", "lf-file-editor-conflict"))
              .ref(Conflict)
              .attr("data-lf-tone", "warn")
              .attr("hidden", latest ? undefined : "")
              .attr("aria-description", failure?.message)
              .attr("popovertarget", choicesId)
              .attr("aria-haspopup", "menu")
              // Leaf's native layer stack updates this attribute with the popover.
              .attr("aria-expanded", "false")
              .attr("tabindex", menuOpen ? "-1" : undefined)
              .children(
                failure ? "Not saved" : "Changed on disk",
                iconSvg(h, "down", "lf-file-editor-icon"),
              ),
          ),
      ),
      h.div
        .attrs(offerAttributes("div", "lf-file-editor-choices lf-popover"))
        .ref(MenuRef)
        .attr("id", choicesId)
        .attr("popover", "auto")
        .attr("role", "menu")
        .attr("aria-label", "The file changed on disk")
        .on("toggle", ({ open }) => Msg.MenuChanged({ open }))
        .onMount(
          Contribute<Msg>({
            keys: {
              title: "In the file's conflict menu",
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
            },
          }),
        )
        .children(
          MENU_CHOICES.map(({ label, message }, index) =>
            h.button
              .attrs(pressAttributes("word"))
              .ref(Choice.at(String(index)))
              .attr("tabindex", choice === index ? "0" : "-1")
              .attr("role", index === 0 ? "menuitemcheckbox" : "menuitem")
              .attr(
                "aria-checked",
                index === 0 ? (comparing ? "true" : "false") : undefined,
              )
              .attr("aria-controls", index === 0 ? comparedId : undefined)
              .attr("aria-disabled", index && busy ? "true" : undefined)
              .on("focus", Msg.ChoiceFocused({ index }))
              .on("click", message)
              .children(label),
          ),
        ),
      h.div
        .class("lf-file-editor-edit")
        .attr("data-lf-said", "")
        .onMount(
          BindEditor({
            binding: open.binding,
            name,
            labels,
            closed: model.closed,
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
            .children("Removed text is on disk. Added text is the draft."),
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
    );
}

const FileEditorHostProps = Schema.Struct(widgetProps);

type BoundFilesReading = {
  readonly bindings: Props["bindings"];
  readonly labels: Props["labels"];
  readonly writable: boolean;
};

const sameBoundFiles = (a: BoundFilesReading, b: BoundFilesReading) =>
  a.writable === b.writable &&
  a.bindings.length === b.bindings.length &&
  a.bindings.every((binding, index) => binding === b.bindings[index]) &&
  a.bindings.every((binding) => a.labels[binding] === b.labels[binding]);

const BoundFiles = UiAtom.family(
  Atom.family((bindingAttr: string): Atom.Atom<BoundFilesReading> =>
    Atom.make((get): BoundFilesReading => {
      const [first, ...rest] = new Set(bindingAttr.split(/\s+/).filter(Boolean));
      if (!first) throw new Error("file editor needs its binding");
      const bindings: Props["bindings"] = [first, ...rest];
      const writable = boundFile(get, first).writable;
      const labels = Object.fromEntries(
        bindings.map((binding) => [binding, boundFile(get, binding).label]),
      );
      return { bindings, labels, writable };
    }).pipe(Atom.withEquality(sameBoundFiles)),
  ),
  { name: "lf-file-editor/BoundFiles" },
);

const FileEditorHost = Html.component({
  name: "FileEditorHost",
  props: FileEditorHostProps,
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    bound: {
      provider: BoundFiles,
      select: (_model, props) => props.attrs?.binding ?? "",
    },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const bound = h.reads.bound;
    return FileEditor(h, {
      key: "editor",
      props: {
        ...(h.props.id !== undefined && { id: h.props.id }),
        ...(h.props.scope !== undefined && { scope: h.props.scope }),
        ...(h.props.kept !== undefined && { kept: h.props.kept }),
        bindings: bound.bindings,
        labels: bound.labels,
        writable: bound.writable,
      },
    });
  },
});

export default defineWidget("lf-file-editor", FileEditorHost, {
  kept: ["drafts"],
});
