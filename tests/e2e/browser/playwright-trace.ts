/** Serving a Playwright recording and reading its player, for the specs that drive one. */
import fs from "node:fs";
import path from "node:path";
import type { Browser, Locator, Page } from "playwright/test";
import { expect } from "../harness/fixtures.ts";
import { leafPage, type ServeFixture } from "../harness/serve.ts";
import { exampleMediaDir, REPO_ROOT } from "../harness/session.ts";
import { openPage } from "../harness/waits.ts";
import { expectClose } from "./threads/support.ts";

const GALLERY_DIR = path.join(REPO_ROOT, "examples", "developer");
const PAIRED_DIR = path.join(REPO_ROOT, "tests", "fixtures", "pages");
export const RULER = ".lf-axis-tick[data-lf-major]";
export const WORDS = ".lf-trace-label > span";
type Phase = {
  pageId: string;
  timestamp: number;
  imageId: string | null;
  tree: { nodes: { path: string }[] } | null;
};
export type Rec = {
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
export const recorded = () =>
  readJson<{ "release-journey": Rec }>(
    GALLERY_DIR,
    "playwright-trace-gallery.data.json",
  )["release-journey"];

export const part = (r: Rec, kind: string, val: string) => {
  const pre = `trace-${r.archive.sha256}-`;
  return `${pre}${kind}-${val.startsWith(pre) ? val.slice(pre.length) : val}`;
};
export const afterPhase = (r: Rec, a: Rec["actions"][number]) =>
  part(r, "phase", `${a.id}-after`);
export const nodeTarget = (r: Rec, a: Rec["actions"][number]) =>
  `${afterPhase(r, a)}-node-${Buffer.from(a.phases["after"]!.tree!.nodes.at(-1)!.path, "utf8").toString("hex")}`;
export const stopTime = (r: Rec, p: Phase) =>
  p.imageId ? r.images.find((i) => i.id === p.imageId)!.timestamp : p.timestamp;
export const said = (r: Rec, t: number) =>
  `${((t - (r.streams[0]?.monotonicTime ?? 0)) / 1000).toFixed(3)} s`;
export const bookmark = (label: string, target: string, key?: string) =>
  `<lf-trace-bookmark label="${label}" target="${target}"${key ? ` key="${key}"` : ""}></lf-trace-bookmark>`;
export const trace = (
  name: string,
  marks: readonly string[] = [],
  source = "recording",
) =>
  `<lf-trace id="${name}" label="${name[0]!.toUpperCase()}${name.slice(1)}" source="${source}">${marks.join("")}</lf-trace>`;
export const compared = (...ts: string[]) =>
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

export async function tracePage(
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

export const serveGallery = (serve: ServeFixture) =>
  serveExample(serve, GALLERY_DIR, "playwright-trace-gallery");
export const servePaired = (serve: ServeFixture) =>
  serveExample(serve, PAIRED_DIR, "playwright-paired-results", ["playwright"]);

export const loc = (w: Locator, cls: string) => w.locator(`.lf-trace-${cls}`);
export const btn = (w: Locator, name: string) =>
  w.getByRole("button", { name, exact: true });
export const press = (w: Locator, name: string) => btn(w, name).click();
export const radio = (s: Page | Locator, name: string) =>
  s.getByRole("radio", { name, exact: true });
export const switchRadio = (s: Page | Locator, name: string) => radio(s, name).click();
export const timelineOf = (w: Locator) =>
  w.getByRole("group", { name: "Recording timeline", exact: true });
export const momentRow = (w: Locator, label: string) =>
  loc(w, "bookmarks").getByRole("button", {
    name: new RegExp(label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
  });
export const nearObj = <T extends Record<string, number>>(a: T, b: T, tol = 1) => {
  for (const k of Object.keys(b) as (keyof T)[]) expectClose(a[k]!, b[k]!, tol);
};
export const openView = async (
  b: Browser,
  url: string,
  opts?: Parameters<Browser["newPage"]>[0],
) => openPage(await b.newPage(opts), url);

export const imageView = (w: Locator) =>
  loc(w, "picture").evaluate((img) => {
    const r = img.getBoundingClientRect();
    const c = img.closest(".lf-trace-image")!.getBoundingClientRect();
    return { x: r.x - c.x, y: r.y - c.y, width: r.width };
  });

export async function expectFitted(w: Locator) {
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

export const waitTreeStill = (page: Page) =>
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
