/* The page's log as the views read it (`logAtom`, page-history.ts): each event with what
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

export type PageLog = Readonly<{
  /** Oldest first. */
  events: readonly ServedEvent[];
  turns: ServedTurnsResponse;
}>;

export function readPageLog({ events, turns }: PageLog) {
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
  return { steps, byId, wordsOf };
}
