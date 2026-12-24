/** The one walk of the page's words (`readings/passages.js`, `PageWalk`), where a
 *  browser's answer decides slot assignment and computed-style match visibility. */
import { webkit } from "playwright/test";
import type * as ReadingPieces from "../../in_page/reading_pieces.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { openPage } from "../harness/waits.ts";
import { createWatchedBrowser } from "../harness/watches.ts";

// The test stages content into the page by script, which moves what follows it.
test.use({ watchShifts: false });

const readingPieces = inPage<typeof ReadingPieces>("tests/in_page/reading_pieces.js");

const PAGE = `<!doctype html>
<html lang="en"><head><title>Reading pieces</title></head>
<body><main><h1>Reading pieces</h1><p id="outro">The outro closes the page.</p></main>
</body></html>`;

// What the page says, how a person types it, and the words the search finds.
const WRITTEN: ReadonlyArray<readonly [string, string, readonly string[]]> = [
  ["Überblick: vier Wochen", "uberblick", ["Überblick"]],
  ["Gro\u0308\u00dfe zählt", "Größe", ["Gro\u0308ße"]],
  ["Gro\u0308\u00dfe zählt", "grosse", ["Gro\u0308ße"]],
  ["Stop\u203c Look", "!", ["\u203c"]],
  ["Le Cafe\u0301 ferme", "café", ["Cafe\u0301"]],
  ["ثم وصُحّحت القائمة", "وصححت", ["وصُحّحت"]],
  ["زر إلغاء الطلب", "الغاء", ["إلغاء"]],
  ["send an SMS by 24 May", "ＳＭＳ", ["SMS"]],
  ["send an SMS by 24 May", "２４\u3000ｍａｙ", ["24 May"]],
  ["予約カード", "ｶｰﾄ", []],
  ["予約カード", "カート", []],
  ["한국어 문서", "하", []],
  ["हिन्दी की किताब", "का", []],
  ["na<em>i\u0308</em>ve reading", "naive", ["na|i\u0308|ve"]],
];

// The first is long enough that the page's letters are read in more than one piece.
const WRITTEN_MARKUP = ["zz ".repeat(5000), ...new Set(WRITTEN.map(([said]) => said))]
  .map((said) => `<p>${said}</p>`)
  .join("");
const WRITTEN_QUERIES = WRITTEN.map(([, typed]) => typed);
const WRITTEN_EXPECTED = WRITTEN.map(([, , words]) => [...words]);

for (const { label, first, change } of [
  { label: "a slot put in one part", first: "", change: "add" as const },
  {
    label: "a slot taken out of one part",
    first: "<slot></slot>",
    change: "remove" as const,
  },
]) {
  test(`a slot moving a child between parts changes both (${label})`, async ({
    page,
    serve,
  }) => {
    const served = await serve(PAGE);
    await openPage(page, served.baseUrl);
    const words = await readingPieces.call("slotMove", page, first, change);
    expect(words.kept).toEqual(words.fresh);
  });
}

test("a search finds each match in prose and every part in reading order", async ({
  page,
  serve,
}) => {
  const served = await serve(PAGE);
  await openPage(page, served.baseUrl);
  expect(await readingPieces.call("needles", page)).toEqual([
    "needle in the intro",
    "a needle in a",
    "needle between",
    "b needle in b",
    "needle again in b",
    "last needle",
  ]);
});

test(
  "a search finds a word however its letters are written",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(PAGE);
    await openPage(page, served.baseUrl);
    expect(
      await readingPieces.call("finds", page, WRITTEN_MARKUP, WRITTEN_QUERIES),
    ).toEqual(WRITTEN_EXPECTED);
  },
);

test("a search finds a word however its letters are written (webkit)", async ({
  serve,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== "browser",
    "WebKit check runs once under browser project",
  );
  const served = await serve(PAGE);
  const raw = await webkit.launch();
  const watched = createWatchedBrowser(raw, { watchShifts: false, cpuThrottle: null });
  let failed = false;
  try {
    const page = await watched.newPage();
    await openPage(page, served.baseUrl);
    expect(
      await readingPieces.call("finds", page, WRITTEN_MARKUP, WRITTEN_QUERIES),
    ).toEqual(WRITTEN_EXPECTED);
  } catch (err) {
    failed = true;
    throw err;
  } finally {
    try {
      await watched.finish({ drainWatches: !failed });
    } finally {
      await raw.close();
    }
  }
});
