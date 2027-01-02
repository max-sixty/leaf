/** One whole exchange on the course-page playground: the user sends a design, the agent
 *  takes it, reports, delivers and revises, and the user's comment on the result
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
  const served = await serve.authored("course-page");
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
  const playground = page.locator("#look");
  const result = page.locator("#course-result-source");
  const icon = page.locator(".lf-fp-icon");
  const building = /building course\.html/;

  await playground.getByRole("button", { name: "Handbill" }).click();
  await page.locator("#inks-moss").click();
  await page.locator("#look-window").getByRole("radio", { name: "Phone" }).check();
  await sending(page, "the design", () =>
    playground.getByRole("button", { name: "Use this design" }).click(),
  );
  const sent = await latest("action");
  // The scene's window shapes what the user sees, not what they chose.
  expect((sent.detail as { values: unknown }).values).toEqual({
    arrange: "poster",
    inks: "moss",
    title: "condensed",
    print: "halftone",
    evenings: "weeks",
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
      "building course.html",
    ],
    { env },
  );
  await told(page);
  await expect(icon).toHaveAttribute("aria-label", building);

  const artifact = "<article>\n  <h1>Screenprinting for beginners</h1>\n</article>\n";
  const delivered = fs
    .readFileSync(path.join(served.pageDir, "index.html"), "utf8")
    .replace(
      "</lf-playground>",
      `</lf-playground>
      <section id="course-result">
        <lf-text-document id="course-result-source" source="course-result" class="language-html"></lf-text-document>
      </section>`,
    );
  const first = await served.publish(2, delivered, "Built the course page");
  await waitForRevision(page, first.revision);
  await served.setData("course-result", artifact);
  await expect(result).toContainText("<h1>Screenprinting for beginners</h1>");
  // A revision alone leaves the design owed; the agent settles it by name.
  await expect(icon).toHaveAttribute("aria-label", building);
  await served.run(["task", "status", served.pageDir, sent.id, "done"], { env });
  await told(page);
  await expect(icon).not.toHaveAttribute("aria-label", building);

  const evening = page.locator("#evening-3 p");
  await evening.scrollIntoViewIfNeeded();
  await evening.selectText();
  await page.keyboard.press("c");
  const field = page.locator(".lf-anchored-comment-box-draft leaf-text");
  await expect(field).toBeFocused();
  await writeField(field, "Name the emulsion we use, and keep these words.");
  await sending(page, "the comment", () => field.press("ControlOrMeta+Enter"));
  const comment = await latest("comment");
  const eveningWords = "Expose a screen from a photograph, broken into dots.";
  expect(comment.anchor).toMatchObject({ element: "evening-3", quote: eveningWords });
  await agentTakes(comment.id);

  await served.setData(
    "course-result",
    artifact.replace(
      "</article>",
      "  <p>Diazo emulsion, exposed for 90 seconds.</p>\n</article>",
    ),
  );
  await served.run(
    [
      "thread",
      "reply",
      served.pageDir,
      comment.id,
      "--done",
      "--text",
      "Named the emulsion.",
    ],
    { env },
  );
  const second = await served.publish(
    3,
    delivered.replace(
      "How should a course look on the studio’s new site?",
      "The course page, as built",
    ),
    "Named the emulsion",
  );
  await waitForRevision(page, second.revision);
  await expect(result).toContainText("Diazo emulsion");
  await expect
    .poll(() =>
      page.evaluate(() =>
        [...(CSS.highlights.get("lf-mark") ?? [])]
          .map(String)
          .join("")
          .replace(/\s+/g, " "),
      ),
    )
    .toBe(eveningWords);
});
