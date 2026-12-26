/**
 * The findings and output readings the browser checks take from a page.
 * `format-finding.ts` words each finding and says whether it refuses.
 */
import { Array as Arr, Equal } from "effect";

export interface RenderFinding {
  readonly code: string;
  readonly at?: string;
  readonly values?: Readonly<Record<string, unknown>>;
  readonly widths?: readonly [number, number];
  readonly samples?: ReadonlyArray<string | null>;
}

export interface OutputReading {
  readonly tag: string;
  readonly id: string;
  readonly output: string;
  readonly contract: string;
  readonly value: unknown;
  readonly document?: string;
}

/** How `locate.js` names an element known by its tag and authored id. */
export const elementAt = (tag: string, id = ""): string =>
  id ? `<${tag} id=${id}>` : `<${tag}>`;

export const makeFinding = (
  code: string,
  options?: {
    readonly at?: string | undefined;
    readonly values?: Readonly<Record<string, unknown>> | undefined;
    readonly widths?: readonly [number, number] | undefined;
    readonly samples?: ReadonlyArray<string | null> | undefined;
  },
): RenderFinding => ({
  code,
  ...(options?.at ? { at: options.at } : {}),
  ...(options?.values && Object.keys(options.values).length > 0
    ? { values: options.values }
    : {}),
  ...(options?.widths !== undefined ? { widths: options.widths } : {}),
  ...(options?.samples && options.samples.length > 0
    ? { samples: options.samples }
    : {}),
});

/** Convert a probe record `{ code, at?, ...values }` into a `RenderFinding`. */
export const readProbeFinding = (
  record: Readonly<Record<string, unknown>>,
  options?: {
    readonly widths?: readonly [number, number] | undefined;
    readonly dropKeys?: ReadonlyArray<string> | undefined;
  },
): RenderFinding => {
  const code = typeof record["code"] === "string" ? record["code"] : "";
  const at =
    typeof record["at"] === "string" && record["at"] ? record["at"] : undefined;
  const drop = new Set(options?.dropKeys ?? []);
  const values: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    if (key === "code" || key === "at" || drop.has(key)) continue;
    values[key] = value;
  }
  return makeFinding(code, { at, values, widths: options?.widths });
};

/** One-line summary of a console/exception finding for `unreadable-examples`. */
export const formatConsoleFinding = (finding: RenderFinding): string => {
  const text =
    typeof finding.values?.["text"] === "string" ? finding.values["text"] : "";
  const url = typeof finding.values?.["url"] === "string" ? finding.values["url"] : "";
  if (finding.code === "console-error" || finding.code === "console-warning") {
    return url ? `${text} — ${url}` : text;
  }
  return text || finding.code;
};

/** Deduplicate findings using Effect's order-independent structural `Equal`. */
export const dedupeFindings = (
  findings: ReadonlyArray<RenderFinding>,
): Array<RenderFinding> => Arr.dedupe(findings);

/** Whether `findings` contains a finding structurally equal to `target`. */
export const hasFinding = (
  findings: ReadonlyArray<RenderFinding>,
  target: RenderFinding,
): boolean => findings.some((item) => Equal.equals(item, target));
