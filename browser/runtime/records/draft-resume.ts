/* Resume writing (`g i`, `resumeDraft`, `showDraft`) and orphaned-draft relocation
   into the page comment (`moveToPage`).

   Resume writing is a row of the page's, reached through Go-to (`through`,
   dom/keyboard/key-reading.ts) and by a finger from the menu, which runs while a writing
   place stands. It goes to the newest place holding unsent words, so a comment sent since
   doesn't draw it to the empty box under that comment (`resumeWritingPlace`, drafts.ts).

   Each draft's owner registers a `DraftHost` for its prefix (`registerDraftHost`) or
   supplies `resume` through `Draft.register`; any other draft is held by a live editor
   registered for its context, each for its owner's lifetime. */

import { runtimeAtoms } from "../state/context.js";
import { randomId } from "../base/ids.js";
import { focusDestination } from "../dom/focus.js";
import { readCaret } from "../dom/focus-targets.js";
import { agentHas, namedIn, type TypedWords } from "./form-preservation.js";
import { retainUserIntent } from "../dom/user-intent.js";
import { PageModes } from "../dom/page-modes.js";
import { errorOver, Errors } from "../transport/errors.js";
import {
  Notifications,
  type NotificationsService,
} from "../transport/notifications.js";
import {
  PAGE_DRAFT,
  activeDraft,
  atEnd,
  clearDraft,
  draftHoldsWork,
  dropWritingPlace,
  hasWritingPlaceAtom,
  isSavedPageDraft,
  keepWritingPlace,
  loadDraft,
  moveDraft,
  noticeDraftKept,
  pageDraftContext,
  resumeWritingPlace,
  saveDraft,
  savedWritingSelection,
  standsInWidget,
  undoneFrom,
  writingCaret,
} from "./drafts.js";
import {
  draftDestination,
  editorsForContext,
  findDraftHost,
  firstEditorForContext,
  hasEditorsForContext,
  leftDraftsAtom,
} from "./draft-editors.js";
import { giveBackWords } from "./draft-delivery.js";
import { registered } from "../lib/effect-helpers.js";
import { type AtomRead } from "../base/state-atom.js";
import { pagePresented } from "../base/page-readiness.js";
import { GO_TO_OPEN, runsIf } from "../dom/keyboard/key-reading.js";
import { pageCommand } from "../dom/keyboard/key-scopes.js";
import { AtomRegistry, Command, Effect, Layer } from "/vendor/effect-ui.js";
import type { Caret } from "../base/saved-position.js";
import type { SemanticRoot } from "../state/semantic-application.js";
import type { DraftEditor, DraftRoute } from "./draft-editors.js";
import { AnchorTravel, WritingResume } from "./app-services.js";

// The page's own draft with `words` after the words it already holds.
const onPage = (words: string) =>
  [loadDraft(PAGE_DRAFT)?.text, words].filter(Boolean).join("\n\n");

// Words nothing on the active document holds a box for, as when a revision removes the
// content an edit was for, join the page's own draft after the words it already holds,
// and Resume writing moves with them (`moveDraft`): one copy, sent or put away like
// any page comment. Whatever took the box away, the words now stand where a comment
// about no particular place is written.
function moveToPage(ctx: string) {
  const words = loadDraft(ctx)?.text ?? "";
  const text = onPage(words);
  const editor = firstEditorForContext(ctx);
  const selection = savedWritingSelection(ctx) ?? readCaret(editor?.input ?? null);
  const moved = moveDraft(ctx, PAGE_DRAFT, text);
  if (moved === null) return false;
  const shift = text.length - words.length;
  const [start, end, ...direction] = selection ?? [words.length, words.length];
  keepWritingPlace({
    context: PAGE_DRAFT,
    selection: [start + shift, end + shift, ...direction],
    generation: randomId(),
  });
  return true;
}

// Words a reload or a revision carried that nothing on the page holds where the user
// typed them join the page's own draft after the words it already holds, each after
// the label of the control they were typed in, as `moveToPage`'s do, and the user hears
// they were kept (records/form-preservation.js, `captureTyped`). Words the agent has stay with it.
export function keepOnPage(
  root: SemanticRoot,
  records: readonly TypedWords[],
  notifications: NotificationsService,
) {
  const words = records
    .filter((record) => !agentHas(root, record))
    .map(({ words, label }) => (label ? `${label}: ${words}` : words))
    .join("\n\n");
  if (!words) return;
  saveDraft(PAGE_DRAFT, onPage(words));
  noticeDraftKept(PAGE_DRAFT, notifications);
}

// Park the floating panel's live page draft under a saved `page:<id>` context so the
// panel field empties while its words stay selectable in Threads → Drafts.
export function parkPageDraft(selection: Caret | null): string | null {
  const current = loadDraft(PAGE_DRAFT);
  if (!current?.text.trim()) return null;
  const target = pageDraftContext(randomId());
  if (moveDraft(PAGE_DRAFT, target, current.text) === null) return null;
  dropWritingPlace(PAGE_DRAFT);
  keepWritingPlace({ context: target, selection, generation: randomId() });
  return target;
}

function promoteSavedPageDraft(
  ctx: string,
  selection: Caret | null,
  notifications: NotificationsService,
): boolean {
  const source = loadDraft(ctx);
  if (!source) {
    dropWritingPlace(ctx);
    return false;
  }
  const editor = firstEditorForContext(PAGE_DRAFT);
  const currentSelection = readCaret(editor?.input ?? null) ?? atEnd(PAGE_DRAFT);
  const parked = parkPageDraft(currentSelection);
  const moved = moveDraft(ctx, PAGE_DRAFT, source.text);
  if (moved === null) return false;
  keepWritingPlace({
    context: PAGE_DRAFT,
    selection: selection ?? [moved.length, moved.length],
    generation: randomId(),
  });
  dropWritingPlace(ctx);
  if (parked) noticeDraftKept(parked, notifications);
  return true;
}

class ResumeWriting extends Command.Service<ResumeWriting>()("leaf/ResumeWriting", {
  args: {},
}) {}
export const ResumeWritingKeys = pageCommand(
  "ResumeWritingKeys",
  (get) => {
    const waits = get(hasWritingPlaceAtom);
    return {
      command: "writing.resume",
      title: "Resume writing",
      keys: [],
      through: { command: GO_TO_OPEN, binding: "i" },
      does: runsIf(waits),
      travels: true,
      ...(waits && { touch: { words: "Resume writing" } }),
    };
  },
  () => ResumeWriting.make({}),
);

// The command resumes the writing place; `resumeDraft` resumes the draft a press names,
// as a row of Threads' Drafts does, at the caret the place last kept for it, else at its
// words' end, or on a control inside its box the route names (`control`), as history
// returns the user to one (`draftFocus`). Opening a draft is no content edit, so it
// leaves the writing place where it was. Each travels to the draft, a Back step, except
// where the caller opens it where the user stands (`travel: false`), as a press on its
// passage's margin marker does (thread/destination.js).
export const makeWritingResume = Effect.gen(function* () {
  const registry = yield* AtomRegistry.AtomRegistry;
  const read: AtomRead = (atom) => registry.get(atom);
  const { arriveEditor } = yield* AnchorTravel;
  const errors = yield* Errors;
  const notifications = yield* Notifications;
  const holdsBox = (ctx: string) => {
    const host = findDraftHost(ctx);
    if (host) return host.holds ? host.holds(ctx) : true;
    return hasEditorsForContext(ctx);
  };
  // What the user most needs comes first, since the panel's row cuts a long line. It names
  // no place that holds the words, since Threads lists no draft a widget shows in
  // its own box. A place outlives its words where another tab sent or discarded them, or the
  // browser quit before the server had them; it goes once a press finds none. A route that
  // returns the user to where they stood (`travel: false`), as a reload or Back does,
  // asked for no draft, and the box they left may have held nothing, so it says nothing.
  const refuse = (ctx: string, route: DraftRoute) => {
    if (draftHoldsWork(ctx)) {
      errors.raiseError(
        `Draft kept; can’t be edited ${registry.get(runtimeAtoms.showsActive) ? "here" : "on this version"}`,
      );
      return;
    }
    dropWritingPlace(ctx);
    if (route.travel !== false) errors.raiseError("No draft here");
  };
  // A route that names the caret, as a return to an entry the user left writing does
  // (history.js), puts it there rather than where the words were last written.
  const resumeDraft = async (ctx: string, route: DraftRoute = {}): Promise<void> => {
    const undone = loadDraft(ctx);
    const box = undoneFrom(ctx);
    if (undone && box) {
      // Unsent words in the box come first, alone, and these go on waiting.
      if (!loadDraft(box)?.text) {
        giveBackWords(box, undone.text, undone.payload);
        clearDraft(ctx);
      }
      return resumeDraft(box, route);
    }
    const selection = route.caret ?? writingCaret(ctx);
    let target = ctx;
    if (isSavedPageDraft(ctx)) {
      if (!promoteSavedPageDraft(ctx, selection, notifications)) {
        refuse(ctx, route);
        return;
      }
      target = PAGE_DRAFT;
    }
    // A route a restoration starts runs under its intent (history.js).
    const intent = route.intent ?? retainUserIntent();
    const host = findDraftHost(target);
    const input = host?.reveal
      ? await host.reveal(target, intent, route)
      : await arriveEditor(() => findDraftHost(target)?.destination?.(target), {
          intent,
          caret: selection,
          travel: route.travel ?? true,
        });
    if (input === undefined || !intent()) return;
    let editor: DraftEditor | undefined;
    for (const view of editorsForContext(target)) {
      if (view.input === input) {
        editor = view;
        break;
      }
    }
    const field = editor?.input;
    // Whether the box takes words now, as its subscription says (`closed`), not its
    // painted `readOnly`, which still reads shut until the next paint after the same
    // task ends a mode, as `g i` ends Go-to's.
    if (
      field?.isConnected &&
      field.checkVisibility() &&
      !editor?.closed(read) &&
      !("disabled" in field && field.disabled)
    ) {
      const box = route.control ? (editor?.box() ?? null) : null;
      const within = box && route.control ? namedIn(box, route.control) : null;
      // Coming back to the words is the user dealing with any error over them, as a
      // press on it is (transport/errors.js, `passErrorsAt`).
      intent.handoff(() => {
        errors.passErrorsAt(target);
        if (within && within !== box) focusDestination(within, "return");
        else focusDestination(field, "move", { caret: selection });
      });
      return;
    }
    // A document behind the active one may lack a box the active one holds, so only
    // the active document moves the words to the page.
    if (registry.get(runtimeAtoms.showsActive) && !holdsBox(target)) {
      // A reload doesn't ask for the words, so they stay with a widget that still stands,
      // as they do until the page has drawn the box they may have there.
      if ((route.travel === false || !pagePresented()) && standsInWidget(target)) {
        noticeDraftKept(target, notifications);
        return;
      }
      if (moveToPage(target)) {
        notifications.notice("Draft moved to the page’s comment box");
        return resumeDraft(PAGE_DRAFT);
      }
    }
    // A box that stands but takes no words now, as a resolved thread's in the floating
    // panel, is no fault of the revision shown.
    refuse(target, route);
  };
  // The thread walk's way onto a draft it names by context (panel/thread-walk.js): its
  // destination opens on its own record (its box on the page, or its row in Threads when
  // no box stands for it) and stands the user on its frame rather than in an editor
  // (`standsAtDraft`), so a walk key goes on walking and `c` or Enter acts on the draft.
  // It answers whether the user arrived. Opening a draft is no content edit, so it
  // leaves the writing place where it was. Back to such a stop opens it where the user
  // stands (`travel: false`, history.js).
  const showDraft = async (
    ctx: string,
    { travel = true, intent: asked }: DraftRoute = {},
  ) => {
    if (!draftDestination(ctx)?.frame) return false;
    const intent = asked ?? retainUserIntent();
    const frame = await arriveEditor(() => draftDestination(ctx), {
      intent,
      caret: null,
      onFrame: true,
      travel,
    });
    return Boolean(frame) && intent();
  };
  return { resumeDraft, showDraft };
});

// Words a widget's closed field leaves unsent are kept, which the user hears unless an
// error about them stands, which says it with why they weren't sent.
const draftLeftLayer = Layer.effectDiscard(
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const notifications = yield* Notifications;
    const read: AtomRead = (atom) => registry.get(atom);
    yield* registered(() =>
      registry.subscribe(leftDraftsAtom, (left) => {
        for (const ctx of left)
          if (activeDraft(read, ctx) && !errorOver(read, ctx))
            noticeDraftKept(ctx, notifications);
      }),
    );
  }),
);

export const writingResumeLayer = ResumeWriting.toLayer(
  Effect.gen(function* () {
    const modes = yield* PageModes;
    const { resumeDraft } = yield* WritingResume;
    return () =>
      Effect.sync(() => {
        modes.leaveAll();
        const place = resumeWritingPlace();
        if (place) void resumeDraft(place.context);
      });
  }),
).pipe(
  Layer.merge(draftLeftLayer),
  Layer.provideMerge(Layer.effect(WritingResume, makeWritingResume)),
);
