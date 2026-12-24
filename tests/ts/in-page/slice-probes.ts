/**
 * Typed in-page browser probe module for Gate 0C (`#10097`).
 *
 * Runs directly inside Chromium via Playwright's `/__lf_in_page/` ESM route.
 * Test files import only its TypeScript types (`import type * as SliceProbes`),
 * so arguments and return values are checked at compile time with zero Python
 * caller codegen.
 */

export interface RenderedThreadProbe {
  readonly id: string;
  readonly seq: number;
  readonly author: string;
  readonly text: string;
  readonly anchorElement: string | null;
  readonly anchorQuote: string | null;
}

export interface RenderedThreadsSnapshot {
  readonly count: number;
  readonly reading: string;
  readonly eventSeq: number;
  readonly renderedVia: string;
  readonly threads: ReadonlyArray<RenderedThreadProbe>;
}

export interface SseProbeSnapshot {
  readonly state: string;
  readonly newsCount: number;
  readonly reading: string;
  readonly lastNewsReading: string | null;
}

export interface AnchorQuoteReading {
  readonly elementId: string;
  readonly text: string;
  readonly visible: boolean;
}

/** Read the currently rendered threads and sync provenance from the page DOM. */
export function readRenderedThreads(
  options: {
    readonly includeAnchor?: boolean;
  } = {},
): RenderedThreadsSnapshot {
  const includeAnchor = options.includeAnchor ?? true;
  const statusEl = document.getElementById("lf-slice-status");
  const listEl = document.getElementById("lf-slice-threads");
  const items = listEl ? Array.from(listEl.querySelectorAll("li")) : [];

  const threads: Array<RenderedThreadProbe> = items.map((item) => ({
    id: item.dataset.threadId ?? "",
    seq: Number(item.dataset.seq ?? "0"),
    author: item.dataset.author ?? "",
    text: item.textContent ?? "",
    anchorElement: includeAnchor ? (item.dataset.anchorElement ?? null) : null,
    anchorQuote: includeAnchor ? (item.dataset.anchorQuote ?? null) : null,
  }));

  return {
    count: threads.length,
    reading: statusEl?.dataset.reading ?? "",
    eventSeq: Number(statusEl?.dataset.eventSeq ?? "0"),
    renderedVia: statusEl?.dataset.renderedVia ?? "",
    threads,
  };
}

/** Read the live EventSource (`/api/news`) status and news counter from the page. */
export function readSseStatus(): SseProbeSnapshot {
  const statusEl = document.getElementById("lf-slice-status");
  return {
    state: statusEl?.dataset.sseState ?? "missing",
    newsCount: Number(statusEl?.dataset.newsCount ?? "0"),
    reading: statusEl?.dataset.reading ?? "",
    lastNewsReading: statusEl?.dataset.lastNewsReading ?? null,
  };
}

/** Read an authored element's text and visibility so tests verify anchor targets. */
export function readAnchorQuote(elementId: string): AnchorQuoteReading | null {
  const el = document.getElementById(elementId);
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  return {
    elementId: el.id,
    text: (el.textContent ?? "").trim(),
    visible: rect.width > 0 && rect.height > 0,
  };
}
