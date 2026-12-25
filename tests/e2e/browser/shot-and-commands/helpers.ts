/** Captures for `lf-shot`, the pages that hold them, and its controls. */
import crypto from "node:crypto";
import type { Browser, BrowserContextOptions, Locator, Page } from "playwright/test";
import {
  leafPage,
  LONG_PAGE,
  type ServedPage,
  type ServeFixture,
} from "../../harness/serve.ts";
import { solidPng } from "../drafts/helpers.ts";
import { openNewPage } from "../margin/helpers.ts";

type Rgb = readonly [number, number, number];
export const PALE: Rgb = [210, 220, 235];
export const WARM: Rgb = [235, 215, 205];
export const INK: Rgb = [30, 30, 30];

export interface Capture {
  readonly src: string;
  readonly data: Buffer;
}

/** A solid capture under the address Leaf keeps it at. */
export function capture(...png: Parameters<typeof solidPng>): Capture {
  const data = solidPng(...png);
  const name = crypto.createHash("sha256").update(data).digest("hex").slice(0, 16);
  return { src: `/media/${name}.png`, data };
}

export const BEFORE = capture(600, 300, PALE);
export const AFTER = capture(600, 300, WARM);

/** A shot of the two captures, with any further attributes. */
export const shotOf = (
  id: string,
  [before, after]: readonly [Capture, Capture] = [BEFORE, AFTER],
  attrs = "",
  alt = "a pair",
): string =>
  `<lf-shot id="${id}" alt="${alt}" before="${before.src}" after="${after.src}" ${attrs}></lf-shot>`;

/** A page of nothing but `body` under its title. */
export const shotPage = (title: string, body: string): string =>
  leafPage(title, `<h1>${title}</h1>${body}`);

/** A long page ending in a shot of the navigation rail, opened in Slider. */
export const railPage = (pair?: readonly [Capture, Capture]): string =>
  LONG_PAGE.replace(
    "</main>",
    '<p id="lede">What moved, in words, because the picture cannot say it.</p>' +
      `${shotOf("shot-nav", pair, 'view="slider"', "the navigation rail")}</main>`,
  );

/** Serve `html` with its captures. */
export const serveShots = (
  serve: ServeFixture,
  html: string,
  captures: readonly Capture[] = [BEFORE, AFTER],
): Promise<ServedPage> =>
  serve(html, {
    files: Object.fromEntries(captures.map(({ src, data }) => [src.slice(1), data])),
  });

/** Serve `html` with its captures and open the live page. */
export async function openShots(
  browser: Browser,
  serve: ServeFixture,
  html: string,
  captures?: readonly Capture[],
  options?: BrowserContextOptions,
): Promise<{ readonly page: Page; readonly served: ServedPage }> {
  const served = await serveShots(serve, html, captures);
  return { served, page: await openNewPage(browser, served.baseUrl, options) };
}

export type View = "Slider" | "Pair" | "Pixels";
export const view = (shot: Locator, name: View): Locator =>
  shot.getByRole("radio", { name, exact: true });
export const imageOptions = (shot: Locator): Locator =>
  shot.getByRole("button", { name: "Image options" });

/** The control that draws captures at the size they were taken, hidden or not. */
export const actualSize = (shot: Locator): Locator =>
  shot.getByRole("button", { name: "100%", exact: true, includeHidden: true });

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}
export const boxOf = async (locator: Locator): Promise<Box> =>
  (await locator.boundingBox())!;
export const boxesOf = async (locators: Locator): Promise<Box[]> =>
  Promise.all((await locators.all()).map(boxOf));
export const scrollTopOf = (locator: Locator): Promise<number> =>
  locator.evaluate((node) => node.scrollTop);
