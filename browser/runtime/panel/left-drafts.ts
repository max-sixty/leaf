/* The first words of a draft the user left, said as they come back to the page.

   The maintainer chose these words alone, over a pencil on the Leaf icon in place of its
   grey dot, over the pencil and the words together, and over the dot by itself. They
   stand for a notice's four seconds (transport/notifications.ts, `NOTICE_MS`) and leave
   with nothing in their place but the dot. Until then a press on them opens the draft.

   Each browser says a draft once as it reads, and again at a later opening only once its
   words differ. The words go behind the news of what changed since the user's last visit
   (host/since-seen.ts), and words that never came to show are due at the next opening. */
import { Atom, AtomRegistry, Effect, Schema } from "/vendor/effect-ui.js";
import type { AtomRead } from "../base/state-atom.js";
import { inlineWords } from "../base/voice.js";
import { focused } from "../dom/focus.js";
import { typesText } from "../dom/focus-targets.js";
import type { PageModesService } from "../dom/page-modes.js";
import { valueDigest } from "../lib/digest.js";
import { inlineText, joinInline, quotedInline } from "../lib/inline.js";
import { counted } from "../lib/words.js";
import { hasFieldDraft, panelRow, panelTop } from "./panel-state.js";
import { afterPresentation, whenArrived } from "../readings/presentation.js";
import { putAwayDraftsAtom } from "../records/draft-editors.js";
import {
  PAGE_DRAFT,
  activeDraft,
  currentWritingPlace,
  type AnchoredCommentBoxDraft,
  type ListedDraft,
} from "../records/drafts.js";
import { draftWords } from "../records/thread/messages.js";
import { pageEntry } from "../state/storage.js";
import { Notifications } from "../transport/notifications.js";

// The digest of each draft this browser has said. A draft keeps its words, though not its
// attempt or its context, where it moves between the page's comment field and the list.
const told = pageEntry({
  key: "lf-drafts-told",
  schema: Schema.Array(Schema.String),
  defaultValue: () => [],
});

const PAGE: ListedDraft = { part: "page", name: "", context: PAGE_DRAFT };
// The drafts put away, and the page's own, which is on no list and shows in the comment
// field unless the panel is folded (`hasRoomAtom`).
const leftAtom = Atom.make((get) => [
  ...get(putAwayDraftsAtom),
  ...(hasFieldDraft(get) ? [PAGE] : []),
]);

// Whether the words have a place to show that hides nothing: no view stands open, where
// they would cover a thread's own news, the user isn't typing, and the comment field
// holds no words, which would cover them and take the press.
const hasRoomAtom = Atom.make(
  (get) =>
    !panelTop(get) &&
    !typesText(focused(get)) &&
    (panelRow(get).folded || !hasFieldDraft(get)),
);

/** Says the drafts this browser hasn't said, once in the document's life: how many there
 *  are, and the first words of the one the user wrote last. It waits for the page's
 *  arrivals, which may open a box or a thread where the user left one. */
export const leftDraftTeller = (
  modes: PageModesService,
  resumeDraft: (context: string) => unknown,
) =>
  Effect.gen(function* () {
    const registry = yield* AtomRegistry.AtomRegistry;
    const notifications = yield* Notifications;
    const read: AtomRead = (atom) => registry.get(atom);
    let due = true;
    const say = () => {
      if (!due) return;
      due = false;
      if (!registry.get(hasRoomAtom)) return;
      const known = new Set(registry.get(told));
      const place = currentWritingPlace()?.context;
      const left = registry.get(leftAtom).map((draft) => {
        const { context } = draft;
        const words = inlineText(draftWords(draft, read));
        const payload = activeDraft(read, context)?.payload;
        // Another browser wrote it where this one has no writing place, and only a
        // comment's draft says when it was written.
        const wrote =
          context === place
            ? Infinity
            : ((payload as Partial<AnchoredCommentBoxDraft> | undefined)?.touched ?? 0);
        return { context, words, digest: valueDigest(words), wrote };
      });
      const fresh = left
        .filter(({ digest }) => !known.has(digest))
        .toSorted((a, b) => a.wrote - b.wrote);
      const last = fresh.at(-1);
      if (!last) return;
      const said = [
        fresh.length > 1 ? `${counted(fresh.length, "draft")}, last` : "Draft",
        last.words && quotedInline(last.words, 40),
      ];
      notifications.notice(inlineWords(joinInline(said, " ")), {
        background: true,
        shown: () =>
          registry.set(
            told,
            left.map(({ digest }) => digest),
          ),
        opens: () => {
          modes.leaveAll();
          return resumeDraft(last.context);
        },
        stands: (get) =>
          get(hasRoomAtom) &&
          get(leftAtom).some(({ context }) => context === last.context),
      });
    };
    return () =>
      Effect.promise(() => afterPresentation(() => undefined)).pipe(
        Effect.andThen(Effect.promise(whenArrived)),
        Effect.andThen(Effect.sync(say)),
      );
  });
