/* Document-arrival precedence: one pure decision for what places the page when a
   document loads, shared by session history, revision continuity, fragment aiming,
   thread links, waiting-draft recovery and saved-composer recovery.

   The browser reports how the document arrived through two APIs that spell the same
   three kinds differently: `navigation.activation.navigationType` ("push" | "replace" |
   "reload" | "traverse") and `PerformanceNavigationTiming.type` ("navigate" | "reload" |
   "back_forward" | "prerender"). `readNavigationKind` reads that fact once so history,
   continuity, fragment aiming, thread arrival and draft recovery never disagree.

   Precedence on arrival:
   - Reload or history traversal (`isRestoredNavigation`): the entry's `EntryRecord`
     owns the page place when present. A Leaf-initiated reload's handoff adds only what
     the record does not hold (`handoffScope === "placed"` on the same entry, or
     `"document"` for form/disclosure/pointer/comparison state alone when Back reached
     another entry before Leaf started). A `?thread=` URL opens without scrolling only
     when the entry holds no record (`thread.kind === "restored"`).
   - Fresh navigation: there is no entry record. A `?thread=` URL travels to the thread
     (`thread.kind === "fresh"`), opening beside any authored `#fragment` without taking
     focus (`besideFragment`). A `#fragment` aims the page (`aimsFragment`). A
     `savedView` from a different revision places the page only when no handoff arrived
     and no fragment aimed it (`restoresSavedView(aimedAt, currentRevision)`); an
     "Updated to ..." notice is shown only when `savedView` came from an earlier
     revision (`showsUpdatedNotice(currentRevision)`). When none of those claims a fresh
     arrival—and no saved composer reopened—an element marked with HTML `autofocus`
     receives default arrival focus (`landsAutofocus`).
   - Any online arrival where neither an entry record nor a `?thread=` URL claims the
     arrival allows a saved selection composer to reopen (`opensSavedComposer`). */

export type NavigationKind = "navigate" | "reload" | "traverse";

type HandoffScope = "none" | "document" | "placed";

export type ThreadArrival =
  | { readonly kind: "none" }
  | { readonly kind: "restored"; readonly id: string }
  | { readonly kind: "fresh"; readonly id: string; readonly besideFragment: boolean };

type DocumentArrivalInput = {
  readonly offline: boolean;
  readonly navigation: NavigationKind;
  readonly hasEntryRecord: boolean;
  readonly hasHandoff: boolean;
  readonly handoffPlacesUser: boolean;
  readonly handoffHandedFocus: boolean;
  readonly hasSavedView: boolean;
  readonly savedViewRevision: number | null | undefined;
  readonly threadId: string | null;
  readonly hasFragmentTarget: boolean;
};

type DocumentArrival = {
  readonly handoffScope: HandoffScope;
  readonly returnsRecordFocus: boolean;
  readonly thread: ThreadArrival;
  readonly opensSavedComposer: boolean;
  readonly aimsFragment: boolean;
  readonly showsUpdatedNotice: (currentRevision: number | null) => boolean;
  readonly restoresSavedView: (
    aimedAt: boolean,
    currentRevision: number | null,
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

/** Admit a reload handoff only when it targets a revision no newer than this document.
 * A handoff from a document whose runtime never started names no revision (`undefined`)
 * and carries only the controls the user changed there. */
export function acceptHandoff<T extends { revision?: unknown }>(
  handoff: T | null | undefined,
  currentRevision: number | null,
): T | null {
  if (!handoff || currentRevision === null) return null;
  const at = handoff.revision;
  if (at === undefined) return handoff;
  return typeof at === "number" && Number.isInteger(at) && at <= currentRevision
    ? handoff
    : null;
}

/** Resolve document-arrival precedence from its pure inputs. */
export function resolveDocumentArrival(input: DocumentArrivalInput): DocumentArrival {
  const restored = isRestoredNavigation(input.navigation);
  const fresh = !restored;
  const activeEntryRecord = !input.offline && restored && input.hasEntryRecord;
  const handoffScope: HandoffScope =
    input.offline || !input.hasHandoff
      ? "none"
      : input.handoffPlacesUser
        ? "placed"
        : "document";
  const returnsRecordFocus =
    handoffScope === "placed" ? !input.handoffHandedFocus : true;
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
  const opensSavedComposer =
    !input.offline && !activeEntryRecord && thread.kind === "none";
  const aimsFragment = fresh;
  const showsUpdatedNotice = (currentRevision: number | null) =>
    !input.offline &&
    input.hasSavedView &&
    currentRevision !== null &&
    typeof input.savedViewRevision === "number" &&
    input.savedViewRevision < currentRevision;
  const restoresSavedView = (aimedAt: boolean, currentRevision: number | null) =>
    !input.offline &&
    handoffScope === "none" &&
    fresh &&
    !aimedAt &&
    input.hasSavedView &&
    input.savedViewRevision !== currentRevision;
  const landsAutofocus = (
    aimedAt: boolean,
    currentRevision: number | null,
    draftOpened = false,
  ) =>
    fresh &&
    handoffScope === "none" &&
    thread.kind === "none" &&
    !aimedAt &&
    !draftOpened &&
    !restoresSavedView(aimedAt, currentRevision);

  return {
    handoffScope,
    returnsRecordFocus,
    thread,
    opensSavedComposer,
    aimsFragment,
    showsUpdatedNotice,
    restoresSavedView,
    landsAutofocus,
  };
}
