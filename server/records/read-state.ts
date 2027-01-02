/**
 * User read and seen state (`readContractError`, `unreadContent`, and `seenRevision`).
 *
 * Pure TypeScript folds over logged agent messages, edits, `read` marks, and `seen` revisions.
 */
import type { EventRecord } from "./events";
import { type AdmissionFinding, makeFinding } from "./findings";
import type { ThreadMarkupReading } from "./projection";
import { type FoldedThread, contentVersion, eventThreads } from "./threads";

const userMessageContent = (event: EventRecord): boolean =>
  (event.kind === "comment" || event.kind === "reply") &&
  event.author === "agent" &&
  !event.no_reply;

const contentVersions = (
  events: ReadonlyArray<EventRecord>,
): Map<string, Set<string>> => {
  const versions = new Map<string, Set<string>>();
  for (const event of events) {
    if (userMessageContent(event)) versions.set(event.id, new Set([event.id]));
  }
  for (const event of events) {
    if (event.kind === "edit") versions.get(event.message)?.add(event.id);
  }
  return versions;
};

export const readContractError = (
  messages: ReadonlyArray<{
    readonly message: string;
    readonly version: string;
  }>,
  events: ReadonlyArray<EventRecord>,
): AdmissionFinding | null => {
  const versions = contentVersions(events);
  for (const item of messages) {
    const allowed = versions.get(item.message);
    if (allowed === undefined || !allowed.has(item.version)) {
      return makeFinding("unknown-content-version", {
        message: item.message,
        version: item.version,
      });
    }
  }
  return null;
};

export const unreadContent = (
  events: ReadonlyArray<EventRecord>,
  threads: ReadonlyMap<string, FoldedThread>,
  reading: ThreadMarkupReading,
): Map<string, Map<string, string>> => {
  const marked = new Set<string>();
  const latestMove = new Map<string, number>();
  const withdrawn = reading.structure.withdrawn;

  for (const event of events) {
    if (event.kind === "read") {
      for (const item of event.messages) {
        marked.add(`${item.message}\0${item.version}`);
      }
      continue;
    }
    if (event.author !== "user" || event.kind === "edit" || withdrawn.has(event.id))
      continue;
    for (const threadId of eventThreads(
      event,
      reading.threadByName,
      reading.threadByWidget,
    )) {
      latestMove.set(threadId, event.seq);
    }
  }

  const unread = new Map<string, Map<string, string>>();
  for (const [threadId, thread] of threads) {
    const moved = latestMove.get(threadId) ?? 0;
    const perThread = new Map<string, string>();
    for (const message of thread.msgs) {
      if (!userMessageContent(message) || message.progress) continue;
      const effectiveSeq = message.edited?.seq ?? message.seq;
      if (effectiveSeq <= moved) continue;
      const version = contentVersion(message);
      if (!marked.has(`${message.id}\0${version}`)) {
        perThread.set(message.id, version);
      }
    }
    unread.set(threadId, perThread);
  }
  return unread;
};

/** The last `seen` event naming the newest revision the user saw, of those older than
 *  `before`. */
export const lastSeen = (
  events: ReadonlyArray<EventRecord>,
  before = Infinity,
): Extract<EventRecord, { kind: "seen" }> | null => {
  let latest: Extract<EventRecord, { kind: "seen" }> | null = null;
  for (const event of events) {
    if (event.kind === "seen" && event.revision < before) {
      if (latest === null || event.revision >= latest.revision) latest = event;
    }
  }
  return latest;
};

export const seenRevision = (
  events: ReadonlyArray<EventRecord>,
  before = Infinity,
): number | null => lastSeen(events, before)?.revision ?? null;
