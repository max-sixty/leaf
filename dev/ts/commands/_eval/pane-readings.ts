/**
 * Measure a served workspace's regions for a live judge, before it explores.
 *
 * A judge exploring a workspace by screenshots sees each pane's first screen, and can't
 * tell from one how far a pane scrolls or whether the keyboard reaches it. At each judged
 * viewport, the runtime's reading-region inventory supplies the regions Leaf scrolls
 * inside a `layout-workspace` shown on arrival (`in_page/pane_regions.ts`). A page with
 * none, such as one whose workspace is a later part, reads as `workspace: false` and adds
 * nothing, and so does a screen an author built from its own grid CSS.
 *
 * The render check's `overflowingRegions` (`render-probes/layout.js`) also reads a
 * full-height workspace's overflowing regions, but only the panes the page wrote and the
 * Layout's body. A widget's own regions, such as a queue's list and its selected ticket,
 * are most of what a workspace's reader scrolls.
 *
 * A viewport whose observation times out is left unavailable, without preventing the
 * judge's own exploration. If any is, the judge receives no measurement at all, so
 * partial collection can't favor one compared page.
 */
import { Effect } from "effect";
import type { Page } from "playwright-core";
import { errorMessage } from "../../../../server/platform/refusals.ts";
import {
  isPlaywrightTimeout,
  PageNotReadyError,
  ProbeTimeoutError,
} from "../../../../server/render/readiness.ts";
import type * as PaneRegionsMod from "../../../leaf_dev/in_page/pane_regions.ts";
import {
  inPage,
  launchHeadlessShell,
  loadPage,
  openTab,
  type ViewportWindow,
  WINDOWS,
} from "../../lib/browser.ts";
import { tryAsync } from "../../lib/cli.ts";

const paneRegions = inPage<typeof PaneRegionsMod>(
  "dev/leaf_dev/in_page/pane_regions.js",
);

// Enough presses to cross the chrome and every pane of a dense workspace. A walk that
// returns to its first stop has seen every stop.
const TABS = 150;

type Regions = ReturnType<typeof PaneRegionsMod.regions>;
type Region = Regions["regions"][number];
type ReachedRegion = Region & { readonly first_tab: number | null };
type PaneReading =
  | (Omit<Regions, "regions"> & { readonly regions: ReadonlyArray<ReachedRegion> })
  | { readonly error: string };

/** A page's readings, by viewport. */
export type PaneReadings = Readonly<Record<string, PaneReading>>;

type Size = readonly [width: number, height: number];

/** The windows a judge uses a page in, by name: a size, or one with its description. */
export type JudgedWidths = Readonly<
  Record<string, Size | { readonly viewport: Size; readonly description?: string }>
>;

/** Press Tab from the top of the page, and give each region the press that first put
 *  focus inside it, or null. Reaching a nested region reaches the regions around it. */
const tabReach = async (
  view: Page,
  regions: ReadonlyArray<Region>,
): Promise<ReadonlyArray<ReachedRegion>> => {
  const around = new Map(regions.map(({ id, inside }) => [id, inside]));
  const reached = new Map<string, number>();
  for (let press = 1; press <= TABS; press += 1) {
    await view.keyboard.press("Tab");
    const { region, wrapped } = await paneRegions.call("focusedRegion", view);
    if (wrapped) break;
    for (let id = region; id != null; id = around.get(id) ?? null) {
      if (!reached.has(id)) reached.set(id, press);
    }
  }
  return regions.map((region) => ({
    ...region,
    first_tab: reached.get(region.id) ?? null,
  }));
};

const timedOut = (error: unknown): boolean =>
  isPlaywrightTimeout(error) ||
  error instanceof ProbeTimeoutError ||
  (error instanceof PageNotReadyError && error.stage !== "refused");

const readRegions = async (view: Page, url: string): Promise<PaneReading> => {
  try {
    await loadPage(view, url);
    const reading = await paneRegions.call("regions", view);
    const regions = reading.workspace ? await tabReach(view, reading.regions) : [];
    return { ...reading, regions };
  } catch (error) {
    if (timedOut(error)) return { error: errorMessage(error) };
    throw error;
  }
};

/** Each viewport's readings of the page at `url`, under its window's pointer. */
export const readPaneRegions = Effect.fn("paneReadings.read")(function* (
  url: string,
  widths: JudgedWidths,
) {
  const windows: Readonly<Record<string, ViewportWindow>> = WINDOWS;
  const browser = yield* launchHeadlessShell();
  const readings: Record<string, PaneReading> = {};
  for (const [name, width] of Object.entries(widths)) {
    const size = "viewport" in width ? width.viewport : width;
    readings[name] = yield* openTab(browser, {
      size,
      touch: windows[name]?.touch ?? false,
    }).pipe(
      Effect.flatMap((view) => tryAsync(() => readRegions(view, url))),
      Effect.scoped,
    );
  }
  return readings as PaneReadings;
}, Effect.scoped);

/** The readings as the judge's instructions carry them, or nothing for pages without a
 *  workspace. */
export const judgeNote = (readings: Readonly<Record<string, PaneReadings>>): string => {
  const unavailable = Object.fromEntries(
    Object.entries(readings).flatMap(([page, sizes]) => {
      const errors = Object.entries(sizes).flatMap(([size, reading]) =>
        "error" in reading ? [[size, reading.error]] : [],
      );
      return errors.length === 0 ? [] : [[page, Object.fromEntries(errors)]];
    }),
  );
  if (Object.keys(unavailable).length > 0) {
    return `Auxiliary workspace measurements timed out. No measurement values
are supplied for any page; assess the live pages through your own browser exploration.
These collection failures establish no page defect. Required scope you cannot inspect
still leaves insufficient evidence, as above.
${JSON.stringify(unavailable, null, 1)}
`;
  }
  const measured = Object.values(readings)
    .flatMap((sizes) => Object.values(sizes))
    .some((reading) => "workspace" in reading && reading.workspace);
  if (!measured) return "";
  return `
Measured workspace regions: a script's reading of each page on arrival at each
viewport, before your exploration. Each region has a box [left, top, width, height]
in CSS pixels. A region with \`scroll\` "own" has its own scroll container. Its
\`screens\` is the content-to-client height ratio rounded to one decimal. A region
marked "carried" travels with its enclosing scroller. \`inside\` names the enclosing
region. \`first_tab\` is the first Tab press that reached the region, or null if it
wasn't reached before focus cycled or the walk hit ${TABS} presses. It may have another key
route, or need none when it neither scrolls nor holds a control.
${JSON.stringify(readings, null, 1)}
`;
};
