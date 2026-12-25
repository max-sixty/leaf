/**
 * Pictures: media names a file by its bytes, and the reply and text doors refuse a
 * picture the page directory lacks (`server/serving/media.ts`,
 * `server/records/source-checks.ts`, `server/agents/thread.ts`).
 */
import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { ConfigProvider, Effect, FileSystem, Layer, Path } from "effect";
import { LiveAgentsLayer } from "../agents/live-layer";
import { Thread } from "../agents/thread";
import { cmdInit } from "../pages/vendoring";
import { RefusedError } from "../platform/refusals";
import { readEvents } from "../records/events";
import { checkSource } from "../records/source-checks";
import { cmdStamp } from "../records/stamping";
import { canonicalPath } from "../storage/files";
import { sha256Hex } from "../storage/state-home";
import { cmdMedia } from "./media";
import { startPageServer } from "./page-server";
import { ServingRuntime } from "./runtime";
import { HandoverRunner, WakeNotifier } from "./services";

const PAGE = `<!doctype html>
<html lang="en">
<head>
<title>t</title>
</head>
<body>
<main>
<lf-group id="plan-questions" label="Open questions"><section id="plan">
  <h2>Plan</h2>
  <p>The cutoff lives in <a href="https://example.test/jobs/backfill.py#L88"><code>jobs/backfill.py:88</code></a>.</p>
</section></lf-group>
</main>
</body>
</html>
`;

const NoopWakeLayer = Layer.succeed(WakeNotifier, {
  wakePage: () => Effect.void,
  wakeInterrupted: () => Effect.void,
  wakeRetryAt: () => Effect.succeed(null),
  nameAdmittedThread: () => Effect.void,
  titleUntitledThreads: () => Effect.succeed(false),
});

const UnreadHandoverLayer = Layer.succeed(HandoverRunner, {
  runRenderPass: () =>
    Effect.succeed({
      outcome: "unread",
      dataVersion: null,
      findings: [],
      visuals: {},
      findingCodes: [],
    }),
});

const makeLayer = (stateHome: string) => {
  const base = LiveAgentsLayer.pipe(
    Layer.provideMerge(
      ConfigProvider.layer(
        ConfigProvider.fromEnvRecord({
          XDG_STATE_HOME: stateHome,
          CLAUDE_CODE_SESSION_ID: "media-test-session",
          LEAF_AGENT: "Tester",
        }),
      ),
    ),
    Layer.provideMerge(BunServices.layer),
  );
  return Layer.mergeAll(
    ServingRuntime.layer,
    NoopWakeLayer,
    UnreadHandoverLayer,
  ).pipe(Layer.provideMerge(base));
};

const setupPage = Effect.fnUntraced(function* (dir: string, html = PAGE) {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const pageDir = pathService.join(dir, "page");
  yield* cmdInit(pageDir, { selected: ["default"] });
  yield* fs.writeFileString(pathService.join(pageDir, "index.html"), html);
  return yield* canonicalPath(pageDir);
});

const encoder = new TextEncoder();

describe("serving/media & message media doors", () => {
  it.live(
    "names a file by its bytes, deduplicates case-insensitively, serves it, and hides events.jsonl",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({ prefix: "leaf-media-serve-" });
        const stateHome = pathService.join(dir, "state");
        yield* fs.makeDirectory(stateHome, { recursive: true });

        yield* Effect.gen(function* () {
          const pageDir = yield* setupPage(dir);
          yield* cmdStamp(pageDir, "v1");

          const pngBytes = new Uint8Array([
            0x89,
            0x50,
            0x4e,
            0x47,
            0x0d,
            0x0a,
            0x1a,
            0x0a,
            ...encoder.encode("pretend pixels"),
          ]);
          const shot = pathService.join(dir, "nav.png");
          yield* fs.writeFile(shot, pngBytes);

          const [added] = yield* cmdMedia(pageDir, [shot]);
          assert.isDefined(added);
          const url = added!.path;
          assert.match(url, /^\/media\/[a-f0-9]{16}\.png$/);

          // Re-adding the same bytes returns the same path, regardless of suffix case.
          const [again] = yield* cmdMedia(pageDir, [shot]);
          assert.strictEqual(again!.path, url);

          const loud = pathService.join(dir, "NAV.PNG");
          yield* fs.writeFile(loud, pngBytes);
          const [loudAdded] = yield* cmdMedia(pageDir, [loud]);
          assert.strictEqual(loudAdded!.path, url);

          const mediaEntries = yield* fs.readDirectory(
            pathService.join(pageDir, "media"),
          );
          assert.strictEqual(mediaEntries.length, 1);

          const server = yield* startPageServer({ mode: "live", pageDir });
          const cookieHeader = `${server.cookieName}=${server.token}`;

          const got = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}${url}`, {
              headers: { Cookie: cookieHeader },
            }),
          );
          assert.strictEqual(got.status, 200);
          const body = new Uint8Array(
            yield* Effect.promise(() => got.arrayBuffer()),
          );
          assert.deepStrictEqual(body, pngBytes);

          // The event log is never a served path.
          const logRes = yield* Effect.promise(() =>
            fetch(`${server.origin}${server.pageRoot}/events.jsonl`, {
              headers: { Cookie: cookieHeader },
            }),
          );
          assert.strictEqual(logRes.status, 404);
        }).pipe(Effect.provide(makeLayer(stateHome)));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "refuses a digest collision and preserves the original bytes behind the existing name",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-media-collision-",
        });
        const stateHome = pathService.join(dir, "state");
        yield* fs.makeDirectory(stateHome, { recursive: true });

        yield* Effect.gen(function* () {
          const pageDir = yield* setupPage(dir);
          const firstBytes = encoder.encode("first pixels");
          const secondBytes = encoder.encode("different pixels");
          const second = pathService.join(dir, "second.png");
          yield* fs.writeFile(second, secondBytes);

          // Seed the exact digest slot that `second.png` hashes to with `firstBytes`
          // so real sha256 ingestion hits a digest collision with distinct content.
          const collidingName = `${sha256Hex(secondBytes).slice(0, 16)}.png`;
          const target = pathService.join(pageDir, "media", collidingName);
          yield* fs.makeDirectory(pathService.join(pageDir, "media"), {
            recursive: true,
          });
          yield* fs.writeFile(target, firstBytes);

          const err = yield* Effect.flip(cmdMedia(pageDir, [second]));
          assert.instanceOf(err, RefusedError);
          assert.include(err.reason, "media digest collision");

          assert.deepStrictEqual(yield* fs.readFile(target), firstBytes);
        }).pipe(Effect.provide(makeLayer(stateHome)));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  it.live(
    "reply door refuses an lf-shot picture the page directory has not got, matching the version door",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-media-reply-door-",
        });
        const stateHome = pathService.join(dir, "state");
        yield* fs.makeDirectory(stateHome, { recursive: true });

        yield* Effect.gen(function* () {
          const shot =
            '<lf-shot id="ps-shot" alt="the panel before and after" ' +
            'before="/media/0000000000000001.png" after="/media/0000000000000002.png">' +
            "</lf-shot>";
          const pageDir = yield* setupPage(
            dir,
            PAGE.replace("</main>", `${shot}</main>`),
          );

          // Control: the version door refuses the same missing media.
          const checked = yield* checkSource(pageDir, []);
          assert.isTrue(
            checked.errors.some(
              (f) =>
                f.code === "missing-media" &&
                (f.values as Record<string, unknown> | undefined)?.["ref"] ===
                  "/media/0000000000000001.png",
            ),
            "the version door stopped asking, so the comparison below is empty",
          );

          // Restore clean page, stamp v1, open thread, then reply with missing media.
          yield* fs.writeFileString(pathService.join(pageDir, "index.html"), PAGE);
          yield* cmdStamp(pageDir, "v1");

          const thread = yield* Thread;
          const opened = yield* thread.cmdComment(pageDir, "show me?", {
            title: "Show me",
          });

          const err = yield* Effect.flip(
            thread.postReply(
              pageDir,
              { parent: opened.id },
              { text: `here:\n\n${shot}` },
            ),
          );
          assert.instanceOf(err, RefusedError);
          assert.include(
            err.reason,
            "/media/0000000000000001.png isn't in the page directory",
          );

          const events = yield* readEvents(pageDir);
          assert.deepStrictEqual(
            events.filter((e) => e.kind === "reply"),
            [],
          );
        }).pipe(Effect.provide(makeLayer(stateHome)));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );

  for (const [ref, code] of [
    ["/media/shot.png", "unserved-media"],
    ["/media/0000000000000001.png", "missing-media"],
  ] as const) {
    it.live(
      `reply door reads inline style background-image url(${ref}) and refuses with ${code}`,
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const dir = yield* fs.makeTempDirectoryScoped({
            prefix: `leaf-media-style-${code}-`,
          });
          const stateHome = pathService.join(dir, "state");
          yield* fs.makeDirectory(stateHome, { recursive: true });

          yield* Effect.gen(function* () {
            const pageDir = yield* setupPage(dir);
            yield* cmdStamp(pageDir, "v1");

            const thread = yield* Thread;
            const err = yield* Effect.flip(
              thread.cmdComment(
                pageDir,
                `Look:\n\n<p style="background-image: url(${ref})">Shown</p>`,
                { title: "Inline style" },
              ),
            );
            assert.instanceOf(err, RefusedError);
            const findingCodes = (err.findings ?? []).map((f) => f.code);
            assert.include(findingCodes, code);

            const events = yield* readEvents(pageDir);
            assert.deepStrictEqual(
              events.filter((e) => e.kind === "comment"),
              [],
            );
          }).pipe(Effect.provide(makeLayer(stateHome)));
        }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
    );
  }

  it.live(
    "text door refuses missing and unserved /media/ across Markdown forms while ignoring code and unused refs",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const pathService = yield* Path.Path;
        const dir = yield* fs.makeTempDirectoryScoped({
          prefix: "leaf-media-text-door-",
        });
        const stateHome = pathService.join(dir, "state");
        yield* fs.makeDirectory(stateHome, { recursive: true });

        yield* Effect.gen(function* () {
          const pageDir = yield* setupPage(dir);
          yield* cmdStamp(pageDir, "v1");
          const thread = yield* Thread;
          const missing = "/media/deadbeefdeadbeef.png";

          // 1. Inline image pointing to missing media is refused and writes no comment.
          const inlineErr = yield* Effect.flip(
            thread.cmdComment(pageDir, `the panel now:\n\n![shot](${missing})`, {
              title: "Agent thread",
            }),
          );
          assert.instanceOf(inlineErr, RefusedError);
          assert.include(
            inlineErr.reason,
            `${missing} isn't in the page directory`,
          );
          assert.deepStrictEqual(
            (yield* readEvents(pageDir)).filter((e) => e.kind === "comment"),
            [],
          );

          // 2. Inline code span mentioning the path is accepted prose.
          yield* thread.cmdComment(
            pageDir,
            `write it as \`${missing}\` in the message`,
            { title: "Agent thread" },
          );

          // 3. Fenced code block and unused reference definition render no media.
          yield* thread.cmdComment(
            pageDir,
            `Here is the source:\n\n\`\`\`md\n![shot](${missing})\n\`\`\`\n\n[unused]: ${missing}`,
            { title: "Agent thread" },
          );

          // 4. 4-space indented image still renders as an image (not code) and is refused.
          const indentedErr = yield* Effect.flip(
            thread.cmdComment(pageDir, `the panel now:\n\n    ![shot](${missing})`, {
              title: "Agent thread",
            }),
          );
          assert.instanceOf(indentedErr, RefusedError);
          assert.include(
            indentedErr.reason,
            `${missing} isn't in the page directory`,
          );

          // 5. Angle-bracket link destination with title is refused.
          const linkedErr = yield* Effect.flip(
            thread.cmdComment(pageDir, `[the panel](<${missing}> "shot")`, {
              title: "Agent thread",
            }),
          );
          assert.instanceOf(linkedErr, RefusedError);
          assert.include(
            linkedErr.reason,
            `${missing} isn't in the page directory`,
          );

          // 6. Reference-style image is refused.
          const refErr = yield* Effect.flip(
            thread.cmdComment(pageDir, `![shot][ref]\n\n[ref]: ${missing}`, {
              title: "Agent thread",
            }),
          );
          assert.instanceOf(refErr, RefusedError);
          assert.include(refErr.reason, `${missing} isn't in the page directory`);

          // 7. Hand-copied files with unserved names (non-digest or uppercase suffix) are refused.
          const mediaDir = pathService.join(pageDir, "media");
          yield* fs.makeDirectory(mediaDir, { recursive: true });
          const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
          for (const unserved of ["screenshot.png", "deadbeefdeadbeef.PNG"]) {
            const file = pathService.join(mediaDir, unserved);
            yield* fs.writeFile(file, pngHeader);
            const unnamedErr = yield* Effect.flip(
              thread.cmdComment(pageDir, `look:\n\n![shot](/media/${unserved})`, {
                title: "Agent thread",
              }),
            );
            assert.instanceOf(unnamedErr, RefusedError);
            assert.include(
              unnamedErr.reason,
              `/media/${unserved} isn't a name \`leaf page media\` gives`,
            );
            yield* fs.remove(file);
          }

          // 8. Present digest-named media file is accepted.
          yield* fs.writeFile(
            pathService.join(mediaDir, "deadbeefdeadbeef.png"),
            pngHeader,
          );
          const answered = yield* thread.cmdComment(
            pageDir,
            `the panel now:\n\n![shot](${missing})`,
            { title: "Agent thread" },
          );
          assert.strictEqual(answered.kind, "comment");
        }).pipe(Effect.provide(makeLayer(stateHome)));
      }).pipe(Effect.scoped, Effect.provide(BunServices.layer)),
  );
});
