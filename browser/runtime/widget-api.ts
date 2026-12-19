/* The functions page scripts and widgets import from Leaf. Capabilities come from their
   domain owners; optional hosts load when requested. Owners import one another,
   and leaf.js only boots.

   The runtime tree is not the set of importers: package widget modules reach this file
   over HTTP from the served page, as `/runtime/widget-api.js`. What only the render
   check's probes read belongs in check-api.js instead.

   Every export is supported for independent and bundled packages alike; the
   references/extending-leaf.md files document each one. Kernel widgets import private
   capabilities from their owners rather than lending them through this surface.

   Shared web code that reaches none of Leaf's is no part of this surface: it is the
   library's (lib/; browser/runtime/AGENTS.md, "The library of shared web code").

   Each export is a name every package author learns, so one joins this file only
   after the questions in packages/AGENTS.md, "A widget's need of Leaf".

   A reader of what Leaf knows takes `get` first (inside a `Component` query or atom
   reader) and reads through it what it reads of Leaf's state and `Source`, so the widget
   follows only what the reading read. Inside an Effect `Command` or `Mount`, a one-shot
   read uses `AtomRegistry.AtomRegistry` (`registry.get`); imperative code outside Effect
   passes `readAtom` in `get`'s place. Its owner's form without `get` is the runtime's
   own. */
import {
  Cause,
  Context,
  Effect,
  Exit,
  Fiber,
  Option,
  type Scope,
} from "/vendor/effect-ui.js";
import { deferredArrival } from "./readings/presentation.js";
import { growthIsSeen } from "./dom/geometry.js";
import { MarginLayout } from "./host/app-services.js";
import {
  captureDocumentEntry,
  documentContextFor,
  type DocumentEntry,
} from "./base/document-context.js";
import type {
  SampleFrameOptions,
  SampleHost,
  SampleMountOptions,
} from "./base/sample-protocol.js";
import { holdPlace as holdReadingPlace } from "./readings/user-place.js";
import { PendingTaskEvent } from "./lib/pending-task.js";
import { PresentCopy as presentCopy } from "./transport/copy-control.js";
export { frameFor } from "./dom/arrivals.js";
// What code outside a widget's `inputs` passes in `get`'s place: it reads once and follows
// nothing (the header).
export { readAtom } from "./base/state-atom.js";
export { shadowStage } from "./shadow-stage.js";
export { asSearchField } from "./dom/control-labels.js";
export { focusDestination } from "./dom/focus.js";
export { onUserInput } from "./dom/user-inputs.js";
export { retainUserIntent } from "./dom/user-intent.js";
export { scrollIntoView } from "./readings/landing-scroll.js";
export { langForPath } from "./state/registry.js";
// `replaceEntry(url)`: renames the entry the user is on to `url`, keeping where they were
// on it, as a widget that names what it shows in the address does (Fleet's `?page=`).
// It waits for a navigation under way, and writes nothing where nothing would change.
export { replaceEntry } from "./records/history.js";

// `elementById(get, address, from)`: legacy element lookup; new single-tree widgets use
// `sourceById(get, id, scope)` and `readPageSource(get)` instead.
export { elementNamed as elementById } from "./readings/anchor-resolution.js";
export { sourceNodeById as sourceById } from "./state/widget-output.js";
export { readPageSource } from "./state/page-source.js";
// `nameOf(get, thing)`: the name Leaf gives an element, the page, a thread or a
// question, preserving safe inline markup (`lib/inline.js`).
export { nameOf } from "./panel/names.js";
// `anchorLabel(get, anchor, about)`: the name Threads, the margin, and reactions give a
// comment's anchor, preserving safe inline markup (`lib/inline.js`).
export { anchorLabelWith as anchorLabel } from "./records/thread/messages.js";
// `growthIsSeen(element)`: whether the element changing size now would move what the
// user sees, as scroll anchoring and the chrome leave it.
export { growthIsSeen, landingInsets, shownWindow } from "./dom/geometry.js";
export { alreadyShown } from "./readings/landing-scroll.js";
// Holding what the reader reads across one change the browser's scroll anchoring
// can't keep still, such as one hiding what it anchors.
export function holdPlace(
  column: Element,
  standIn?: (node: Element) => Element | null | undefined,
) {
  const flush = Option.getOrUndefined(
    Context.getOption(documentContextFor(document), MarginLayout),
  );
  return holdReadingPlace(column, standIn, flush);
}
// Hearing each move of the user's current location with its cause
// (`onCurrentLocation`), following the primary pointer's press (`onPress`), and hearing
// a press that lands away from a surface (`onPressAway`).
export { onCurrentLocation } from "./dom/focus.js";
// `shownFocus(get)`: the element that shows the user's keyboard focus, or none, which a
// widget can't ask of a frame it draws, since a frame matches no focus pseudo-class
// once its document holds focus.
export { shownFocus } from "./dom/focus.js";
export { onPress, onPressAway } from "./dom/press.js";
// `readWork(get, region?)`: the page's questions and tasks, or those a region of it
// holds by the rule every count and walk of them reads, with whether the region's
// markup asks the user something.
export { readWork } from "./records/questions/place.js";
// `readUndo(get, region)`: the undo label for the latest undoable user widget action
// standing inside `region` (excluding nested named groups, thread gestures, retired
// asking widgets, exhibits and offline pages), or null when none stands.
export { readUndo } from "./records/undo.js";
export { comparisonChanges } from "./features/version.js";
export { answerWordsWith as answerWords } from "./records/questions/answer.js";
// The comment box's field, on the draft Leaf keeps for a widget's verb (`draft`): it
// tells the widget the words as they change and asks it to send them, and Leaf keeps
// the editing, the errors over the box and the keys that send it.
export { WidgetField } from "./records/comment-field.js";
export { rowWalk } from "./records/walk-position.js";
export { pageLinks } from "./records/page-markdown.js";
export { scopedMediaUrl } from "./records/media.js";
export { scrollerFor } from "./readings/reading-regions.js";
// `phrasing` reads only an element's tag and the layer's registry, so it takes no `get`.
export { named, phrasing, saysWith as says } from "./readings/passages.js";
// `drawnFrom(element)`: the authored Source element Leaf drew `element` from, or null.
export { drawnFrom } from "./base/ui-marks.js";
export { boundFile } from "./host/file-api.js";
export { draft } from "./records/draft-delivery.js";
export { backgroundFlash, motion } from "./dom/motion.js";
// A package's routes past presentation all declare the arrival, so a widget cannot
// defer without the page knowing: `afterPresentation` waits for presentation and
// `whenNear` for the reader to near a node, then each runs its callback.
// `afterPresentation`'s callback may return work the widget has already started, which
// it counts from its call.
export { afterPresentation, whenNear } from "./readings/presentation.js";
// Attach clipboard feedback to the button a widget drew for its current value.
export function PresentCopy({
  value,
  success,
  error,
}: {
  value: string;
  success: string;
  error: string;
}) {
  return presentCopy({ value, success, error });
}
export { dressCode } from "./readings/code-dressing.js";
export { readHistory } from "./state/semantic-state.js";
export { readLivePages } from "./host/live-pages.js";
export { aimedAt } from "./dom/widget-elements.js";

// The CodeMirror view class Leaf's own editors use, built over the CodeMirror module
// the caller imported, so CodeMirror stays off a page's opening; the runtime loads it once
// the page has presented.
export { leafEditorView } from "./annotations/editor-view.js";

// The one way a sample mounts, which both forms below share. A block's frame the reader
// sees as it mounts is drawing under way (lib/pending-task.js), announced in the
// caller's stack before the first wait: the page's presentation waits for it, or the
// gesture whose rendering showed the frame owns its fit. The host says when that drawing
// is in (host/sample.js, `landed`); a mount that fails or is interrupted ends it first.
const acquireSample = (
  frame: HTMLIFrameElement,
  options: SampleMountOptions,
  entry: DocumentEntry,
): Effect.Effect<SampleHost> =>
  Effect.suspend(() => {
    const landing =
      !options.window && growthIsSeen(frame) ? Promise.withResolvers<void>() : null;
    if (landing) frame.dispatchEvent(new PendingTaskEvent(landing.promise));
    return Effect.gen(function* () {
      // The page counts the sample's arrival from here; the host counts it once it starts.
      const { ensureSampleRuntime } = yield* Effect.promise(() =>
        deferredArrival(import("./host/sample.js")),
      );
      options.signal.throwIfAborted();
      const runtime = yield* ensureSampleRuntime(entry);
      options.signal.throwIfAborted();
      return runtime.mountSample(frame, options, landing && landing.resolve);
    }).pipe(Effect.onError(() => Effect.sync(() => landing?.resolve())));
  });

const CLOSED = "Cannot mount sample on a closed document";

// Render a declared template or a generated document as an isolated live Leaf page.
// The returned host owns readiness, the frame's height, Reset and disposal
// (live-samples.md), until `options.signal` aborts.
export async function mountSample(
  frame: HTMLIFrameElement,
  options: SampleMountOptions,
): Promise<SampleHost> {
  options.signal.throwIfAborted();
  const entry = captureDocumentEntry(frame.ownerDocument ?? document);
  if (!entry) throw new Error(CLOSED);
  const exit = await Effect.runPromise(
    Effect.forkIn(acquireSample(frame, options, entry), entry.scope, {
      startImmediately: true,
    }).pipe(Effect.flatMap(Fiber.await)),
  );
  options.signal.throwIfAborted();
  if (Exit.isFailure(exit))
    throw Cause.hasInterruptsOnly(exit.cause)
      ? new Error(CLOSED)
      : Cause.squash(exit.cause);
  return exit.value;
}

/** `mountSample` for a widget's Mount: the host lives until the Mount's scope closes. */
export const mountSampleEffect = (
  frame: HTMLIFrameElement,
  options: SampleFrameOptions,
): Effect.Effect<SampleHost, never, Scope.Scope> =>
  Effect.gen(function* () {
    const entry = captureDocumentEntry(frame.ownerDocument ?? document);
    if (!entry) return yield* Effect.die(new Error(CLOSED));
    const signal = yield* Effect.abortSignal;
    return yield* acquireSample(frame, { ...options, signal }, entry);
  });
// What the page calls its agent, as On <agent> names it, for `lf-tally`'s words.
export { agentName } from "./state/semantic-state.js";
// The page node the user's current location stands for, through a margin entry or a
// thread card, as `lf-deck` asks whether the user is on its open card.
export { placeOf } from "./records/current-target.js";
