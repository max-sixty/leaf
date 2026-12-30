/**
 * Opt-in local Effect `Tracer` recording ended sampled spans as Chrome Trace
 * Event JSON (`{ "traceEvents": [...] }`, which Perfetto opens) flushed when
 * its `Scope` closes.
 *
 * Strictly inactive by default: when `LEAF_TRACE_FILE` is unset or empty,
 * `OptInTracerLayer` unwraps to `Layer.empty`, leaving `Tracer.nativeTracer`
 * in place so `HttpEffect.toHandled` keeps its single-frame untraced fast path
 * and allocates zero per-request HTTP spans.
 */
import { Cause, Effect, Exit, FileSystem, Layer, Option, Path, Tracer } from "effect";
import { UrlParams } from "effect/http";
import { readEnv } from "../platform/util";

export const TRACE_FILE_ENV = "LEAF_TRACE_FILE";

/**
 * Convert ended sampled `NativeSpan`s to Chrome Trace Event `ph: "X"` entries.
 * Perfetto drops any complete slice that partly overlaps another on the same
 * `tid`, so each span shares its parent's lane only while it nests cleanly
 * inside it, and otherwise takes an empty lane.
 */
const formatTraceEvents = (spans: ReadonlyArray<Tracer.NativeSpan>) => {
  const ended = spans
    .flatMap((span) =>
      span.sampled && span.status._tag === "Ended" ? [{ span, ...span.status }] : [],
    )
    .sort((a, b) =>
      a.startTime < b.startTime ? -1 : a.startTime > b.startTime ? 1 : 0,
    );

  const origin = ended[0]?.startTime ?? 0n;
  const pid = process.pid;
  const lanes: Array<Array<{ readonly spanId: string; readonly endTime: bigint }>> = [];

  return ended.map(({ span, startTime, endTime, exit }) => {
    const end = endTime > startTime ? endTime : startTime;
    const parentSpanId = Option.getOrUndefined(span.parent)?.spanId;

    for (const open of lanes) {
      while (open.length > 0 && open.at(-1)!.endTime <= startTime) open.pop();
    }
    let lane = lanes.findIndex((open) => {
      const top = open.at(-1);
      return top !== undefined && top.spanId === parentSpanId && end <= top.endTime;
    });
    if (lane === -1) lane = lanes.findIndex((open) => open.length === 0);
    if (lane === -1) lane = lanes.push([]) - 1;
    lanes[lane]!.push({ spanId: span.spanId, endTime: end });

    const route = span.attributes.get("http.route");
    const name = typeof route === "string" ? `${span.name} ${route}` : span.name;
    const status = Exit.isSuccess(exit)
      ? "ok"
      : Cause.hasInterruptsOnly(exit.cause)
        ? "interrupted"
        : "error";
    const error =
      status === "error" && Exit.isFailure(exit)
        ? (Cause.prettyErrors(exit.cause)[0]?.message ?? Cause.pretty(exit.cause))
        : undefined;
    const attributes =
      span.attributes.size > 0 ? Object.fromEntries(span.attributes) : undefined;
    const events =
      span.events.length > 0
        ? span.events.map(([eventName, ts, attrs]) => ({
            name: eventName,
            ts: ts > origin ? Number(ts - origin) / 1000 : 0,
            ...(Object.keys(attrs).length > 0 ? { attributes: attrs } : {}),
          }))
        : undefined;

    return {
      name,
      cat: span.kind,
      ph: "X" as const,
      ts: Number(startTime - origin) / 1000,
      dur: Number(end - startTime) / 1000,
      pid,
      tid: lane + 1,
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

/** Record spans under this layer and write Chrome Trace Event JSON to `filePath` on scope exit. */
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
          fs.makeDirectory(pathService.dirname(filePath), { recursive: true }).pipe(
            Effect.andThen(
              Effect.suspend(() =>
                fs.writeFileString(
                  filePath,
                  `${JSON.stringify(
                    { traceEvents: formatTraceEvents(spans) },
                    (_key, value: unknown) =>
                      typeof value === "bigint" ? value.toString() : value,
                  )}\n`,
                ),
              ),
            ),
            Effect.catch((err) =>
              Effect.logWarning(`Failed to write trace file ${filePath}`, err),
            ),
          ),
        );

        return Tracer.make({
          span: (options) => {
            const span = new Tracer.NativeSpan(options);
            spans.push(span);
            return span;
          },
        });
      }),
    ),
    // A page's URL carries the host access key in `?t=`.
    Layer.effect(
      UrlParams.CurrentRedactedNames,
      Effect.map(UrlParams.CurrentRedactedNames, (names) => [...names, "t"]),
    ),
  );

/** `fileTracerLayer` for `LEAF_TRACE_FILE`, or `Layer.empty` when unset. */
export const OptInTracerLayer: Layer.Layer<
  never,
  never,
  FileSystem.FileSystem | Path.Path
> = Layer.unwrap(
  Effect.map(readEnv(TRACE_FILE_ENV), (file) =>
    file === undefined ? Layer.empty : fileTracerLayer(file),
  ),
);
