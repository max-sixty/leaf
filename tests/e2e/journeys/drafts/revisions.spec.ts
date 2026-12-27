/** Layer re-vendoring while writing a reply across a server restart. */
import fs from "node:fs";
import path from "node:path";
import { writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { leafPage, runLeaf, startServer } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import { openPage, roundTrip, told, waitForRevision } from "../../harness/waits.ts";
import { restarting, withContext } from "../../browser/drafts/helpers.ts";

test.use({ watchShifts: false });

test("a re-vendor waits for the reply being written", async ({
  browser,
  isolatedSession,
  serve,
}) => {
  // A re-vendor replaces the page's server under a tab whose user is writing a reply.
  // The tab hears the newer layer as a revision and holds it while the words are
  // unsent, then follows it once they are sent, rather than reloading mid-keystroke.
  const served = await serve(
    leafPage(
      "Editor continuity",
      '<h1 id="subject">Editor continuity</h1>' +
        '<p id="passage">A stable passage stays exact across the revision.</p>',
    ),
    { lifetime: "persistent" },
  );
  const port = Number(new URL(served.baseUrl).port);
  let restarted: Awaited<ReturnType<typeof startServer>> | undefined;
  const stopRestarted = () => restarted?.stop();
  try {
    await withContext(browser, async (context) => {
      const page = await openPage(await context.newPage(), served.baseUrl);
      await page.locator("#passage").click({ clickCount: 3 });
      await page.keyboard.press("c");
      await writeField(
        page.locator(".lf-anchored-comment-box-draft leaf-text"),
        "An anchored root.",
      );
      await page.keyboard.press("ControlOrMeta+Enter");
      await roundTrip(page);
      const root = String(
        (await served.readEvents()).find((event) => event.kind === "comment")!["id"],
      );

      await page.keyboard.press("c");
      const editor = page.locator(".lf-margin-preview .lf-thread-reply leaf-text");
      const words = "Half a thought the reload must not take";
      await writeField(editor, words);
      const birth = await page.evaluate(() => performance.timeOrigin);

      // A newer layer: the page selects one more package. Its record names each
      // package copy relative to the page, and init resolves a path from where it runs.
      const newer = path.join(path.dirname(served.pageDir), "newer-layer");
      fs.mkdirSync(newer, { recursive: true });
      fs.writeFileSync(
        path.join(newer, "overrides.css"),
        "/* a newer layer */\n",
        "utf8",
      );
      const storedLayer = JSON.parse(
        fs.readFileSync(path.join(served.pageDir, "layer.json"), "utf8"),
      ) as { packages?: readonly string[] };
      const held = (storedLayer.packages ?? []).map((value) =>
        value.startsWith("./")
          ? `./${path.relative(REPO_ROOT, path.resolve(served.pageDir, value))}`
          : value,
      );
      const selected = [...held, `./${path.relative(REPO_ROOT, newer)}`];
      await runLeaf(
        [
          "page",
          "init",
          ...selected.flatMap((pkg) => ["--package", pkg]),
          served.pageDir,
        ],
        isolatedSession.env,
      );
      const state = JSON.parse(
        await runLeaf(["page", "state", served.pageDir], isolatedSession.env),
      ) as {
        active?: { revision?: number } | null;
        source?: { error?: string | null } | null;
      };
      expect(state.source?.error ?? null).toBeNull();
      const revisedRevision = state.active?.revision;
      expect(typeof revisedRevision).toBe("number");

      await restarting(page, async () => {
        await served.stop();
        restarted = await startServer(
          served.pageDir,
          isolatedSession.env,
          "persistent",
          port,
        );
        // The tab has read the state naming the newer revision.
        await told(page);
      });

      // News from the replaced server, which is where a token the tab refused would have
      // sent it to reload: the tab takes in what its stream says once a stamp moves.
      served.nudge();
      await told(page);
      expect(await page.evaluate(() => performance.timeOrigin)).toBe(birth);
      await expect(editor).toBeFocused();
      await expect(editor).toHaveJSProperty("value", words);

      await page.keyboard.press("ControlOrMeta+Enter");
      await waitForRevision(page, revisedRevision!);
      expect(await page.evaluate(() => performance.timeOrigin)).not.toBe(birth);
      const replies = (await served.readEvents()).filter(
        (event) => event.kind === "reply" && event["parent"] === root,
      );
      expect(replies).toHaveLength(1);
      expect(replies[0]!["author"]).toBe("user");
      expect(replies[0]!["text"]).toBe(words);
    });
  } finally {
    await stopRestarted();
  }
});
