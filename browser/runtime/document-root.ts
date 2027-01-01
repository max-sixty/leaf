/* The document's one Effect UI root, mounted on the parsed `<body>` for the authored page
   and Leaf's chrome.

   `LeafDocument` draws the body's children: the authored page (`drawNodes`) and, last,
   `ChromeFeature` (provided with `ChromeRoot` in `mountDocument`), which draws
   `div.lf-chrome` after every box the page writes, so it stacks over them (chrome.css,
   `body > div:scope`). The body keeps the attributes the author wrote, as parsed; a
   revision rewrites them as it rewrites `<html>`'s (features/version.ts). Placing chrome
   atoms inside `ChromeRoot` keeps chrome updates (opening About, toggling annotations)
   from walking `drawNodes`.

   `LeafDocument` alone writes the document's head (`HtmlHead`): the tab's title, with
   what waits on the user counted in front of the authored one (`tabTitle`), `<html>`'s
   `lang` and `dir` as the revision shown was written, and in a live sample its host's
   `data-*` attributes and `--*` `:root` custom properties (`appearanceHead`) and
   whether it lays out as a block (`data-lf-sample-block`). The title goes into the
   authored `<title>`, which a revision leaves to the root, bringing its own title as
   data (features/version.ts, `versionedHeadNode`). A title the page's own script writes
   is the page's title from then on (`TitleWrites`), with the count still in front of
   it. Delivery lists `lang` and `dir` under the head's marker (`composeDocument` in
   server/serving/delivery.ts), so Effect UI's head takes both as its own from the start
   and removes one the author removes, where it would otherwise put back the delivered
   value (`effect/src/ui/html/internal/head.ts`, `makeSync`). It writes both each time
   the head changes, so a value a page script set there stands until the head next
   changes: a revision, a change in what waits on the user (the count in the tab's
   title), or a sample changing its layout or appearance. It takes the delivered
   revision's, the count waiting on the user and the settings the sample's host offered
   with the port as its props (`LeafDocument`), and a revision's from
   `authoredRootAtom`. In a live sample it subscribes to `hostMessages`
   (host/sample-child.ts) to hear appearance, window layout, and other host messages.
   Its own `head` stays the only one in the tree, since Effect UI folds the head by
   walking every instance below the root once any other instance has one
   (`effect/src/ui/internal/headRun.ts`, `Folding.run`).

   Every chrome surface draws here as a child of `ChromeRoot`, and their order is
   deliberate: a CSS anchor positions a box only against a target laid out before it, so
   a surface that anchors to another's boxes comes after it. The floating comment box
   and the margin's thread card come first, the margin's bars and ink next, then the
   live region, a live page's status and the page's jumps; Go-to's chips, drawn among the keys'
   views after the floating panel (panel/panel.ts) and the dialogs, follow the
   jumps they name. The margin's chrome is a feature the annotation overlay implements
   (annotations/margin-chrome.js), so the core draws it without loading the overlay on
   a page that presents its own annotations. */
import {
  Atom,
  AtomRegistry,
  Cause,
  Component,
  Context,
  Effect,
  Feature,
  FetchHttpClient,
  Head,
  Html,
  HtmlHead,
  Layer,
  Queue,
  Scheduler,
  Schema,
  Scope,
  Stream,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { labelWords } from "./lib/text-format.js";
import { FloatingPanel } from "./panel/panel-view.js";
import { KeepChromeKeys } from "./base/field-keys.js";
import type { ParentMessage, SampleConnection } from "./base/sample-protocol.js";
import {
  Appearance,
  appearanceHead,
  HearHost,
  hostMessages,
  hostedSampleLayer,
} from "./host/sample-child.js";
import { currentLocationLayer, steppedOnto } from "./dom/focus.js";
import { pressLayer } from "./dom/press.js";
import { placeInputLayer, recentPlaceInput } from "./readings/user-place.js";
import { Keys, searchFieldsLayer } from "./dom/keyboard/keyboard.js";
import { hearDocumentLayers } from "./dom/layer-stack.js";
import { fieldCaretsLayer } from "./dom/focus-targets.js";
import { UserInputs, userInputsLayer } from "./dom/user-inputs.js";
import { scrollAimLayer } from "./readings/scroll-containers.js";
import { LinkPreview, WordsPreview } from "./annotations/previews.js";
import { MarginChrome } from "./annotations/margin-chrome.js";
import { CommentNotes } from "./annotations/comment-notes.js";
import { DetailsHostRelations } from "./features/aria-details-host.js";
import { MarginBars } from "./features/margin-bars.js";
import { AimKeys, pressesMarkPage } from "./annotations/composing/aim.js";
import { DrawKeys } from "./annotations/composing/drawing.js";
import { DrawingInk } from "./annotations/composing/drawing-ink.js";
import {
  CaptureArea,
  captureAreaCommands,
} from "./annotations/composing/capture-area.js";
import {
  MarginReactions,
  RaisedReactions,
  ReactionKeys,
} from "./annotations/reactions.js";
import { VisualActions } from "./annotations/visual-actions.js";
import { TooltipReading } from "./shared/tooltip.js";
import { advertisesKeys, ariaBindings, spell } from "./dom/keyboard/bindings.js";
import { keyReading, reachOf } from "./dom/keyboard/shown-keys.js";
import { HintKeys, TooltipDismissal } from "./dom/tooltip-keys.js";
import { UndoKeys } from "./records/undo.js";
import { ChangesKeys, QuestionKeys, ReadingKeys } from "./panel/page-walk-keys.js";
import { PageKeys } from "./panel/page-keys/page.js";
import { capturedKeys } from "./panel/page-keys/controller.js";
import { DesignKeys, DesignLegend } from "./annotations/design.js";
import { BlockControls } from "./records/block-controls.js";
import { GoToJumps } from "./panel/page-keys/go-to-jumps.js";
import { GoToHints, GoToKeys } from "./panel/page-keys/go-to-sequence.js";
import { goToWords } from "./panel/page-keys/go-to-state.js";
import { PickerKeys } from "./annotations/composing/page-search.js";
import { PickerHints } from "./annotations/composing/select-mode.js";
import { readAtom } from "./base/state-atom.js";
import { contents } from "./lib/effect-helpers.js";
import { type AuthoredRequirements, drawNodes } from "./readings/authored-tree.js";
import { mountRoot } from "./readings/effect-root.js";
import { DocumentLayout } from "./readings/content-layout.js";
import { PageWalk } from "./readings/passages.js";
import { deferredArrival } from "./readings/presentation.js";
import { Drafts } from "./records/drafts.js";
import { EditorSessions } from "./records/editor-sessions.js";
import { viewsLayer } from "./records/views.js";
import { History } from "./records/history.js";
import { CommandDispatch, PageNavigation } from "./records/app-services.js";
import { ThreadActions } from "./records/thread/actions.js";
import { AnchorPlacement } from "./records/thread/anchor-placement.js";
import { SourceDrawn } from "./records/leaf-root.js";
import { KeepTypedInputs } from "./records/typed-inputs.js";
import { ReadingPlace } from "./readings/user-place.js";
import { DocumentConfig, HostAvailable, runtimeAtoms } from "./state/context.js";
import {
  AnchoredCommentBox,
  IsBoxOpen,
  LeaveBox,
} from "./annotations/composing/box-view.js";
import { CommentBox, CommentOutlet } from "./annotations/composing/box.js";
import { Margin } from "./annotations/overlay.js";
import { Versions } from "./features/version.js";
import { StateFeed } from "./host/state-feed.js";
import { Views } from "./base/views.js";
import { ServerClock } from "./state/clock.js";
import {
  authoredRootAtom,
  pageSourceAtom,
  type AuthoredRoot,
} from "./state/page-source.js";
import {
  AnnotationLayerKeys,
  annotationLayerCommands,
  annotationsHiddenAtom,
} from "./annotations/annotation-layer.js";
import { RestoreSelectionKeys } from "./annotations/composing/capture.js";
import { CommentKeys } from "./annotations/composing/comment-destination.js";
import { ReturnToThreadKeys } from "./features/anchor-travel.js";
import { ResumeWritingKeys } from "./records/draft-resume.js";
import { FirstUnreadKeys } from "./records/thread/read.js";
import { pendingTasksLayer } from "./host/pending-tasks.js";
import { pageDressingLayer } from "./host/presentation-claims.js";
import { AboutDialog } from "./panel/page-about.js";
import { questionsCountAtom } from "./state/work-list-api.js";
import {
  CommandReferenceDialog,
  commandReferenceLayer,
  ReferenceKeys,
} from "./panel/page-keys/command-reference.js";
import { PageMapDialog } from "./panel/page-map-dialog.js";
import { MediaKeys, MediaViewerDialog } from "./records/media.js";
import { Errors, type ErrorsService } from "./transport/errors.js";
import { documentRuntimeFor, syncScheduler } from "./base/effect-runtime.js";
import { type DocumentBoundary, openDocumentLayer } from "./base/document-context.js";
import {
  InteractionLog,
  type InteractionLogService,
} from "./transport/interaction-log.js";
import { ServerClient, type ServerClientService } from "./transport/server-client.js";
import {
  LiveRegion,
  Notifications,
  type NotificationsService,
} from "./transport/notifications.js";
import { PageStatus, tellStatusLayer } from "./panel/page-status.js";
import { Traffic } from "./transport/traffic.js";

/** Narrow typed diagnostic operations exposed through `/runtime/check-api.js` from the
 *  active document root's services, bound once at root open. */
export type DocumentDiagnostics = Readonly<{
  notice: NotificationsService["notice"];
  raiseError: ErrorsService["raiseError"];
  passErrors: ErrorsService["passErrors"];
  recordInteraction: InteractionLogService["record"];
  onClockTick: (listener: () => void) => () => void;
  replaceEntry: (url?: string | URL | null | undefined, state?: unknown) => void;
  pendingRestoration: () => ReturnType<
    Context.Service.Shape<typeof History>["pendingRestoration"]
  >;
  reloadAt: (url: URL) => void;
  showLatest: () => void;
  placeAgain: () => void;
  dispatchWidget: Context.Service.Shape<typeof CommandDispatch>["dispatchWidget"];
  threadActions: () => Context.Service.Shape<typeof ThreadActions>;
  navigateToDatum: Context.Service.Shape<typeof PageNavigation>["navigateToDatum"];
  serverClient: () => ServerClientService;
  leafServicesContext: () => Context.Context<
    | DocumentConfig
    | Notifications
    | ThreadActions
    | CommandDispatch
    | PageNavigation
    | ServerClient
  >;
}>;

declare module "./base/document-context.js" {
  interface DocumentBoundary {
    readonly diagnostics?: DocumentDiagnostics;
  }
}

/** Bind `doc`'s write-once synchronous boundary from its newly built root `context` and
 *  `scope`: sync DOM services (`PageWalk`, `Views`, sync `EditorSessions` ops), public
 *  `/runtime/leaf.js` helpers, a single lazy cached `SampleRuntime` acquisition bound to
 *  `scope`, and `/runtime/check-api.js` diagnostics. */
export const bindDocumentBoundary = (
  context: Context.Context<never>,
  scope: Scope.Scope,
  doc: Document,
): Effect.Effect<DocumentBoundary> =>
  Effect.gen(function* () {
    const requireSvc = <I, S>(tag: Context.Key<I, S>): (() => S) => {
      const service = Context.getOrUndefined(context, tag);
      return () => {
        if (service === undefined)
          throw new Error(`Document boundary is missing ${tag.key}`);
        return service;
      };
    };
    const views = Context.getOrUndefined(context, Views);
    const editorSessions = Context.getOrUndefined(context, EditorSessions);
    const pageWalk = Context.getOrUndefined(context, PageWalk);
    const history = Context.getOrUndefined(context, History);
    const margin = Context.getOrUndefined(context, Margin);
    const serverClient = Context.getOrUndefined(context, ServerClient);
    const interactionLog = Context.getOrUndefined(context, InteractionLog);

    const sampleRuntime =
      serverClient && interactionLog
        ? yield* Effect.cached(
            Effect.promise(() => deferredArrival(import("./host/sample.js"))).pipe(
              Effect.flatMap(({ SampleRuntime }) =>
                Layer.buildWithScope(SampleRuntime.layer, scope).pipe(
                  Effect.provideContext(
                    Context.merge(
                      documentRuntimeFor(doc).context,
                      Context.make(ServerClient, serverClient).pipe(
                        Context.add(InteractionLog, interactionLog),
                      ),
                    ),
                  ),
                  Effect.map((ctx) => Context.get(ctx, SampleRuntime)),
                ),
              ),
            ),
          )
        : undefined;

    const notifications = requireSvc(Notifications);
    const errors = requireSvc(Errors);
    const interactions = requireSvc(InteractionLog);
    const stateFeed = requireSvc(StateFeed);
    const historySvc = requireSvc(History);
    const versions = requireSvc(Versions);
    const placement = requireSvc(AnchorPlacement);
    const dispatch = requireSvc(CommandDispatch);
    const threads = requireSvc(ThreadActions);
    const navigation = requireSvc(PageNavigation);
    const client = requireSvc(ServerClient);
    const config = requireSvc(DocumentConfig);

    const diagnostics: DocumentDiagnostics = {
      notice: (...args) => notifications().notice(...args),
      raiseError: (...args) => errors().raiseError(...args),
      passErrors: (...args) => errors().passErrors(...args),
      recordInteraction: (...args) => interactions().record(...args),
      onClockTick: (listener) => stateFeed().onClockTick(listener),
      replaceEntry: (url, state) => historySvc().replaceEntry(url, state),
      pendingRestoration: () => history?.pendingRestoration() ?? null,
      reloadAt: (url) => historySvc().reloadAt(url),
      showLatest: () => versions().showLatest(),
      placeAgain: () => placement().placeAgain(),
      dispatchWidget: (descriptor, command) =>
        dispatch().dispatchWidget(descriptor, command),
      threadActions: () => threads(),
      navigateToDatum: (...args) => navigation().navigateToDatum(...args),
      serverClient: () => client(),
      leafServicesContext: () =>
        Context.make(DocumentConfig, config()).pipe(
          Context.add(Notifications, notifications()),
          Context.add(ThreadActions, threads()),
          Context.add(CommandDispatch, dispatch()),
          Context.add(PageNavigation, navigation()),
          Context.add(ServerClient, client()),
        ),
    };

    return {
      scope,
      ...(views && { views }),
      ...(editorSessions && {
        editorSessions: {
          engage: editorSessions.engage,
          end: editorSessions.end,
          cancelDictation: editorSessions.cancelDictation,
        },
      }),
      ...(pageWalk && { pageWalk }),
      ...(history && { replaceEntry: history.replaceEntry }),
      ...(margin && { flushLayout: margin.flushLayout }),
      ...(serverClient && { reportPageError: serverClient.reportPageError }),
      ...(sampleRuntime && { sampleRuntime }),
      diagnostics,
    };
  });

const PageSource = UiAtom.share(pageSourceAtom, { name: "PageSource" });
const AuthoredRootShare = UiAtom.share(authoredRootAtom, { name: "AuthoredRoot" });
const waitingAtom = Atom.make((get) =>
  get(runtimeAtoms.hostAvailable) ? get(questionsCountAtom) : 0,
);
const Waiting = UiAtom.share(waitingAtom, { name: "Waiting" });
const AnnotationsHidden = UiAtom.share(annotationsHiddenAtom, {
  name: "AnnotationsHidden",
});
const PressesMark = UiAtom.share(Atom.make(pressesMarkPage), { name: "PressesMark" });

const ChromeMessage = UiSchema.TaggedEnum({
  // A close put the comment box away.
  LeftBox: {},
});

class ChromeFeature extends Feature.Service<ChromeFeature>()("leaf/Chrome", {
  props: Schema.Struct({}),
}) {}

const ChromeRoot = Html.component({
  name: "leaf/Chrome",
  model: Schema.Null,
  message: ChromeMessage,
  reads: {
    hostAvailable: HostAvailable,
    hidden: AnnotationsHidden,
    pressesMark: PressesMark,
    comment: CommentOutlet,
    // Whether the comment box stands. Its going is how the chrome hears a close put the
    // box away, and the user the box held is handed on once that close's draw has
    // committed (annotations/composing/box-view.js, `LeaveBox`).
    box: {
      provider: IsBoxOpen,
      onChange: (stands) => (stands ? undefined : ChromeMessage.LeftBox()),
    },
    reactions: RaisedReactions,
  },
}).make({
  init: () => null,
  update: {
    LeftBox: ($) => $.run(LeaveBox.make({})),
  },
  view: (h) =>
    h.div
      .class("lf-chrome")
      .attr("dir", "ltr")
      .attr("data-lf-annotations-hidden", h.reads.hidden ? "" : undefined)
      .attr("data-lf-presses-mark", h.reads.pressesMark ? "" : undefined)
      // A key pressed in the chrome is Leaf's before any listener of the page's.
      .onMount(KeepChromeKeys())
      .children(
        // The comment box floats over the page beside its target while no widget's
        // outlet draws it (annotations/composing/box-view.js); a page that draws its
        // own annotations stands it in the floating panel's row instead. It stands
        // first, as the box Tab leaves for the page behind it and the panel after it.
        h.reads.comment === "floating"
          ? AnchoredCommentBox(h, { key: "comment", props: { surface: "floating" } })
          : null,
        // The margin's chrome, its thread card, which the overlay draws on a page whose
        // annotations it presents (annotations/margin-chrome.js), ahead of the chips and
        // dialogs it passes under.
        MarginChrome.render(h, {
          key: "margin",
          props: {},
          fallback: () => contents(h, []),
        }),
        // The margin's bars, the comparison's card and the gaps' stand-ins
        // (features/margin-bars.js), which every page draws, under the chips.
        MarginBars(h, { key: "bars" }),
        // The page's ink (annotations/composing/drawing-ink.js), under the chips.
        DrawingInk(h, { key: "ink" }),
        // What the page says for a listener (transport/notifications.js).
        LiveRegion(h, {}),
        // A live page's status, which paints the tab (panel/page-status.js), and the
        // page's jumps to its top and bottom, ahead of Go-to's chips, which name them
        // (panel/page-keys/go-to-jumps.js). An export has neither.
        h.reads.hostAvailable ? PageStatus(h, {}) : null,
        h.reads.hostAvailable ? GoToJumps(h, {}) : null,
        // Capture area's way in and the capture standing
        // (annotations/composing/capture-area.js).
        CaptureArea(h, { key: "capture" }),
        // The reactions `e` raised in the margin: their keys while they stand, and the
        // user handed back as they go (annotations/reactions.js).
        h.reads.reactions
          ? MarginReactions(h, {
              key: `reactions:${h.reads.reactions.key}`,
              props: h.reads.reactions,
            })
          : null,
        // The floating panel, which the application provides (panel/panel.js,
        // `features`).
        FloatingPanel.render(h, {
          key: "panel",
          props: {},
          fallback: () => contents(h, []),
        }),
        AboutDialog(h, { key: "about" }),
        CommandReferenceDialog(h, { key: "reference" }),
        PageMapDialog(h, { key: "map" }),
        MediaViewerDialog(h, { key: "viewer" }),
        Keys(h, {}),
        UndoKeys(h, {}),
        ReadingKeys(h, {}),
        MediaKeys(h, {}),
        PageKeys(h, {}),
        DesignKeys(h, {}),
        DesignLegend(h, {}),
        QuestionKeys(h, {}),
        HintKeys(h, {}),
        GoToKeys(h, {}),
        GoToHints(h, {}),
        PickerKeys(h, {}),
        ChangesKeys(h, {}),
        PickerHints(h, {}),
        BlockControls(h, {}),
        LinkPreview(h, {}),
        WordsPreview(h, {}),
        CommentNotes(h, {}),
        VisualActions(h, {}),
        DrawKeys(h, {}),
        AnnotationLayerKeys(h, {}),
        ReturnToThreadKeys(h, {}),
        AimKeys(h, {}),
        FirstUnreadKeys(h, {}),
        RestoreSelectionKeys(h, {}),
        CommentKeys(h, {}),
        ReactionKeys(h, {}),
        ResumeWritingKeys(h, {}),
        ReferenceKeys(h, {}),
      ),
});

const Authored = Schema.Struct({
  lang: Schema.NullOr(Schema.String),
  dir: Schema.NullOr(Schema.String),
  title: Schema.String,
});

const SampleState = Schema.NullOr(
  Schema.Struct({
    window: Schema.Boolean,
    appearance: Schema.NullOr(Appearance),
  }),
);

const DocumentMessage = UiSchema.TaggedEnum({
  // The revision shown says `authored`, as a revision drew it or a page script retitled
  // it.
  Revised: { authored: Authored },
  // What waits on the user now counts `waiting` (state/work-list-api.js,
  // `questionsCountAtom`).
  Counted: { waiting: Schema.Number },
  // The page's own script wrote `title` into `document.title` (`TitleWrites`).
  TitleWritten: { title: Schema.String },
  // The sample's host has the page wear `appearance`.
  Dressed: { appearance: Schema.NullOr(Appearance) },
  // The sample's host asked that it lay out as a window or a block.
  Framed: { window: Schema.Boolean, message: Schema.Unknown },
  // The sample's host sent a message that the document's head doesn't draw.
  Heard: { message: Schema.Unknown },
});

const sampleMessages = hostMessages((message: ParentMessage) =>
  message.type === "appearance"
    ? DocumentMessage.Dressed({ appearance: message.detail ?? null })
    : message.type === undefined && message.method === "window"
      ? DocumentMessage.Framed({ window: message.detail.window, message })
      : DocumentMessage.Heard({ message }),
);

/** Works around Effect: `HtmlHead.dir` takes only `ltr` and `rtl`.
 *  An author may write any of HTML's `dir` values on `<html>`, `auto` among them, and
 *  the head writes the value it is given (`effect/src/ui/html/internal/head.ts`,
 *  `attribute`), so Leaf hands it the authored one. Removed when `HtmlHead.dir` takes
 *  `auto`. */
const authoredDir = (dir: string) => HtmlHead.dir(dir as "ltr" | "rtl");

/** The tab's title: the authored title, with what waits on the user counted in front of
 *  it while it is above zero ("(2) Finish the ship review"). The user chose this:
 *  someone waiting on the agent has the terminal in front of them and the page in a
 *  tab, and the favicon says the agent's state but not whether anything waits on them.
 *  The count is Questions' own (`questionsCountAtom`, state/work-list-api.js), so the tab
 *  and the panel's badge show one number. */
const tabTitle = (waiting: number, title: string) =>
  waiting > 0 ? `(${waiting}) ${title}`.trim() : title;
/** The page's own title in one its script wrote over the tab's, as by appending to the
 *  title it reads: the words after the count the root drew there, if they follow it. */
const scriptsTitle = (waiting: number, written: string) => {
  const count = waiting > 0 ? `(${waiting}) ` : "";
  return written.startsWith(count) ? written.slice(count.length) : written;
};

/** A title other than `shown`, the one the root draws, as the page's own script sets it
 *  by `document.title`. Keyed on the title shown, so the head's own write of a new one
 *  ends this watch rather than reaching it, and any other change in the head, as a
 *  revision replacing its authored nodes, leaves the title as it was and says nothing. */
const TitleWrites = (shown: string) =>
  Subscription.make("leaf/TitleWrites", [shown], ([shown]) =>
    Stream.callback<typeof DocumentMessage.Type>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const watch = new MutationObserver(() => {
            if (document.title !== shown)
              Queue.offerUnsafe(
                queue,
                DocumentMessage.TitleWritten({ title: labelWords(document.title) }),
              );
          });
          watch.observe(document.head, {
            childList: true,
            characterData: true,
            subtree: true,
          });
          return watch;
        }),
        (watch) => Effect.sync(() => watch.disconnect()),
      ),
    ),
  );

const LeafDocument = Html.component({
  name: "leaf/Document",
  // What the root starts from: what the document delivery wrote says of its `lang`,
  // `dir` and title (state/page-source.js, `deliveredRoot`), what waits on the user in
  // the page's first answer, and in a live sample, the settings its host offered with
  // the port.
  props: Schema.Struct({
    authored: Authored,
    waiting: Schema.Number,
    sample: SampleState,
  }),
  model: Schema.Struct({
    authored: Authored,
    waiting: Schema.Number,
    sample: SampleState,
  }),
  message: DocumentMessage,
  reads: {
    nodes: PageSource,
    // A copy in the Model, since a component's `head` reads only its Model, props and
    // queries (`effect/src/ui/Component.ts`, `head`).
    authored: {
      provider: AuthoredRootShare,
      onChange: (authored: AuthoredRoot) => DocumentMessage.Revised({ authored }),
    },
    waiting: {
      provider: Waiting,
      onChange: (waiting: number) => DocumentMessage.Counted({ waiting }),
    },
  },
}).make({
  init: ({ props }) => ({
    authored: props.authored,
    waiting: props.waiting,
    sample: props.sample,
  }),
  update: {
    Revised: ($, { authored }) => $.evolve({ authored }),
    Counted: ($, { waiting }) => $.evolve({ waiting }),
    // The page's own title from then on, with what waits on the user still counted in
    // front of it.
    TitleWritten: ($, { title: written }) => {
      const title = scriptsTitle($.model.waiting, written);
      return title === $.model.authored.title
        ? $.model
        : $.run(AuthoredRootShare.set({ ...$.model.authored, title }));
    },
    Dressed: ($, { appearance }) =>
      $.model.sample
        ? $.evolve({ sample: { ...$.model.sample, appearance } })
        : $.model,
    Framed: ($, { window, message }) =>
      ($.model.sample && $.model.sample.window !== window
        ? $.evolve({ sample: { ...$.model.sample, window } })
        : $
      ).run(HearHost.make({ message })),
    Heard: ($, { message }) => $.run(HearHost.make({ message })),
  },
  subscriptions: ({ model: { authored, waiting, sample } }) => [
    TitleWrites(tabTitle(waiting, authored.title)),
    hearDocumentLayers,
    KeepTypedInputs,
    SourceDrawn,
    DetailsHostRelations,
    ReadingPlace,
    ...(sample ? [sampleMessages] : []),
  ],
  // The tab's title is drawn from the first draw on, which writes nothing while it is
  // the title delivery wrote, so the head never puts back the title it found
  // (`effect/src/ui/html/internal/head.ts`, `sync`).
  head: ({ model: { authored, waiting, sample } }) => [
    Head.title(tabTitle(waiting, authored.title)),
    ...(authored.lang === null ? [] : [HtmlHead.lang(authored.lang)]),
    ...(authored.dir === null ? [] : [authoredDir(authored.dir)]),
    ...(sample ? appearanceHead(sample.appearance) : []),
    ...(sample && !sample.window
      ? [HtmlHead.htmlData("data-lf-sample-block", "")]
      : []),
  ],
  view: (h) =>
    contents(h, [
      ...drawNodes(h, h.reads.nodes),
      ChromeFeature.render(h, {
        key: "chrome",
        props: {},
        fallback: () => contents(h, []),
      }),
    ]),
});

// What a tooltip asks of the page as it opens (lib/tooltip.js). A pointer resting on its
// control opens it, and so does focus a Tab put there; focus a command placed, or a
// closing layer handed back, doesn't. A pointer the user left still points at nothing
// new, whether focus comes back under it or a scroll or a change brings the control
// there, so it counts only where it moved since the keyboard last named a place
// (`recentPlaceInput`). Its keys are those that run what the control presses now, from
// the keyboard's reading (dom/keyboard/shown-keys.js), as the control says them
// (`aria-keyshortcuts`, which its view draws from the same reading), and those of the
// command it names (`data-lf-command`), or the presses through the door that reaches a
// command no key of its own does, as `g A`, less those its face already draws. A key a
// scope runs only in the element carrying its name reaches the control only where the
// control stands in that element, so another drawing's control naming the same command,
// as another thread's Resolve, shows none of it, nor does a button beside a box show the
// Enter that sends the box.
const tooltipReadingLayer = Layer.succeed(TooltipReading, {
  opens: (control) =>
    control.matches(":hover") && recentPlaceInput() === "pointer"
      ? Promise.resolve(true)
      : steppedOnto(control),
  keys: (control) => {
    if (!advertisesKeys(readAtom)) return [];
    const current = keyReading(readAtom);
    const { reading } = current;
    const drawn = new Set(
      [...control.querySelectorAll(".lf-key-badge")].map((key) =>
        (key.getAttribute("data-lf-key-face") ?? key.textContent).trim(),
      ),
    );
    const reaching = reading.bindings.filter(reachOf(current)(control));
    const says = new Set(control.getAttribute("aria-keyshortcuts")?.split(" "));
    // A control may name a command it doesn't run itself, as a menu row or a tab does.
    const command = control.getAttribute("data-lf-command");
    const runs = reaching.flatMap(({ binding, to }) => {
      const aria = ariaBindings(binding);
      const said = aria.length > 0 && aria.every((key) => says.has(key));
      return said || (command !== null && to.command === command)
        ? [[spell(binding)]]
        : [];
    });
    const named = reaching.some(({ to }) => to.command === command);
    const door = named
      ? []
      : (reading.commands.find(({ at }) => at.command === command)?.through ?? []);
    return [...runs, ...(door.length ? [door.map(spell)] : [])].filter(
      (steps) => !steps.every((key) => drawn.has(key)),
    );
  },
});

// The document's root and the state it hosts for every view it draws.
const LeafRoot = Component.provide(LeafDocument, [TooltipDismissal]);

const coreFoundationLayer = Layer.mergeAll(
  FetchHttpClient.layer,
  tooltipReadingLayer,
  DocumentConfig.layer,
  ServerClock.layer,
  Traffic.layer,
  UserInputs.layer,
);
const coreTelemetryLayer = Layer.mergeAll(
  InteractionLog.layer,
  // The panel's seat gives way to the field's Go-to words while they stand.
  Notifications.layer((get) => goToWords(get) !== null),
).pipe(Layer.provideMerge(coreFoundationLayer));
const coreErrorsLayer = Errors.layer.pipe(Layer.provideMerge(coreTelemetryLayer));
const coreClientLayer = ServerClient.layer.pipe(Layer.provideMerge(coreErrorsLayer));
const coreHistoryLayer = History.layer.pipe(Layer.provideMerge(coreClientLayer));

/** Core per-document service Layers shared between `leaf.ts` boot and runtime tests: the
 *  services other Layers build on, what the user changed (`UserInputs`) among them,
 *  the drafts and the sessions editing them (`EditorSessions`), the walk of the page's
 *  words (`PageWalk`), the presentation of code drawn outside every seat, and the
 *  page's wait for drawing Leaf's tree doesn't do. `widgetHostLayer` (which needs the
 *  application's widget commands), `SampleRuntime`, and `<lf-age>` compose above this core at the
 *  document root or test boot layer. */
export const coreServicesLayer = Layer.mergeAll(
  Layer.mergeAll(Drafts.layer, CommentBox.layer, PageWalk.layer, viewsLayer).pipe(
    Layer.provideMerge(EditorSessions.layer),
    Layer.provideMerge(coreHistoryLayer),
  ),
  DocumentLayout.layer,
  pageDressingLayer,
  pendingTasksLayer,
);

/** Load and acquire an optional mounting environment inside the active Scope (shared
 *  across `leaf.ts` boot and runtime tests) so interrupting boot cancels pending
 *  imports and layer errors report via `onError` without tearing down core startup. */
export const acquireEnvironment = <Env = never, E = never>(
  loadLayer: Effect.Effect<Layer.Layer<Env, E, AtomRegistry.AtomRegistry>, unknown>,
  onError: (error: unknown) => void,
): Effect.Effect<
  Context.Context<Env>,
  never,
  AtomRegistry.AtomRegistry | Scope.Scope
> =>
  loadLayer.pipe(
    Effect.flatMap((layer) => Layer.build(layer)),
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause)
        ? Effect.interrupt
        : Effect.sync(() => {
            onError(Cause.squash(cause));
            return Context.empty() as Context.Context<Env>;
          }),
    ),
  );

/** The readers of the user's inputs that hear every input for the page's life, which the
 *  root provides as the page shows: the press under way, where the user is, what names the
 *  place they look at, the count, the scroll an input aims and the carets a key goes down
 *  at. */
const pageInputsLayer = Layer.mergeAll(
  pressLayer,
  currentLocationLayer,
  placeInputLayer,
  userInputsLayer,
  scrollAimLayer,
  fieldCaretsLayer,
  searchFieldsLayer,
);

/** The Commands of the chrome's views that reach past the views, which the root
 *  provides as the page shows, each taking what it acts through as it is built. */
const chromeCommands = Layer.mergeAll(
  tellStatusLayer,
  commandReferenceLayer,
  captureAreaCommands,
  annotationLayerCommands,
);

/** The Layers the document's root provides itself as the page shows: the chrome's
 *  Commands, the readers of the user's inputs, the keys Leaf hears in capture and a
 *  live sample's port. Each is built in this order, so the captured keys listen on the
 *  window after the readers of the inputs, and a key one lets go of is counted, its
 *  caret read and its scroll aimed before it moves the user (dom/user-inputs.js). */
const rootLayers = (port: MessagePort | undefined) =>
  Layer.mergeAll(
    chromeCommands,
    pageInputsLayer,
    capturedKeys,
    hostedSampleLayer(port),
  );

/** What the root's views and its own Layers ask of the page's application, beyond the
 *  document's registry: each requirement of every component the root draws, as its
 *  type carries it to the root, less what the root provides itself. */
type RootRequirements = Exclude<
  | Component.Requirements<typeof LeafRoot>
  | Component.Requirements<typeof ChromeRoot>
  | Layer.Services<ReturnType<typeof rootLayers>>,
  | Layer.Success<ReturnType<typeof rootLayers>>
  | AtomRegistry.AtomRegistry
  | ChromeFeature
>;

/** What a Feature's implementation among the application's Layers may leave to the tree
 *  the root draws: what the authored nodes it draws ask, the seats among them, as a seat
 *  holds seats (`AuthoredRequirements`), and the shared state the tree's providers host.
 *  Effect UI closes a Feature's requirements where its Layer is built and runs its
 *  implementation with the tree's services as well (`/runtime/leaf.js`,
 *  `WidgetRequirements`), so these resolve as the implementation draws. Any other
 *  service the application's Layers need, they provide one another as they build. */
type TreeProvided = AuthoredRequirements | Component.Shared.Any;

/** Mounts the document's root on `<body>` inside the active composition Scope,
 *  publishing the complete context once with the root's own Layers (`rootLayers`). There
 *  it first runs `first`, which applies the page's first state answer, so the root's
 *  first draw shows the reading rather than the author's starting values. Once the root
 *  has drawn, it removes what the body held as parsed (the source template, and where an
 *  early fault revealed it, the locked copy of the authored content and the notice of
 *  the fault), then builds
 *  `startup` in the same scope and context, the page's startup over the page the root
 *  drew (page-startup.js), and reloads if the root fails. `rootLayer` supplies the rest
 *  of what the root requires (`RootRequirements`), so a page whose application leaves
 *  out a service any view or Command under the root needs fails to type-check where it
 *  calls this, and `startup` may ask what `rootLayer` provides. `authored` is what the
 *  document delivery wrote says of its `lang`, `dir` and title. */
export const mountDocument = <Provided = never>(
  rootLayer: Layer.Layer<
    Provided | RootRequirements,
    never,
    AtomRegistry.AtomRegistry | TreeProvided
  >,
  {
    authored,
    connection,
  }: { authored: AuthoredRoot; connection: SampleConnection | undefined },
  first: Effect.Effect<
    void,
    unknown,
    Provided | RootRequirements | Layer.Success<ReturnType<typeof rootLayers>>
  >,
  startup: Layer.Layer<
    never,
    never,
    | Provided
    | RootRequirements
    | Layer.Success<ReturnType<typeof rootLayers>>
    | AtomRegistry.AtomRegistry
  >,
): Effect.Effect<void, unknown, Scope.Scope> =>
  Effect.gen(function* () {
    const parsed = [...document.body.childNodes];
    const props = {
      authored,
      sample: connection
        ? {
            window: connection.settings.window,
            appearance: connection.settings.appearance ?? null,
          }
        : null,
    };
    const docContext = yield* openDocumentLayer<
      | Layer.Success<ReturnType<typeof rootLayers>>
      | RootRequirements
      | Provided
      | ChromeFeature,
      TreeProvided
    >(
      document,
      // Build `ChromeFeature` on Effect UI's sync Scheduler so its Subscriptions, Mounts
      // and Commands match the root (application.ts, `applicationLayer`), while
      // `rootLayers` and `rootLayer` keep the document's async Scheduler.
      ChromeFeature.toLayer(ChromeRoot).pipe(
        Layer.provide(Layer.succeed(Scheduler.Scheduler, syncScheduler)),
        Layer.provideMerge(rootLayers(connection?.port)),
        Layer.provideMerge(rootLayer),
      ),
      bindDocumentBoundary,
    );
    yield* first.pipe(
      Effect.andThen(
        Effect.gen(function* () {
          const registry = yield* AtomRegistry.AtomRegistry;
          const history = yield* History;
          return yield* mountRoot(
            LeafRoot,
            { ...props, waiting: registry.get(waitingAtom) },
            document.body,
            {
              key: "document",
              head: true,
              // The fallback draws over the page, its editors included, so the reload's
              // checkpoint is read first, while the words the user typed still stand.
              fallback: (_failure, h) => {
                history.holdCheckpoint();
                queueMicrotask(() => history.reloadAt(new URL(location.href)));
                return h.span;
              },
            },
          );
        }),
      ),
      Effect.andThen(
        // The root's first draw has synced the head (including any sample appearance),
        // so a framed sample can paint now. `parsed` is emptied as it goes, since the
        // root's closures share this scope and would otherwise retain it.
        Effect.sync(() => {
          if (connection)
            document.documentElement.removeAttribute("data-lf-sample-connecting");
          for (const node of parsed.splice(0)) node.remove();
        }),
      ),
      Effect.andThen(Layer.build(startup)),
      Effect.provideContext(docContext),
    );
  });
