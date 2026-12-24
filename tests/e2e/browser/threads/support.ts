/** Shared thread fixtures, seeding helpers, route gates, and surface drivers for
 *  `tests/e2e/browser/threads/`. */
import fs from "node:fs";
import path from "node:path";
import type { Locator, Page, Route } from "playwright/test";
import { PANEL_THREAD } from "../../harness/actions.ts";
import { expect } from "../../harness/fixtures.ts";
import { leafPage, runLeaf, type ServedPage } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import { evaluateProbe } from "../../harness/waits.ts";

export const PANEL_REPLY = '.lf-fp-field leaf-text[name="reply"]';
export const PANEL_NEWS = ".lf-fp-head .lf-thread-news";
export const LANDING_WORDS =
  "This message has enough words in it to wrap over several lines in the panel, " +
  "so that a thread of a dozen of them is taller than the list's scrollport. ";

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

export async function holdMatching(
  page: Page,
  pattern: string,
  match: (r: Route) => boolean = () => true,
) {
  const queued: Route[] = [];
  const waiters: ((r: Route) => void)[] = [];
  const disposable = await page.route(pattern, (r) => {
    if (!match(r)) return r.continue();
    const wake = waiters.shift();
    if (wake) wake(r);
    else queued.push(r);
  });
  return {
    next: () =>
      queued.length
        ? Promise.resolve(queued.shift()!)
        : new Promise<Route>((w) => waiters.push(w)),
    async dispose() {
      while (queued.length)
        await queued
          .shift()!
          .continue()
          .catch(() => {});
      if (!page.isClosed()) await disposable.dispose().catch(() => {});
    },
  };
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
