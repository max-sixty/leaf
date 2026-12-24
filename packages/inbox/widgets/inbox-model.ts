/* Pure decision-flattening, filtering, snooze-signature, URL-building, and prefetch
 * rules for `<lf-inbox>`. Reads `ServedLivePage` entries from `readLivePages` directly
 * (no DOM globals, no extra server endpoint). */
import {
  buildPageTargetUrl,
  rewriteSameHostUrl,
  type HostBase,
} from "/runtime/lib/same-host-url.js";
import { Schema } from "/vendor/effect-ui.js";
import type { ServedLivePage } from "../../../browser/types/contract.js";

export type InboxLayout = "queue" | "split";

export type SnoozedMap = Readonly<Record<string, string>>;

export const InboxDecision = Schema.Struct({
  key: Schema.String,
  pageKey: Schema.String,
  pageTitle: Schema.String,
  url: Schema.String,
  agent: Schema.String,
  sessionName: Schema.NullOr(Schema.String),
  id: Schema.String,
  kind: Schema.String,
  title: Schema.String,
  target: Schema.NullOr(Schema.String),
  thread: Schema.NullOr(Schema.String),
});
export type InboxDecision = typeof InboxDecision.Type;

/** Flatten live neighboring pages' `questions` into individual decision rows,
 *  preserving each page's own Questions order and placing active-session pages ahead of
 *  pages whose claiming session has ended. */
export function flattenLiveDecisions(
  pages: readonly ServedLivePage[],
): readonly InboxDecision[] {
  const orderedPages = pages.toSorted((a, b) => {
    const aGone = a.activity.presence === "gone" ? 1 : 0;
    const bGone = b.activity.presence === "gone" ? 1 : 0;
    if (aGone !== bGone) return aGone - bGone;
    return a.title.localeCompare(b.title) || a.page_key.localeCompare(b.page_key);
  });

  const items: InboxDecision[] = [];
  for (const page of orderedPages) {
    for (const item of page.questions) {
      items.push({
        key: `${page.page_key}:${item.id}`,
        pageKey: page.page_key,
        pageTitle: page.title || "Untitled page",
        url: page.url,
        agent: page.agent,
        sessionName: page.session_name,
        id: item.id,
        kind: item.kind,
        title: item.title?.trim() || page.title || "Untitled decision",
        target: item.target,
        thread: item.thread,
      });
    }
  }
  return items;
}

/** The focus target identifier passed to `?focus=` on an unaware Leaf page. */
export function focusTargetFor(decision: InboxDecision): string {
  if (decision.thread) return `thread:${decision.thread}`;
  if (decision.target) return decision.target;
  return decision.id;
}

/** Build the embedded `?focus=` URL for a live neighboring page. */
export function buildFocusUrl(decision: InboxDecision, base: HostBase): string {
  const parsed = URL.parse(rewriteSameHostUrl(decision.url, base));
  if (!parsed) return decision.url;
  parsed.searchParams.set("focus", focusTargetFor(decision));
  parsed.hash = "";
  return parsed.href;
}

/** Build the direct "Open page" link targeting the decision on its native Leaf page. */
export function buildOpenPageUrl(decision: InboxDecision, base: HostBase): string {
  return buildPageTargetUrl(decision.url, base, {
    target: decision.target,
    thread: decision.thread,
  });
}

/** Signature identifying one version of a decision so a snoozed item automatically
 *  resurfaces if its id or prompt changes. */
export function snoozeSignature(decision: InboxDecision): string {
  return `${decision.id}:${decision.title}`;
}

export function isSnoozed(decision: InboxDecision, snoozed: SnoozedMap): boolean {
  return snoozed[decision.key] === snoozeSignature(decision);
}

export function toggleSnoozed(
  snoozed: SnoozedMap,
  decision: InboxDecision,
): { readonly next: SnoozedMap; readonly nowSnoozed: boolean } {
  const copy: Record<string, string> = { ...snoozed };
  const sig = snoozeSignature(decision);
  if (copy[decision.key] === sig) {
    delete copy[decision.key];
    return { next: copy, nowSnoozed: false };
  }
  copy[decision.key] = sig;
  return { next: copy, nowSnoozed: true };
}

/** Partition live decisions into open and snoozed lists, applying the filter query. */
export function partitionDecisions(
  decisions: readonly InboxDecision[],
  snoozed: SnoozedMap,
  search: string,
): {
  readonly open: readonly InboxDecision[];
  readonly snoozedItems: readonly InboxDecision[];
} {
  const query = search.trim().toLowerCase();
  const matches = (d: InboxDecision): boolean => {
    if (!query) return true;
    return (
      d.title.toLowerCase().includes(query) ||
      d.pageTitle.toLowerCase().includes(query) ||
      d.agent.toLowerCase().includes(query) ||
      (d.sessionName ?? "").toLowerCase().includes(query)
    );
  };

  const open: InboxDecision[] = [];
  const snoozedItems: InboxDecision[] = [];
  for (const item of decisions) {
    if (!matches(item)) continue;
    if (isSnoozed(item, snoozed)) snoozedItems.push(item);
    else open.push(item);
  }
  return { open, snoozedItems };
}

/** Next open decision key to offer after acting on or snoozing `currentKey`. */
export function nextKeyAfter(
  open: readonly InboxDecision[],
  currentKey: string | null,
): string | null {
  if (open.length === 0) return null;
  if (!currentKey) return open[0]?.key ?? null;
  const idx = open.findIndex((d) => d.key === currentKey);
  if (idx === -1) return open[0]?.key ?? null;
  const next = open[idx + 1] ?? open[idx - 1] ?? null;
  return next && next.key !== currentKey ? next.key : null;
}

/** Page-first provenance label so the source page name is always immediately visible. */
export function provenanceLabel(decision: InboxDecision): string {
  const parts: string[] = [decision.pageTitle];
  if (decision.sessionName && decision.sessionName !== decision.pageTitle) {
    parts.push(decision.sessionName);
  } else if (decision.agent) {
    parts.push(decision.agent);
  }
  return parts.join(" · ");
}

// How many neighboring pages warm in the background, so going on to one feels instant.
const PREFETCHED = 2;

/** The decisions after `activeKey` whose pages warm in the background, one a page. */
export function prefetchCandidates(
  open: readonly InboxDecision[],
  activeKey: string | null,
): readonly InboxDecision[] {
  const active = open.find((d) => d.key === activeKey);
  const seenPages = new Set<string>(active ? [active.pageKey] : []);
  const idx = activeKey ? open.findIndex((d) => d.key === activeKey) : -1;
  const ordered = idx >= 0 ? [...open.slice(idx + 1), ...open.slice(0, idx)] : open;
  const picked: InboxDecision[] = [];
  for (const item of ordered) {
    if (seenPages.has(item.pageKey)) continue;
    seenPages.add(item.pageKey);
    picked.push(item);
    if (picked.length >= PREFETCHED) break;
  }
  return picked;
}
