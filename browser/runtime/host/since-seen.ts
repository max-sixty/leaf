/* What changed since the user last saw the page, and the row Versions names for it.

   A revision counts as seen when it is on the page while the user is there: reading it,
   as a message's read also asks (transport/user-attention.js), with the reading continuous
   (base/reading-continuity.js). Revisions landing while the user types in a terminal
   beside the browser are not seen. When the user leaves, the tab going hidden or
   closing or the window losing focus to another application, the tab posts a `seen`
   event naming the newest revision it showed them, with `keepalive` so a closing
   document's send arrives, and hands the same revision to the document a reload brings
   (tab storage, read once), so a reload does not count as unseen what the user watched
   land. Where Leaf reloads the page while they are there, the tab hands over the
   revision the reload brings, as one they saw. Whether the user saw a revision is a
   logged fact, not browser storage, for the reason a message's read is: the page has one
   user, who reads it in more than one browser and tab (`events.md`, "Read state").

   The version the user last saw is the newest stamped one at or before the newest
   revision they saw: the higher of the server's `seen` (server/records/read-state.ts,
   `seenRevision`), which every tab of the page's one user writes, and what this tab
   showed itself. The user chose to count from a version, which a notice can name,
   rather than from the revision they left, from the previous version, or from each
   change until they looked at it. So drafts between versions add up. Where the page has
   no version at or before what the user saw, the count starts at the revision they
   left, which Versions lists as "Your last visit". Once they have seen the live
   revision too, Versions lists the one they saw before it (`last_visit`) as "An earlier
   visit". A comparison with a visit follows that row, so coming back to a newer
   revision marks what changed since they left.

   An agent can go days without publishing, so most of what changed since that version may
   be what the user has read since. Where they had a later revision on screen, the
   comparison also says what is new since that one (`lastVisit`,
   features/version-comparison.js, `diffSince`): the notice counts it first ("1 change
   since your last visit, 40 since v2"), its bars stand darker than the rest, and `h`
   walks it alone.

   A data source moves no revision, so `seen` is posted too where one was set since the
   last, and a return to new values alone counts from that visit (`moved`). A comparison
   reads the values as that event found them (server/records/page-data.ts, `valuesAt`).

   What the user did themselves is no news to them, so whichever of these the arrival
   finds is compared as the log stood then (`through`), with their edits and answers up to
   it. What they do after coming back is a change since it. The log doesn't say when a
   visit ended, since a revision is `seen` once, so anything logged while they were away
   counts as part of it too.

   When the user comes back, by a load, a return to a hidden tab once its first
   refreshed reading is in, or focus returning to the window, to a revision newer than
   any they saw, a notice says how much changed since the version they last saw ("3
   changes since v12") and offers Show changes as its press (transport/notifications.js,
   `press`), which marks those changes. A return to a draft they watched land says
   nothing, though it differs from that version, since nothing in it is news. The
   notice is news, as a revision's arrival is: it waits behind the user's own commands
   and passes with its press after a notice's time (transport/notifications.js), and Versions
   keeps the lasting route. A revision landing while the notice is counted starts the
   count again. The page arrives unmarked: the user chose to call the marks
   up with a key rather than have them waiting, and to be told on return that there is
   something to call up, in a notice that passes like the others. Rejected: holding the
   notice and its press until the user's next input, as an Undo's is held, which held
   the panel's seat for the agent's status until the user acted. The count waits until
   the page has first shown (readings/presentation.js, `afterPresentation`), so the
   comparison it runs (features/version.js, `changesSince`), a fetch of the version's
   reading and a diff, never delays that first showing. On a page already shown, a
   return counts at once, even while a widget or a task the page announced is still
   drawing. On a load, the page's arrival, its landing on the URL's fragment included,
   doesn't wait for the count.

   Versions names the version the user last saw "last seen" while the page holds
   changes since then, and opens on it, else on the newest older version (features/version-picker.js,
   `sawLast`). `v` there presses the Compare of the version the user stands on, so
   `g V v` marks what Show changes does, and the same keys take the marks off again,
   since Versions opens on the row compared with. Show changes names Versions'
   Compare key, so its keys read `g V v` (panel/page-keys/touch-controls.ts, `pressesOf`). The
   user chose to keep this comparison in Versions, where every other base is, at the
   cost of three presses rather than one. Rejected:
   a page key of its own, a bare `v` toggling it on every page, which set the
   comparison apart from Versions. The base is the one found at the user's arrival,
   so watching a revision land doesn't move what Versions names until they leave and
   come back.

   As the page opens, the draft the user left on it is said after this count
   (panel/saved-drafts.ts).

   Only the page itself takes part: a sample or other framed page is part of the page
   around it, and a reader of a hosted copy, who has no private page until they act
   (transport/server-client.js), neither records nor is told. */
import { Atom, AtomRegistry, Effect, FiberHandle, Layer } from "/vendor/effect-ui.js";
import { type AtomRead, createStateAtom } from "../base/state-atom.js";
import { DocumentConfig } from "../state/context.js";
import { runtimeAtoms } from "../state/context.js";
import { continuousAtom, readingIsContinuous } from "../base/reading-continuity.js";
import { unhandledRunner } from "../base/effect-runtime.js";
import { onWindowLeft } from "../dom/user-inputs.js";
import { isUserFocused } from "../transport/user-attention.js";
import { ServerClient } from "../transport/server-client.js";
import { pagePresented } from "../base/page-readiness.js";
import { afterPresentation } from "../readings/presentation.js";
import { tabValue } from "../state/storage.js";
import { Notifications } from "../transport/notifications.js";
import {
  Versions,
  changesSince,
  countSince,
  sawLast,
  selectedBaseAtom,
} from "../features/version.js";
import { comparableAt, sinceSeen } from "../features/version-picker.js";
import {
  type BaseRevision,
  type ComparisonBase,
  revisionBase,
} from "../features/version-comparison.js";
import type { ServedReading, ServedRevision } from "../../types/contract.js";

// The newest revision a tab showed as its page left, which the tab keeps for the page
// that loads next in it, or the one Leaf's own reload brings a user who is there.
const handedOn = tabValue("lf-seen-handoff");

// With the version of the page's data it showed then.
type Seen = ServedRevision & { data?: string | null };

const hasStateAtom = Atom.make((get) => get(runtimeAtoms.state) !== null);
const seenContextAtom = Atom.make((get) => ({
  hasState: get(hasStateAtom),
  current: get(runtimeAtoms.revision),
  active: get(runtimeAtoms.active),
  seen: get(runtimeAtoms.seen),
  dataMoved: get(runtimeAtoms.seenDataMoved),
  lastVisit: get(runtimeAtoms.lastVisit),
  versions: get(runtimeAtoms.versions),
}));

export type SinceSeenOptions = Readonly<{
  markSeen: (revision: number) => unknown;
  // Whether the floating panel's Versions stands open (panel/panel-state.js).
  versionsShown: (get: AtomRead) => boolean;
  // Says a draft left on the page (panel/saved-drafts.js).
  announceSavedDraft: Effect.Effect<
    void,
    never,
    AtomRegistry.AtomRegistry | Notifications
  >;
}>;

export const sinceSeenLayer = ({
  markSeen,
  versionsShown,
  announceSavedDraft,
}: SinceSeenOptions) =>
  Layer.effectDiscard(
    Effect.gen(function* () {
      const config = yield* DocumentConfig;
      const registry = yield* AtomRegistry.AtomRegistry;
      const serverClient = yield* ServerClient;
      const notifications = yield* Notifications;
      const versions = yield* Versions;
      const read: AtomRead = (atom) => registry.get(atom);

      // A load or a return the user hasn't yet been told about.
      let arriving = true;
      // Whether the draft left on the page is still to be said, as it is where a later
      // arrival stops the count before it.
      let opening = true;
      // The newest live revision this tab showed the user, or the one a reload handed over.
      let shown = (read(handedOn) ?? null) as Seen | null;
      registry.set(handedOn, undefined);
      // The newest revision this tab has posted, so a blur and the hide after it send once.
      let posted = 0;
      // Counts arrivals, so a notice stands only until the next arrival
      // (transport/notifications.js, `stands`). `runTell` aborts any prior count
      // in flight.
      const arrival = createStateAtom(0, { registry });
      const runTell = yield* FiberHandle.makeRuntime<
        AtomRegistry.AtomRegistry | ServerClient | Notifications,
        never,
        void
      >().pipe(Effect.map(unhandledRunner));

      const takesPart = (hasState: boolean) =>
        window === window.top &&
        config.liveRoot &&
        serverClient.sessionIsActive() &&
        hasState;
      const attended = () => isUserFocused(serverClient) && readingIsContinuous();
      const newestSeen = (seen: Seen | null) =>
        !shown || (seen && seen.revision >= shown.revision) ? seen : shown;
      const versionAt = (
        seen: { revision: number } | null,
        versions: ServedReading["versions"],
      ) =>
        seen
          ? (versions.findLast((entry) => entry.revision <= seen.revision) ?? null)
          : null;
      // The notice of what changed since `base`, said once the count of the revision
      // being read is in, and only while no later arrival has come, nothing is marked
      // meanwhile and the page still holds changes since it.
      function tell(base: ComparisonBase, mine: number) {
        const holds = (get: AtomRead) =>
          mine === get(arrival.atom) &&
          !get(selectedBaseAtom) &&
          sinceSeen(base, get(runtimeAtoms.revision));
        return Effect.gen(function* () {
          if (!pagePresented())
            yield* Effect.promise(() => afterPresentation(() => undefined));
          if (!holds(read)) return;
          const changes = yield* changesSince(base);
          if (changes.length && holds(read))
            notifications.notice(countSince(changes, base), {
              background: true,
              stands: holds,
              press: {
                action: "show-changes",
                // Versions' Compare key, `g V v`, which compares the version Versions
                // opens at, this one. While Versions stands, its `v` compares
                // whichever version the user is on, so the press names no command
                // and shows no keys there.
                get command() {
                  return versionsShown(read) ? null : "panel.floating.versions.compare";
                },
                run: () => versions.showComparison(base),
                stands: holds,
              },
            });
        }).pipe(Effect.ignore);
      }

      function present() {
        const {
          hasState,
          current,
          active,
          seen,
          dataMoved,
          lastVisit,
          versions: versionEntries,
        } = registry.get(seenContextAtom);
        const showsActive = active !== null && current === active.revision;
        if (!takesPart(hasState) || current === null || !showsActive || !attended())
          return;
        if (arriving) {
          arriving = false;
          const mine = arrival.peek() + 1;
          arrival.set(mine);
          const latestSeen = newestSeen(seen);
          const newer = latestSeen !== null && latestSeen.revision < current;
          // A value this tab showed as the user left it is no news.
          const moved =
            !newer && dataMoved && shown?.data !== read(runtimeAtoms.data).version;
          const missed = newer || moved;
          const left = missed ? latestSeen : lastVisit;
          const through = read(runtimeAtoms.seq);
          const visited: BaseRevision | null = left && {
            ...left,
            visit: missed ? "your last visit" : "an earlier visit",
            moved,
            through,
          };
          const version = versionAt(latestSeen, versionEntries);
          const since: BaseRevision | null =
            version && comparableAt(version.revision, current)
              ? {
                  ...version,
                  through,
                  ...(visited && visited.revision > version.revision
                    ? { lastVisit: revisionBase(visited) }
                    : {}),
                }
              : visited;
          sawLast(since);
          const compared = read(selectedBaseAtom);
          if (
            (compared?.visit || compared?.lastVisit) &&
            (compared.revision !== since?.revision ||
              compared.visit !== since.visit ||
              compared.lastVisit?.revision !== since.lastVisit?.revision)
          )
            if (since && sinceSeen(since, current))
              versions.showComparison(revisionBase(since));
            else versions.endComparison({ spoken: false });
          const told = since && missed ? tell(revisionBase(since), mine) : Effect.void;
          runTell(
            told.pipe(
              Effect.andThen(opening ? announceSavedDraft : Effect.void),
              Effect.andThen(Effect.sync(() => void (opening = false))),
            ),
          );
        }
        if ((shown?.revision ?? 0) < current) shown = active;
      }

      function leave() {
        const watched = !arriving;
        arriving = true;
        const { hasState, active, seen, dataMoved } = registry.get(seenContextAtom);
        if (!shown || !takesPart(hasState)) return;
        const { version } = read(runtimeAtoms.data);
        const newValues = watched && dataMoved && shown.data !== version;
        if (watched) shown = { ...shown, data: version };
        const next = (watched && serverClient.leafReloads() && active) || shown;
        // Unloading hides the page after `pagehide`, so this runs again as `arriving`
        // and must keep the newer revision.
        const held = read(handedOn) as Seen | undefined;
        if (!held || held.revision <= next.revision) registry.set(handedOn, next);
        if (newValues || shown.revision > Math.max(seen?.revision ?? 0, posted)) {
          posted = shown.revision;
          markSeen(shown.revision);
        }
      }

      const stopContinuity = registry.subscribe(continuousAtom, (continuous) => {
        if (!continuous) arriving = true;
        present();
      });
      const stopActive = serverClient.onSessionActive(present);
      const onVisibility = () => {
        if (document.visibilityState === "hidden") leave();
      };
      addEventListener("focus", present);
      yield* onWindowLeft(leave);
      document.addEventListener("visibilitychange", onVisibility);
      addEventListener("pagehide", leave);
      const stopContext = registry.subscribe(seenContextAtom, () => present(), {
        immediate: true,
      });

      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          stopContext();
          window.removeEventListener("focus", present);
          document.removeEventListener("visibilitychange", onVisibility);
          window.removeEventListener("pagehide", leave);
          stopActive();
          stopContinuity();
          arrival.dispose();
        }),
      );
    }),
  );
