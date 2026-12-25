/**
 * Atomic revision commit, durability, fault-recovery, and concurrency contracts
 * (retired `tests/model/test_revision_commit.py` + log placement from
 * `tests/model/test_revision_delivery.py`).
 */
import { BunServices } from "@effect/platform-bun";
import {
  Bytes,
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  FileSystem,
  Layer,
  Path,
  PlatformError,
} from "effect";
import { Base64 } from "effect/encoding";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { LiveAgentsLayer } from "../agents/live-layer";
import { Thread } from "../agents/thread";
import {
  StaticExportBrowser,
  StaticExportBrowserError,
  cmdExport,
} from "../pages/exporting";
import { cmdInit } from "../pages/vendoring";
import * as fsOps from "../platform/fs-ops";
import { makeLivePageSource } from "../serving/page-source";
import { ServingRuntime } from "../serving/runtime";
import {
  RevisionCache,
  latestRevision,
  listRevisions,
  readRevisionArtifact,
} from "../source/revisions";
import * as revisions from "../source/revisions";
import * as urls from "../source/urls";
import { EVENTS_FILE, REVISIONS_DIR, canonicalPath } from "../storage/files";
import { sha256Hex } from "../storage/state-home";
import { activateSource } from "./activation";
import { type EventRecord, readEvents } from "./events";
import * as sourceChecks from "./source-checks";
import { cmdStamp } from "./stamping";
import { buildThreads } from "./threads";
import { withPageTransaction } from "./transaction";

const PAGE =
  '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Commit</title></head>' +
  '<body><main class="layout-column"><h1 id="title">Commit</h1>' +
  '<section id="plan"><h2>Plan</h2><p>Ship dark.</p></section></main></body></html>';
const ORIGINAL = PAGE.replace(
  "<h2>Plan</h2>",
  '<h2>Plan</h2><p id="alpha">Alpha</p><p id="gamma">Gamma</p>',
);
const REVISED = ORIGINAL.replace(
  '<p id="alpha">Alpha</p><p id="gamma">Gamma</p>',
  '<p id="alpha">Beta</p>',
);

class Stopped {
  readonly _tag = "Stopped";
}

const enospc = (method: string, target: string | number) =>
  PlatformError.systemError({
    _tag: "Unknown",
    module: "FileSystem",
    method,
    pathOrDescriptor: target,
    cause: Object.assign(new Error("No space left on device"), {
      code: "ENOSPC",
      errno: -28,
    }),
  });

const NoBrowser = Layer.succeed(StaticExportBrowser, {
  renderStaticDocument: () =>
    Effect.fail(
      new StaticExportBrowserError({ kind: "no-browser", message: "no browser" }),
    ),
});

let runtimeLayer: Layer.Layer<ServingRuntime>;
beforeAll(async () => {
  const rt = await Effect.runPromise(
    Effect.scoped(
      ServingRuntime.pipe(
        Effect.provide(ServingRuntime.layer.pipe(Layer.provide(BunServices.layer))),
      ),
    ),
  );
  runtimeLayer = Layer.succeed(ServingRuntime, rt);
});

const makeLayer = (
  fsWrap?: Layer.Layer<FileSystem.FileSystem, never, FileSystem.FileSystem>,
) =>
  Layer.mergeAll(Layer.fresh(LiveAgentsLayer), NoBrowser, runtimeLayer).pipe(
    Layer.provideMerge(
      fsWrap ? fsWrap.pipe(Layer.provideMerge(BunServices.layer)) : BunServices.layer,
    ),
  );
type Env = Layer.Success<ReturnType<typeof makeLayer>>;
const run = <A, E>(eff: Effect.Effect<A, E, Env | import("effect/Scope").Scope>) =>
  Effect.runPromise(Effect.scoped(eff).pipe(Effect.provide(makeLayer())));

const dec = new TextDecoder();
const enc = new TextEncoder();
const expectBytes = (a: Uint8Array, b: Uint8Array) =>
  expect(Bytes.Equivalence(a, b)).toBe(true);

const initPage = (html = ORIGINAL) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const temp = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-commit-" });
    const pageDir = path.join(temp, "page");
    yield* cmdInit(pageDir, { selected: [] });
    yield* fs.writeFileString(path.join(pageDir, "index.html"), html);
    return { fs, path, temp, pageDir: yield* canonicalPath(pageDir) };
  });

const initCommented = Effect.gen(function* () {
  const ctx = yield* initPage(ORIGINAL);
  yield* cmdStamp(ctx.pageDir, "v1");
  const thread = yield* Thread;
  const t1 = yield* thread.cmdComment(ctx.pageDir, "Keep this", { quote: "Alpha" });
  const t2 = yield* thread.cmdComment(ctx.pageDir, "Keep this", { quote: "Gamma" });
  return { ...ctx, threads: [t1.id, t2.id] as const };
});

const addComment = (dir: string, text: string, extra?: Record<string, unknown>) =>
  withPageTransaction(dir, {}, (tx) =>
    tx.appendAdmitted({ kind: "comment", author: "user", revision: 1, text, ...extra }),
  ).pipe(Effect.map((r) => r.record));

const movedOf = (events: ReadonlyArray<EventRecord>) =>
  Object.assign({}, ...events.flatMap((e) => (e.moved ? [e.moved] : []))) as Record<
    string,
    unknown
  >;
const anchorsOf = (events: ReadonlyArray<EventRecord>) =>
  Object.fromEntries(
    [...buildThreads(events, new Map()).entries()].map(([id, t]) => [id, t.anchor]),
  );

describe("server/records/revision-commit", () => {
  const modes: ReadonlyArray<
    readonly [
      string,
      ReadonlyArray<string>,
      boolean,
      (d: string, t: readonly [string, string]) => Effect.Effect<void, unknown, Env>,
    ]
  > = [
    ["activation", ["activation"], false, (d) => activateSource(d).pipe(Effect.asVoid)],
    ["stamp", ["version"], false, (d) => cmdStamp(d, "Revised").pipe(Effect.asVoid)],
    [
      "reply",
      ["reply", "resolve"],
      true,
      (d, t) =>
        Effect.flatMap(Thread, (th) =>
          th.postReply(
            d,
            { parent: t[0] },
            { text: "Reworded.", quote: "Beta", resolve: true },
          ),
        ).pipe(Effect.asVoid),
    ],
  ];

  it.each(modes)(
    "revision goes live whole wherever stopped on fsync (%s)",
    (_name, kinds, isReply, bring) =>
      run(
        Effect.gen(function* () {
          const { fs, path, pageDir, threads } = yield* initCommented;
          const before = yield* readEvents(pageDir);
          const revDir = path.join(pageDir, REVISIONS_DIR);
          const storedBefore = new Set(yield* fs.readDirectory(revDir));
          yield* fs.writeFileString(path.join(pageDir, "index.html"), REVISED);

          const origDirs = fsOps.fsyncDirectories;
          const origAppend = fsOps.appendFdAtomic;
          const origFsyncFd = fsOps.fsyncFd;

          let stops = 0;
          while (latestRevision(yield* readEvents(pageDir)) === 1) {
            stops += 1;
            let rem = stops;
            const tick = Effect.sync(() => {
              if (--rem === 0) throw new Stopped();
            });
            const dirSpy = vi
              .spyOn(fsOps, "fsyncDirectories")
              .mockImplementation((d) => origDirs(d).pipe(Effect.andThen(tick)));
            const appSpy = vi
              .spyOn(fsOps, "appendFdAtomic")
              .mockImplementation((fd, bytes, off, sync) =>
                origAppend(fd, bytes, off, (tfd) =>
                  (sync ?? origFsyncFd)(tfd).pipe(Effect.andThen(tick)),
                ),
              );
            const faultyFs = Layer.effect(
              FileSystem.FileSystem,
              Effect.map(FileSystem.FileSystem, (base) =>
                FileSystem.make({
                  ...base,
                  open: (p, o) =>
                    Effect.map(
                      base.open(p, o),
                      (f) =>
                        Object.create(f, {
                          sync: { value: f.sync.pipe(Effect.andThen(tick)) },
                        }) as FileSystem.File,
                    ),
                }),
              ),
            );
            let exit: Exit.Exit<void, unknown>;
            try {
              exit = yield* Effect.exit(
                bring(pageDir, threads).pipe(Effect.provide(makeLayer(faultyFs))),
              );
            } finally {
              dirSpy.mockRestore();
              appSpy.mockRestore();
            }
            expect(Exit.isFailure(exit)).toBe(true);
            if (Exit.isFailure(exit))
              expect(Cause.squash(exit.cause)).toBeInstanceOf(Stopped);

            const afterStop = yield* readEvents(pageDir);
            if (latestRevision(afterStop) === 1) {
              expect(afterStop).toEqual(before);
              expect(dec.decode((yield* readRevisionArtifact(pageDir, 1)).html)).toBe(
                ORIGINAL,
              );
              for (const f of yield* fs.readDirectory(revDir)) {
                if (!storedBefore.has(f)) yield* fs.remove(path.join(revDir, f));
              }
            }
          }

          expect(stops).toBeGreaterThanOrEqual(4);
          const events = yield* readEvents(pageDir);
          expect(events.slice(before.length).map((e) => e.kind)).toEqual(kinds);
          expect(dec.decode((yield* readRevisionArtifact(pageDir, 2)).html)).toBe(
            REVISED,
          );
          expect(
            (yield* activateSource(pageDir).pipe(
              Effect.provide(Layer.fresh(RevisionCache.layer)),
            )).created,
          ).toBe(false);

          const moved = movedOf(events);
          const placed = anchorsOf(events);
          expect(moved[threads[1]]).toBeNull();
          expect(placed[threads[1]]).toBeNull();
          if (isReply) {
            expect(threads[0] in moved).toBe(false);
            expect(placed[threads[0]]?.quote).toBe("Beta");
          } else {
            expect(moved[threads[0]]).toEqual({ element: "alpha" });
            expect(placed[threads[0]]).toEqual({ element: "alpha" });
          }
        }),
      ),
  );

  it.each(["store_artifact", "append"] as const)(
    "ENOSPC during %s leaves r1 live, rolls back partial append, allows commenting, and recovers",
    (fails) =>
      run(
        Effect.gen(function* () {
          const { fs, path, pageDir } = yield* initPage(ORIGINAL);
          expect((yield* activateSource(pageDir)).created).toBe(true);
          yield* fs.writeFileString(path.join(pageDir, "index.html"), REVISED);

          const eventsPath = path.join(pageDir, EVENTS_FILE);
          const logBefore = yield* fs.readFile(eventsPath);
          const origAppend = fsOps.appendFdAtomic;
          const spy =
            fails === "store_artifact"
              ? vi
                  .spyOn(revisions, "storeArtifact")
                  .mockImplementation(() => Effect.fail(enospc("write", pageDir)))
              : vi
                  .spyOn(fsOps, "appendFdAtomic")
                  .mockImplementation((fd, bytes, off) =>
                    origAppend(
                      fd,
                      bytes.subarray(0, Math.max(1, bytes.byteLength >> 1)),
                      off,
                      () => Effect.fail(enospc("pwrite", fd)),
                    ),
                  );
          try {
            const source = yield* makeLivePageSource(pageDir);
            expect((yield* source.stateFor(undefined)).active?.revision).toBe(1);
            expect((yield* activateSource(pageDir)).error).toContain(
              "No space left on device",
            );
          } finally {
            spy.mockRestore();
          }
          expectBytes(yield* fs.readFile(eventsPath), logBefore);

          yield* addComment(pageDir, "Still here?", {
            anchor: { element: "alpha", quote: "Alpha" },
          });
          expect((yield* activateSource(pageDir)).created).toBe(true);
          expect(dec.decode((yield* readRevisionArtifact(pageDir, 2)).html)).toBe(
            REVISED,
          );
        }),
      ),
  );

  it("shares revision across MIME-type drift, keeps deleted media in r1, and omits/undoes moved threads on export", () =>
    run(
      Effect.gen(function* () {
        // 1. MIME-type drift shares r1.
        const { fs, path, pageDir: mimeDir } = yield* initPage(ORIGINAL);
        yield* fs.makeDirectory(path.join(mimeDir, "page"), { recursive: true });
        yield* fs.writeFileString(path.join(mimeDir, "page", "rows.yaml"), "a: 1\n");
        expect((yield* activateSource(mimeDir)).created).toBe(true);
        const origType = urls.resourceType;
        const typeSpy = vi
          .spyOn(urls, "resourceType")
          .mockImplementation((p) =>
            p.endsWith(".yaml") ? "text/other" : origType(p),
          );
        try {
          expect(
            (yield* activateSource(mimeDir).pipe(
              Effect.provide(Layer.fresh(RevisionCache.layer)),
            )).created,
          ).toBe(false);
          expect(listRevisions(yield* readEvents(mimeDir))).toEqual([1]);
        } finally {
          typeSpy.mockRestore();
        }

        // 2. Deleted media survives in r1.
        const svg = enc.encode('<svg xmlns="http://www.w3.org/2000/svg"/>');
        const name = `${sha256Hex(svg).slice(0, urls.MEDIA_DIGEST)}.svg`;
        const { pageDir: mediaDir } = yield* initPage(
          ORIGINAL.replace("</main>", `<img alt="Mark" src="/media/${name}"></main>`),
        );
        yield* fs.makeDirectory(path.join(mediaDir, "media"), { recursive: true });
        yield* fs.writeFile(path.join(mediaDir, "media", name), svg);
        expect((yield* activateSource(mediaDir)).created).toBe(true);
        yield* fs.writeFileString(path.join(mediaDir, "index.html"), ORIGINAL);
        yield* fs.remove(path.join(mediaDir, "media", name));
        expect((yield* activateSource(mediaDir)).created).toBe(true);
        expectBytes(
          (yield* readRevisionArtifact(mediaDir, 1)).resources.get(`/media/${name}`)!
            .data,
          svg,
        );

        // 3. Moved thread is omitted from export and can be undone.
        const { temp, pageDir, threads } = yield* initCommented;
        const userComment = yield* addComment(pageDir, "Why Alpha?", {
          anchor: { element: "alpha", quote: "Alpha" },
        });
        yield* fs.writeFileString(path.join(pageDir, "index.html"), REVISED);
        expect((yield* activateSource(pageDir)).created).toBe(true);
        const out = path.join(temp, "exported.html");
        yield* cmdExport(pageDir, out, { draft: true, runtime: true });
        const raw = yield* fs.readFileString(out);
        const b64 = Base64.decode(
          /<script type="application\/gzip" data-lf-export>([^<]+)<\/script>/.exec(
            raw,
          )![1]!,
        );
        const bundle =
          b64._tag === "Success"
            ? dec.decode(Bun.gunzipSync(b64.success as Uint8Array<ArrayBuffer>))
            : "";
        for (const text of [raw, bundle]) {
          expect(text).not.toContain("Why Alpha?");
          expect(text).not.toContain(userComment.id);
        }

        yield* withPageTransaction(pageDir, {}, (tx) =>
          tx.appendAdmitted({ kind: "undo", author: "user", undoes: userComment.id }),
        );
        expect(anchorsOf(yield* readEvents(pageDir))).toEqual({
          [threads[0]]: { element: "alpha" },
          [threads[1]]: null,
        });
      }),
    ));

  it.each(["tab", "reply"] as const)(
    "user comments land without waiting while a slow checkSource runs (%s)",
    (mode) =>
      run(
        Effect.gen(function* () {
          const { fs, path, pageDir } = yield* initPage(ORIGINAL);
          expect((yield* activateSource(pageDir)).created).toBe(true);
          const q = yield* addComment(pageDir, "Why?");
          yield* fs.writeFileString(path.join(pageDir, "index.html"), REVISED);

          const checking = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();
          const origCheck = sourceChecks.checkSource;
          let held = false;
          const spy = vi
            .spyOn(sourceChecks, "checkSource")
            .mockImplementation((d, evs) =>
              Effect.gen(function* () {
                if (!held) {
                  held = true;
                  yield* Deferred.succeed(checking, undefined);
                  yield* Deferred.await(release);
                }
                return yield* origCheck(d, evs);
              }),
            );
          const fiber = yield* (
            mode === "tab"
              ? makeLivePageSource(pageDir).pipe(
                  Effect.flatMap((s) => s.stateFor(undefined)),
                )
              : Effect.flatMap(Thread, (t) =>
                  t.postReply(pageDir, { parent: q.id }, { text: "Reworded." }),
                )
          ).pipe(Effect.forkChild);

          try {
            yield* Deferred.await(checking);
            expect((yield* addComment(pageDir, "Hello")).seq).toBe(3);
          } finally {
            yield* Deferred.succeed(release, undefined);
          }
          yield* Fiber.join(fiber);
          spy.mockRestore();
          expect(dec.decode((yield* readRevisionArtifact(pageDir, 2)).html)).toBe(
            REVISED,
          );
        }),
      ),
  );

  it.each(["activate", "reply"] as const)(
    "overtaken pre-lock check re-checks under lock without duplicating revision (%s)",
    (mode) =>
      run(
        Effect.gen(function* () {
          const { fs, path, pageDir, threads } = yield* initCommented;
          yield* fs.writeFileString(path.join(pageDir, "index.html"), REVISED);

          const origCheck = sourceChecks.checkSource;
          let overtaken = false;
          const spy = vi
            .spyOn(sourceChecks, "checkSource")
            .mockImplementation((d, evs) =>
              Effect.gen(function* () {
                const res = yield* origCheck(d, evs);
                if (!overtaken) {
                  overtaken = true;
                  spy.mockRestore();
                  expect(
                    (yield* activateSource(pageDir).pipe(
                      Effect.provide(makeLayer()),
                      Effect.orDie,
                    )).created,
                  ).toBe(true);
                }
                return res;
              }),
            );
          try {
            if (mode === "activate") yield* activateSource(pageDir);
            else
              yield* (yield* Thread).postReply(
                pageDir,
                { parent: threads[0] },
                { text: "Reworded.", quote: "Beta", resolve: true },
              );
          } finally {
            spy.mockRestore();
          }
          const events = yield* readEvents(pageDir);
          expect(listRevisions(events)).toEqual([1, 2]);
          expect(
            events.filter((e) => e.activation !== undefined).map((e) => e.kind),
          ).toEqual(["version", "activation"]);
        }),
      ),
  );

  it("reply-brought moves serve as thread anchors without leaking into msgs, and activation seq matches bundle event", () =>
    run(
      Effect.gen(function* () {
        const { fs, path, pageDir, threads } = yield* initCommented;
        yield* fs.writeFileString(path.join(pageDir, "index.html"), REVISED);

        const thread = yield* Thread;
        yield* thread.postReply(
          pageDir,
          { parent: threads[0] },
          { text: "Reworded.", quote: "Beta", resolve: true },
        );
        expect((yield* readEvents(pageDir)).at(-2)!.moved?.[threads[1]]).toBeNull();

        const state = yield* (yield* makeLivePageSource(pageDir)).stateFor(undefined);
        const served = Object.fromEntries(
          Object.values(state.browser!.views)[0]!.thread.threads.map((t) => [t.id, t]),
        );
        expect(served[threads[1]]!.anchor).toBeNull();
        expect(
          Object.values(served)
            .flatMap((t) => t.msgs)
            .some((m) => "moved" in m),
        ).toBe(false);

        const { pageDir: placeDir } = yield* initPage(PAGE);
        const indexPath = path.join(placeDir, "index.html");
        let words = "Ship dark.";
        const save = (next: string) =>
          Effect.gen(function* () {
            yield* fs.writeFileString(
              indexPath,
              (yield* fs.readFileString(indexPath)).replace(words, next),
            );
            words = next;
          });
        const placeOf = (rev: number) =>
          Effect.map(readEvents(placeDir), (evs) => {
            const found = evs.filter(
              (e) => e.activation !== undefined && e.revision === rev,
            );
            expect(found).toHaveLength(1);
            return found[0]!.seq;
          });

        const r1 = (yield* activateSource(placeDir)).revision!;
        yield* save("Ship dark, behind a flag.");
        const r2 = (yield* activateSource(placeDir)).revision!;
        const asked = yield* addComment(placeDir, "Which flag?", {
          revision: r1,
          anchor: { element: "plan" },
        });
        expect(yield* placeOf(r2)).toBeLessThan(asked.seq);
        yield* save("Ship dark, behind rollout.");
        expect(
          yield* placeOf((yield* activateSource(placeDir)).revision!),
        ).toBeGreaterThan(asked.seq);
        yield* save("Ship dark, off by default.");
        const rep = yield* thread.postReply(
          placeDir,
          { responds: asked.id },
          { text: "Off by default.", done: true },
        );
        expect(yield* placeOf(rep.revision!)).toBe(rep.seq);
      }),
    ));
});
