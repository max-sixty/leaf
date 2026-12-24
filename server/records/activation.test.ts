import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem, Layer, Path } from "effect";
import { describe, expect, it } from "vitest";
import { FileLock } from "../platform/file-lock";
import { KERNEL_PROTOCOL } from "../source/registry";
import { latestRevision, listRevisions, loadRevision } from "../source/revisions";
import {
  activateCheckedEvent,
  authoredDigest,
  authoredFiles,
  authoredRoots,
  withActivatedPage,
} from "./activation";
import { parseEvents } from "./events";
import { checkSource } from "./source-checks";
import { withPageTransaction } from "./transaction";

const TestLayer = FileLock.layer.pipe(Layer.provideMerge(BunServices.layer));

const runScoped = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    FileSystem.FileSystem | Path.Path | FileLock | import("effect/Scope").Scope
  >,
) => Effect.runPromise(Effect.scoped(effect).pipe(Effect.provide(TestLayer)));

const makeTempPage = (html: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const dir = yield* fs.realPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "leaf-activation-" }),
    );
    yield* fs.writeFileString(
      pathService.join(dir, "layer.json"),
      JSON.stringify({
        format: `leaf-layer/${KERNEL_PROTOCOL}`,
        packages: ["default"],
      }),
    );
    yield* fs.writeFileString(pathService.join(dir, "events.jsonl"), "");
    yield* fs.writeFileString(pathService.join(dir, "index.html"), html);
    return dir;
  });

describe("records/activation", () => {
  it("auto-activates index.html into r1, stays idempotent when unchanged, and activates r2 with replaced/restated/moved", async () => {
    await runScoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const htmlV1 = [
          "<!doctype html>",
          "<html>",
          "<head><title>Plan v1</title></head>",
          "<body>",
          '  <section id="intro"><p>Original intro words for discussion.</p></section>',
          '  <lf-group id="qsec"><h2>Pick one</h2><lf-options id="pick"><lf-option id="a" label="A">A</lf-option><lf-option id="b" label="B">B</lf-option></lf-options></lf-group>',
          "</body>",
          "</html>",
        ].join("\n");

        const pageDir = yield* makeTempPage(htmlV1);

        // 1. First read auto-activates r1.
        const r1 = yield* withActivatedPage(
          pageDir,
          ({ tx, activation, activeReading }) =>
            Effect.succeed({
              activation,
              eventCount: tx.events.length,
              revs: listRevisions(tx.events),
              hasActiveReading: activeReading !== null,
              title: activeReading?.reading.document.title,
            }),
        );
        expect(r1.activation).toEqual({
          revision: 1,
          error: null,
          created: true,
        });
        expect(r1.eventCount).toBe(1);
        expect(r1.revs).toEqual([1]);
        expect(r1.hasActiveReading).toBe(true);
        expect(r1.title).toBe("Plan v1");

        // 2. Second read on unchanged source does NOT create r2 and reuses activeReading.
        const r1Again = yield* withActivatedPage(
          pageDir,
          ({ tx, activation, activeReading }) =>
            Effect.succeed({
              activation,
              eventCount: tx.events.length,
              revision: activeReading?.revision,
            }),
        );
        expect(r1Again.activation).toEqual({
          revision: 1,
          error: null,
          created: false,
        });
        expect(r1Again.eventCount).toBe(1);
        expect(r1Again.revision).toBe(1);

        // 3. Add a comment anchored to the intro phrase and a user pick on #pick.
        yield* withPageTransaction(pageDir, {}, (tx) =>
          Effect.gen(function* () {
            yield* tx.appendAdmitted({
              kind: "comment",
              author: "user",
              revision: 1,
              text: "Reword this",
              anchor: { element: "intro", quote: "Original intro words" },
            });
            yield* tx.appendAdmitted({
              kind: "action",
              author: "user",
              widget: "pick",
              verb: "choose",
              revision: 1,
              answered: true,
              detail: { value: ["a"] },
            });
          }),
        );

        // 4. Edit index.html: rewrite intro, mark #a restated, drop #b.
        const htmlV2 = [
          "<!doctype html>",
          "<html>",
          "<head><title>Plan v2</title></head>",
          "<body>",
          '  <section id="intro"><p>Freshly revised opening statement.</p></section>',
          '  <lf-group id="qsec"><h2>Pick one</h2><lf-options id="pick"><lf-option id="a" label="A" restated>A</lf-option></lf-options></lf-group>',
          "</body>",
          "</html>",
        ].join("\n");
        yield* fs.writeFileString(pathService.join(pageDir, "index.html"), htmlV2);

        const r2 = yield* withActivatedPage(
          pageDir,
          ({ tx, activation, activeReading }) =>
            Effect.gen(function* () {
              const loaded = yield* loadRevision(pageDir, 2, tx.events);
              return {
                activation,
                activeTitle: activeReading?.reading.document.title,
                loadedTitle: loaded.reading.document.title,
                lastEvent: tx.events.at(-1)!,
              };
            }),
        );
        expect(r2.activation).toEqual({
          revision: 2,
          error: null,
          created: true,
        });
        expect(r2.activeTitle).toBe("Plan v2");
        expect(r2.loadedTitle).toBe("Plan v2");
        expect(r2.lastEvent.kind).toBe("activation");
        expect(r2.lastEvent.revision).toBe(2);
        expect(r2.lastEvent.restated).toEqual(["a"]);
        expect(r2.lastEvent.replaced?.ids).toEqual(["b"]);
        expect(Object.values(r2.lastEvent.moved ?? {})).toEqual([{ element: "intro" }]);

        // 5. Invalid edit keeps r2 live and populates activation.error.
        yield* fs.writeFileString(
          pathService.join(pageDir, "index.html"),
          "<!doctype html><html><head><title>Bad</title></head><body><lf-nonexistent id='x'></lf-nonexistent></body></html>",
        );
        const bad = yield* withActivatedPage(
          pageDir,
          ({ tx, activation, activeReading }) =>
            Effect.succeed({
              activation,
              latest: latestRevision(tx.events),
              activeReading,
            }),
        );
        expect(bad.activation.revision).toBe(2);
        expect(bad.activation.created).toBe(false);
        expect(bad.activation.error).toContain("unknown widget");
        expect(bad.latest).toBe(2);
        expect(bad.activeReading).toBeNull();
      }),
    );
  });

  it("activates a new revision atomically with a version event via activateCheckedEvent and computes authoredDigest", async () => {
    await runScoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const pageDir = yield* makeTempPage(
          '<!doctype html><html><head><title>S1</title></head><body><section id="s1"><p>One</p></section></body></html>',
        );
        yield* fs.makeDirectory(pathService.join(pageDir, "page"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          pathService.join(pageDir, "page", "style.css"),
          "section { margin: 0; }\n",
        );
        yield* fs.writeFileString(
          pathService.join(pageDir, "page", ".hidden"),
          "kept in digest\n",
        );
        // Symlinked directory under page/ must not be descended into (avoids loops/escapes).
        const externalDir = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-ext-",
        });
        yield* fs.writeFileString(
          pathService.join(externalDir, "secret.txt"),
          "outside\n",
        );
        yield* fs.symlink(externalDir, pathService.join(pageDir, "page", "linked-dir"));

        const { source: src, companions: comp } = authoredRoots(pageDir, pathService);
        const files = yield* authoredFiles(src, comp);
        expect(files.has("page/style.css")).toBe(true);
        expect(files.has("page/.hidden")).toBe(true);
        expect(files.has("page/linked-dir/secret.txt")).toBe(false);
        const dig = authoredDigest(files);
        const stamped = yield* withPageTransaction(pageDir, {}, (tx) =>
          Effect.gen(function* () {
            const checked = yield* checkSource(pageDir, tx.events);
            return yield* activateCheckedEvent(tx, checked, {
              kind: "version",
              author: "agent",
              version: 1,
              text: "First release",
            });
          }),
        );

        expect(dig).toMatch(/^[a-f0-9]{64}$/);
        expect(stamped.kind).toBe("version");
        expect(stamped.revision).toBe(1);
        expect(stamped.activation).toMatch(/^r1-[a-f0-9]{16}$/);

        const rawBytes = yield* fs.readFile(pathService.join(pageDir, "events.jsonl"));
        const rawEvents = parseEvents(rawBytes);
        expect(rawEvents).toHaveLength(1);
        expect(rawEvents[0]?.kind).toBe("version");
      }),
    );
  });
});
