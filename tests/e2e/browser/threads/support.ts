/** Shared thread fixtures, seeding helpers, route gates, and surface drivers for
 *  `tests/e2e/browser/threads/`. */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import type { Locator, Page } from "playwright/test";
import { PANEL_THREAD } from "../../harness/actions.ts";
import { expect } from "../../harness/fixtures.ts";
import {
  leafPage,
  runLeaf,
  type ServedPage,
  type ServeFixture,
} from "../../harness/serve.ts";
import { exampleMediaDir, REPO_ROOT, VENV_PYTHON } from "../../harness/session.ts";
import {
  evaluateProbe,
  goToVersions,
  panelControl,
  panelSettled,
  pressVisible,
} from "../../harness/waits.ts";

export const PANEL_REPLY = '.lf-fp-field leaf-text[name="reply"]';
export const PANEL_NEWS = ".lf-fp-head .lf-thread-news";
export const SEAT = ".lf-test-threads";
export const LANDING_WORDS =
  "This message has enough words in it to wrap over several lines in the panel, " +
  "so that a thread of a dozen of them is taller than the list's scrollport. ";
export const SEAT_WORDS =
  "This is a longer message that wraps onto a second line at a normal reading " +
  "width, so a thread of a dozen of them is taller than a short window.";
export const SEAT_FILLER = Array.from(
  { length: 40 },
  (_, n) => `<p>Filler paragraph ${n}, long enough to occupy a line of reading.</p>`,
).join("");

export const SEATED_QUESTION_PAGE = leafPage(
  "seated question",
  `<h1 id="h">Three jobs</h1><lf-test-plan id="hub" label="Before the frost"><lf-test-task id="jobs" status="active" talk><strong>Which jobs are worth starting?</strong> The mounts came down in January, the bird bath froze eleven mornings, and the camera is still in its box.</lf-test-task></lf-test-plan>`,
);

export const THREAD_DIFF_PAGE = leafPage(
  "thread-diff",
  `<h1 id="cd-h">Bracket order</h1><p id="cd-lede">The south pair is up and drawing traffic.</p><lf-test-plan id="cd-command" label="Bracket extras"><lf-test-task id="cd-q" status="active" talk><strong>Which extras go in?</strong><p>Choose between a seed tray and a second pole.</p></lf-test-task></lf-test-plan>`,
);

export const byEvent = (scope: Page | Locator, id: string) =>
  scope.locator(`.lf-msg[data-lf-event="${id}"]`);
export const marginCard = (page: Page, root: string) =>
  page.locator(`.lf-margin-preview .lf-page-thread[data-lf-thread="${root}"]`);
export const panelThread = (page: Page, root: string) =>
  page.locator(`${PANEL_THREAD}[data-lf-thread="${root}"]`);
export const markerFor = (page: Page, id: string) =>
  page.locator(`[data-lf-margin-for="${id}"] .lf-margin-marker`);
export const expectClose = (a: number, b: number, tol: number) =>
  expect(Math.abs(a - b)).toBeLessThanOrEqual(tol);

export const widgetFiles = (
  tag: string,
  decl: Readonly<Record<string, unknown>>,
  fixture: string,
): Record<string, string> => ({
  "page/registry.json": JSON.stringify({ [tag]: decl }),
  [`page/widgets/${tag}.js`]: fs.readFileSync(
    path.join(REPO_ROOT, "tests", "fixtures", "widgets", fixture),
    "utf8",
  ),
});

/** A page whose widget draws some items only in some months (`month-items.ts`). */
export async function serveMonthItems(
  serve: ServeFixture,
  tag = "lf-month-items",
): Promise<ServedPage> {
  const served = await serve(
    leafPage("Beds", `<h1 id="t">Beds</h1><${tag} id="beds" source="plan"></${tag}>`),
    {
      files: widgetFiles(
        tag,
        {
          description: "Items by month.",
          attributes: { required: ["id"] },
          content: "empty",
          inputs: {
            plan: { contract: "text-document", source: "source", property: "plan" },
          },
          example: `<${tag} id="example"></${tag}>`,
        },
        "month-items.js",
      ),
    },
  );
  await served.setData("plan", "Pears, a plum and a fig.");
  return served;
}

export const VERDICT_FILES = widgetFiles(
  "lf-verdict",
  {
    description: "A proposal settled with one press and talked over in a seat.",
    attributes: { properties: { asks: { type: "boolean" } }, required: ["id"] },
    content: "markup",
    verbs: {
      settle: {
        detail: {
          properties: { answer: { type: "string", enum: ["yes", "no"] } },
          required: ["answer"],
        },
        unit: "widget",
      },
    },
    awaits: { value: "settle", when: { asks: [true] } },
    example: '<lf-verdict id="verdict-example" asks>Ship it?</lf-verdict>',
  },
  "seated-ask.js",
);

export const waitNavIdle = (page: Page) =>
  page.waitForFunction(
    () =>
      (window as Window & { navigation?: { transition: unknown } }).navigation
        ?.transition === null,
  );

interface MotionWin extends Window {
  __lfAnim?: typeof Element.prototype.animate;
  __lfHeld?: Animation[];
}

export const hasBlockAnim = (loc: Locator) =>
  loc.evaluate((n) =>
    n
      .getAnimations()
      .some((a) =>
        (a.effect as KeyframeEffect | null)
          ?.getKeyframes()
          .some((k) => "blockSize" in k),
      ),
  );

export const holdMotion = (page: Page) =>
  page.evaluate(() => {
    const w = window as MotionWin;
    w.__lfHeld = [];
    const inner = (w.__lfAnim = Element.prototype.animate);
    Element.prototype.animate = function (...args) {
      const m = inner.apply(this, args);
      if (
        m.timeline !== document.timeline ||
        m.effect?.getComputedTiming().endTime === Infinity
      ) {
        return m;
      }
      m.pause();
      m.currentTime = 0;
      w.__lfHeld!.push(m);
      void m.finished.then(
        () => {
          const i = w.__lfHeld!.indexOf(m);
          if (i >= 0) w.__lfHeld!.splice(i, 1);
        },
        () => {},
      );
      return m;
    };
  });

export const releaseMotion = (page: Page) =>
  page.evaluate(() => {
    const w = window as MotionWin;
    if (w.__lfAnim) Element.prototype.animate = w.__lfAnim;
    w.__lfHeld?.splice(0).forEach((a) => a.play());
  });

export function optionsGroup(
  gid: string,
  label: string,
  oid: string,
  items: readonly (readonly [string, string, string?])[],
): string {
  const opts = items
    .map(
      ([id, b, l]) =>
        `<lf-option id="${id}"${l ? ` label="${l}"` : ""}>${b}</lf-option>`,
    )
    .join("");
  return `<lf-group id="${gid}" label="${label}">\n<h3 id="${gid}-h">${label}</h3><lf-options id="${oid}">${opts}</lf-options></lf-group>`;
}

export function appendComment(
  served: ServedPage,
  text: string,
  extra?: Readonly<Record<string, unknown>>,
): string {
  const author = extra?.["author"] === "agent" ? "agent" : "user";
  return served.appendEvent({
    kind: "comment",
    author,
    ...(author === "agent" ? { agent: "Claude" } : {}),
    revision: 1,
    text,
    ...extra,
  }).id;
}

export const appendUserReply = (served: ServedPage, parent: string, text: string) =>
  served.appendEvent({ kind: "reply", author: "user", parent, revision: 1, text });

export function appendAgentReply(
  served: ServedPage,
  parent: string,
  text: string,
  extra?: Readonly<{
    markup?: string;
    responds?: string;
    question?: boolean;
    ephemeral?: boolean;
  }>,
) {
  const { markup, ...rest } = extra ?? {};
  return served.appendEvent({
    kind: "reply",
    author: "agent",
    agent: "Codex",
    session: "playwright-summary",
    parent,
    revision: 1,
    text: markup ? `${text}\n\n${markup}` : text,
    ...rest,
  });
}

export function appendEdit(
  served: ServedPage,
  message: string,
  text: string,
  author: "agent" | "user" = "agent",
) {
  return served.appendEvent({
    kind: "edit",
    author,
    ...(author === "agent"
      ? { agent: "Codex", session: "playwright-summary" }
      : { base: message }),
    message,
    text,
  });
}

export async function summarizeThread(
  dir: string,
  first: string,
  last: string,
  text: string,
  env: NodeJS.ProcessEnv,
  label?: string,
): Promise<{ readonly id: string }> {
  const args = [
    "thread",
    "summarize",
    dir,
    "--from",
    first,
    "--through",
    last,
    "--text",
    text,
  ];
  if (label !== undefined) args.push("--label", label);
  return JSON.parse(await runLeaf(args, env)) as { readonly id: string };
}

/** Wait until the margin card has stopped moving. */
export const cardAtRest = (page: Page) =>
  expect
    .poll(() => evaluateProbe<boolean>(page, "restingIn", ".lf-margin-preview"))
    .toBe(true);

export async function openMarginCard(page: Page, root: string, anchor: string) {
  await markerFor(page, anchor).click();
  const card = marginCard(page, root);
  await expect(card).toBeVisible();
  return card;
}

export async function showHeldNews(card: Locator): Promise<void> {
  const notice = card.locator(".lf-thread-news");
  await expect(notice).toBeVisible();
  await notice.evaluate((n) => (n as HTMLElement).click());
  await expect(notice).toHaveCount(0);
}

/** Enter the screenshot tool through the Leaf menu and wait for it to dim the page and
 *  for the panel to fold to its row. Where it is `nested` in a standing Design mode,
 *  which a press on the Leaf icon would end, the menu is the one behind Versions. */
export async function openCaptureArea(page: Page, nested = false): Promise<Locator> {
  if (nested) {
    await goToVersions(page);
    await page.keyboard.press("Escape");
  }
  await pressVisible(
    page,
    await panelControl(page, "command:capture.area.open", "annotate"),
  );
  const surface = page.getByRole("region", { name: "Capture area", exact: true });
  await expect(surface).toBeVisible();
  await expect(surface.locator(".lf-region-selection")).toBeHidden();
  await panelSettled(page, false);
  return surface;
}

export const seatPatch = (filePath = "app.py"): string =>
  `diff --git a/${filePath} b/${filePath}\n--- a/${filePath}\n+++ b/${filePath}\n@@ -1 +1 @@\n-return "old"\n+return "new"\n`;

export const SEAT_DIFF = seatPatch();

/** Lazily read a cached example media file at test time (never at module load). */
export function exampleMediaBytes(filename: string): Buffer {
  return fs.readFileSync(path.join(exampleMediaDir(), filename));
}

const CLAIM_CODEX_PY = `import os, secrets, sys
from pathlib import Path
from leaf.base import harness, leases, service, sessions, state
from leaf.records import transaction
from leaf.records.event_contracts import hand_over
d = Path(sys.argv[1])
turn = {"turn": "turn-1", "turn_opened": state.now_iso(), "turn_closed": None}
s = sessions.write_session({**sessions.ensure_session("codex-thread", {"pid": os.getpid()}), **turn})
service.publish_claim(d, {"page": str(d.resolve()), "id": "codex-thread", "harness": harness.HARNESSES["codex"].name, "agent": "Codex", "cwd": str(Path.cwd()), "ts": state.now_iso(), "generation": s["generation"], "acquisition": secrets.token_hex(16)})
lp = leases.waiter_lease_path(d, service.page_claim(d)["id"])
lease = leases.take_wait_lease(lp)
assert lease
with transaction.PageTransaction(d) as tx: hand_over(tx)
print("ready", flush=True)
sys.stdin.read()`;

/** Hold a live Codex claim and wait lease on `pageDir` while `body` runs. */
export async function withCodexClaim(
  pageDir: string,
  env: NodeJS.ProcessEnv,
  body: () => Promise<void>,
): Promise<void> {
  const child = spawn(VENV_PYTHON, ["-P", "-c", CLAIM_CODEX_PY, pageDir], {
    cwd: REPO_ROOT,
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const errChunks: string[] = [];
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk: string) => errChunks.push(chunk));
  const exited = new Promise<number | null>((resolve) =>
    child.once("exit", (code) => resolve(code)),
  );
  const lines = readline.createInterface({ input: child.stdout });
  await new Promise<void>((resolve, reject) => {
    lines.once("line", (line) =>
      line.trim() === "ready" ? resolve() : reject(new Error(line)),
    );
    child.once("error", reject);
    void exited.then((code) =>
      reject(new Error(`claimForCodex (${String(code)}):\n${errChunks.join("")}`)),
    );
  });
  lines.close();
  try {
    await body();
  } finally {
    child.stdin.end();
    await exited;
  }
}

/** Enter Draw mode at the stroke's start, then draw it across `target`'s box. */
export async function drawOver(
  page: Page,
  target: Locator,
  stroke: readonly (readonly [number, number])[] = [
    [0.22, 0.62],
    [0.5, 0.25],
    [0.78, 0.62],
  ],
): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const [start, ...rest] = stroke.map(
    ([x, y]) =>
      [Math.round(box.x + box.width * x), Math.round(box.y + box.height * y)] as const,
  );
  await page.mouse.move(...start!);
  await page.keyboard.press("w");
  await expect(page.locator("html")).toHaveAttribute("data-lf-draw-mode", "");
  await page.mouse.down();
  for (const point of rest) await page.mouse.move(...point, { steps: 8 });
  await page.mouse.up();
}

/** Serve a diff long enough for its file header to stick, with a comment on its first added line. */
export async function longDiffThread(
  serve: ServeFixture,
  lead = "",
): Promise<{ readonly served: ServedPage; readonly root: string }> {
  const lines = Array.from({ length: 78 }, (_, i) => ` line ${i + 2}\n`).join("");
  const served = await serve(
    leafPage(
      "a long diff thread",
      `<h1 id="title">Review</h1>${lead}<lf-diff id="patch" source="review-patch"></lf-diff><p>Reading the paragraph after the diff.</p>`,
    ),
  );
  await served.setData(
    "review-patch",
    "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1,79 +1,79 @@\n" +
      `-return "old"\n+return "new"\n${lines}`,
  );
  const root = appendComment(served, "Keep this check beside the changed line.", {
    anchor: {
      element: "patch",
      datum: JSON.stringify(["app.py", "new", 'return "new"']),
      source: "review-patch",
    },
  });
  return { served, root };
}

/** First drawn text box's `[left, top]` in `locator`. An editor's words are read where
 * the page opened with `MARGIN_EDITOR_ROOTS` (drafts/helpers.ts). */
export function readFirstLine(locator: Locator): Promise<readonly [number, number]> {
  return locator.evaluate((n) => {
    const { marginEditorRoots } = window as Window & {
      marginEditorRoots?: WeakMap<Element, ShadowRoot>;
    };
    const root = n.shadowRoot ?? marginEditorRoots?.get(n) ?? n;
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let t = walk.nextNode(); t; t = walk.nextNode()) {
      if (!(t as Text).data.trim()) continue;
      const range = document.createRange();
      range.selectNodeContents(t);
      const [box] = range.getClientRects();
      if (box) return [box.left, box.top] as const;
    }
    throw new Error("no drawn text in locator");
  });
}
