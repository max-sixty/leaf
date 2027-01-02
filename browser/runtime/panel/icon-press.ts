/* The icon as the floating panel reads and presses it (panel.js): the marks it
   carries, what a press does, and what it says of itself. */
import { PanelNav } from "./panel-nav.js";
import { makeSavedDraftsAtom } from "./saved-drafts.js";
import { PanelStore } from "./panel-state.js";
import { Atom, Effect } from "/vendor/effect.js";
import type { AtomRead } from "../base/state-atom.js";
import { counted } from "../lib/text-format.js";
import { threadStateAtom } from "../records/thread/state.js";
import { threadLeading } from "../records/thread/workflow.js";
import { questionsCountAtom } from "../state/work-list-api.js";
import { agentAtom } from "../state/semantic-state.js";
import { isNews } from "../shared/thread-readings.js";
import type { createField } from "./field.js";
import { errorsWaiting } from "./menu.js";
import { panelStatus } from "./page-status.js";
import type { StatusWord } from "./panel-helpers.js";
import { wordsText } from "../base/voice.js";

export const createIcon = Effect.fnUntraced(function* (
  field: Effect.Success<ReturnType<typeof createField>>,
) {
  const panel = yield* PanelStore;
  const nav = yield* PanelNav;
  const savedDraftsAtom = makeSavedDraftsAtom(panel);
  // What the marks count: what waits on the user, the threads with news, and the drafts
  // put away. Where no thread has news, the icon's unread dot turns gray for drafts
  // the user put away (records/draft-editors.js, `putAwayDraftsAtom`), and pressing the
  // icon opens Threads, which lists them. The user asked for both, so a put-away draft
  // stays in sight without opening Threads. A draft whose box is open doesn't count, so
  // typing in a box doesn't dot the icon. A count is a reading of the saved
  // inventory, so the icon says one only once it has arrived.
  const marks = Atom.make((get) => {
    const { collection } = get(threadStateAtom);
    const news = collection.phase === "ready" ? collection.threads.filter(isNews) : [];
    const agent = get(agentAtom);
    const unseen = errorsWaiting(get, get(field.said));
    const unsaid = field.unsaid(get);
    return {
      questions: get(questionsCountAtom),
      news: news.length,
      newsUserTurn: news.some(
        (thread) => threadLeading(thread, agent)?.turn === "user",
      ),
      kept: news.length ? 0 : get(savedDraftsAtom).length,
      // Whether an error waits unseen that the field doesn't say.
      unseen,
      // Whether something else stands that neither the field nor, once it is no longer
      // new, the peek says, such as that no agent holds the page.
      asks:
        unsaid !== null && !field.peekSays(get) && !(unsaid.kind === "error" && unseen),
    };
  });
  // A press opens Threads whatever the page's state, and puts away the view that stands
  // (panel.js, "The row", says why).
  const press = () => (panel.top() ? nav.putPanelAway() : nav.openDoor("threads"));
  const pressName = (get: AtomRead) => (panel.top(get) ? "Close" : "Threads");

  // What the icon draws. Its name carries the status's summary for a screen reader;
  // its tooltip says the status in full where neither the row nor the menu shows it, after
  // whatever else the field doesn't say, and stays away while the peek stands at the
  // folded icon's side.
  function face(get: AtomRead) {
    const { anchored, folded } = panel.row(get);
    const { questions, news, kept } = get(marks);
    const status = panelStatus(get);
    // In the row, whose view stands with its tabs, the icon keeps its name over an open
    // view, since `expanded` says it is open.
    const name = anchored ? pressName(get) : "Threads";
    const unsaid = field.unsaid(get);
    const waits: readonly StatusWord[] = !unsaid
      ? []
      : unsaid.kind === "status"
        ? unsaid.lead
        : [unsaid.words];
    // What the icon's dot stands for; its badge already shows what waits on the user.
    const dot = news
      ? counted(news, "unread thread")
      : kept
        ? `${counted(kept, "draft")} unsent`
        : "";
    const counts = [questions && counted(questions, "question"), dot]
      .filter(Boolean)
      .join(", ");
    return {
      name: [name, counts, wordsText(waits), status.summary]
        .filter(Boolean)
        .join(" · "),
      tone: status.tone || "",
      expanded: Boolean(panel.top(get)),
      says:
        folded && (field.passing(get) || field.peekSays(get))
          ? null
          : {
              name,
              dot,
              waits,
              status:
                folded || unsaid?.kind === "status" ? status.explanationParts : null,
            },
    };
  }
  return { marks, press, pressName, face };
});
