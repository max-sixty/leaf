/** Modifier aiming, Design mode on hoisted margin actions, typed diagram and
 *  film part anchors, and incremental comment-box growth without scrolling the page. */
import type { Locator } from "playwright/test";
import type * as ControlName from "../../../dev/in_page/control_name.ts";
import {
  boxOf,
  expectCommentNotes,
  openPanelThread,
  writeField,
} from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { SUGGESTION_PAGE } from "../harness/pages.ts";
import { leafPage, runLeaf } from "../harness/serve.ts";
import {
  openPage,
  rendered,
  resized,
  roundTrip,
  sending,
  told,
  waitForRevision,
  waitUntilReady,
} from "../harness/waits.ts";
import {
  aimedId,
  altClick,
  COMMENT_BAR,
  draftMarkId,
  openCompactComment,
  renderAim,
  shownWindow,
} from "../browser/aim/helpers.ts";
import { TYPED_PARTS_PAGE } from "../harness/pages.ts";
import { rep } from "../browser/widgets/helpers.ts";

test.use({ watchShifts: false });

const controlName = inPage<typeof ControlName>("dev/in_page/control_name.js");

const DRAFT = `${COMMENT_BAR}-draft`;
const QUOTE = "#lf-anchored-comment-box-quote";
const PRESS =
  "[data-lf-offer], [role=tab], [role=button], .lf-btn, .lf-pick, button, summary";

const TAB_AIM_PAGE = leafPage(
  "tab aim",
  `
<h1>Review the route</h1>
<lf-tabs id="aim-tabs">
  <lf-tab id="aim-current" label="Current"><p>The current route is covered.</p></lf-tab>
  <lf-tab id="aim-context" label="Context"><p>Rain moved the route.</p></lf-tab>
</lf-tabs>
`,
);

const TYPED_PARTS_V2 = TYPED_PARTS_PAGE.replace(
  "  [*] --&gt; Queued\n",
  "  [*] --&gt; Fresh\n  Fresh --&gt; Queued\n",
);

for (const [placement, at] of [
  ["bottom-start", 0.15],
  ["top-start", 0.5],
] as const) {
  test(`typing moves the comment box and leaves the page still (${placement})`, async ({
    page,
    serve,
  }) => {
    const sentence =
      "The reviewer weighs each claim against the evidence offered so far. ".repeat(3);
    const paragraphs = rep(30, (n) => `<p id="p${n}">${sentence}</p>`);
    const served = await serve(leafPage("Typing room", paragraphs));
    await openPage(page, served.url);
    await resized(page, 900, 700);
    const passage = page.locator("#p12");
    await passage.evaluate(
      (node, ratio) =>
        scrollBy({
          top: node.getBoundingClientRect().top - innerHeight * ratio,
          behavior: "instant",
        }),
      at,
    );
    await rendered(page);
    await altClick(passage, { x: 40, y: 10 });
    const field = await openCompactComment(page);
    const bar = page.locator(COMMENT_BAR);
    await expect(bar).toHaveAttribute("data-lf-placement", placement);
    const bounds = await shownWindow.call("bounds", page, 8);
    const scroll = await page.evaluate(() => scrollY);
    const start = await boxOf(bar);
    const lines = Array.from(
      { length: 22 },
      (_, n) => `Line ${n} of a comment that keeps growing`,
    );
    for (const line of lines) {
      await page.keyboard.type(line);
      await page.keyboard.press("Shift+Enter");
      await rendered(page);
      const box = await boxOf(bar);
      expect(await page.evaluate(() => scrollY), line).toBe(scroll);
      expect(box.y, line).toBeGreaterThanOrEqual(bounds.top - 0.5);
      expect(box.y + box.height, line).toBeLessThanOrEqual(bounds.bottom + 0.5);
    }
    await expect(field).toHaveJSProperty("value", `${lines.join("\n")}\n`);
    await expect(bar).toHaveAttribute("data-lf-placement", placement);
    const grown = await boxOf(bar);
    // Grown past the room its side showed, so it moved rather than the page.
    const room =
      placement === "bottom-start"
        ? bounds.bottom - start.y
        : start.y + start.height - bounds.top;
    expect(grown.height).toBeGreaterThan(room);
  });
}

const AIM_PRESS_CASES: readonly {
  readonly name: "tabs" | "release-notes" | "ship-review";
  readonly requiredPaths: readonly string[];
}[] = [
  { name: "tabs", requiredPaths: ["tab click"] },
  {
    name: "release-notes",
    requiredPaths: ["draft mousedown", "suggestion margin control"],
  },
  { name: "ship-review", requiredPaths: ["option click", "existing mark"] },
];

for (const { name, requiredPaths } of AIM_PRESS_CASES) {
  test(`an aimed press does only what the outline promised (${name})`, async ({
    isolatedSession,
    page,
    serve,
  }) => {
    test.slow();
    const served =
      name === "tabs"
        ? await serve(TAB_AIM_PAGE)
        : name === "ship-review"
          ? await serve.authored("ship-review", { log: false })
          : await serve.authored("release-notes");
    if (name === "ship-review") {
      await served.postEvent({
        kind: "comment",
        revision: 1,
        anchor: { element: "off-workaround-review" },
        text: "Keep the upstream dependency visible.",
      });
      await served.postEvent({
        kind: "action",
        revision: 1,
        widget: "off-workaround-review",
        verb: "choose",
        detail: { value: ["off-workaround-approve"] },
      });
    }
    await openPage(page, served.url);

    const actionIds = async () =>
      (await served.readEvents())
        .filter((e) => e.kind === "action")
        .map((e) => e["id"]);
    const seeded = await actionIds();

    const registry = JSON.parse(
      await runLeaf(["page", "reference", served.pageDir], isolatedSession.env),
    ) as Record<string, unknown>;
    const tags = Object.keys(registry)
      .filter((tag) => tag.startsWith("lf-"))
      .join(", ");
    const targets =
      `:is(${PRESS}, ${tags}):not(.lf-chrome *), ` +
      ".lf-margin-cluster :is([data-lf-margin-entry-key=accept], [data-lf-margin-entry-key=reject])";

    const total = await page.locator(targets).count();
    let pressed = 0;
    let aimed = 0;
    const reachedPaths = new Set<string>();

    for (let i = 0; i < total; i += 1) {
      const target = page.locator(targets).nth(i);
      if (!(await target.isVisible())) continue;
      if (!(await target.evaluate((el) => el.getClientRects().length))) continue;
      await target.scrollIntoViewIfNeeded();
      const point = await target.evaluate((el): readonly [number, number] | null => {
        const r = el.getBoundingClientRect();
        const spots: readonly (readonly [number, number])[] = [
          [r.left + Math.min(8, r.width / 2), r.top + Math.min(8, r.height / 2)],
          [r.left + r.width / 2, r.top + r.height / 2],
        ];
        // Firefox reports a pointer at whole pixels, where a fraction can name a neighbor.
        for (const [x, y] of spots.map(
          (spot) => spot.map(Math.round) as [number, number],
        )) {
          let at: Element | null = document.elementFromPoint(x, y);
          for (
            let inner = at?.shadowRoot?.elementFromPoint(x, y);
            inner && inner !== at;
            inner = at?.shadowRoot?.elementFromPoint(x, y)
          ) {
            at = inner;
          }
          for (
            ;
            at;
            at =
              at.parentElement ??
              (at.getRootNode() instanceof ShadowRoot
                ? (at.getRootNode() as ShadowRoot).host
                : null)
          ) {
            if (at === el) return [x, y];
          }
        }
        return null;
      });
      if (!point) continue;

      const targetPaths = new Set(
        await target.evaluate((el) =>
          (
            [
              [el.matches("[role=tab]"), "tab click"],
              [
                el.matches(".lf-pick") || Boolean(el.closest("lf-option")),
                "option click",
              ],
              [
                el.matches("lf-draft") || Boolean(el.closest("lf-draft")),
                "draft mousedown",
              ],
              [
                el.matches(
                  "[data-lf-margin-entry-key=accept], [data-lf-margin-entry-key=reject]",
                ),
                "suggestion control",
              ],
            ] as const
          )
            .filter(([reached]) => reached)
            .map(([, pathName]) => pathName),
        ),
      );
      for (const pathName of targetPaths) {
        if (pathName !== "suggestion control") reachedPaths.add(pathName);
      }

      const label = await controlName.call("named", target);
      const before = await renderAim.call("pageMarkup", page);
      await page.mouse.move(point[0], point[1]);
      const resting = (await renderAim.call("cursorAt", page, point[0], point[1]))
        .cursor;
      await page.keyboard.down("Alt");
      const promised = await aimedId(page);
      const armed = await renderAim.call("cursorAt", page, point[0], point[1]);
      const expected = promised
        ? ["pointer"]
        : armed.control
          ? [resting, "default"]
          : ["default"];
      expect(
        expected,
        `holding ⌥ over ${label} in ${name} promised ${String(promised)} and pointed a ${String(armed.cursor)} cursor at it`,
      ).toContain(armed.cursor);

      const alreadyMarked = Boolean(
        promised &&
        (await page
          .locator(
            `[data-lf-margin-for="${promised}"] .lf-margin-marker[data-lf-kinds~="comment"]`,
          )
          .count()),
      );
      await page.mouse.click(point[0], point[1]);
      await page.keyboard.up("Alt");

      const focusInPage = await page.evaluate(() => {
        const at = document.activeElement;
        return Boolean(at) && at !== document.body && !at!.closest(".lf-chrome");
      });
      expect(
        focusInPage,
        `⌥-clicking ${label} in ${name} focused the control under the aim`,
      ).toBe(false);

      const bar = page.locator(COMMENT_BAR);
      const draft = page.locator(DRAFT);
      if (targetPaths.has("suggestion control") && promised) {
        reachedPaths.add("suggestion margin control");
      }
      if (promised === null) {
        await expect(bar).toBeHidden();
        await expect(draft).toBeHidden();
      } else {
        await openCompactComment(page);
        const mark = await draftMarkId(page);
        if (alreadyMarked) reachedPaths.add("existing mark");
        expect(
          mark,
          `⌥-clicking ${label} in ${name} promised ${promised} and commented on ${String(mark)}`,
        ).toBe(promised);

        const unshown = await page.evaluate(() =>
          [...document.querySelectorAll("[data-lf-mark~=pending]")]
            .filter((el) => {
              const b = el.getBoundingClientRect();
              return !(b.width && b.height);
            })
            .map((el) => el.tagName.toLowerCase()),
        );
        expect(
          unshown,
          `⌥-clicking ${label} in ${name} outlined elements with no box`,
        ).toEqual([]);

        // Where Escape lands, read just before it: Firefox once kept the draft open
        // after it (#12602), and the trace records neither focus nor tooltips.
        const escapeMeets = await page.evaluate(() => {
          const at = document.activeElement;
          const tips = [...document.querySelectorAll("[role=tooltip]")].map((tip) =>
            (tip.textContent ?? "").trim(),
          );
          const focus = at
            ? `${at.tagName.toLowerCase()}.${[...at.classList].join(".")}`
            : "none";
          return `focus ${focus}, tooltips ${JSON.stringify(tips)}`;
        });
        await page.keyboard.press("Escape");
        await expect(
          draft,
          `Escape after ⌥-clicking ${label} in ${name} met ${escapeMeets}`,
        ).toBeHidden();
        await page.evaluate(() => {
          (document.activeElement as HTMLElement | null)?.blur?.();
        });
        await rendered(page);
        aimed += 1;
      }

      expect(
        await renderAim.call("pageMarkup", page),
        `⌥-clicking ${label} in ${name} changed the page`,
      ).toBe(before);
      pressed += 1;
    }

    expect(pressed, `${name} pressed nothing`).toBeGreaterThan(0);
    expect(aimed, `${name} outlined nothing`).toBeGreaterThan(0);
    for (const required of requiredPaths) {
      expect(
        reachedPaths.has(required),
        `${name} missed required path ${required}; reached ${JSON.stringify([...reachedPaths])}`,
      ).toBe(true);
    }

    await roundTrip(page);
    expect(
      await actionIds(),
      `⌥-clicking through ${name} left an unpromised action in the log`,
    ).toEqual(seeded);
  });
}

test("Design mode comments on a margin action without performing it", async ({
  page,
  serve,
}) => {
  const served = await serve(SUGGESTION_PAGE);
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await page.keyboard.press("l");
  const accept = page.locator(
    '[data-lf-margin-for="sug-refill"] [data-lf-margin-entry-key=accept]',
  );
  await expect(accept).toBeVisible();

  await accept.hover();
  await expect(page.locator(".lf-inspect-tag")).toHaveText(
    /^Accept .* · lf-suggestion · sug-refill$/,
  );
  await accept.click();

  await expect(page.locator(DRAFT)).toBeVisible();
  await expect(page.locator(QUOTE)).toHaveText(
    /^design · Accept .* · lf-suggestion · sug-refill$/,
  );
  expect(
    await page.locator("#sug-refill").getAttribute("aria-busy"),
    "the margin entry action started while Design mode was opening its comment",
  ).toBeNull();
  await roundTrip(page);
  expect(
    (await served.readEvents()).filter(
      (event) => event.kind === "action" && event["widget"] === "sug-refill",
    ),
    "the margin entry action reached the durable log despite Design mode",
  ).toEqual([]);
});

test("a declared box takes its comment on every type that carries an id", async ({
  page,
  serve,
}) => {
  const served = await serve(TYPED_PARTS_PAGE);
  await openPage(page, served.baseUrl);

  const expectedParts: Readonly<Record<string, readonly string[]>> = {
    life: ["Queued", "Working", "Fetch", "Build", "Done"],
    shape: ["RUNNER", "JOB"],
    path: ["A", "B"],
    exchange: ["User", "Server"],
    model: ["Job", "Runner"],
    trend: [],
  };
  const parts = await renderAim.all("partMarks", page.locator("lf-diagram"));
  expect(
    Object.fromEntries(
      Object.entries(parts).map(([diagram, held]) => [
        diagram,
        held.map(([id]) => id).toSorted(),
      ]),
    ),
  ).toEqual(
    Object.fromEntries(
      Object.entries(expectedParts).map(([diagram, names]) => [
        diagram,
        names.map((name) => `node:${name}`).toSorted(),
      ]),
    ),
  );

  const aim = async (
    target: Locator,
    position?: { readonly x: number; readonly y: number },
  ) => {
    await altClick(target, position);
    await openCompactComment(page);
  };
  const draftField = page.locator(`${DRAFT} leaf-text`);

  const comments: readonly (readonly [string, string, string])[] = [
    ["life", "Queued", "Queued"],
    ["shape", "RUNNER", "RUNNER"],
    ["path", "A", "Bold and plain"],
    ["exchange", "User", "User"],
    ["model", "Job", "Job"],
  ];

  const boxOf = (diagram: string, node: string) =>
    page.locator(`#${diagram} g[data-id="${node}"]:not(.pele-actor-footer)`);
  const state = boxOf("life", "Queued");
  for (const [diagram, node, label] of comments) {
    await aim(boxOf(diagram, node));
    await expect(page.locator(QUOTE)).toHaveText(`§ diagram · ${label}`);
    await writeField(draftField, `note on ${label}`);
    await sending(page, `the ${diagram} comment`, () =>
      page.keyboard.press("ControlOrMeta+Enter"),
    );
    await expectCommentNotes(page, `#${diagram}`, 1);
    await page.keyboard.press("Escape");
    await expect(page.locator(".lf-margin-preview-card")).toBeHidden();
  }

  // A composite state and a box inside it each take their own aim.
  await aim(page.locator('#life g[data-id="Build"]'));
  await expect(page.locator(QUOTE)).toHaveText("§ diagram · Build");
  await page.keyboard.press("Escape");
  await aim(page.locator('#life g[data-id="Working"]'), { x: 6, y: 6 });
  await expect(page.locator(QUOTE)).toHaveText("§ diagram · Working");
  await page.keyboard.press("Escape");

  const posted = (await served.readEvents()).filter((e) => e.kind === "comment");
  expect(
    posted.map((event) => {
      const anchor = event["anchor"] as { element?: string; part?: string };
      return [anchor.element, anchor.part];
    }),
  ).toEqual(comments.map(([diagram, node]) => [diagram, `node:${node}`]));

  const queued = page.locator('[data-lf-margin-for="life"][aria-label*="Queued"]');
  await expect(queued).toHaveCount(1);
  await expect(
    page.locator('[data-lf-margin-for="shape"][aria-label*="RUNNER"]'),
  ).toHaveCount(1);
  await expect(page.locator('[data-lf-margin-for="life"]')).toHaveCount(1);

  // v2 rebuilds the SVG around an inserted state. The thread follows the authored
  // token to the replacement box rather than retaining a detached renderer node.
  await state.evaluate((el) => {
    (window as Window & { lfOldQueued?: Element }).lfOldQueued = el;
  });
  await served.publish(2, TYPED_PARTS_V2, "one state earlier");
  await told(page);
  await waitForRevision(page, 2);
  await page.waitForFunction(
    () => !(window as Window & { lfOldQueued?: Element }).lfOldQueued?.isConnected,
  );
  await queued.locator(".lf-margin-marker").hover();
  await expect(
    page.locator(
      '#life g[data-id="Queued"][data-lf-mark~="hover"], ' +
        '#life g[data-id="Queued"] [data-lf-mark~="hover"]',
    ),
  ).toHaveCount(1);
  await page.mouse.move(0, 0);

  await page.reload();
  await waitUntilReady(page);
  for (const [diagram, , label] of comments) {
    await expect(
      page.locator(`[data-lf-margin-for="${diagram}"][aria-label*="${label}"]`),
    ).toHaveCount(1);
    await expectCommentNotes(page, `#${diagram}`, 1);
  }
});

test("a comment on a sort film's step returns to the input and step it was made on", async ({
  browser,
  serve,
}) => {
  const served = await serve.authored("rust-sort");
  const page = await openPage(
    await browser.newPage({
      reducedMotion: "reduce",
      viewport: { width: 1715, height: 1046 },
    }),
    served.url,
  );
  const film = page.locator("#sort-film");
  const moment = film.locator(".sort-moment");
  const stands = (part: string) =>
    expect(moment).toHaveAttribute("data-lf-part", `moment:${part}`);
  for (const control of [".sort-play", ".sort-scrub"]) {
    await film.locator(control).focus();
    await page.keyboard.press("ArrowRight");
    await stands("random:7:1");
    await page.keyboard.press("ArrowLeft");
    await stands("random:7:0");
  }

  await moment.click({ modifiers: ["Alt"] });
  const draft = page.locator(".lf-anchored-comment-box-draft");
  await expect(draft.locator("blockquote")).toContainText("Random, shuffle 7, step 1");
  await writeField(draft.locator("leaf-text"), "Why does this run start here?");
  await draft.locator("leaf-text").press("Enter");
  await expect(page.getByRole("dialog", { name: /Thread for/ })).toBeVisible();
  const comment = (await served.readEvents()).find(({ kind }) => kind === "comment")!;
  expect(comment["anchor"]).toMatchObject({
    element: "sort-film",
    part: "moment:random:7:0",
  });
  await page.getByRole("button", { name: "Close thread card" }).click();

  await film.locator('input[value="nearly"]').check();
  await stands("nearly:7:0");
  const view = await openPanelThread(page, String(comment.id));
  await expect(view.locator(".lf-quote-label")).toContainText(
    "Random, shuffle 7, step 1",
  );
  await page.locator(".lf-fp-close").click();
  await page.getByRole("button", { name: "1 comment" }).press("Enter");
  await stands("random:7:0");
});
