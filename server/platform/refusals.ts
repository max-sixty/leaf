/**
 * Canonical Leaf refusal contract, shared `StructuredFinding` shape, and
 * shared string/timestamp formatting helpers.
 *
 * Whether a finding refuses is decided by its code, once, beside its words: it refuses
 * only where its entry names the guarantee it keeps (`keeps`), and is advice otherwise.
 * The maintainer chose this, following `skills/leaf/SOUL.md`, "Let the agent decide":
 * Leaf refuses only input that would break a guarantee whatever the agent meant, so a
 * new check advises until its author names one. Choosing the severity where a check
 * builds its finding, as a later change may be tempted to, lets a check refuse by
 * default without saying what it protects, and lets one code refuse at one door and
 * advise at another. The exception is what an update of Leaf can break on a page nobody
 * has changed, a declared key Leaf doesn't know or a script no browser could load: it
 * refuses a change to the page, and not a revision that is already live (`checkSource`).
 */
import {
  Clock,
  Config,
  DateTime,
  Effect,
  Option,
  PlatformError,
  Predicate,
  Runtime,
  Schema,
} from "effect";
import { errorCode, stdoutStderrApart, systemErrorMessage } from "./fs-ops.ts";

export const SourceFindingSchema = Schema.Struct({
  code: Schema.String,
  severity: Schema.Literals(["error", "warning"]),
  at: Schema.optionalKey(Schema.String),
  widths: Schema.optionalKey(Schema.Tuple([Schema.Int, Schema.Int])),
  samples: Schema.optionalKey(Schema.Array(Schema.NullOr(Schema.String))),
  values: Schema.Record(Schema.String, Schema.Unknown),
  text: Schema.String,
}).annotate({ identifier: "SourceFinding" });
export type SourceFinding = typeof SourceFindingSchema.Type;

const StructuredFindingSchema = Schema.Struct({
  code: Schema.String,
  severity: Schema.Literals(["error", "warning"]),
  refuses: Schema.Boolean,
  at: Schema.optionalKey(Schema.String),
  values: Schema.Record(Schema.String, Schema.Unknown),
  samples: Schema.optionalKey(Schema.Array(Schema.NullOr(Schema.String))),
  said: Schema.String,
  keeps: Schema.optionalKey(Schema.String),
  text: Schema.String,
}).annotate({ identifier: "StructuredFinding" });

export type StructuredFinding = typeof StructuredFindingSchema.Type;

export const toSourceFinding = (
  finding: SourceFinding | StructuredFinding,
): SourceFinding => ({
  code: finding.code,
  severity: finding.severity,
  ...(finding.at !== undefined && finding.at.length > 0 ? { at: finding.at } : {}),
  ...("widths" in finding && finding.widths !== undefined
    ? { widths: finding.widths }
    : {}),
  ...(finding.samples !== undefined && finding.samples.length > 0
    ? { samples: finding.samples }
    : {}),
  values: finding.values,
  text: finding.text,
});

export const toStructuredFinding = (
  finding: SourceFinding | StructuredFinding,
): StructuredFinding =>
  "refuses" in finding
    ? finding
    : {
        ...finding,
        refuses: finding.severity === "error",
        said: finding.text,
      };

export const formatFindingText = (said: string, keeps?: string): string =>
  keeps !== undefined ? `${said} (refused so that ${keeps})` : said;

export const findingToJson = (
  finding: StructuredFinding | SourceFinding,
  options?: { readonly text?: boolean },
): {
  readonly code: string;
  readonly severity: "error" | "warning";
  readonly at?: string;
  readonly widths?: ReadonlyArray<number>;
  readonly samples?: ReadonlyArray<string | null>;
  readonly values?: Readonly<Record<string, unknown>>;
  readonly text?: string;
} => ({
  code: finding.code,
  severity: finding.severity,
  ...(finding.at !== undefined && finding.at.length > 0 ? { at: finding.at } : {}),
  ...("widths" in finding && finding.widths !== undefined
    ? { widths: [...finding.widths] }
    : {}),
  ...("samples" in finding &&
  finding.samples !== undefined &&
  finding.samples.length > 0
    ? { samples: [...finding.samples] }
    : {}),
  ...(finding.values !== undefined && Object.keys(finding.values).length > 0
    ? { values: finding.values }
    : {}),
  ...(options?.text ? { text: finding.text } : {}),
});

/** Single-quoted display helper for ids, names, and expressions in diagnostics. */
export const formatQuoted = (value: string): string => {
  if (value.includes("'") && !value.includes('"')) return JSON.stringify(value);
  const escaped = value
    .replaceAll("\\", "\\\\")
    .replaceAll("'", "\\'")
    .replaceAll("\n", "\\n")
    .replaceAll("\r", "\\r")
    .replaceAll("\t", "\\t");
  return `'${escaped}'`;
};

/** Prefix each sample template id onto a finding's diagnostic prose. */
export const formatSamplePrefix = (
  samples: ReadonlyArray<string | null> | undefined,
): string =>
  samples === undefined || samples.length === 0
    ? ""
    : samples.map((s) => `sample ${formatQuoted(s || "<unnamed>")}: `).join("");

/** Format an element reference from its tag and optional authored id (`<tag id=…>` or `<tag>`). */
export const elementAt = (tag: string, id = ""): string =>
  id.length > 0 ? `<${tag} id=${id}>` : `<${tag}>`;

/** Format an epoch-millisecond timestamp in the host's local timezone with offset. */
export const formatLocalIsoFromMs = (epochMs: number): string => {
  const moment = DateTime.makeUnsafe(epochMs);
  const minutesBehind = DateTime.toDateUtc(moment).getTimezoneOffset();
  return DateTime.formatIsoOffset(
    DateTime.setZoneOffset(moment, -minutesBehind * 60_000),
  );
};

/** Current wall-clock time formatted in the host's local timezone with offset. */
export const localNowIso: Effect.Effect<string> = Effect.map(
  Clock.currentTimeMillis,
  formatLocalIsoFromMs,
);

/** Error name of a failed or thrown value, for structured fault records. */
export const errorClassName = (error: unknown): string =>
  error instanceof Error ? error.name : "Error";

/** What failed, for a person or agent: the file and the system's reason, or the error with its cause. */
export const errorMessage = (error: unknown): string => {
  if (PlatformError.isPlatformError(error)) {
    const { reason } = error;
    const words = systemErrorMessage(error);
    return "pathOrDescriptor" in reason && Predicate.isString(reason.pathOrDescriptor)
      ? `${reason.pathOrDescriptor}: ${words}`
      : words;
  }
  if (!(error instanceof Error)) return String(error);
  const base =
    error.message.length > 0
      ? error.message
      : error instanceof AggregateError
        ? error.errors.map(errorMessage).filter(Boolean).join("; ") ||
          errorCode(error) ||
          error.name
        : errorCode(error) || error.name;
  const cause = error.cause === undefined ? "" : errorMessage(error.cause);
  return base.includes(cause) ? base : `${base}: ${cause}`;
};

export interface RefusalJson {
  readonly error: string;
  readonly findings: ReadonlyArray<Record<string, unknown>>;
  readonly usage?: string | undefined;
}

export class RecordCorruptError extends Schema.TaggedError<
  RecordCorruptError,
  { readonly brand: unique symbol }
>()("RecordCorruptError", {
  path: Schema.String,
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

export class RefusedError extends Schema.TaggedError<
  RefusedError,
  { readonly brand: unique symbol }
>()("RefusedError", {
  reason: Schema.String,
  findings: Schema.optional(
    Schema.Array(Schema.Union([StructuredFindingSchema, SourceFindingSchema])),
  ),
  exitCode: Schema.optional(Schema.Int),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.reason;
  }
}

export const asRefusal = (err: Error): RefusedError =>
  err instanceof RefusedError ? err : new RefusedError({ reason: errorMessage(err) });

/**
 * Quiet non-zero process exit for a command whose output already carried the
 * result (such as a check report or a package script's own status).
 */
export class ExitStatusError extends Schema.TaggedError<
  ExitStatusError,
  { readonly brand: unique symbol }
>()("ExitStatusError", {
  exitCode: Schema.Int,
}) {
  get [Runtime.errorExitCode](): number {
    return this.exitCode;
  }
  readonly [Runtime.errorReported] = false;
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
 * Determine whether this command's stderr goes somewhere its stdout doesn't:
 * checks `LEAF_STDERR_APART` first via Effect `Config`, falling back to `fstat`
 * `(dev, ino)` comparison of fd 1 and fd 2.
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
