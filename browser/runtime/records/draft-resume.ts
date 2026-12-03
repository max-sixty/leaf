/* Resume writing (`g i`, `resumeDraft`, `showDraft`) and orphaned-draft relocation
   into the page comment (`moveToPage`).

   Each draft's owner registers a `DraftHost` for its prefix (`registerDraftHost`) or
   supplies `resume` through `watchDraft`; any other draft is held by a live editor
   registered for its context, each for its owner's lifetime. */

import { runtime } from "../state/context.js";
import { randomId } from "../base/ids.js";
import { focusDestination } from "../dom/focus.js";
import { readCaret } from "../dom/focus-targets.js";
import { namedIn } from "./carry.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { leavePageModes } from "../dom/page-modes.js";
import { passErrorsAt, raiseError } from "../transport/errors.js";
import { notice } from "../transport/notifications.js";
import {
  PAGE_DRAFT,
  atEnd,
  currentWritingPlace,
  findWritingPlace,
  hasWritingPlaceAtom,
  isSavedPageDraft,
  keepWritingPlace,
  latestSavedPageDraft,
  loadDraft,
  moveDraft,
  noticeDraftKept,
  pageDraftContext,
  saveDraft,
  swapPageDraft,
  tellDraft,
} from "./drafts.js";
import {
  editorsForContext,
  findDraftHost,
  firstEditorForContext,
  forgetWritingPlace,
  hasEditorsForContext,
} from "./draft-editors.js";
import { readAtom } from "../base/state-atom.js";
import type { Caret } from "../base/held-place.js";
import type { Command } from "../dom/keyboard/bindings.js";
import type { WritingPlace } from "./drafts.js";
import type { DraftEditor, DraftRoute, EditorDestination } from "./draft-editors.js";

// Words nothing on the active document holds a box for, as when a version removes the
// content an edit was for, join the page's own draft after the words it already holds,
// and Resume writing moves with them (`moveDraft`): one copy, sent or put away like
// any page comment. Whatever took the box away, the words now stand where a comment
// about no particular place is written.
function moveToPage(ctx: string) {
  const words = loadDraft(ctx)?.text ?? "";
  const text = [loadDraft(PAGE_DRAFT)?.text, words].filter(Boolean).join("\n\n");
  const place = currentWritingPlace();
  const editor = firstEditorForContext(ctx) ?? firstEditorForContext(PAGE_DRAFT);
  const selection =
    place?.context === ctx ? place.selection : readCaret(editor?.input ?? null);
  const moved = moveDraft(ctx, PAGE_DRAFT, text);
  if (moved === null) return false;
  const shift = text.length - words.length;
  const [start, end, ...direction] = selection ?? [0, 0];
  keepWritingPlace({
    context: PAGE_DRAFT,
    selection: [start + shift, end + shift, ...direction],
    generation: randomId(),
  });
  tellDraft(PAGE_DRAFT, moved);
  return true;
}

// Park the floating panel's live page draft under a saved `page:<id>` context so the
// panel field empties while its words stay selectable in Threads → Drafts.
export function parkPageDraft(
  raw: string,
  selection: Caret | null = readCaret(firstEditorForContext(PAGE_DRAFT)?.input ?? null),
): string | null {
  if (!raw.trim()) return null;
  const target = pageDraftContext(randomId());
  if (!swapPageDraft(PAGE_DRAFT, target)) {
    saveDraft(target, raw);
    tellDraft(PAGE_DRAFT, null);
  }
  forgetWritingPlace(PAGE_DRAFT);
  keepWritingPlace({ context: target, selection, generation: randomId() });
  return target;
}

// Pop the latest saved `page:<id>` draft back into `PAGE_DRAFT` without parking
// anything (used when the panel box is empty).
export function popPageDraft(): WritingPlace | null {
  const ctx = latestSavedPageDraft();
  if (!ctx) return null;
  return promoteSavedPageDraft(ctx, findWritingPlace(ctx)?.selection ?? null);
}

function promoteSavedPageDraft(
  ctx: string,
  selection: Caret | null,
): WritingPlace | null {
  const editor = firstEditorForContext(PAGE_DRAFT);
  const currentSelection = readCaret(editor?.input ?? null) ?? atEnd(PAGE_DRAFT);
  const parkedContext = pageDraftContext(randomId());
  const swapped = swapPageDraft(ctx, PAGE_DRAFT, parkedContext);
  if (!swapped) {
    forgetWritingPlace(ctx);
    return null;
  }
  if (swapped.parked) {
    keepWritingPlace({
      context: parkedContext,
      selection: currentSelection,
      generation: randomId(),
    });
  }
  for (const view of editorsForContext(PAGE_DRAFT)) view.own?.();
  const place: WritingPlace = {
    context: PAGE_DRAFT,
    selection: selection ?? [swapped.text.length, swapped.text.length],
    generation: randomId(),
  };
  keepWritingPlace(place);
  forgetWritingPlace(ctx);
  if (swapped.parked) noticeDraftKept();
  return place;
}

// The command resumes the writing place; `resumeDraft` resumes the draft a press names,
// as a row of Threads' Drafts does, at the caret the place last kept for it, else at its
// words' end, or on a control inside its box the route names (`control`), as history
// returns the user to one (`draftFocus`). Opening a draft is no content edit, so it
// leaves the writing place where it was. Each travels to the draft, a Back step, except where the caller opens it
// where the user stands (`travel: false`), as a press on its passage's margin marker
// does (thread/destination.js).
export function createWritingResume({
  arriveEditor,
}: {
  arriveEditor: (
    resolve: () => EditorDestination | null | undefined,
    options: {
      intent: ReturnType<typeof retainUserIntent>;
      caret: Caret | null;
      onFrame?: boolean;
      travel?: boolean;
    },
  ) => Promise<Element | null | undefined>;
}): {
  command: Command;
  resumeDraft: (ctx: string, route?: DraftRoute) => Promise<void>;
  showDraft: (ctx: string, route?: DraftRoute) => Promise<boolean>;
} {
  const holdsBox = (ctx: string) => {
    if (isSavedPageDraft(ctx)) return hasEditorsForContext(PAGE_DRAFT);
    const host = findDraftHost(ctx);
    if (host) return host.holds ? host.holds(ctx) : true;
    return hasEditorsForContext(ctx);
  };
  const resume = () => {
    const place = currentWritingPlace();
    return place ? resumeAt(place) : Promise.resolve();
  };
  // A route that names the caret, as a return to an entry the user left writing does
  // (history.js), puts it there rather than where the words were last written.
  const resumeDraft = (ctx: string, route: DraftRoute = {}) => {
    const place = findWritingPlace(ctx) ?? {
      context: ctx,
      selection: atEnd(ctx),
      generation: randomId(),
    };
    return resumeAt(route.caret ? { ...place, selection: route.caret } : place, route);
  };
  const resumeAt = async (
    place: WritingPlace,
    route: DraftRoute = {},
  ): Promise<void> => {
    if (isSavedPageDraft(place.context)) {
      const promoted = promoteSavedPageDraft(
        place.context,
        route.caret ?? place.selection,
      );
      if (!promoted) {
        raiseError(
          `That writing place is unavailable${runtime.showsActive ? "" : " on this version"}`,
        );
        return;
      }
      place = promoted;
    }
    // A route a restoration starts runs under its intent (history.js).
    const intent = route.intent ?? retainUserIntent();
    const host = findDraftHost(place.context);
    const input = host?.reveal
      ? await host.reveal(place.context, intent, route)
      : await arriveEditor(
          () => findDraftHost(place.context)?.destination?.(place.context),
          {
            intent,
            caret: place.selection,
            travel: route.travel ?? true,
          },
        );
    if (input === undefined || !intent()) return;
    let editor: DraftEditor | undefined;
    for (const view of editorsForContext(place.context)) {
      if (view.input === input) {
        editor = view;
        break;
      }
    }
    const field = editor?.input;
    // Whether the box takes words now, as its subscription says (`closed`), not its
    // painted `readOnly`, which still reads shut until the next paint after the same
    // task ends a stance, as `g i` ends Go-to's.
    if (
      field?.isConnected &&
      field.checkVisibility() &&
      !editor?.closed(readAtom) &&
      !("disabled" in field && field.disabled)
    ) {
      const box = route.control ? (editor?.box() ?? null) : null;
      const within = box && route.control ? namedIn(box, route.control) : null;
      // Coming back to the words is the user dealing with any error over them, as a
      // press on it is (transport/errors.js, `passErrorsAt`).
      intent.handoff(() => {
        passErrorsAt(field);
        if (within && within !== box) focusDestination(within, "return");
        else focusDestination(field, "move", { caret: place.selection });
      });
      return;
    }
    // A document behind the active one may lack a box the active one holds, so only
    // the active document moves the words to the page.
    if (runtime.showsActive && !holdsBox(place.context) && moveToPage(place.context)) {
      notice("Its box is gone, so its words moved to a comment on the page");
      return resume();
    }
    // A box that stands but takes no words now, as a resolved thread's in the floating
    // panel, is no fault of the version shown.
    raiseError(
      `That writing place is unavailable${runtime.showsActive ? "" : " on this version"}`,
    );
  };
  // The thread walk's way onto a draft it names by context (panel/navigation.js): the draft's
  // box opens on its own record, as Resume writing opens it, and the user stands on the
  // box rather than in it (`standsOnDraft`), so a walk key goes on walking and `c` puts
  // the caret in the words. It answers whether the user arrived. Opening a draft is no
  // content edit, so it leaves the writing place where it was. Back to such a stop opens
  // the box where the user stands (`travel: false`, history.js).
  const showDraft = async (
    ctx: string,
    { travel = true, intent: asked }: DraftRoute = {},
  ) => {
    const host = findDraftHost(ctx);
    if (!host?.destination?.(ctx)?.frame) return false;
    const intent = asked ?? retainUserIntent();
    const frame = await arriveEditor(() => findDraftHost(ctx)?.destination?.(ctx), {
      intent,
      caret: null,
      onFrame: true,
      travel,
    });
    return Boolean(frame) && intent();
  };
  return {
    command: {
      id: "writing.resume",
      keys: ["i"],
      title: "Resume writing",
      touch: "Resume writing",
      menu: "keys",
      travels: true,
      when: (get) => get(hasWritingPlaceAtom),
      run: () => {
        leavePageModes();
        return resume();
      },
    },
    resumeDraft,
    showDraft,
  };
}
