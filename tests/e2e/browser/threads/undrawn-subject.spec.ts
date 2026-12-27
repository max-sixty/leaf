/** A thread about something its widget doesn't draw now: what the user writes about
 *  anything else in the widget starts a thread of its own, and the thread keeps its name. */
import type { Page } from "playwright/test";
import { writeField } from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import {
  openPage,
  select,
  sending,
  tabOnto,
  told,
  wordBox,
} from "../../harness/waits.ts";
import { COMMENT_FIELD, lastComment } from "../aim/helpers.ts";
import { commentIds, threadHead } from "../anchors/helpers.ts";
import { DATA_PROJECTION_FILES, DATA_PROJECTION_HTML } from "../startup/helpers.ts";
import { marginCard, markerFor, serveMonthItems } from "./support.ts";

test.use({ watchShifts: false });

const send = (page: Page) =>
  sending(page, "the comment", () => page.keyboard.press("ControlOrMeta+Enter"));

// With `standIn`, which says the widget's data holds an item it hasn't drawn, as without.
for (const tag of ["lf-month-items", "lf-month-items-named"])
  test(`a comment on another item of ${tag} is its own while the first isn't drawn`, async ({
    page,
    serve,
  }) => {
    const served = await serveMonthItems(serve, tag);
    await openPage(page, served.url);
    const item = (name: string) => page.getByRole("button", { name, exact: true });
    await item("Pear in March").focus();
    await page.keyboard.press("c");
    await writeField(page.locator(COMMENT_FIELD), "Too early?");
    await send(page);
    const march = await lastComment(served);
    expect(march.anchor).toMatchObject({ datum: "pear/march" });
    await page.keyboard.press("Escape");
    await page.getByLabel("Month").fill("2");

    // By keyboard, on an item drawn in the first one's place.
    await page.locator("#t").click();
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(item("Pear in August")).toBeFocused();
    await expect(marginCard(page, march.id)).toHaveCount(0);
    await page.keyboard.press("c");
    await writeField(page.locator(COMMENT_FIELD), "Is it ripe?");
    await send(page);
    expect((await lastComment(served)).anchor).toMatchObject({ datum: "pear/august" });
    await page.keyboard.press("Escape");

    // From the first thread's own marker, `c` still writes in it.
    await tabOnto(markerFor(page, "beds").first());
    await page.keyboard.press("c");
    await expect(marginCard(page, march.id)).toBeVisible();
    await page.keyboard.type("Frost came late.");
    await send(page);
    expect((await served.readEvents()).at(-1)).toMatchObject({
      kind: "reply",
      parent: march.id,
    });
  });

// Rows named by their labels alone, with no `datumLabel` to name one that has gone.
const LABELLED_ROWS = `
import { Html, Schema } from "/vendor/effect-ui.js";
import { datumMarks, defineWidget, drawRoot, InputReading, widgetProps } from "/runtime/effect-widget.js";
const Rows = Html.component({
  name: "Rows",
  props: Schema.Struct({ ...widgetProps, value: Schema.optional(InputReading()) }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) =>
    drawRoot(h, (root) =>
      root.children(
        (h.props.value?.value ?? []).map(({ key, value }) =>
          h.p
            .key(key)
            .attrs(datumMarks(key, null, { label: "Service " + key, identity: key }))
            .children(value),
        ),
      ),
    ),
});
export default defineWidget("lf-feed", Rows);
`;

test("a passage across two rows keeps its whole name once its last row has gone", async ({
  page,
  serve,
}) => {
  const served = await serve(DATA_PROJECTION_HTML, {
    files: { ...DATA_PROJECTION_FILES, "page/widgets/lf-feed.js": LABELLED_ROWS },
  });
  const api = { key: "api", value: "Ready since Monday" };
  await served.setData("deployments", [
    api,
    { key: "worker", value: "Still starting" },
  ]);
  await openPage(page, served.url);
  const start = await wordBox(page.locator('[data-lf-datum="api"]'), "since");
  const end = await wordBox(page.locator('[data-lf-datum="worker"]'), "Still");
  await select(
    page,
    [start.x + 1, start.y + start.height / 2],
    [end.right - 1, end.y + end.height / 2],
  );
  await page.keyboard.press("c");
  await writeField(page.locator(COMMENT_FIELD), "Which first?");
  await send(page);
  expect((await lastComment(served)).anchor).toMatchObject({
    from: "api",
    datum: "worker",
    shown: { label: "Service api – Service worker" },
  });
  const [id] = await commentIds(served);
  await expect(await threadHead(page, id!)).toContainText(
    "Service api – Service worker",
  );

  await served.setData("deployments", [api]);
  await told(page);
  await expect(page.locator('[data-lf-datum="worker"]')).toHaveCount(0);
  await expect(await threadHead(page, id!)).toContainText(
    "· Service api – Service worker",
  );
});
