/**
 * Authored anchor capture, quote search over passages and data values, and
 * drawn visual-part checks.
 *
 * Pure functions returning Effect `Result` values with zero thrown control
 * flow, I/O, or global state.
 */
import { Predicate, Result, Schema } from "effect";
import defaultKernelRegistry from "../../browser/runtime/kernel-registry.json";
import type { SourceDocument } from "./html";
import { type Passages, collapse, fileWords, pagePassages } from "./passages";
import { type RegistryObject, visualParts } from "./registry";

const ANCHOR_CONTEXT_CHARS: number = defaultKernelRegistry.$passages.context;

export class AnchorCaptureError extends Schema.TaggedError<
  AnchorCaptureError,
  { readonly brand: unique symbol }
>()("AnchorCaptureError", {
  message: Schema.String,
}) {}

interface CapturedAnchor {
  readonly element: string | null;
  readonly part?: string;
  readonly quote?: string;
  readonly prefix?: string;
  readonly suffix?: string;
}

type AnchorCaptureNote = {
  readonly code: "unplaced-quote";
  readonly values: {
    readonly element: string | null;
    readonly quote: string;
    readonly found: number;
  };
};

export interface CapturedAnchorResult {
  readonly anchor: CapturedAnchor;
  readonly note: AnchorCaptureNote | null;
}

interface TextSpan {
  readonly start: number;
  readonly end: number;
}

interface QuoteContext {
  readonly prefix: string;
  readonly suffix: string;
}

const formatQuoted = (value: string): string => {
  if (value.includes("'") && !value.includes('"')) return JSON.stringify(value);
  return `'${value.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;
};

const admittedPartsText = (prefixes: ReadonlyArray<string>): string =>
  prefixes.length > 0
    ? `ids starting with ${prefixes.map(formatQuoted).join(" or ")}`
    : "no visual parts";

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
 * that do not cross a fence.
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
    let crossedFence = false;
    for (const fence of passages.fences) {
      if (at < fence && fence < end) {
        crossedFence = true;
        break;
      }
    }
    if (!crossedFence) found.push({ start: at, end });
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
  return span !== undefined
    ? occurrences(passages, quote, span[0], span[1])
    : [];
};

const countSubstrings = (haystack: string, needle: string): number => {
  if (needle.length === 0) return 0;
  let count = 0;
  let pos = haystack.indexOf(needle);
  while (pos !== -1) {
    count++;
    pos = haystack.indexOf(needle, pos + needle.length);
  }
  return count;
};

/** Count occurrences of `quote` across all string leaves of a data value. */
const valueCopies = (value: unknown, quote: string): number => {
  const wanted = collapse(quote);
  if (wanted.length === 0) return 0;
  if (Array.isArray(value)) {
    let total = 0;
    for (const item of value) total += valueCopies(item, wanted);
    return total;
  }
  if (Predicate.isObject(value)) {
    let total = 0;
    for (const item of Object.values(value)) total += valueCopies(item, wanted);
    return total;
  }
  if (typeof value !== "string") return 0;
  return Math.max(
    countSubstrings(collapse(value), wanted),
    countSubstrings(fileWords(value), wanted),
  );
};

const shownInside = (
  passages: Passages,
  element: string,
): Set<string> => {
  const out = new Set<string>();
  for (const [inner, around] of passages.enclosing) {
    if (around.includes(element) && !passages.retired.has(inner)) {
      out.add(inner);
    }
  }
  return out;
};

const dataCopies = (
  drawn: ReadonlyMap<
    string,
    ReadonlyMap<string, { readonly value?: unknown }>
  >,
  quote: string,
): number => {
  let total = 0;
  for (const readings of drawn.values()) {
    for (const reading of readings.values()) {
      total += valueCopies(reading.value, quote);
    }
  }
  return total;
};

const quoteContext = (
  passages: Passages,
  lo: number,
  hi: number,
): QuoteContext => {
  let start = 0;
  let end = passages.text.length;
  for (const fence of passages.fences) {
    if (fence <= lo && fence > start) start = fence;
    if (fence >= hi && fence < end) end = fence;
  }
  const before = passages.text.slice(start, lo).replace(/^ +| +$/g, "");
  const after = passages.text.slice(hi, end).replace(/^ +| +$/g, "");
  return {
    prefix:
      before.length > ANCHOR_CONTEXT_CHARS
        ? before.slice(before.length - ANCHOR_CONTEXT_CHARS)
        : before,
    suffix: after.slice(0, ANCHOR_CONTEXT_CHARS),
  };
};

export interface CaptureAnchorOptions {
  readonly decided?: ReadonlyMap<string, string> | undefined;
  readonly rewrites?: ReadonlyMap<string, readonly [string, string]> | undefined;
  readonly part?: string | null | undefined;
  readonly drawn?:
    | ((
        elements: ReadonlySet<string>,
      ) => ReadonlyMap<
        string,
        ReadonlyMap<string, { readonly value?: unknown }>
      >)
    | undefined;
}

const captureError = (message: string): Result.Result<never, AnchorCaptureError> =>
  Result.fail(new AnchorCaptureError({ message }));

/** Capture an authored anchor against `document` and `registry`. */
export const captureAnchor = (
  document: SourceDocument,
  registry: RegistryObject,
  quote: string,
  element: string | null | undefined,
  options?: CaptureAnchorOptions,
): Result.Result<CapturedAnchorResult, AnchorCaptureError> => {
  const part = options?.part ?? null;
  const el =
    element !== undefined && element !== null && element.length > 0
      ? element
      : null;
  if (part !== null && part.length > 0 && el === null) {
    return captureError("--part needs --element to name its visual");
  }
  if (part !== null && part.length > 0 && quote.length > 0) {
    return captureError("--part names a visual box; use it without --quote");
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
        `#${el} has no visual part ${formatQuoted(part)}; ${admittedPartsText(parts.prefixes)}`,
      );
    }
    return Result.succeed({ anchor: { element: el, part }, note: null });
  }
  if (quote.length === 0) {
    return Result.succeed({ anchor: { element: el }, note: null });
  }

  const wanted = collapse(quote);
  if (wanted.length === 0) {
    return captureError(
      "the quote holds no words; quote the words the passage shows",
    );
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
  const anchor: CapturedAnchor = { element: el, quote: wanted };
  const found =
    hits.length +
    (options?.drawn !== undefined && el !== null
      ? dataCopies(options.drawn(shownInside(passages, el)), wanted)
      : 0);
  if (found === 1) return Result.succeed({ anchor, note: null });
  return Result.succeed({
    anchor,
    note: {
      code: "unplaced-quote",
      values: { element: el, quote: wanted, found },
    },
  });
};
