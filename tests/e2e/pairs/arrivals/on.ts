/** What arrivals share: which places have what they act on, and how an act of the user's
 *  on another device reaches the page. */
import { postUserEvent } from "../../harness/actions.ts";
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
      ...(event["kind"] === "resolve" ? {} : { revision: 1 }),
      ...event,
    })
  ).id,
];
