/**
 * Authored anchor capture and quote search over passages.
 *
 * Pure functions returning Effect `Result` values with zero thrown control
 * flow, I/O, or global state.
 */
import { Result, Schema } from "effect";
import defaultKernelRegistry from "../../browser/runtime/kernel-registry.json";
import { formatQuoted } from "../platform/refusals";
import type { SourceDocument } from "./html";
import { type Passages, collapse, pagePassages } from "./passages";
import { type ComposedRegistry, admittedParts, visualParts } from "./registry";

export const ANCHOR_CONTEXT_CHARS: number = defaultKernelRegistry.$passages.context;

export class AnchorCaptureError extends Schema.TaggedError<
  AnchorCaptureError,
  { readonly brand: unique symbol }
>()("AnchorCaptureError", {
  message: Schema.String,
}) {}

export interface CapturedAnchor {
  readonly element: string | null;
  readonly part?: string;
  readonly quote?: string;
  readonly prefix?: string;
  readonly suffix?: string;
}

interface AnchorCaptureNote {
  readonly code: "unplaced-quote";
  readonly values: {
    readonly element: string | null;
    readonly quote: string;
    readonly found: number;
    /** The innermost elements with an id that hold the words found. */
    readonly holders: ReadonlyArray<string>;
  };
}

export interface CapturedAnchorResult {
  readonly anchor: CapturedAnchor;
  readonly note: AnchorCaptureNote | null;
}

export interface TextSpan {
  readonly start: number;
  readonly end: number;
}

interface QuoteContext {
  readonly prefix: string;
  readonly suffix: string;
}

/** Innermost id enclosing every character of `[lo, hi)`. */
const enclosingElement = (
  owner: ReadonlyArray<ReadonlyArray<string>>,
  lo: number,
  hi: number,
): string | null => {
  const first = owner[lo];
  const last = owner[hi - 1];
  if (first === undefined || last === undefined) return null;
  let shared = 0;
  const limit = Math.min(first.length, last.length);
  while (shared < limit && first[shared] === last[shared]) shared++;
  return shared > 0 ? first[shared - 1]! : null;
};

/**
 * Non-overlapping spans of collapsed `quote` inside `passages.text[lo..hi]`
 * that do not cross a wall.
 */
const occurrences = (
  passages: Passages,
  quote: string,
  lo: number,
  hi: number,
): Array<TextSpan> => {
  const wanted = collapse(quote);
  if (wanted.length === 0) return [];
  const found: Array<TextSpan> = [];
  const slice = passages.text.slice(0, hi);
  let at = slice.indexOf(wanted, lo);
  while (at !== -1) {
    const end = at + wanted.length;
    if (![...passages.walls].some((wall) => at < wall && wall < end))
      found.push({ start: at, end });
    at = slice.indexOf(wanted, end);
  }
  return found;
};

/** Spans of `quote` inside `element` (or the whole document). */
export const copies = (
  passages: Passages,
  quote: string,
  element: string | null | undefined,
): Array<TextSpan> => {
  const span =
    element !== undefined && element !== null && element.length > 0
      ? passages.spans.get(element)
      : ([0, passages.text.length] as const);
  return span !== undefined ? occurrences(passages, quote, span[0], span[1]) : [];
};

/** The words beside `[lo, hi)`, up to `chars` characters a side. */
export const quoteContext = (
  passages: Passages,
  lo: number,
  hi: number,
  chars: number = ANCHOR_CONTEXT_CHARS,
): QuoteContext => {
  let start = 0;
  let end = passages.text.length;
  for (const fence of passages.fences) {
    if (fence <= lo && fence > start) start = fence;
    if (fence >= hi && fence < end) end = fence;
  }
  const near = (from: number, to: number) =>
    passages.text.slice(from, to).replace(/^ +| +$/g, "");
  const before = near(Math.max(start, lo - 2 * chars - 2), lo);
  const after = near(hi, Math.min(end, hi + 2 * chars + 2));
  return {
    prefix: [...before.slice(-2 * chars)].slice(-chars).join(""),
    suffix: [...after.slice(0, 2 * chars)].slice(0, chars).join(""),
  };
};

export interface CaptureAnchorOptions {
  readonly decided?: ReadonlyMap<string, string> | undefined;
  readonly rewrites?: ReadonlyMap<string, readonly [string, string]> | undefined;
  readonly part?: string | null | undefined;
}

const captureError = (message: string): Result.Result<never, AnchorCaptureError> =>
  Result.fail(new AnchorCaptureError({ message }));

/** Capture an authored anchor against `document` and `registry`. */
export const captureAnchor = (
  document: SourceDocument,
  registry: ComposedRegistry,
  quote: string,
  element: string | null | undefined,
  options?: CaptureAnchorOptions,
): Result.Result<CapturedAnchorResult, AnchorCaptureError> => {
  const part = options?.part ?? null;
  const el =
    element !== undefined && element !== null && element.length > 0 ? element : null;
  if (part !== null && part.length > 0 && el === null) {
    return captureError("--part needs --element to name its widget");
  }
  if (part !== null && part.length > 0 && quote.length > 0) {
    return captureError("--part names what a widget draws; use it without --quote");
  }
  const passages = pagePassages(document, registry, {
    decided: options?.decided,
    rewrites: options?.rewrites,
  });
  if (el !== null) {
    if (!passages.enclosing.has(el)) {
      return captureError(`no element id ${formatQuoted(el)} in this revision`);
    }
    const retiredBy = passages.retired.get(el);
    if (retiredBy !== undefined) {
      const outcome = options?.decided?.get(retiredBy) ?? "";
      return captureError(
        `#${el} left the page when the user chose to ${outcome} #${retiredBy} — a decision retires the slot its outcome names, and an anchor on it would reach nobody. Anchor on the settled text instead.`,
      );
    }
    const goneOutcome = passages.gone.get(el);
    if (goneOutcome !== undefined) {
      return captureError(
        `#${el} settled to nothing when the user chose to ${goneOutcome} it — the decision removed everything it held from the page, and an anchor on it would reach nobody. Anchor on the surrounding text instead.`,
      );
    }
  }
  if (part !== null && part.length > 0) {
    const rec = document.byId.get(el!);
    const parts = visualParts(rec ?? {}, registry);
    if (parts.prefixes.length === 0) {
      return captureError(
        `#${el} declares no commentable visual parts in this revision`,
      );
    }
    if (!parts.has(part)) {
      return captureError(
        `#${el} has no visual part ${formatQuoted(part)}; ${admittedParts(parts.prefixes)}`,
      );
    }
    return Result.succeed({ anchor: { element: el, part }, note: null });
  }
  if (quote.length === 0) {
    return Result.succeed({ anchor: { element: el }, note: null });
  }

  const wanted = collapse(quote);
  if (wanted.length === 0) {
    return captureError("the quote holds no words; quote the words the passage shows");
  }
  const hits = copies(passages, wanted, el);
  if (hits.length === 1) {
    const hit = hits[0]!;
    const { prefix, suffix } = quoteContext(passages, hit.start, hit.end);
    return Result.succeed({
      anchor: {
        element: el ?? enclosingElement(passages.owner, hit.start, hit.end),
        quote: wanted,
        prefix,
        suffix,
      },
      note: null,
    });
  }
  return Result.succeed({
    anchor: { element: el, quote: wanted },
    note: {
      code: "unplaced-quote",
      values: {
        element: el,
        quote: wanted,
        found: hits.length,
        holders: [
          ...new Set(
            hits.flatMap(
              ({ start, end }) => enclosingElement(passages.owner, start, end) ?? [],
            ),
          ),
        ],
      },
    },
  });
};
