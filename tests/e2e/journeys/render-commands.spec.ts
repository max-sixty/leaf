/** `leaf page check --render` as an author runs it: the screens it saves of the page and
 *  the window it draws them in, and what a widget puts out of the user's reach. */
import fs from "node:fs";
import path from "node:path";
import type { Page } from "playwright/test";
import type * as RenderedWords from "../../in_page/rendered_words.ts";
import { CELLS_STYLE } from "../browser/anchors/helpers.ts";
import { renderRevision } from "../browser/check/helpers.ts";
import { KEPT_IN_VIEW } from "../browser/navigation/helpers.ts";
import { REPLY_HOST_PAGE } from "../browser/projection/helpers.ts";
import { expect, test } from "../harness/fixtures.ts";
import { inPage } from "../harness/in-page.ts";
import { SAMPLE_MARKUP, SAMPLE_TEXT } from "../harness/pages.ts";
import {
  addTestWidgetPackage,
  EXAMPLE_PACKAGES,
  leafPage,
  LONG_PAGE,
  runLeaf,
  type ServedPage,
} from "../harness/serve.ts";
import { openPage } from "../harness/waits.ts";
import { appendAgentReply, appendComment } from "../harness/actions.ts";

test.use({ watchShifts: false });

const renderedWords = inPage<typeof RenderedWords>("tests/in_page/rendered_words.js");

interface RenderedCheck {
  readonly desktop: { readonly width: number; readonly height: number; from: string };
  readonly directory: string;
  readonly next: string;
  /** What each saved screen shows, by its file. */
  readonly shows: Readonly<Record<string, string>>;
}

/** Run the render check on a page that passes it, and read what it says it saved. */
async function savedScreens(
  served: ServedPage,
  env: NodeJS.ProcessEnv,
): Promise<RenderedCheck> {
  const { browser } = JSON.parse(
    await runLeaf(["page", "check", served.pageDir, "--render"], env),
  ) as {
    readonly browser: {
      readonly desktop: RenderedCheck["desktop"];
      readonly screens: {
        readonly directory: string;
        readonly next: string;
        readonly views: readonly { shows: string; files: readonly string[] }[];
      };
    };
  };
  const { directory, next, views } = browser.screens;
  const files = views.flatMap((view) => view.files);
  expect(new Set(files).size, "each screen is listed once").toBe(files.length);
  return {
    desktop: browser.desktop,
    directory,
    next,
    shows: Object.fromEntries(
      views.flatMap(({ shows, files }) => files.map((file) => [file, shows])),
    ),
  };
}

/** A screen's size, and its mean lightness from 0 for black to 255 for white. */
const readScreen = (page: Page, file: string) =>
  page.evaluate(async (png) => {
    const bytes = Uint8Array.from(atob(png), (char) => char.charCodeAt(0));
    const bitmap = await createImageBitmap(new Blob([bytes], { type: "image/png" }));
    const { width, height } = bitmap;
    const context = new OffscreenCanvas(width, height).getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    const { data } = context.getImageData(0, 0, width, height);
    let green = 0;
    for (let at = 1; at < data.length; at += 4) green += data[at]!;
    return { size: [width, height], lightness: green / (width * height) };
  }, fs.readFileSync(file).toString("base64"));

/** Report a window as the browser the page was last read in. */
async function showIn(
  served: ServedPage,
  viewport: { readonly width: number; readonly height: number },
  colorScheme: "light" | "dark",
): Promise<void> {
  const url = new URL("/api/reader", served.baseUrl);
  url.search = new URL(served.baseUrl).search;
  const answer = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      viewport,
      color_scheme: colorScheme,
      user_agent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/146.0.0.0 Safari/537.36",
    }),
  });
  expect(answer.status).toBe(204);
}

/** The session's environment without the pin that keeps checks to the laptop window. */
const unpinned = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => ({
  ...env,
  LEAF_RENDER_VIEWPORT: undefined,
});

// The page keeps an aside beside a body holding four tiles, under a header across both, so
// it changes twice as it narrows: its tiles wrap before its grid stacks. `q` walks its
// questions, a suggestion as much as a choice, past an answered one handed back to the
// user, which is a stop of its own and no question.
test("a render check saves the page, its tight arrangements and each question", async ({
  page,
  serve,
  isolatedSession,
}) => {
  const question = (id: string, label: string) =>
    `<lf-group id="${id}-ask" label="${label}"><h2 id="${id}-h">${label}</h2>` +
    `<lf-options id="${id}"><lf-option id="${id}-yes">Yes</lf-option>` +
    `<lf-option id="${id}-no">No</lf-option></lf-options></lf-group>`;
  const repeat = (count: number, markup: (i: number) => string) =>
    Array.from({ length: count }, (_, i) => markup(i)).join("");
  const served = await serve(
    leafPage(
      "a page with an aside",
      `<header><h1>Rollout</h1></header><div id="body">${question("ship", "Ship now?")}
<div class="cells" id="2026-numbers">${repeat(4, (i) => `<dl id="m${i}"><dt>metric ${i}</dt><dd>${i}</dd></dl>`)}</div>
${repeat(60, (i) => `<p id="para-${i}">${"Body paragraph. ".repeat(30)}</p>`)}
${repeat(2, (i) => question(`part-${i}`, `Ship part ${i}?`))}
<p id="note">Keep this line.<lf-suggestion id="sug"><lf-old>Drop this one.</lf-old></lf-suggestion></p>
</div><aside id="checks"><p>Checks beside the body.</p></aside>`,
      { head: KEPT_IN_VIEW + CELLS_STYLE, layout: null },
    ),
  );
  const moved = await served.postEvent({
    kind: "action",
    author: "user",
    revision: 1,
    widget: "ship",
    verb: "choose",
    detail: { value: ["ship-yes"] },
    answered: true,
  });
  await served.appendEvent({
    kind: "pickup",
    author: "page",
    events: [moved.id],
    phase: "failed",
    failure: "turn_failed",
    session: "screens",
    turn: "turn-1",
  });
  const state = JSON.parse(
    await runLeaf(["page", "state", served.pageDir], isolatedSession.env),
  ) as { work_lists: { questions: readonly { subject: unknown }[] } };
  expect(state.work_lists.questions.map(({ subject }) => subject)).toContainEqual({
    kind: "widget",
    id: "ship",
  });

  const { directory, next, shows } = await savedScreens(served, isolatedSession.env);
  const names = Object.keys(shows);
  expect(fs.readdirSync(directory)).toEqual(expect.arrayContaining(names));
  const arrangements = names.filter((name) => name.endsWith("-arrangement.png"));
  expect(arrangements).not.toHaveLength(0);
  for (const [name, size] of [
    ["desktop-1280px-1.png", [1280, 720]],
    ["widest-1920px.png", [1920, 1080]],
    ["phone-390px-1.png", [390, expect.any(Number)]],
    ...arrangements.map((name) => [name, [expect.any(Number), 720]] as const),
  ] as const) {
    expect((await readScreen(page, path.join(directory, name))).size, name).toEqual(
      size,
    );
  }
  expect(names).not.toContain("widest-1920px-2.png");
  expect(names.filter((name) => name.includes("-question-")).sort()).toEqual([
    "1280px-question-1.png",
    "1280px-question-2.png",
    "1280px-question-3.png",
  ]);
  expect(next).toContain('"Pre-handover review"');
  const labels = Object.values(shows);
  for (const said of [
    "each press of `q`",
    "<main> 1+2 → 1+1+1",
    "<div id=2026-numbers> 4 → ",
    // A page longer than its first screens says so rather than passing for read whole.
    "phone, the first 8 of the page's",
  ])
    expect(labels).toContainEqual(expect.stringContaining(said));
  expect(names).not.toContain("phone-390px-9.png");
});

test("a render check draws the desktop in the user's window and scheme", async ({
  page,
  serve,
  isolatedSession,
}) => {
  const served = await serve(LONG_PAGE);
  await showIn(served, { width: 1000, height: 640 }, "dark");
  const drawnIn = async (env: NodeJS.ProcessEnv) => {
    const { desktop, directory, shows } = await savedScreens(served, env);
    const schemes: Record<string, "light" | "dark"> = {};
    for (const name of Object.keys(shows)) {
      const { lightness } = await readScreen(page, path.join(directory, name));
      schemes[name] = lightness < 128 ? "dark" : "light";
    }
    return { desktop, shows, schemes };
  };
  const allBut = (
    { shows }: Pick<RenderedCheck, "shows">,
    scheme: "light" | "dark",
    other: Readonly<Record<string, "light" | "dark">>,
  ) => ({
    ...Object.fromEntries(Object.keys(shows).map((name) => [name, scheme])),
    ...other,
  });

  const theirs = await drawnIn(unpinned(isolatedSession.env));
  expect(theirs.desktop).toEqual({
    width: 1000,
    height: 640,
    from: "the user's window",
  });
  expect(Object.keys(theirs.shows)).toEqual(
    expect.arrayContaining(["desktop-1000px-1.png", "phone-390px-1.png"]),
  );
  expect(theirs.schemes).toEqual(
    allBut(theirs, "dark", { "light-1000px.png": "light" }),
  );
  expect(theirs.shows["light-1000px.png"]).toBe(
    "desktop, preferring the light scheme; every other screen prefers dark",
  );

  // Pinned, as the suite and evals pin it, the check reads the laptop window in light.
  const pinned = await drawnIn(isolatedSession.env);
  expect(pinned.desktop).toMatchObject({ width: 1280, height: 720 });
  expect(pinned.schemes).toEqual(
    allBut(pinned, "light", { "dark-1280px.png": "dark" }),
  );
  expect(
    Object.keys(pinned.shows).filter((name) => name.includes("-question-")),
  ).toEqual([]);

  // A page whose root declares one scheme has no other to show.
  fs.writeFileSync(
    path.join(served.pageDir, "index.html"),
    LONG_PAGE.replace(
      "</head>",
      "<style>:root { color-scheme: light; }</style></head>",
    ),
  );
  const single = await drawnIn(isolatedSession.env);
  expect(single.schemes).toEqual(allBut(single, "light", {}));
});

// The page is a workspace filling the user's window, whose body scrolls between its header
// and footer; a screenshot draws no scrollbar, so the label says what lies below. On a
// phone the workspace flows, and the screens go down the page instead.
test("a desktop as wide as the widest screen gets one set of screens", async ({
  serve,
  isolatedSession,
}) => {
  const tiles = Array.from({ length: 8 }, (_, i) => `<p class="tile">${i}</p>`).join(
    "",
  );
  const served = await serve(
    leafPage(
      "Board",
      `<header><h1>Board</h1></header><div id="board">${tiles}</div>
<footer><p>Rates over 15 minutes</p></footer>`,
      {
        head: "<style>.tile { block-size: 12rem; margin: 0 0 1rem; }</style>",
        layout: "workspace",
      },
    ),
  );
  await showIn(served, { width: 1920, height: 900 }, "light");
  const { desktop, shows } = await savedScreens(served, unpinned(isolatedSession.env));
  expect(desktop.width).toBe(1920);
  expect(shows["desktop-1920px-1.png"]).toMatch(
    /^desktop, the whole page; <div id=board> scrolls \d+px past what it shows$/,
  );
  expect(Object.keys(shows).filter((name) => name.startsWith("widest-"))).toEqual([]);
  expect(shows["phone-390px-1.png"]).toBeDefined();
  expect(shows["phone-390px-1.png"]).not.toContain("scrolls");
});

// A widget in a message stands inside Leaf's own thread, so chrome is whose the `.lf-ui`
// is rather than whether a widget holds the words: the same reading accuses a badge whose
// module left its words undeclared, and neither the question nor the exhibit beside it.
test("words and controls a widget puts out of reach are reported, in a message too", async ({
  page,
  serve,
  isolatedSession,
  watchedBrowser,
}) => {
  const badge = path.join(isolatedSession.dir, "badge-package");
  addTestWidgetPackage(badge, "lf-badge", { moduleFixture: "reviewer-badge.js" });
  const served = await serve(
    REPLY_HOST_PAGE.replace(
      "</main>",
      `<lf-sample id="carried-record" label="the decision on record">
<lf-options id="carried">
  <lf-option id="c-lax" label="Lax cookie" selected><strong>Lax cookie</strong> Host-only.</lf-option>
  <lf-option id="c-bearer" label="Bearer header"><strong>Bearer header</strong> Suits the mobile client.</lf-option>
</lf-options>
</lf-sample><script>
  // Chrome a user can use, or never sees, is no fault.
  document.getElementById("c-bearer").insertAdjacentHTML("afterbegin",
    '<a id="native-link" class="lf-ui" href="#h">Read context</a>' +
    '<span id="hidden-note" class="lf-ui" hidden>opens in a new tab</span>');
  document.getElementById("c-lax").insertAdjacentHTML("afterbegin",
    '<span class="lf-ui">opens in a new tab</span>' +
    '<div class="lf-ui"><strong>Session cookies</strong></div>' +
    '<button data-lf-said="">Lax, host-only</button>');
  // Two like controls, one below a clip nothing scrolls.
  const offer = (id, top) =>
    '<button id="' + id + '" class="lf-reach-control lf-ui" data-lf-offer="" ' +
    'style="display: block; height: 20px; margin: ' + top + 'px 0 0">Offer</button>';
  document.body.insertAdjacentHTML("beforeend",
    '<div id="clipped-holder" class="lf-ui" style="position: fixed; left: 0; top: 100px; ' +
    'width: 120px; height: 40px; overflow: hidden">' +
    offer("shown-offer", 0) + offer("clipped-offer", 40) + "</div>");
</script></main>`,
    ),
    { packages: [...EXAMPLE_PACKAGES, badge] },
  );
  const root = await appendComment(served, "What would the alternative look like?");
  await appendAgentReply(served, root, SAMPLE_TEXT, {
    markup: `${SAMPLE_MARKUP}<lf-badge id="rp-badge">Weighed.</lf-badge>`,
  });
  await openPage(page, served.url);
  await expect(page.locator("#native-link, #shown-offer")).toHaveCount(2);
  await expect(page.locator("#hidden-note")).toBeHidden();
  // A label inside a form control no selection reaches is a question the suite asks of
  // Leaf's own widgets (`render-check-fixtures.spec.ts`), and not the check's.
  expect(await renderedWords.call("wordsInFormControls", page)).toContainEqual({
    at: "<lf-option id=c-lax>",
    words: "Lax, host-only",
  });

  const { failures } = await renderRevision(watchedBrowser.unwatched, served.url);
  const found = failures.map(({ code, at, values, widths }) =>
    code === "clipped-control"
      ? [code, values["id"], values["by"], widths]
      : [code, at, values["words"]],
  );
  expect(found.sort()).toEqual([
    ["chrome-words", "<lf-badge id=rp-badge>", "Sent by the reviewer"],
    ["chrome-words", "<lf-option id=c-lax>", "Session cookies"],
    ["chrome-words", "<lf-option id=c-lax>", "opens in a new tab"],
    ["clipped-control", "clipped-offer", "<div id=clipped-holder>", [360, 1920]],
  ]);
});
