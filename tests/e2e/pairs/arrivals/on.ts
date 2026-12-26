/** What arrivals share: which places have what they act on, and how an act of the user's
 *  on another device reaches the page. */
import { randomBytes } from "node:crypto";
import { postUserEvent } from "../../harness/actions.ts";
import type { Arrival, Block, Rig, Subject } from "../matrix.ts";

/** The other device's browser, which starts each of its attempts. */
export const OTHER = randomBytes(16).toString("hex");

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
  const reading =
    event["kind"] === "undo"
      ? {}
      : event["kind"] !== "action"
        ? { revision: 1 }
        : {
            revision: 1,
            attempt: OTHER + randomBytes(16).toString("hex"),
            through_seq:
              through ??
              Math.max(0, ...(await served.readEvents()).map(({ seq }) => Number(seq))),
          };
  return [(await postUserEvent(served.baseUrl, { ...reading, ...event })).id];
};
