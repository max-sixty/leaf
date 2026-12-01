/* Resume writing (`g i`, `resumeDraft`, `showDraft`), orphaned-draft relocation
   into the page comment (`moveToPage`), and reload held-keystroke recovery
   (`takeHeldWords`).

   Each draft's owner registers a `DraftHost` for its prefix (`registerDraftHost`) or
   supplies `resume` through `watchDraft`; any other draft is held by a live editor
   registered for its context, each for its owner's lifetime. */

import { offlineInteractive, runtime } from "../state/context.js";
import { tabStore } from "../state/tab-store.js";
import { randomId } from "../base/ids.js";
import { focusDestination, readCaret } from "../dom/focus.js";
import { readAttachedMedia, writeAttachedMedia } from "./media.js";
import { namedIn } from "./carry.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { leavePageModes } from "../dom/page-modes.js";
import { passErrorsAt, raiseError } from "../transport/errors.js";
import { notice } from "../transport/notifications.js";
import {
  PAGE_DRAFT,
  activeDraftRecord,
  hasHeardStore,
  loadDraft,
  moveDraft,
  onReadingHeard,
  saveDraft,
  tellDraft,
} from "./draft-store.js";
import {
  atEnd,
  currentWritingPlace,
  draftEditingStands,
  editorInput,
  editorsForContext,
  findDraftHost,
  findWritingPlace,
  firstEditorForContext,
  hasEditorsForContext,
  keepWritingPlace,
  noticeDraftKept,
  shownIn,
} from "./draft-editors.js";
import type { Caret } from "../base/held-place.js";
import type { Command } from "../dom/keyboard/bindings.js";
import type {
  DraftEditing,
  DraftEditor,
  DraftRoute,
  EditorDestination,
  WritingPlace,
} from "./draft-editors.js";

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
    place?.context === ctx
      ? place.selection
      : readCaret(editor ? editorInput(editor) : null);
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
      if (editorInput(view) === input) {
        editor = view;
        break;
      }
    }
    const field = editor && editorInput(editor);
    // Whether the box takes words now, as its subscription says (`closed`), not its
    // painted `readOnly`, which still reads shut until the next paint after the same
    // task ends a stance, as `g i` ends Go-to's.
    if (
      field?.isConnected &&
      field.checkVisibility() &&
      !editor?.closed() &&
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
      when: () => currentWritingPlace() !== null,
      run: () => {
        leavePageModes();
        return resume();
      },
    },
    resumeDraft,
    showDraft,
  };
}

// Words the user typed through a reload Leaf asked for, which the early key hold
// keeps for their box (bootstrap.js, `typeBack`), each batch with the context of the
// draft they were typed for. They go into that draft, among its words
// and before any pictures it holds (media.js, `readAttachedMedia`): at the caret the
// reload's record of the box being written holds (`captureDraftEditing`), while the
// draft is still the generation that record was read at (`draftEditingStands`), and
// after its words otherwise. That record moves with them, so a reload that still puts
// the user back in the box puts the caret after them (features/version-continuity.js,
// `restoreEditingContinuity`). The words leave the panel's field, where the keys stood,
// as the hand-back ends; where they aren't then on screen in their box (`shownIn`),
// the panel says the draft is kept, with Resume writing, which goes to their end, as
// it does for words from a document that doesn't put the user back here. A document
// served without the drafts takes them once its first reading has told it what the
// draft holds (`hearReading`).
const HELD_WORDS = "lf-held-words";
function takeHeldWords(event?: Event) {
  const ended = event instanceof CustomEvent ? event.detail : null;
  if (typeof ended === "string" && !shownIn(ended)) noticeDraftKept();
  if (!hasHeardStore() && !offlineInteractive) return;
  const left = tabStore.get(HELD_WORDS);
  if (!left) return;
  tabStore.set(HELD_WORDS, null);
  let kept: { context: string; words: string }[];
  try {
    kept = JSON.parse(left);
  } catch {
    return;
  }
  const handed = window.lfStorage.handoff?.draftEditing as DraftEditing | undefined;
  for (const { context, words: typed } of kept) {
    const box = handed?.context === context ? handed : null;
    const current = activeDraftRecord(context);
    const { text, paths } = readAttachedMedia(current?.text ?? "");
    const [start, end] =
      box && draftEditingStands(box) && box.selection
        ? box.selection
        : [text.length, text.length];
    const words = text.slice(0, start) + typed + text.slice(end);
    const value = writeAttachedMedia(words, paths);
    saveDraft(context, value, current?.payload);
    tellDraft(context, value, current?.payload);
    const selection: Caret = [start + typed.length, start + typed.length];
    keepWritingPlace({ context, selection, generation: randomId() });
    if (box)
      Object.assign(box, {
        words,
        selection,
        attempt: activeDraftRecord(context)?.attempt,
      });
  }
  if (!window.lfStorage.placesUser()) noticeDraftKept();
}

onReadingHeard(() => takeHeldWords());

export function startHeldWords() {
  takeHeldWords();
  document.addEventListener(HELD_WORDS, takeHeldWords);
}
