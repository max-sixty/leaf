/* Document-arrival precedence: one pure decision for what places the page when a
   document loads, shared by session history, revision continuity, fragment aiming,
   thread links, waiting-draft recovery and saved anchored comment box recovery.

   The browser reports how the document arrived through two APIs that spell the same
   three kinds differently: `navigation.activation.navigationType` ("push" | "replace" |
   "reload" | "traverse") and `PerformanceNavigationTiming.type` ("navigate" | "reload" |
   "back_forward" | "prerender"). `readNavigationKind` reads that fact once so history,
   continuity, fragment aiming, thread arrival and draft recovery never disagree.

   Precedence on arrival:
   - Reload or history traversal (`isRestoredNavigation`): the entry's `EntryRecord`
     owns the page place when present, whoever asked for the reload: the user, or Leaf
     for an update, a revision it can't patch in place or startup recovery
     (records/history.js). A `?thread=` or `#thread=` URL opens without scrolling only when
     the entry holds no record (`thread.kind === "restored"`).
   - Fresh navigation: there is no entry record. A `?thread=` or `#thread=` URL travels to
     the thread (`thread.kind === "fresh"`), opening beside any authored `#fragment` without
     taking focus (`besideFragment`). A `#fragment` aims the page (`aimsFragment`). A
     `savedView` from a different revision places the page only when no fragment aimed
     it and no saved anchored comment box reopened (`restoresSavedView`); an "Updated to ..." notice is
     shown only when `savedView` came from an earlier revision
     (`showsUpdatedNotice(currentRevision)`). When none of those claims a fresh
     arrival—and no saved anchored comment box reopened—an element marked with HTML `autofocus`
     receives default arrival focus (`landsAutofocus`).
   - Any online arrival where neither an entry record nor a thread URL claims the
     arrival allows a saved anchored comment box to reopen (`opensSavedAnchoredCommentBox`). */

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
  readonly threadId: string | null;
  readonly hasFragmentTarget: boolean;
};

type DocumentArrival = {
  readonly thread: ThreadArrival;
  readonly opensSavedAnchoredCommentBox: boolean;
  readonly aimsFragment: boolean;
  readonly showsUpdatedNotice: (currentRevision: number | null) => boolean;
  readonly restoresSavedView: (
    aimedAt: boolean,
    currentRevision: number | null,
    draftOpened?: boolean,
  ) => boolean;
  readonly landsAutofocus: (
    aimedAt: boolean,
    currentRevision: number | null,
    draftOpened?: boolean,
  ) => boolean;
};

/** Whether `navigation` is a browser-restored arrival (reload or history traversal). */
export const isRestoredNavigation = (navigation: NavigationKind) =>
  navigation === "reload" || navigation === "traverse";

/** Normalize Navigation API and PerformanceNavigationTiming arrival kinds into one enum. */
export function normalizeNavigationKind(
  activationType?: string | null,
  performanceType?: string | null,
): NavigationKind {
  if (activationType === "reload") return "reload";
  if (activationType === "traverse") return "traverse";
  if (activationType === "push" || activationType === "replace") return "navigate";
  if (performanceType === "reload") return "reload";
  if (performanceType === "back_forward") return "traverse";
  return "navigate";
}

/** Read how this document arrived once from the browser's navigation APIs. */
export function readNavigationKind(): NavigationKind {
  const activationType =
    typeof window !== "undefined"
      ? window.navigation?.activation?.navigationType
      : undefined;
  const performanceType =
    typeof performance !== "undefined"
      ? (
          performance.getEntriesByType("navigation")[0] as
            | PerformanceNavigationTiming
            | undefined
        )?.type
      : undefined;
  return normalizeNavigationKind(activationType, performanceType);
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
  const opensSavedAnchoredCommentBox =
    !input.offline && !activeEntryRecord && thread.kind === "none";
  const aimsFragment = fresh;
  const showsUpdatedNotice = (currentRevision: number | null) =>
    !input.offline &&
    input.hasSavedView &&
    currentRevision !== null &&
    typeof input.savedViewRevision === "number" &&
    input.savedViewRevision < currentRevision;
  const restoresSavedView = (
    aimedAt: boolean,
    currentRevision: number | null,
    draftOpened = false,
  ) =>
    !input.offline &&
    fresh &&
    !aimedAt &&
    !draftOpened &&
    input.hasSavedView &&
    input.savedViewRevision !== currentRevision;
  const landsAutofocus = (
    aimedAt: boolean,
    currentRevision: number | null,
    draftOpened = false,
  ) =>
    fresh &&
    thread.kind === "none" &&
    !aimedAt &&
    !draftOpened &&
    !restoresSavedView(aimedAt, currentRevision);

  return {
    thread,
    opensSavedAnchoredCommentBox,
    aimsFragment,
    showsUpdatedNotice,
    restoresSavedView,
    landsAutofocus,
  };
}
