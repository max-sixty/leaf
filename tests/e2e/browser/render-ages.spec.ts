/** An age an author writes (`lf-age`) is drawn over the time they wrote, which stays
 *  the page's words. */
import fs from "node:fs";
import path from "node:path";
import type * as Anchors from "../../in_page/anchors.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { leafPage } from "../harness/serve.ts";
import { REPO_ROOT } from "../harness/session.ts";
import { openPage } from "../harness/waits.ts";
import { consumeBrowserErrors } from "../harness/watches.ts";

const anchors = inPage<typeof Anchors>("tests/in_page/anchors.js");

const SHADOW_STAGE = {
  "lf-shadow-stage": {
    description: "A widget that stages its authored children in a shadow tree.",
    attributes: { properties: {}, required: ["id"] },
    content: "markup",
    shadow: true,
    example: '<lf-shadow-stage id="example"><p>Words.</p></lf-shadow-stage>',
  },
};

const SHADOW_STAGE_MODULE = fs.readFileSync(
  path.join(REPO_ROOT, "tests", "fixtures", "widgets", "authored-shadow-stage.js"),
  "utf8",
);

function threeDaysAgoIso(): string {
  return new Date(Date.now() - 3 * 24 * 60 * 60 * 1000)
    .toISOString()
    .replace(/\.\d{3}Z$/, "Z");
}

function agesPage(): string {
  const recent = threeDaysAgoIso();
  return leafPage(
    "Ages",
    `<h1>Runs</h1><p id="ran">The import last ran <lf-age datetime="${recent}">recent run</lf-age>, and nothing has failed since.</p>`,
  );
}

test(
  "an age is quoted by the time its author wrote",
  { tag: "@firefox" },
  async ({ page, serve }) => {
    const served = await serve(agesPage());
    await openPage(page, served.url);

    const age = page.locator("#ran lf-age");
    const drawn = await age.evaluate((el) => el.shadowRoot?.textContent?.trim() ?? "");
    expect(drawn).toBe("3d ago");

    const box = await age.boundingBox();
    if (!box) throw new Error("lf-age missing bounding box");
    // Its first word, the figure.
    await page.mouse.dblclick(box.x + 6, box.y + box.height / 2);
    const anchor = await anchors.call("selectedPassage", page);
    expect(anchor?.quote).toBe("recent run");
  },
);

test("a folded row holding an age stands where a move puts it", async ({
  page,
  serve,
}) => {
  const recent = threeDaysAgoIso();
  const rows = Array.from(
    { length: 4 },
    (_, n) =>
      `<li id="room-${n}"><details><summary>Room ${n}</summary><p>Note ${n}</p>` +
      `<lf-age datetime="${recent}"></lf-age></details></li>`,
  ).join("");
  // A sibling rule ending in `*`, which Chromium's fault also needs, as Leaf's frame
  // trim holds one; it need match nothing.
  const served = await serve(
    leafPage("Rooms", `<ol id="rooms">${rows}</ol>`, {
      head: "<style>i + * { color: inherit; }</style>",
    }),
  );
  await openPage(page, served.url);

  const tops = await page.evaluate(async () => {
    const frame = () =>
      new Promise<void>((done) =>
        requestAnimationFrame(() => requestAnimationFrame(() => done())),
      );
    const rooms = document.getElementById("rooms") as
      | (HTMLElement & { moveBefore(node: Node, child: Node | null): void })
      | null;
    const row = document.getElementById("room-2");
    if (!rooms || !row) throw new Error("missing #rooms or #room-2");
    const para = row.querySelector("p");
    if (!para) throw new Error("missing paragraph inside #room-2");
    para.style.color = "red";
    rooms.moveBefore(row, rooms.firstElementChild);
    await frame();
    return [...rooms.children].map(
      (li) => [li.id, li.getBoundingClientRect().top] as const,
    );
  });
  const byPlace = [...tops].sort((a, b) => a[1] - b[1]).map(([key]) => key);
  expect(byPlace, JSON.stringify(tops)).toEqual(tops.map(([key]) => key));
  // The script's move has no input behind it, so the shift watch reports the rows.
  await consumeBrowserErrors(page, { code: "moved-without-input" });
});

test("an age keeps its words on one line in either tree", async ({ page, serve }) => {
  const recent = threeDaysAgoIso();
  const age = `<lf-age datetime="${recent}"></lf-age>`;
  const served = await serve(
    leafPage(
      "Ages",
      `<p id="page-age">Ran ${age}.</p>` +
        `<lf-shadow-stage id="stage"><p>Ran ${age}.</p></lf-shadow-stage>`,
    ),
    {
      files: {
        "page/registry.json": JSON.stringify(SHADOW_STAGE),
        "page/widgets/lf-shadow-stage.js": SHADOW_STAGE_MODULE,
      },
    },
  );
  await openPage(page, served.url);

  await expect
    .poll(() =>
      page.evaluate(() =>
        Boolean(
          document
            .querySelector("#stage")
            ?.shadowRoot?.querySelector("lf-age")
            ?.shadowRoot?.querySelector("time"),
        ),
      ),
    )
    .toBe(true);

  const spaces = await page.evaluate(() => {
    const pageAge = document.querySelector("#page-age lf-age");
    const shadowAge = document
      .querySelector("#stage")
      ?.shadowRoot?.querySelector("lf-age");
    return [pageAge, shadowAge].map((el) => {
      const time = el?.shadowRoot?.querySelector("time");
      if (!time) throw new Error("missing time inside lf-age");
      return getComputedStyle(time).whiteSpace;
    });
  });
  expect(spaces).toEqual(["nowrap", "nowrap"]);
});
