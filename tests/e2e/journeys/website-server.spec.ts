/** The website route adapter preserves Leaf's canonical served-page contract across
 *  hosted turns (`__leafVerifier`) and live page-file revisions. */
import fs from "node:fs";
import path from "node:path";
import { expectPreviewWords } from "../browser/startup/helpers.ts";
import {
  openPanelThread,
  pageComment,
  PANEL_THREAD,
  panelField,
  writeField,
} from "../harness/actions.ts";
import { readStrippedTs } from "../harness/in-page.ts";
import { authenticatedUrl, leafPage, LONG_PAGE } from "../harness/serve.ts";
import { REPO_ROOT } from "../harness/session.ts";
import { openPage, panelSettled, rendered, told } from "../harness/waits.ts";
import {
  expect,
  SITE_MANIFEST,
  siteTest as test,
  startWebsiteServerProcess,
} from "./site-helpers.ts";

const WEBSITE_VERIFIER_SCRIPT = path.join(REPO_ROOT, "dev", "in_page", "website.ts");

interface VerifierWindow extends Window {
  __leafVerifier: {
    startVisibleReplyClock(): number;
    replyShownAt(address: { readonly thread: string; readonly id: string }): {
      readonly at: number;
      readonly by: string;
      readonly message: number | null;
    } | null;
  };
}

interface AgentPageState {
  readonly activity: {
    readonly answers: ReadonlyArray<{
      readonly answer: {
        readonly ref: string;
        readonly responds: string;
      };
    }>;
  };
}

for (const readElsewhere of [false, true] as const) {
  test(`a website turn posts its answer when the move is settled first (${readElsewhere ? "elsewhere" : "here"})`, async ({
    browser,
    isolatedSession,
    serve,
  }) => {
    const served = await serve(LONG_PAGE);
    const pageDir = served.pageDir;
    const page = await openPage(await browser.newPage(), served.url);
    await page.addInitScript({ content: readStrippedTs(WEBSITE_VERIFIER_SCRIPT) });
    await page.reload();
    await told(page);

    const box = await pageComment(page);
    await page.evaluate(() =>
      (window as unknown as VerifierWindow).__leafVerifier.startVisibleReplyClock(),
    );
    await writeField(box, "edit the page");
    await box.press("ControlOrMeta+Enter");
    await told(page);

    const comment = (await served.readEvents()).find(
      (event) => event.kind === "comment",
    );
    expect(comment).toBeDefined();
    const commentId = String(comment!["id"]);

    const hostedEnv: NodeJS.ProcessEnv = {
      ...isolatedSession.env,
      CLAUDE_CODE_SESSION_ID: "hosted-thread",
      CLAUDE_PID: String(process.pid),
    };
    await served.run(["page", "claim", pageDir], { env: hostedEnv });

    const thread = page.locator(`${PANEL_THREAD}[data-lf-thread="${commentId}"]`);
    await expect(thread).toBeFocused();
    const reply = panelField(page);
    await writeField(reply, "While you look");

    await served.appendEvent({
      kind: "delivery",
      author: "page",
      events: [commentId],
      phase: "opened",
      session: "hosted-thread",
      turn: "app-server-turn",
    });

    const readAgentState = (): Promise<AgentPageState> =>
      served.leafJson<AgentPageState>(["page", "state", pageDir], { env: hostedEnv });

    const [owed] = (await readAgentState()).activity.answers;
    expect(owed).toBeDefined();
    const ref = owed!.answer.ref;
    await served.run(
      ["thread", "reply", ref, "--progress", "--text", "Looking at the page."],
      { env: hostedEnv },
    );
    await told(page);
    await rendered(page);

    await expect(thread.locator(".lf-thread-working")).toContainText(
      "Looking at the page",
    );
    const metadata = thread.locator(".lf-msg").first().locator(":scope > .lf-msg-head");
    const receipt = metadata.locator(".lf-msg-sending");
    await expect(receipt).toHaveText("On it");
    const news = page.locator(".lf-fp-head .lf-thread-news");

    const receiptWordsWidth = () =>
      receipt.evaluate((node) => {
        const range = document.createRange();
        range.selectNodeContents(node);
        return range.getBoundingClientRect().width;
      });
    const receiptWidth = await receiptWordsWidth();
    expect(await receipt.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(
      true,
    );
    await panelSettled(page, true, "thread");
    const head = await metadata.boundingBox();
    expect(head).not.toBeNull();

    // A start record from an hour before the hosted session changes "On it" to "Stopped".
    const renewed = new Date(Date.now() - 3_600_000).toISOString();
    await served.appendEvent({
      kind: "task_status",
      author: "agent",
      item: commentId,
      state: "running",
      detail: "Looking at the page.",
      ts: renewed,
    });
    await told(page);
    await rendered(page);
    await expect(receipt).toHaveText("Stopped");
    await expect(receipt).toHaveAttribute("title", /Stopped · Looking at the page\./);
    expect(await receiptWordsWidth()).toBeGreaterThan(receiptWidth);
    expect(await metadata.boundingBox()).toEqual(head);

    await served.run(["thread", "resolve", pageDir, commentId], { env: hostedEnv });
    await told(page);
    await rendered(page);
    await expect(thread).toBeVisible();
    await expect(news).toHaveText("1 new");
    await expectPreviewWords(news, "Resolved");
    await expect(metadata.locator(".lf-msg-sending")).toHaveCount(0);

    let otherId = "";
    let otherThread = page.locator(PANEL_THREAD);
    if (readElsewhere) {
      const nextBox = await pageComment(page);
      await writeField(nextBox, "A separate thread");
      await nextBox.press("ControlOrMeta+Enter");
      await told(page);
      const other = (await served.readEvents()).find(
        (event) => event.kind === "comment" && String(event["id"]) !== commentId,
      );
      expect(other).toBeDefined();
      otherId = String(other!["id"]);
      otherThread = page.locator(`${PANEL_THREAD}[data-lf-thread="${otherId}"]`);
      await expect(otherThread).toBeVisible();
    }

    const committed = await page.evaluate(() => Date.now());
    await served.run(
      ["thread", "reply", ref, "--done", "--text", "deployment verified"],
      { env: hostedEnv },
    );
    await told(page);
    await rendered(page);

    const finalReplies = (await served.readEvents()).filter(
      (event) => event.kind === "reply" && !event["progress"],
    );
    expect(finalReplies).toHaveLength(1);
    const answer = finalReplies[0]!;
    const answerId = String(answer["id"]);

    if (readElsewhere) {
      await expect(otherThread).toBeVisible();
      await expect(thread).toHaveCount(0);
      const remaining = (await readAgentState()).activity.answers;
      expect(remaining).toHaveLength(1);
      expect(remaining[0]!.answer.responds).toBe(otherId);

      const view = await openPanelThread(page, commentId);
      await expect(
        view
          .locator(".lf-msg[data-lf-author=agent]")
          .filter({ hasText: "deployment verified" }),
      ).toBeVisible();
      const shown = await page.evaluate(
        (address) =>
          (window as unknown as VerifierWindow).__leafVerifier.replyShownAt(address),
        { thread: commentId, id: answerId },
      );
      expect(shown).not.toBeNull();
      expect(shown!.by).toBe("message");
      expect(shown!.at).toBeGreaterThanOrEqual(committed);
    } else {
      await expect(news).toBeHidden();
      await expect(
        page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)"),
      ).toHaveAccessibleName("Resolve thread");
      await expect(
        thread
          .locator(".lf-msg[data-lf-author=agent]")
          .filter({ hasText: "deployment verified" }),
      ).toBeVisible();
      await expect(reply).toHaveJSProperty("value", "While you look");
      await page.waitForFunction(
        (address) =>
          (window as unknown as VerifierWindow).__leafVerifier.replyShownAt(address)
            ?.message != null,
        { thread: commentId, id: answerId },
      );
      const shown = await page.evaluate(
        (address) =>
          (window as unknown as VerifierWindow).__leafVerifier.replyShownAt(address),
        { thread: commentId, id: answerId },
      );
      expect(shown).not.toBeNull();
      expect(shown!.message).not.toBeNull();
      expect(shown!.at).toBeGreaterThanOrEqual(committed);
      expect(shown!.message!).toBeGreaterThanOrEqual(shown!.at);
      expect((await readAgentState()).activity.answers).toEqual([]);
    }

    expect([answer["parent"], answer["responds"]]).toEqual([commentId, commentId]);
    expect(answer["text"]).toBe("deployment verified");
  });
}

test("a hosted page shows a file its agent changed while keeping sibling frame input", async ({
  browser,
  isolatedSession,
  serve,
  websiteServers,
}) => {
  const frames = ["rows", "tiles"]
    .map((name) => `<iframe id="${name}" src="/page/${name}.html"></iframe>`)
    .join("");
  const served = await serve(leafPage("Designs", frames), {
    files: {
      "page/rows.html": "<!doctype html><p>loose</p>",
      "page/tiles.html": "<!doctype html><input>",
    },
  });

  const state = (await (
    await fetch(authenticatedUrl(served.baseUrl, "api/state"))
  ).json()) as {
    readonly active: { readonly url: string };
    readonly layer: { readonly identity: string };
  };
  const revName = state.active.url.replace(/^\/revisions\/|\.html$/g, "");

  const workDir = path.join(isolatedSession.dir, "hosted-designs");
  const siteDir = path.join(workDir, "site");
  const published = path.join(siteDir, "examples", "designs");
  fs.mkdirSync(path.dirname(published), { recursive: true });
  fs.cpSync(served.pageDir, published, { recursive: true });
  const release = "0".repeat(64);
  const manifest = {
    release,
    scope: "1.1",
    routes: { layer: [], session: [], files: [] },
    pages: {
      "/examples/designs": {
        directory: "examples/designs",
        assets: `/_leaf-release/${release}/examples--designs`,
        kind: "example",
        layer: state.layer.identity,
        state: "/_leaf/state/examples--designs.json",
        states: {},
        revisions: [revName],
        title: "Designs",
        description: "Designs an agent changes.",
        image: "/media/card.png",
      },
    },
  };
  fs.mkdirSync(path.join(siteDir, "_leaf"));
  fs.writeFileSync(path.join(siteDir, SITE_MANIFEST), JSON.stringify(manifest));

  const server = await startWebsiteServerProcess(siteDir, isolatedSession.env);
  websiteServers.push(server);
  const root = `${server.origin}/examples/designs/`;
  const visitor = await browser.newPage();
  // The edge gives the published page, which names the release's files, and those files.
  const { assets } = manifest.pages["/examples/designs"];
  const own = /\/examples\/designs\/revisions\/[0-9a-f]{16}(?=\/)/g;
  let container = "";
  await visitor.route(root, async (route) => {
    const response = await route.fetch();
    const document = await response.text();
    [container] = document.match(own)!;
    const body = document.replace(own, `${assets}/revisions/${revName}`);
    await route.fulfill({ response, body });
  });
  await visitor.route(`**${assets}/**`, (route) =>
    route.continue({
      url: route.request().url().replace(`${assets}/revisions/${revName}`, container),
    }),
  );
  const page = await openPage(visitor, root);
  await expect(page.locator("#rows")).toHaveAttribute("src", /_leaf-release/);
  const typed = page.frameLocator("#tiles").locator("input");
  await typed.fill("typed");
  for (const words of ["tight", "tighter"] as const) {
    fs.writeFileSync(
      path.join(published, "page", "rows.html"),
      `<!doctype html><p>${words}</p>`,
      "utf8",
    );
    expect((await page.request.get(`${root}api/state`)).ok()).toBe(true);
    await expect(page.frameLocator("#rows").locator("p")).toHaveText(words);
  }
  await expect(typed).toHaveValue("typed");
});
