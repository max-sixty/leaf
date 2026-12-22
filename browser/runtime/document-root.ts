/* The document's one Effect UI root, mounted on the parsed `<body>` for the authored page
   and Leaf's chrome.

   `LeafDocument` draws the body's children: the authored page (`drawNodes`) and, last,
   `ChromeRoot`, which draws `div.lf-chrome` after every box the page writes, so it
   stacks over them (chrome.css, `body > div:scope`). The body keeps the attributes the
   author wrote, as parsed; a revision rewrites them as it rewrites `<html>`'s
   (features/version.ts). Placing chrome atoms inside `ChromeRoot` keeps chrome updates
   (opening About, toggling annotations) from walking `drawNodes`.

   `LeafDocument` alone writes the document's head (`HtmlHead`): the tab's title, with
   what waits on the user counted in front of the authored one (`tabTitle`), `<html>`'s
   `lang` and `dir` as the revision shown was written, and in a live sample whether it
   lays out as a block (`data-lf-sample-block`). The title goes into the authored
   `<title>`, which a revision leaves to the root, bringing its own title as data
   (features/version.ts, `versionedHeadNode`). A title the page's own script writes is
   the page's title from then on (`TitleWrites`), with the count still in front of it.
   Delivery lists `lang` and `dir` under the head's marker (revision_delivery.py,
   `compose_document`), so Effect UI's head takes both as its own from the start and
   removes one the author removes, where it would otherwise put back the delivered value
   (`effect/src/ui/html/internal/head.ts`, `makeSync`). It writes both each time the head
   changes, so a value a page script set there stands until the head next changes: a
   revision, a change in what waits on the user (the count in the tab's title), or a
   sample changing its layout. It takes the delivered revision's and the settings
   the sample's host offered with the port as its props (`DocumentProps`), and a
   revision's from `authoredRootAtom`. In a sample it draws `HostedSample`
   (host/sample-child.ts), which hears the host for as long as it stands and tells the
   root when the host asks for a window or a block. Its own `head` stays the only one in
   the tree, since Effect UI folds the head by walking every instance below the root
   once any other instance has one (`effect/src/ui/internal/headRun.ts`,
   `Folding.run`).

   Every chrome surface draws here as a child of `ChromeRoot`, and their order is
   deliberate: a CSS anchor positions a box only against a target laid out before it, so
   a surface that anchors to another's boxes comes after it. The floating comment box
   and the margin's thread card come first, the margin's bars and ink next, then the
   live region, a live page's status and the page's jumps; the corner chips follow the
   margin's rows and the comment box they name, and Go-to's chips, drawn among the keys'
   views after the floating panel (panel/panel.ts) and the dialogs, follow the
   jumps they name. The margin's chrome is a feature the annotation overlay implements
   (annotations/margin-chrome.js), so the core draws it without loading the overlay on
   a page that presents its own annotations. */
import {
  Atom,
  AtomRegistry,
  Cause,
  Command,
  Component,
  Context,
  Effect,
  Exit,
  Fiber,
  Head,
  Html,
  HtmlHead,
  Layer,
  Mount,
  Queue,
  Schema,
  Scope,
  Stream,
  Subscription,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { coarsePointer } from "./base/pointer.js";
import { iconSvg } from "./lib/icon-paths.js";
import { labelWords } from "./lib/words.js";
import { FloatingPanel } from "./panel/panel-view.js";
import { KeepChromeKeys } from "./base/field-keys.js";
import type { SampleAppearance, SampleConnection } from "./base/sample-protocol.js";
import { Appearance, HostedSample, hostedSampleLayer } from "./host/sample-child.js";
import { recentPlaceInput, steppedOnto } from "./dom/focus.js";
import { keyboardProviders, Keys } from "./dom/keyboard/keyboard.js";
import { hearDocumentLayers } from "./dom/layer-stack.js";
import { keyCaretsLayer } from "./dom/focus-targets.js";
import { UserInputs, userInputsLayer } from "./dom/user-inputs.js";
import { scrollAimLayer } from "./readings/scroll-containers.js";
import { currentTargetInputsLayer } from "./records/current-target.js";
import { LinkPreview, WordsPreview } from "./annotations/previews.js";
import { CommentMarks } from "./annotations/comment-marks.js";
import { MarginChrome } from "./annotations/margin-chrome.js";
import { CommentNotes } from "./annotations/comment-notes.js";
import { ShelfRelations } from "./features/details-shelf.js";
import { MarginBars } from "./features/margin-bars.js";
import { DrawingInk } from "./annotations/composing/drawing-ink.js";
import {
  CaptureArea,
  captureAreaCommands,
} from "./annotations/composing/capture-area.js";
import { MarginReactions, RaisedReactions } from "./annotations/reactions.js";
import { VisualActions } from "./annotations/visual-actions.js";
import { TooltipReading } from "./lib/tooltip.js";
import { advertisesKeys, ariaBindings, spell } from "./dom/keyboard/bindings.js";
import { keyReading } from "./dom/keyboard/shown-keys.js";
import { scopesAround } from "./dom/keyboard/key-location.js";
import { HintKeys, TooltipDismissal } from "./dom/tooltip-keys.js";
import { UndoKeys } from "./records/undo.js";
import { NavigationKeys } from "./panel/navigation.js";
import { PageKeys } from "./panel/page-keys/page.js";
import { capturedKeys } from "./panel/page-keys/controller.js";
import { DesignKeys, DesignLegend } from "./annotations/design.js";
import { BlockControls } from "./records/block-controls.js";
import {
  GoToHints,
  GoToJumps,
  GoToKeys,
  goToWords,
} from "./panel/page-keys/go-to-sequence.js";
import { CommandChips } from "./readings/key-badges/command-hints.js";
import { PickerHints, PickerKeys } from "./annotations/composing/select-mode.js";
import { OnListWalkKeys } from "./panel/on-list-walk.js";
import { readAtom } from "./base/state-atom.js";
import { contents } from "./lib/effect-helpers.js";
import { describeFailure } from "./lib/exception.js";
import { type AuthoredRequirements, drawNodes } from "./readings/authored-tree.js";
import { mountRoot } from "./readings/effect-root.js";
import { PageWalk } from "./readings/passages.js";
import { ReadingGeometry } from "./readings/reading-place.js";
import { Drafts } from "./records/drafts.js";
import { EditorSessions } from "./records/editor-sessions.js";
import { viewsLayer } from "./records/views.js";
import { holdCheckpoint, reloadAt } from "./records/history.js";
import { SourceDrawn } from "./records/leaf-root.js";
import { KeepTypedWords } from "./records/typed-words.js";
import { ReadingPlace } from "./readings/user-place.js";
import { DocumentConfig, offlineInteractive } from "./state/context.js";
import { commented, tabValue } from "./state/storage.js";
import {
  AnchoredCommentBox,
  BoxStands,
  LeaveBox,
} from "./annotations/composing/box-view.js";
import { CommentSeat } from "./annotations/composing/box.js";
import { ServerClock } from "./state/clock.js";
import {
  authoredRootAtom,
  pageSourceAtom,
  type AuthoredRoot,
} from "./state/page-source.js";
import { answererAtom } from "./state/semantic-state.js";
import { annotationsHiddenAtom } from "./annotations/annotation-layer.js";
import { pendingTasksLayer } from "./host/pending-tasks.js";
import { pageDressingLayer } from "./host/presentation-claims.js";
import { AboutView, ShowOnPage, aboutOpening } from "./panel/page-about.js";
import { onUserCountAtom } from "./state/on-list-api.js";
import {
  CommandReference,
  commandReferenceLayer,
  referenceOpening,
  type ReferenceOpening as Opening,
} from "./panel/page-keys/command-reference.js";
import {
  PageMap,
  mapOpening,
  type MapOpening as Mapping,
} from "./panel/page-map-dialog.js";
import {
  MediaKeys,
  MediaViewer,
  viewerOpening,
  type ViewerOpening as Viewing,
} from "./records/media.js";
import { Errors } from "./transport/errors.js";
import { openDocumentLayer } from "./base/document-context.js";
import { leafHttpLayer } from "./transport/http.js";
import { InteractionLog } from "./transport/interaction-log.js";
import { ServerClient } from "./transport/server-client.js";
import { LiveRegion, Notifications } from "./transport/notifications.js";
import { PageStatus, tellStatusLayer } from "./panel/page-status.js";
import { Traffic } from "./transport/traffic.js";

const PageSource = UiAtom.share(pageSourceAtom, { name: "PageSource" });
const AuthoredRootShare = UiAtom.share(authoredRootAtom, { name: "AuthoredRoot" });
const Waiting = UiAtom.share(onUserCountAtom, { name: "Waiting" });
const Answerer = UiAtom.share(answererAtom, { name: "Answerer" });
const AnnotationsHidden = UiAtom.share(annotationsHiddenAtom, {
  name: "AnnotationsHidden",
});
export const AboutOpening = UiAtom.share(aboutOpening, { name: "AboutOpening" });
const ReferenceOpening = UiAtom.share(referenceOpening, { name: "ReferenceOpening" });
const MapOpening = UiAtom.share(mapOpening, { name: "MapOpening" });
const ViewerOpening = UiAtom.share(viewerOpening, { name: "ViewerOpening" });

export const ChromeMessage = UiSchema.TaggedEnum({
  ClosedAbout: {},
  // Show on page found its element: About goes and `ShowOnPage` shows what it recorded.
  ShowRequested: {},
  AboutLoadFailed: { error: Schema.Unknown },
  AboutFailed: { error: Schema.Unknown },
  // The command reference opened as `key` has closed; a newer opening stands.
  ClosedReference: { key: Schema.Number },
  // The Page Map opened as `key` has closed.
  ClosedMap: { key: Schema.Number },
  // The image viewer opened as `key` has closed.
  ClosedViewer: { key: Schema.Number },
  // A close put the comment box away.
  LeftBox: {},
});

export class ReportAboutError extends Command.Service<ReportAboutError>()(
  "Chrome.aboutError",
  { args: { error: Schema.Unknown, report: Schema.Boolean } },
) {}

const reportAboutErrorLayer = ReportAboutError.toLayer(
  Effect.gen(function* () {
    const errors = yield* Errors;
    return ({ error, report }) =>
      Effect.sync(() => {
        errors.raiseError(
          `About this page could not open: ${describeFailure(error)}. Open the menu to retry.`,
        );
        if (report) reportError(error);
      });
  }),
);

/** Works around Effect: `Component.lazy` notifies no parent when its module load fails.
 *  Leaf needs `ChromeRoot` to close About and add an Errors menu row on a failed import
 *  (`AboutView`), rather than rendering an error card inside About chrome. Effect UI's
 *  `Component.lazy` routes child failures to `onFailure`, but a failed `load()` only reaches
 *  the pure `fallback` callback (`effect/src/ui/Component.ts`), which cannot run Effects or
 *  emit parent messages. So the `Failure` fallback mounts a hidden node carrying `Mount`
 *  to emit `ChromeMessage.AboutLoadFailed`. Removed when `Component.lazy` notifies on load
 *  failures or About keeps load errors in place. */
const AboutLoadFailed = Mount.make("Chrome.aboutLoadFailed", {}, () => Effect.void);

// The command reference stands open while an opening stands, each opening a new
// instance (panel/page-keys/command-reference.js).
const referenceView = (h: Html.H<typeof ChromeMessage.Type>, opening: Opening | null) =>
  opening && !opening.ended
    ? CommandReference(h, {
        key: String(opening.key),
        props: { opening },
        onEmit: {
          RequestedClose: () => ChromeMessage.ClosedReference({ key: opening.key }),
        },
      })
    : null;

// The Page Map stands open while an opening stands, each opening a new instance
// (panel/page-map-dialog.js).
const mapView = (h: Html.H<typeof ChromeMessage.Type>, opening: Mapping | null) =>
  opening && !opening.ended
    ? PageMap(h, {
        key: String(opening.key),
        props: { opening },
        onEmit: { RequestedClose: () => ChromeMessage.ClosedMap({ key: opening.key }) },
      })
    : null;

// The image viewer stands open while an opening stands, each opening a new instance
// (records/media.js).
const viewerView = (h: Html.H<typeof ChromeMessage.Type>, opening: Viewing | null) =>
  opening
    ? MediaViewer(h, {
        key: String(opening.key),
        props: { opening },
        onEmit: {
          RequestedClose: () => ChromeMessage.ClosedViewer({ key: opening.key }),
        },
      })
    : null;

export const ChromeRoot = Html.component({
  name: "leaf/Chrome",
  model: Schema.Null,
  message: ChromeMessage,
  reads: {
    hidden: AnnotationsHidden,
    about: AboutOpening,
    reference: ReferenceOpening,
    map: MapOpening,
    viewer: ViewerOpening,
    comment: CommentSeat,
    // Whether the comment box stands. Its going is how the chrome hears a close put the
    // box away, and the user the box held is handed on once that close's draw has
    // committed (annotations/composing/box-view.js, `LeaveBox`).
    box: {
      provider: BoxStands,
      onChange: (stands) => (stands ? undefined : ChromeMessage.LeftBox()),
    },
    reactions: RaisedReactions,
  },
}).make({
  init: () => null,
  update: {
    ClosedAbout: ($) => $.run(AboutOpening.set(null)),
    ClosedReference: ($, { key }) =>
      $.reads.reference?.key === key && !$.reads.reference.ended
        ? $.run(ReferenceOpening.set(null))
        : $.model,
    ClosedMap: ($, { key }) =>
      $.reads.map?.key === key && !$.reads.map.ended
        ? $.run(MapOpening.set(null))
        : $.model,
    ClosedViewer: ($, { key }) =>
      $.reads.viewer?.key === key ? $.run(ViewerOpening.set(null)) : $.model,
    LeftBox: ($) => $.run(LeaveBox.make({})),
    ShowRequested: ($) => $.run(AboutOpening.set(null)).run(ShowOnPage.make({})),
    AboutLoadFailed: ($, { error }) =>
      $.run(AboutOpening.set(null)).run(
        ReportAboutError.make({ error, report: false }),
      ),
    AboutFailed: ($, { error }) =>
      $.run(AboutOpening.set(null)).run(ReportAboutError.make({ error, report: true })),
  },
  view: (h) =>
    h.div
      .class("lf-chrome")
      .attr("data-lf-annotations-hidden", h.reads.hidden ? "" : undefined)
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
        // (panel/page-keys/go-to-sequence.js). An export has neither.
        offlineInteractive ? null : PageStatus(h, {}),
        offlineInteractive ? null : GoToJumps(h, {}),
        // The corner chips of the keys the faces of the routes from where the user is
        // can't wear, after the margin's rows and the comment box they name, so their
        // anchors reach them (readings/key-badges/command-hints.js).
        CommandChips(h, {}),
        // Capture area's way in and the capture standing, over the chips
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
        h.reads.about
          ? AboutView(h, {
              key: String(h.reads.about.key),
              props: { intent: h.reads.about.intent },
              onEmit: {
                RequestedClose: () => ChromeMessage.ClosedAbout(),
                RequestedShow: () => ChromeMessage.ShowRequested(),
              },
              onFailure: (failure) =>
                ChromeMessage.AboutFailed({ error: Cause.squash(failure.cause) }),
              fallback: (result) =>
                result._tag === "Failure"
                  ? h.span.style({ display: "none" }).onMount(
                      AboutLoadFailed({}).pipe(
                        Mount.map(() =>
                          ChromeMessage.AboutLoadFailed({
                            error: Cause.squash(result.cause),
                          }),
                        ),
                      ),
                    )
                  : contents(h, []),
            })
          : null,
        referenceView(h, h.reads.reference),
        mapView(h, h.reads.map),
        viewerView(h, h.reads.viewer),
        Keys(h, {}),
        UndoKeys(h, {}),
        NavigationKeys(h, {}),
        MediaKeys(h, {}),
        PageKeys(h, {}),
        DesignKeys(h, {}),
        DesignLegend(h, {}),
        OnListWalkKeys(h, {}),
        HintKeys(h, {}),
        GoToKeys(h, {}),
        GoToHints(h, {}),
        PickerKeys(h, {}),
        PickerHints(h, {}),
        BlockControls(h, {}),
        LinkPreview(h, {}),
        WordsPreview(h, {}),
        CommentMarks(h, {}),
        CommentNotes(h, {}),
        VisualActions(h, {}),
      ),
});

const Authored = Schema.Struct({
  lang: Schema.NullOr(Schema.String),
  dir: Schema.NullOr(Schema.String),
  title: Schema.String,
});

/** What the root starts from: what the document delivery wrote says of its `lang`, `dir`
 *  and title (state/page-source.js, `deliveredRoot`), and in a live sample, the
 *  settings its host offered with the port. */
export type DocumentProps = Readonly<{
  authored: AuthoredRoot;
  sample: Readonly<{ window: boolean; appearance: SampleAppearance | null }> | null;
  // Whether the page opens with Leaf's line over it (`opensWithIntro`).
  intro: boolean;
}>;

const DocumentMessage = UiSchema.TaggedEnum({
  // The revision shown says `authored`, as a revision drew it or a page script retitled
  // it.
  Revised: { authored: Authored },
  // What waits on the user now counts `waiting` (state/on-list-api.js, `onUserCountAtom`).
  Counted: { waiting: Schema.Number },
  // The page's own script wrote `title` into `document.title` (`TitleWrites`).
  TitleWritten: { title: Schema.String },
  // The sample's host asked that it lay out as a window or a block.
  Framed: { window: Schema.Boolean },
});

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
 *  The count is On Me's own (`onUserCountAtom`, state/on-list-api.js), so the tab and the
 *  panel's badge show one number. */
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
  props: Schema.Struct({
    authored: Authored,
    sample: Schema.NullOr(
      Schema.Struct({ window: Schema.Boolean, appearance: Schema.NullOr(Appearance) }),
    ),
    intro: Schema.Boolean,
  }),
  model: Schema.Struct({
    authored: Authored,
    waiting: Schema.Number,
    sample: Schema.NullOr(Schema.Struct({ window: Schema.Boolean })),
  }),
  message: DocumentMessage,
  reads: {
    nodes: PageSource,
    answerer: Answerer,
    // A copy in the Model, since a component's `head` reads only its Model, props and
    // queries (`effect/src/ui/Component.ts`, `head`).
    authored: {
      provider: AuthoredRootShare,
      onChange: (authored: AuthoredRoot) => DocumentMessage.Revised({ authored }),
    },
    waiting: {
      provider: Waiting,
      onChange: (waiting: number) =>
        DocumentMessage.Counted({ waiting: offlineInteractive ? 0 : waiting }),
    },
  },
}).make({
  init: ({ props }) => ({
    authored: props.authored,
    waiting: 0,
    sample: props.sample && { window: props.sample.window },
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
    Framed: ($, { window }) =>
      $.model.sample?.window === window ? $.model : $.evolve({ sample: { window } }),
  },
  subscriptions: ({ model: { authored, waiting } }) => [
    TitleWrites(tabTitle(waiting, authored.title)),
    hearDocumentLayers,
    KeepTypedWords,
    SourceDrawn,
    ShelfRelations,
    ReadingPlace,
  ],
  // The tab's title is drawn from the first draw on, which writes nothing while it is
  // the title delivery wrote, so the head never puts back the title it found
  // (`effect/src/ui/html/internal/head.ts`, `sync`).
  head: ({ model: { authored, waiting, sample }, props: { intro } }) => [
    Head.title(tabTitle(waiting, authored.title)),
    ...(authored.lang === null ? [] : [HtmlHead.lang(authored.lang)]),
    ...(authored.dir === null ? [] : [authoredDir(authored.dir)]),
    ...(sample && !sample.window
      ? [HtmlHead.htmlData("data-lf-sample-block", "")]
      : []),
    ...(intro ? [HtmlHead.htmlData("data-lf-intro", "")] : []),
  ],
  view: (h, { sample }) =>
    contents(h, [
      ...drawNodes(h, h.reads.nodes),
      sample &&
        HostedSample(h, {
          props: {
            appearance: h.props.sample?.appearance ?? null,
            window: sample.window,
          },
          onEmit: { Framed: ({ window }) => DocumentMessage.Framed({ window }) },
        }),
      h.props.intro
        ? h.div
            .key("intro")
            .class("lf-chrome lf-intro")
            .attr("role", "note")
            .children(
              ["Ask", h.reads.answerer, "about any part:"].filter(Boolean).join(" ") +
                (coarsePointer.matches
                  ? " select its words"
                  : ` select words, or ${spell("Alt")} click`),
              iconSvg(h, "leaf", "lf-symbol"),
            )
        : null,
      ChromeRoot(h, {}),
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
    const mirrored = keyReading(readAtom);
    if (!mirrored || !advertisesKeys(readAtom)) return [];
    const { input, reading } = mirrored;
    const drawn = new Set(
      [...control.querySelectorAll("kbd.lf-key-badge")].map((key) =>
        key.textContent.trim(),
      ),
    );
    const around = new Set(
      input.scopes.flatMap(({ scope, stands }) => (stands === "around" ? [scope] : [])),
    );
    const names = scopesAround(control);
    const reaching = reading.bindings.filter(
      ({ to }) => !around.has(to.scope) || names.has(to.scope),
    );
    const says = new Set(control.getAttribute("aria-keyshortcuts")?.split(" "));
    const own = reaching.flatMap(({ binding }) => {
      const aria = ariaBindings(binding);
      return aria.length && aria.every((key) => says.has(key))
        ? [[spell(binding)]]
        : [];
    });
    // A control that names a command it doesn't run itself, as a menu row or a tab, until
    // its view draws that command's keys as its own.
    const command = control.getAttribute("data-lf-command");
    const named = reaching
      .filter(({ to }) => command !== null && to.command === command)
      .map(({ binding }) => spell(binding));
    const door = reading.commands.find(({ at }) => at.command === command)?.through;
    const reached = named.length ? named : (door ?? []).map(spell);
    return [...own, ...(reached.length ? [reached] : [])].filter(
      (steps) => !steps.every((key) => drawn.has(key)),
    );
  },
});

// The document's root and the state it hosts for every view it draws.
const LeafRoot = Component.provide(LeafDocument, [
  ...keyboardProviders,
  TooltipDismissal,
]);

const coreFoundationLayer = Layer.mergeAll(
  tooltipReadingLayer,
  DocumentConfig.layer,
  leafHttpLayer,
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

/** Core per-document service Layers shared between `leaf.ts` boot and runtime tests: the
 *  services other Layers build on, what the user changed (`UserInputs`) among them,
 *  the drafts and the sessions editing them (`EditorSessions`), the walk of the page's
 *  words (`PageWalk`) and where its blocks stand on screen
 *  (`ReadingGeometry`), the presentation of code drawn outside every seat, and the
 *  page's wait for drawing Leaf's tree doesn't do. `seatLayer` (which needs `app.layer`
 *  widget commands), `SampleRuntime`, and `<lf-age>` compose above this core at the
 *  document root or test boot layer. */
export const coreServicesLayer = Layer.mergeAll(
  Layer.mergeAll(Drafts.layer, EditorSessions.layer, PageWalk.layer).pipe(
    Layer.provideMerge(coreClientLayer),
  ),
  ReadingGeometry.layer,
  pageDressingLayer,
  pendingTasksLayer,
  viewsLayer,
);

/** Load and acquire an optional mounting environment inside `scope` (shared across
 *  `leaf.ts` boot and runtime tests) so closing `scope` interrupts pending imports and
 *  layer errors report via `onError` without tearing down core startup. */
export async function acquireEnvironment<Env = never, E = never>(
  scope: Scope.Closeable,
  memoMap: Layer.MemoMap,
  coreContext: Context.Context<AtomRegistry.AtomRegistry>,
  loadLayer: Effect.Effect<Layer.Layer<Env, E, AtomRegistry.AtomRegistry>, unknown>,
  onError: (error: unknown) => void,
): Promise<Context.Context<Env> | null> {
  const exit = await Effect.runPromise(
    Effect.forkIn(
      Effect.gen(function* () {
        const layer = yield* loadLayer;
        return yield* Layer.buildWithMemoMap(layer, memoMap, scope).pipe(
          Effect.provide(coreContext),
        );
      }),
      scope,
      { startImmediately: true },
    ).pipe(Effect.flatMap(Fiber.await)),
  );
  if (Exit.isSuccess(exit)) return exit.value;
  if (Cause.hasInterruptsOnly(exit.cause)) return null;
  onError(Cause.squash(exit.cause));
  return Context.empty() as Context.Context<Env>;
}

/** The readers of the user's inputs that hear every input for the page's life, which the
 *  root provides as the page shows: the count, the scroll an input aims, the walk's
 *  cursor and the carets a key goes down at. */
export const pageInputsLayer = Layer.mergeAll(
  userInputsLayer,
  scrollAimLayer,
  currentTargetInputsLayer,
  keyCaretsLayer,
);

/** The Commands of the chrome's views that reach past the views, which the root
 *  provides as the page shows, each taking what it acts through as it is built. */
const chromeCommands = Layer.mergeAll(
  reportAboutErrorLayer,
  tellStatusLayer,
  commandReferenceLayer,
  captureAreaCommands,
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

/** Whether the page opens with Leaf's line over it: for a user yet to comment. The tab
 *  keeps the line it opened with, so neither a comment nor the reload an answer brings
 *  moves the page. */
const opensWithIntro = Effect.gen(function* () {
  if (offlineInteractive) return false;
  const kept = tabValue("lf-intro");
  const opens = !(yield* Atom.get(commented)) || (yield* Atom.get(kept)) === true;
  if (opens) yield* Atom.set(kept, true);
  return opens;
});

/** What the root's views and its own Layers ask of the page's application, beyond the
 *  document's registry: each requirement of every component the root draws, as its
 *  type carries it to the root, less what the root provides itself. */
type RootRequirements = Exclude<
  | Component.Requirements<typeof LeafRoot>
  | Layer.Services<ReturnType<typeof rootLayers>>,
  Layer.Success<ReturnType<typeof rootLayers>> | AtomRegistry.AtomRegistry
>;

/** What a Feature's implementation among the application's Layers may leave to the tree
 *  the root draws: what the authored nodes it draws ask, the seats among them, as a seat
 *  holds seats (`AuthoredRequirements`), and the shared state the tree's providers host.
 *  Effect UI closes a Feature's requirements where its Layer is built and runs its
 *  implementation with the tree's services as well (effect-widget.js,
 *  `WidgetRequirements`), so these resolve as the implementation draws. Any other
 *  service the application's Layers need, they provide one another as they build. */
type TreeProvided = AuthoredRequirements | Component.Shared.Any;

/** Mounts the document's root on `<body>` inside one composition Scope, publishing the
 *  complete context once with the root's own Layers (`rootLayers`), then removes what
 *  the body held as parsed (the source template, and where an early fault revealed it,
 *  the locked copy of the authored content and the notice of the fault), then builds
 *  `startup` in the same scope and context, the page's startup over the page the root
 *  drew (page-startup.js), and reloads if the root fails. `rootLayer` supplies the rest
 *  of what the root requires (`RootRequirements`), so a page whose application leaves
 *  out a service any view or Command under the root needs fails to type-check where it
 *  calls this, and `startup` may ask what `rootLayer` provides. `authored` is what the
 *  document delivery wrote says of its `lang`, `dir` and title. */
export async function mountDocument<Provided = never>(
  rootLayer: Layer.Layer<
    Provided | RootRequirements,
    never,
    AtomRegistry.AtomRegistry | TreeProvided
  >,
  {
    authored,
    connection,
  }: { authored: AuthoredRoot; connection: SampleConnection | undefined },
  startup: Layer.Layer<
    never,
    never,
    | Provided
    | RootRequirements
    | Layer.Success<ReturnType<typeof rootLayers>>
    | AtomRegistry.AtomRegistry
  >,
  scope: Scope.Closeable = Scope.makeUnsafe(),
  memoMap: Layer.MemoMap = Layer.makeMemoMapUnsafe(),
): Promise<() => Promise<void>> {
  const parsed = [...document.body.childNodes];
  const close = () => Effect.runPromise(Scope.close(scope, Exit.void));
  const props: Omit<DocumentProps, "intro"> = {
    authored,
    sample: connection
      ? {
          window: connection.settings.window,
          appearance: connection.settings.appearance ?? null,
        }
      : null,
  };
  try {
    const docContext = openDocumentLayer<
      Layer.Success<ReturnType<typeof rootLayers>> | RootRequirements | Provided,
      TreeProvided
    >(
      document,
      rootLayers(connection?.port).pipe(Layer.provideMerge(rootLayer)),
      scope,
      memoMap,
    );
    await Effect.runPromise(
      (connection ? Effect.succeed(false) : opensWithIntro).pipe(
        Effect.flatMap((intro) =>
          mountRoot(LeafRoot, { ...props, intro }, document.body, {
            key: "document",
            head: true,
            // The fallback draws over the page, its editors included, so the reload's
            // checkpoint is read first, while the words the user typed still stand.
            fallback: (_failure, h) => {
              holdCheckpoint();
              queueMicrotask(() => reloadAt(new URL(location.href)));
              return h.span;
            },
          }),
        ),
        Effect.andThen(
          // Emptied as it goes: the root's own closures share this function's scope, and
          // would hold what the body held as parsed for as long as the page stands.
          Effect.sync(() => {
            for (const node of parsed.splice(0)) node.remove();
          }),
        ),
        Effect.andThen(Layer.buildWithMemoMap(startup, memoMap, scope)),
        Effect.provideContext(docContext),
        Scope.provide(scope),
      ),
    );
  } catch (error) {
    await close().catch(() => {});
    throw error;
  }
  return close;
}
