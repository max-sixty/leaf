/** What arrivals share: which places have what they act on, and how an act of the user's
 *  on another device reaches the page. */
import { randomBytes } from "node:crypto";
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

/** Sends one of the user's events from another device, and returns its id. An action
 *  carries what a browser's own does: whose it is, and the last event it had read, which
 *  is the log's last unless `through` says otherwise. */
export const device = async (
  { served }: Rig,
  event: Readonly<Record<string, unknown>>,
  through?: number,
): Promise<string[]> => {
  const kind = String(event["kind"]);
  const reading = kind === "action" && {
    attempt: randomBytes(32).toString("hex"),
    through_seq:
      through ??
      Math.max(0, ...(await served.readEvents()).map(({ seq }) => Number(seq))),
  };
  const made = {
    ...(["action", "comment", "reply"].includes(kind) && { revision: 1 }),
    ...reading,
    ...event,
  };
  return [(await postUserEvent(served.baseUrl, made)).id];
};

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
