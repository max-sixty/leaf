/* Resume writing (`g i`, `resumeDraft`, `showDraft`) and orphaned-draft relocation
   into the page comment (`moveToPage`).

   Resume writing is a row of the page's, reached through Go-to (`through`,
   dom/keyboard/key-reading.ts) and by a finger from the menu, which runs while a writing
   place stands.

   Each draft's owner registers a `DraftHost` for its prefix (`registerDraftHost`) or
   supplies `resume` through `watchDraft`; any other draft is held by a live editor
   registered for its context, each for its owner's lifetime. */

import { runtime } from "../state/context.js";
import { randomId } from "../base/ids.js";
import { focusDestination } from "../dom/focus.js";
import { readCaret } from "../dom/focus-targets.js";
import { namedIn, type TypedWords } from "./carry.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { leavePageModes } from "../dom/page-modes.js";
import { Errors } from "../transport/errors.js";
import { Notifications } from "../transport/notifications.js";
import { getService } from "../base/document-context.js";
import {
  PAGE_DRAFT,
  atEnd,
  currentWritingPlace,
  findWritingPlace,
  hasWritingPlaceAtom,
  isSavedPageDraft,
  keepWritingPlace,
  loadDraft,
  moveDraft,
  noticeDraftKept,
  pageDraftContext,
  saveDraft,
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
import { GO_TO_OPEN, type KeyScope } from "../dom/keyboard/key-reading.js";
import { sayRan } from "../dom/keyboard/key-scopes.js";
import { declareKeys } from "../dom/keyboard/outside-keys.js";
import { Atom, Equal } from "/vendor/effect-ui.js";
import type { Caret } from "../base/held-place.js";
import type { WritingPlace } from "./drafts.js";
import type { DraftEditor, DraftRoute, EditorDestination } from "./draft-editors.js";

// The page's own draft with `words` after the words it already holds.
const onPage = (words: string) =>
  [loadDraft(PAGE_DRAFT)?.text, words].filter(Boolean).join("\n\n");

// Words nothing on the active document holds a box for, as when a version removes the
// content an edit was for, join the page's own draft after the words it already holds,
// and Resume writing moves with them (`moveDraft`): one copy, sent or put away like
// any page comment. Whatever took the box away, the words now stand where a comment
// about no particular place is written.
function moveToPage(ctx: string) {
  const words = loadDraft(ctx)?.text ?? "";
  const text = onPage(words);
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

// Words a reload or a revision carried that nothing on the page holds where the user
// typed them join the page's own draft after the words it already holds, each after
// the label of the control they were typed in, as `moveToPage`'s do, and the user hears
// they were kept (records/carry.js, `captureTyped`). Words the draft already holds stay
// as they stand, so a checkpoint delivered twice, as when the page that took it left
// before its own checkpoint could drop them, adds nothing.
export function keepOnPage(records: readonly TypedWords[]) {
  const held = loadDraft(PAGE_DRAFT)?.text ?? "";
  const words = records
    .flatMap(({ words, label }) =>
      words.trim() ? [label ? `${label}: ${words}` : words] : [],
    )
    .filter((block) => !held.includes(block))
    .join("\n\n");
  if (!words) return;
  const text = onPage(words);
  saveDraft(PAGE_DRAFT, text);
  tellDraft(PAGE_DRAFT, text);
  noticeDraftKept();
}

// Park the floating panel's live page draft under a saved `page:<id>` context so the
// panel field empties while its words stay selectable in Threads → Drafts.
export function parkPageDraft(selection: Caret | null): string | null {
  const current = loadDraft(PAGE_DRAFT);
  if (!current?.text.trim()) return null;
  const target = pageDraftContext(randomId());
  if (moveDraft(PAGE_DRAFT, target, current.text) === null) return null;
  forgetWritingPlace(PAGE_DRAFT);
  keepWritingPlace({ context: target, selection, generation: randomId() });
  return target;
}

function promoteSavedPageDraft(
  ctx: string,
  selection: Caret | null,
): WritingPlace | null {
  const source = loadDraft(ctx);
  if (!source) {
    forgetWritingPlace(ctx);
    return null;
  }
  const editor = firstEditorForContext(PAGE_DRAFT);
  const currentSelection = readCaret(editor?.input ?? null) ?? atEnd(PAGE_DRAFT);
  const parked = parkPageDraft(currentSelection);
  const moved = moveDraft(ctx, PAGE_DRAFT, source.text);
  if (moved === null) return null;
  tellDraft(PAGE_DRAFT, moved);
  const place: WritingPlace = {
    context: PAGE_DRAFT,
    selection: selection ?? [moved.length, moved.length],
    generation: randomId(),
  };
  keepWritingPlace(place);
  forgetWritingPlace(ctx);
  if (parked) noticeDraftKept();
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
    if (isSavedPageDraft(place.context)) {
      const promoted = promoteSavedPageDraft(
        place.context,
        route.caret ?? place.selection,
      );
      if (!promoted) {
        getService(Errors).raiseError(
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
        getService(Errors).passErrorsAt(field);
        if (within && within !== box) focusDestination(within, "return");
        else focusDestination(field, "move", { caret: place.selection });
      });
      return;
    }
    // A document behind the active one may lack a box the active one holds, so only
    // the active document moves the words to the page.
    if (runtime.showsActive && !holdsBox(place.context) && moveToPage(place.context)) {
      getService(Notifications).notice(
        "Its box is gone, so its words moved to a comment on the page",
      );
      return resume();
    }
    // A box that stands but takes no words now, as a resolved thread's in the floating
    // panel, is no fault of the version shown.
    getService(Errors).raiseError(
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
  declareKeys(
    Atom.make((get): readonly KeyScope[] => [
      {
        scope: "page",
        stands: "page",
        title: null,
        rows: [
          {
            command: "writing.resume",
            title: "Resume writing",
            keys: [],
            through: { command: GO_TO_OPEN, binding: "i" },
            does: get(hasWritingPlaceAtom) ? "runs" : "unavailable",
            travels: true,
            touch: { words: "Resume writing", group: "keys" },
          },
        ],
      },
    ]).pipe(Atom.withEquality(Equal.equals)),
    (row, _scope, binding) => {
      if (row.does !== "runs") return;
      sayRan(row, binding);
      leavePageModes();
      void resume();
    },
  );
  return { resumeDraft, showDraft };
}
