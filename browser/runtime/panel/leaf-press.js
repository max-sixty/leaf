/* Compiled from leaf-press.ts by build/typescript.mjs; edit that file. */ /* The Leaf icon as the floating panel reads and presses it (panel.js): the marks it
   carries, what a press does, and what it says of itself. */
import { openDoor, putPanelAway, setPanelRest } from "./panel-nav.js";
import { hasFieldDraft, panelRow } from "./panel-state.js";
import { Atom } from "/vendor/effect-ui.js";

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
  // A press opens Threads whatever the page's state, over a fold and a page mode alike,
  // and puts away the On view that stands. The maintainer chose one fixed place over one
  // the marks pick, since a press the user makes without looking has to land in the same
  // place each time, and Threads holds both the page's threads and the box that starts
  // one.
  function press() {
    const { anchored, leafCloses } = panelRow();
    if (!leafCloses) openDoor("threads");
    else if (anchored) setPanelRest("mark");
    else putPanelAway();
  }
  const pressName = (get          ) => (panelRow(get).leafCloses ? "Close" : "Threads");

  // What the Leaf icon draws. Its name carries the status's summary for a screen reader;
  // its tooltip says the status in full, folded, where neither the row nor the menu shows
  // it, and stays away while a notice stands at the folded icon's side.
  function face(get          ) {
    const { anchored, folded, leafCloses } = panelRow(get);
    const { onUser, news, kept } = get(marks);
    const status = panelStatus(get);
    // Over an open view the icon keeps the view's name, since `expanded` says it is open.
    const name = anchored ? pressName(get) : "Threads";
    // What the icon's dot stands for; its badge already shows what waits on the user.
    const dot = news
      ? counted(news, "unread thread")
      : kept
        ? `${counted(kept, "draft")} unsent`
        : "";
    const counts = [onUser && `${onUser} waiting on me`, dot]
      .filter(Boolean)
      .join(", ");
    return {
      name: [name, counts, status.summary].filter(Boolean).join(" · "),
      tone: status.tone || "",
      expanded: anchored ? !folded : leafCloses,
      says:
        folded && passing(get)
          ? null
          : { name, dot, status: folded ? status.explanationParts : null },
    };
  }
  return { marks, press, pressName, face };
}
