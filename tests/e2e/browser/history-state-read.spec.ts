/** A document Chrome loads from its history reads the server's current state. */
import { test } from "../harness/fixtures.ts";
import { leafPage } from "../harness/serve.ts";
import { openPage, waitForRevision } from "../harness/waits.ts";

test("a page loaded from history reads state from the server", async ({
  page,
  serve,
}) => {
  // A tab that held readings stores tail answers to them; Back must not hand the
  // fresh document, which holds none, one of those answers from the HTTP cache.
  const source = leafPage("History", "<h1>History</h1><p>First.</p>");
  const served = await serve(source);
  await openPage(page, served.baseUrl);

  const sentences = ["Second.", "Third.", "Fourth."] as const;
  for (let i = 0; i < sentences.length; i += 1) {
    const revision = i + 2;
    const sentence = sentences[i]!;
    await served.publish(revision, source.replace("First.", sentence), sentence);
    await waitForRevision(page, revision);
  }

  const draftsUrl = new URL("api/drafts", served.baseUrl);
  draftsUrl.search = "";
  await page.goto(draftsUrl.href);
  await page.goBack();
  await waitForRevision(page, 4);
});
