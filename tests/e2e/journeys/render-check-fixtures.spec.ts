/** Authored-page fixture sweep: every shipped example, developer page, and fixture page
 *  passes the render check and returns unchanged from every whole-page journey. */
import fs from "node:fs";
import path from "node:path";
import type * as Framing from "../../in_page/framing.ts";
import type * as RenderedWords from "../../in_page/rendered_words.ts";
import { renderRevision, startNearWorkProbe } from "../browser/check/helpers.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { REPO_ROOT } from "../harness/session.ts";
import {
  atRest,
  axeFindings,
  BUNDLED_WIDGET_TAGS,
  heldScrollerFindings,
  RESIZE_PATH,
  resizeFindings,
  scrollFindings,
  stillPage,
  surfaceFindings,
  tabStopFindings,
  typedBoxFindings,
  unreadSyntax,
  unshownKeyFindings,
  untouchedResizeFindings,
} from "./render-check-readings.ts";

test.use({ watchShifts: false });
test.describe.configure({ timeout: 0 });

const framing = inPage<typeof Framing>("tests/in_page/framing.js");
const renderedWords = inPage<typeof RenderedWords>("tests/in_page/rendered_words.js");

const CORPUS_PATH = path.join(REPO_ROOT, "examples", "corpus.html");
const AUTHORED_SOURCES = [
  "examples",
  path.join("examples", "developer"),
  path.join("tests", "fixtures", "pages"),
].flatMap((dir) =>
  fs
    .readdirSync(path.join(REPO_ROOT, dir))
    .filter((name) => name.endsWith(".html"))
    .sort()
    .map((name) => path.join(REPO_ROOT, dir, name))
    .filter((file) => file !== CORPUS_PATH),
);

// Axe rules a page's dependency fails and Leaf can't fix, by page. `@pierre/trees`
// names each file row by its path alone and draws its git-status letter outside that
// name, which Label in Name reports; nothing `lf-file-tree.js` passes changes the name
// (https://github.com/pierrecomputer/pierre/issues/1187). Delete an entry once the
// release Leaf pins names the row by what it shows.
const AXE_RULES_A_DEPENDENCY_FAILS: Readonly<Record<string, readonly string[]>> = {
  "file-tree": ["label-content-name-mismatch"],
  "file-tree-input": ["label-content-name-mismatch"],
};

// Pages whose Tab walk meets a ring that isn't whole: in `file-editor`, the tabs stand
// over the top of the disclosure under them; in `fleet`, the grid fills the window and
// covers its own ring and the panel icon's; in `playwright-trace-gallery`, the heading
// stands over the timeline's. Delete an entry once its page draws the ring.
const RINGS_NOT_WHOLE: ReadonlySet<string> = new Set([
  "file-editor",
  "fleet",
  "playwright-trace-gallery",
]);

for (const source of AUTHORED_SOURCES) {
  const stem = path.basename(source, ".html");

  test(`page fixture renders: ${stem}`, async ({
    browser,
    leafHost,
    serve,
    watchedBrowser,
  }) => {
    const served = await serve.authored(source);
    const gate = await renderRevision(watchedBrowser.unwatched, served.url, {
      leafHost,
    });

    const page = await stillPage(browser, served.url, RESIZE_PATH[0]);
    const boxes = [
      ...(await framing.call("trappedMargins", page)),
      ...(await framing.call("splitEdges", page)),
    ];
    const apparatus = await framing.call("apparatusAmongAuthored", page);
    const unreachable = (await renderedWords.call("wordsInFormControls", page)).filter(
      (said) => {
        const match = /^<([\w-]+)/.exec(said.at);
        return match?.[1] !== undefined && BUNDLED_WIDGET_TAGS.has(match[1]);
      },
    );

    const findings: Record<string, string[]> = {
      "render check": gate.findings
        .filter((f) => f.refuses || f.unread)
        .map((f) => f.text),
      "at rest": await atRest(page),
      framing: boxes.filter((box) => !box.chrome).map((box) => JSON.stringify(box)),
      "apparatus among authored": apparatus.map(
        (stray) =>
          `${stray.at}, which Leaf adds, stands among the page's own elements in ${stray.parent}`,
      ),
      "words in form controls": unreachable.map(
        (said) => `${said.at} says ${JSON.stringify(said.words)} inside a form control`,
      ),
    };

    await startNearWorkProbe(page);
    findings["scrolled"] = await scrollFindings(page);
    findings["closed surfaces"] = await surfaceFindings(page);
    findings["resized from the widest"] = await resizeFindings(page, RESIZE_PATH);
    findings["resized from the narrowest"] = await resizeFindings(
      await stillPage(browser, served.url, RESIZE_PATH.at(-1)!),
      [...RESIZE_PATH].reverse(),
    );
    findings["narrowed untouched"] = await untouchedResizeFindings(
      await stillPage(browser, served.url, RESIZE_PATH[0]),
    );
    const stops = await tabStopFindings(
      await stillPage(browser, served.url, RESIZE_PATH[0]),
    );
    findings["Tab stops"] = stops.unseen;
    if (!RINGS_NOT_WHOLE.has(stem)) findings["focus rings"] = stops.ringsNotWhole;
    // After the last page opens, since one opened later can still be sent these words.
    findings["typed boxes"] = await typedBoxFindings(page);
    findings["unshown context keys"] = await unshownKeyFindings(page, source);
    findings["held scrollers"] = await heldScrollerFindings(page, source);
    findings["unread syntax"] = await unreadSyntax(page);
    findings["axe"] = await axeFindings(page, AXE_RULES_A_DEPENDENCY_FAILS[stem] ?? []);

    const failed = Object.fromEntries(
      Object.entries(findings).filter(([, found]) => found.length > 0),
    );
    expect(
      failed,
      Object.entries(failed)
        .map(([journey, found]) => `${journey}:\n${found.join("\n")}`)
        .join("\n\n"),
    ).toEqual({});
  });
}
