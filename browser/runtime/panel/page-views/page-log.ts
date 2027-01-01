/* The page's log as the views read it (`pageLogAtom`, page-history.ts): each event with what
 * the server makes of it, in plain words, with what the agent had in hand as it came and
 * what each revision came of.
 *
 * Which thread an event is in, whether it was taken back, and what settled each thing the
 * agent was asked are the server's to say (`turns`, server/records/turns.ts), from the
 * folds its own record of the agent's work is made of. What starts and ends work is a
 * rule the two share (shared/task-starts.ts). */
import { fragmentWords, markdownBodyFragment } from "../../shared/markdown.js";
import { followStarts, startEntry } from "../../shared/task-starts.js";
import type { ServedEvent, ServedTurnsResponse } from "../../../types/contract.js";
import type { Anchor } from "../../../types/domain.js";

/** What someone said, `thread` null where that is in no thread, as a choice or a task of
 *  the agent's isn't. */
type Words = Readonly<{ words: string; thread: string | null }>;
/** What a revision answered, as it says itself, or else what the agent had in hand. */
export type Cause = Words & Readonly<{ answers: boolean }>;
/** What the user said or chose, and on what: what a message's thread is anchored to, or
 *  the ids a choice names, the nearest first. */
export type Said = Words &
  Readonly<{
    at: number;
    /** The revision they saw as they did, where the event names it. */
    revision: number | null;
    ids: readonly string[];
    anchor: Anchor | null;
  }>;
export type PageLog = ReturnType<typeof readPageLog>;

/** `events` are the whole log, oldest first. */
export function readPageLog({
  events,
  turns,
}: Readonly<{ events: readonly ServedEvent[]; turns: ServedTurnsResponse }>) {
  const byId = new Map(events.map((event) => [event.id, event]));
  const settledBy = Map.groupBy(turns.asks, ({ settled }) => settled);
  // Each item in hand, with when it was last started, as its place in the log.
  const inHand = new Map<string, number>();
  const steps = events.map((event, place) => {
    const { id, activation, responds } = event;
    const before = [...inHand.keys()];
    followStarts(inHand, event, () => place);
    const [latest] = [...inHand].toSorted(([, a], [, b]) => b - a);
    const item = responds ?? latest?.[0] ?? "";
    for (const ask of settledBy.get(id) ?? [])
      for (const act of ask.events) inHand.delete(act);
    if (event.undoes) inHand.delete(event.undoes);
    return {
      event,
      at: Date.parse(event.ts),
      undone: turns.events[id]?.withdrawn ?? false,
      thread: turns.events[id]?.thread ?? null,
      /** The item whose work it starts, and those it takes out of the agent's hand. */
      starts: startEntry(event)?.[0] ?? null,
      rests: before.filter((one) => !inHand.has(one)),
      /** Where it put a revision live, what that came of: the act it says it answers, or
       *  else what the agent started last of what it has in hand. */
      cause: activation && byId.has(item) ? { item, answers: Boolean(responds) } : null,
    };
  });

  /** What `event` says, and a message in those of its latest edit. */
  const wordsOf = (event: ServedEvent) => {
    const { action, version = event.id } = turns.events[event.id] ?? {};
    if (event.summary) return event.summary;
    if (action?.form === "choice" && action.chosen.length)
      return `Chose ${action.chosen.join(", ")}`;
    if (action?.form === "move")
      return `Moved ${action.unit}${action.to ? ` to ${action.to}` : ""}`;
    if (action) return "Made a choice";
    if (event.kind !== "comment" && event.kind !== "reply")
      return event.title ?? event.text ?? "";
    if (event.emoji) return event.emoji;
    const text = byId.get(version)?.text ?? "";
    if (!text && version !== event.id) return "Deleted message";
    // The markup of an agent's message, such as its widgets, follows its first words.
    const said = event.author === "user" ? text : text.split(/\n\s*</)[0]!;
    const words = fragmentWords(markdownBodyFragment(said), true).trim();
    return words || (event.drawing ? "Drawing" : "");
  };

  const causes = new Map<string, Cause | null>();
  const said: Said[] = [];
  for (const { event, at, undone, thread, cause } of steps) {
    if (event.activation) {
      const act = cause && byId.get(cause.item);
      const words = act && (act.task?.title ?? wordsOf(act));
      const asked = act?.author === "user" && act.kind !== "action" ? act.id : null;
      causes.set(
        event.activation,
        words ? { words, thread: asked, answers: cause!.answers } : null,
      );
    }
    if (event.author !== "user" || undone) continue;
    const words = wordsOf(event);
    const revision = event.revision ?? null;
    if ((event.kind === "comment" || event.kind === "reply") && words) {
      const anchor = byId.get(thread ?? "")?.anchor ?? null;
      said.push({ at, revision, words, thread: event.id, ids: [], anchor });
    } else if (event.kind === "action" && event.widget) {
      // It stands on the row, card or option it names, and otherwise on its widget.
      const { widget, meaning, detail } = event;
      const values = [detail?.["value"]].flat().filter((id) => typeof id === "string");
      const unit = meaning && meaning.unit !== widget ? [meaning.unit] : [];
      const ids = [...unit, ...values, widget];
      said.push({ at, revision, words, thread: null, ids, anchor: null });
    }
  }
  return {
    steps,
    wordsOf,
    asks: turns.asks,
    /** What was going on as each activation went live. */
    causes,
    /** What the user said and hasn't taken back. */
    said,
  };
}
