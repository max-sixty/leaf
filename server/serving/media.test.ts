/**
 * Pictures: media names a file by its bytes, and the reply and text doors refuse a
 * picture the page directory lacks (`server/serving/media.ts`,
 * `server/records/source-checks.ts`, `server/agents/thread.ts`).
 */
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Path } from "effect";
import { Thread } from "../agents/thread";
import { RefusedError } from "../platform/refusals";
import { readEvents } from "../records/events";
import { checkSource } from "../records/source-checks";
import { cmdStamp } from "../records/stamping";
import { sha256Hex } from "../storage/state-home";
import { cmdMedia, mediaName } from "./media";
import { startPageServer } from "./page-server";
import { SIMPLE_PAGE, makePageRunner } from "../records/contract-test-helpers";

const encoder = new TextEncoder();

const inPage = makePageRunner({
  env: { CLAUDE_CODE_SESSION_ID: "media-test-session", LEAF_AGENT: "Tester" },
});

describe("serving/media & message media doors", () => {
  it.live(
    "names a file by its bytes, deduplicates case-insensitively, serves it, and hides events.jsonl",
    () =>
      inPage(
        "leaf-media-serve-",
        (pageDir, dir) =>
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const pathService = yield* Path.Path;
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

            // A picture's name states its size, as a page shows it, so the page can hold
            // its room before it loads.
            const wide = pathService.join(dir, "wide.gif");
            const gif = new Uint8Array(
              encoder.encode("GIF89a\x40\x01\x5a\x00\x00\x00\x00;"),
            );
            yield* fs.writeFile(wide, gif);
            const [sized] = yield* cmdMedia(pageDir, [wide]);
            assert.match(sized!.path, /^\/media\/[a-f0-9]{16}\.320x90\.gif$/);

            const loud = pathService.join(dir, "NAV.PNG");
            yield* fs.writeFile(loud, pngBytes);
            const [loudAdded] = yield* cmdMedia(pageDir, [loud]);
            assert.strictEqual(loudAdded!.path, url);

            const mediaEntries = yield* fs.readDirectory(
              pathService.join(pageDir, "media"),
            );
            assert.strictEqual(mediaEntries.length, 2);

            const server = yield* startPageServer({ pageDir });
            const cookieHeader = `${server.cookieName}=${server.token}`;

            const got = yield* Effect.promise(() =>
              fetch(`${server.origin}${server.pageRoot}${url}`, {
                headers: { Cookie: cookieHeader },
              }),
            );
            assert.strictEqual(got.status, 200);
            const body = new Uint8Array(yield* Effect.promise(() => got.arrayBuffer()));
            assert.deepStrictEqual(body, pngBytes);
            const gotSized = yield* Effect.promise(() =>
              fetch(`${server.origin}${server.pageRoot}${sized!.path}`, {
                headers: { Cookie: cookieHeader },
              }),
            );
            assert.strictEqual(gotSized.status, 200);

            // The event log is never a served path.
            const logRes = yield* Effect.promise(() =>
              fetch(`${server.origin}${server.pageRoot}/events.jsonl`, {
                headers: { Cookie: cookieHeader },
              }),
            );
            assert.strictEqual(logRes.status, 404);
          }),
        { stamp: true },
      ),
  );

  it.live("keeps a cited source as text or a PDF, and serves no file beside it", () =>
    inPage(
      "leaf-media-source-",
      (pageDir, dir) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
          const markup = "<!doctype html><p>Café</p><script>leak()</script>";
          const contents = {
            "saved.html": markup,
            "notes.md": "# Café",
            "paper.pdf": "%PDF-1.4",
            "private.md": "not cited",
            "picture.txt": "GIF\0",
          };
          for (const [name, text] of Object.entries(contents))
            yield* fs.writeFileString(pathService.join(dir, name), text);
          const copied = yield* cmdMedia(
            pageDir,
            ["saved.html", "notes.md", "paper.pdf"].map((name) =>
              pathService.join(dir, name),
            ),
          );
          const server = yield* startPageServer({ pageDir });
          const open = (path: string) =>
            Effect.promise(async () => {
              const got = await fetch(`${server.origin}${server.pageRoot}${path}`, {
                headers: { Cookie: `${server.cookieName}=${server.token}` },
              });
              return [got.status, got.headers.get("content-type"), await got.text()];
            });
          assert.deepStrictEqual(
            yield* Effect.forEach(copied, ({ path }) => open(path)),
            [
              [200, "text/plain; charset=utf-8", markup],
              [200, "text/plain; charset=utf-8", "# Café"],
              [200, "application/pdf", "%PDF-1.4"],
            ],
          );
          const uncopied = mediaName(encoder.encode(contents["private.md"]), ".txt");
          assert.strictEqual((yield* open(`/media/${uncopied}`))[0], 404);

          const refused = yield* Effect.flip(
            cmdMedia(pageDir, [pathService.join(dir, "picture.txt")]),
          );
          assert.instanceOf(refused, RefusedError);
          assert.include(refused.reason, "picture.txt: not text");
        }),
      { stamp: true },
    ),
  );

  it.live(
    "refuses a digest collision and preserves the original bytes behind the existing name",
    () =>
      inPage("leaf-media-collision-", (pageDir, dir) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const pathService = yield* Path.Path;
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
          assert.include(err.reason, "no longer holds the file it was made from");

          assert.deepStrictEqual(yield* fs.readFile(target), firstBytes);
        }),
      ),
  );

  it.live(
    "reply door refuses an lf-shot picture the page directory has not got, matching the version door",
    () => {
      const shot =
        '<lf-shot id="ps-shot" alt="the panel before and after" ' +
        'before="/media/0000000000000001.png" after="/media/0000000000000002.png">' +
        "</lf-shot>";
      return inPage(
        "leaf-media-reply-door-",
        (pageDir) =>
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const pathService = yield* Path.Path;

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
            yield* fs.writeFileString(
              pathService.join(pageDir, "index.html"),
              SIMPLE_PAGE,
            );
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
          }),
        { html: SIMPLE_PAGE.replace("</main>", `${shot}</main>`) },
      );
    },
  );

  for (const [ref, code] of [
    ["/media/shot.png", "unserved-media"],
    ["/media/0000000000000001.png", "missing-media"],
  ] as const) {
    it.live(
      `reply door reads inline style background-image url(${ref}) and refuses with ${code}`,
      () =>
        inPage(
          `leaf-media-style-${code}-`,
          (pageDir) =>
            Effect.gen(function* () {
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
            }),
          { stamp: true },
        ),
    );
  }

  it.live(
    "text door refuses missing and unserved /media/ across Markdown forms while ignoring code and unused refs",
    () =>
      inPage(
        "leaf-media-text-door-",
        (pageDir) =>
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const pathService = yield* Path.Path;
            const thread = yield* Thread;
            const missing = "/media/deadbeefdeadbeef.png";

            // Every Markdown destination form pointing to missing media is refused.
            const refusedForms = [
              `the panel now:\n\n![shot](${missing})`,
              `[the panel](<${missing}> "shot")`,
              `![shot][ref]\n\n[ref]: ${missing}`,
            ];
            for (const body of refusedForms) {
              const err = yield* Effect.flip(
                thread.cmdComment(pageDir, body, { title: "Agent thread" }),
              );
              assert.instanceOf(err, RefusedError);
              assert.include(err.reason, `${missing} isn't in the page directory`);
            }
            assert.deepStrictEqual(
              (yield* readEvents(pageDir)).filter((e) => e.kind === "comment"),
              [],
            );

            // Inline code, code blocks, and unused reference definitions render no media.
            for (const accepted of [
              `write it as \`${missing}\` in the message`,
              `the panel now:\n\n    ![shot](${missing})`,
              `Here is the source:\n\n\`\`\`md\n![shot](${missing})\n\`\`\`\n\n[unused]: ${missing}`,
            ]) {
              yield* thread.cmdComment(pageDir, accepted, { title: "Agent thread" });
            }

            // Hand-copied files with unserved names (non-digest or uppercase suffix) are refused.
            const mediaDir = pathService.join(pageDir, "media");
            yield* fs.makeDirectory(mediaDir, { recursive: true });
            const pngHeader = new Uint8Array([
              0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
            ]);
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

            // Present digest-named media file is accepted.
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
          }),
        { stamp: true },
      ),
  );
});
