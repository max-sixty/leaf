/* The first words of a draft the user left, said as they come back to the page.

   The maintainer chose these words alone, over a pencil on the icon in place of its
   gray dot, over the pencil and the words together, and over the dot by itself. They
   stand for a notice's four seconds (transport/notifications.ts, `NOTICE_MS`) and leave
   with nothing in their place but the dot. Until then a press on them opens the draft.

   Each browser says a draft once where it stands, and again at a later opening only once
   its words differ. The words go behind the news of what changed since the user's last visit
   (host/since-seen.ts), and words that never came to show are due at the next opening. */
import { Atom, AtomRegistry, Effect, Schema } from "/vendor/effect-ui.js";
import { randomId } from "../base/ids.js";
import type { AtomRead } from "../base/state-atom.js";
import { focused } from "../dom/focus.js";
import { typesText } from "../dom/focus-targets.js";
import type { PageModesService } from "../dom/page-modes.js";
import { valueDigest } from "../lib/digest.js";
import { inlineText, quotedInline } from "../lib/inline.js";
import { counted } from "../lib/text-format.js";
import type { PanelStoreService } from "./panel-state.js";
import { afterPresentation, whenArrived } from "../readings/presentation.js";
import { putAwayDraftsAtom } from "../records/draft-editors.js";
import {
  PAGE_DRAFT,
  activeDraft,
  currentWritingPlace,
  draftDrawing,
  keepWritingPlace,
  type AnchoredCommentBoxDraft,
  type ListedDraft,
} from "../records/drafts.js";
import { draftWords } from "../records/thread/messages.js";
import { pageEntry } from "../state/storage.js";
import { Notifications } from "../transport/notifications.js";

// A digest of the place and words of each draft this browser has said. The page's drafts
// have one place, since opening one moves it into the comment field.
const told = pageEntry({
  key: "lf-drafts-told",
  schema: Schema.Array(Schema.String),
  defaultValue: () => [],
});

const PAGE: ListedDraft = { part: "page", name: "", context: PAGE_DRAFT };
/** The drafts put away, and the page's own, which is on no list, while the folded panel
 *  hides the comment field that shows it. */
export const makeSavedDraftsAtom = (panel: PanelStoreService) =>
  Atom.make((get) => [
    ...get(putAwayDraftsAtom),
    ...(panel.row(get).folded && panel.hasFieldDraft(get) ? [PAGE] : []),
  ]);

/** Says the drafts this browser hasn't said: how many there are, and the first words of
 *  the one the user wrote last. It waits for the page's arrivals, which may open a box or
 *  a thread where the user left one. */
export const announceSavedDraft = (
  panel: PanelStoreService,
  modes: PageModesService,
  resumeDraft: (context: string) => unknown,
) =>
  Effect.gen(function* () {
    const savedDraftsAtom = makeSavedDraftsAtom(panel);
    // Whether the words have a place to show that hides nothing: no view stands open,
    // where they would cover a thread's own news, the user isn't typing, and the comment
    // field holds no words, which would cover them and take the press.
    const hasRoomAtom = Atom.make(
      (get) =>
        !panel.top(get) &&
        !typesText(focused(get)) &&
        (panel.row(get).folded || !panel.hasFieldDraft(get)),
    );
    yield* Effect.promise(() => afterPresentation(() => undefined));
    yield* Effect.promise(whenArrived);
    const registry = yield* AtomRegistry.AtomRegistry;
    if (!registry.get(hasRoomAtom)) return;
    const read: AtomRead = (atom) => registry.get(atom);
    const known = new Set(registry.get(told));
    const place = currentWritingPlace()?.context;
    const left = registry.get(savedDraftsAtom).map((draft) => {
      const { context, part } = draft;
      const { text, payload } = activeDraft(read, context) ?? {};
      const inkAlone = !text?.trim() && draftDrawing(payload);
      const words = inkAlone ? "" : inlineText(draftWords(draft, read));
      // Another browser wrote it where this one has no writing place, and only a
      // comment's draft says when it was written.
      const wrote =
        context === place
          ? Infinity
          : ((payload as Partial<AnchoredCommentBoxDraft> | undefined)?.touched ?? 0);
      const digest = valueDigest([part === "page" ? part : context, words]);
      return { context, words, digest, wrote };
    });
    const fresh = left
      .filter(({ digest }) => !known.has(digest))
      .toSorted((a, b) => a.wrote - b.wrote);
    const last = fresh.at(-1);
    if (!last) return;
    const { context, words } = last;
    const quoted = words && quotedInline(words, 40);
    const said =
      fresh.length > 1
        ? `${counted(fresh.length, "draft")}, last ${quoted || "a drawing"}`
        : quoted
          ? `Draft ${quoted}`
          : "A drawing";
    // Resume writing opens the draft named where the user has written nothing here.
    if (!place) keepWritingPlace({ context, selection: null, generation: randomId() });
    (yield* Notifications).notice(said, {
      background: true,
      shown: () => {
        registry.set(
          told,
          left.map(({ digest }) => digest),
        );
      },
      opens: () => {
        modes.leaveAll();
        return resumeDraft(context);
      },
      stands: (get) =>
        get(hasRoomAtom) &&
        get(savedDraftsAtom).some((draft) => draft.context === context),
    });
  });
