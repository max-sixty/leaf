/** How an agent's replies draw in a thread: an answer taking the working message's
 *  place, the working message while the agent works, what an answer's head says it
 *  leaves, and the widgets its markup carries. */
import { execFile, spawn } from "node:child_process";
import readline from "node:readline";
import { promisify } from "node:util";
import { devices, type Locator, type Page } from "playwright/test";
import type * as ThreadsAgentReplies from "../../../in_page/threads_agent_replies.ts";
import {
  openPanelThread,
  openQuestions,
  threadRow,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import { PANEL_PAGE } from "../../harness/pages.ts";
import {
  leafPage,
  LONG_PAGE,
  runLeaf,
  type ServeFixture,
} from "../../harness/serve.ts";
import { REPO_ROOT, SERVED_TIMEOUT_MS, VENV_PYTHON } from "../../harness/session.ts";
import {
  holdMatching,
  openPage,
  panelSettled,
  panelView,
  previewParts,
  rendered,
  resized,
  scrollSettled,
  sending,
  told,
} from "../../harness/waits.ts";
import {
  appendAgentReply,
  appendComment,
  appendEdit,
  appendUserReply,
  byEvent,
  hasBlockAnim,
  holdMotion,
  marginCard,
  markerFor,
  openMarginCard,
  optionsGroup,
  PANEL_NEWS,
  PANEL_REPLY,
  panelThread,
  SEAT_FILLER,
  SEATED_QUESTION_PAGE,
  THREAD_DIFF_PAGE,
} from "./support.ts";

const execFileAsync = promisify(execFile);
const threadsAgentReplies = inPage<typeof ThreadsAgentReplies>(
  "tests/in_page/threads_agent_replies.js",
);
const { defaultBrowserType: _webkitType, ...IPHONE_15 } = devices["iPhone 15"];
const CODEX = { agent: "Codex", session: "codex-thread" } as const;

const REHEARSAL_PAGE = leafPage(
  "Rehearsal report",
  '<h1 id="title">Rehearsal report</h1><p id="result">The backfill copied 310 million rows without errors.</p>',
);

const expectQuestions = (p: Page, count: number) =>
  expect(p.locator(".lf-fp-badge")).toHaveText(count ? String(count) : "");

const leafJson = async <T>(
  args: readonly string[],
  env: NodeJS.ProcessEnv,
): Promise<T> => JSON.parse(await runLeaf(args, env)) as T;

async function runPy<T>(
  code: string,
  env: NodeJS.ProcessEnv,
  args: readonly string[] = [],
): Promise<T> {
  const { stdout } = await execFileAsync(VENV_PYTHON, ["-P", "-c", code, ...args], {
    cwd: REPO_ROOT,
    env,
    timeout: SERVED_TIMEOUT_MS,
    maxBuffer: 16 * 1024 * 1024,
  });
  return JSON.parse(stdout) as T;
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

async function withCodexClaim(
  pageDir: string,
  env: NodeJS.ProcessEnv,
  body: (
    codexSay: (
      address: Readonly<Record<string, string>>,
      text: string,
      opts?: Omit<ReplyOpts, "identity">,
    ) => Promise<PostedReply>,
  ) => Promise<void>,
): Promise<void> {
  const child = spawn(VENV_PYTHON, ["-P", "-c", CLAIM_CODEX_PY, pageDir], {
    cwd: REPO_ROOT,
    env,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const errChunks: string[] = [];
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (c: string) => errChunks.push(c));
  const exited = new Promise<number | null>((r) => child.once("exit", (c) => r(c)));
  const lines = readline.createInterface({ input: child.stdout });
  await new Promise<void>((resolve, reject) => {
    lines.once("line", (l) =>
      l.trim() === "ready" ? resolve() : reject(new Error(l)),
    );
    child.once("error", reject);
    void exited.then((c) =>
      reject(new Error(`claimForCodex (${String(c)}):\n${errChunks.join("")}`)),
    );
  });
  lines.close();
  try {
    await body((address, text, opts) =>
      postReply(pageDir, address, text, env, { ...opts, identity: CODEX }),
    );
  } finally {
    child.stdin.end();
    await exited;
  }
}

interface PostedReply {
  readonly id: string;
  readonly ts: string;
}

type ReplyOpts = Readonly<{
  done?: boolean;
  ephemeral?: boolean;
  question?: boolean;
  task?: Readonly<Record<string, unknown>>;
  running?: string;
  identity?: Readonly<{ agent: string; session: string }>;
}>;

const postReply = (
  pageDir: string,
  address: Readonly<Record<string, string>>,
  text: string,
  env: NodeJS.ProcessEnv,
  opts?: ReplyOpts,
) =>
  runPy<PostedReply>(
    "import json, sys; from pathlib import Path; from leaf.agents import thread; " +
      "p = json.loads(sys.argv[1]); print(json.dumps(thread.post_reply(Path(p['d']), p['a'], p['t'], **p['o'])))",
    env,
    [JSON.stringify({ d: pageDir, a: address, t: text, o: opts ?? {} })],
  );

async function openSeatedJobs(
  page: Page,
  serve: ServeFixture,
  text: string,
  extra?: Readonly<Record<string, unknown>>,
) {
  const served = await serve(SEATED_QUESTION_PAGE);
  const root = appendComment(served, text, { anchor: { element: "jobs" }, ...extra });
  return {
    served,
    root,
    open: async () => {
      await openPage(page, served.url);
      await resized(page, 390, 900);
      return page.locator("#jobs .lf-page-thread");
    },
  };
}

async function runNewStepInWrittenThread(
  page: Page,
  serve: ServeFixture,
  env: NodeJS.ProcessEnv,
  scrolls: boolean,
): Promise<void> {
  const html = scrolls
    ? SEATED_QUESTION_PAGE.replace("</lf-test-plan>", `</lf-test-plan>${SEAT_FILLER}`)
    : SEATED_QUESTION_PAGE;
  const served = await serve(html);
  const root = appendComment(served, "Which job comes first?", {
    anchor: { element: "jobs" },
  });
  await postReply(served.pageDir, { responds: root }, "Reading the jobs.", env, {
    ephemeral: true,
  });
  await openPage(page, served.url);
  await resized(page, 390, 900);
  const thread = page.locator("#jobs .lf-page-thread");
  const words = thread.locator(".lf-thread-working-words");
  await expect(words).toHaveText("Reading the jobs");
  const editor = thread.locator("leaf-text");
  await writeField(editor, "Start with the mounts.");
  await rendered(page);
  expect(
    await page.evaluate(() => document.scrollingElement!.scrollHeight > innerHeight),
  ).toBe(scrolls);
  const before = (await editor.boundingBox())!;

  await postReply(
    served.pageDir,
    { responds: root },
    "Comparing the mounts, the bird bath and the camera against the frost dates, and what each one needs before it can start.",
    env,
    { ephemeral: true },
  );
  await told(page);
  await expect(words).toContainText("what each one needs before it can start");
  await expect(thread.locator(".lf-thread-news")).toHaveCount(0);
  await rendered(page);
  await expect(editor).toBeFocused();
  const moved = (await editor.boundingBox())!.y - before.y;
  if (scrolls) expect(Math.abs(moved)).toBeLessThanOrEqual(0.5);
  else expect(moved).toBeGreaterThan(0);
}

test("an idle card replaces progress with the answer", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const root = appendComment(served, "Record the release", {
    anchor: { element: "h-how" },
  });
  await withCodexClaim(served.pageDir, isolatedSession.env, async (codexSay) => {
    await codexSay({ responds: root }, "Checking the board", { ephemeral: true });
    await openPage(page, served.url);
    const thread = await openMarginCard(page, root, "h-how");
    await expect(thread.locator(".lf-thread-working")).toContainText(
      "Checking the board",
    );
    const opening = thread.locator(".lf-msg").first();
    const resting = await opening.boundingBox();
    await codexSay({ responds: root }, "Recorded the release on the board.");
    await told(page);
    await expect(
      thread.locator(".lf-msg[data-lf-author=agent]:visible .lf-msg-text"),
    ).toHaveText("Recorded the release on the board.");
    await expect(thread.locator(".lf-thread-checkpoint")).toHaveCount(0);
    await expect(thread.locator(".lf-thread-news")).toHaveCount(0);
    expect(await opening.boundingBox()).toEqual(resting);
  });
});

// Only "scrolls" is watched for shifts: on the short page the draft moves with no input,
// which the rule accepts where the page has no scroll to give.
test("a new step shows at once in the thread being written in (scrolls)", async ({
  isolatedSession,
  page,
  serve,
}) => {
  await runNewStepInWrittenThread(page, serve, isolatedSession.env, true);
});

test.describe("agent replies", () => {
  test.use({ watchShifts: false });

  for (const section of [null, "title"] as const) {
    test(`a plain agent question can be opened and answered (${section ?? "page"})`, async ({
      isolatedSession,
      page,
      serve,
    }) => {
      const served = await serve(REHEARSAL_PAGE);
      const question = "Which meeting should the invitation be for?";
      const root = await leafJson<{ id: string; anchor?: { element?: string } }>(
        [
          "thread",
          "create",
          served.pageDir,
          "--title",
          "Meeting details",
          "--text",
          question,
          ...(section ? ["--element", section] : []),
        ],
        isolatedSession.env,
      );
      await openPage(page, served.url);
      let card: Locator;
      let reply: Locator;
      if (section) {
        expect(root.anchor?.element).toBe(section);
        card = await openMarginCard(page, root.id, section);
        reply = card.locator(".lf-thread-reply leaf-text");
      } else {
        expect("anchor" in root).toBe(false);
        await expect(page.locator('[data-lf-margin-for="title"]')).toHaveCount(0);
        card = await openPanelThread(page, root.id);
        reply = page.locator(PANEL_REPLY);
      }
      await expect(card.getByText(question, { exact: true })).toBeVisible();
      await writeField(reply, "Thursday's review");
      await expect(reply).toHaveJSProperty("value", "Thursday's review");
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await panelSettled(page, false);

      await page.keyboard.press("Shift+t");
      await expect(card.getByText(question, { exact: true })).toBeVisible();
      await page.keyboard.press("c");
      await expect(reply).toBeFocused();
      await expect(reply).toHaveJSProperty("value", "Thursday's review");
      await sending(page, "the meeting answer", () =>
        page.keyboard.press("ControlOrMeta+Enter"),
      );
      await expect(card.getByText("Thursday's review", { exact: true })).toBeVisible();
      const answer = (await served.readEvents()).find(
        (e) => e.kind === "reply" && e["author"] === "user",
      );
      expect(answer?.["parent"]).toBe(root.id);
    });
  }

  for (const anchor of ["page", "title", "removed"] as const) {
    test(`Questions opens a message question and accepts an answer (${anchor})`, async ({
      isolatedSession,
      page,
      serve,
    }) => {
      const served = await serve(REHEARSAL_PAGE);
      const env = isolatedSession.env;
      const root = await leafJson<{ id: string }>(
        [
          "thread",
          "create",
          served.pageDir,
          "--title",
          "Rehearsal report",
          "--text",
          "The rehearsal is complete.",
          ...(anchor !== "page" ? ["--element", "title"] : []),
        ],
        env,
      );
      const question = "Which production maintenance window did you book?";
      const message = await leafJson<{ id: string }>(
        ["thread", "reply", served.pageDir, root.id, "--question", "--text", question],
        env,
      );
      if (anchor === "removed") {
        await served.publish(
          2,
          REHEARSAL_PAGE.replace('<h1 id="title">Rehearsal report</h1>', ""),
          "Remove the old heading",
        );
      }
      await openPage(page, served.url);
      await expectQuestions(page, 1);
      await openQuestions(page);
      const row = page.locator('.lf-fp-work-item[data-lf-list="user"]');
      await expect(row).toContainText(question);
      await expect(
        row.getByRole("button", { name: "Reply", exact: true }),
      ).toBeVisible();
      await row.getByRole("button", { name: "Show", exact: true }).click();
      const shown = page.locator(
        `.lf-page-thread:visible .lf-msg[data-lf-event="${message.id}"]`,
      );
      await expect(shown).toBeVisible();
      await expect(shown).toContainText("Waiting on me");
      await page.keyboard.press("Escape");
      await page.keyboard.press("Escape");
      await panelSettled(page, false);
      await page.keyboard.press("q");
      await expect(shown).toBeVisible();
      await page.keyboard.press("c");
      const reply = page.locator("leaf-text:focus");
      await expect(reply).toBeFocused();
      await writeField(reply, "02:00–02:40 UTC on Thursday");
      await sending(page, "the maintenance window", () =>
        page.keyboard.press("ControlOrMeta+Enter"),
      );
      await expectQuestions(page, 0);
      expect(
        (await served.readEvents()).some(
          (e) =>
            e.kind === "reply" &&
            e["author"] === "user" &&
            e["text"] === "02:00–02:40 UTC on Thursday",
        ),
      ).toBe(true);
    });
  }

  test("an agent's edit draws the island its words hold in the same message", async ({
    page,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE);
    const root = appendComment(served, "Answer me here");
    const reply = appendAgentReply(served, root, "Looking at it now.");
    await openPage(page, served.url);
    const thread = await openPanelThread(page, root);
    const message = byEvent(thread, reply.id);
    await expect(message.locator(".lf-msg-text")).toHaveText("Looking at it now.");
    await page.evaluate((id) => {
      Object.assign(window, {
        __drawnMessage: document.querySelector(
          `.lf-fp-view .lf-msg[data-lf-event="${id}"]`,
        ),
      });
    }, reply.id);

    const ask = (choice: string, label: string) =>
      optionsGroup("reply-ask", "Use this answer?", choice, [[`${choice}-now`, label]]);
    const edit = async (text: string, shows: string) => {
      appendEdit(served, reply.id, text);
      await told(page);
      const notice = page.locator(`${PANEL_NEWS}:not([hidden])`);
      await expect(
        notice.or(message.locator(".lf-msg-text", { hasText: shows })).first(),
      ).toBeVisible();
      if ((await notice.count()) > 0) await notice.click();
      await expect(message.locator(".lf-msg-text")).toContainText(shows);
    };

    await edit(
      `The complete answer.\n\n${ask("reply-choice", "Use it now")}`,
      "complete",
    );
    await expect(message.locator("#reply-choice")).toHaveCount(1);
    await edit(
      `The complete edited answer.\n\n${ask("reply-later", "Use it later")}`,
      "edited",
    );
    await expect(message.locator("#reply-later")).toContainText("Use it later");
    await expect(page.locator("#reply-choice")).toHaveCount(0);
    expect(
      await page.evaluate(
        (id) =>
          Reflect.get(window, "__drawnMessage") ===
          document.querySelector(`.lf-fp-view .lf-msg[data-lf-event="${id}"]`),
        reply.id,
      ),
    ).toBe(true);
    await edit("Withdrawn: the plan changed.", "Withdrawn");
    await expect(message.locator(".lf-msg-text")).toHaveText(
      "Withdrawn: the plan changed.",
    );
    await expect(page.locator("#reply-later")).toHaveCount(0);
  });

  test("an idle card settles when a shorter answer replaces tall progress", async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE);
    const root = appendComment(served, "Check release.", {
      anchor: { element: "h-how" },
    });
    await withCodexClaim(served.pageDir, isolatedSession.env, async (codexSay) => {
      await codexSay(
        { responds: root },
        "Checking the deployment manifest across all three staging clusters and comparing " +
          "every recorded revision hash against the release branch before reporting back " +
          "with a concise single-line summary for the maintainer",
        { ephemeral: true },
      );
      await openPage(page, served.url);
      await page.emulateMedia({ reducedMotion: "no-preference" });
      await resized(page, 1440, 900);
      const thread = await openMarginCard(page, root, "h-how");
      await expect(thread.locator(".lf-thread-working")).toBeVisible();
      const opening = thread.locator(".lf-msg").first();
      const resting = await opening.boundingBox();
      const beforeReply = (await thread.locator(".lf-thread-reply").boundingBox())!;

      await holdMotion(page);
      const reply = await codexSay({ responds: root }, "Done.");
      await told(page);
      const answer = byEvent(thread, reply.id);
      await expect(answer).toBeVisible();
      await rendered(page);
      expect(await hasBlockAnim(answer)).toBe(false);
      expect(await opening.boundingBox()).toEqual(resting);
      expect((await thread.locator(".lf-thread-reply").boundingBox())!.y).toBeLessThan(
        beforeReply.y - 20,
      );
    });
  });

  for (const place of ["phone", "desktop"] as const) {
    test(
      `an answer replacing progress keeps the reader's place (${place})`,
      { tag: "@webkit" },
      async ({ browser, isolatedSession, serve }) => {
        const served = await serve(LONG_PAGE);
        const root = appendComment(served, "Is seven years right?");
        appendAgentReply(
          served,
          root,
          "Each country sets its own period. ".repeat(150),
        );
        const page = await openPage(
          await browser.newPage(
            place === "phone" ? IPHONE_15 : { viewport: { width: 1440, height: 900 } },
          ),
          served.url,
        );
        await page.emulateMedia({ reducedMotion: "reduce" });
        let view: Locator;
        if (place === "phone") {
          await rendered(page);
          const host = page.locator(".lf-floating-panel");
          const leaf = page.locator(".lf-fp-leaf");
          if ((await host.getAttribute("data-lf-open")) === null) {
            await leaf.tap();
            if ((await host.getAttribute("data-lf-open")) === null) await leaf.tap();
          }
          const tab = page
            .locator(".lf-fp-controls .lf-fp-filters button")
            .filter({ hasText: "Threads" });
          if ((await host.getAttribute("data-lf-open")) !== "threads") await tab.tap();
          await page.locator(panelView("threads")).waitFor();
          await panelSettled(page, true, "threads");
          await page
            .locator(`${panelView("threads")} .lf-fp-thread[data-lf-key="${root}"]`)
            .tap();
          view = panelThread(page, root);
          await expect(view).toBeVisible();
          await panelSettled(page, true, "thread");
          await scrollSettled(page);
        } else {
          view = await openPanelThread(page, root);
        }
        const reply = page.locator(PANEL_REPLY);
        const newReply = view.locator(".lf-new-reply");

        const say = async (sent: string, words: string, opts?: ReplyOpts) => {
          await postReply(
            served.pageDir,
            { responds: sent },
            words,
            isolatedSession.env,
            opts,
          );
          await told(page);
          await rendered(page);
        };
        const waitAtEnd = async (words: string) => {
          await reply.click();
          await writeField(reply, words);
          await sending(page, "the turn", () =>
            page.keyboard.press("ControlOrMeta+Enter"),
          );
          const turn = view.locator(".lf-msg", { hasText: words });
          const sent = await turn.getAttribute("data-lf-event");
          expect(sent).toBeTruthy();
          await say(
            sent!,
            "Checking the plan for the countries it covers. ".repeat(3),
            {
              ephemeral: true,
            },
          );
          await expect(view.locator(".lf-thread-working")).toBeInViewport({ ratio: 1 });
          return { turn, sent: sent! };
        };

        for (const [words, answer] of [
          ["Which countries does it cover?", "None by name."],
          ["Can the plan say so?", "The plan now says so. ".repeat(120)],
        ] as const) {
          const { turn, sent } = await waitAtEnd(words);
          await say(sent, answer);
          await expect(newReply).toHaveCount(0);
          const last = view.locator(".lf-msg").last();
          if (answer.length > 100)
            await expect(last.locator(".lf-msg-body")).toBeInViewport();
          else await expect(last).toBeInViewport({ ratio: 1 });
          const [foot, shown] = [
            (await last.boundingBox())!.y,
            (await turn.boundingBox())!,
          ];
          expect((await view.boundingBox())!.y).toBeLessThanOrEqual(shown.y);
          expect(shown.y + shown.height).toBeLessThanOrEqual(foot + 0.5);
        }

        const { sent } = await waitAtEnd("And the retention rules?");
        await view.evaluate((v) => v.scrollBy(0, -30));
        await scrollSettled(page, panelView("thread"));
        const stood = await view.evaluate((v) => v.scrollTop);
        await say(sent, "The rules stand. ".repeat(120));
        await expect(view.locator(".lf-msg").last()).toContainText("The rules stand.");
        await expect(newReply).toHaveCount(0);
        expect(await view.evaluate((v) => v.scrollTop)).toBe(stood);
      },
    );
  }

  test("pending progress is the thread's working message and never unread", async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE);
    const root = appendComment(served, "Make the banner quieter", {
      anchor: { element: "h-how" },
    });
    const env = isolatedSession.env;
    await withCodexClaim(served.pageDir, env, async (codexSay) => {
      const steps: PostedReply[] = [];
      for (const text of ["Reading the banner's styles.", "Trying a lighter weight."]) {
        steps.push(await codexSay({ responds: root }, text, { ephemeral: true }));
      }
      await openPage(page, served.url);
      await openQuestions(page);
      await panelSettled(page, true, "work-list");
      await page.locator(".lf-fp-filters button").filter({ hasText: "Tasks" }).click();
      await expect(
        page.locator(
          '.lf-fp-work-item[data-lf-list="agent"] .lf-fp-work-line .lf-fp-running',
        ),
      ).toHaveText("Trying a lighter weight.");
      await expect(await threadRow(page, root)).not.toHaveAttribute(
        "data-lf-unread",
        "",
      );
      await page.locator(".lf-fp-close").click();
      await panelSettled(page, false);

      const waitInteraction = (pred: (e: Record<string, unknown>) => boolean) =>
        page.waitForResponse((res) => {
          if (!res.url().endsWith("/api/interaction") || !res.ok()) return false;
          const body = res.request().postDataJSON() as {
            entries?: Record<string, unknown>[];
          } | null;
          return Boolean(body?.entries?.some(pred));
        });

      const workingSeen = waitInteraction(
        (e) =>
          e["type"] === "reply_visible" &&
          e["input_id"] === root &&
          e["presentation_kind"] === "working_words",
      );
      await markerFor(page, "h-how").click();
      await workingSeen;
      const thread = marginCard(page, root);
      await expect(thread).toBeVisible();

      const line = thread.locator(".lf-thread-working");
      await expect(line.locator(".lf-thread-working-head b")).toHaveText("Codex");
      await expect(line.locator("time")).toHaveAttribute("datetime", steps.at(-1)!.ts);
      await expect(line.locator("time")).not.toBeEmpty();
      await expect(line.locator(".lf-thread-working-words")).toHaveText(
        "Trying a lighter weight",
      );

      const clickFlushed = waitInteraction((e) => e["type"] === "click");
      await thread.locator(".lf-msg").first().click();
      await clickFlushed;

      const obs = await runPy<Record<string, unknown>[]>(
        "import json, sys; from pathlib import Path; from leaf.log import observation_log; " +
          "print(json.dumps(observation_log.read_observations(Path(sys.argv[1]))))",
        env,
        [served.pageDir],
      );
      const feedback = obs.filter((r) => r["type"] === "reply_visible");
      expect(
        feedback.some(
          (r) =>
            r["input_id"] === root &&
            r["reply_kind"] === "work" &&
            r["presentation_kind"] === "working_words",
        ),
      ).toBe(true);
      expect(
        feedback.some(
          (r) =>
            r["input_id"] === root &&
            r["presentation_kind"] === "status_words" &&
            r["reply_id"] === steps.at(-1)!.id,
        ),
      ).toBe(true);
      const stepIds = new Set(steps.map((s) => s.id));
      expect(
        feedback.some(
          (r) =>
            r["presentation_kind"] === "message_words" &&
            stepIds.has(String(r["reply_id"] ?? "")),
        ),
      ).toBe(false);

      await expect(line).toHaveAttribute("data-lf-live", "");
      await expect(line.getByRole("button")).toHaveCount(0);
      const height = await line.evaluate((n) => n.getBoundingClientRect().height);
      steps.push(
        await codexSay(
          { responds: root },
          "Comparing the lighter weight against every banner the gallery shows, " +
            "at each width the panel takes, before and after the change.",
          { ephemeral: true },
        ),
      );
      await told(page);
      const words = line.locator(".lf-thread-working-words");
      await expect(words).toContainText("before and after the change");
      await expect(thread.locator(".lf-thread-news")).toHaveCount(0);
      expect(await words.evaluate((n) => n.scrollWidth <= n.clientWidth)).toBe(true);
      expect(
        await line.evaluate((n) => n.getBoundingClientRect().height),
      ).toBeGreaterThan(height);
      for (const step of steps) await expect(byEvent(thread, step.id)).toBeHidden();

      const answer = await codexSay(
        { responds: root },
        "Done in v4: the banner is one weight lighter.",
      );
      await told(page);
      await expect(line).toHaveCount(0);
      await expect(byEvent(thread, answer.id)).toBeVisible();
      for (const step of steps) await expect(byEvent(thread, step.id)).toBeHidden();

      appendUserReply(served, root, "And in the dark theme?");
      const proactive = await postReply(
        served.pageDir,
        { parent: root },
        "Checking the contrast in the dark theme.",
        env,
        { ephemeral: true, identity: { agent: "Claude", session: "claude-thread" } },
      );
      await told(page);
      await expect(line.locator(".lf-thread-working-head b")).toHaveText("Claude");
      await expect(line.locator("time")).toHaveAttribute("datetime", proactive.ts);
      await expect(line.locator("time")).not.toBeEmpty();
    });
  });

  test("a new step shows at once in the thread being written in (short)", async ({
    isolatedSession,
    page,
    serve,
  }) => {
    await runNewStepInWrittenThread(page, serve, isolatedSession.env, false);
  });

  test("held news says one count of all it holds", async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const { served, root, open } = await openSeatedJobs(
      page,
      serve,
      "Which job comes first?",
      { author: "agent" },
    );
    const thread = await open();
    await expect(thread).toBeVisible();
    await rendered(page);
    const expectTip = async (loc: Locator, text: string) => {
      const title = await loc.getAttribute("title");
      if (title !== null) expect(title).toContain(text);
      else expect(await previewParts(loc)).toContain(text);
    };

    await postReply(
      served.pageDir,
      { parent: root },
      "The mounts come first.",
      isolatedSession.env,
    );
    await told(page);
    const one = thread.getByRole("button", { name: "1 new", exact: true });
    await expectTip(one, "1 new reply");
    await rendered(page);
    const width = (await one.boundingBox())!.width;

    appendUserReply(served, root, "And the bird bath?");
    await told(page);
    const two = thread.getByRole("button", { name: "2 new", exact: true });
    await expectTip(two, "1 new reply · 1 new message");
    await rendered(page);
    expect(Math.abs((await two.boundingBox())!.width - width)).toBeLessThanOrEqual(0.5);
    expect(
      await two.evaluate((box) => {
        const range = document.createRange();
        range.selectNodeContents(box);
        return (
          range.getBoundingClientRect().width <=
          box.firstElementChild!.getBoundingClientRect().width + 0.01
        );
      }),
    ).toBe(true);
  });

  test("held progress shows as the user arrives by key", async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const { served, root, open } = await openSeatedJobs(
      page,
      serve,
      "Which job comes first?",
    );
    const thread = await open();
    await expect(thread).toBeVisible();
    await rendered(page);

    await postReply(
      served.pageDir,
      { parent: root, responds: root },
      "Checking the mounts.",
      isolatedSession.env,
      { ephemeral: true },
    );
    await told(page);
    await rendered(page);
    const working = thread.locator(".lf-thread-working");
    await expect(working).toHaveCount(0);
    await expect(thread.locator(".lf-thread-news")).toHaveCount(0);
    await page.keyboard.press("t");
    await expect(thread).toBeFocused();
    await expect(working).toContainText("Checking the mounts");
  });

  test("an answer says what it leaves while that stands", async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE);
    const asked = appendComment(served, "Which store owns it?", {
      anchor: { element: "h-how" },
    });
    const tasked = appendComment(served, "Rebuild the banner", {
      anchor: { element: "lede" },
    });
    const env = isolatedSession.env;
    await withCodexClaim(served.pageDir, env, async (codexSay) => {
      const question = await codexSay(
        { responds: asked },
        "The session store or the page store?",
        { question: true },
      );
      await runPy<number>(
        "import sys; from pathlib import Path; from leaf.commands import tasks; " +
          "[tasks.cmd_create(Path(sys.argv[1]), 'page', f'Task {n}') for n in range(26)]; print(26)",
        env,
        [served.pageDir],
      );
      const ownTask = await codexSay(
        { responds: tasked },
        "Rebuilding it; it lands in v4.",
        { task: { title: "Rebuild the banner quieter" } },
      );
      await openPage(page, served.url);
      for (const [root, reply, words, section] of [
        [asked, question, "Waiting on me", "h-how"],
        [tasked, ownTask, "Still to do", "lede"],
      ] as const) {
        const thread = await openMarginCard(page, root, section);
        await expect(
          byEvent(thread, reply.id).locator(".lf-msg-head .lf-msg-leaves"),
        ).toHaveText(words);
      }

      const word = byEvent(marginCard(page, tasked), ownTask.id).locator(
        ".lf-msg-leaves",
      );
      await expect(word).toHaveAccessibleName("Still to do, Open Tasks");
      const item = page.locator(
        `.lf-fp-view .lf-fp-work-item[data-lf-key="${ownTask.id}"]`,
      );
      await word.focus();
      await page.keyboard.press("Enter");
      await expect(item).toHaveAttribute("data-lf-open", "");
      await expect(item.locator(".lf-fp-work-line")).toBeFocused();
      await expect(item).toBeInViewport({ ratio: 1 });
      await page.keyboard.press("Escape");
      await expect(item).not.toHaveAttribute("data-lf-open", "");

      await openQuestions(page);
      await openMarginCard(page, tasked, "lede");
      await word.click();
      await expect(item).toHaveAttribute("data-lf-open", "");
      await expect(item).toBeInViewport({ ratio: 1 });

      await codexSay({ parent: tasked, responds: tasked }, "rebuilding the banner", {
        ephemeral: true,
      });
      await told(page);
      const leaves = page.locator(
        `.lf-margin-preview .lf-msg[data-lf-event="${ownTask.id}"] .lf-msg-head .lf-msg-leaves`,
      );
      await expect(leaves).toHaveText("On it");
      await runLeaf(
        [
          "task",
          "status",
          served.pageDir,
          ownTask.id,
          "done",
          "--text",
          "Rebuilt in v4",
        ],
        env,
      );
      await told(page);
      await expect(leaves).toHaveCount(0);
    });
  });

  test("a goal that waits on its step is no link from its thread", async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE);
    const tasked = appendComment(served, "Rebuild the banner", {
      anchor: { element: "lede" },
    });
    const env = isolatedSession.env;
    const goal = await postReply(
      served.pageDir,
      { responds: tasked },
      "Rebuilding it; it lands in v4.",
      env,
      { task: { title: "Rebuild the banner quieter" } },
    );
    const asked = await leafJson<{ id: string }>(
      [
        "thread",
        "create",
        served.pageDir,
        "--title",
        "Banner blue",
        "--text",
        "Which blue should it take?",
        "--question",
        "--parent",
        goal.id,
      ],
      env,
    );
    await openPage(page, served.url);
    const card = await openMarginCard(page, tasked, "lede");
    const word = byEvent(card, goal.id).locator(".lf-msg-leaves");
    await expect(word).toHaveText("Still to do");
    await expect(word.and(page.getByRole("button"))).toHaveCount(0);
    appendUserReply(served, asked.id, "The dark one.");
    await told(page);
    await expect(word.and(page.getByRole("button"))).toHaveCount(1);
  });

  test("a card moved on a board in a reply reports delivery on that reply", async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE);
    const env = isolatedSession.env;
    await runLeaf(["page", "claim", served.pageDir], env);
    const root = appendComment(served, "Lay the work out.");
    const board = appendAgentReply(served, root, "Here is the board.", {
      responds: root,
      markup:
        '<lf-board id="fb"><lf-column id="fb-todo" label="To do">' +
        '<lf-card id="fb-cache" label="Cache"><strong>Cache</strong></lf-card></lf-column>' +
        '<lf-column id="fb-done" label="Done"></lf-column></lf-board>',
    });
    await openPage(page, served.url);
    await expect((await threadRow(page, root)).locator(".lf-row-end")).toHaveText("");
    await openPanelThread(page, root);
    const receipt = page.locator(
      `.lf-fp-view .lf-msg[data-lf-event="${board.id}"] .lf-msg-sending`,
    );

    await page.locator("#fb-cache .lf-grip").focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("ArrowRight");
    await sending(page, "the card move", () => page.keyboard.press("Enter"));
    await expect(page.locator("#fb-done > #fb-cache")).toBeVisible();
    await expect(receipt).toHaveText(/^Queued for /);
    await expect((await threadRow(page, root)).locator(".lf-row-end")).toHaveText("");
    const card = await openPanelThread(page, root);

    const actions = (await served.readEvents()).filter((e) => e.kind === "action");
    expect(actions).toHaveLength(1);
    expect(actions[0]!["attention"]).toBe(false);

    appendAgentReply(served, root, "Cache is done, then.");
    await told(page);
    await expect(receipt).toHaveCount(0);
    const news = page.locator(PANEL_NEWS).filter({ hasText: "1 new" });
    if ((await news.count()) > 0) await news.click();
    await expect(card.locator(".lf-msg", { hasText: "Cache is done" })).toBeVisible();
    await expect(page.locator("#fb-done > #fb-cache")).toBeVisible();
  });

  test("a harness failure receipt does not read as an answer", async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const served = await serve(THREAD_DIFF_PAGE);
    const env = isolatedSession.env;
    const answered = appendComment(served, "Widen the north bracket?", {
      anchor: { element: "cd-q" },
    });
    const unanswered = appendComment(served, "And the south pair?", {
      anchor: { element: "cd-q" },
    });
    const answer = await postReply(
      served.pageDir,
      { responds: answered },
      "Widened it to forty.",
      env,
    );
    await postReply(
      served.pageDir,
      { responds: unanswered },
      "Checking the south pair.",
      env,
      {
        ephemeral: true,
      },
    );
    const receipt = await runPy<PostedReply>(
      "import json, sys; from pathlib import Path; from leaf.agents import thread; " +
        "print(json.dumps(thread.fail_answer(Path(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4], attempt=sys.argv[5])))",
      env,
      [
        served.pageDir,
        unanswered,
        "turn_failed",
        "The agent's turn ended without an answer to this message. Send it again to retry.",
        "the-failed-attempt",
      ],
    );

    await openPage(page, served.url);
    await resized(page, 1200, 900);
    const inline = page.locator(`#cd-q .lf-msg[data-lf-event="${receipt.id}"]`);
    await expect(page.locator("#cd-q .lf-thread-working")).toHaveCount(0);
    await expect(inline.locator(".lf-msg-failure")).toHaveText("Not answered");
    expect(await inline.getAttribute("data-lf-failure")).toBe("turn_failed");
    await expect(
      page.locator(`#cd-q .lf-msg[data-lf-event="${answer.id}"] .lf-msg-failure`),
    ).toHaveCount(0);

    const status = (await threadRow(page, unanswered)).locator(".lf-row-end");
    await expect(status).toHaveText("Send it again");
    expect(await status.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    await page.locator(".lf-fp-close").click();
    await panelSettled(page, false);

    const card = page.locator(`#cd-q .lf-page-thread[data-lf-thread="${unanswered}"]`);
    const draft = card.locator("leaf-text");
    await writeField(draft, "Try the south pair again.");
    const held = await holdMatching(page, () => true);
    try {
      await card.getByRole("button", { name: "Send", exact: true }).click();
      const route = await held.next();
      await expect(draft).toHaveJSProperty("value", "");
      await route.fulfill({ json: { ok: false, final: true, error: "Please retry." } });
      await expect(draft).toHaveJSProperty("value", "Try the south pair again.");
    } finally {
      await held.release();
    }
    await rendered(page);
    await expect(
      (await threadRow(page, unanswered)).locator(".lf-row-end"),
    ).toContainText("Send it again");

    const head = await page.evaluate((id) => {
      const h = document.querySelector(
        `#cd-q .lf-msg[data-lf-event="${id}"] .lf-msg-head`,
      )!;
      const f = h.querySelector(".lf-msg-failure")!;
      const w = getComputedStyle(f.querySelector("[data-lf-voice]")!);
      return {
        failure: w.color,
        border: getComputedStyle(f).borderTopWidth,
        style: w.fontStyle,
        clock: getComputedStyle(h.querySelector("time")!).color,
      };
    }, receipt.id);
    expect(head.failure).not.toBe(head.clock);
    expect(head.border).toBe("0px");
    expect(head.style).toBe("italic");
  });

  test("a bounded log in an agent reply follows its end as a reading region", async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE);
    const root = appendComment(served, "What did the deploy do?");
    const markup =
      "<table><caption>Deploy checks</caption><tr><th>Check</th><th>Result</th></tr>" +
      '<tr><td>Smoke test</td><td>Passed</td></tr></table><details><summary>Deploy log</summary><div data-bound="end">' +
      Array.from(
        { length: 60 },
        (_, n) =>
          `<p>Line ${n}: the deploy copied shard ${n} to the new key format.</p>`,
      ).join("") +
      "</div></details>";
    await postReply(
      served.pageDir,
      { responds: root },
      `Here is its log.\n\n${markup}`,
      isolatedSession.env,
      { done: true },
    );
    await openPage(page, served.url);
    await resized(page, 1400, 900);
    const card = await openPanelThread(page, root);
    await expect(card.getByRole("cell", { name: "Passed", exact: true })).toBeVisible();
    const disclosure = card.locator(".lf-msg-body summary", { hasText: "Deploy log" });
    await disclosure.click();
    await expect(card.locator(".lf-msg-body details")).toHaveAttribute("open", "");
    await disclosure.press("Space");
    await expect(card.locator(".lf-msg-body details")).not.toHaveAttribute("open", "");
    await disclosure.press("Enter");
    const log = card.locator(".lf-msg-body [data-lf-bound]");
    await expect(log).toBeVisible();
    await rendered(page);
    expect(await threadsAgentReplies.call("scrolledToEnd", log)).toEqual({
      scroller: true,
      atEnd: true,
    });
  });

  test("a thread shows only the agent's newest step where it was said", async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const { served, root, open } = await openSeatedJobs(
      page,
      serve,
      "Which job comes first?",
    );
    for (const text of ["Reading the jobs.", "Comparing the frost dates."]) {
      await postReply(
        served.pageDir,
        { parent: root, responds: root },
        text,
        isolatedSession.env,
        { ephemeral: true },
      );
    }
    appendUserReply(served, root, "And the camera?");
    const thread = await open();
    const face = thread.locator(".lf-thread-working");
    const message = thread.locator(".lf-msg[data-lf-author=user]", {
      hasText: "And the camera?",
    });
    await expect(face).toHaveCount(1);
    await expect(face).toContainText("Comparing the frost dates");
    expect((await face.boundingBox())!.y).toBeLessThan(
      (await message.boundingBox())!.y,
    );
    await expect(thread.locator(".lf-summary-expand")).toHaveCount(0);
  });

  test("an older answer keeps newer work visible without its progress history", async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE);
    await runLeaf(["page", "claim", served.pageDir], isolatedSession.env);
    const root = appendComment(served, "First task");
    const newer = await served.postEvent({
      kind: "reply",
      author: "user",
      parent: root,
      revision: 1,
      text: "New task",
    });
    const progress = await postReply(
      served.pageDir,
      { responds: newer.id },
      "Checking the new task.",
      isolatedSession.env,
      { ephemeral: true },
    );
    const answer = appendAgentReply(served, root, "First task done.", {
      responds: root,
    });
    await openPage(page, served.url);
    const thread = await openPanelThread(page, root);
    await expect(byEvent(thread, answer.id)).toBeVisible();
    const working = thread.locator(".lf-thread-working");
    await expect(working).toContainText("Checking the new task");
    await expect(working).toHaveAttribute("data-lf-live", "");
    await expect(byEvent(thread, progress.id)).toBeHidden();
    await expect(thread.getByRole("button", { name: /progress message/ })).toHaveCount(
      0,
    );
    await expect(thread.getByText("New task", { exact: true })).toBeVisible();
  });

  // The user asks for work, has the thread open in the panel, and waits. The agent first
  // promises the work as a task it is on, then does it, answers, and ends the task.
  test("the finished answer to a promise shows in the open thread without a press", async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE);
    const root = appendComment(served, "Build it, and tell me here when it's done.", {
      anchor: { element: "h-how" },
    });
    await withCodexClaim(served.pageDir, isolatedSession.env, async (codexSay) => {
      await openPage(page, served.url);
      const thread = await openPanelThread(page, root);
      const promise = await codexSay(
        { responds: root },
        "I'll build it and post the result here.",
        { task: { title: "Build it" }, running: "Editing the template" },
      );
      await told(page);
      await expect(byEvent(thread, promise.id)).toBeInViewport();
      const working = thread.locator(".lf-thread-working");
      await expect(working).toContainText("Editing the template");

      // Progress alone is no answer.
      served.appendEvent({
        kind: "start",
        author: "agent",
        ...CODEX,
        item: promise.id,
        text: "Running the tests",
      });
      await told(page);
      await rendered(page);
      expect(await working.innerText()).toContain("Editing the template");

      const answer = await codexSay(
        { parent: root },
        "It's built, and the tests pass.",
      );
      await told(page);
      await rendered(page);
      expect(await byEvent(thread, answer.id).isVisible()).toBe(true);

      served.appendEvent({
        kind: "task_status",
        author: "agent",
        ...CODEX,
        item: promise.id,
        state: "done",
      });
      await told(page);
      await rendered(page);
      await panelSettled(page, true, "thread");
      expect(await working.isVisible()).toBe(false);
    });
  });
});
