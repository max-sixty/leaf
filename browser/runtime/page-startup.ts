/* The page's startup, which the document's root starts once it has drawn the page and
   let go of what the body held as parsed (document-root.js, `mountDocument`): the
   document's arrival, the state feed's start, the page's upgrade, the page's first
   presentation and the arrival's landing. It runs once, in the root's scope, in that
   order.

   - The arrival is read before widgets add display fragments or startup moves focus
     (records/document-arrival.js), and installed with the history and the thread the URL
     names (records/history.js, records/thread/address.js, features/version-continuity.js).
   - The state feed starts before the page's scripts run, with the first read boot began
     (host/state-feed.js), and adopts the first answer as soon as it lands. A widget
     whose module arrives after the answer then draws the user's recorded answer first,
     rather than the author's starting values and then the user's. Applying an answer
     needs nothing the upgrade draws: the authored states it folds onto were captured
     before the root drew (records/widget-loader.js, `prepareDocument`).
   - The upgrade: the page's scripts run over the page Leaf drew (records/leaf-root.js,
     `runHeadScripts`), the values a reload carried go onto the controls they drew, and
     the page counts as upgraded once what that drew stands (`data-lf-upgraded`). A saved
     comment box opens after it, since its placement certifies drawn content.
   - The first presentation waits for the page's first answer: the application's phase
     has left `waiting`, with a reading adopted or an answer that brought none (offline,
     refused, faulted), and no application still runs (`stateApplying`, which
     `StateApplication` sets before adoption publishes). Then it waits for whole-app
     presentation. An answer with no state presents, since the authored page under an
     unreachable server is a page, and saying so is the page status's job. A page whose
     first read fails waits on and presents on a later answer; a page declared failed
     (`lf-startup-failed`) is its readable fallback (prepaint.js) and never presents.
   - Once presented, the arrival lands: on the URL's fragment, the thread it names and
     the entry's record, then the "Page updated" notice where the page shows a revision
     the tab hadn't. The reader's snapshot starts the frame after (panel/reader.js).

   Each later answer, as on a reconnect or a return to a hidden page, is the feed's
   alone: nothing here runs again.

   It waits on nothing that waits on it. The root has drawn before it starts; whole-app
   presentation counts the regions their own draws, modules and data hold; the feed's
   answers wait on the network and their own application; and the arrivals it waits on
   once presented include work `afterPresentation` holds, which the stamp has released.
   A fault before the stamp is the startup's, which leaves the page its readable
   fallback; one after it is the landing's, reported as presentation's own. */
import { newestDraft, openDraft } from "./annotations/composing/box-acts.js";
import { raiseSelection } from "./annotations/composing/page-selection.js";
import { restoreDesignMode } from "./annotations/design-mode.js";
import { Atom, AtomRegistry, Cause, Effect, Layer, Stream } from "/vendor/effect-ui.js";
import type { AtomRead } from "./base/state-atom.js";
import { inChrome } from "./base/ui-marks.js";
import { registered } from "./lib/effect-helpers.js";
import { cancelRender, nextFrame } from "./lib/frame-pass.js";
import { releaseFocus } from "./dom/focus-layers.js";
import { focusDestination, focused } from "./dom/focus.js";
import { drawn } from "./dom/focus-targets.js";
import { watchOnScreenKeyboard } from "./dom/on-screen-keyboard.js";
import { drawn as whereDrawn } from "./records/thread/destination.js";
import { watchRootHeaders } from "./dom/root-headers.js";
import { retainUserIntent, type UserIntent } from "./dom/user-intent.js";
import { readerLayer } from "./panel/reader.js";
import { StateFeed, type BufferedRead } from "./host/state-feed.js";
import { readNavigationKind } from "./records/document-arrival.js";
import { arrive, beginArrival, mountHistory } from "./records/history.js";
import { runHeadScripts } from "./records/leaf-root.js";
import { watchMediaImages } from "./records/media.js";
import { watchNativeContent } from "./records/native-content.js";
import { entryView } from "./records/views.js";
import {
  createThreadAddress,
  urlThreadId,
  type OpenThread,
} from "./records/thread/address.js";
import { AnchorTravel } from "./features/anchor-travel.js";
import { Versions, type InitialDocument } from "./features/version.js";
import { openDocumentLayout, readDocumentHeaders } from "./readings/content-layout.js";
import { refuseBareText } from "./readings/passages.js";
import {
  afterPresentation,
  announcePageInterface,
  deferredArrival,
  markPagePresented,
  markPageUpgraded,
  whenArrived,
} from "./readings/presentation.js";
import { offlineInteractive, runtime, runtimeAtoms } from "./state/context.js";
import {
  applicationState,
  stateApplying,
  whenApplicationPresented,
} from "./state/semantic-state.js";
import { Notifications } from "./transport/notifications.js";
import { ServerClient, type ServerClientService } from "./transport/server-client.js";
import type { mountApplication } from "./application.js";

export type PageStartupOptions = Readonly<{
  app: ReturnType<typeof mountApplication>;
  // The served document's scripts, and nothing else of it: a closure here that named the
  // served source would hold it, and every node a revision has since removed, for as
  // long as the page stands.
  scripts: InitialDocument["scripts"];
  // The first state read, which boot began as it started.
  initialStateRead: Promise<BufferedRead>;
  // The intent a saved comment box's recovery holds, retained as boot started, so a
  // press made while the page arrives owns the page.
  recovery: UserIntent;
  // What hears the page's native layout read: the overlay's margin, where it presents
  // the page's annotations.
  layoutRead: ((changed: boolean) => unknown) | undefined;
}>;

/** Report a startup that could not finish, through `serverClient` where boot has one:
 *  the page is its readable fallback from then on (prepaint.js). */
export function reportStartupFailure(
  error: unknown,
  serverClient?: ServerClientService,
) {
  const reason = `page failed to start: ${error instanceof Error ? error.message : String(error)}`;
  window.lfDocumentLifetime.whenActive(`start ${reason}`, () => {
    window.dispatchEvent(
      new CustomEvent("lf-startup-failed", { detail: { reason, error } }),
    );
    try {
      if (serverClient) serverClient.reportPageError(error, "page failed to start");
      else reportError(error);
    } catch {
      reportError(error);
    }
    applicationState.setReach({ reach: "broken" });
  });
}

// Whether the page still waits for an answer to present: its phase is `waiting`, or an
// application is running.
const awaitingAnswer = Atom.make(
  (get) => get(runtimeAtoms.phase) === "waiting" || get(stateApplying.atom),
);

// The frame after the one a step runs in.
const frameAfter = Effect.callback<void>((resume) => {
  const frame = nextFrame(() => resume(Effect.void));
  return Effect.sync(() => cancelRender(frame));
});

// A fault other than the scope closing, handed to `report`.
const reporting = (report: (error: unknown) => void) =>
  Effect.catchCauseIf(
    (cause: Cause.Cause<unknown>) => !Cause.hasInterruptsOnly(cause),
    (cause) => Effect.sync(() => report(Cause.squash(cause))),
  );

/** The page's startup, which the document's root builds once it has drawn the page. */
export const pageStartup = ({
  app,
  scripts,
  initialStateRead,
  recovery,
  layoutRead,
}: PageStartupOptions) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const serverClient = yield* ServerClient;
      const feed = yield* StateFeed;
      const notifications = yield* Notifications;
      const versions = yield* Versions;
      const anchorTravel = yield* AnchorTravel;
      const read: AtomRead = (atom) => registry.get(atom);
      const { floatingPanel, items, writingResume, threadDestinations, overlay } = app;

      // A page declared failed is its readable fallback from then on and never presents,
      // though an answer arrives. A page whose module staged words it cannot read
      // (readings/passages.js, `refusesBareText`) reads past them afterwards, and
      // presented, it would pass for a page whose widgets work.
      let startupFailed = false;
      yield* registered(() => {
        const failed = () => (startupFailed = true);
        window.addEventListener("lf-startup-failed", failed, { once: true });
        return () => window.removeEventListener("lf-startup-failed", failed);
      });

      // The arrival, and the upgrade it lands through.
      const start = Effect.gen(function* () {
        // The document's arrival kind and initial URL, read before widgets add display
        // fragments or startup normalizes initial focus.
        const navigationKind = readNavigationKind();
        const arrivalUrl = new URL(location.href);

        if (!offlineInteractive) restoreDesignMode();
        // The entry's `?thread=` (records/thread/address.js).
        // The thread view standing open: the open thread where the floating panel or a
        // margin card draws it (records/thread/destination.js, `drawnAtom`).
        const openThreadAtom: Atom.Atom<OpenThread | null> = Atom.make((get) => {
          const open = whereDrawn(get);
          return open?.at === "primary" || open?.at === "card"
            ? { id: open.id, reader: open.at }
            : null;
        });
        const threadAddress = createThreadAddress({
          shown: openThreadAtom,
          putAway: (list, from) => {
            overlay?.inlineThreadView.dismiss();
            return floatingPanel.putThreadAway(list, from);
          },
          openPageThread: anchorTravel.openPageThread,
        });
        mountHistory({
          followFragment: (url) =>
            threadAddress.follow(url) ?? anchorTravel.followFragment(url),
          returnToFragment: anchorTravel.returnToFragment,
          returnUnder: anchorTravel.returnUnder,
          view: entryView,
          thread: {
            claim: threadAddress.claim,
            open: () => read(openThreadAtom),
            focusTarget: (id, part) =>
              threadDestinations.threadFocusTarget(id, { part }),
            name: threadAddress.name,
          },
          list: () => floatingPanel.listShown(),
          // A draft's box opens where the user stands, as the walk or Resume writing
          // opened it, with the user on the box, in its words or on a control inside it.
          draft: (key, intent) =>
            key.box && !key.control
              ? writingResume.showDraft(key.draft, { travel: false, intent })
              : writingResume.resumeDraft(key.draft, {
                  travel: false,
                  intent,
                  ...(key.caret && { caret: key.caret }),
                  ...(key.control && { control: key.control }),
                }),
          place: versions.captureView,
          controls: versions.captureControls,
        });
        // The document's one arrival (records/document-arrival.js; records/history.js,
        // `beginArrival`), whose intent every route it starts runs under, and which the
        // handoff of a reload Leaf asked for joins (features/version.js,
        // `installArrival`).
        const restoration = offlineInteractive ? null : beginArrival(navigationKind);
        const arrivalIntent = restoration?.intent ?? retainUserIntent({ since: 0 });
        let draftOpened = false;
        const landAutofocus = () => {
          let host: Element | null = null;
          for (const candidate of document.querySelectorAll("[autofocus]")) {
            if (!inChrome(candidate) && drawn(candidate)) {
              host = candidate;
              break;
            }
          }
          if (!host) return;
          const target = (!offlineInteractive && items.arrivalFocusIn(host)) || host;
          if (focused(read) !== target) focusDestination(target, "move");
        };
        const { arrival, landFragment, landArrival, reapplyCarry } =
          versions.installArrival({
            offline: offlineInteractive,
            navigation: navigationKind,
            restoration,
            url: arrivalUrl,
            intent: arrivalIntent,
            threadId: urlThreadId(arrivalUrl),
            landAutofocus,
            releaseInitialFocus: () => recovery.handoff(releaseFocus),
            wasDraftOpened: () => draftOpened,
            get: read,
          });
        const savedAnchoredCommentBox = offlineInteractive ? null : newestDraft();
        threadAddress.followOpenThread();
        const threadArrive = threadAddress.arrive(arrivalIntent, arrival.thread);
        // The arrival holds its work until it has run (records/history.js, `run`).
        const arriving = (work: () => PromiseLike<unknown>) =>
          restoration ? restoration.run(work) : work();
        if (threadArrive) void arriving(() => afterPresentation(threadArrive));

        // Any sticky page header is measured before widget modules fetch, so workspace
        // views fill the exact remaining viewport height from first paint.
        readDocumentHeaders();
        serverClient.revealLayer();
        feed.startFeed(initialStateRead);
        // The page's scripts run over the page Leaf drew (records/leaf-root.js), and the
        // values a reload carried go onto the controls they drew.
        yield* Effect.promise(() => runHeadScripts(scripts));
        reapplyCarry?.();
        watchNativeContent();
        watchMediaImages();
        watchRootHeaders();
        watchOnScreenKeyboard();
        // The page as its scripts leave it, every widget they changed drawn.
        yield* Effect.promise(() => whenApplicationPresented());
        // Read native document layout and subscribe annotations to its later changes.
        openDocumentLayout(layoutRead ? { onRead: layoutRead } : {});
        announcePageInterface();
        landFragment();
        // Anchoring opened as the page's scripts ran, and placement placed every anchor
        // then (records/thread/anchor-placement.js); the page counts as upgraded once
        // what that, and the steps above, drew stands.
        yield* Effect.promise(() => whenApplicationPresented());
        refuseBareText();
        markPageUpgraded();
        // The box takes the user in once it stands, which the page never waits for: a
        // window with no room for it would keep the page from presenting.
        draftOpened = Boolean(
          arrival.opensSavedAnchoredCommentBox && recovery() && savedAnchoredCommentBox,
        );
        if (draftOpened && savedAnchoredCommentBox) openDraft(savedAnchoredCommentBox);
        raiseSelection();
        return { arrival, landFragment, landArrival, restoration, arriving };
      });

      const present = ({
        arrival,
        landFragment,
        landArrival,
        restoration,
        arriving,
      }: Effect.Success<typeof start>) =>
        Effect.gen(function* () {
          // Saved state gates state-dependent interaction, not the commenting interface:
          // the page presents its first answer, whatever it brought, once drawn.
          yield* Stream.runForEachWhile(Atom.toStream(awaitingAnswer), (waiting) =>
            Effect.succeed(waiting),
          );
          yield* Effect.promise(() => whenApplicationPresented());
          if (startupFailed) return;
          markPagePresented();
          void arriving(() => whenArrived().then(landFragment));
          // An export arrives with no entry's record to return to, and takes no reader's
          // snapshot.
          if (!restoration) {
            landFragment();
            void landArrival(async () => {});
            return;
          }
          // The reader's snapshot takes no geometry on the path that gives the reader
          // the page.
          yield* frameAfter.pipe(
            Effect.andThen(Layer.build(readerLayer)),
            Effect.ignore,
            Effect.forkScoped,
          );
          overlay?.flushLayout();
          landFragment();
          yield* Effect.promise(() =>
            deferredArrival(arrive(restoration, landArrival)),
          );
          if (arrival.showsUpdatedNotice(runtime.currentRevision))
            notifications.notice("Page updated", {
              background: true,
            });
        });

      yield* start.pipe(
        Effect.flatMap((arrived) =>
          present(arrived).pipe(
            reporting((error) =>
              serverClient.reportCarried(error, "presentation failed"),
            ),
          ),
        ),
        reporting((error) => reportStartupFailure(error, serverClient)),
        Effect.forkScoped({ startImmediately: true }),
      );
    }),
  );
