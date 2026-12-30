/**
 * Opt-in local Effect `Tracer` recording ended sampled spans as Chrome Trace
 * Event JSON (`{ "traceEvents": [...] }`) flushed when its `Scope` closes.
 *
 * Strictly inactive by default: when `LEAF_TRACE_FILE` is unset or empty,
 * `OptInTracerLayer` unwraps to `Layer.empty`, leaving `Tracer.nativeTracer`
 * in place so `HttpEffect.toHandled` keeps its single-frame untraced fast path
 * and allocates zero per-request HTTP spans.
 */
import {
  Cause,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Option,
  Path,
  Tracer,
} from "effect";
import { UrlParams } from "effect/http";
import { readEnv } from "../platform/util";

export const TRACE_FILE_ENV = "LEAF_TRACE_FILE";

export interface TraceEvent {
  readonly name: string;
  readonly cat: Tracer.SpanKind;
  readonly ph: "X";
  readonly ts: number;
  readonly dur: number;
  readonly pid: number;
  readonly tid: number;
  readonly args: {
    readonly traceId: string;
    readonly spanId: string;
    readonly parentSpanId?: string;
    readonly status: "ok" | "error" | "interrupted";
    readonly error?: string;
    readonly attributes?: Readonly<Record<string, unknown>>;
    readonly events?: ReadonlyArray<{
      readonly name: string;
      readonly ts: number;
      readonly attributes?: Readonly<Record<string, unknown>>;
    }>;
  };
}

class RecordingSpan extends Tracer.NativeSpan {
  readonly #onEnd: (span: Tracer.NativeSpan) => void;

  constructor(
    options: ConstructorParameters<typeof Tracer.NativeSpan>[0],
    onEnd: (span: Tracer.NativeSpan) => void,
  ) {
    super(options);
    this.#onEnd = onEnd;
  }

  override end(endTime: bigint, exit: Exit.Exit<unknown, unknown>): void {
    if (this.status._tag === "Ended") return;
    super.end(endTime, exit);
    if (this.sampled) this.#onEnd(this);
  }
}

const toJsonValue = (value: unknown, seen = new Set<unknown>()): unknown => {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Error) return value.message;
  if (typeof value === "object") {
    if (seen.has(value)) return "[Circular]";
    seen.add(value);
    try {
      if (Array.isArray(value)) {
        return value.map((item) => toJsonValue(item, seen));
      }
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value)) {
        if (v !== undefined) out[k] = toJsonValue(v, seen);
      }
      return out;
    } finally {
      seen.delete(value);
    }
  }
  return String(value);
};

const toJsonRecord = (
  entries: Iterable<readonly [string, unknown]>,
): Record<string, unknown> | undefined => {
  let out: Record<string, unknown> | undefined;
  for (const [key, value] of entries) {
    if (value === undefined) continue;
    (out ??= {})[key] = toJsonValue(value);
  }
  return out;
};

const offsetMicros = (nanos: bigint, origin: bigint): number =>
  nanos > origin ? Number(nanos - origin) / 1000 : 0;

const durationMicros = (startTime: bigint, endTime: bigint): number =>
  endTime > startTime ? Number(endTime - startTime) / 1000 : 0;

/**
 * Convert ended `NativeSpan`s to Chrome Trace Event `ph: "X"` entries, packing
 * overlapping `traceId`s into minimal non-overlapping `tid` lanes so parallel
 * HTTP requests render cleanly in Perfetto / Chrome DevTools while every span
 * of a single trace shares one `tid`.
 */
const formatTraceEvents = (
  spans: ReadonlyArray<Tracer.NativeSpan>,
): Array<TraceEvent> => {
  const ended: Array<{
    readonly span: Tracer.NativeSpan;
    readonly startTime: bigint;
    readonly endTime: bigint;
    readonly exit: Exit.Exit<unknown, unknown>;
  }> = [];
  const bounds = new Map<string, { min: bigint; max: bigint }>();

  for (const span of spans) {
    if (span.status._tag !== "Ended") continue;
    const { startTime, endTime, exit } = span.status;
    ended.push({ span, startTime, endTime, exit });
    const existing = bounds.get(span.traceId);
    if (existing === undefined) {
      bounds.set(span.traceId, { min: startTime, max: endTime });
    } else {
      if (startTime < existing.min) existing.min = startTime;
      if (endTime > existing.max) existing.max = endTime;
    }
  }

  const traceLane = new Map<string, number>();
  const laneEnds: Array<bigint> = [];
  const orderedTraces = [...bounds.entries()].sort((a, b) =>
    a[1].min < b[1].min ? -1 : a[1].min > b[1].min ? 1 : a[1].max < b[1].max ? -1 : 1,
  );
  for (const [traceId, { min, max }] of orderedTraces) {
    let lane = laneEnds.findIndex((end) => end <= min);
    if (lane === -1) {
      lane = laneEnds.length;
      laneEnds.push(max);
    } else {
      laneEnds[lane] = max;
    }
    traceLane.set(traceId, lane + 1);
  }

  ended.sort((a, b) =>
    a.startTime < b.startTime
      ? -1
      : a.startTime > b.startTime
        ? 1
        : a.endTime > b.endTime
          ? -1
          : a.endTime < b.endTime
            ? 1
            : 0,
  );

  const pid = process.pid;
  const originNanos = ended[0]?.startTime ?? 0n;
  return ended.map(({ span, startTime, endTime, exit }) => {
    const parentSpanId = Option.isSome(span.parent)
      ? span.parent.value.spanId
      : undefined;
    let status: "ok" | "error" | "interrupted";
    let error: string | undefined;
    if (Exit.isSuccess(exit)) {
      status = "ok";
    } else if (Cause.hasInterruptsOnly(exit.cause)) {
      status = "interrupted";
    } else {
      status = "error";
      error =
        Cause.prettyErrors(exit.cause)[0]?.message ?? Cause.pretty(exit.cause);
    }
    const attributes = toJsonRecord(span.attributes);
    const events =
      span.events.length > 0
        ? span.events.map(([name, ts, attrs]) => {
            const eventAttrs = toJsonRecord(Object.entries(attrs));
            return {
              name,
              ts: offsetMicros(ts, originNanos),
              ...(eventAttrs !== undefined ? { attributes: eventAttrs } : {}),
            };
          })
        : undefined;

    return {
      name: span.name,
      cat: span.kind,
      ph: "X",
      ts: offsetMicros(startTime, originNanos),
      dur: durationMicros(startTime, endTime),
      pid,
      tid: traceLane.get(span.traceId) ?? 1,
      args: {
        traceId: span.traceId,
        spanId: span.spanId,
        ...(parentSpanId !== undefined ? { parentSpanId } : {}),
        status,
        ...(error !== undefined ? { error } : {}),
        ...(attributes !== undefined ? { attributes } : {}),
        ...(events !== undefined ? { events } : {}),
      },
    };
  });
};

const redactHostKeyParamLayer: Layer.Layer<never> = Layer.effect(
  UrlParams.CurrentRedactedNames,
  Effect.map(UrlParams.CurrentRedactedNames, (names) =>
    names.includes("t") ? names : [...names, "t"],
  ),
);

/**
 * Install a scoped Effect `Tracer` that collects ended sampled spans and writes
 * them as Chrome Trace Event JSON to `filePath` when the layer's `Scope` closes.
 */
export const fileTracerLayer = (
  filePath: string,
): Layer.Layer<never, never, FileSystem.FileSystem | Path.Path> =>
  Layer.merge(
    Layer.effect(
      Tracer.Tracer,
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const spans: Array<Tracer.NativeSpan> = [];

        yield* Effect.addFinalizer(() =>
          Effect.gen(function* () {
            const dir = pathService.dirname(filePath);
            if (dir.length > 0) {
              yield* fs.makeDirectory(dir, { recursive: true });
            }
            const payload = `${JSON.stringify({ traceEvents: formatTraceEvents(spans) })}\n`;
            yield* fs.writeFileString(filePath, payload);
          }).pipe(
            Effect.catch((err) =>
              Effect.logWarning(`Failed to write trace file ${filePath}`, err),
            ),
          ),
        );

        return Tracer.make({
          span: (options) =>
            new RecordingSpan(options, (span) => {
              spans.push(span);
            }),
        });
      }),
    ),
    redactHostKeyParamLayer,
  );

/**
 * Opt-in `Tracer` layer activated only when `LEAF_TRACE_FILE` is set to a
 * non-empty path; unwraps to `Layer.empty` otherwise.
 */
export const OptInTracerLayer: Layer.Layer<
  never,
  never,
  FileSystem.FileSystem | Path.Path
> = Layer.unwrap(
  Effect.map(readEnv(TRACE_FILE_ENV), (file) =>
    file === undefined ? Layer.empty : fileTracerLayer(file),
  ),
);
