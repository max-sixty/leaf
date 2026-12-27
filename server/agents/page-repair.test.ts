import { BunServices } from "@effect/platform-bun";
import { assert, describe, it } from "@effect/vitest";
import { Effect, FileSystem, Layer, Path, PlatformError } from "effect";
import { FileLock } from "../platform/file-lock";
import { activateSource } from "../records/activation";
import { withPageTransaction } from "../records/transaction";
import { RevisionCache } from "../source/revisions";
import { EVENTS_FILE, KERNEL_PROTOCOL } from "../storage/files";
import { diffChanges, fixPage, type WordChange } from "./page-repair";

const document = (body: string, head = "<title>t</title>") =>
  `<!doctype html>\n<html lang="en">\n<head>${head}</head>\n` +
  `<body>\n<main>\n<h2>Plan</h2>\n${body}\n</main>\n</body>\n</html>\n`;

const DRAFT = (body: string) => `<lf-draft id="note"><pre>\n${body}\n</pre></lf-draft>`;
const GLOSS = (words: string) =>
  `<p>Path <lf-gloss>gloss<span popover>${words}</span></lf-gloss></p>`;
const SUGGESTION =
  '<lf-suggestion id="refill"><lf-old><p>Refill on Monday.</p></lf-old>' +
  "<lf-new><p>Refill when half-empty.</p></lf-new></lf-suggestion>";

/** Make `edit` on a page holding `source`, after the user's `act` where one is given.
 *  `logFails` keeps the page's log from taking the revision that holds the fix.
 *  `linked` keeps the source outside the page, whose `index.html` leads to it. */
const fix = (
  source: string,
  [words, replacement]: readonly [string, string],
  act?: Readonly<Record<string, unknown>>,
  { logFails = false, linked = false } = {},
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const pathService = yield* Path.Path;
    const page = yield* fs.realPath(
      yield* fs.makeTempDirectoryScoped({ prefix: "leaf-page-repair-" }),
    );
    const index = pathService.join(page, "index.html");
    yield* fs.writeFileString(pathService.join(page, EVENTS_FILE), "");
    yield* fs.writeFileString(
      pathService.join(page, "layer.json"),
      JSON.stringify({
        format: `leaf-layer/${KERNEL_PROTOCOL}`,
        packages: ["default"],
      }),
    );
    if (linked) {
      const kept = pathService.join(
        yield* fs.makeTempDirectoryScoped({ prefix: "leaf-page-kept-" }),
        "timetable.html",
      );
      yield* fs.writeFileString(kept, source);
      yield* fs.symlink(kept, index);
    } else {
      yield* fs.writeFileString(index, source);
    }
    assert.isNull((yield* activateSource(page)).error);
    const change = yield* withPageTransaction(page, {}, (txn) =>
      Effect.gen(function* () {
        if (act !== undefined) {
          yield* txn.appendAdmitted({
            kind: "action",
            author: "user",
            revision: 1,
            ...act,
          });
        }
        const full = PlatformError.systemError({
          _tag: "Unknown",
          module: "FileSystem",
          method: "append",
        });
        return yield* fixPage(
          page,
          logFails ? { ...txn, appendRecords: () => Effect.fail(full) } : txn,
          { words, replacement },
        ).pipe(Effect.orElseSucceed(() => "failed" as const));
      }),
    );
    const file = linked ? yield* fs.readLink(index) : index;
    return { change, written: yield* fs.readFileString(file) };
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Layer.mergeAll(FileLock.layer, RevisionCache.layer).pipe(
        Layer.provideMerge(BunServices.layer),
      ),
    ),
  );

describe("agents/page-repair", () => {
  it.each<
    readonly [
      name: string,
      before: string,
      after: string,
      expected: ReadonlyArray<WordChange>,
    ]
  >([
    [
      "merges changes fewer than three words apart",
      "Plan\nThe build runs on main today.",
      "Plan\nThe build passed on main at 14:05.",
      [{ old: "runs on main today.", new: "passed on main at 14:05." }],
    ],
    [
      "tells an added word with the word before it",
      "Ship it now.",
      "Ship it right now.",
      [{ old: "it", new: "it right" }],
    ],
    [
      "tells an added block with the last word of the block before it",
      "Plan\nShip dark.",
      "Plan\nShip dark.\nThen flip the flag.",
      [{ old: "dark.", new: "dark. Then flip the flag." }],
    ],
    [
      "splits changes far apart",
      "One two three four five six seven.",
      "Uno two three four five six siete.",
      [
        { old: "One", new: "Uno" },
        { old: "seven.", new: "siete." },
      ],
    ],
  ])("diffChanges %s", (_name, before, after, expected) => {
    assert.deepStrictEqual(diffChanges(before, after), expected);
  });

  it.live.each<
    readonly [name: string, body: string, words: string, put: string, after: string]
  >([
    [
      "the words that change standing elsewhere too",
      "<p>We ship on Thursday.</p><p>The timetable ships on Thursday.</p>",
      "The timetable ships on Thursday.",
      "The timetable ships on Friday.",
      "<p>We ship on Thursday.</p><p>The timetable ships on Friday.</p>",
    ],
    [
      "words before bold against a full stop",
      "<p>The timetable ships <b>Thursday</b>.</p>",
      "The timetable ships Thursday.",
      "The timetable shipped Thursday.",
      "<p>The timetable shipped <b>Thursday</b>.</p>",
    ],
    [
      "words beside a link and inline code",
      '<p>Run <code>build</code>, then <a href="https://example.test/">deploy</a> today.</p>',
      "Run build, then deploy today.",
      "Run build, then deploy tomorrow.",
      '<p>Run <code>build</code>, then <a href="https://example.test/">deploy</a> tomorrow.</p>',
    ],
    [
      "an explanation shown only when opened",
      `${GLOSS("A thin path, built Monday.")}<p>Built Monday.</p>`,
      "A thin path, built Monday.",
      "A thin path, built Tuesday.",
      `${GLOSS("A thin path, built Tuesday.")}<p>Built Monday.</p>`,
    ],
    [
      "a character written as a reference",
      "<p>Ship &amp; flip on Monday.</p>",
      "Ship & flip on Monday.",
      "Ship and flip < Monday.",
      "<p>Ship and flip &lt; Monday.</p>",
    ],
    [
      "a word beside a line break in preformatted text",
      "<pre>step one: build\nstep two: deploy</pre>",
      "build step two",
      "test step two",
      "<pre>step one: test\nstep two: deploy</pre>",
    ],
    [
      "a line break in preformatted text",
      "<pre>step one: build\nstep two: deploy</pre>",
      "build step two",
      "test phase two",
      "<pre>step one: test\nphase two: deploy</pre>",
    ],
    [
      "a paragraph break in a draft",
      DRAFT("Ship quietly.\n\nNext we verify."),
      "Ship quietly. Next we verify.",
      "Ship loudly. Then we verify.",
      DRAFT("Ship loudly.\n\nThen we verify."),
    ],
    [
      "a private-use character the page already holds",
      "<p>Prompt \u{F0000} ready. We can't ship.</p>",
      "We can't ship.",
      "We don't ship.",
      "<p>Prompt \u{F0000} ready. We don't ship.</p>",
    ],
    [
      "fewer words round a line break outside preformatted text",
      "<p>The plan\r\nships today.</p>",
      "The plan ships today.",
      "The plan ships.",
      "<p>The plan\r\nships.</p>",
    ],
    [
      "accented words, whole",
      "<p>Paré opens; Par closes.</p>",
      "Par closes.",
      "Shop closes.",
      "<p>Paré opens; Shop closes.</p>",
    ],
  ])("changes %s", ([, body, words, put, after]) =>
    Effect.gen(function* () {
      const { change, written } = yield* fix(document(body), [words, put]);
      assert.isNotNull(change);
      assert.strictEqual(written, document(after));
    }),
  );

  it.live("changes the file that the page's index.html leads to", () =>
    Effect.gen(function* () {
      const { written } = yield* fix(
        document("<p>The timetable ships Thursday.</p>"),
        ["The timetable ships Thursday.", "The timetable ships Friday."],
        undefined,
        { linked: true },
      );
      assert.strictEqual(written, document("<p>The timetable ships Friday.</p>"));
    }),
  );

  it.live("changes the heading rather than the title", () =>
    Effect.gen(function* () {
      const head = "<title>Backfill: running</title>";
      const { written } = yield* fix(
        document("<h3>Backfill: <span>running</span></h3>", head),
        ["Backfill: running", "Backfill: done"],
      );
      assert.strictEqual(
        written,
        document("<h3>Backfill: <span>done</span></h3>", head),
      );
    }),
  );

  it.live.each<
    readonly [
      name: string,
      body: string,
      words: string,
      put: string,
      head?: string | undefined,
    ]
  >([
    ["words the page doesn't show", "<p>Soon.</p>", "Nothing runs.", "A build runs."],
    [
      "a word whose full stop stands outside its markup",
      "<p>The timetable ships <b>Thursday</b>.</p>",
      "ships Thursday.",
      "ships Friday.",
    ],
    ["a passage shown twice", "<p>Soon.</p><p>Soon.</p>", "Soon.", "Late."],
    [
      "words that cross markup, though the title holds them",
      "<h3>Ship <em>soon</em> Monday</h3>",
      "Ship soon Monday",
      "Ship on Tuesday",
      "<title>Ship soon Monday</title>",
    ],
    [
      "words that cross markup, though a comment holds them",
      "<!-- Ship soon Monday --><h3>Ship <em>soon</em> Monday</h3>",
      "Ship soon Monday",
      "Ship on Tuesday",
    ],
    [
      "a number that is part of a longer one elsewhere",
      "<h3>Cutoff <b>3</b>0 days</h3><p>Due in 2030.</p>",
      "Cutoff 30 days",
      "Cutoff 14 days",
    ],
    ["new words holding a tag", "<p>Ship dark.</p>", "Ship dark.", "Ship <b>dark</b>."],
    [
      "fewer words round a line break in preformatted text",
      "<pre>step one: build\nstep two: deploy</pre>",
      "build step two",
      "rebuild two",
    ],
    [
      "more words round a line break in preformatted text",
      "<pre>make build\nmake deploy</pre>",
      "build make",
      "build --fast make",
    ],
    ["a paragraph to nothing", "<p>Ship.</p><p>Due Monday.</p>", "Due Monday.", ""],
    [
      "a bullet to nothing",
      "<ul><li>Ship.</li><li>Due Monday.</li><li>Rest.</li></ul>",
      "Due Monday.",
      "",
    ],
  ])("doesn't change %s", ([, body, words, put, head]) =>
    Effect.gen(function* () {
      const source = document(body, head);
      const { change, written } = yield* fix(source, [words, put]);
      assert.isNull(change);
      assert.strictEqual(written, source);
    }),
  );

  it.live("puts the source back where the fixed page can't be activated", () =>
    Effect.gen(function* () {
      const source = document("<p>Due Monday.</p>");
      const failed = yield* fix(source, ["Due Monday.", "Due Friday."], undefined, {
        logFails: true,
      });
      assert.deepStrictEqual(failed, { change: "failed", written: source });
    }),
  );

  it.live("leaves the authored words under the user's own", () =>
    Effect.gen(function* () {
      const drafted = document(DRAFT("It moves on Monday."));
      const edited = yield* fix(
        drafted,
        ["It moves on Monday.", "It moves on Friday."],
        {
          widget: "note",
          verb: "edit",
          detail: { value: "It moves on Tuesday." },
          answered: true,
        },
      );
      assert.deepStrictEqual(edited, { change: null, written: drafted });

      const suggested = document(SUGGESTION);
      const accepted = yield* fix(
        suggested,
        ["Refill on Monday.", "Refill on Friday."],
        {
          widget: "refill",
          verb: "decide",
          detail: { outcome: "accept" },
          answered: true,
        },
      );
      assert.deepStrictEqual(accepted, { change: null, written: suggested });
    }),
  );
});
