/** What arrivals share: which places have what they act on, and how an act of the user's
 *  on another device reaches the page. */
import type { Page } from "playwright/test";
import { postUserEvent } from "../../harness/actions.ts";
import { openPage } from "../../harness/waits.ts";
import { takeBrowserErrors } from "../../harness/watches.ts";
import type { Arrival, Block, Rig, Subject } from "../matrix.ts";

export const has =
  (key: keyof Subject): NonNullable<Arrival["fits"]> =>
  (_, subject) =>
    subject[key] !== undefined;

/** Publishes the page with the place's own block changed. */
export const own = (rig: Rig, change: (block: Block) => Block[]) =>
  rig.revise((blocks) =>
    blocks.flatMap((block) =>
      block.id === rig.place.block.id ? change(block) : [block],
    ),
  );

/** Sends one of the user's events from another device, and returns its id. */
export const device = async (
  { served }: Rig,
  event: Readonly<Record<string, unknown>>,
): Promise<string[]> => [
  (
    await postUserEvent(served.baseUrl, {
      ...(["action", "comment", "reply"].includes(String(event["kind"])) && {
        revision: 1,
      }),
      ...event,
    })
  ).id,
];

/** Opens the page on another device, in a browser context of its own, and acts there. */
export async function elsewhere(
  { browser, served }: Rig,
  act: (there: Page) => Promise<void>,
): Promise<void> {
  const context = await browser.newContext();
  try {
    const there = await context.newPage();
    await openPage(there, served.baseUrl);
    await act(there);
    takeBrowserErrors(there);
  } finally {
    await context.close();
  }
}
