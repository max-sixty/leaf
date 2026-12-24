/**
 * On-disk Leaf page store for the Gate 0C vertical slice.
 *
 * Manages `index.html`, `layer.json` (at the kernel protocol), and append-only
 * `events.jsonl` with durable fsync appends, attempt idempotency, monotonic
 * `seq`, and `FileSystem.watch` change notifications.
 */
import {
  ByteSize,
  Context,
  DateTime,
  Effect,
  FileSystem,
  Layer,
  Path,
  Random,
  Semaphore,
  Stream,
} from "effect";
import {
  attemptPayloadKey,
  parseEventLines,
  projectState,
  serializeEventLine,
} from "./folds.ts";
import {
  AttemptConflictError,
  CLOSED_PARSE_OPTIONS,
  IncompatibleProtocolError,
  InvalidEventError,
  KERNEL_PROTOCOL,
  LAYER_FORMAT,
  PageNotInitializedError,
  PageStorageError,
  decodeLayerRecordEffect,
  decodePostCommentEffect,
  encodeLayerRecordSync,
  type CommentEvent,
  type PostCommentRequest,
  type SliceState,
  type StoredCommentEvent,
} from "./schema.ts";

export const DEFAULT_SLICE_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Leaf Gate 0C Vertical Slice</title>
</head>
<body>
  <main id="doc">
    <h1 id="title">Leaf Effect v4 Vertical Slice</h1>
    <p id="intro">Authored markup starts state; the append-only log changes it.</p>
  </main>
</body>
</html>
`;

const INDEX_FILE = "index.html";
const LAYER_FILE = "layer.json";
const EVENTS_FILE = "events.jsonl";
const WATCHED_FILES = new Set([INDEX_FILE, LAYER_FILE, EVENTS_FILE]);

const storageError =
  (operation: string) =>
  (error: { readonly message: string }): PageStorageError =>
    new PageStorageError({ operation, message: error.message });

export class PageConfig extends Context.Service<
  PageConfig,
  { readonly pageDir: string }
>()("leaf/server/slice/PageConfig") {
  static readonly layer = (pageDir: string): Layer.Layer<PageConfig> =>
    Layer.succeed(PageConfig, { pageDir });
}

export interface AdmittedCommentResult {
  readonly event: CommentEvent;
  readonly appended: boolean;
  readonly state: SliceState;
}

export interface InitializePageOptions {
  readonly html?: string;
  readonly packages?: ReadonlyArray<string>;
}

export class PageStore extends Context.Service<
  PageStore,
  {
    readonly pageDir: string;
    readonly initialize: (
      options?: InitializePageOptions,
    ) => Effect.Effect<void, PageStorageError>;
    readonly readHtml: Effect.Effect<
      string,
      PageNotInitializedError | PageStorageError
    >;
    readonly readEvents: Effect.Effect<
      ReadonlyArray<CommentEvent>,
      PageNotInitializedError | IncompatibleProtocolError | PageStorageError
    >;
    readonly readState: Effect.Effect<
      SliceState,
      PageNotInitializedError | IncompatibleProtocolError | PageStorageError
    >;
    readonly admitComment: (
      request: PostCommentRequest,
    ) => Effect.Effect<
      AdmittedCommentResult,
      | AttemptConflictError
      | InvalidEventError
      | PageNotInitializedError
      | IncompatibleProtocolError
      | PageStorageError
    >;
    readonly watchChanges: (
      options?: FileSystem.WatchOptions,
    ) => Stream.Stream<FileSystem.WatchEvent, PageStorageError>;
  }
>()("leaf/server/slice/PageStore") {
  static readonly layer = Layer.effect(
    PageStore,
    Effect.gen(function* () {
      const { pageDir } = yield* PageConfig;
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const writeGate = Semaphore.makeUnsafe(1);

      const indexPath = path.join(pageDir, INDEX_FILE);
      const layerPath = path.join(pageDir, LAYER_FILE);
      const eventsPath = path.join(pageDir, EVENTS_FILE);

      const verifyLayerProtocol = Effect.fn("PageStore.verifyLayerProtocol")(
        function* () {
          const exists = yield* fs
            .exists(layerPath)
            .pipe(Effect.mapError(storageError("exists(layer.json)")));
          if (!exists) {
            return yield* new PageNotInitializedError({
              pageDir,
              message: `page is missing ${LAYER_FILE}`,
            });
          }
          const raw = yield* fs
            .readFileString(layerPath)
            .pipe(Effect.mapError(storageError("read(layer.json)")));
          const record = yield* decodeLayerRecordEffect(raw, CLOSED_PARSE_OPTIONS).pipe(
            Effect.mapError(
              (error) =>
                new IncompatibleProtocolError({
                  expected: KERNEL_PROTOCOL,
                  actual: "invalid",
                  message: `invalid ${LAYER_FILE}: ${error.message}`,
                }),
            ),
          );
          if (record.format !== LAYER_FORMAT) {
            return yield* new IncompatibleProtocolError({
              expected: KERNEL_PROTOCOL,
              actual: record.format,
              message: `expected ${LAYER_FORMAT}, found ${record.format}`,
            });
          }
          return record;
        },
      );

      const readEventsUnlocked = Effect.fn("PageStore.readEventsUnlocked")(
        function* () {
          const hasEvents = yield* fs
            .exists(eventsPath)
            .pipe(Effect.mapError(storageError("exists(events.jsonl)")));
          if (!hasEvents) {
            return yield* new PageNotInitializedError({
              pageDir,
              message: `page is not initialized (missing ${EVENTS_FILE})`,
            });
          }
          yield* verifyLayerProtocol();
          const raw = yield* fs
            .readFileString(eventsPath)
            .pipe(Effect.mapError(storageError("read(events.jsonl)")));
          return parseEventLines(raw);
        },
      );

      const mintEventId = Effect.fn("PageStore.mintEventId")(function* (
        taken: ReadonlySet<string>,
      ) {
        while (true) {
          const value = yield* Random.nextIntBetween(0, 0x1_0000_0000);
          const candidate = value.toString(16).padStart(8, "0");
          if (!taken.has(candidate)) {
            return candidate;
          }
        }
      });

      const appendLineDurably = Effect.fn("PageStore.appendLineDurably")(function* (
        line: string,
      ) {
        return yield* Effect.scoped(
          Effect.gen(function* () {
            const file = yield* fs
              .open(eventsPath, { flag: "r+" })
              .pipe(Effect.mapError(storageError("open(events.jsonl)")));
            const stat = yield* file.stat.pipe(
              Effect.mapError(storageError("stat(events.jsonl)")),
            );
            const size = ByteSize.toBigInt(stat.size);

            let prefix = "";
            let existingLines = 0;
            if (size > 0n) {
              const rawBytes = yield* fs
                .readFile(eventsPath)
                .pipe(Effect.mapError(storageError("read(events.jsonl)")));
              for (let i = 0; i < rawBytes.length; i++) {
                if (rawBytes[i] === 0x0a) {
                  existingLines += 1;
                }
              }
              if (rawBytes[rawBytes.length - 1] !== 0x0a) {
                prefix = "\n";
                existingLines += 1;
              }
            }

            yield* file
              .seek(size, "start")
              .pipe(Effect.mapError(storageError("seek(events.jsonl)")));
            const payload = new TextEncoder().encode(`${prefix}${line}\n`);
            yield* file
              .writeAll(payload)
              .pipe(Effect.mapError(storageError("write(events.jsonl)")));
            yield* file.sync.pipe(Effect.mapError(storageError("fsync(events.jsonl)")));
            return existingLines + 1;
          }),
        );
      });

      const initialize = Effect.fn("PageStore.initialize")(function* (
        options?: InitializePageOptions,
      ) {
        yield* fs
          .makeDirectory(pageDir, { recursive: true })
          .pipe(Effect.mapError(storageError("mkdir(pageDir)")));

        const hasIndex = yield* fs
          .exists(indexPath)
          .pipe(Effect.mapError(storageError("exists(index.html)")));
        if (!hasIndex || options?.html !== undefined) {
          yield* fs
            .writeFileString(indexPath, options?.html ?? DEFAULT_SLICE_HTML)
            .pipe(Effect.mapError(storageError("write(index.html)")));
        }

        const layerBytes = encodeLayerRecordSync({
          format: LAYER_FORMAT,
          packages: options?.packages ? [...options.packages] : [],
        });
        yield* fs
          .writeFileString(layerPath, `${layerBytes}\n`)
          .pipe(Effect.mapError(storageError("write(layer.json)")));

        // Write `events.jsonl` last: its presence marks the directory initialized
        // (`src/leaf/log/event_log.py:initialized`). Never truncate an existing log.
        const hasEvents = yield* fs
          .exists(eventsPath)
          .pipe(Effect.mapError(storageError("exists(events.jsonl)")));
        if (!hasEvents) {
          yield* fs
            .writeFileString(eventsPath, "")
            .pipe(Effect.mapError(storageError("write(events.jsonl)")));
        }
      });

      const readHtml = Effect.gen(function* () {
        const exists = yield* fs
          .exists(indexPath)
          .pipe(Effect.mapError(storageError("exists(index.html)")));
        if (!exists) {
          return yield* new PageNotInitializedError({
            pageDir,
            message: `page is missing ${INDEX_FILE}`,
          });
        }
        return yield* fs
          .readFileString(indexPath)
          .pipe(Effect.mapError(storageError("read(index.html)")));
      }).pipe(Effect.withSpan("PageStore.readHtml"));

      const readEvents = readEventsUnlocked().pipe(
        Effect.withSpan("PageStore.readEvents"),
      );

      const readState = Effect.map(readEvents, (events) => projectState(events)).pipe(
        Effect.withSpan("PageStore.readState"),
      );

      const admitComment = Effect.fn("PageStore.admitComment")(function* (
        rawRequest: PostCommentRequest,
      ) {
        const request = yield* decodePostCommentEffect(
          rawRequest,
          CLOSED_PARSE_OPTIONS,
        ).pipe(
          Effect.mapError((error) => new InvalidEventError({ message: error.message })),
        );

        return yield* writeGate.withPermit(
          Effect.gen(function* () {
            const events = yield* readEventsUnlocked();

            if (request.attempt !== undefined) {
              const incomingKey = attemptPayloadKey(request);
              for (const existing of events) {
                if (existing.attempt !== request.attempt) {
                  continue;
                }
                if (attemptPayloadKey(existing) !== incomingKey) {
                  return yield* new AttemptConflictError({
                    attempt: request.attempt,
                    message: `attempt ${request.attempt} was already used for a different comment`,
                  });
                }
                return {
                  event: existing,
                  appended: false,
                  state: projectState(events),
                };
              }
            }

            const takenIds = new Set(events.map((event) => event.id));
            const id = yield* mintEventId(takenIds);
            const now = yield* DateTime.now;
            const stored: StoredCommentEvent = {
              id,
              ts: DateTime.formatIso(now),
              author: "user",
              kind: "comment",
              attention: true,
              revision: request.revision,
              text: request.text,
              ...(request.anchor !== undefined ? { anchor: request.anchor } : {}),
              ...(request.attempt !== undefined ? { attempt: request.attempt } : {}),
            };

            const seq = yield* appendLineDurably(serializeEventLine(stored));
            const admitted: CommentEvent = { ...stored, seq };
            const nextEvents = [...events, admitted];
            return {
              event: admitted,
              appended: true,
              state: projectState(nextEvents),
            };
          }),
        );
      });

      // On macOS under Bun, `fs.watch(dir)` uses kqueue on the directory vnode and
      // does not fire on in-place appends to an existing child file. Watch
      // `events.jsonl` directly for immediate append notifications alongside the
      // directory watch for creates/renames (`layer.json`, `index.html`).
      const watchChanges = (
        options?: FileSystem.WatchOptions,
      ): Stream.Stream<FileSystem.WatchEvent, PageStorageError> => {
        const eventsWatch = fs.watch(eventsPath, options);
        const dirWatch = fs.watch(pageDir).pipe(
          Stream.filter((event) => {
            const base = path.basename(event.path);
            return WATCHED_FILES.has(base);
          }),
        );
        return Stream.merge(eventsWatch, dirWatch).pipe(
          Stream.mapError(storageError("watch(pageDir)")),
        );
      };

      return PageStore.of({
        pageDir,
        initialize,
        readHtml,
        readEvents,
        readState,
        admitComment,
        watchChanges,
      });
    }),
  );

  static readonly layerFor = (
    pageDir: string,
  ): Layer.Layer<PageStore, never, FileSystem.FileSystem | Path.Path> =>
    PageStore.layer.pipe(Layer.provide(PageConfig.layer(pageDir)));
}
