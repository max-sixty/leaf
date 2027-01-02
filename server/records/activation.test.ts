import { writeData } from "../source/data";
import { FILE_BINDINGS_RECORD } from "../source/file-bindings";
import { FILE_BINDINGS_FILE } from "../storage/files";
import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem, Layer, Path } from "effect";
import { describe, expect, it } from "vitest";
import { FileLock } from "../platform/file-lock";
import { KERNEL_PROTOCOL, elementDeclaration } from "../source/registry";
import {
  RevisionCache,
  latestRevision,
  listRevisions,
  loadRevision,
} from "../source/revisions";
import {
  type HeldActivation,
  activateCheckedEvent,
  authoredDigest,
  authoredFiles,
  authoredRoots,
  sourceStamp,
  withActivatedPage,
} from "./activation";
import { parseEvents } from "./events";
import { checkSource } from "./source-checks";
import { buildThreads } from "./threads";
import { withPageTransaction } from "./transaction";

const TestLayer = FileLock.layer.pipe(
  Layer.provideMerge(RevisionCache.layer),
  Layer.provideMerge(BunServices.layer),
);

const runScoped = <A, E>(
  effect: Effect.Effect<
    A,
    E,
    | FileSystem.FileSystem
    | Path.Path
    | FileLock
    | RevisionCache
    | import("effect/Scope").Scope
  >,
) => Effect.runPromise(Effect.scoped(effect).pipe(Effect.provide(TestLayer)));

const makeTempPage = (html: string, packages: ReadonlyArray<string> = ["default"]) =>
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
        packages,
      }),
    );
    yield* fs.writeFileString(pathService.join(dir, "events.jsonl"), "");
    yield* fs.writeFileString(pathService.join(dir, "index.html"), html);
    return dir;
  });

const BASE_PLAN_PAGE = `<!doctype html>
<html lang="en">
<head><title>t</title></head>
<body>
<main>
<lf-group id="plan-questions" label="Open questions"><section id="plan">
  <h2>Plan</h2>
  <p>The cutoff lives in <code>jobs/backfill.py:88</code>.</p>
</section></lf-group>
</main>
</body>
</html>
`;

const FLOW_PLAN_PAGE = BASE_PLAN_PAGE.replace(
  "</section>",
  `  <lf-diagram id="flow"><pre>
graph LR
  A --> B
  </pre></lf-diagram>
</section>`,
);

describe("records/activation", () => {
  it("auto-activates index.html into r1, stays idempotent when unchanged, and activates r2 with replaced/invalidated/moved", async () => {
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

        // 3. Add a comment on the intro phrase, one from the question's heading into its
        // options, and a user pick on #pick.
        const [onIntro, onQuestion] = yield* withPageTransaction(pageDir, {}, (tx) =>
          Effect.gen(function* () {
            const { record: onIntro } = yield* tx.appendAdmitted({
              kind: "comment",
              author: "user",
              revision: 1,
              text: "Reword this",
              anchor: { element: "intro", quote: "Original intro words" },
            });
            const { record: onQuestion } = yield* tx.appendAdmitted({
              kind: "comment",
              author: "user",
              revision: 1,
              text: "Say why",
              anchor: { element: "qsec", quote: "Pick one A" },
            });
            yield* tx.appendAdmitted({
              kind: "action",
              author: "user",
              widget: "pick",
              verb: "choose",
              revision: 1,
              detail: { value: ["a"] },
            });
            return [onIntro, onQuestion] as const;
          }),
        );

        // 4. Edit index.html: rewrite intro and the heading, mark #a invalidated, drop #b.
        const htmlV2 = [
          "<!doctype html>",
          "<html>",
          "<head><title>Plan v2</title></head>",
          "<body>",
          '  <section id="intro"><p>Freshly revised opening statement.</p></section>',
          '  <lf-group id="qsec"><h2>Choose one</h2><lf-options id="pick"><lf-option id="a" label="A" invalidated>A</lf-option></lf-options></lf-group>',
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
        expect(r2.lastEvent.invalidated).toEqual(["a"]);
        expect(r2.lastEvent.replaced?.ids).toEqual(["b"]);
        expect(r2.lastEvent.moved).toEqual({
          [onIntro.id]: { element: "intro" },
          [onQuestion.id]: { element: "qsec" },
        });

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

  it("asks again in one save where the mark names a later answer, and never for a mark left on", async () => {
    await runScoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const html = (note: string, mark: string) =>
          `<!doctype html><html><head><title>Plan</title></head><body><p>${note}</p><lf-group id="qsec"><h2>When?</h2><lf-options id="when"${mark}><lf-option id="may" label="May">May</lf-option></lf-options></lf-group></body></html>`;
        const pageDir = yield* makeTempPage(html("Draft", ""));
        const save = (note: string, mark: string) =>
          Effect.gen(function* () {
            const source = pathService.join(pageDir, "index.html");
            yield* fs.writeFileString(source, html(note, mark));
            return yield* withActivatedPage(pageDir, ({ tx, activation }) =>
              Effect.succeed([activation.error, tx.events.at(-1)!.invalidated ?? []]),
            );
          });
        const answer = withActivatedPage(pageDir, ({ tx, activation }) =>
          tx
            .appendAdmitted({
              kind: "action",
              author: "user",
              widget: "when",
              verb: "choose",
              revision: activation.revision,
              detail: { value: [], words: ["Not sure yet"] },
            })
            .pipe(Effect.map(({ record }) => record.id)),
        );
        const asked = [null, ["when"]];
        const quiet = [null, []];

        for (const round of ["first", "second", "third"]) {
          const mark = ` invalidated="${yield* answer}"`;
          expect(yield* save(`${round} ask`, mark)).toEqual(asked);
          expect(yield* save(`${round} edit`, mark)).toEqual(quiet);
        }

        // A mark without a value, as pages already carry, counts as it's added.
        yield* answer;
        expect(yield* save("bare ask", " invalidated")).toEqual(asked);
        yield* answer;
        expect(yield* save("bare edit", " invalidated")).toEqual(quiet);
      }),
    );
  });

  // An open page takes a picture in place, but a script reads a data file only once, so
  // new bytes in one need a new document.
  it.each([
    {
      holds: "an inline module",
      head: '<script type="module">start();</script>',
      reloads: true,
    },
    {
      holds: "a script file",
      head: '<script src="page/app.js"></script>',
      reloads: true,
    },
    {
      holds: "only a data block",
      head: '<script type="application/json">{}</script>',
      reloads: false,
    },
  ])("reloads ($reloads) a page that holds $holds for new data", ({ head, reloads }) =>
    runScoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const pageDir = yield* makeTempPage(
          `<!doctype html><html><head><title>Rows</title>${head}</head><body><p>Rows.</p></body></html>`,
        );
        const authored = pathService.join(pageDir, "page");
        yield* fs.makeDirectory(authored);
        yield* fs.writeFileString(pathService.join(authored, "app.js"), "start();");
        const saved = Effect.fnUntraced(function* (file: string, text: string) {
          yield* fs.writeFileString(pathService.join(authored, file), text);
          return yield* withActivatedPage(pageDir, ({ activeReading }) =>
            Effect.succeed(activeReading!.reloadDigest),
          );
        });

        const svg = '<svg xmlns="http://www.w3.org/2000/svg"/>';
        const filled = yield* saved("rows.json", "[1]");
        expect(yield* saved("plan.svg", svg)).toBe(filled);
        expect((yield* saved("rows.json", "[1, 2]")) !== filled).toBe(reloads);
        const quoted = yield* saved("shown.ts", "let a = 1;");
        expect((yield* saved("shown.ts", "let a = 2;")) !== quoted).toBe(reloads);
      }),
    ),
  );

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

  it("caches revisions in RevisionCache, skips checkSource on matching held activation, and invalidates on dotfile or package edits", async () => {
    await runScoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const pageDir = yield* makeTempPage(
          '<!doctype html><html><head><title>Cached</title></head><body><section id="s1"><lf-tag id="t1"></lf-tag></section></body></html>',
        );
        // Project-relative local package selected by layer.json
        const pkgDir = pathService.join(pageDir, "local-pkg");
        yield* fs.makeDirectory(pathService.join(pkgDir, "widgets"), {
          recursive: true,
        });
        const makeRegistry = (desc: string) =>
          JSON.stringify({
            "lf-tag": {
              description: desc,
              content: "empty",
              attributes: {
                type: "object",
                properties: { id: { type: "string" } },
                additionalProperties: false,
              },
            },
          });
        yield* fs.writeFileString(
          pathService.join(pkgDir, "registry.json"),
          makeRegistry("First package description"),
        );
        yield* fs.writeFileString(
          pathService.join(pkgDir, "widgets", "lf-tag.js"),
          "export default {};\n",
        );
        yield* fs.writeFileString(
          pathService.join(pageDir, "layer.json"),
          JSON.stringify({
            format: `leaf-layer/${KERNEL_PROTOCOL}`,
            packages: ["default", "./local-pkg"],
          }),
        );

        // 1. Initial activation checks source and builds held snapshot.
        const first = yield* withActivatedPage(pageDir, ({ tx, held, checked }) =>
          Effect.succeed({
            held,
            wasChecked: checked !== null,
            events: tx.events,
          }),
        );
        expect(first.wasChecked).toBe(true);
        expect(first.held).not.toBeNull();
        expect(first.held!.activation.revision).toBe(1);

        // 2. Repeated call with matching `held` skips checkSource completely (`checked === null`),
        //    including after writing session/drafts files (`waiter.lock`, `drafts.json`).
        const stampBeforeSession = yield* sourceStamp(pageDir);
        yield* fs.writeFileString(pathService.join(pageDir, "waiter.lock"), "");
        yield* fs.writeFileString(pathService.join(pageDir, "drafts.json"), "{}");
        expect(yield* sourceStamp(pageDir)).toBe(stampBeforeSession);
        const hit = yield* withActivatedPage(
          pageDir,
          ({ checked, activation }) =>
            Effect.succeed({ wasChecked: checked !== null, activation }),
          { held: first.held! },
        );
        expect(hit.wasChecked).toBe(false);
        expect(hit.activation.created).toBe(false);

        // 3. RevisionCache returns the exact cached LoadedRevision across calls,
        //    including repeated appendAllAdmitted transactions.
        const loaded1 = yield* loadRevision(pageDir, 1, first.events);
        const loaded2 = yield* loadRevision(pageDir, 1, first.events);
        expect(loaded2).toBe(loaded1);

        yield* withPageTransaction(pageDir, {}, (tx) =>
          tx.appendAllAdmitted([
            {
              kind: "comment",
              author: "user",
              revision: 1,
              text: "Warm append using RevisionCache",
              anchor: { element: "s1" },
            },
          ]),
        );

        // 4. Adding a dotfile under page/ changes sourceStamp and invalidates held activation.
        const stampBeforeDot = yield* sourceStamp(pageDir);
        yield* fs.makeDirectory(pathService.join(pageDir, "page"), {
          recursive: true,
        });
        yield* fs.writeFileString(
          pathService.join(pageDir, "page", ".hidden"),
          "dotfile\n",
        );
        const stampAfterDot = yield* sourceStamp(pageDir);
        expect(stampAfterDot).not.toBe(stampBeforeDot);

        const afterDot = yield* withActivatedPage(
          pageDir,
          ({ checked }) => Effect.succeed({ wasChecked: checked !== null }),
          { held: first.held! },
        );
        expect(afterDot.wasChecked).toBe(true);

        // A stylesheet's link counts as it is made, turned to another file, broken,
        // removed, and put in place of the file it leads to.
        const at = (name: string) => pathService.join(pageDir, "page", name);
        yield* fs.writeFileString(at("v1.css"), "p { color: red }");
        yield* fs.writeFileString(at("v2.css"), "p { color: tan }");
        const linkTo = (target: string) =>
          fs
            .remove(at("active.css"), { force: true })
            .pipe(Effect.andThen(fs.symlink(target, at("active.css"))));
        const moved = pathService.join(pageDir, "moved.css");
        const stamps = [yield* sourceStamp(pageDir)];
        for (const change of [
          linkTo("v1.css"),
          linkTo("v2.css"),
          linkTo("gone.css"),
          fs.remove(at("active.css")),
          fs
            .rename(at("v1.css"), moved)
            .pipe(Effect.andThen(fs.symlink(moved, at("v1.css")))),
        ]) {
          yield* change;
          stamps.push(yield* sourceStamp(pageDir));
        }
        for (const [i, stamp] of stamps.slice(1).entries()) {
          expect(stamp).not.toBe(stamps[i]);
        }

        // 5. Editing a package file invalidates BOTH sourceStamp AND RevisionCache.
        const stampBeforePkg = yield* sourceStamp(pageDir);
        yield* fs.writeFileString(
          pathService.join(pkgDir, "registry.json"),
          makeRegistry("Updated package description with different byte size"),
        );
        const stampAfterPkg = yield* sourceStamp(pageDir);
        expect(stampAfterPkg).not.toBe(stampBeforePkg);

        const loadedAfterPkg = yield* loadRevision(pageDir, 1, first.events);
        expect(loadedAfterPkg).not.toBe(loaded1);
        expect(
          elementDeclaration(loadedAfterPkg.reading.registry, "lf-tag")?.description,
        ).toBe("Updated package description with different byte size");

        // 6. Adding a missing media file invalidates a held refusal and activates r1.
        const mediaName = "0123456789abcdef.png";
        const mediaPage = yield* makeTempPage(
          `<!doctype html><html><head><title>Media</title></head><body><section id="s1"><img src="/media/${mediaName}" alt="pic"></section></body></html>`,
        );
        const mediaRefused = yield* withActivatedPage(
          mediaPage,
          ({ activation, held, checked }) =>
            Effect.succeed({ activation, held, wasChecked: checked !== null }),
        );
        expect(mediaRefused.wasChecked).toBe(true);
        expect(mediaRefused.activation.revision).toBeNull();
        expect(mediaRefused.activation.error).toContain(`/media/${mediaName}`);
        expect(mediaRefused.held).not.toBeNull();

        // While missing media stays absent, held refusal avoids re-checking.
        const mediaStillRefused = yield* withActivatedPage(
          mediaPage,
          ({ activation, checked }) =>
            Effect.succeed({ activation, wasChecked: checked !== null }),
          { held: mediaRefused.held! },
        );
        expect(mediaStillRefused.wasChecked).toBe(false);
        expect(mediaStillRefused.activation.error).toContain(`/media/${mediaName}`);

        // Once media/<hex>.png arrives, sourceStamp moves and the page activates r1.
        yield* fs.makeDirectory(pathService.join(mediaPage, "media"), {
          recursive: true,
        });
        yield* fs.writeFile(
          pathService.join(mediaPage, "media", mediaName),
          new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
        );
        const mediaActivated = yield* withActivatedPage(
          mediaPage,
          ({ activation, checked }) =>
            Effect.succeed({ activation, wasChecked: checked !== null }),
          { held: mediaRefused.held! },
        );
        expect(mediaActivated.wasChecked).toBe(true);
        expect(mediaActivated.activation.error).toBeNull();
        expect(mediaActivated.activation.revision).toBe(1);

        // 7. Unwritable revisions/ produces clean OS wording, does NOT return a held
        //    snapshot, and activates once writable again.
        const roPage = yield* makeTempPage(
          '<!doctype html><html><head><title>RO</title></head><body><section id="s1"><p>Hi</p></section></body></html>',
        );
        const revsDir = pathService.join(roPage, "revisions");
        yield* fs.makeDirectory(revsDir, { recursive: true });
        yield* fs.chmod(revsDir, 0o555);
        let roHeld: HeldActivation | null;
        try {
          const roRes = yield* withActivatedPage(roPage, ({ activation, held }) =>
            Effect.succeed({ activation, held }),
          );
          expect(roRes.activation.error).toContain("Permission denied");
          expect(roRes.activation.error).not.toContain(".leaf-");
          expect(roRes.held).toBeNull();
          roHeld = roRes.held;
        } finally {
          yield* fs.chmod(revsDir, 0o755);
        }
        const roRetry = yield* withActivatedPage(
          roPage,
          ({ activation, held }) => Effect.succeed({ activation, held }),
          { held: roHeld ?? undefined },
        );
        expect(roRetry.activation.error).toBeNull();
        expect(roRetry.activation.revision).toBe(1);
        expect(roRetry.held).not.toBeNull();
      }).pipe(Effect.provide(RevisionCache.layer)),
    );
  });

  it("composes one vocabulary for the pages that name the same packages, and one for each that names its own folder", async () => {
    await runScoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const registryOf = Effect.fnUntraced(function* (
          packages: ReadonlyArray<string>,
          tag?: string,
        ) {
          const pageDir = yield* makeTempPage(
            '<!doctype html><html><head><title>Page</title></head><body><section id="s1"><p>Words.</p></section></body></html>',
          );
          yield* fs.writeFileString(
            pathService.join(pageDir, "layer.json"),
            JSON.stringify({ format: `leaf-layer/${KERNEL_PROTOCOL}`, packages }),
          );
          if (tag !== undefined) {
            const widgets = pathService.join(pageDir, "local-pkg", "widgets");
            yield* fs.makeDirectory(widgets, { recursive: true });
            yield* fs.writeFileString(
              pathService.join(widgets, `${tag}.js`),
              "export default {};\n",
            );
            yield* fs.writeFileString(
              pathService.join(pageDir, "local-pkg", "registry.json"),
              JSON.stringify({
                [tag]: {
                  description: "A mark",
                  content: "empty",
                  attributes: { type: "object", properties: { id: {} } },
                },
              }),
            );
          }
          const events = yield* withActivatedPage(pageDir, ({ tx }) =>
            Effect.succeed(tx.events),
          );
          return (yield* loadRevision(pageDir, 1, events)).reading.registry;
        });

        const named = yield* registryOf(["diff"]);
        expect(yield* registryOf(["diff"])).toBe(named);
        expect(yield* registryOf(["table"])).not.toBe(named);

        const one = yield* registryOf(["./local-pkg"], "lf-one");
        const two = yield* registryOf(["./local-pkg"], "lf-two");
        expect(elementDeclaration(one, "lf-two")).toBeUndefined();
        expect(elementDeclaration(two, "lf-two")?.description).toBe("A mark");
      }),
    );
  });

  it("checks again when a source a sample waits on arrives, and not when its value is replaced", async () => {
    const comment = {
      kind: "comment",
      text: "This row",
      anchor: { element: "log", item: "1", source: "feed" },
    };
    const html = `<!doctype html><html><head><title>Feed</title></head><body>
<script type="application/json" id="feed-events">${JSON.stringify([comment])}</script>
<template data-sample id="live" data-sample-events="feed-events"><lf-text-document id="log" source="feed"></lf-text-document></template>
</body></html>`;
    await runScoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const store = (pageDir: string, text: string) =>
          writeData(pageDir, {
            feed: { contract: "text-document", run: text, updated: "", value: text },
          });
        // Each way a source arrives: stored, stored torn, or bound to a file.
        const arrivals = {
          stored: (pageDir: string) => store(pageDir, "first"),
          torn: (pageDir: string) =>
            fs.writeFileString(pathService.join(pageDir, "data", "feed.json"), "{"),
          bound: (pageDir: string) =>
            FILE_BINDINGS_RECORD.write(pathService.join(pageDir, FILE_BINDINGS_FILE), {
              bindings: { feed: { path: "feed.log", text: true } },
            }),
        };
        for (const [arrival, arrive] of Object.entries(arrivals)) {
          const pageDir = yield* makeTempPage(html);
          const read = (held?: HeldActivation | null) =>
            withActivatedPage(
              pageDir,
              (ctx) =>
                Effect.succeed({
                  error: ctx.activation.error,
                  held: ctx.held,
                  wasChecked: ctx.checked !== null,
                }),
              { held: held ?? undefined },
            );
          yield* fs.makeDirectory(pathService.join(pageDir, "data"));

          const waiting = yield* read();
          expect(waiting.error, arrival).toContain("feed");

          yield* arrive(pageDir);
          const supplied = yield* read(waiting.held);
          expect(supplied, arrival).toMatchObject({ error: null, wasChecked: true });

          if (arrival === "bound") continue;
          yield* store(pageDir, "second, longer");
          expect(yield* read(supplied.held), arrival).toMatchObject({
            error: null,
            wasChecked: false,
          });
        }
      }),
    );
  });

  it("does not let later log events veto source readings or repair an invalid save", async () => {
    await runScoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const pageDir = yield* makeTempPage(FLOW_PLAN_PAGE, ["default", "diagram"]);
        const indexPath = pathService.join(pageDir, "index.html");

        const read = (held?: HeldActivation | null) =>
          withActivatedPage(
            pageDir,
            ({ tx, activation, held: nextHeld, checked }) =>
              Effect.succeed({
                events: tx.events,
                activation,
                held: nextHeld,
                wasChecked: checked !== null,
              }),
            { held: held ?? undefined },
          );

        const live1 = yield* read();
        expect(live1.activation).toEqual({ revision: 1, error: null, created: true });
        const live = yield* read(live1.held);
        expect(live.activation).toEqual({ revision: 1, error: null, created: false });

        // Appending a comment leaves the held activation in force without re-checking.
        yield* withPageTransaction(pageDir, {}, (tx) =>
          tx.appendAdmitted({
            kind: "comment",
            id: "c1",
            author: "user",
            revision: 1,
            anchor: { element: "flow" },
            text: "is this still the flow?",
          }),
        );
        const afterComment = yield* read(live.held);
        expect(afterComment.wasChecked).toBe(false);
        expect(afterComment.activation).toEqual(live.activation);

        // Removing a thread's target activates immediately and detaches the thread
        // while preserving the original anchor on the logged root.
        yield* fs.writeFileString(indexPath, BASE_PLAN_PAGE);
        const removed = yield* read(afterComment.held);
        expect(removed.activation).toEqual({ revision: 2, error: null, created: true });
        const { htmlRelPath } = yield* loadRevision(pageDir, 2, removed.events);
        expect(yield* fs.readFileString(pathService.join(pageDir, htmlRelPath))).toBe(
          BASE_PLAN_PAGE,
        );
        const threads = buildThreads(removed.events, { within: new Map() });
        expect(threads.get("c1")?.anchor).toBeNull();
        expect(threads.get("c1")?.root.anchor).toEqual({ element: "flow" });

        yield* withPageTransaction(pageDir, {}, (tx) =>
          tx.appendAdmitted({ kind: "resolve", author: "user", thread: "c1" }),
        );
        const released = yield* read(removed.held);
        expect(released.activation).toEqual({
          revision: 2,
          error: null,
          created: false,
        });

        // A stale tab on r1 may anchor a new thread on the dropped #flow id; neither
        // a cold activation nor checkSource lets that event veto r2.
        yield* withPageTransaction(pageDir, {}, (tx) =>
          tx.appendAdmitted({
            kind: "comment",
            id: "c2",
            author: "user",
            revision: 1,
            anchor: { element: "flow" },
            text: "one more on the flow",
          }),
        );
        const settled = yield* read().pipe(Effect.provide(RevisionCache.layer));
        expect(settled.activation).toEqual({
          revision: 2,
          error: null,
          created: false,
        });
        const checked = yield* checkSource(pageDir, settled.events);
        expect(checked.errors).toEqual([]);

        // Events cannot repair an invalid save either; appending leaves the held refusal in force.
        yield* fs.writeFileString(indexPath, BASE_PLAN_PAGE.replace("</section>", ""));
        const refused = yield* read(settled.held);
        expect(refused.activation.revision).toBe(2);
        expect(refused.activation.created).toBe(false);
        expect(refused.activation.error).toBeTruthy();

        yield* withPageTransaction(pageDir, {}, (tx) =>
          tx.appendAdmitted({ kind: "resolve", author: "user", thread: "c2" }),
        );
        const stillRefused = yield* read(refused.held);
        expect(stillRefused.wasChecked).toBe(false);
        expect(stillRefused.activation).toEqual(refused.activation);

        yield* fs.writeFileString(
          indexPath,
          BASE_PLAN_PAGE.replace("<title>t</title>", "<title>repaired</title>"),
        );
        const repaired = yield* read(stillRefused.held);
        expect(repaired.activation).toEqual({
          revision: 3,
          error: null,
          created: true,
        });
      }),
    );
  });

  it("stamps a held page's source once", async () => {
    await runScoped(
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const pageDir = yield* makeTempPage(BASE_PLAN_PAGE);
        const { held } = yield* withActivatedPage(pageDir, Effect.succeed);
        const reads: Array<string> = [];
        yield* withActivatedPage(pageDir, () => Effect.void, { held: held! }).pipe(
          Effect.provideService(
            FileSystem.FileSystem,
            FileSystem.make({
              ...fs,
              readFile: (target) => {
                reads.push(pathService.basename(target));
                return fs.readFile(target);
              },
            }),
          ),
        );
        expect(reads.filter((name) => name === "layer.json")).toHaveLength(1);
      }),
    );
  });
});
