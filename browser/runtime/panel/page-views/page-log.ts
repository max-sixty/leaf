/* What the page's log (`pageLogAtom`, page-history.ts) says happened, event by event, for the
 * views to draw: which thread each message is in and what it says now, what the agent had
 * in hand, which acts of the user's asked it for something and what settled each, and what
 * each revision came of. Every view reads these here, so that two of them never tell one
 * event two ways.
 *
 * What starts and ends work is the server's own rule (shared/task-starts.ts), and so is
 * what asks and settles, as server/records/events.md states it ("Turns"). An act asks
 * where its admission marked it for the agent (`attention`), and acts that wait together
 * in a thread are settled together. */
import { fragmentWords, markdownBodyFragment } from "../../shared/markdown.js";
import { followStarts, startEntry } from "../../shared/task-starts.js";
import type { ServedEvent } from "../../../types/contract.js";
import type { Anchor } from "../../../types/domain.js";

type LogStep = Readonly<{
  event: ServedEvent;
  at: number;
  /** Whether the user took it back later, or the thread it is in. */
  undone: boolean;
  /** The thread it is in, by the message that opened it. */
  thread: string | null;
  /** The item whose work it starts, and those it takes out of the agent's hand. */
  starts: string | null;
  rests: readonly string[];
  /** Where it asks the agent for something, the first of the acts it waits with. */
  asks: string | null;
  /** The acts it settles, those it stops waiting unsettled, as a later press on the same
   *  choice or the user's own resolve does, and those it has wait again. */
  settles: readonly string[];
  drops: readonly string[];
  resumes: readonly string[];
  /** Where it put a revision live, what that came of: the act it says it answers, or else
   *  what the agent started last of what it has in hand. */
  cause: Readonly<{ item: string; answers: boolean }> | null;
}>;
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
export type PageLog = Readonly<{
  steps: readonly LogStep[];
  byId: ReadonlyMap<string, ServedEvent>;
  /** What `event` says, in plain words, and a message in those of its latest edit. */
  wordsOf: (event: ServedEvent) => string;
  /** What was going on as each activation went live. */
  causes: ReadonlyMap<string, Cause | null>;
  /** What the user said and hasn't taken back. */
  said: readonly Said[];
}>;

/** What the user chose, by the answers' own words. */
function choiceWords({
  summary,
  detail,
  facts,
}: Extract<ServedEvent, { kind: "action" }>) {
  if (summary) return summary;
  const named = [detail["value"]].flat().flatMap((value) => {
    const id = String(value);
    return facts?.names?.[id] ?? facts?.excerpts?.[id] ?? [];
  });
  const typed = detail["words"];
  const words = [...named, ...(typeof typed === "string" && typed ? [typed] : [])];
  return words.length ? `Chose ${words.join(", ")}` : "Made a choice";
}

const isMessage = ({ kind }: ServedEvent) => kind === "comment" || kind === "reply";

/** Whether the markup of a message holds the element `id`. */
function holds({ text }: ServedEvent, id: string) {
  if (!text?.includes(id)) return false;
  const parsed = document.createElement("template");
  parsed.innerHTML = text;
  return parsed.content.getElementById(id) !== null;
}

export function readPageLog(log: readonly ServedEvent[]): PageLog {
  const byId = new Map(log.map((event) => [event.id, event]));
  const undone = new Set(log.flatMap(({ undoes }) => undoes ?? []));
  const wording = new Map<string, string>();
  for (const { id, kind, message, text } of log)
    if (kind === "edit" && message && !undone.has(id)) wording.set(message, text ?? "");

  const threads = new Map<string, string>();
  const threadOf = (event: ServedEvent): string | null => {
    const { id, kind, parent, message, thread, widget, meaning } = event;
    if (kind === "comment") return id;
    if (kind === "reply") return threads.get(parent ?? "") ?? parent ?? null;
    if (kind === "edit") return threads.get(message ?? "") ?? null;
    if (kind === "action" && widget && meaning?.scope === "thread")
      return [...threads].find(([said]) => holds(byId.get(said)!, widget))?.[1] ?? null;
    return thread ?? null;
  };

  // The acts still waiting, by the thread or the choice they wait in, and those an end of
  // their thread settled, which wait again once it reopens.
  const waiting = new Map<string, string[]>();
  const resolved = new Map<string, readonly string[]>();
  const take = (place: string) => {
    const acts = waiting.get(place) ?? [];
    waiting.delete(place);
    return acts;
  };
  const placeOf = (event: ServedEvent, thread: string | null) =>
    thread ?? [event.widget, event.meaning?.unit, event.verb].join("\0");
  const placed = new Map<string, string>();

  const starts = new Map<string, number>();
  const steps = log.map((event, order): LogStep => {
    const { id, kind, author, activation, responds, failure, meaning } = event;
    const thread = threadOf(event);
    if (thread && isMessage(event)) threads.set(id, thread);
    const gone = undone.has(id) || (thread !== null && undone.has(thread));
    const byUser = author === "user";
    const inHand = [...starts.keys()];
    followStarts(starts, event, () => order);
    const [latest] = [...starts].toSorted(([, a], [, b]) => b - a);
    const item = responds ?? latest?.[0];

    let settles: readonly string[] = [];
    let drops: readonly string[] = [];
    let resumes: readonly string[] = [];
    let asks: string | null = null;
    if (!gone) {
      const says = isMessage(event) || (kind === "edit" && byUser);
      const quiet = event.progress || event.no_reply || failure !== undefined;
      const words = Boolean(event.text) || (event.emoji && !byUser);
      if (thread && (kind === "reopen" || (says && words && !quiet))) {
        const again = resolved.get(thread);
        if (again && resolved.delete(thread)) {
          resumes = again;
          if (again.length) waiting.set(thread, [...again]);
        }
      }
      if (kind === "reply" && responds && failure === undefined) {
        settles = take(placed.get(responds) ?? thread ?? "");
        if (thread && resolved.has(thread)) resolved.set(thread, []);
      } else if (kind === "task_status" && /^(done|failed|dropped)$/.test(event.state!))
        settles = take(placed.get(event.item!) ?? "");
      else if (kind === "resolve" && thread) {
        // What the user's resolve stops waiting the agent still owes, so it stays.
        if (byUser) drops = waiting.get(thread) ?? [];
        else settles = take(thread);
        resolved.set(thread, [...drops, ...settles]);
      } else if (byUser && (isMessage(event) || kind === "edit" || kind === "action")) {
        const place = placeOf(event, thread);
        // An answer can close the thread its widget names.
        const closed = meaning?.answer;
        if (closed) {
          settles = take(closed);
          resolved.set(closed, settles);
        }
        if (kind === "action" && !thread) drops = take(place);
        // A cleared choice asks for nothing.
        if (
          event.attention &&
          !(event.kind === "action" && event.detail["value"] === null)
        ) {
          const acts = [...(waiting.get(place) ?? []), id];
          waiting.set(place, acts);
          placed.set(id, place);
          asks = acts[0]!;
        }
      }
    }
    for (const act of settles) starts.delete(act);
    if (responds && failure === undefined) starts.delete(responds);
    if (event.undoes) starts.delete(event.undoes);
    return {
      event,
      at: Date.parse(event.ts),
      undone: gone,
      thread,
      starts: startEntry(event)?.[0] ?? null,
      rests: inHand.filter((one) => !starts.has(one)),
      ...{ asks, settles, drops, resumes },
      cause:
        activation && item && byId.has(item)
          ? { item, answers: responds !== undefined }
          : null,
    };
  });

  const wordsOf = (event: ServedEvent) => {
    if (event.kind === "action") return choiceWords(event);
    if (!isMessage(event)) return event.title ?? event.text ?? "";
    if (event.emoji) return event.emoji;
    const edited = wording.get(event.id);
    if (edited === "") return "Deleted message";
    // The markup of an agent's message, such as its widgets, follows its first words.
    const text = edited ?? event.text ?? "";
    const said = event.author === "user" ? text : text.split(/\n\s*</)[0]!;
    const words = fragmentWords(markdownBodyFragment(said), true).trim();
    return words || (event.drawing ? "Drawing" : "");
  };

  const causes = new Map<string, Cause | null>();
  const said: Said[] = [];
  for (const { event, at, undone: gone, thread, cause } of steps) {
    if (event.activation) {
      const act = cause && byId.get(cause.item);
      const words = act && (act.task?.title ?? wordsOf(act));
      const asked = act?.author === "user" && act.kind !== "action" ? act.id : null;
      causes.set(
        event.activation,
        words ? { words, thread: asked, answers: cause!.answers } : null,
      );
    }
    if (event.author !== "user" || gone) continue;
    const words = wordsOf(event);
    const revision = event.revision ?? null;
    if (isMessage(event) && words) {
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
  return { steps, byId, wordsOf, causes, said };
}
