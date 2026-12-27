/** Leaf in the oldest Safari it supports on a Mac, beside the newest WebKit.
 *
 *  A test fails when a part of Leaf is missing from the old build, has another size there
 *  or stands somewhere else. Both builds draw the same state on the same machine, so a
 *  change to Leaf's look needs no edit here.
 *
 *  `OLD` is Playwright 1.59, whose WebKit calls itself 26.4. It stands for Safari 26.2,
 *  the oldest Leaf supports on a Mac, to 26.5: it has the style faults seen in 26.5
 *  (`browser/browser-support.md`, "Style rules Safari 26 loses"), and Playwright 1.60's
 *  doesn't. Delete this file and `dev/ts/drawn-parts.ts` once the floors for Safari and
 *  iOS in that file pass 26.5. */
import { execFile, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { expect, test } from "../harness/fixtures.ts";
import { LEAF, REPO_ROOT } from "../harness/session.ts";

const leafBun = (env: NodeJS.ProcessEnv): string =>
  execFileSync(LEAF, ["--root"], {
    env: { ...env, BUN_OPTIONS: "--print process.execPath" },
    encoding: "utf8",
  }).trim();

const OLD = "playwright@1.59.0";
/** How far apart, in CSS pixels, two boxes may be before someone would see it. */
const SEEN = 2;
/** The few presses that open the most of what Leaf draws, by their names in
 *  `dev/ts/lib/states/`. */
const PRESSED = [
  "triage-anchored-comment-box-long", // a long comment on selected words
  "drawing-comment", // a comment on a drawing, in the gallery of widgets
  "walkthrough-diff-comment", // a comment on a diff's line
  "plan-card-reply-long", // a long reply in a thread
  "thread-choice-hints-card", // a choice asked in a thread
  "plan-more", // the menu
  "ship-threads", // Threads
  "hub-choice-answered", // a choice answered
  "playground-sent", // a playground's form sent
];

interface Part {
  readonly box: readonly [x: number, y: number, width: number, height: number];
  readonly showing: number;
}
type Parts = Readonly<Record<string, Part>>;

/** Each part that is missing from one build, has another size, or stands elsewhere in the
 *  part around it. A part that only grew with one inside it goes unsaid, and those that
 *  only moved come last, since a resized one pushes what follows it. In each group the
 *  largest difference comes first. */
function differences(old: Parts, now: Parts): string[] {
  const said = ({ box }: Part) => {
    const [x, y, width, height] = box.map(Math.round);
    return `${width}x${height} at (${x}, ${y})`;
  };
  const found: { onlyMoved: boolean; amount: number; words: string }[] = [];
  // How the parts directly inside each part changed size.
  const resizes = new Map<string, Set<string>>();
  const depth = (key: string) => key.split(" > ").length;
  const outside = (key: string) => key.slice(0, Math.max(0, key.lastIndexOf(" > ")));
  const shows = new Set(
    [old, now].flatMap((build) =>
      Object.keys(build).filter((key) => build[key]!.showing > SEEN),
    ),
  );
  for (const key of [...shows].sort((a, b) => depth(b) - depth(a))) {
    const [was, is] = [old[key], now[key]];
    // The nearest part around it that shows in either build. One that shows in only one
    // of them is told as missing, with everything in it.
    let around = outside(key);
    while (around && !old[around] && !now[around]) around = outside(around);
    if (around && !(old[around] && now[around])) continue;
    if (!was || !is) {
      const part = (was ?? is)!;
      found.push({
        onlyMoved: false,
        amount: Math.max(part.box[2], part.box[3]),
        words: `${key}: missing from ${was ? "the newest build" : "the old Safari"}, and ${said(part)} in the other`,
      });
      continue;
    }
    const off = (at: number) => was.box[at]! - is.box[at]!;
    const offAround = (at: number) =>
      around ? old[around]!.box[at]! - now[around]!.box[at]! : 0;
    const moved = Math.min(
      Math.max(Math.abs(off(0)), Math.abs(off(1))),
      Math.max(Math.abs(off(0) - offAround(0)), Math.abs(off(1) - offAround(1))),
    );
    let resized = Math.max(Math.abs(off(2)), Math.abs(off(3)));
    if (resized > SEEN) {
      const size = `${Math.round(off(2))}x${Math.round(off(3))}`;
      resizes.set(around, (resizes.get(around) ?? new Set()).add(size));
      if (resizes.get(key)?.has(size)) resized = 0;
    }
    if (Math.max(resized, moved) > SEEN)
      found.push({
        onlyMoved: resized <= SEEN,
        amount: resized > SEEN ? resized : moved,
        words: `${key}: ${said(was)} in the old Safari, ${said(is)} in the newest`,
      });
  }
  return found
    .sort((a, b) => Number(a.onlyMoved) - Number(b.onlyMoved) || b.amount - a.amount)
    .map(({ words }) => words);
}

test(
  "the oldest Safari draws what the newest WebKit draws",
  { tag: "@network" },
  async ({ browserName, isolatedSession }, testInfo) => {
    test.skip(browserName !== "chromium", "starts the two WebKits itself");
    test.skip(process.platform === "darwin", "Linux shows the faults, on more runners");
    // Eighteen pages to build, serve and drive.
    test.slow();
    const run = promisify(execFile);
    const root = testInfo.outputPath("playwright");
    await run("npm", ["install", "--prefix", root, OLD]);
    const older = path.join(root, "node_modules", "playwright");
    await run(process.execPath, [path.join(older, "cli.js"), "install", "webkit"], {
      // Without this, Playwright removes browsers it thinks no checkout uses.
      env: { ...process.env, PLAYWRIGHT_SKIP_BROWSER_GC: "1" },
    });

    // Has the old build's process resolve Playwright to the older one.
    const olderModules = testInfo.outputPath("older.json");
    fs.writeFileSync(
      olderModules,
      JSON.stringify({
        compilerOptions: {
          paths: {
            "playwright/test": [path.join(older, "test.js")],
            "playwright-core": [path.join(path.dirname(older), "playwright-core")],
          },
        },
      }),
    );
    const [old, now] = [testInfo.outputPath("old"), testInfo.outputPath("newest")];
    await Promise.all(
      [
        { out: old, options: [`--tsconfig-override=${olderModules}`] },
        { out: now, options: [] },
      ].map(async ({ out, options }) => {
        fs.mkdirSync(out);
        await run(
          leafBun(isolatedSession.env),
          [
            ...options,
            path.join(REPO_ROOT, "dev", "ts", "drawn-parts.ts"),
            out,
            ...PRESSED,
          ],
          { cwd: REPO_ROOT },
        ).catch(({ message, stdout }: Error & { stdout: string }) => {
          throw new Error(`${message}\n${stdout}`);
        });
      }),
    );

    for (const name of PRESSED) {
      const read = (out: string) =>
        JSON.parse(fs.readFileSync(path.join(out, `${name}.json`), "utf8")) as {
          readonly version: string;
          readonly parts?: Parts;
          readonly error?: string;
        };
      const [was, is] = [read(old), read(now)];
      expect(was.version).not.toBe(is.version);
      const wrong =
        was.parts && is.parts
          ? differences(was.parts, is.parts)
          : [
              ...(was.error ? [`the old build failed on the way: ${was.error}`] : []),
              ...(is.error ? [`the newest build failed on the way: ${is.error}`] : []),
            ];
      if (wrong.length > 0)
        for (const [build, out] of Object.entries({ old, newest: now }))
          for (const picture of [`${name}.window.png`, `${name}.page.png`])
            await testInfo.attach(`${build}-${picture}`, {
              path: path.join(out, picture),
            });
      expect.soft(wrong, name).toEqual([]);
    }
  },
);
