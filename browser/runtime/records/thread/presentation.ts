/* Thread presentation across widget outlets, the primary reader and the margin.

   This owner receives records and narrow view capabilities. It never reads delivery,
   assembles protocol events, or imports state application. It reads the published fold
   for every textual/geometry view. It is an epoch presenter: the publication claims its
   region and the pass paints it, after the projection whose provenance words its
   passages resolve over. Its presentation ticket commits the thread surfaces
   together with the primary reader's preparation. Surface
   callbacks nominate outlets during preparation; their seats, composer and ownership
   commit together after every required member is ready. A signal the paint reads,
   such as the composer's draft (`readDraft`) or the clock, claims the region again as
   it changes; a mechanical repaint, such as a hover, claims it through `present`.
   The pass paints no other owner's region: what it decides about a thread reaches the
   margin as readings the margin's paint follows (records/thread/anchor-placement.js `placedAt`,
   surfaces.js `claimed`), so a commit that moves one has the margin
   repainted before the pass settles, and one that moves none leaves it drawn once.
   Reply continuity begins once the margin has committed, since the route it lands on
   may be a margin card, and runs independently: its selected route may itself need
   this renderer to finish. Its caret follows the actual returned editor; its failures
   reach the page's existing asynchronous error channel. */
import { Cause, Effect, Exit } from "/vendor/effect-ui.js";
import { nextRender } from "../../lib/frame-pass.js";
import { reportPageError } from "../../transport/layer-client.js";
import { readThreads, threadList } from "./state.js";
import { holdThreadPlace } from "./focus.js";
import { holdReplyCompositions } from "./replies.js";
import { createPrimaryReader, type PrimaryRender } from "./primary-reader.js";
import { renderSurfaces, surfaceFocusTarget } from "./surfaces.js";
import { beginThreadSeats, commitThreadSeats, retainThreadSeats } from "./inline.js";
import { applicationPresenter } from "../../state/semantic-state.js";
import { runtime } from "../../state/context.js";
import { draftAnchor, draftsReading } from "../drafts.js";
import {
  anchorPlacement,
  type PlacementReading,
  type ThreadDraft,
} from "./anchor-placement.js";
import type { Anchor } from "../../../types/domain.js";
import type { Resume } from "../../state/semantic-state.js";
import type { ThreadCommands } from "./thread-card.js";
import type { CompositionSurface } from "./surfaces.js";
import type {
  OpenPrimary,
  PrimaryPresentation,
  createThreadDestinations,
} from "./destination.js";
import type { createReadTracking } from "./read.js";

type PrimaryReader = ReturnType<typeof createPrimaryReader>;

export type PresentationSpec = {
  render: PrimaryRender;
  reveal: OpenPrimary;
  answersAtOnce?: boolean;
};
type YieldingPresentationSpec = PresentationSpec & {
  yielded: () => (() => void) | null;
  messagesAside?: boolean;
};
export type ThreadPresentationHandle = Readonly<{
  primary: boolean;
  update: (options?: { release?: boolean }) => Promise<void>;
  unregister: () => void;
}>;
export type RegisterChromeThreadPresentation = (
  owner: Element,
  spec: YieldingPresentationSpec,
) => ThreadPresentationHandle;

type PresentationEntry<T extends PresentationSpec = PresentationSpec> = {
  owner: Element;
  spec: T;
  attached: {
    reader: PrimaryReader;
    detach: () => void;
  } | null;
};

export function createThreadPresentation({
  surfaceView,
  anchorPaint,
  anchorControls,
  drawingPaint,
  pageGeometry,
  readDraft,
  activeActionAnchor,
  openThread,
  continueThread,
  returnToPage,
  threadAt,
  travellingTo,
  marginCommitted,
  read,
  onPrimaryChange,
}: {
  surfaceView: ThreadCommands & {
    composition: CompositionSurface & {
      finishPlacement: () => unknown;
    };
  };
  anchorPaint: { paint: (reading: PlacementReading) => unknown };
  anchorControls: {
    render: (reading: PlacementReading) => unknown;
    withholdVisualActions: () => unknown;
  };
  drawingPaint: { paint: () => unknown };
  pageGeometry: { pageShifted: () => unknown };
  readDraft: () => ThreadDraft;
  activeActionAnchor: () => Anchor | null;
  openThread: ReturnType<typeof createThreadDestinations>["openPageThread"];
  continueThread: Parameters<typeof holdReplyCompositions>[1];
  returnToPage: ReturnType<typeof createThreadDestinations>["returnToPage"];
  threadAt: ReturnType<typeof createThreadDestinations>["threadAtCurrentLocation"];
  travellingTo: (id: string) => boolean;
  marginCommitted: () => unknown;
  read: Pick<ReturnType<typeof createReadTracking>, "begin" | "present" | "abort">;
  onPrimaryChange?: () => void;
}) {
  let primary: PrimaryPresentation | null = null;

  // The paint follows what it reads, before it waits for preparation and in the
  // continuations it resumes after (`renderReading`).
  //
  // Before the page has read the log, an epoch with no thread draws the same line about
  // waiting, and repainting the margin and the anchors to say it again is work done
  // ahead of the first paint the user is waiting on, so all of them read as one
  // unchanging value. A thread the user starts in that window is drawn, and so is its
  // removal, the refusal of the last send included. A caller that asks for the reading
  // directly, through `present`, gets it: every phase owes a reading when asked.
  const presenter = applicationPresenter({
    region: "thread",
    reading: () =>
      runtime.statePhase === "waiting" && !threadList().length ? "waiting" : true,
    // A pass reads the latest root. The time it shows is followed with the rest of what
    // it reads, so a clock change claims another pass through the same presenter, whose
    // pipeline interrupts any in-flight preparation fiber synchronously.
    paint: (_value, current, resume) => renderReading(current, resume),
  });

  const present = () => presenter.present();

  // Each synchronous stretch wrapped in `resume` joins the presenter's signal reads,
  // of the publication and the clock. Interruption from a superseding claim or
  // disconnect aborts preparation and cancels surface callbacks without touching the
  // primary reader's live DOM; an actual failure cleans up and retains prior seats.
  function renderReading(
    current: () => boolean,
    resume: Resume,
  ): Effect.Effect<void, unknown> {
    const abort = new AbortController();
    const batch = beginThreadSeats();
    let surfaces: ReturnType<typeof renderSurfaces> | null = null;

    return Effect.gen(function* () {
      const [restorePlace, continueReplies, readTargets, primaryPreparation] = resume(
        () => {
          read.begin();
          // Where the user is on a thread, which this pass may take off the surface
          // drawing it (records/thread/focus.js, `holdThreadPlace`).
          const restore = holdThreadPlace(openThread, {
            threadAt,
            seated: (id) => Boolean(surfaceFocusTarget(id, { part: "thread" })),
            travellingTo,
          });
          const collection = readThreads();
          const { threads } = collection;
          const replies = holdReplyCompositions(threads, continueThread);
          const targets = () => {
            const anchors = anchorPlacement.read({
              threads,
              draft: readDraft(),
              actionAnchor: activeActionAnchor(),
              saved: draftsReading().flatMap((saved) => {
                const anchor = draftAnchor(saved);
                return anchor ? [{ context: saved.context, anchor }] : [];
              }),
            });
            if (anchors) {
              anchorPaint.paint(anchors);
              anchorControls.render(anchors);
            }
            drawingPaint.paint();
          };
          targets();
          surfaces = renderSurfaces(collection, surfaceView);
          void surfaces.completion.catch(() => {});
          const prepared = primary?.owner.isConnected
            ? primary.reader.prepare(collection, abort.signal)
            : null;
          return [restore, replies, targets, prepared] as const;
        },
      )();

      const primaryCandidate =
        primaryPreparation && "then" in primaryPreparation
          ? yield* Effect.tryPromise({
              try: () => primaryPreparation,
              catch: (error) => error,
            })
          : primaryPreparation;

      if (!current()) return;

      // Capture every core message age before yielding to a package.
      // Their shared clock refreshes this whole presentation, including its outlets.
      // Register the cohort's commit before yielding: its synchronous writes belong
      // to this requested reading, while preparation and continuity remain separate.
      yield* Effect.tryPromise({
        try: () =>
          Promise.all([
            surfaces!.completion,
            // The reader paints after this stretch, so what it reads is its own.
            Promise.resolve().then(() =>
              current() && primaryCandidate?.current()
                ? primaryCandidate.paint()
                : null,
            ),
          ]),
        catch: (error) => error,
      });

      resume(() => {
        if (!current()) return;
        // Preparation may materialize or retire targets without another publication.
        // Preserve immediate semantic paint, then refresh the same directory and its
        // retained decoration before any nominated surface actually moves.
        readTargets();
        surfaces!.commit();
        commitThreadSeats(batch);
        surfaceView.composition.finishPlacement();
        pageGeometry.pageShifted();
        read.present();
        // Continuity lands the user where the pass left their thread, a margin card
        // included, so it starts once the margin has committed (`marginCommitted`)
        // rather than when the whole pass settles. The margin's claim for what this
        // commit moved lands when this stretch's batch ends, so its commit is read a
        // microtask later. A margin owing no repaint has already committed; one that
        // repaints commits in the pipeline pass that follows. Continuity may reveal a
        // route needing this very presenter, and never joins the ticket it is completing.
        // Once the user is placed, a thread the primary held as the last resort goes
        // back to the page where the page now draws its place
        // (records/thread/destination.js, `returnToPage`).
        void Promise.resolve()
          .then(marginCommitted)
          .then(() => continueReplies(restorePlace))
          .then(returnToPage)
          .catch((error) => reportPageError(error, `Reply continuation failed`));
      })();
    }).pipe(
      Effect.onExit((exit) =>
        Exit.isSuccess(exit)
          ? Effect.void
          : Effect.sync(() => {
              abort.abort();
              surfaces?.cancel();
              if (Cause.hasInterruptsOnly(exit.cause)) return;
              if (!current()) return;
              // Placement and control preparation both read visual coordinates. A
              // failure in either invalidates the proxies retained from the previous
              // reading.
              anchorControls.withholdVisualActions();
              read.abort();
              primary?.reader.cancel();
              if (!current()) return;
              retainThreadSeats(batch);
            }),
      ),
    );
  }

  // One reader is the page's primary at a time (records/thread/destination.js). Leaf's own
  // chrome registers one that yields (`registerChromeThreadPresentation`, which the
  // runtime alone is handed): a reader the page's package registers
  // takes the place while it stands, since the author's presentation outranks Leaf's
  // defaults, and the chrome's returns when it leaves. `primary` says which holds it. The
  // chrome's `yielded`, asked before its reader goes, returns how to hand the reader
  // taking its place the conversation it shows, which runs once the package holds its
  // registration, as that reader may ask it to present.
  // A presentation that makes room for the agent's answer to the user's last turn
  // itself says so (`answersAtOnce`), and its reader draws that answer at once.
  const attachPresentation = (
    owner: Element,
    {
      render,
      reveal,
      answersAtOnce = false,
      messagesAside = false,
    }: PresentationSpec & { messagesAside?: boolean },
    onFailure: (() => void) | undefined = undefined,
  ) => {
    if (primary) throw new Error("The page already has a primary Thread presentation");
    const reader = createPrimaryReader(owner, render, surfaceView, () => present(), {
      answersAtOnce,
      messagesAside,
      ...(onFailure ? { onFailure } : {}),
    });
    const registration: PrimaryPresentation = { owner, open: reveal, reader };
    primary = registration;
    void present();
    return {
      reader,
      detach() {
        if (primary !== registration) return;
        primary = null;
        onPrimaryChange?.();
        reader.unregister();
        void present();
      },
    };
  };
  let yielding: PresentationEntry<YieldingPresentationSpec> | null = null;
  let authored: PresentationEntry | null = null;
  const restoreYielding = () => {
    if (yielding && !yielding.attached)
      yielding.attached = attachPresentation(yielding.owner, yielding.spec);
  };
  // A package's reader takes the place from the chrome's.
  const takePlace = (entry: PresentationEntry) => {
    const previous = yielding;
    const displaced = previous?.attached;
    const handOff = previous?.attached ? previous.spec.yielded() : null;
    if (previous?.attached) {
      previous.attached.detach();
      previous.attached = null;
    }
    try {
      entry.attached = attachPresentation(entry.owner, entry.spec, () =>
        nextRender(() => fallBack(entry)),
      );
    } catch (error) {
      if (displaced) restoreYielding();
      throw error;
    }
    authored = entry;
    if (handOff)
      queueMicrotask(() => {
        if (authored === entry) handOff();
      });
  };
  // A package's reader whose pass failed holds nothing: its threads, and the asks in
  // them, would stand in no surface the user can reach, and opening one would ask the
  // failed reader again. So it gives the place back to the chrome's, whose floating
  // panel draws them, until the package asks to draw again (`update`), when it takes
  // the place, and the thread open in the panel, back. It gives way on the next frame,
  // once the failed pass has rejected the `update` that asked for it, unless a later
  // pass of its own has painted by then.
  const fallBack = (entry: PresentationEntry) => {
    if (authored !== entry || !entry.attached?.reader.failed) return;
    entry.attached.detach();
    entry.attached = null;
    restoreYielding();
  };
  const presentThreads = <T extends PresentationSpec>(
    owner: Element,
    spec: T,
    install: (entry: PresentationEntry<T>) => void,
  ): ThreadPresentationHandle => {
    const entry: PresentationEntry<T> = { owner, spec, attached: null };
    install(entry);
    let active = true;
    return Object.freeze({
      get primary() {
        return Boolean(entry.attached);
      },
      update: ({ release = false } = {}) => {
        if (active && authored === entry && !entry.attached) takePlace(entry);
        if (release) entry.attached?.reader.release();
        return present();
      },
      unregister() {
        if (!active) return;
        active = false;
        entry.attached?.detach();
        entry.attached = null;
        const yieldingEntry: PresentationEntry | null = yielding;
        if (yieldingEntry === entry) yielding = null;
        if (authored === entry) {
          authored = null;
          restoreYielding();
        }
      },
    });
  };

  return {
    present,
    primaryPresentation: () => primary,
    registerThreadPresentation: (owner: Element, spec: PresentationSpec) =>
      presentThreads(owner, spec, takePlace),
    registerChromeThreadPresentation: (
      owner: Element,
      spec: YieldingPresentationSpec,
    ) =>
      presentThreads(owner, spec, (entry) => {
        if (yielding)
          throw new Error("The page already has a yielding Thread presentation");
        yielding = entry;
        if (!authored) entry.attached = attachPresentation(owner, spec);
      }),
  };
}
