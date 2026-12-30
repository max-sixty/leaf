import { Effect, Stream } from "effect";
import { Tar } from "effect/encoding";

/** The files of a TAR stream, in order. */
export const readTar = (
  body: ReadableStream<Uint8Array>,
): Promise<Array<{ name: string; data: Uint8Array }>> =>
  Stream.fromReadableStream({ evaluate: () => body, onError: (cause) => cause }).pipe(
    Stream.pipeThroughChannel(Tar.decode()),
    Stream.mapEffect(({ header, body }) =>
      Effect.map(Stream.mkUint8Array(body), (data) => ({ name: header.path, data })),
    ),
    Stream.runCollect,
    Effect.runPromise,
  );
