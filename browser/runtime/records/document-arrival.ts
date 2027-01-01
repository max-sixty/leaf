/* Document-arrival precedence: one pure decision for what places the page when a
   document loads, shared by session history, revision continuity, fragment aiming and
   thread links.

   `readNavigationKind` reads how the document arrived once, so history, continuity,
   fragment aiming and thread arrival never disagree. It takes a reload or a traversal
   that either of the browser's two readings names: after Back from `about:blank`,
   WebKit's `navigation.activation` says "replace" (browser-support.md, "The kind of an
   arrival in WebKit"), and a page under Playwright's `page.clock` has no navigation
   timing.

   Precedence on arrival:
   - Reload or history traversal (`isRestoredNavigation`): the entry's `EntryRecord`
     owns the page place when present, whoever asked for the reload: the user, or Leaf
     for an update, a revision it can't patch in place or startup recovery
     (records/history.js). A `?thread=` or `#thread=` URL opens without scrolling only when
     the entry holds no record (`thread.kind === "restored"`).
   - Fresh navigation: there is no entry record. A `?thread=` or `#thread=` URL travels to
     the thread (`thread.kind === "fresh"`). Beside a `#fragment`, the thread opens without
     taking focus or moving the page (`besideFragment`), unless what the fragment names
     holds the thread's passage, as the tab the address names does: the thread is then the
     nearer place, and the page goes to it. Otherwise a `#fragment` aims the page
     (`aimsFragment`). A
     `savedView` from a different revision places the page only when no fragment aimed
     it (`restoresSavedView`); a "Page updated" notice is shown only when the page shows
     a revision newer than any the tab has shown (`showsUpdatedNotice(currentRevision)`).
     When none of those claims a fresh arrival, an element marked with HTML `autofocus`
     receives default arrival focus (`landsAutofocus`).
   - A new comment's box opens only where the entry's record says the user was in it. An
     unsent comment is otherwise a stop of the thread walk and a row of Threads. */

export type NavigationKind = "navigate" | "reload" | "traverse";

export type ThreadArrival =
  | { readonly kind: "none" }
  | { readonly kind: "restored"; readonly id: string }
  | { readonly kind: "fresh"; readonly id: string; readonly besideFragment: boolean };

type DocumentArrivalInput = {
  readonly offline: boolean;
  readonly navigation: NavigationKind;
  readonly hasEntryRecord: boolean;
  readonly hasSavedView: boolean;
  readonly savedViewRevision: number | null | undefined;
  /** The newest revision the tab has shown, or 0 where it has shown none. */
  readonly newestShown: number;
  readonly threadId: string | null;
  /** Whether the fragment names a place other than one holding the thread's passage. */
  readonly hasFragmentTarget: boolean;
};

type DocumentArrival = {
  readonly thread: ThreadArrival;
  readonly aimsFragment: boolean;
  readonly showsUpdatedNotice: (currentRevision: number | null) => boolean;
  readonly restoresSavedView: (
    aimedAt: boolean,
    currentRevision: number | null,
  ) => boolean;
  readonly landsAutofocus: (
    aimedAt: boolean,
    currentRevision: number | null,
  ) => boolean;
};

/** Whether `navigation` is a browser-restored arrival (reload or history traversal). */
export const isRestoredNavigation = (navigation: NavigationKind) =>
  navigation === "reload" || navigation === "traverse";

/** Read how this document arrived once. Either reading alone can miss a restored arrival,
 *  and neither names one that wasn't. */
export function readNavigationKind(): NavigationKind {
  const [timing] = performance.getEntriesByType(
    "navigation",
  ) as PerformanceNavigationTiming[];
  const kinds = [timing?.type, window.navigation?.activation?.navigationType];
  if (kinds.includes("reload")) return "reload";
  return kinds.includes("back_forward") || kinds.includes("traverse")
    ? "traverse"
    : "navigate";
}

/** Resolve document-arrival precedence from its pure inputs. */
export function resolveDocumentArrival(input: DocumentArrivalInput): DocumentArrival {
  const restored = isRestoredNavigation(input.navigation);
  const fresh = !restored;
  const activeEntryRecord = !input.offline && restored && input.hasEntryRecord;
  const thread: ThreadArrival =
    activeEntryRecord || !input.threadId
      ? { kind: "none" }
      : restored
        ? { kind: "restored", id: input.threadId }
        : {
            kind: "fresh",
            id: input.threadId,
            besideFragment: input.hasFragmentTarget,
          };
  const aimsFragment = thread.kind === "fresh" ? thread.besideFragment : fresh;
  const showsUpdatedNotice = (currentRevision: number | null) =>
    !input.offline &&
    currentRevision !== null &&
    input.newestShown > 0 &&
    input.newestShown < currentRevision;
  const restoresSavedView = (aimedAt: boolean, currentRevision: number | null) =>
    !input.offline &&
    fresh &&
    !aimedAt &&
    input.hasSavedView &&
    input.savedViewRevision !== currentRevision;
  const landsAutofocus = (aimedAt: boolean, currentRevision: number | null) =>
    fresh &&
    thread.kind === "none" &&
    !aimedAt &&
    !restoresSavedView(aimedAt, currentRevision);

  return {
    thread,
    aimsFragment,
    showsUpdatedNotice,
    restoresSavedView,
    landsAutofocus,
  };
}
