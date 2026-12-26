/** An external Playwright journey becomes commentable evidence in Leaf. */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { Browser, Locator, Page, Route } from "playwright/test";
import { centre } from "../harness/actions.ts";
import { expect, test } from "../harness/fixtures.ts";
import { currentLocationRing, ringFaults, ringsDrawn } from "../harness/rings.ts";
import { leafPage, runLeaf, type ServeFixture } from "../harness/serve.ts";
import { exampleMediaDir, REPO_ROOT } from "../harness/session.ts";
import {
  evaluateProbe,
  holdMatching,
  openPage,
  previewParts,
  rendered,
  resized,
  rootOverflow,
  scrollSettled,
  tabOnto,
  told,
  waitUntilReady,
} from "../harness/waits.ts";
import { expectClose } from "./threads/support.ts";
import { boxOf } from "./widgets/helpers.ts";

const GALLERY_DIR = path.join(REPO_ROOT, "examples", "developer");
const PAIRED_DIR = path.join(REPO_ROOT, "tests", "fixtures", "pages");
const RULER = ".lf-axis-tick[data-lf-major]";
const WORDS = ".lf-trace-label > span";
const HIDDEN_STYLE =
  "<style>#tab{display:none}#show:checked~#tab{display:block}</style>";

type Phase = {
  pageId: string;
  timestamp: number;
  imageId: string | null;
  tree: { nodes: { path: string }[] } | null;
};
type Rec = {
  archive: { sha256: string };
  streams: { id: string; monotonicTime: number | null; [k: string]: unknown }[];
  pages: { id: string; pageId: string; [k: string]: unknown }[];
  actions: {
    id: string;
    callId: string;
    pageId: string;
    title: string;
    method: string;
    input: unknown;
    startTime: number;
    phases: Record<string, Phase>;
  }[];
  images: {
    id: string;
    pageId: string;
    stream: string;
    timestamp: number;
    kind: string;
    url: string;
    width: number;
    height: number;
    callId?: string;
    phase?: string;
  }[];
};

const readJson = <T>(...segs: string[]) =>
  JSON.parse(fs.readFileSync(path.join(...segs), "utf8")) as T;
const recorded = () =>
  readJson<{ "release-journey": Rec }>(
    GALLERY_DIR,
    "playwright-trace-gallery.data.json",
  )["release-journey"];

const part = (r: Rec, kind: string, val: string) => {
  const pre = `trace-${r.archive.sha256}-`;
  return `${pre}${kind}-${val.startsWith(pre) ? val.slice(pre.length) : val}`;
};
const afterPhase = (r: Rec, a: Rec["actions"][number]) =>
  part(r, "phase", `${a.id}-after`);
const nodeTarget = (r: Rec, a: Rec["actions"][number]) =>
  `${afterPhase(r, a)}-node-${Buffer.from(a.phases["after"]!.tree!.nodes.at(-1)!.path, "utf8").toString("hex")}`;
const stopTime = (r: Rec, p: Phase) =>
  p.imageId ? r.images.find((i) => i.id === p.imageId)!.timestamp : p.timestamp;
const said = (r: Rec, t: number) =>
  `${((t - (r.streams[0]?.monotonicTime ?? 0)) / 1000).toFixed(3)} s`;
const bookmark = (label: string, target: string, key?: string) =>
  `<lf-trace-bookmark label="${label}" target="${target}"${key ? ` key="${key}"` : ""}></lf-trace-bookmark>`;
const trace = (name: string, marks: readonly string[] = [], source = "recording") =>
  `<lf-trace id="${name}" label="${name[0]!.toUpperCase()}${name.slice(1)}" source="${source}">${marks.join("")}</lf-trace>`;
const compared = (...ts: string[]) =>
  `<lf-trace-compare id="pair">${ts.join("")}</lf-trace-compare>`;

function mediaFilesFor(records: readonly Rec[]) {
  const dir = exampleMediaDir();
  const files: Record<string, Uint8Array> = {};
  for (const r of records) {
    for (const img of r.images) {
      const rel = img.url.replace(/^\//, "");
      if (!(rel in files))
        files[rel] = fs.readFileSync(path.join(dir, path.basename(img.url)));
    }
  }
  return files;
}

async function tracePage(
  serve: ServeFixture,
  body: string,
  opts?: { head?: string; sources?: Record<string, Rec> },
) {
  const sources = opts?.sources ?? {};
  const html = leafPage(
    "Recorded evidence",
    `<h1>Recorded evidence</h1>${body}`,
    opts?.head ? { head: opts.head } : undefined,
  );
  const served = await serve(html, {
    packages: ["playwright"],
    files: mediaFilesFor(Object.values(sources)),
  });
  const revisions: Record<string, string> = {};
  for (const [k, r] of Object.entries(sources))
    revisions[k] = await served.setData(k, r);
  return { served, revisions };
}

const hiddenTrace = (serve: ServeFixture, tail = "") =>
  tracePage(
    serve,
    `<input type="checkbox" id="show"><label for="show">Show recording</label><div id="tab">${trace("journey")}</div>${tail}`,
    { head: HIDDEN_STYLE, sources: { recording: recorded() } },
  );

async function serveExample(
  serve: ServeFixture,
  dir: string,
  stem: string,
  packages?: string[],
) {
  const html = fs.readFileSync(path.join(dir, `${stem}.html`), "utf8");
  const pkgs = packages ?? readJson<string[]>(dir, `${stem}.layer.json`);
  const rec = readJson<{ "release-journey": Rec }>(dir, `${stem}.data.json`)[
    "release-journey"
  ];
  const served = await serve(html, {
    packages: pkgs,
    reading: pkgs.includes("reading"),
    files: mediaFilesFor([rec]),
  });
  await served.setData("release-journey", rec);
  return served;
}

const serveGallery = (serve: ServeFixture) =>
  serveExample(serve, GALLERY_DIR, "playwright-trace-gallery");
const servePaired = (serve: ServeFixture) =>
  serveExample(serve, PAIRED_DIR, "playwright-paired-results", ["playwright"]);

const loc = (w: Locator, cls: string) => w.locator(`.lf-trace-${cls}`);
const btn = (w: Locator, name: string) => w.getByRole("button", { name, exact: true });
const press = (w: Locator, name: string) => btn(w, name).click();
const radio = (s: Page | Locator, name: string) =>
  s.getByRole("radio", { name, exact: true });
const switchRadio = (s: Page | Locator, name: string) => radio(s, name).click();
const timelineOf = (w: Locator) =>
  w.getByRole("group", { name: "Recording timeline", exact: true });
const momentRow = (w: Locator, label: string) =>
  loc(w, "bookmarks").getByRole("button", {
    name: new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
  });
const nearObj = <T extends Record<string, number>>(a: T, b: T, tol = 1) => {
  for (const k of Object.keys(b) as (keyof T)[]) expectClose(a[k]!, b[k]!, tol);
};
const openView = async (
  b: Browser,
  url: string,
  opts?: Parameters<Browser["newPage"]>[0],
) => openPage(await b.newPage(opts), url);

const imageView = (w: Locator) =>
  loc(w, "picture").evaluate((img) => {
    const r = img.getBoundingClientRect();
    const c = img.closest(".lf-trace-image")!.getBoundingClientRect();
    return { x: r.x - c.x, y: r.y - c.y, width: r.width };
  });

async function expectFitted(w: Locator) {
  const [actual, expected, count] = await w.evaluate((el) => {
    const canvas = el.querySelector(".lf-trace-image")!;
    const img = canvas.querySelector<HTMLImageElement>(".lf-trace-picture")!;
    const st = canvas.getBoundingClientRect();
    const { clientWidth: cw, clientHeight: ch, clientLeft: cl, clientTop: ct } = canvas;
    const s = Math.min(cw / img.naturalWidth, ch / img.naturalHeight);
    const [width, height] = [img.naturalWidth * s, img.naturalHeight * s];
    const r = img.getBoundingClientRect();
    return [
      { x: r.x, y: r.y, width: r.width, height: r.height },
      {
        x: st.x + cl + (cw - width) / 2,
        y: st.y + ct + (ch - height) / 2,
        width,
        height,
      },
      canvas.querySelectorAll("img").length,
    ] as const;
  });
  expect(count).toBe(1);
  nearObj(actual, expected);
}

const waitTreeStill = (page: Page) =>
  page.evaluate(async () => {
    const tree = document.querySelector<HTMLDetailsElement>("#journey .lf-trace-tree")!;
    const where = () => `${scrollY},${tree.scrollTop}`;
    for (let still = 0, last = where(); still < 30;) {
      await new Promise((r) => requestAnimationFrame(r));
      const now = where();
      still = now === last ? still + 1 : 0;
      last = now;
    }
    return tree.scrollTop;
  });

type DecodeWin = Window & { finishDecode?: () => void };
async function holdMediaDecode(p: Page) {
  await p.evaluate(() => {
    const win = window as DecodeWin;
    const decode = HTMLImageElement.prototype.decode;
    HTMLImageElement.prototype.decode = function () {
      if (!this.src.includes("/media/")) return decode.call(this);
      const d = Promise.withResolvers<void>();
      win.finishDecode = () => {
        HTMLImageElement.prototype.decode = decode;
        decode.call(this).then(d.resolve, d.reject);
      };
      return d.promise;
    };
  });
  return {
    waitHeld: () =>
      p.waitForFunction(() => Boolean((window as DecodeWin).finishDecode)),
    finish: () => p.evaluate(() => (window as DecodeWin).finishDecode!()),
  };
}

const recordingNames = (p: Page) =>
  p
    .locator("lf-trace-compare lf-trace")
    .evaluateAll((ts) => ts.map((t) => getComputedStyle(t, "::before").content));

test("trace bookmarks leave the image allocation", async ({ browser, serve }) => {
  const rec = recorded();
  const target = afterPhase(
    rec,
    rec.actions.find((a) => "after" in a.phases)!,
  );
  const marks = Array.from({ length: 5 }, (_, i) => bookmark(`Result ${i}`, target));
  const body = `${compared(trace("before", marks), trace("after", marks))}<p>End of the comparison.</p>`;
  const { served } = await tracePage(serve, body, { sources: { recording: rec } });
  const user = await openView(browser, served.url, {
    viewport: { width: 1280, height: 900 },
  });
  const widget = user.locator("#before");
  const image = await boxOf(loc(widget, "image-viewport"));
  const moments = await boxOf(loc(widget, "bookmarks"));
  const stage = await boxOf(loc(widget, "stage"));
  expect(moments.y).toBeGreaterThanOrEqual(stage.y + stage.height);
  expect(image.height).toBeGreaterThan(user.viewportSize()!.height / 2);
  await loc(widget, "heading").hover();
  await user.mouse.wheel(0, 250);
  await user.waitForFunction(() => scrollY >= 200);
  await rendered(user);

  const geo = () =>
    user.evaluate(() => {
      const b = document
        .querySelector("lf-trace:not([hidden]) .lf-trace-image-viewport")!
        .getBoundingClientRect();
      return { scroll: scrollY, x: b.x, y: b.y, width: b.width, height: b.height };
    });

  const before = await geo();
  for (const label of ["After", "Before", "After"] as const) {
    const [x, y] = await centre(radio(user, label));
    await user.mouse.click(x, y);
    await expect(user.locator(`#${label.toLowerCase()}`)).toBeVisible();
    await rendered(user);
    nearObj(await geo(), before);
  }
  await radio(user, "After").press("ArrowLeft");
  await expect(widget).toBeVisible();
  await rendered(user);
  nearObj(await geo(), before);
});

for (const [label, width, height] of [
  ["wide", 1280, 900],
  ["phone", 390, 600],
] as const) {
  test(`a moment brings the timeline back with the picture (${label})`, async ({
    page,
    serve,
  }) => {
    const rec = recorded();
    const imgs = [...rec.images].sort((a, b) => a.timestamp - b.timestamp);
    const moments = [...imgs, ...imgs, ...imgs]
      .slice(0, 30)
      .map((img, i) => bookmark(`Result ${i}`, part(rec, "image", img.id)));
    const { served } = await tracePage(serve, trace("one", moments), {
      sources: { recording: rec },
    });
    await openPage(page, served.url);
    await resized(page, width, height);
    const widget = page.locator("#one");
    const pressed = loc(widget, "bookmark").last();
    await pressed.evaluate((r) =>
      r.scrollIntoView({ block: "start", behavior: "instant" }),
    );
    await pressed.click();
    await scrollSettled(page);
    await expect(loc(widget, "image")).toBeInViewport({ ratio: 0.99 });
    await expect(timelineOf(widget)).toBeInViewport({ ratio: 0.99 });
    if (width < 480) await expect(pressed).toBeInViewport({ ratio: 0.99 });
  });
}

test(
  "trace moments change the picture above them on a phone",
  { tag: "@webkit" },
  async ({ browser, serve }) => {
    const [rec, tall] = [recorded(), recorded()];
    for (const img of tall.images) [img.width, img.height] = [390, 844];
    const first = rec.pages[0]!;
    rec.pages.push({ ...first, id: `${first.id}-2`, pageId: "page@second" });
    const imgs = [...rec.images].sort((a, b) => a.timestamp - b.timestamp);
    const moments = [...imgs, ...imgs]
      .slice(0, 20)
      .map((img, i) => bookmark(`Result ${i}`, part(rec, "image", img.id)));
    const { served } = await tracePage(
      serve,
      trace("wide", moments, "wide") + trace("tall", moments, "tall"),
      { sources: { wide: rec, tall } },
    );
    const page = await openView(browser, served.url, {
      viewport: { width: 390, height: 844 },
      hasTouch: true,
    });

    for (const name of ["wide", "tall"] as const) {
      const w = page.locator(`#${name}`);
      const picture = loc(w, "picture");
      const listed = loc(w, "bookmark-list");
      const canvas = loc(w, "image");
      const rows = loc(w, "bookmark");
      await loc(w, "images").evaluate((n) =>
        n.scrollIntoView({ block: "start", behavior: "instant" }),
      );
      await rendered(page);
      await expect(canvas).toBeInViewport({ ratio: 0.99 });
      await expect(listed).toBeInViewport({ ratio: 0.99 });
      const [canvasBox, listedBox, picBox] = await Promise.all([
        boxOf(canvas),
        boxOf(listed),
        boxOf(picture),
      ]);
      expectClose(picBox.height, canvasBox.height, 3);
      let shown = await picture.getAttribute("data-lf-datum");
      expect(shown).not.toBeNull();
      for (const row of [2, 4, 0, 2]) {
        const [tx, ty] = await centre(rows.nth(row));
        await page.touchscreen.tap(tx, ty);
        await expect(rows.nth(row)).toHaveAttribute("aria-current", "true");
        await expect(picture).not.toHaveAttribute("data-lf-datum", shown!);
        await rendered(page);
        shown = await picture.getAttribute("data-lf-datum");
        expect([await canvas.boundingBox(), await listed.boundingBox()]).toEqual([
          canvasBox,
          listedBox,
        ]);
      }
    }

    const chooser = page
      .locator("#wide")
      .getByRole("radiogroup", { name: "Recording scope" });
    await chooser.evaluate((n) => scrollBy(0, n.getBoundingClientRect().top - 400));
    await rendered(page);
    const stands = await boxOf(chooser);
    for (const name of ["Page 2", "All pages"] as const) {
      const option = radio(chooser, name);
      const [tx, ty] = await centre(option);
      await page.touchscreen.tap(tx, ty);
      await expect(option).toHaveAttribute("aria-checked", "true");
      await rendered(page);
      nearObj(await boxOf(chooser), stands);
    }
  },
);

test("trace parts carry the recording and place they were drawn from", async ({
  page,
  serve,
}) => {
  const rec = recorded();
  const { served, revisions } = await tracePage(serve, trace("journey"), {
    sources: { recording: rec },
  });
  await openPage(page, served.url);
  const parts = page.locator("#journey [data-lf-projection]");

  const stamps = async (rev: string) => {
    const seen = await parts.evaluateAll((ns) =>
      ns.map((n) => {
        const d = (n as HTMLElement).dataset;
        return [d["lfDatum"], d["lfIdentity"], d["lfSourceRevision"]] as const;
      }),
    );
    expect(seen.every(([k, same, at]) => k === same && at === rev)).toBe(true);
    return seen.map(([k]) => k);
  };

  const rev = revisions["recording"]!;
  expect(rev.length).toBeGreaterThan(0);
  const first = await stamps(rev);
  expect(first.length).toBeGreaterThan(0);

  rec.actions[0]!.title += " (rerun)";
  const rerun = await served.setData("recording", rec);
  await told(page);
  expect(rerun).not.toBe(rev);
  const allAtRerun = (r: string) =>
    [...document.querySelectorAll<HTMLElement>("#journey [data-lf-projection]")].every(
      (n) => n.dataset["lfSourceRevision"] === r,
    );
  await page.waitForFunction(allAtRerun, rerun);
  expect(await stamps(rerun)).toEqual(first);
});

test("trace arrows step the way the time scale runs in right-to-left text", async ({
  page,
  serve,
}) => {
  const rec = recorded();
  const setup = rec.actions.find((a) => !a.input)!;
  setup.title = `Setup.phase · ${setup.title}`;
  const reviewed = bookmark("Reviewed", part(rec, "image", rec.images.at(-1)!.id));
  const { served } = await tracePage(
    serve,
    `<div dir="rtl">${trace("journey", [reviewed])}</div>`,
    {
      sources: { recording: rec },
    },
  );
  await openPage(page, served.url);
  const widget = page.locator("#journey");
  const call = widget.locator(`.lf-trace-call-bar[data-lf-id="${setup.id}"]`);
  await expect(call).toHaveText(setup.method);
  expect((await previewParts(call)).join("").replaceAll("\u00a0", " ")).toContain(
    setup.title,
  );
  const timeline = timelineOf(widget);
  const position = loc(widget, "position");
  const playhead = loc(widget, "playhead");
  const scroller = await boxOf(loc(widget, "scroller"));
  await timeline.focus();
  await timeline.press("End");
  const last = (await position.textContent()) ?? "";
  expect(last.length).toBeGreaterThan(0);
  await timeline.press("Home");
  await expect(position).not.toHaveText(last);
  const first = (await position.textContent()) ?? "";
  const start = (await boxOf(playhead)).x;
  expect(start - scroller.x).toBeLessThan(scroller.width / 4);
  await timeline.press("ArrowRight");
  await expect(position).not.toHaveText(first);
  expect((await boxOf(playhead)).x).toBeGreaterThan(start);
  await timeline.press("ArrowLeft");
  await expect(position).toHaveText(first);
  expect((await boxOf(btn(widget, "Previous capture"))).x).toBeLessThan(
    (await boxOf(btn(widget, "Next capture"))).x,
  );
  const [numX, unitX] = await loc(widget, "moment-time").evaluate((time) => {
    const words = document
      .createTreeWalker(time, NodeFilter.SHOW_TEXT)
      .nextNode() as Text;
    return [0, words.length - 1].map((off) => {
      const r = document.createRange();
      r.setStart(words, off);
      r.setEnd(words, off + 1);
      return r.getBoundingClientRect().left;
    }) as [number, number];
  });
  expect(numX).toBeLessThan(unitX);
});

test("trace tree remembers each checkpoint's scroll and keeps a browser-opened match", async ({
  browser,
  serve,
}) => {
  const rec = recorded();
  const action = rec.actions.at(-1)!;
  const notes = Array.from(
    { length: 40 },
    (_, n) => `<p>Review note ${n} on the recording above.</p>`,
  ).join("");
  const body =
    trace("journey", [
      bookmark("Checkpoint", afterPhase(rec, action)),
      bookmark("Saved element", nodeTarget(rec, action)),
    ]) + notes;
  const { served } = await tracePage(serve, body, { sources: { recording: rec } });
  const user = await openView(browser, served.url, {
    viewport: { width: 1280, height: 500 },
    reducedMotion: "reduce",
  });
  const widget = user.locator("#journey");
  const tree = loc(widget, "tree");
  const summary = tree.locator("summary");
  const timeline = timelineOf(widget);

  await momentRow(widget, "Checkpoint").click();
  await expect(loc(widget, "phase")).toHaveText("After checkpoint");
  await summary.click();
  await expect(tree).toHaveAttribute("open", "");
  await tree.hover();
  await user.mouse.wheel(0, 40);
  await user.waitForFunction(
    () => (document.querySelector("#journey details")?.scrollTop ?? 0) > 0,
  );
  await rendered(user);
  const place = await waitTreeStill(user);
  await summary.click();
  await expect(tree).not.toHaveAttribute("open", "");
  await rendered(user);

  await test.step("opens at each checkpoint's reading", async () => {
    await timeline.focus();
    await timeline.press("ArrowLeft");
    await expect(loc(tree, "note")).toContainText("Action checkpoint");
    await summary.click();
    await expect(tree).toHaveAttribute("open", "");
    await tree.hover();
    await user.mouse.wheel(0, 2000);
    await user.waitForFunction(
      (p: number) => (document.querySelector("#journey details")?.scrollTop ?? 0) > p,
      place,
    );
    await rendered(user);
    await summary.click();
    await expect(tree).not.toHaveAttribute("open", "");
    await timeline.focus();
    await timeline.press("ArrowRight");
    await expect(loc(widget, "phase")).toHaveText("After checkpoint");
    await summary.click();
    await expect(tree).toHaveAttribute("open", "");
    expectClose(await waitTreeStill(user), place, 1);
    await summary.click();
    await expect(tree).not.toHaveAttribute("open", "");
    await rendered(user);
  });

  await test.step("opened by the browser keeps its match", async () => {
    await user.getByRole("heading", { name: "Recorded evidence", level: 1 }).click();
    await rendered(user);
    expect(
      await tree.evaluate((t) => t.getBoundingClientRect().top >= innerHeight),
    ).toBe(true);
    const revealed = await loc(widget, "node")
      .last()
      .evaluate((row) => {
        row.closest("details")!.open = true;
        row.scrollIntoView({ block: "nearest" });
        const { top, bottom } = row.getBoundingClientRect();
        return [top, bottom] as const;
      });
    await waitTreeStill(user);
    const row = await user.evaluate(() => {
      const el = document.querySelector<HTMLDetailsElement>("#journey .lf-trace-tree")!;
      if (!el.open) throw new Error("the saved elements are closed");
      const { top, bottom } = [...el.querySelectorAll(".lf-trace-node")]
        .at(-1)!
        .getBoundingClientRect();
      return [top, bottom] as const;
    });
    expectClose(row[0], revealed[0], 1);
    expectClose(row[1], revealed[1], 1);
  });
});

test("saved elements open again for the tab and mark their rows", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serveGallery(serve)).url);
  const tree = page.locator(".lf-trace-tree");
  const rows = page.locator(".lf-trace-node[data-lf-datum]");
  await expect(rows).toHaveCount(0);
  await tree.locator("summary").click();
  await expect(tree).toHaveAttribute("open", "");
  await expect(rows.first()).toBeVisible();
  await page.reload();
  await waitUntilReady(page);
  await expect(tree).toHaveAttribute("open", "");
  await expect(rows.first()).toBeVisible();
});

test(
  "a wide player stands as tall while its code loads",
  { tag: "@firefox" },
  async ({ browser, serve }) => {
    const rec = recorded();
    const target = afterPhase(
      rec,
      rec.actions.find((a) => "after" in a.phases)!,
    );
    const marks = Array.from({ length: 3 }, (_, i) => bookmark(`Result ${i}`, target));
    const body =
      compared(trace("before", marks), trace("after", marks)) + trace("alone");
    const { served } = await tracePage(serve, body, { sources: { recording: rec } });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const players = page.locator("lf-trace-compare, #alone");
    const busy = page.locator("lf-trace[inert][aria-busy]");
    const heights = (els: Element[]) =>
      els.map((el) => el.getBoundingClientRect().height);
    const held = await holdMatching(page, () => true, "**/widgets/lf-trace*.js");
    const taken: Route[] = [];
    let before: number[] = [];
    try {
      await page.goto(served.url, { waitUntil: "commit" });
      taken.push(await held.next(), await held.next());
      await expect(busy).toHaveCount(3);
      before = await players.evaluateAll(heights);
    } finally {
      for (const r of taken) await r.continue().catch(() => {});
      await held.release();
    }
    await waitUntilReady(page);
    await expect(busy).toHaveCount(0);
    const after = await players.evaluateAll(heights);
    expect(before).toHaveLength(2);
    expect(after).toHaveLength(2);
    for (let i = 0; i < 2; i += 1) expectClose(after[i]!, before[i]!, 0.5);
  },
);

test("a comparison pairs moments and shares the image's view", async ({
  page,
  serve,
}) => {
  const rec = recorded();
  const clicks = rec.actions.filter((a) => Boolean(a.input));
  const targets = clicks.map((a) => afterPhase(rec, a));
  const stream = { ...rec.streams[0]!, id: "paired-stream" };
  const pairedPage = { ...rec.pages[0]!, id: "paired-page", stream: stream.id };
  const moved = { stream: stream.id, pageId: pairedPage.id };
  const late = recorded();
  late.streams.push(stream);
  late.pages.push(pairedPage);
  const lastAction = late.actions.at(-1)!;
  Object.assign(lastAction, moved);
  const movedIds = new Set<string>();
  for (const ph of Object.values(lastAction.phases)) {
    ph.pageId = pairedPage.id;
    if (ph.imageId) movedIds.add(ph.imageId);
  }
  for (const img of late.images) if (movedIds.has(img.id)) Object.assign(img, moved);
  const m0 = bookmark("Settled", targets[0]!, "settled");
  const m1 =
    bookmark("Opening result", targets[0]!) +
    bookmark("Settled", targets[1]!, "settled");
  const body = compared(trace("before", [m0], "early"), trace("after", [m1], "late"));
  const { served } = await tracePage(serve, body, { sources: { early: rec } });
  await openPage(page, served.url);
  const before = page.locator("#before");
  const after = page.locator("#after");
  await loc(before, "bookmark").click();
  await press(before, "Image at 100%");
  await loc(before, "image-viewport").press("ArrowLeft");
  let inspected = await imageView(before);
  await switchRadio(page, "After");
  await served.setData("late", late);
  await expect(loc(after, "phase")).toHaveAttribute("data-lf-datum", targets[1]!);
  await expect(momentRow(after, "Settled")).toHaveAttribute("aria-current", "true");
  await waitUntilReady(page);
  nearObj(await imageView(after), inspected);
  await expect(loc(before, "position")).toHaveText(
    said(rec, stopTime(rec, clicks[0]!.phases["after"]!)),
  );
  await expect(loc(after, "position")).toHaveText(
    said(rec, stopTime(rec, clicks[1]!.phases["after"]!)),
  );

  await press(after, "Zoom image out");
  inspected = await imageView(after);
  await press(after, "First capture");
  await switchRadio(page, "Before");
  await waitUntilReady(page);
  nearObj(await imageView(before), inspected);
  await expect(loc(before, "phase")).toHaveAttribute("data-lf-datum", targets[0]!);
  await press(before, "First capture");
  await page.clock.install({ time: 0 });
  await page.clock.pauseAt(1_000);
  await press(before, "Play");
  const play = loc(before, "play");
  await expect(play).toHaveAccessibleName("Pause");
  const pos = (await loc(before, "position").textContent()) ?? "";
  expect(pos.length).toBeGreaterThan(0);
  await switchRadio(page, "After");
  await expect(play).toHaveAttribute("aria-label", "Play");
  await expect(loc(before, "position")).toHaveText(pos);
});

test("a moment paired to a saved element opens its tree", async ({ page, serve }) => {
  const rec = recorded();
  const target = nodeTarget(
    rec,
    rec.actions.find((a) => Boolean(a.input))!,
  );
  const mark = bookmark("Element", target, "element");
  const body = compared(
    trace("before", [mark], "before"),
    trace("after", [mark], "after"),
  );
  const { served } = await tracePage(serve, body, {
    sources: { before: rec, after: rec },
  });
  await openPage(page, served.url);
  await momentRow(page.locator("#before"), "Element").click();
  await switchRadio(page, "After");
  const after = page.locator("#after");
  await expect(loc(after, "tree")).toHaveAttribute("open", "");
  await expect(after.locator(`[data-lf-datum="${target}"]`)).toBeVisible();
});

test("trace initial moment uses capture order and skips unavailable targets", async ({
  page,
  serve,
}) => {
  const rec = recorded();
  rec.streams.unshift({ ...rec.streams[0]!, id: "empty-stream" });
  for (const a of rec.actions) for (const p of Object.values(a.phases)) p.tree = null;
  const orphan = rec.images.find((i) => i.kind === "checkpoint")!;
  rec.actions.find((a) => a.callId === orphan.callId)!.phases[orphan.phase!]!.imageId =
    null;
  const frames = rec.images
    .filter((i) => i.kind === "frame")
    .sort((a, b) => a.timestamp - b.timestamp);
  const [earlier, later] = [frames.at(-2)!, frames.at(-1)!];
  const marks = [
    bookmark("Missing capture", part(rec, "image", "absent")),
    bookmark("Orphaned checkpoint", part(rec, "image", orphan.id)),
    bookmark("Later", part(rec, "image", later.id)),
    bookmark("Review begins", part(rec, "image", earlier.id)),
  ];
  const { served } = await tracePage(serve, trace("journey", marks), {
    sources: { recording: rec },
  });
  await openPage(page, served.url);
  const widget = page.locator("#journey");
  await expect(radio(widget, "Stream 2")).toHaveAttribute("aria-checked", "true");
  await expect(loc(widget, "picture")).toHaveAttribute(
    "data-lf-datum",
    part(rec, "image", earlier.id),
  );
  for (const label of ["Missing capture", "Orphaned checkpoint"])
    await expect(momentRow(widget, label)).toBeDisabled();
  await expect(momentRow(widget, "Review begins")).toHaveAttribute(
    "aria-current",
    "true",
  );
  await expect(loc(widget, "tree").locator(".lf-trace-note")).toHaveText(
    "Nothing saved here.",
  );
  await switchRadio(widget, "Stream 1");
  await expect(loc(widget, "position")).toHaveText("No recorded points");
  await expect(timelineOf(widget)).toHaveCount(0);
  await switchRadio(widget, "Stream 2");
  await expect(momentRow(widget, "Review begins")).toHaveAttribute(
    "aria-current",
    "true",
  );
  await timelineOf(widget).press("Home");
  const earliest = rec.actions.reduce((best, cur) =>
    cur.startTime < best.startTime ? cur : best,
  );
  await expect(loc(widget, "action")).toHaveText(earliest.title);
  await expect(loc(widget, "phase")).toHaveText("Start");
});

for (const hides of ["once-drawn", "while-decoding"] as const) {
  test(`a recording the page hid draws when shown (${hides})`, async ({
    page,
    serve,
  }) => {
    await openPage(page, (await hiddenTrace(serve)).served.url);
    const widget = page.locator("#journey");
    const picture = loc(widget, "picture");
    const toggle = page.getByRole("checkbox", { name: "Show recording", exact: true });
    await expect(widget).toBeHidden();
    await expect(picture).toHaveCount(0);
    let capture: string | null = null;
    if (hides === "while-decoding") {
      const dec = await holdMediaDecode(page);
      await toggle.check();
      await dec.waitHeld();
      await toggle.uncheck();
      await expect(widget).toBeHidden();
      await dec.finish();
    } else {
      await toggle.check();
      await waitUntilReady(page);
      await expect(picture).toBeVisible();
      capture = await picture.getAttribute("data-lf-datum");
      expect(capture).not.toBeNull();
      await toggle.uncheck();
      await waitUntilReady(page);
      await resized(page, 390, 844);
    }
    await toggle.check();
    await waitUntilReady(page);
    await expect(picture).toBeVisible();
    if (hides === "once-drawn")
      await expect(picture).toHaveAttribute("data-lf-datum", capture!);
    await expectFitted(widget);
    expect(await rootOverflow(page)).toBe(0);
  });
}

test("a recording in a closed disclosure is drawn as the page opens", async ({
  page,
  serve,
}) => {
  const body = `<details><summary>Recordings</summary>${compared(trace("a"), trace("b"))}</details>`;
  const { served } = await tracePage(serve, body, {
    sources: { recording: recorded() },
  });
  await openPage(page, served.url);
  await page.getByText("Recordings", { exact: true }).click();
  await expect(page.locator("#a .lf-trace-picture")).toBeVisible();
  await expectFitted(page.locator("#a"));
});

test("a decoding picture moves nothing under it on a phone", async ({
  browser,
  serve,
}) => {
  const { served } = await hiddenTrace(serve, '<p id="after">Below</p>');
  const user = await openView(browser, served.url, {
    viewport: { width: 390, height: 844 },
  });
  const dec = await holdMediaDecode(user);
  await user.getByRole("checkbox", { name: "Show recording", exact: true }).check();
  await dec.waitHeld();
  const below = user.locator("#after");
  const top = await below.evaluate((n) => n.getBoundingClientRect().top + scrollY);
  await dec.finish();
  await expect(user.locator("#journey .lf-trace-picture")).toBeVisible();
  await waitUntilReady(user);
  expect(await below.evaluate((n) => n.getBoundingClientRect().top + scrollY)).toBe(
    top,
  );
});

test("the input an image shows is marked on it and on the timeline", async ({
  page,
  serve,
}) => {
  await openPage(page, (await serveGallery(serve)).url);
  const widget = page.locator("lf-trace");
  const clickLane = widget.locator(`.lf-trace-lane-input ${WORDS}`, {
    hasText: "Click",
  });
  await clickLane.first().click();
  await expect(
    widget.locator(".lf-trace-lane-input .lf-trace-label > span[data-lf-current]"),
  ).toHaveCount(1);
  await timelineOf(widget).focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(timelineOf(widget)).toBeFocused();
  const drawn = await ringsDrawn(page);
  expect(drawn.length).toBeGreaterThan(0);
  expect(ringFaults(drawn, "on the selected input")).toEqual([]);
  const point = loc(widget, "input-point");
  await point.scrollIntoViewIfNeeded();
  await point.evaluate((n) => {
    (n as HTMLElement).style.pointerEvents = "auto";
  });
  const readHit = (n: Element) => {
    const r = n.getBoundingClientRect();
    const [x, y] = [r.x + r.width / 2, r.y + r.height / 2];
    const { top } = n.closest(".lf-trace-image-viewport")!.getBoundingClientRect();
    return {
      seen: document.elementFromPoint(x, y) === n,
      out: r.bottom < top && y >= 0,
    };
  };
  expect(await point.evaluate(readHit)).toEqual({ seen: true, out: false });
  const actual = btn(widget, "Image at 100%");
  await expect(btn(widget, "Fit image")).toHaveAttribute("aria-pressed", "true");
  await actual.click();
  await expect(actual).toHaveAttribute("aria-pressed", "true");
  await expect(loc(widget, "scale")).toHaveText("100%");
  const canvas = loc(widget, "image-viewport");
  await tabOnto(canvas);
  await canvas.evaluate((n) => scrollBy(0, n.getBoundingClientRect().top - 160));
  for (let i = 0; i < 20; i += 1) {
    await canvas.press("ArrowUp");
    if ((await point.evaluate(readHit)).out) break;
  }
  expect(await point.evaluate(readHit)).toEqual({ seen: false, out: true });
  const ring = await currentLocationRing(page);
  expect(ring).not.toBeNull();
  expect(ringFaults([ring!], "the panned trace canvas")).toEqual([]);
});

test("trace comparison shows each wrapped recording in one place", async ({
  page,
  serve,
}) => {
  await openPage(page, (await servePaired(serve)).url);
  const pair = page.locator("lf-trace-compare");
  const shown = () =>
    pair.evaluate((n) => {
      const b = n
        .querySelector("figure[data-lf-view]:not([hidden])")!
        .getBoundingClientRect();
      return [b.top, b.bottom - n.getBoundingClientRect().bottom] as const;
    });

  const [top, foot] = await shown();
  await switchRadio(page, "After");
  await expect(page.locator("#paired-after")).toBeVisible();
  await waitUntilReady(page);
  const [afterTop, afterFoot] = await shown();
  expectClose(foot, 0, 0.01);
  expectClose(afterTop, top, 0.01);
  expectClose(afterFoot, 0, 0.01);

  await resized(page, 320, 520);
  await page.locator("#paired-after .lf-trace-bookmark").click();
  await waitUntilReady(page);
  const controls = loc(pair, "compare-controls");
  const before = radio(page, "Before");
  await before.click();
  await expect(page.locator("#paired-before")).toBeVisible();
  await expect(before).toBeFocused();
  await expect(controls).toBeInViewport();
  await before.press("ArrowRight");
  await expect(page.locator("#paired-after")).toBeVisible();
  await expect(radio(page, "After")).toBeFocused();
  await expect(controls).toBeInViewport();
});

test("trace render check restores the zoomed time window", async ({
  browser,
  serve,
}) => {
  const user = await openView(browser, (await serveGallery(serve)).url, {
    viewport: { width: 480, height: 520 },
  });
  const widget = user.locator("lf-trace");
  for (let i = 0; i < 3; i += 1) await press(widget, "Zoom in");
  await rendered(user);
  const timeWindow = () =>
    widget
      .locator(RULER)
      .evaluateAll((ns) => ns.map((n) => [n.textContent, n.getBoundingClientRect().x]));
  const before = await timeWindow();
  expect(before.length).toBeGreaterThan(0);
  expect(await evaluateProbe(user, "clippedControls")).toEqual([]);
  expect(await timeWindow()).toEqual(before);

  type FitWin = Window & {
    traceFits?: [number, number, number][];
    traceSize?: ResizeObserver;
  };
  const width = await widget.evaluate((node) => {
    const win = window as FitWin;
    const canvas = node.querySelector(".lf-trace-image")!;
    win.traceFits = [];
    win.traceSize = new ResizeObserver(() => {
      const img = node.querySelector<HTMLImageElement>(".lf-trace-picture")!;
      const scale = Math.min(
        canvas.clientWidth / img.naturalWidth,
        canvas.clientHeight / img.naturalHeight,
      );
      win.traceFits!.push([
        canvas.clientWidth,
        img.naturalWidth * scale,
        img.getBoundingClientRect().width,
      ]);
    });
    win.traceSize.observe(canvas);
    return canvas.clientWidth;
  });
  await resized(user, 390, 520);
  const fits = await user.evaluate(() => {
    const win = window as FitWin;
    win.traceSize?.disconnect();
    return win.traceFits ?? [];
  });
  expect(fits.some(([c]) => c < width)).toBe(true);
  expect(fits.every(([, exp, act]) => Math.abs(exp - act) <= 2)).toBe(true);
});

test("a comment on a hidden recording's capture shows that recording at it", async ({
  page,
  serve,
}) => {
  const rec = recorded();
  const key = part(rec, "image", rec.images.find((i) => i.kind === "checkpoint")!.id);
  const { served } = await tracePage(serve, compared(trace("before"), trace("after")), {
    sources: { recording: rec },
  });
  served.appendEvent({
    kind: "comment",
    id: "capture-comment",
    author: "user",
    revision: 1,
    text: "Why is this empty?",
    anchor: { element: "after", part: key },
  });
  await openPage(page, served.url);
  const after = page.locator("#after");
  await switchRadio(page, "After");
  await timelineOf(after).press("End");
  await expect(after.locator(`img[data-lf-datum="${key}"]`)).toHaveCount(0);
  await switchRadio(page, "Before");
  await expect(after).toBeHidden();
  await page.locator("h1").click();
  await page.keyboard.press("t");
  await expect(radio(page, "After")).toHaveAttribute("aria-checked", "true");
  await expect(after.locator(`img[data-lf-datum="${key}"]`)).toBeVisible();
});

test("paper and an exported file show every recording by name", async ({
  browser,
  isolatedSession: ses,
  page,
  serve,
}) => {
  const body = compared(
    '<lf-trace id="before" source="recording"></lf-trace>',
    '<figure><lf-trace id="after" label="After the fix" source="recording"></lf-trace><figcaption>With the fix.</figcaption></figure>',
  );
  const { served } = await tracePage(serve, body);
  await openPage(page, served.url);
  await expect(page.getByRole("radio")).toHaveText(["recording", "After the fix"]);
  expect(await recordingNames(page)).toEqual(["none", "none"]);
  await expect(page.locator("#after")).toBeHidden();
  await page.emulateMedia({ media: "print" });
  const dirs = await page
    .locator("lf-trace")
    .evaluateAll((ts) => ts.map((t) => getComputedStyle(t).flexDirection));
  expect(dirs).toEqual(["column", "column"]);
  await expect(page.locator("#after")).toBeVisible();
  await expect(page.locator(".lf-trace-compare-controls")).toBeHidden();
  expect(await recordingNames(page)).toEqual(['"recording"', '"After the fix"']);

  const out = path.join(ses.dir, "comparison.html");
  await runLeaf(["page", "export", served.pageDir, "--out", out], ses.env);
  const exported = await (
    await browser.newContext({ javaScriptEnabled: false })
  ).newPage();
  await exported.goto(pathToFileURL(out).href, { waitUntil: "load" });
  for (const name of ["before", "after"] as const)
    await expect(exported.locator(`#${name}`)).toBeVisible();
  expect(await recordingNames(exported)).toEqual(['"recording"', '"After the fix"']);
  await expect(exported.locator(".lf-trace-compare-controls")).toHaveCount(0);
});

test("a capture replaces the last without a blank frame", async ({ page, serve }) => {
  const rec = recorded();
  const lastFrame = rec.images.filter((i) => i.kind === "frame").at(-1)!;
  const target = part(rec, "image", lastFrame.id);
  const served = await serveGallery(serve);
  await openPage(page, served.url);
  const widget = page.locator("lf-trace");
  const picture = loc(widget, "picture");
  const images = loc(widget, "images");
  const position = loc(widget, "position");
  await press(widget, "Image at 100%");
  await loc(widget, "image-viewport").press("ArrowUp");
  const before = await picture.getAttribute("data-lf-datum");
  expect(before).not.toBeNull();
  const view = await imageView(widget);
  type FrameWin = Window & {
    shown?: string[];
    watching?: boolean;
    decoding?: PromiseWithResolvers<void>;
    decodes?: PromiseWithResolvers<void>;
  };
  await page.evaluate(() => {
    const win = window as FrameWin;
    win.shown = [];
    win.watching = true;
    const sample = () => {
      const host = document.querySelector(".lf-trace-images")!;
      const live = [...host.querySelectorAll<HTMLImageElement>("img")]
        .filter((i) => i.complete && i.getBoundingClientRect().width > 0)
        .map((i) => i.dataset["lfDatum"]);
      win.shown!.push([host.getBoundingClientRect().height, ...live].join());
      if (win.watching) requestAnimationFrame(sample);
    };
    sample();
  });
  // Hold the capture's decode inside the page. A route would turn off the browser's
  // cache, and Chromium 161 then fetches a picture it has decoded again to draw it.
  await page.evaluate((url) => {
    const win = window as FrameWin;
    const decoding = (win.decoding = Promise.withResolvers<void>());
    const decodes = (win.decodes = Promise.withResolvers<void>());
    const { decode } = HTMLImageElement.prototype;
    HTMLImageElement.prototype.decode = async function () {
      if (this.src.endsWith(url)) {
        decoding.resolve();
        await decodes.promise;
      }
      return decode.call(this);
    };
  }, lastFrame.url);
  await momentRow(widget, "Last filmstrip image").click();
  await page.evaluate(() => (window as FrameWin).decoding!.promise);
  await expect(images).toHaveAttribute("aria-busy", "true");
  const there = said(rec, lastFrame.timestamp);
  await expect(position).toHaveText(there);
  const details = widget.getByRole("group", { name: "Selected point details" });
  await details.scrollIntoViewIfNeeded();
  await details.hover();
  await page.mouse.wheel(0, 100);
  await details.press("End");
  await press(widget, "Zoom in");
  await expect(position).toHaveText(there);
  await expect(picture).toHaveAttribute("data-lf-datum", before!);
  await press(widget, "Previous capture");
  await expect(images).not.toHaveAttribute("aria-busy", "true");
  await page.evaluate(() => (window as FrameWin).decodes!.resolve());
  await rendered(page);
  await expect(picture).not.toHaveAttribute("data-lf-datum", target);
  await momentRow(widget, "Last filmstrip image").click();
  await expect(picture).toHaveAttribute("data-lf-datum", target);
  await rendered(page);
  nearObj(await imageView(widget), view);
  const shown = await page.evaluate(() => {
    const win = window as FrameWin;
    win.watching = false;
    return win.shown ?? [];
  });
  expect(shown.length).toBeGreaterThanOrEqual(2);
  expect(shown.every((f) => f.split(",").length - 1 === 1)).toBe(true);
  expect(new Set(shown.map((f) => f.split(",")[0])).size).toBe(1);
});
