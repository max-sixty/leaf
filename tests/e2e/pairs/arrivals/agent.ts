/** What the agent does. */
import { claimPage } from "../../browser/margin/helpers.ts";
import { appendAgentReply, appendEdit } from "../../browser/threads/support.ts";
import { execLeaf, runLeaf } from "../../harness/serve.ts";
import { told } from "../../harness/waits.ts";
import type { Arrival, Rig } from "../matrix.ts";
import { has, own } from "./on.ts";

const says = async ({ env }: Rig, ...args: string[]): Promise<string> =>
  (JSON.parse(await runLeaf(args, env)) as { id: string }).id;

const marked = (html: string, id: string, attribute: string): string =>
  html.replace(`id="${id}"`, `id="${id}" ${attribute}`);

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
        blocks.splice(
          blocks.findIndex(({ id }) => id === "below-4"),
          0,
          mine!,
        );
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
    async land(rig) {
      const { served, env } = rig;
      await claimPage(served.pageDir, env);
      // `leaf page close` refuses while the agent has input it hasn't heard, or an answer
      // of theirs to act on.
      const events = await served.readEvents();
      const heard = Math.max(0, ...events.map(({ seq }) => seq));
      if (heard) served.appendEvent({ kind: "ack", author: "page", through: heard });
      // An act that asked nothing refuses this, and closing doesn't need it.
      for (const { id, answered } of events)
        if (answered)
          await execLeaf(["task", "status", served.pageDir, String(id), "done"], env);
      const { exitCode, stderr } = await execLeaf(
        ["page", "close", served.pageDir],
        env,
      );
      // Nor may it leave while it owes them a reply, as a place may seed.
      if (stderr.includes("answer before closing")) return null;
      if (exitCode) throw new Error(stderr);
      return [];
    },
  },
  {
    name: "asks in the thread",
    from: "agent",
    fits: has("thread"),
    land: async (rig) =>
      void (await says(
        rig,
        ...["thread", "reply", rig.served.pageDir, rig.subject.thread!, "--text"],
        'Which is it?\n\n<lf-options id="asked"><lf-option id="asked-two" label="Two days">Two days</lf-option><lf-option id="asked-three" label="Three days">Three days</lf-option></lf-options>',
        "--question",
      )),
  },
  {
    name: "opens a thread on the block",
    from: "agent",
    land: async (rig) =>
      void (await says(
        rig,
        ...["thread", "create", rig.served.pageDir, "--element", rig.place.block.id],
        ...["--title", "The van", "--text", "The van holds six bags, not eight."],
      )),
  },
  {
    name: "settles the question",
    from: "agent",
    fits: has("question"),
    sets: ({ question }) => [question!.widget],
    land: (rig) => {
      const { widget, option } = rig.subject.question!;
      return own(rig, (block) => [
        {
          ...block,
          html: marked(marked(block.html, widget, "settled"), option, "selected"),
        },
      ]);
    },
  },
  {
    name: "restates the question",
    from: "agent",
    fits: has("question"),
    sets: ({ question }) => [question!.widget],
    land: (rig) =>
      own(rig, (block) => [
        {
          ...block,
          html: marked(block.reworded, rig.subject.question!.widget, "restated"),
        },
      ]),
  },
  {
    name: "suggests a change to the block",
    from: "agent",
    fits: (place, subject) =>
      !subject.letter && !place.block.html.includes("<lf-draft"),
    land: (rig) =>
      own(rig, (block) => [
        {
          ...block,
          html: `<lf-suggestion id="suggested"><lf-old>${block.html}</lf-old><lf-new>${block.reworded.replace(/ (id|for)="([^"]+)"/g, ' $1="$2-suggested"')}</lf-new></lf-suggestion>`,
        },
      ]),
  },
  {
    name: "new data",
    from: "agent",
    fits: (_, subject) => subject.source !== undefined && subject.next !== undefined,
    land: async ({ served, subject }) =>
      void (await served.setData(subject.source!, subject.next)),
  },
  {
    name: "moves the thread",
    from: "agent",
    fits: has("thread"),
    land: async (rig) =>
      void (await says(
        rig,
        ...["thread", "reply", rig.served.pageDir, rig.subject.thread!],
        ...["--element", "below-3", "--text", "This is where it's decided."],
      )),
  },
  {
    name: "starts a task on the block",
    from: "agent",
    land: async (rig) => {
      const { pageDir } = rig.served;
      const task = await says(
        rig,
        ...["task", "create", pageDir, rig.place.block.id],
        ...["--title", "Check the van"],
      );
      const to = (...how: string[]) =>
        says(rig, "task", "status", pageDir, task, ...how);
      await to("running", "--text", "Ringing the garage about the van");
      await told(rig.page);
      await to("done", "--text", "The van is ours from Friday");
    },
  },
  {
    name: "two versions at once",
    from: "agent",
    async land(rig) {
      await own(rig, (block) => [{ ...block, html: block.reworded }]);
      await own(rig, (block) => [
        { ...block, html: block.html.replace(/(?<!>)<\//, " And back by Monday.</") },
      ]);
    },
  },
  {
    name: "its session ends",
    from: "agent",
    async land({ served, env }) {
      await claimPage(served.pageDir, env);
      await runLeaf(["hook", "--harness", "claude-code"], env, {
        input: JSON.stringify({
          session_id: env["CLAUDE_CODE_SESSION_ID"],
          hook_event_name: "SessionEnd",
        }),
      });
    },
  },
];
