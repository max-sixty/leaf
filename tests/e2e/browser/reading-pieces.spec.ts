/** The page's reading kept in pieces (`readings/passages.js`, `readingPart`), where a
 *  browser's answer decides slot assignment and computed-style match visibility. */
import type * as ReadingPieces from "../../in_page/reading_pieces.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { openPage } from "../harness/waits.ts";

// The test stages content into the page by script, which moves what follows it.
test.use({ watchShifts: false });

const readingPieces = inPage<typeof ReadingPieces>(
  "tests/in_page/reading_pieces.js",
);

const PAGE = `<!doctype html>
<html lang="en"><head><title>Reading pieces</title></head>
<body><main><h1>Reading pieces</h1><p id="outro">The outro closes the page.</p></main>
</body></html>`;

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
    ["needle in the intro", false],
    ["a needle in a", false],
    ["needle between", false],
    ["b needle in b", true],
    ["needle again in b", true],
    ["last needle", true],
  ]);
});
