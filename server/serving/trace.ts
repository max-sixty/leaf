/**
 * What `GET /api/trace` answers with: the rows of the page's private trace that the
 * page's own views read, oldest first, each with only the fields its schema names
 * (`ServedTraceResponse`). Every other type of row stays on the machine, as
 * `../storage/page-storage.md` says.
 */
import { Effect, Option, Schema } from "effect";
import { readObservations } from "../records/observations";
import { ServedTraceRow } from "./served-state";

const decodeRow = Schema.decodeUnknownOption(ServedTraceRow);

export const readTrace = Effect.fn("trace.read")(function* (pageDir: string) {
  const rows = yield* readObservations(pageDir, {
    types: ["on_screen", "activity", "server_exit"],
  }).pipe(
    // Leaf alone writes the trace, each row with its time.
    Effect.catchTag("InvalidObservationTimeError", Effect.die),
  );
  return rows.flatMap((row) => Option.toArray(decodeRow(row)));
});
