/** What `leaf page check --render` reports of words drawn over each other, and what it
 *  and `leaf page export` leave of the browser they launched. */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "../../harness/fixtures.ts";
import {
  execLeaf,
  leafPage,
  type ServedPage,
  type ServeFixture,
} from "../../harness/serve.ts";
import { LEAF_COMMAND, REPO_ROOT } from "../../harness/session.ts";
import { evaluateProbe, openPage } from "../../harness/waits.ts";
import { INLINE_PAGE } from "../anchors/helpers.ts";

test.use({ watchShifts: false });

test.skip(
  ({ browserName }) => browserName !== "chromium",
  "page check --render launches its own Chromium via LEAF_BROWSER_EXECUTABLE",
);

/** The pairs of words the check reports drawn over each other at any width it draws. */
async function coveredPairs(
  serve: ServeFixture,
  env: NodeJS.ProcessEnv,
  html: string,
): Promise<readonly string[]> {
  const { pageDir } = await serve(html);
  const { stdout } = await execLeaf(["page", "check", pageDir, "--render"], env);
  const { findings } = JSON.parse(stdout) as {
    findings: readonly { code: string; values: { words: string; covered: string } }[];
  };
  const pairs = findings
    .filter(({ code }) => code === "covered-words")
    .map(({ values }) => [values.words, values.covered].sort().join(" / "));
  return [...new Set(pairs)].sort();
}

test("the render check passes collapsed words that overlap when visible", async ({
  isolatedSession,
  serve,
}) => {
  const lines = (hidden: string) =>
    leafPage(
      "Collapsed words",
      `<h1>Collapsed words</h1><div id="collapsed" ${hidden}>` +
        '<p style="position:absolute;top:100px;left:100px;margin:0">First hidden line</p>' +
        '<p style="position:absolute;top:100px;left:100px;margin:0">Second hidden line</p>' +
        "</div>",
    );
  expect(await coveredPairs(serve, isolatedSession.env, lines(""))).toEqual([
    "First hidden line / Second hidden line",
  ]);
  expect(
    await coveredPairs(serve, isolatedSession.env, lines('hidden="until-found"')),
  ).toEqual([]);
});

test("the render check passes words set close or drawn as generated content", async ({
  isolatedSession,
  serve,
}) => {
  // Display type set solid overlaps its neighbour's line box with no letter near another,
  // and a faint numeral drawn as generated content sits behind a label. The rest are words
  // drawn on words: two labels a few pixels apart, a faint word hidden from assistive
  // technology, words over capitals a stylesheet raised from lowercase or over a lowered
  // letter's descender, and vertical lines laid along each other.
  const at = (top: number, left: number, style: string, words: string, attrs = "") =>
    `<p ${attrs} style="position:absolute;top:${top}px;left:${left}px;margin:0;${style}">${words}</p>`;
  const html = leafPage(
    "Close words",
    '<h1>Close words</h1><div style="position:relative;height:400px">' +
      '<p id="kpi" style="font:700 44px/1 sans-serif;margin:0">' +
      '1,204<span style="display:block">requests</span></p>' +
      '<span class="numeral" style="position:absolute;top:0;left:0;font-size:120px;opacity:.08"></span>' +
      '<p id="stacked" style="font:700 80px/.8 Arial;margin:48px 0 0">HIGH<br>TYPE</p>' +
      at(100, 400, "", "Cannot proceed") +
      at(100, 400, "opacity:.08", "Decoration", 'aria-hidden="true"') +
      at(150, 400, "", "One label") +
      at(154, 400, "", "Another label") +
      at(300, 0, "font:80px/1 Arial;text-transform:uppercase", "xxxxxx") +
      at(297, 0, "font:20px Arial", "Over the caps") +
      at(0, 700, "font:40px Arial;writing-mode:vertical-rl", "MMMMMM") +
      at(140, 700, "font:40px Arial;writing-mode:vertical-rl", "WWWWWW") +
      at(20, 900, "font:80px/1 Arial;text-transform:lowercase", "11111P") +
      at(91, 1104, "font:20px/1 Arial", "Under the descender") +
      '<svg width="120" height="200" style="position:absolute;top:220px;left:900px">' +
      '<text transform="translate(60 30) rotate(90)" font-size="40">lllll</text>' +
      '<text transform="translate(60 65) rotate(90)" font-size="40">iiiii</text>' +
      "</svg></div>",
    { head: "<style>.numeral::before { content: '7' }</style>" },
  );
  expect(await coveredPairs(serve, isolatedSession.env, html)).toEqual([
    "11111P / Under the descender",
    "Another label / One label",
    "Cannot proceed / Decoration",
    "MMMMMM / WWWWWW",
    "Over the caps / xxxxxx",
    "iiiii / lllll",
  ]);
});

test("the covered-words reading holds out the controls Leaf hangs over a page", async ({
  page,
  serve,
}) => {
  const served: ServedPage = await serve(INLINE_PAGE, {
    events: [
      {
        kind: "comment",
        author: "user",
        revision: 1,
        text: "A comment on an option.",
        anchor: { element: "opt-b", quote: "quietly puts one back" },
      },
    ],
  });
  await openPage(page, served.url);
  await expect(page.locator(".lf-mark-note")).toHaveCount(1);
  await page.evaluate(() => {
    const range = document.createRange();
    range.selectNodeContents(document.querySelector("#opt-b strong")!.firstChild!);
    const word = range.getClientRects()[0]!;
    const float = Object.assign(document.createElement("span"), {
      className: "lf-ui",
      textContent: "planted float",
    });
    Object.assign(float.dataset, { lfGen: "1", lfOffer: "button" });
    Object.assign(float.style, {
      position: "absolute",
      whiteSpace: "nowrap",
      left: `${word.left + scrollX}px`,
      top: `${word.top + scrollY}px`,
    });
    document.body.append(float);
  });
  const covered = (options?: Readonly<Record<string, boolean>>) =>
    evaluateProbe<{ words: string; covered: string }[]>(page, "coveredWords", options);
  expect(await covered()).toEqual([]);
  const reported = await covered({ holdFloating: false });
  expect(reported.flatMap(({ words, covered }) => [words, covered])).toContain(
    "planted float",
  );
});

// Chrome asked to close can take seconds to go, and the Chrome a user has keeps files the
// suite's headless shell doesn't.
const THROWS = "<script>throw new Error('the page failed')</script>";
// An export copies the page it drew with `getHTML`, so this makes that reading raise.
const UNCOPYABLE = "<script>Element.prototype.getHTML = null</script>";
for (const { command, verb, page, exits } of [
  { command: "check", verb: "passes", page: "", exits: 0 },
  { command: "check", verb: "fails", page: THROWS, exits: 1 },
  { command: "export", verb: "writes", page: "", exits: 0 },
  { command: "export", verb: "fails", page: UNCOPYABLE, exits: 1 },
] as const) {
  test(`page ${command} leaves nothing of its browser once it ${verb} a page`, async ({
    isolatedSession,
    serve,
  }) => {
    const { pageDir } = await serve(leafPage("Check", `<h1>Check</h1>${page}`));
    const options =
      command === "check"
        ? ["--render"]
        : ["--out", path.join(isolatedSession.dir, "export.html")];
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "lf-check-"));
    const named = () =>
      spawnSync("ps", ["-axww", "-o", "pid=,command="], { encoding: "utf8" })
        .stdout.split("\n")
        .filter((line) => line.includes(scratch));
    const [leaf, ...prefix] = LEAF_COMMAND;
    const child = spawn(leaf, [...prefix, "page", command, pageDir, ...options], {
      cwd: REPO_ROOT,
      env: {
        ...isolatedSession.env,
        TMPDIR: scratch,
        LEAF_BROWSER_EXECUTABLE: "",
        CHROME_PATH: "",
        CHROME_BIN: "",
      },
      stdio: ["ignore", "ignore", "pipe"],
    });
    const exited = new Promise((resolve) => child.once("close", resolve));
    let said = "";
    child.stderr.on("data", (chunk) => (said += chunk));
    try {
      await expect.poll(() => named().length).toBeGreaterThan(0);
      expect(fs.readdirSync(scratch)).not.toEqual([]);
      expect(await exited, said).toBe(exits);
      // Each helper goes once it finds its browser gone.
      await expect.poll(named).toEqual([]);
      expect(fs.readdirSync(scratch)).toEqual([]);
    } finally {
      child.kill();
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  });
}
