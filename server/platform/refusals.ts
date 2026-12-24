/**
 * Canonical Leaf refusal and finding contract (`src/leaf/base/refusals.py`,
 * `src/leaf/base/findings.py`, `src/leaf/base/output_streams.py`).
 */
import { Config, Effect, Option, Schema } from "effect";
import { stdoutStderrApart } from "./fs-ops";

const FindingSeverity = Schema.Literals(["error", "advice"]);
type FindingSeverity = typeof FindingSeverity.Type;

export const FindingRecord = Schema.Struct({
  code: Schema.String,
  severity: FindingSeverity,
  at: Schema.optional(Schema.String),
  values: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
  widths: Schema.optional(Schema.Tuple([Schema.Int, Schema.Int])),
  samples: Schema.optional(Schema.Array(Schema.NullOr(Schema.String))),
  text: Schema.optional(Schema.String),
});
export type FindingRecord = typeof FindingRecord.Type;

export interface FindingJson {
  readonly code: string;
  readonly severity: FindingSeverity;
  readonly at?: string;
  readonly widths?: readonly [number, number];
  readonly samples?: ReadonlyArray<string | null>;
  readonly values?: Readonly<Record<string, unknown>>;
  readonly text?: string;
}

export interface RefusalJson {
  readonly error: string;
  readonly findings: ReadonlyArray<FindingJson>;
  readonly usage?: string | undefined;
}

/**
 * Serialize a `FindingRecord` matching `findings.Finding.json(text=...)`:
 * omits empty `at`, empty `samples`, empty `values`, undefined `widths`,
 * and omits `text` when `options.text` is `false` (as inside refusal payloads
 * where `error` already carries the words).
 */
export const findingToJson = (
  finding: FindingRecord,
  options?: { readonly text?: boolean | undefined },
): FindingJson => {
  const includeText = options?.text ?? true;
  return {
    code: finding.code,
    severity: finding.severity,
    ...(finding.at !== undefined && finding.at.length > 0 ? { at: finding.at } : {}),
    ...(finding.widths !== undefined ? { widths: finding.widths } : {}),
    ...(finding.samples !== undefined && finding.samples.length > 0
      ? { samples: finding.samples }
      : {}),
    ...(finding.values !== undefined && Object.keys(finding.values).length > 0
      ? { values: finding.values }
      : {}),
    ...(includeText && finding.text !== undefined ? { text: finding.text } : {}),
  };
};

export class RefusedError extends Schema.TaggedError<
  RefusedError,
  { readonly brand: unique symbol }
>()("RefusedError", {
  reason: Schema.String,
  findings: Schema.optional(Schema.Array(FindingRecord)),
  exitCode: Schema.optional(Schema.Int),
}) {
  override get message(): string {
    return this.reason;
  }
}

export const toRefusalJson = (refusal: RefusedError): RefusalJson => ({
  error: refusal.reason,
  findings: (refusal.findings ?? []).map((f) => findingToJson(f, { text: false })),
});

/**
 * Env variable set by a relaying parent (bridge or MCP tool) to `"1"` or `"0"`:
 * whether the caller's stderr goes somewhere its stdout doesn't.
 */
export const STDERR_APART_ENV = "LEAF_STDERR_APART";

/**
 * Determine whether this command's stderr goes somewhere its stdout doesn't
 * (`src/leaf/base/output_streams.py:stderr_apart`): checks `LEAF_STDERR_APART`
 * first via Effect `Config`, falling back to `fstat` `(dev, ino)` comparison of
 * fd 1 and fd 2.
 */
export const detectStderrApart: Effect.Effect<boolean> = Effect.gen(function* () {
  const relayed = yield* Config.option(Config.String(STDERR_APART_ENV)).pipe(
    Effect.orElseSucceed(() => Option.none<string>()),
  );
  if (Option.isSome(relayed)) {
    return relayed.value === "1";
  }
  return yield* stdoutStderrApart;
});
