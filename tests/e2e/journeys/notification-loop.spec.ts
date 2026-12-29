/** One whole exchange on the notification playground: the user sends settings, the agent
 *  takes them, reports, delivers and revises, and the user's comment on the result
 *  survives the revision that answers it. */
import fs from "node:fs";
import path from "node:path";
import { writeField } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { runLeaf } from "../harness/serve.ts";
import { openPage, sending, told, waitForRevision } from "../harness/waits.ts";
import { claimPage } from "../browser/margin/helpers.ts";

test.use({ watchShifts: false });

test("settings sent from a playground come back as a result the user can comment on", async ({
  isolatedSession: { env },
  page,
  serve,
}) => {
  const served = await serve.authored("notification-playground");
  await openPage(page, served.baseUrl);
  await claimPage(served, env);
  const latest = async (kind: string) => {
    const event = (await served.readEvents()).findLast((each) => each.kind === kind)!;
    return {
      id: String(event["id"]),
      detail: event["detail"],
      anchor: event["anchor"],
    };
  };
  const agentTakes = async (id: string) => {
    const waited = await runLeaf(["wait", served.pageDir], env);
    expect(waited).toContain(id);
    await served.run(["delivery", "ack", (JSON.parse(waited) as { id: string }).id], {
      env,
    });
  };
  const playground = page.locator("#notification-playground");
  const result = page.locator("#notification-artifact-source");
  // The workspace leaves no rail for a status row, so the icon says what the agent does.
  const icon = page.locator(".lf-fp-icon");
  const creating = /creating deployment-notification/;

  await playground.getByRole("button", { name: "Needs attention" }).click();
  await playground.getByRole("radio", { name: "Status strip", exact: true }).click();
  await page.locator('input[name="title"]').fill("Checkout needs attention");
  await sending(page, "the configuration", () =>
    playground.getByRole("button", { name: "Create notification" }).click(),
  );
  const sent = await latest("action");
  expect(sent.detail).toMatchObject({
    values: {
      compact: true,
      format: "status strip",
      title: "Checkout needs attention",
      tone: "urgent",
    },
    says: {
      summary:
        "Build the status strip with the urgent tone as deployment-notification.html, " +
        "test it in a browser with 4 releases at once, then show me the source here.",
    },
  });
  await agentTakes(sent.id);
  await served.run(
    [
      "task",
      "status",
      served.pageDir,
      sent.id,
      "running",
      "--text",
      "creating deployment-notification.html",
    ],
    { env },
  );
  await told(page);
  await expect(icon).toHaveAttribute("aria-label", creating);

  const artifact = "<article>\n  <h1>Checkout needs attention</h1>\n</article>\n";
  const delivered = fs
    .readFileSync(path.join(served.pageDir, "index.html"), "utf8")
    .replace(
      '<section id="notification-artifact" hidden>',
      '<section id="notification-artifact">',
    );
  await served.setData("notification-artifact", artifact);
  const first = await served.publish(2, delivered, "Created the notification");
  await waitForRevision(page, first.revision);
  await expect(result).toContainText("<h1>Checkout needs attention</h1>");
  // A revision alone leaves the configuration owed; the agent settles it by name.
  await expect(icon).toHaveAttribute("aria-label", creating);
  await served.run(["task", "status", served.pageDir, sent.id, "done"], { env });
  await told(page);
  await expect(icon).not.toHaveAttribute("aria-label", creating);

  const receipt = page
    .locator(".notification-demo-card-banner .notification-demo-detail")
    .first();
  await receipt.scrollIntoViewIfNeeded();
  await receipt.selectText();
  await page.keyboard.press("c");
  const field = page.locator(".lf-anchored-comment-box-draft leaf-text");
  await expect(field).toBeFocused();
  await writeField(field, "Add a link to the deployment run, and keep these words.");
  await sending(page, "the comment", () => field.press("ControlOrMeta+Enter"));
  const comment = await latest("comment");
  const receiptWords = "Version 2.8.0 passed all 18 release checks.";
  // The receipt stands in a card the page's script drew, which carries an id.
  expect(comment.anchor).toMatchObject({
    element: "format-banner-1",
    quote: receiptWords,
  });
  await agentTakes(comment.id);

  await served.setData(
    "notification-artifact",
    artifact.replace(
      "</article>",
      '  <a href="/deployments/2.8.0">Open deployment run</a>\n</article>',
    ),
  );
  await served.run(
    ["thread", "reply", served.pageDir, comment.id, "--text", "Added the link."],
    { env },
  );
  const second = await served.publish(
    3,
    delivered.replace(
      "<h1>Which deploy notification should I build?</h1>",
      "<h1>Deployment notification revised</h1>",
    ),
    "Added the deployment-run link",
  );
  await waitForRevision(page, second.revision);
  await expect(result).toContainText("Open deployment run");
  await expect
    .poll(() =>
      page.evaluate(() =>
        [...(CSS.highlights.get("lf-mark") ?? [])]
          .map(String)
          .join("")
          .replace(/\s+/g, " "),
      ),
    )
    .toBe(receiptWords);
});
