/** Questions: option layout and answer clearing, the keyboard walk and its arrival,
 *  digit bindings and badges, and the ring around a decision. */
import fs from "node:fs";
import path from "node:path";
import type { Browser, Page } from "playwright/test";
import type * as Landing from "../../../in_page/landing.ts";
import {
  boxOf,
  expectCommentNotes,
  panelField,
  textField,
  undo,
  writeField,
} from "../../harness/actions.ts";
import { expect, test } from "../../harness/fixtures.ts";
import { inPage } from "../../harness/in-page.ts";
import {
  mediaPath,
  QUESTIONS_PAGE,
  serveQuestions,
  solidSvg,
} from "../../harness/pages.ts";
import { leafPage, type ServeFixture } from "../../harness/serve.ts";
import { REPO_ROOT } from "../../harness/session.ts";
import {
  availableCommands,
  expectKeyFaces,
  expectNear,
  holdRoutes,
  observeLiveRegion,
  openPage,
  panelTab,
  rendered,
  resized,
  roundTrip,
  scrollSettled,
  sending,
  waitForRevision,
  waitUntilReady,
} from "../../harness/waits.ts";
import { consumeBrowserErrors, httpErrorConsole } from "../../harness/watches.ts";
import { pageWidgets, widgetFixture } from "../../harness/widget-fixture.ts";
import {
  activeDigitBindings,
  expectQuestionsAnswered,
  QUESTIONS_IN_ORDER,
} from "../projection/helpers.ts";
import { expectAcceptAll, QUESTION_WITH_CONTEXT_PAGE } from "./helpers.ts";

test.use({ watchShifts: false });

const landingInPage = inPage<typeof Landing>("tests/in_page/landing.js");

const CURRENT_QUESTION =
  "main [data-lf-in-question]:not([data-lf-in-question] [data-lf-in-question])";

const SHOT_BEFORE = solidSvg(600, 300, "#d2dceb");
const SHOT_AFTER = solidSvg(600, 300, "#ebd7cd");
const SHOT_BEFORE_SRC = mediaPath(SHOT_BEFORE);
const SHOT_AFTER_SRC = mediaPath(SHOT_AFTER);

const acrossQuestion = (id: string, across: string, width: string) =>
  `<lf-group id="${id}" label="How long should logs be kept?">` +
  `<hgroup><p>Retention</p><h3 id="${id}-h">How long should logs be kept?</h3></hgroup>` +
  `<figure><table id="${id}-figure"><thead><tr><th>Store</th><th align="right">Daily GB</th></tr></thead>` +
  `<tbody><tr><td>Hot</td><td align="right">40</td></tr><tr><td>Warm</td><td align="right">120</td></tr></tbody></table></figure>` +
  `<lf-options id="${id}-choice"${across}${width}>` +
  `<lf-option id="${id}-7" label="7 days"><strong>7 days</strong> The cheapest.` +
  `<lf-options id="${id}-nested"><lf-option id="${id}-hot" label="Hot only"><strong>Hot only</strong> Drop warm at once.</lf-option>` +
  `<lf-option id="${id}-both" label="Both tiers"><strong>Both tiers</strong> Keep warm a week.</lf-option></lf-options></lf-option>` +
  `<lf-option id="${id}-30" label="30 days"><strong>30 days</strong> Covers every incident review.</lf-option>` +
  `<lf-option id="${id}-90" label="90 days"><strong>90 days</strong> Covers a quarter's audit.</lf-option></lf-options>` +
  `<p>Whichever you pick, the hot tier keeps a day.</p></lf-group>`;

const picturedQuestion = (id: string, width: string) =>
  `<lf-group id="${id}" label="Should each item say where it sits in the plan?"><h3 id="${id}-h">Should each item say where it sits in the plan?</h3>` +
  `<lf-options id="${id}-choice"${width}>` +
  `<lf-option id="${id}-yes" label="Show the goal and step"><strong>Show the goal and step</strong> A line over each item.` +
  `<p><a href="#${id}-yes-picture"><svg id="${id}-yes-picture" class="lf-drawing" viewBox="0 0 480 240" width="480" height="240" role="img" aria-label="Items under their step"><rect width="480" height="240" fill="none" stroke="currentColor" /></svg></a></p></lf-option>` +
  `<lf-option id="${id}-no" label="Leave the list as it is"><strong>Leave the list as it is</strong> Items as today.` +
  `<p><a href="#${id}-no-picture"><svg id="${id}-no-picture" class="lf-drawing" viewBox="0 0 480 240" width="480" height="240" role="img" aria-label="Items as today"><rect width="480" height="240" fill="none" stroke="currentColor" /></svg></a></p></lf-option>` +
  `</lf-options></lf-group>`;

const chippedQuestion = (
  id: string,
  cards: readonly (readonly [readonly string[], string, string])[],
) =>
  `<lf-group id="${id}" label="Which fix first?"><h3 id="${id}-h">Which fix first?</h3>` +
  `<svg class="lf-drawing" viewBox="0 0 480 60" role="img" aria-label="Loss by fix"><rect width="480" height="60" fill="none" stroke="currentColor" /></svg>` +
  `<lf-options id="${id}-choice" across>` +
  cards
    .map(
      ([chips, title, state], n) =>
        `<lf-option id="${id}-${n}" label="${title}"${state === "selected" ? " selected" : ""}>${chips.map((c) => `<small class="lf-tag">${c}</small>`).join("")}<strong${state === "recommended" ? ' class="lf-recommended"' : ""}>${title}</strong><p>Its consequence.</p></lf-option>`,
    )
    .join("") +
  `</lf-options></lf-group>`;

const SEATED_VERBS = {
  settle: {
    detail: {
      properties: { answer: { type: "string", enum: ["yes", "no"] } },
      required: ["answer"],
    },
    unit: "widget",
  },
};

const strictlyIncreasing = (nums: readonly number[]) =>
  nums.every((n, i) => i === 0 || n > nums[i - 1]!);

function readAcrossGeometry(page: Page, id: string) {
  return page.evaluate((groupId) => {
    const box = (s: string) =>
      document.getElementById(`${groupId}-${s}`)!.getBoundingClientRect();
    const cards = ["7", "30", "90"].map(box);
    return {
      figureBottom: box("figure").bottom,
      tops: cards.map((c) => Math.round(c.top)),
      lefts: cards.map((c) => Math.round(c.left)),
      widths: cards.map((c) => Math.round(c.width)),
      nested: ["hot", "both"].map((s) => Math.round(box(s).top)),
      list: Math.round(box("choice").width),
      question: Math.round(
        document.getElementById(groupId)!.getBoundingClientRect().width,
      ),
    };
  }, id);
}

async function walkedTo(page: Page, target: string): Promise<void> {
  await page.keyboard.press("q");
  await expect(page.locator(target)).toBeFocused();
  await rendered(page);
}

async function walkDownToSugRefill(page: Page) {
  await resized(page, 900, 400);
  await page.keyboard.press("q");
  await expect(page.locator("#live-question-decision")).toHaveAttribute(
    "data-lf-in-question",
    "1",
  );
  await scrollSettled(page);
  const was = await page.evaluate(() => document.scrollingElement!.scrollTop);
  expect(was).toBeGreaterThan(0);

  await page.keyboard.press("q");
  await expect(page.locator("#sug-refill")).toHaveAttribute("data-lf-in-question", "1");
  const rect = await page.evaluate(() => {
    const r = document.getElementById("sug-refill")!.getBoundingClientRect();
    return [r.width, r.height] as const;
  });
  await scrollSettled(page);
  expect(
    await page.evaluate(() => document.scrollingElement!.scrollTop),
  ).toBeGreaterThan(was);
  expect(
    await page.evaluate(() => {
      const r = document.createRange();
      r.selectNodeContents(document.getElementById("sug-refill")!);
      const box = r.getBoundingClientRect();
      return box.top >= 0 && box.bottom <= innerHeight;
    }),
  ).toBe(true);
  return rect;
}

test(
  "a press on an option's picture or caption leaves the choice, and one on its words picks",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const drawing = '<svg viewBox="0 0 40 20" role="img" aria-label="A sign">';
    const option = (id: string, name: string) =>
      `<lf-option id="${id}" label="${name}"><strong>${name}</strong>` +
      `<svg class="icon" width="20" height="20" role="presentation"><rect width="20" height="20"></rect></svg>` +
      `<figure>${drawing}<rect width="40" height="20" fill="teal"></rect></svg>` +
      `<figcaption>At the stile · <a href="#whole">whole photo</a></figcaption></figure>` +
      `<div class="alone">${drawing}<rect width="40" height="20" fill="olive"></rect></svg></div>` +
      `<p>Letters cut in ${name.toLowerCase()}.</p></lf-option>`;
    const served = await serve(
      leafPage(
        "Signs",
        `<lf-group id="q" label="Which sign?"><h2>Which sign?</h2><lf-options id="sign">${option("oak", "Oak")}${option("slate", "Slate")}</lf-options></lf-group>`,
        {
          head: "<style>figure svg, .alone svg { width: 200px; display: block }</style>",
        },
      ),
    );
    const page = await openPage(
      await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true }),
      served.url,
    );
    const picked = page.locator("#sign > lf-option[selected]");
    await page.locator("#oak p").tap();
    await expect(picked).toHaveAttribute("id", "oak");
    const slate = page.locator("#slate");
    for (const part of ["figure svg", "figcaption", ".alone svg"]) {
      const at = slate.locator(part);
      const { width, height } = (await at.boundingBox())!;
      const position = { x: width - 20, y: height / 2 };
      await at.tap({ position });
      await at.click({ position });
      await rendered(page);
      await expect(picked, part).toHaveAttribute("id", "oak");
    }
    await slate.locator(".icon").tap();
    await expect(picked).toHaveAttribute("id", "slate");
  },
);

test("titled options stand apart and names alone join", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "options holding their pictures",
      "<h1>Plan context</h1>" +
        picturedQuestion("pictured", "") +
        picturedQuestion("widened", ' data-width="wide"') +
        picturedQuestion("across", ' data-width="wide" across') +
        '<lf-group id="captured" label="Which panel?"><h3 id="captured-h">Which panel?</h3><lf-options id="captured-choice">' +
        `<lf-option id="captured-yes" label="Both lines"><strong>Both lines</strong> <a href="${SHOT_BEFORE_SRC}"><img id="captured-yes-picture" src="${SHOT_BEFORE_SRC}" alt="Both lines"></a></lf-option>` +
        `<lf-option id="captured-no" label="One line"><strong>One line</strong> <a href="${SHOT_AFTER_SRC}"><img id="captured-no-picture" src="${SHOT_AFTER_SRC}" alt="One line"></a></lf-option>` +
        "</lf-options></lf-group>" +
        '<lf-group id="rowed" label="Which route?"><h3 id="rowed-h">Which route?</h3><lf-options id="rowed-choice">' +
        '<lf-option id="rowed-yes">Along the fence<svg id="rowed-yes-picture" class="lf-drawing" viewBox="0 0 300 60" width="300" height="60" role="img" aria-label="Along the fence"><rect width="300" height="60" fill="none" stroke="currentColor" /></svg></lf-option>' +
        '<lf-option id="rowed-no">Under the lawn<svg id="rowed-no-picture" class="lf-drawing" viewBox="0 0 300 60" width="300" height="60" role="img" aria-label="Under the lawn"><rect width="300" height="60" fill="none" stroke="currentColor" /></svg></lf-option>' +
        "</lf-options></lf-group>" +
        '<lf-group id="worded" label="Which order?"><h3 id="worded-h">Which order?</h3><lf-options id="worded-choice">' +
        '<lf-option id="worded-yes" label="By owner"><strong>By owner</strong> Grouped.</lf-option>' +
        '<lf-option id="worded-no" label="By age"><strong>By age</strong> As today.</lf-option>' +
        "</lf-options></lf-group>",
    ),
    { files: { [SHOT_BEFORE_SRC]: SHOT_BEFORE, [SHOT_AFTER_SRC]: SHOT_AFTER } },
  );
  await openPage(page, served.url);
  await resized(page, 1440, 900);
  await page.waitForFunction(() => [...document.images].every((i) => i.complete));

  const ids = ["pictured", "widened", "across", "captured", "rowed", "worded"] as const;
  const at = await page.evaluate(
    (list) =>
      Object.fromEntries(
        list.map((id) => {
          const el = (s: string) => document.getElementById(`${id}-${s}`)!;
          const edge = (n: Element) =>
            Number.parseFloat(getComputedStyle(n).borderTopWidth);
          const [yes, no] = ["yes", "no"].map((s) => el(s).getBoundingClientRect()) as [
            DOMRect,
            DOMRect,
          ];
          const group = el("choice");
          return [
            id,
            {
              tops: [yes, no].map((r) => Math.round(r.top)),
              lefts: [yes, no].map((r) => Math.round(r.left)),
              gap: Math.round(
                no.top > yes.top ? no.top - yes.bottom : no.left - yes.right,
              ),
              spacing: Number.parseFloat(getComputedStyle(group).rowGap),
              edges: {
                group: edge(group),
                options: ["yes", "no"].map((s) => edge(el(s))),
                field: edge(group.querySelector(".lf-options-write")!),
              },
              pictures: ["yes", "no"].map((s) =>
                Math.round(
                  document.getElementById(`${id}-${s}-picture`)?.getBoundingClientRect()
                    .width ?? 0,
                ),
              ),
            },
          ];
        }),
      ),
    ids,
  );

  for (const id of ids) {
    expect(at[id]!.edges, id).toEqual({ group: 0, options: [1, 1], field: 1 });
    expect(at[id]!.gap, id).toBe(id === "rowed" ? -1 : at[id]!.spacing);
    if (id !== "across") {
      expect(at[id]!.tops[0], id).toBeLessThan(at[id]!.tops[1]!);
      expect(at[id]!.lefts[0], id).toBe(at[id]!.lefts[1]);
    }
  }
  expect(at["across"]!.tops[0]).toBe(at["across"]!.tops[1]);
  expect(at["pictured"]!.pictures).toEqual([480, 480]);
  expect(at["widened"]!.pictures).toEqual([480, 480]);
  expect(at["captured"]!.pictures).toEqual([600, 600]);

  for (const id of ["pictured", "rowed"]) {
    await page.locator(`#${id}-yes`).click({ position: { x: 60, y: 12 } });
    await expect(page.locator(`#${id}-yes`)).toHaveAttribute("selected", "");
  }
  await page.mouse.move(0, 0);
  const face = (id: string) =>
    page.locator(`#${id}`).evaluate((el) => {
      const s = getComputedStyle(el);
      return [s.backgroundColor, s.boxShadow];
    });
  const picked = await face("pictured-yes");
  expect(picked).toEqual(await face("rowed-yes"));
  expect(picked).not.toEqual(await face("pictured-no"));
});

test("options marked across lay in columns, fill wide measure, and stack when narrow", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "options laid across",
      "<h1>Retention</h1>" +
        acrossQuestion("across", " across", "") +
        acrossQuestion("down", "", "") +
        acrossQuestion("wide", " across", ' data-width="wide"'),
    ),
  );
  await openPage(page, served.url);

  await resized(page, 1726, 900);
  const wide = await readAcrossGeometry(page, "wide");
  expect(wide.list).toBeGreaterThan(720);
  expect(wide.question).toBeGreaterThanOrEqual(wide.list);
  expect(new Set(wide.tops).size).toBe(1);
  expectNear(
    wide.lefts.at(-1)! + wide.widths.at(-1)! - wide.lefts[0]!,
    wide.list,
    2,
    wide,
  );

  await resized(page, 1440, 900);
  const across = await readAcrossGeometry(page, "across");
  expect(new Set(across.tops).size).toBe(1);
  expect(across.tops[0]).toBeGreaterThanOrEqual(across.figureBottom);
  expect(strictlyIncreasing(across.lefts)).toBe(true);
  expect(across.nested[0]).toBeLessThan(across.nested[1]!);

  const down = await readAcrossGeometry(page, "down");
  expect(strictlyIncreasing(down.tops)).toBe(true);
  expect(new Set(down.lefts).size).toBe(1);

  await resized(page, 700, 900);
  const middle = await readAcrossGeometry(page, "across");
  expect(strictlyIncreasing(middle.tops)).toBe(true);
  expect(new Set(middle.lefts).size).toBe(1);
});

test("compact options marked across lay in one row and stack when narrow", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "compact options across",
      '<lf-group id="compact" label="Disposition"><h2 id="compact-h">Disposition</h2>' +
        '<lf-options id="compact-choice" across no-other>' +
        '<lf-option id="c-refund">Refund</lf-option><lf-option id="c-fix" class="lf-recommended">Fix</lf-option>' +
        '<lf-option id="c-escalate">Escalate to engineering</lf-option><lf-option id="c-close">Close</lf-option>' +
        "</lf-options></lf-group>",
    ),
  );
  await openPage(page, served.url);
  const readBoxes = () =>
    page.evaluate(() => {
      const boxes = [...document.querySelectorAll("#compact-choice lf-option")].map(
        (el) => el.getBoundingClientRect(),
      );
      return {
        tops: boxes.map((b) => Math.round(b.top)),
        lefts: boxes.map((b) => Math.round(b.left)),
      };
    });

  await resized(page, 1280, 800);
  const wide = await readBoxes();
  expect(new Set(wide.tops).size).toBe(1);
  expect(strictlyIncreasing(wide.lefts)).toBe(true);

  const mark = page.locator("#c-fix .lf-pick");
  await mark.hover();
  expect(await mark.evaluate((el) => getComputedStyle(el).boxShadow)).toBe("none");

  await resized(page, 520, 800);
  const narrow = await readBoxes();
  expect(strictlyIncreasing(narrow.tops)).toBe(true);
  expect(new Set(narrow.lefts).size).toBe(1);
});

test(
  "cards laid across align their titles whatever chips open them",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const served = await serve(
      leafPage(
        "cards laid across opening with chips",
        "<h1>Heat loss</h1>" +
          chippedQuestion("some", [
            [[], "Seal the hatch", "recommended"],
            [[], "Glaze the bay", ""],
            [["risky"], "Insulate the floor", "selected"],
          ]) +
          chippedQuestion("all", [
            [
              ["£180", "one afternoon", "needs the installer"],
              "Seal the hatch",
              "recommended",
            ],
            [["£1,180"], "Glaze the bay", ""],
            [["risky"], "Insulate the floor", ""],
          ]),
      ),
    );
    await openPage(page, served.url);
    await resized(page, 1440, 900);
    const at = await page.evaluate(() =>
      Object.fromEntries(
        ["some", "all"].map((id) => {
          const cards = [...document.querySelectorAll(`#${id}-choice lf-option`)];
          return [
            id,
            {
              cards: cards.map((c) => Math.round(c.getBoundingClientRect().top)),
              titles: cards.map((c) =>
                Math.round(c.querySelector("strong")!.getBoundingClientRect().top),
              ),
            },
          ];
        }),
      ),
    );
    for (const [id, row] of Object.entries(at)) {
      expect(new Set(row.cards).size, `${id}: ${JSON.stringify(row)}`).toBe(1);
      expect(new Set(row.titles).size, `${id}: ${JSON.stringify(row)}`).toBe(1);
    }
  },
);

test("pictures in options laid across fit the window", async ({ page, serve }) => {
  const portrait = solidSvg(920, 1010, "#d2dceb");
  const src = mediaPath(portrait);
  const cards = (prefix: string, label: string) =>
    [1, 2, 3]
      .map(
        (i) =>
          `<lf-option id="${prefix}-${i}" label="${label} ${i}"><strong>${label} ${i}</strong><p>Summary ${i}.</p>` +
          `<figure><img id="${prefix}-img-${i}" src="${src}" alt="${label} ${i}"></figure></lf-option>`,
      )
      .join("");
  const served = await serve(
    leafPage(
      "pictured options laid across",
      "<h1>Route choice</h1>" +
        `<lf-group id="g-bare" label="Bare"><lf-options id="across-bare" across data-width="available">${cards("bare", "Route")}</lf-options></lf-group>` +
        `<lf-group id="g-auth" label="Author"><lf-options id="across-author" across data-width="available">${cards("auth", "Auth")}</lf-options></lf-group>` +
        `<lf-group id="g-nested" label="Nested"><lf-options id="across-nested" across data-width="available">` +
        `<lf-option id="outer-1" label="Outer 1"><strong>Outer 1</strong><lf-options id="nested-down"><lf-option id="nested-opt" label="Inner"><strong>Inner</strong><img id="nested-img" src="${src}" alt="Inner"></lf-option></lf-options></lf-option>` +
        `<lf-option id="outer-2" label="Outer 2"><strong>Outer 2</strong></lf-option></lf-options></lf-group>`,
      {
        head: "<style>#across-author figure { margin: 0; } #across-author figure img { display: block; width: 100%; height: auto; }</style>",
      },
    ),
    { files: { [src]: portrait } },
  );
  await openPage(page, served.url);

  const read = () =>
    page.evaluate(() => {
      const box = (id: string) => {
        const el = document.getElementById(id)!;
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return {
          w: Math.round(r.width),
          h: Math.round(r.height),
          maxBlock: cs.maxBlockSize,
          objectFit: cs.objectFit,
        };
      };
      return {
        bare: box("bare-img-1"),
        bareCardH: Math.round(
          document.getElementById("bare-1")!.getBoundingClientRect().height,
        ),
        bareTops: [1, 2, 3].map((i) =>
          Math.round(document.getElementById(`bare-${i}`)!.getBoundingClientRect().top),
        ),
        auth: box("auth-img-3"),
        authCardH: Math.round(
          document.getElementById("auth-3")!.getBoundingClientRect().height,
        ),
        nested: box("nested-img"),
      };
    });

  await resized(page, 1920, 720);
  await page.waitForFunction(() =>
    [...document.images].every((i) => i.complete && i.naturalWidth > 0),
  );
  const wideShort = await read();
  expect(new Set(wideShort.bareTops).size).toBe(1);
  expect(wideShort.bare.h).toBe(432);
  expectNear(wideShort.bare.w, Math.round((432 * 920) / 1010), 1, wideShort);
  expect(wideShort.bare.objectFit).toBe("contain");
  expect(wideShort.bareCardH).toBeLessThanOrEqual(720);
  expect(wideShort.auth.h).toBe(432);
  expect(wideShort.auth.objectFit).toBe("contain");
  expect(wideShort.authCardH).toBeLessThanOrEqual(720);
  expect(wideShort.nested.maxBlock).toBe("none");

  await resized(page, 1920, 1080);
  const fhd = await read();
  expect(new Set(fhd.bareTops).size).toBe(1);
  expect(fhd.bare.h > 432 && fhd.bare.h < 648).toBe(true);
  expect([fhd.bare.w, fhd.bare.h]).toEqual([fhd.auth.w, fhd.auth.h]);

  await resized(page, 600, 720);
  const narrow = await read();
  expect(new Set(narrow.bareTops).size).toBe(3);
  expect(Number.parseFloat(narrow.bare.maxBlock)).toBeGreaterThan(2000);
  expect(Number.parseFloat(narrow.auth.maxBlock)).toBeGreaterThan(2000);
});

test("ideas shortlist survives revision and can reopen", async ({ browser, serve }) => {
  const source = fs.readFileSync(
    path.join(REPO_ROOT, "examples", "ideas-to-implement.html"),
    "utf8",
  );
  const served = await serve(source);
  const page = await openPage(
    await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true }),
    served.baseUrl,
  );
  const choices = page.locator("#ideas-shortlist");

  await page.locator("#idea-shared-filters .lf-pick").focus();
  await page.keyboard.press("1");
  await roundTrip(page);
  await expect(page.locator("#idea-shared-filters")).toHaveAttribute("selected", "");
  await choices.getByText("Export the filtered table", { exact: true }).tap();
  await roundTrip(page);
  await expect(page.locator("#idea-csv-export")).toHaveAttribute("selected", "");

  const done = choices.getByRole("button", { name: "Done", exact: true });
  await done.tap();
  await roundTrip(page);
  await expectQuestionsAnswered(page, "1/1");

  const next = await served.publish(
    2,
    source.replace("a new API endpoint", "a permission-checked API endpoint"),
    "Clarify export scope",
  );
  await waitForRevision(page, next.revision);
  await expect(page.locator("#idea-shared-filters")).toHaveAttribute("selected", "");
  await expect(page.locator("#idea-csv-export")).toHaveAttribute("selected", "");

  await undo(page);
  await expectQuestionsAnswered(page, "0/1");
  await choices.getByText("Export the filtered table", { exact: true }).tap();
  await roundTrip(page);
  await expect(page.locator("#idea-csv-export")).not.toHaveAttribute("selected", "");
  await undo(page);
  await roundTrip(page);
  await expect(page.locator("#idea-csv-export")).toHaveAttribute("selected", "");
  await done.tap();
  await roundTrip(page);
  await expectQuestionsAnswered(page, "1/1");
});

test("clearing an answer reopens its question", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "question after a cleared pick",
      `<lf-group id="release-decision" label="Ship this release?"><h1 id="release-decision-h">Ship this release?</h1>` +
        `<lf-options id="release-options"><lf-option id="release-ship">Ship it</lf-option><lf-option id="release-hold">Hold it</lf-option></lf-options></lf-group>`,
    ),
  );
  await openPage(page, served.url);
  const pick = page.locator("#release-ship .lf-pick");
  await pick.click();
  await roundTrip(page);
  await expectQuestionsAnswered(page, "1/1");

  await holdRoutes(page, "**/api/event", async (held) => {
    await Promise.all([held, pick.click()]);
    await expect(page.locator("#release-ship")).not.toHaveAttribute("selected", "");
  });
  await roundTrip(page);
  await expectQuestionsAnswered(page, "0/1");
});

test(
  "settling the question the user answered keeps them on it",
  { tag: ["@firefox", "@webkit"] },
  async ({ page, serve }) => {
    const source = (settled: string) =>
      leafPage(
        "settled under the user",
        `<h1 id="title">Release</h1><lf-group id="ship-ask" label="Ship when?"><lf-options id="ship"${settled}>` +
          `<lf-option id="ship-friday">Friday</lf-option>` +
          `<lf-option id="ship-wait">Wait a week</lf-option></lf-options></lf-group>`,
      );
    const served = await serve(source(""));
    await openPage(page, served.baseUrl);
    const pick = page.locator("#ship-friday .lf-pick");
    await pick.focus();
    await page.keyboard.press("Space");
    await roundTrip(page);
    await expect(page.locator("#ship-friday")).toHaveAttribute("selected", "");
    await expect(pick).toBeFocused();

    await served.publish(2, source(" settled"), "settle the question");
    await waitForRevision(page, 2);
    await expect(pick).toBeHidden();
    await expect(page.locator("#ship-ask")).toBeFocused();
  },
);

test("moving a card after agreeing to the board's order asks about the order again", async ({
  page,
  serve,
}) => {
  const card = (name: string) =>
    `<lf-card id="${name}" label="${name}"><strong>${name}</strong></lf-card>`;
  const served = await serve(
    leafPage(
      "an order and the answer that rests on it",
      '<h1 id="t">Release</h1><lf-group id="order-question"><h2 id="order-h">Go in this order?</h2>' +
        `<lf-board id="plan"><lf-column id="order" label="Order">${["importer", "search", "export"].map(card).join("")}</lf-column></lf-board>` +
        '<lf-options id="go"><lf-option id="go-board">Go in the board\'s order</lf-option><lf-option id="go-old">Keep the old one</lf-option></lf-options></lf-group>',
    ),
  );
  await openPage(page, served.url);
  const moveUp = async (name: string) => {
    await page.locator(`#${name} .lf-grip`).focus();
    for (const key of ["Enter", "ArrowUp", "Enter"]) await page.keyboard.press(key);
    await roundTrip(page);
  };
  const waking = async () =>
    (await served.readEvents()).filter((e) => e.kind === "action" && e.attention)
      .length;
  const agreed = page.locator("#go-board .lf-pick");

  await moveUp("search");
  expect(await waking()).toBe(0);
  await agreed.click();
  await roundTrip(page);
  await expectQuestionsAnswered(page, "1/1");
  expect(await waking()).toBe(1);

  await moveUp("export");
  await expectQuestionsAnswered(page, "0/1");
  await expect(agreed).toHaveAccessibleName(/^to confirm: /);
  expect(await waking()).toBe(2);
  await moveUp("export");
  expect(await waking()).toBe(2);

  await agreed.click();
  await roundTrip(page);
  await expectQuestionsAnswered(page, "1/1");
  await expect(agreed).not.toHaveAccessibleName(/to confirm/);

  await moveUp("importer");
  await expectQuestionsAnswered(page, "0/1");
  await undo(page);
  await roundTrip(page);
  await expectQuestionsAnswered(page, "1/1");
});

test("one press on a kept pick answers the question asked again", async ({
  page,
  serve,
}) => {
  const question = (ask: string, invalidated: string) =>
    leafPage(
      "a pick kept and asked again",
      `<lf-group id="release-decision" label="${ask}"><h1 id="release-decision-h">${ask}</h1>` +
        `<lf-options id="release-options"${invalidated}><lf-option id="release-ship">Ship it</lf-option><lf-option id="release-hold">Hold it</lf-option></lf-options></lf-group>`,
    );
  const served = await serve(question("Ship this release?", ""));
  await openPage(page, served.baseUrl);
  const hold = page.locator("#release-hold");
  await hold.locator(".lf-pick").click();
  await roundTrip(page);
  await expectQuestionsAnswered(page, "1/1");

  const next = await served.publish(
    2,
    question("Ship this release on Friday?", " invalidated"),
    "Asks again: the release moved to Friday",
  );
  await waitForRevision(page, next.revision);
  await expectQuestionsAnswered(page, "0/1");
  await expect(hold).toHaveAttribute("selected", "");
  await expect(hold.locator(".lf-pick")).toHaveAccessibleName(
    "to confirm: Hold it, 2 of 2",
  );
  const ring = (option: string, part: "key" | "mark") =>
    page.locator(`#release-${option} > [part~=${part}]`).evaluate(
      (el, pseudo) => {
        const { borderTopColor, borderTopStyle } = getComputedStyle(el, pseudo);
        return `${borderTopStyle} ${borderTopColor}`;
      },
      part === "mark" ? "::before" : null,
    );
  await page.mouse.move(0, 0);
  for (const forcedColors of ["active", "none"] as const) {
    await page.emulateMedia({ forcedColors });
    for (const part of ["key", "mark"] as const) {
      expect(
        await ring("hold", part),
        `${part} ring at rest, forced colors: ${forcedColors}`,
      ).not.toBe(await ring("ship", part));
    }
  }
  const keptMark = await ring("hold", "mark");
  await hold.hover();
  expect(await ring("hold", "mark"), "kept mark ring on hover").toBe(keptMark);
  const asked = await ring("hold", "key");

  await hold.locator(".lf-pick").click();
  await roundTrip(page);
  await expectQuestionsAnswered(page, "1/1");
  await expect(hold).toHaveAttribute("selected", "");
  expect(await ring("hold", "key"), "the answer's mark").not.toBe(asked);
});

test("Done opens with the question a rewritten option asks again", async ({
  page,
  serve,
}) => {
  const source = (invalidated: string, exp: string) =>
    leafPage(
      "ideas asked again",
      `<lf-group id="ideas" label="Which ideas go in?"><h1 id="ideas-h">Which ideas go in?</h1>` +
        `<lf-options id="shortlist" multiple><lf-option id="idea-search">Search</lf-option>` +
        `<lf-option id="idea-export"${invalidated}>${exp}</lf-option><lf-option id="idea-sharing">Sharing</lf-option></lf-options></lf-group>`,
    );
  const served = await serve(source("", "Export"));
  await openPage(page, served.baseUrl);
  const done = page.locator("#shortlist .lf-done");
  for (const opt of ["search", "export"]) {
    await page.locator(`#idea-${opt} .lf-pick`).click();
    await roundTrip(page);
  }
  await done.click();
  await expectQuestionsAnswered(page, "1/1");
  await expect(done).toHaveAttribute("aria-pressed", "true");

  const next = await served.publish(
    2,
    source(" invalidated", "Export, as CSV only"),
    "Asks again: export is CSV only",
  );
  await waitForRevision(page, next.revision);
  for (const reload of [false, true]) {
    if (reload) {
      await page.reload();
      await waitUntilReady(page);
    }
    await expectQuestionsAnswered(page, "0/1");
    await expect(page.locator("#shortlist > lf-option[selected]")).toHaveId(
      "idea-search",
    );
    await expect(done).toHaveAttribute("aria-pressed", "false");
  }

  await page.locator("#idea-export .lf-pick").click();
  await roundTrip(page);
  await expectQuestionsAnswered(page, "0/1");
  await expect(done).toHaveAttribute("aria-pressed", "false");
  await done.click();
  await roundTrip(page);
  await expectQuestionsAnswered(page, "1/1");
  await expect(done).toHaveAttribute("aria-pressed", "true");
});

test("the question reading counts completed questions against the active total", async ({
  page,
  serve,
}) => {
  const served = await serveQuestions(serve);
  await openPage(page, served.url);
  await expectQuestionsAnswered(page, "1/5");
  await expectAcceptAll(page, 1);

  await page.locator("#lq-token").click();
  await expectQuestionsAnswered(page, "2/5");
  await page
    .locator("[data-lf-margin-for='sug-refill'] [data-lf-margin-entry-key=accept]")
    .click();
  await expectQuestionsAnswered(page, "3/5");
  await expectAcceptAll(page, 0);

  await page.locator("#lq-token").click();
  await expectQuestionsAnswered(page, "2/5");
});

test("a key walks the page's open questions", async ({ page, serve }) => {
  const served = await serveQuestions(serve);
  await openPage(page, served.url);
  await expectQuestionsAnswered(page, "1/5");

  const first = page.locator(`#${QUESTIONS_IN_ORDER[0]}`);
  await page.keyboard.press("q");
  await expect(first).toBeFocused();
  // Synthetic blur stands in for the window losing system focus.
  await first.evaluate((ask) => ask.dispatchEvent(new FocusEvent("blur")));
  await expect(first).toBeFocused();
  await expect(first).toHaveAttribute("tabindex", /.*/);
  await page.keyboard.press("q");
  await expect(page.locator(`#${QUESTIONS_IN_ORDER[1]}`)).toBeFocused();
  await expect(first).not.toHaveAttribute("tabindex", /.*/);

  const landed = page.locator(`#${QUESTIONS_IN_ORDER[2]}`);
  // Suppressing the next focus event mimics a landing that takes focus while the window lacks system focus.
  await page.evaluate(() =>
    addEventListener("focus", (e) => e.stopImmediatePropagation(), {
      capture: true,
      once: true,
    }),
  );
  await page.keyboard.press("q");
  await expect(landed).toBeFocused();
  await expect(landed).toHaveAttribute("tabindex", /.*/);
  await page.keyboard.press("q");
  await expect(page.locator(`#${QUESTIONS_IN_ORDER[3]}`)).toBeFocused();
  await expect(landed).not.toHaveAttribute("tabindex", /.*/);

  await page.locator("#h").click();
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  await scrollSettled(page);
  await expect(page.locator(CURRENT_QUESTION)).toHaveCount(0);

  const walked: Array<string | undefined> = [];
  for (const expected of [...QUESTIONS_IN_ORDER, QUESTIONS_IN_ORDER[0]]) {
    await page.keyboard.press("q");
    await expect(page.locator(`#${expected}[data-lf-in-question]`)).toHaveCount(1);
    await expect(page.locator(CURRENT_QUESTION)).toHaveCount(1);
    await expectQuestionsAnswered(page, "1/5");
    walked.push(await page.evaluate(() => document.activeElement?.id));
  }
  expect(walked).toEqual([...QUESTIONS_IN_ORDER, QUESTIONS_IN_ORDER[0]]);

  for (const expected of [...QUESTIONS_IN_ORDER].reverse()) {
    await page.keyboard.press("Shift+q");
    await expect(page.locator(`#${expected}[data-lf-in-question]`)).toHaveCount(1);
    await expect(page.locator(CURRENT_QUESTION)).toHaveCount(1);
    await expectQuestionsAnswered(page, "1/5");
  }

  expect(
    await page.evaluate(
      (ids) =>
        ids.filter((id) => {
          const ask = document.getElementById(id)!;
          return (
            ask.hasAttribute("tabindex") && !ask.hasAttribute("data-lf-in-question")
          );
        }),
      [...QUESTIONS_IN_ORDER],
    ),
  ).toEqual([]);

  await page.keyboard.press("?");
  await expect(page.locator(".lf-command-reference")).toContainText("Next question");
  await page.keyboard.press("Escape");
  expect((await availableCommands(page))["question.next"]).toContain("q");

  await page.locator("#h").click();
  await expect(page.locator(CURRENT_QUESTION)).toHaveCount(0);
  await expectQuestionsAnswered(page, "1/5");

  await page
    .locator("[data-lf-margin-for='sug-refill'] [data-lf-margin-entry-key=accept]")
    .click();
  await expectQuestionsAnswered(page, "2/5");
  await page.keyboard.press("q");
  await expect(page.locator("#t-baffles-decision[data-lf-in-question]")).toHaveCount(1);
  await expect(page.locator("#t-baffles-decision")).toBeFocused();
  await expectQuestionsAnswered(page, "2/5");
});

test("a question arrival starts with the context that frames it", async ({
  page,
  serve,
}) => {
  const served = await serve(QUESTION_WITH_CONTEXT_PAGE);
  await openPage(page, served.url);
  await resized(page, 900, 230);

  const before = await page.evaluate(() => ({
    context:
      document.getElementById("storage-options")!.getBoundingClientRect().top -
      document.getElementById("storage-decision")!.getBoundingClientRect().top,
    room:
      document.scrollingElement!.scrollHeight - document.scrollingElement!.clientHeight,
  }));
  expect(before.context > 100 && before.room > 500).toBe(true);

  await page.keyboard.press("q");
  await expect(page.locator("#storage-decision")).toBeFocused();
  await expect(page.locator("#storage-decision")).toHaveAttribute(
    "data-lf-in-question",
    "1",
  );
  await expect(page.locator("#storage-options")).not.toHaveAttribute(
    "data-lf-in-question",
    "1",
  );
  await scrollSettled(page);

  const pos = await page.evaluate(() => ({
    top: document.activeElement!.getBoundingClientRect().top,
    pick: document
      .querySelector("#storage-options lf-option .lf-pick")!
      .getBoundingClientRect().top,
  }));
  const bandHeight = (await landingInPage.call("band", page)).bottom;
  expect(pos.pick).toBeGreaterThan(bandHeight);
  expect(pos.top >= 0 && pos.top < bandHeight).toBe(true);

  const landed = await page.evaluate(() => {
    const ask = document.getElementById("storage-decision")!;
    return {
      question: ask.getBoundingClientRect().top,
      options: document.getElementById("storage-options")!.getBoundingClientRect().top,
      clear:
        Number.parseFloat(
          getComputedStyle(document.scrollingElement!).scrollPaddingTop,
        ) + Number.parseFloat(getComputedStyle(ask).scrollMarginTop),
    };
  });
  expectNear(landed.question, landed.clear, 2, landed);
  expect(landed.options).toBeGreaterThan(landed.question + 100);

  await page.keyboard.press("Tab");
  const picks = page.locator("#storage-options .lf-pick");
  await expect(picks.first()).toBeFocused();
  await expect(picks.nth(0)).toHaveAttribute(
    "aria-keyshortcuts",
    "ArrowUp ArrowDown Home End Space 1",
  );
  await expect(picks.nth(1)).toHaveAttribute("aria-keyshortcuts", "2");
  await page.keyboard.press("Escape");
  await expect(page.locator("#storage-decision")).not.toHaveAttribute("tabindex", /.*/);
});

test("the question itself binds each contributed action", async ({ page, serve }) => {
  const served = await serveQuestions(serve);
  await openPage(page, served.url);
  await resized(page, 900, 900);

  await page.keyboard.press("q");
  await expect(page.locator("#live-question-decision")).toBeFocused();
  expect(await activeDigitBindings(page)).toBe("1–3");
  await expectKeyFaces(
    page.locator("#live-question lf-option .lf-key-badge[data-lf-key-face]"),
    "1",
    "2",
  );
  await page.keyboard.press("2");
  await expect(page.locator("#lq-token")).toHaveAttribute("selected", "");
  await roundTrip(page);
  await expectQuestionsAnswered(page, "2/5");

  await page.keyboard.press("q");
  await expect(page.locator("#sug-refill")).toBeFocused();
  expect(await activeDigitBindings(page)).toBe("1–2");
  await expect(
    page.locator("[data-lf-margin-for='sug-refill'] [data-lf-margin-entry-key=accept]"),
  ).toHaveAttribute("aria-keyshortcuts", "1");
  await expect(
    page.locator("[data-lf-margin-for='sug-refill'] [data-lf-margin-entry-key=reject]"),
  ).toHaveAttribute("aria-keyshortcuts", "2");
  await page.keyboard.press("2");
  await roundTrip(page);
  await expect(page.locator("#sug-refill")).toHaveAttribute("data-lf-state", "reject");
});

test("a widget digit shadows only the matching question alias", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "a local digit",
      '<h1>Digits</h1><lf-group id="question" label="Which answer?">' +
        '<h2 id="question-h">Which answer?</h2><lf-keyboard-probe id="probe"></lf-keyboard-probe></lf-group>',
    ),
    {
      files: pageWidgets(
        {
          "lf-keyboard-probe": {
            description: "Exercises declared keyboard commands and their controls.",
            attributes: { properties: {}, required: ["id"] },
            content: "empty",
            verbs: SEATED_VERBS,
            question: "settle",
          },
        },
        { "lf-keyboard-probe.js": widgetFixture("digit-answer-probe") },
      ),
    },
  );
  await openPage(page, served.url);
  const ran = page.locator("#probe output");
  await page.keyboard.press("q");
  await expect(page.locator("#question")).toBeFocused();
  await page.keyboard.press("3");
  await expect(ran).toHaveText("answer 3");
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Inspect" })).toBeFocused();
  const commands = await availableCommands(page);
  expect(commands["probe.local-three"]).toEqual(["3"]);
  expect(commands["probe.answer-3"]).toBeUndefined();
  await page.keyboard.press("3");
  await page.keyboard.press("1");
  await expect(ran).toHaveText("answer 3, local three, answer 1");
});

test("the field's digit stands in the options column while it holds words", async ({
  page,
  serve,
}) => {
  const served = await serveQuestions(serve);
  await openPage(page, served.url);
  await resized(page, 900, 900);

  await page.keyboard.press("q");
  const digits = page.locator(
    "#live-question :is(lf-option, .lf-options-write) > .lf-key-badge[data-lf-key-face]",
  );
  await expectKeyFaces(digits, "1", "2", "3");
  const readStarts = () =>
    digits.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().x));
  const [column, ...rest] = await readStarts();
  for (const x of rest) expectNear(x, column!, 0.5);

  const cell = page.locator("#live-question .lf-options-write");
  const submit = cell.locator(".lf-compose-submit");
  await writeField(textField(cell, { name: "Something else" }), "A fourth answer");
  await page.keyboard.press("Tab");
  await expect(submit).toBeFocused();
  await expectKeyFaces(digits, "1", "2", "3");
  for (const x of await readStarts()) expectNear(x, column!, 0.5);
  expect((await boxOf(submit)).x).toBeGreaterThan((await boxOf(digits.last())).x + 40);
});

test("question binding badges do not cover their key line", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "binding badges",
      `<h1 id="h">Two questions, two forms</h1>
<lf-group id="cards-decision" label="How should the bath be heated?"><h2 id="cards-decision-h">How should the bath be heated?</h2>
<lf-options id="cards">
  <lf-option id="c-heater" label="Immersion heater"><strong>Immersion heater</strong> Drops into the basin.</lf-option>
  <lf-option id="c-cable" label="Heated cable"><strong>Heated cable</strong> A cord across the base.</lf-option>
  <lf-option id="c-hand" label="Break the ice"><strong>Break the ice</strong> Someone goes out each morning.</lf-option>
</lf-options></lf-group>
<p id="plan">The camera mount is the part nobody has costed.</p>
<lf-group id="rows-decision" label="When should it be costed?"><h2 id="rows-decision-h">When should it be costed?</h2>
<lf-options id="rows"><lf-option id="r-now" for="plan">Cost it now</lf-option><lf-option id="r-later" for="plan">Leave it for the spring</lf-option></lf-options></lf-group>`,
    ),
  );
  await openPage(page, served.url);
  await resized(page, 480, 520);

  for (const target of ["#cards-decision", "#rows-decision"]) {
    await page.keyboard.press("q");
    await expect(page.locator(target)).toBeFocused();
    await scrollSettled(page);
  }
  const digits = page.locator("#rows lf-option .lf-key-badge[data-lf-key-face]");
  await expectKeyFaces(digits, "1", "2");
  await page.evaluate(() => {
    const last = [
      ...document.querySelectorAll<HTMLElement>("#rows lf-option .lf-key-badge"),
    ]
      .filter((d) => "lfKeyFace" in d.dataset)
      .at(-1)!
      .getBoundingClientRect();
    const line = document.querySelector(".lf-fp-row")!.getBoundingClientRect();
    scrollTo(0, scrollY + last.top - line.top - 1);
  });
  await scrollSettled(page);

  expect(
    await digits.last().evaluate((digit: HTMLElement) => {
      const box = digit.getBoundingClientRect();
      const line = document.querySelector(".lf-fp-row")!.getBoundingClientRect();
      const [left, right, top, bottom] = [
        Math.max(box.left, line.left),
        Math.min(box.right, line.right),
        Math.max(box.top, line.top),
        Math.min(box.bottom, line.bottom),
      ];
      if (left >= right || top >= bottom) return { shared: false };
      // Enable pointer events on the digit badge only for this hit test.
      digit.style.pointerEvents = "auto";
      const drawn = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
      digit.style.pointerEvents = "";
      return {
        shared: true,
        digit: drawn === digit,
        panel: Boolean(drawn?.closest(".lf-floating-panel")),
      };
    }),
  ).toEqual({ shared: true, digit: false, panel: true });
});

test("an arrival on a change takes in the words that explain it and stops there", async ({
  page,
  serve,
}) => {
  const filler = (prefix: string) =>
    Array.from(
      { length: 8 },
      (_, i) => `<p id="${prefix}-${i}">Note ${i}. ${"Background. ".repeat(18)}</p>`,
    ).join("");
  const served = await serve(
    leafPage(
      "suggestion with context",
      `<h1 id="sc-h">What changed</h1>${filler("sc-lead")}<section id="sc-api"><h2 id="sc-api-heading">API</h2>` +
        `<p id="sc-api-why">The v1 header is deprecated rather than gone, and this note has to say which. Clients that still send it get the same answers for another two releases, and the gateway logs each request that carries it, so the teams behind those clients hear about it from their own dashboards before the header stops working. ` +
        `<lf-suggestion id="sc-sug"><lf-old>The Sunset header does the announcing.</lf-old><lf-new>The Sunset header announces it, and the guide carries the detail.</lf-new></lf-suggestion></p></section>${filler("sc-tail")}`,
    ),
  );
  await openPage(page, served.url);
  await resized(page, 900, 500);

  expect(
    await page.evaluate(() => {
      const se = document.scrollingElement!;
      return (
        document.getElementById("sc-sug")!.getBoundingClientRect().top >
          se.clientHeight && se.scrollHeight - se.clientHeight > 500
      );
    }),
  ).toBe(true);

  await walkedTo(page, "#sc-sug");
  const landed = await page.evaluate(() => {
    const at = (id: string) => document.getElementById(id)!.getBoundingClientRect();
    return {
      heading: at("sc-api-heading").top,
      sentence: at("sc-api-why").top,
      change: at("sc-sug").top,
      foot: at("sc-sug").bottom,
      view: document.scrollingElement!.clientHeight,
      clear: Number.parseFloat(
        getComputedStyle(document.scrollingElement!).scrollPaddingTop,
      ),
    };
  });
  const sentence = page.locator("#sc-api-why");
  expectNear(
    landed.sentence,
    await landingInPage.call("landingTop", sentence),
    2,
    landed,
  );
  expect(landed.heading < landed.clear && landed.clear <= landed.change).toBe(true);
  expect(landed.foot).toBeLessThanOrEqual(landed.view);

  const arrived = await page.evaluate(() => document.scrollingElement!.scrollTop);
  expect(arrived).toBeGreaterThan(0);
  await page.evaluate(() => document.scrollingElement!.scrollBy(0, -40));
  await scrollSettled(page);
  const held = await page.evaluate(() => document.scrollingElement!.scrollTop);
  expect(held).toBe(arrived - 40);

  const liveChanges = await observeLiveRegion(page);
  await page.keyboard.press("q");
  await expect
    .poll(async () => (await liveChanges()).some((w) => w.includes("Question 1 of 1")))
    .toBe(true);
  await expect(page.locator(".lf-live")).toHaveText(/Question 1 of 1/);
  await expect(page.locator("#sc-sug")).toBeFocused();
  await scrollSettled(page);
  expect(await page.evaluate(() => document.scrollingElement!.scrollTop)).toBe(held);

  const measure = async () => {
    const at = await page.evaluate(() => {
      const rect = (id: string) => document.getElementById(id)!.getBoundingClientRect();
      return {
        span: rect("sc-sug").bottom - rect("sc-api-why").top,
        foot: rect("sc-sug").bottom,
        view: document.scrollingElement!.clientHeight,
        top: Number.parseFloat(
          getComputedStyle(document.scrollingElement!).scrollPaddingTop,
        ),
      };
    });
    return { ...at, bottom: at.view - (await landingInPage.call("band", page)).bottom };
  };

  const before = await measure();
  expect(before.bottom).toBeGreaterThan(0);
  // 8px short of the full span so the region just misses the available room.
  await resized(page, 900, Math.round(before.span + before.top + before.bottom - 8));
  await page.locator("#sc-h").click();
  await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
  await scrollSettled(page);
  await walkedTo(page, "#sc-sug");
  const after = await measure();
  expectNear(after.span, before.span, 1, { before, after });
  expect(after.foot).toBeLessThanOrEqual(after.view - after.bottom + 0.5);
});

test("a question inside a card is brought into that card", async ({ page, serve }) => {
  const filler = (prefix: string, n: number) =>
    Array.from(
      { length: n },
      (_, i) => `<p id="${prefix}-${i}">Note ${i}. ${"Background. ".repeat(14)}</p>`,
    ).join("");
  const served = await serve(
    leafPage(
      "ask in a card",
      `<h1 id="ac-h">Bracket order</h1>${filler("ac-lead", 3)}` +
        `<lf-group id="ac-section" label="Which feeder goes up first?"><h2 id="ac-heading">Which feeder goes up first?</h2>` +
        `<div id="ac-card" style="overflow: auto; max-height: 240px; border: 1px solid"><div id="ac-spacer" style="height: 400px"></div>` +
        `<lf-options id="ac-pick"><lf-option id="ac-north" label="North"><strong>North</strong></lf-option>` +
        `<lf-option id="ac-south" label="South"><strong>South</strong></lf-option></lf-options></div></lf-group>${filler("ac-tail", 6)}`,
    ),
  );
  await openPage(page, served.url);
  await resized(page, 900, 500);
  expect(
    await page.evaluate(() => {
      const card = document.getElementById("ac-card")!;
      return (
        card.scrollHeight > card.clientHeight &&
        document.getElementById("ac-pick")!.getBoundingClientRect().top >
          card.getBoundingClientRect().bottom
      );
    }),
  ).toBe(true);

  await page.keyboard.press("q");
  await expect(page.locator("#ac-section")).toBeFocused();
  await scrollSettled(page);
  expect(
    await page.evaluate(() => {
      const box = document.getElementById("ac-pick")!.getBoundingClientRect();
      const card = document.getElementById("ac-card")!.getBoundingClientRect();
      return {
        insideCard: box.top >= card.top - 0.5 && box.bottom <= card.bottom + 0.5,
        onScreen: box.top >= 0 && box.bottom <= document.scrollingElement!.clientHeight,
      };
    }),
  ).toEqual({ insideCard: true, onScreen: true });
});

test("the question walk starts from where the user is", async ({ page, serve }) => {
  const served = await serveQuestions(serve);
  await openPage(page, served.url);
  await resized(page, 900, 400);
  await page
    .locator("#refill-was")
    .evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.keyboard.press("q");
  await expect(page.locator("#sug-refill")).toHaveAttribute("data-lf-in-question", "1");
  await scrollSettled(page);
  await (await panelTab(page, "Questions")).click();
  await page.keyboard.press("q");
  await expect(page.locator("#t-baffles-decision")).toHaveAttribute(
    "data-lf-in-question",
    "1",
  );
});

test("the ring is one box around the whole change", async ({ page, serve }) => {
  const served = await serveQuestions(serve);
  await openPage(page, served.url);
  const [w, h] = await walkDownToSugRefill(page);
  expect(w > 40 && h > 10).toBe(true);

  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll("main [data-lf-in-question]")].map((e) => ({
        what: e.id || e.tagName,
        fragments: e.getClientRects().length,
        ring: getComputedStyle(e).outlineStyle === "solid",
      })),
    ),
  ).toEqual([{ what: "sug-refill", fragments: 1, ring: true }]);
  expect(
    await page.evaluate(() => {
      const box = document.getElementById("sug-refill")!.getBoundingClientRect();
      return ["refill-was", "refill-now"].every((id) => {
        const r = document.getElementById(id)!.getBoundingClientRect();
        return (
          r.top >= box.top - 1 &&
          r.bottom <= box.bottom + 1 &&
          r.left >= box.left - 1 &&
          r.right <= box.right + 1
        );
      });
    }),
  ).toBe(true);
});

test("the walk travels to a question a page left boxless", async ({ page, serve }) => {
  const styled = QUESTIONS_PAGE.replace(
    '<lf-suggestion id="sug-refill">',
    '<div><lf-suggestion id="sug-refill">',
  )
    .replace("</lf-suggestion>", "</lf-suggestion></div>")
    .replace("</head>", "<style>#sug-refill { display: contents; }</style>\n</head>");
  const served = await serve(styled);
  await openPage(page, served.url);
  expect(await walkDownToSugRefill(page)).toEqual([0, 0]);

  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll("main [data-lf-in-question]")].map(
        (e) => e.id || e.tagName,
      ),
    ),
  ).toEqual(["sug-refill", "LF-OLD", "LF-NEW"]);
  await expect(page.locator(CURRENT_QUESTION)).toHaveCount(1);
  expect(
    await page.evaluate(() =>
      ["lf-old", "lf-new"].map((tag) => {
        const slot = document.querySelector(`#sug-refill ${tag}`)!;
        return (
          slot.hasAttribute("data-lf-in-question") &&
          getComputedStyle(slot).outlineStyle === "solid"
        );
      }),
    ),
  ).toEqual([true, true]);
});

test("a commented question does not wear its ring on the runtime's own note", async ({
  page,
  serve,
}) => {
  const served = await serve(
    QUESTIONS_PAGE.replace(
      "</head>",
      "<style>#sug-refill { display: contents; }</style>\n</head>",
    ),
    {
      events: [
        {
          id: "c-sug",
          kind: "comment",
          author: "user",
          revision: 1,
          text: "Does this hold when the camera is offline?",
          anchor: { element: "sug-refill" },
        },
        {
          kind: "reply",
          author: "agent",
          agent: "Claude",
          parent: "c-sug",
          responds: "c-sug",
          revision: 1,
          text: "Noted.",
        },
      ],
    },
  );
  await openPage(page, served.url);
  await expectCommentNotes(page, "#sug-refill", 1);
  await page.keyboard.press("q");
  await page.keyboard.press("q");
  await expect(page.locator("#sug-refill")).toHaveAttribute("data-lf-in-question", "1");
  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll("[data-lf-in-question]")].map(
        (e) => e.id || e.tagName,
      ),
    ),
  ).toEqual(["sug-refill", "LF-OLD", "LF-NEW"]);
});

test("a seat thread leaves the pick it is about live", async ({ page, serve }) => {
  const served = await serve(
    leafPage(
      "seated eligibility",
      '<h1 id="heading">Choose</h1><lf-group id="pick-decision" label="Cap the retries?">' +
        '<h2 id="pick-decision-h">Cap the retries?</h2><lf-verdict id="pick">Three attempts, then stop.</lf-verdict></lf-group>',
    ),
    {
      files: pageWidgets(
        {
          "lf-verdict": {
            description:
              "A proposal the user settles with one press and may talk over first.",
            attributes: { properties: {}, required: ["id"] },
            content: "markup",
            verbs: SEATED_VERBS,
            question: "settle",
            example: '<lf-verdict id="verdict-example">Ship it?</lf-verdict>',
          },
        },
        { "lf-verdict.js": widgetFixture("seated-ask") },
      ),
      events: [
        {
          kind: "comment",
          author: "user",
          revision: 1,
          anchor: { element: "pick" },
          text: "neither — cap the retries instead",
        },
      ],
    },
  );
  await openPage(page, served.url);
  await expectQuestionsAnswered(page, "0/1");
  await page.getByRole("button", { name: "Accept" }).click();
  await roundTrip(page);
  await expect(page.getByRole("button", { name: "Accepted" })).toHaveCount(1);
  expect(
    (await served.readEvents())
      .filter((e) => e.kind === "action")
      .map((e) => e["verb"]),
  ).toEqual(["settle"]);
});

test("a question's digits answer it from anywhere in its widget", async ({
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "question keys",
      `<h1 id="title">Release</h1><lf-group id="ship-ask" label="Ship when?"><lf-options id="ship">` +
        `<lf-option id="ship-friday" label="Friday">Friday</lf-option>` +
        `<lf-option id="ship-wait" label="Wait a week">Wait a week</lf-option>` +
        `</lf-options></lf-group><p id="after">After the question.</p>`,
    ),
  );
  await openPage(page, served.url);
  const badges = page.locator("#ship lf-option > .lf-key-badge");
  await expect(page.locator("#ship")).toHaveAttribute(
    "data-lf-key-scope",
    "question:widget:ship",
  );
  await page.locator("#after").click();
  await page.keyboard.press("2");
  await expectKeyFaces(badges, "", "");
  await expect(page.locator("#ship-wait")).not.toHaveAttribute("selected", "");

  await page.locator("#ship-friday .lf-pick").focus();
  await expectKeyFaces(badges, "1", "2");
  await page.keyboard.press("2");
  await roundTrip(page);
  await expect(page.locator("#ship-wait")).toHaveAttribute("selected", "");
  await expect(page.locator("#ship-friday .lf-pick")).toBeFocused();
});

test("a pick made before the page read another device's leaves that standing, and goes in when made again", async ({
  context,
  page,
  serve,
}) => {
  const served = await serve(
    leafPage(
      "Roof",
      `<h1>Roof</h1><lf-group id="roof-q"><h2>Which roof?</h2><lf-options id="roof">
<lf-option id="felt" label="Felt">Felt</lf-option>
<lf-option id="tin" label="Tin">Tin</lf-option></lf-options></lf-group>`,
    ),
  );
  await openPage(page, served.url);
  const mark = (id: string) => page.locator(`#${id} .lf-pick`);
  await context.setOffline(true);
  await served.postEvent({
    kind: "action",
    revision: 1,
    widget: "roof",
    verb: "choose",
    detail: { value: ["tin"] },
    attempt: "a".repeat(64),
  });
  await mark("felt").click();
  await context.setOffline(false);
  await expect(mark("tin")).toHaveAttribute("aria-checked", "true");
  await expect(mark("felt")).toHaveAttribute("aria-checked", "false");
  await expect(panelField(page)).toHaveAttribute(
    "placeholder",
    "Not saved: Felt in “Which roof?” — Changed elsewhere c",
  );
  await mark("felt").click();
  await roundTrip(page);
  await expect(mark("felt")).toHaveAttribute("aria-checked", "true");
  await consumeBrowserErrors(page, httpErrorConsole(400), {
    chromiumOnly: true,
    text: "net::ERR_INTERNET_DISCONNECTED",
  });
});

/** A question two devices show, with "A gutter" typed on the laptop as its answer in the
 *  user's own words and standing in the phone's field too. */
async function wordsTypedOnTheLaptop(
  browser: Browser,
  laptop: Page,
  serve: ServeFixture,
) {
  const served = await serve(
    leafPage(
      "Roof",
      `<h1>Roof</h1><lf-group id="roof-q"><h2>What does it need?</h2><lf-options id="roof" multiple>
<lf-option id="felt" label="Felt">Felt</lf-option>
<lf-option id="tin" label="Tin">Tin</lf-option></lf-options></lf-group>`,
    ),
  );
  const phone = await (await browser.newContext()).newPage();
  for (const device of [laptop, phone]) await openPage(device, served.url);
  const field = (device: Page) => textField(device.locator("#roof"));
  await writeField(field(laptop), "A gutter");
  await expect(field(phone)).toHaveJSProperty("value", "A gutter");
  const recorded = async () =>
    (await served.readEvents()).flatMap((event) =>
      event.kind === "action" ? [[event.verb, event.detail]] : [],
    );
  return { phone, field, recorded };
}

test("Done takes words that were typed on another device", async ({
  browser,
  page,
  serve,
}) => {
  const { phone, field, recorded } = await wordsTypedOnTheLaptop(browser, page, serve);
  await phone
    .locator("#roof")
    .getByRole("button", { name: "Done", exact: true })
    .click();
  await expectQuestionsAnswered(page, "1/1");
  await expect(field(page)).toHaveJSProperty("value", "");
  const gutter = { value: [], words: ["A gutter"] };
  expect(await recorded()).toEqual([
    ["mark", gutter],
    ["choose", gutter],
  ]);
});

test("words sent late from another device leave a newer answer standing", async ({
  browser,
  page,
  serve,
}) => {
  const { phone, field, recorded } = await wordsTypedOnTheLaptop(browser, page, serve);
  await phone.context().setOffline(true);
  await field(phone).press("Enter");
  await expect(field(phone)).toHaveJSProperty("value", "");
  await page.locator("#tin .lf-pick").click();
  await roundTrip(page);
  await phone.context().setOffline(false);
  await expect(phone.locator("#roof .lf-compose-error")).toHaveText(
    "Not saved — Changed elsewhere",
  );
  await expect(field(phone)).toHaveJSProperty("value", "A gutter");
  await expect(page.locator("#tin")).toHaveAttribute("selected", "");
  expect(await recorded()).toEqual([["mark", { value: ["tin"] }]]);
  await consumeBrowserErrors(phone, httpErrorConsole(400), {
    chromiumOnly: true,
    text: "net::ERR_INTERNET_DISCONNECTED",
  });
});

test("a browser that refuses its store isn't refused over its own other tab", async ({
  context,
  page,
  serve,
}) => {
  await context.addInitScript(() =>
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("refused", "SecurityError");
      },
    }),
  );
  const served = await serve(
    leafPage(
      "Roof",
      `<h1>Roof</h1><lf-group id="roof-q"><h2>Which roof?</h2><lf-options id="roof">
<lf-option id="felt" label="Felt">Felt</lf-option>
<lf-option id="tin" label="Tin">Tin</lf-option></lf-options></lf-group>`,
    ),
  );
  const other = await context.newPage();
  await openPage(other, served.url);
  await openPage(page, served.url);
  // The other tab's pick lands while this one can't hear of it.
  await holdRoutes(page, "**/api/state*", async () => {
    await sending(other, "the other tab's pick", () =>
      other.locator("#felt .lf-pick").click(),
    );
    await sending(page, "this tab's pick", () => page.locator("#tin .lf-pick").click());
  });
  expect(
    (await served.readEvents()).flatMap(({ kind, detail }) =>
      kind === "action" ? [detail] : [],
    ),
  ).toEqual([{ value: ["felt"] }, { value: ["tin"] }]);
});
