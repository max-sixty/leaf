/** What the agent does. */
import { appendAgentReply, appendEdit } from "../../browser/threads/support.ts";
import { runLeaf } from "../../harness/serve.ts";
import type { Arrival } from "../matrix.ts";
import { has, own } from "./on.ts";

export const AGENT: readonly Arrival[] = [
  {
    name: "rewrites the block",
    from: "agent",
    land: (rig) => own(rig, (block) => [{ ...block, html: block.reworded }]),
  },
  {
    name: "adds above",
    from: "agent",
    land: (rig) =>
      rig.revise(([title, ...rest]) => [
        title!,
        ...["new-1", "new-2"].map((id) => {
          const html = `<p id="${id}">${"A paragraph that wasn't there. ".repeat(12)}</p>`;
          return { id, html, reworded: html };
        }),
        ...rest,
      ]),
  },
  {
    name: "moves the block",
    from: "agent",
    land: (rig) =>
      rig.revise((blocks) => {
        const [mine] = blocks.splice(
          blocks.findIndex(({ id }) => id === rig.place.block.id),
          1,
        );
        blocks.splice(-3, 0, mine!);
        return blocks;
      }),
  },
  { name: "removes the block", from: "agent", land: (rig) => own(rig, () => []) },
  {
    name: "reply in the thread",
    from: "agent",
    fits: has("thread"),
    land: async ({ served, subject }) =>
      void appendAgentReply(served, subject.thread!, "It's two days as things stand."),
  },
  {
    name: "resolves the thread",
    from: "agent",
    fits: has("thread"),
    land: async ({ served, subject }) =>
      void served.appendEvent({
        kind: "resolve",
        author: "agent",
        agent: "Codex",
        session: "playwright-summary",
        revision: 1,
        thread: subject.thread,
      }),
  },
  {
    name: "edits its message",
    from: "agent",
    fits: has("said"),
    land: async ({ served, subject }) =>
      void appendEdit(
        served,
        subject.said!,
        "Two days, or three with the bank holiday.",
      ),
  },
  {
    name: "ends the page",
    from: "agent",
    land: async ({ served, env }) =>
      void (await runLeaf(["page", "close", served.pageDir], env)),
  },
];
