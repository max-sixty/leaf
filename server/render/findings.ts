/**
 * Canonical typed render/browser finding and output-reading records.
 *
 * Finding wording and severity live once in Python (`src/leaf/base/findings.py`),
 * and widget output contracts live once in Python (`src/leaf/source/data_contracts.py`);
 * TypeScript emits structured records and raw outputs and deduplicates with
 * Effect's structural `Equal`.
 */
import { Array as Arr, Equal, Schema } from "effect";

export const RenderFindingSchema = Schema.Struct({
  code: Schema.String,
  at: Schema.optionalKey(Schema.String),
  values: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
  widths: Schema.optionalKey(Schema.Tuple([Schema.Int, Schema.Int])),
  samples: Schema.optionalKey(Schema.Array(Schema.NullOr(Schema.String))),
});

export type RenderFinding = typeof RenderFindingSchema.Type;

export const OutputReadingSchema = Schema.Struct({
  tag: Schema.String,
  id: Schema.String,
  output: Schema.String,
  contract: Schema.String,
  value: Schema.Unknown,
  document: Schema.optionalKey(Schema.String),
});

export type OutputReading = typeof OutputReadingSchema.Type;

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
