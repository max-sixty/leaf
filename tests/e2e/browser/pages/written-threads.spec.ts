/** What an agent writes from the command line keeps: the passage its anchor was made
 *  on, the agent that said it, and markup laid out for the message that holds it. */
import { openPanelThread, panelField, writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { runLeaf } from "../../harness/serve.ts";
import { openPage, sending, waitForRevision } from "../../harness/waits.ts";
import { expectOpenThreads } from "../anchors/helpers.ts";
import { claimPage } from "../margin/helpers.ts";
import { REPLY_HOST_PAGE } from "../projection/helpers.ts";
import { TWIN_V1, TWIN_V2 } from "./helpers.ts";

test.use({ watchShifts: false });

const quoteDrawn = () => (CSS.highlights.get("lf-mark")?.size ?? 0) > 0;

test("a written anchor keeps its copy when the page grows another", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(TWIN_V1);
  const { anchor } = JSON.parse(
    await runLeaf(
      [
        ...["thread", "create", served.pageDir, "--title", "Version stamp"],
        // Both copies stand in this section, so only the neighbours tell them apart.
        ...["--element", "twin", "--quote", "The version stamp never lands"],
        ...["--text", "capped where?"],
      ],
      isolatedSession.env,
    ),
  ) as { anchor: { prefix?: string; suffix?: string } };
  expect(anchor.prefix).toBeTruthy();
  expect(anchor.suffix).toBeTruthy();

  await openPage(page, served.baseUrl);
  await page.waitForFunction(quoteDrawn);
  await served.publish(2, TWIN_V2, "a twin");
  await waitForRevision(page, 2);
  await page.waitForFunction(quoteDrawn);
  expect(
    await page.evaluate(() => {
      const [range] = CSS.highlights.get("lf-mark")!;
      return range!.startContainer.parentElement!.id;
    }),
  ).toBe("p-original");
});

test("a written comment keeps its originating agent", async ({
  isolatedSession,
  page,
  serve,
}) => {
  // The poster's own environment stamps the message as it is written, so another
  // agent claiming the page later can't rewrite who said it.
  const { env } = isolatedSession;
  const { CLAUDE_CODE_SESSION_ID: _session, CLAUDE_PID: _pid, ...unclaimed } = env;
  const served = await serve(TWIN_V1);
  await runLeaf(
    [
      ...["thread", "create", served.pageDir, "--title", "Retry cap"],
      ...["--quote", "Retries are capped at three", "--text", "is three right?"],
    ],
    { ...unclaimed, LEAF_SESSION_ID: "codex", LEAF_AGENT: "Codex" },
  );
  await claimPage(served.pageDir, env);
  await openPage(page, served.url);
  await page.waitForFunction(quoteDrawn);
  await expectOpenThreads(page, 1);
  const root = (await served.readEvents()).find((e) => e.kind === "comment")!;
  const thread = await openPanelThread(page, String(root["id"]));
  const agentMessage = thread.locator(".lf-msg[data-lf-author=agent]");
  await expect(agentMessage).toHaveCount(1);
  await expect(agentMessage.locator(":scope > .lf-msg-head b")).toHaveText("Codex");
  await expect(thread.locator(".lf-thread-quote")).toHaveText(
    "Retries are capped at three",
  );

  await writeField(panelField(page), "three is the retry budget, not a guess");
  await sending(page, "the reply", () => page.keyboard.press("ControlOrMeta+Enter"));
  await expect(thread.locator(".lf-msg[data-lf-author=user]")).toHaveCount(1);
  await sending(page, "the resolve", () =>
    page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)").click(),
  );
  const said = (await served.readEvents()).map((e) => [e.kind, e["author"]]);
  expect(said).toContainEqual(["comment", "agent"]);
  expect(said).toContainEqual(["reply", "user"]);
  expect(said).toContainEqual(["resolve", "user"]);
});

const answered = (question: string, answer: string) => [
  {
    kind: "comment",
    id: "c-ask",
    author: "user" as const,
    revision: 1,
    text: question,
  },
  {
    kind: "reply",
    id: "r-answer",
    author: "agent" as const,
    parent: "c-ask",
    revision: 1,
    text: answer,
  },
];

test("a wide widget in a reply takes the message's room", async ({ page, serve }) => {
  // The room a wide widget takes is the document's, and a message stands outside it.
  const served = await serve(REPLY_HOST_PAGE, {
    events: answered(
      "How does the fallback read?",
      "Like this:\n\n" +
        '<lf-diagram id="fallback-flow">\n<pre>\n' +
        "graph LR\n  R[request] --> C{cookie}\n  C --> S[session]\n</pre></lf-diagram>",
    ),
  });
  await openPage(page, served.url);
  const view = await openPanelThread(page, "c-ask");
  const flow = view.locator("#fallback-flow");
  await expect(flow.locator("svg")).toBeVisible();
  await expect(flow).not.toHaveAttribute("data-lf-space");
  expect(
    await flow.evaluate(
      (node) =>
        node.getBoundingClientRect().right -
        node.closest(".lf-msg-body")!.getBoundingClientRect().right,
    ),
  ).toBeLessThanOrEqual(1);
});

test("a message carries the marks a page would except its room", async ({
  page,
  serve,
}) => {
  // The runtime paints a message's marks as it renders it, as delivery would paint the
  // same markup on a page. The room alone is the page's to give, even where an
  // occurrence asks for it with `data-width`.
  const served = await serve(REPLY_HOST_PAGE, {
    events: answered(
      "What did the old copy say?",
      "Here it is, with the log:\n\n" +
        '<lf-sample id="rp-quoted" label="the old copy">\n' +
        "<p>Sessions <lf-gloss>draft<span popover>Still under review.</span></lf-gloss> live in Redis.</p></lf-sample>\n\n" +
        '<pre id="rp-log" data-bound="end">one\ntwo\nthree</pre>\n\n' +
        '<section id="rp-room" data-width="wide"><p>Wide on a page.</p></section>\n\n' +
        '<lf-options id="rp-choice"><lf-option id="rp-keep">Keep</lf-option></lf-options>',
    ),
  });
  await openPage(page, served.url);
  const view = await openPanelThread(page, "c-ask");
  await expect(view.locator("#rp-quoted")).toBeVisible();
  const marks = (selector: string) =>
    view
      .locator(selector)
      .evaluate((node) =>
        Object.fromEntries(
          ["exhibit", "inline", "bound", "space", "question"]
            .map((mark) => [mark, node.getAttribute(`data-lf-${mark}`)] as const)
            .filter(([, value]) => value !== null),
        ),
      );
  expect(await marks("#rp-quoted")).toEqual({ exhibit: "" });
  expect(await marks("#rp-quoted lf-gloss")).toEqual({ inline: "" });
  expect(await marks("#rp-log")).toEqual({ bound: "end" });
  expect(await marks("#rp-room")).toEqual({});
  expect(await marks("#rp-choice")).toEqual({ question: "" });
});
