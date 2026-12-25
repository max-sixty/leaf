/** The panel's Threads list: what each row says about owed action, unread answers,
 *  thread names, the room a name keeps, and stalled pickup. */
import { openThreads, selectWords, threadRow } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { PANEL_PAGE } from "../../harness/pages.ts";
import { runLeaf } from "../../harness/serve.ts";
import {
  holdMatching,
  openPage,
  rendered,
  resized,
  roundTrip,
  told,
} from "../../harness/waits.ts";
import { appendAgentReply, appendComment, optionsGroup } from "./support.ts";

test.use({ watchShifts: false });

test("the name a comment is sent under stays once the server answers", async ({
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await selectWords(page, "#how-store");
  await page.keyboard.press("c");
  await page.keyboard.insertText("Use `eight` **workers** here");
  const held = await holdMatching(page, (req) => req.method() === "POST");
  await page.keyboard.press("ControlOrMeta+Enter");
  const send = await held.next();
  await expect(page.locator(".lf-margin-thread-title")).toHaveText(
    "A queue holds every edit until the connection comes back.",
  );
  await openThreads(page);
  const label = page.locator(".lf-fp-thread .lf-fp-label");
  const name =
    "Use eight workers here · “A queue holds every edit until the connection comes back.”";
  await expect(label).toHaveText(name);
  await send.continue();
  await held.release();
  await roundTrip(page);
  await expect(label).toHaveText(name);
  await expect(label.locator("strong, code")).toHaveCount(0);
});

test("thread rows name action owed and unread answers", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  const answered = appendComment(served, "Why forty?", {
    anchor: { element: "how-cap" },
  });
  const asked = appendComment(served, "What remains?", {
    anchor: { element: "how-store" },
  });
  const photo = appendComment(served, "I moved the practice exercise before lunch.", {
    author: "agent",
    anchor: { element: "h-how" },
  });
  const opening = "Which room is the workshop in?";
  const plain = appendComment(served, opening, {
    anchor: { element: "merge-both" },
  });

  const q = appendAgentReply(served, photo, "Does the room photo show enough?", {
    responds: photo,
    question: true,
  });
  appendAgentReply(
    served,
    photo,
    "Added the room number; the photo question stays open.",
    { responds: q.id },
  );
  appendAgentReply(served, answered, "Forty is what the slowest device holds.", {
    responds: answered,
  });
  appendAgentReply(served, asked, "Which store should own the result?", {
    responds: asked,
    question: true,
  });

  await openPage(page, served.url);
  await resized(page, 1440, 900);

  await test.step("a question row places Your turn beside and after the name", async () => {
    const row = await threadRow(page, photo);
    await expect(row.locator(".lf-fp-label")).toContainText(
      "I moved the practice exercise before lunch.",
    );
    await expect(row.locator(".lf-row-end")).toHaveText("Your turn");
    expect(
      await row.evaluate((el) => {
        const l = el.querySelector(".lf-fp-label")!.getBoundingClientRect();
        const v = el.querySelector(".lf-row-end")!.getBoundingClientRect();
        return {
          beside: Math.abs(l.top + l.height / 2 - (v.top + v.height / 2)) < 2,
          after: l.right <= v.left,
        };
      }),
    ).toEqual({ beside: true, after: true });
  });

  await test.step("complete answers stay unread without Your turn until a widget asks", async () => {
    await expect((await threadRow(page, asked)).locator(".lf-row-end")).toHaveText(
      "Your turn",
    );
    const row = await threadRow(page, answered);
    await expect(row.locator(".lf-row-end")).not.toContainText("Your turn");
    await expect(row).toHaveAttribute("data-lf-unread", "");
    await expect(row).toHaveAccessibleName(/^New Why/);

    const widget = optionsGroup("backend-decision", "Which backend?", "backend", [
      ["backend-sqlite", "<strong>SQLite</strong>", "SQLite"],
      ["backend-postgres", "<strong>Postgres</strong>", "Postgres"],
    ]);
    await runLeaf(
      ["thread", "reply", served.pageDir, answered, "--text", `Choose.\n\n${widget}`],
      isolatedSession.env,
    );
    await told(page);
    await expect(
      (await threadRow(page, answered)).locator(".lf-row-end"),
    ).toContainText("Your turn");
  });

  await test.step("an answer leaves the thread its name", async () => {
    const label = (await threadRow(page, plain)).locator(".lf-fp-label");
    appendAgentReply(served, plain, "The terrace room.", { responds: plain });
    await told(page);
    await rendered(page);
    await expect(label).toHaveText(opening);
  });
});

for (const width of [1440, 390] as const) {
  // A list's rows share one column for their states. A long one is cut before any row's
  // name has fewer than about forty characters, which tell threads apart by their
  // opening words.
  test(`a long state gives way to the threads' names at ${width}px`, async ({
    isolatedSession,
    page,
    serve,
  }) => {
    const served = await serve(PANEL_PAGE);
    const words =
      "Can the retry cap be raised for the overnight job, or is forty the limit?";
    const held = appendComment(served, words, {
      anchor: { element: "how-cap" },
    });
    const other = appendComment(served, words, {
      anchor: { element: "how-store" },
    });
    const answered = appendComment(served, words, { anchor: { element: "how-store" } });
    appendAgentReply(served, answered, "Forty.", { responds: answered });
    await runLeaf(
      [
        "task",
        "create",
        served.pageDir,
        held,
        "--title",
        "Raise the cap",
        "--status",
        "on_hold",
        "--text",
        "the overnight job's owner to say how long a run may take",
      ],
      isolatedSession.env,
    );
    await openPage(page, served.url);
    await resized(page, width, 844);
    for (const thread of [held, other]) {
      const shown = await (
        await threadRow(page, thread)
      ).evaluate((row) => {
        const name = row.querySelector(".lf-fp-label")!;
        const state = row.querySelector(".lf-row-end")!.getBoundingClientRect();
        return {
          characters: Math.floor(
            (name.textContent!.length * name.clientWidth) / name.scrollWidth,
          ),
          parted: name.getBoundingClientRect().right <= state.left,
          inside: state.right <= row.getBoundingClientRect().right,
        };
      });
      expect(shown.characters).toBeGreaterThanOrEqual(38);
      expect(shown).toMatchObject({ parted: true, inside: true });
    }
    // A row with no state beside it gives its name the state's room.
    const [stated, bare] = await Promise.all(
      [held, answered].map(async (thread) =>
        (await threadRow(page, thread))
          .locator(".lf-fp-label, .lf-row-end:not(:empty)")
          .last()
          .evaluate((node) => node.getBoundingClientRect().right),
      ),
    );
    expect(bare).toBeCloseTo(stated!, 0);
  });
}

test("a thread nobody picked up reads its opening words", async ({
  isolatedSession,
  page,
  serve,
}) => {
  const served = await serve(PANEL_PAGE);
  await runLeaf(["page", "claim", served.pageDir], isolatedSession.env);
  const opening = "Does the elevator reach the terrace?";
  const stalled = appendComment(served, opening, {
    ts: "2026-01-01T09:00:00-08:00",
  });
  await openPage(page, served.url);
  const row = await threadRow(page, stalled);
  await expect(row.locator(".lf-row-end")).toHaveText(/^Still queued for /);
  await expect(row.locator(".lf-fp-label")).toHaveText(opening);
});
