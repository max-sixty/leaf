/** Fixtures and readings shared by `tests/e2e/browser/pages/`. */
import type { Page } from "playwright/test";
import type * as RenderPages from "../../../in_page/render_pages.ts";
import { inPage } from "../../harness/in-page.ts";
import { samplePng } from "../../harness/rings.ts";
import { leafPage, type ServedPage, type ServeFixture } from "../../harness/serve.ts";
import { openPage, resized } from "../../harness/waits.ts";

export const pagesInPage = inPage<typeof RenderPages>("tests/in_page/render_pages.js");

export const DESKTOP = { width: 1440, height: 900 } as const;
export const PHONE = { width: 390, height: 844 } as const;
export const DIRECTIONS = ["ltr", "rtl"] as const;

/** A row of equal cells, as a page's own CSS writes one. */
export const CELLS = `<style>
.cells { display: grid; gap: var(--lf-sp-4);
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 9rem), 1fr)); }
.cells > * { margin: 0; }
</style>`;

/** A drawing that can't narrow to a desktop column: a row of six calls side by side,
 *  named by identifiers no wrapping shortens, in a layout the renderer doesn't turn. */
export const FAN_OUT = `\
flowchart TD
  Gate[handle_request] --> A[read_session_cookie] &amp; B[check_request_origin] &amp; C[verify_signed_token]
  Gate --> D[load_session_record] &amp; E[apply_rate_limit] &amp; F[write_audit_entry]
`;

export const TWIN_V1 = leafPage(
  "twin",
  `
<h1 id="t">Twin</h1>
<section id="twin">
<p id="p-original">Cache warmup runs first. The version stamp never lands. Retries are capped at three.</p>
</section>
`,
);
/** A copy no anchor was made on, added above the original, so only the neighbours a
 *  capture stored say which was meant. */
export const TWIN_V2 = TWIN_V1.replace(
  '<p id="p-original">',
  '<p id="p-added">Queue drain runs first. The version stamp never lands. Retries are capped at four.</p>\n$&',
);

/** Serve `html` and open it in `page`, in a window of `size` where one is given. */
export async function show(
  page: Page,
  serve: ServeFixture,
  html: string,
  size?: { readonly width: number; readonly height: number },
): Promise<ServedPage> {
  const served = await serve(html);
  await openPage(page, served.url);
  if (size) await resized(page, size.width, size.height);
  return served;
}

export interface Box {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
}

/** The border boxes of the elements with these ids, read in one pass. */
export function boxes<Id extends string>(
  page: Page,
  ids: readonly Id[],
): Promise<Record<Id, Box>> {
  return page.evaluate(
    (wanted) =>
      Object.fromEntries(
        wanted.map((id) => [
          id,
          document.getElementById(id)!.getBoundingClientRect().toJSON() as Box,
        ]),
      ) as Record<Id, Box>,
    [...ids],
  );
}

/** The page's `--lf-wide` in pixels, which the theme derives from the code size. */
export const wideWidth = (page: Page): Promise<number> =>
  page.evaluate(() =>
    parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue("--lf-wide"),
    ),
  );

/** Focus the element with this id as a keyboard would, drawing its ring. */
export const ringFocus = (page: Page, id: string): Promise<void> =>
  page.evaluate((target) => {
    const node = document.getElementById(target)!;
    node.tabIndex = -1;
    node.focus({ focusVisible: true } as FocusOptions);
  }, id);

/** The pixels of a screenshot in `[left, top, right, bottom)`, row by row, and the whole
 *  screenshot's size. */
export function crop(
  page: Page,
  png: Uint8Array,
  [left, top, right, bottom]: readonly [number, number, number, number],
): ReturnType<typeof samplePng> {
  const points: [number, number][] = [];
  for (let y = top; y < bottom; y += 1) {
    for (let x = left; x < right; x += 1) points.push([x, y]);
  }
  return samplePng(page, png, points);
}
