/* Compiled from leaf-press.ts by build/typescript.mjs; edit that file. */ /* The Leaf icon as the floating panel reads and presses it (panel.js): the marks it
   carries, the view they point at, which a press opens, and what it says of itself. */
import { openDoor, putPanelAway, setPanelRest } from "./panel-nav.js";
import { hasFieldDraft, panelRow, restPanel } from "./panel-state.js";
import { Atom } from "/vendor/effect-ui.js";
import {                readAtom } from "../base/state-atom.js";
import { modeSays } from "../dom/keyboard/shown-keys.js";
import { counted } from "../lib/words.js";
import { putAwayDraftsAtom } from "../records/draft-editors.js";
import { threadStateAtom } from "../records/thread/state.js";
import { threadLeading } from "../records/thread/workflow.js";
import { onUserCountAtom } from "../state/on-list-api.js";
import { agentAtom } from "../state/semantic-state.js";
import { isNews } from "../state/thread/model.js";
import { passing,                  } from "./field.js";
import { errorsWaiting } from "./menu.js";
import { panelStatus } from "./page-status.js";
import { LEAF_PRESSES } from "./panel-routes.js";

export function createLeaf(field                                ) {
  // What the marks count: what waits on the user, the threads with news, and the drafts
  // put away. Where no thread has news, the Leaf icon's unread dot turns grey for drafts
  // the user put away (records/draft-editors.js, `putAwayDraftsAtom`), and pressing the
  // Leaf icon opens Threads, which lists them. The user asked for both, so a put-away draft
  // stays in sight without opening Threads. A draft whose box is open doesn't count, so
  // typing in a box doesn't dot the Leaf icon. The page's own draft is on no list, since
  // the field shows it, so it counts while the folded panel hides the field, as a draft
  // put away elsewhere on the page does. A count is a reading of the saved inventory, so
  // the Leaf icon says one only once it has arrived.
  const marks = Atom.make((get) => {
    const { collection } = get(threadStateAtom);
    const news = collection.phase === "ready" ? collection.threads.filter(isNews) : [];
    const agent = get(agentAtom);
    const hidden = panelRow(get).folded && hasFieldDraft(get);
    return {
      onUser: get(onUserCountAtom),
      news: news.length,
      newsOnUser: news.some((thread) => threadLeading(thread, agent)?.turn === "user"),
      kept: news.length ? 0 : get(putAwayDraftsAtom).length + (hidden ? 1 : 0),
      // Whether an error waits unseen that the field doesn't say.
      unseen: errorsWaiting(get, get(field.said)),
    };
  });
  // The tab a press opens the On view on: the menu while a page mode stands (so the Leaf
  // icon acts as its launcher interrupt without leaving the mode) or while an error waits
  // unseen in its Errors list, so the dotted Leaf icon opens to the dotted row; else On Me
  // while anything waits on the user; else Threads while a thread holds a reply they have
  // not read or a draft they put away, or the fold hides the page's, which the field under
  // Threads shows; else the menu.
  function opens(get           = readAtom)                            {
    const { onUser, news, kept, unseen } = get(marks);
    if (modeSays(get) !== null || unseen) return "menu";
    return onUser ? "user" : news || kept ? "threads" : "menu";
  }
  // While folded onto `<lf-leaf-icon>`, a page selection unfolds the bare row instead of
  // opening Menu, unless unseen errors wait. Menu focuses its search input and clears a
  // desktop selection; on touch it hides the selection field — the finger's only route to
  // comment on selected words (`field-readings.ts`). On Me and Threads already keep both
  // the selection and the field.
  const unfolds = (get          ) =>
    opens(get) === "menu" &&
    get(field.reading).says === "selection" &&
    !get(marks).unseen;

  // The Leaf icon unfolds a folded panel (and opens On Me in the same step whenever its
  // marks point there, whether clicked or pressed with `o`; `.` unfolds only), and
  // otherwise opens the On view on the tab its marks point at, or puts the view away where
  // it stands, a view it leads to included. Go-to's doors open their view over the fold.
  // Menu opens into its combobox search on desktop (where empty ← and → turn the other
  // tabs, and ↑ and ↓ pick a row without leaving the field), and a finger reads the menu
  // first, as it reads a thread before the keyboard rises (panel-view.js, `entered`).
  function press() {
    const { anchored, folded, leafCloses } = panelRow();
    const door = opens();
    if (anchored) {
      if (leafCloses) setPanelRest("mark");
      else if (folded && unfolds(readAtom)) setPanelRest("row");
      else openDoor(door);
    } else if (folded)
      Atom.batch(() => {
        restPanel("row");
        if (door === "user") openDoor(door);
      });
    else if (leafCloses) putPanelAway();
    else openDoor(door);
  }

  // What a press does (`press`), as the list of keys says it, and the icon's name too
  // unless its view stands open (`face`).
  function pressName(get          ) {
    const { anchored, folded, leafCloses } = panelRow(get);
    const door = opens(get);
    if (leafCloses) return "Close";
    if (folded && (anchored ? unfolds(get) : door !== "user"))
      return "Unfold the panel";
    return LEAF_PRESSES[door];
  }

  // What the Leaf icon draws. Its name carries the status's summary for a screen reader;
  // its tooltip says the status in full, folded, where neither the row nor the menu shows
  // it, and stays away while a notice stands at the folded icon's side.
  function face(get          ) {
    const { anchored, folded, leafCloses } = panelRow(get);
    const { onUser, news, kept } = get(marks);
    const status = panelStatus(get);
    // Over an open view the icon keeps the view's name, since `expanded` says it is open.
    const name = anchored || !leafCloses ? pressName(get) : LEAF_PRESSES[opens(get)];
    const counts = [
      onUser && `${onUser} waiting on me`,
      news
        ? counted(news, "unread thread")
        : kept && `${counted(kept, "draft")} unsent`,
    ]
      .filter(Boolean)
      .join(", ");
    return {
      name: [name, counts, status.summary].filter(Boolean).join(" · "),
      tone: status.tone || "",
      expanded: anchored ? !folded : folded ? null : leafCloses,
      says:
        folded && passing(get)
          ? null
          : { name, counts, status: folded ? status.explanationParts : null },
    };
  }
  return { marks, press, pressName, face };
}
