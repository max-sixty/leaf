/* What Fleet's sidebar and its scripts both read: from the list of live pages, which
 * session holds a page and what waits on the user there, and what a launch is called
 * on its row and on the thread that answers it (`promptTitle`), and the harness it starts
 * in where the user picks none (`usualHarness`). The sidebar hides an
 * agent's reason, and `scripts/order.ts` tells the agent what changed, by the one rule
 * here (`waitingChanged`).
 *
 * It imports no module of Leaf's runtime, since the scripts run outside a page, where
 * `/runtime/` names nothing. */

import type { DataFleetSessions } from "../registry.js";

interface LivePageListing {
  readonly page_key: string;
  readonly claim_session: string | null;
  readonly turn: string | null;
  readonly activity: {
    readonly presence: "here" | "away" | "gone";
    readonly step: {
      readonly kind: "working" | "background" | "awaiting_user";
      readonly since: string | null;
    } | null;
    readonly turn_ended?: string | null;
    readonly command?: true;
  };
  readonly questions: readonly { readonly id: string }[];
  readonly unread_threads: readonly { readonly last_unread: string }[];
}

const IMAGE_LINE = /^!\[[^\]]*\]\([^)]*\)$/;

/** A launch's name: its prompt's first line of words, passing over a line that is only
 *  a picture or holds no letter or digit, such as a rule. */
export const promptTitle = (prompt: string): string =>
  prompt
    .split("\n")
    .map((line) => line.trim())
    .find((line) => /[\p{L}\p{N}]/u.test(line) && !IMAGE_LINE.test(line)) ??
  "New session";

/** The harness a new session starts in where the user picks none, which New session's box
 *  shows picked: that of Fleet's agent, or Claude Code where the list names none. */
export const usualHarness = (listed: DataFleetSessions | null | undefined) =>
  listed?.sessions.find(({ session }) => session === listed.agent)?.harness ??
  "claude-code";

/** What waits on the user in a row, sorted: the ids of its questions, and of the
 *  newest unread message of each thread holding messages they haven't read. */
export type Waiting = Readonly<{
  questions: readonly string[];
  unread: readonly string[];
}>;

export function waitingOn(page: LivePageListing): Waiting {
  return {
    questions: page.questions.map((item) => item.id).sort(),
    unread: page.unread_threads.map((thread) => thread.last_unread).sort(),
  };
}

export const NOTHING_WAITING: Waiting = { questions: [], unread: [] };

/** Whether what waits on the user in a row changed between two readings: a question
 *  asked or answered, or a message the user hasn't read arriving in a thread, whether
 *  they had read the thread or not. Reading, all of a thread or its earlier messages,
 *  is no change. A row missing from a reading has nothing waiting. */
export function waitingChanged(
  before: Waiting = NOTHING_WAITING,
  after: Waiting = NOTHING_WAITING,
): boolean {
  const unreadBefore = new Set(before.unread);
  return (
    before.questions.length !== after.questions.length ||
    before.questions.some((id, index) => id !== after.questions[index]) ||
    after.unread.some((id) => !unreadBefore.has(id))
  );
}

/** What waits on the user across a session's pages, as one reading: each id named with
 *  its page's key, since two pages may hold items of the same id. */
export function sessionWaiting(pages: readonly LivePageListing[]): Waiting {
  const readings = pages.map((page) => [page.page_key, waitingOn(page)] as const);
  const named = (pick: (waiting: Waiting) => readonly string[]) =>
    readings
      .flatMap(([key, waiting]) => pick(waiting).map((id) => `${key}:${id}`))
      .sort();
  return {
    questions: named((waiting) => waiting.questions),
    unread: named((waiting) => waiting.unread),
  };
}

/** What the agent says of a session: whether it has done all the user asked, and the turn
 *  the session had last taken when the agent gave its reason. */
type Said = Readonly<{ finished?: boolean | undefined; turn: string | null }>;

/** Whether the agent's reason for the session holding `pages` is of its last turn. A turn
 *  taken since may have done, or left open, something the agent hasn't seen. */
export const stillSaid = (
  said: Said | undefined,
  pages: readonly LivePageListing[],
): boolean => said !== undefined && pages.every(({ turn }) => turn === said.turn);

/** Whether the agent's word that the session holding `pages` has finished still stands. */
export const stillFinished = (
  said: Said | undefined,
  pages: readonly LivePageListing[],
): boolean => said?.finished === true && stillSaid(said, pages);

/** What the session holding `pages` is doing now, on whichever of them, or null where its
 *  harness shows nothing. Each page's server publishes it for itself, so for a moment the
 *  copies can differ, and a question in the agent's window, which waits on the user, is
 *  taken from any. */
export function sessionStep(pages: readonly LivePageListing[]) {
  const steps = pages.flatMap((page) => page.activity.step ?? []);
  return steps.find(({ kind }) => kind === "awaiting_user") ?? steps[0] ?? null;
}

/** When the last turn of the session holding `pages` ended, where its harness shows it
 *  doing nothing since, or null. */
export const idleSince = (pages: readonly LivePageListing[]): string | null =>
  sessionStep(pages) === null
    ? (pages.find((page) => page.activity.turn_ended)?.activity.turn_ended ?? null)
    : null;

/** Whether a command the session holding `pages` started still runs since then. */
export const commandRuns = (pages: readonly LivePageListing[]): boolean =>
  pages.some((page) => page.activity.command);

/** The session holding a page, or null where none does. */
export const holder = (page: LivePageListing): string | null =>
  page.activity.presence === "gone" ? null : page.claim_session;

/** `pages` with those one session holds together, where the first of them stood, and
 *  each page no session holds alone. */
export function bySession<Page extends LivePageListing>(
  pages: readonly Page[],
): readonly (readonly [Page, ...Page[]])[] {
  const groups: [Page, ...Page[]][] = [];
  const held = new Map<string, [Page, ...Page[]]>();
  for (const page of pages) {
    const session = holder(page);
    const group = session === null ? undefined : held.get(session);
    if (group) {
      group.push(page);
    } else {
      const started: [Page, ...Page[]] = [page];
      groups.push(started);
      if (session !== null) held.set(session, started);
    }
  }
  return groups;
}

/** What ending a session would leave of a worktree or branch, by how far its work has got,
 *  the work nearest to being lost first. */
export const LEFT_BEHIND = {
  uncommitted: "Not committed",
  unpushed: "Not pushed",
  pushed: "Not merged",
} as const;

type Listed = DataFleetSessions["sessions"][number];

/** What ending a finished session would leave, as its row says it, or null where nothing
 *  would be: its work nearest to being lost, or that Fleet can't tell, as for a session
 *  its harness doesn't list. */
export const atStake = (
  session: Pick<Listed, "changes" | "unreadable"> | undefined,
): string | null => allAtStake(session)[0] ?? null;

/** Each of the things `atStake` names the first of. */
export function allAtStake(
  session: Pick<Listed, "changes" | "unreadable"> | undefined,
): readonly string[] {
  const states = new Set<string>(session?.changes.map(({ state }) => state));
  return [
    ...Object.entries(LEFT_BEHIND).flatMap(([state, words]) =>
      states.has(state) ? [words] : [],
    ),
    ...(session === undefined || session.unreadable ? ["Changes unknown"] : []),
  ];
}

/** What a session's row says of it that ending it cuts short. */
export const WORKING = "Still working";
export const ASKING = "Question open";

/** The id by which a Fleet page's answers hold how the end of one session stands, of those
 *  the `end` action carrying `request` names, each by a page of its own. */
export const endId = (request: string, pageKey: string) => `${request}/${pageKey}`;
