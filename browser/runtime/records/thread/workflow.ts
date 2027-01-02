/* Canonical browser reading of where work stands, in words.

   The server says where every question, task and update's delivery (its
   workflow) stands, in one vocabulary (server/records/work-status.ts): whose turn it is
   (`next_actor`), `state` (waiting, running, stalled, later, on_hold, ended), the
   `reason` a state leaves out, and on an update whether a turn has taken it in
   (`delivered`). It names the record that speaks for each thread (`leading`), the
   workflow each update's record stands by (`workflow`), which thread each workflow
   stands in (`thread`) and the workflows strongest first (`workflows`). The
   application publisher adds the unresolved local send after the served ones (`local`);
   only a thread the user opened takes its leading record from it. Every message,
   compact thread row and margin entry reads these values; none decides again whose turn
   a thread is, whether work moves, or which workflow is stronger. `strongestWorkflow`
   only places this tab's own sends against the served order. A workflow's word is
   `workflowWord`, its last step's line `workflowStep`, and its face on a control
   `progressFace`, on every surface; a thread's word is `threadWord`'s (Resolved once
   settled, else `threadLeading`'s), which Threads states as its status and the margin
   and Page Map as its line (`features/margin-model.js`, `threadMarks`). Each word is
   said by the agent or by Leaf (base/voice.js), and each word function takes `agent`,
   what the page calls its agent (`semantic-state.agentAtom`), from its
   application-facing caller, so this model stays free of application state. */
import {
  ageSince,
  agentText,
  leafText,
  type Said,
  refusedInAgent,
  waitsInAgent,
  type Words,
} from "../../base/voice.js";
import type { ServedRecordState } from "../../../types/contract.js";
import type { Workflow } from "../../../types/domain.js";
import type { Immutable } from "../../base/snapshot.js";
import { capitalized } from "../../lib/text-format.js";
import type { readThreadRecords } from "../../state/thread/model.js";

export type ThreadRecord = Immutable<ReturnType<typeof readThreadRecords>[number]>;
const widgetWorkflow = (
  workflow: Workflow,
): workflow is Extract<Workflow, { subject: { kind: "widget" } }> =>
  workflow.subject.kind === "widget";

// Each standing's word, said by whoever says it (reader-facing-words.md;
// base/voice.js). Leaf speaks in the agent's voice where what the agent would say is
// reliable: it started the update, or a progress message of its own stands after it,
// such as the one a line fork posts (On it), or it answered. Everything else is
// what Leaf observed of the update's way to the agent, through the harness or the
// clock, so Leaf says it in its own voice: the update waiting for the agent whether or
// not the server has logged it yet, a turn taking it in, and every reason it is
// blocked. The user chose this over words in the agent's voice such as "Got it", which
// put Leaf's inference in the agent's mouth; they chose Leaf's "Queued for Claude"
// over the agent's "Not seen yet", and gave a line fork's progress message the
// agent's On it.
// On leaf.page a write to a page whose agent isn't running waits seconds while its
// container starts, a wait only that first write pays, so a send that launches it says
// so until the server has it. The user asked for these words.
// An update a harness queue holds for the agent's next turn reads Queued like any other
// no turn has taken in: "Up next" would word a difference between two queues that asks
// nothing different of the user.
// Quiet names the agent: “Gone quiet” left readers guessing who or what had.
const REASON_WORDS: Record<
  Exclude<NonNullable<Workflow["reason"]>, "awaiting_user">,
  (agent: string) => string
> = Object.freeze({
  refused: (agent) => refusedInAgent(agent).text,
  stopped: () => "Stopped",
  quiet: (agent) => `${capitalized(agent)} went quiet`,
  undelivered: (agent) => `Still queued for ${agent}`,
  delivery_failed: () => NOT_ANSWERED.text,
});

// A failed response's word, on its workflow and on the failure reply that reports it.
export const NOT_ANSWERED = leafText("Not answered");
// What the user did that can't get through, on a message of theirs and in the panel.
export const WAITING_TO_SEND = leafText("Waiting to send");
const UNCLAIMED = leafText("No agent");
// A thread settled, wherever its state is said.
export const RESOLVED = leafText("Resolved");

// What an update no turn has taken in waits for (`waits_on`), which its message says under
// its words, beside whatever its receipt reads. On it, from a line fork's progress
// message, comes before the agent has seen the message, so this says that it hasn't. The
// call comes first, as what tells the user how long the wait may be.
export const waitWords = ({ waits_on }: Workflow, agent: string) =>
  waits_on &&
  (waits_on.call === null
    ? busyWords(agent)
    : leafText(`“${waits_on.call}” is running. ${agent} hasn’t seen this yet.`));
export const busyWords = (agent: string) =>
  leafText(`${agent} is busy and hasn’t seen this yet.`);

// Under that line, the press that ends the turn a message waits for and what it does, and
// what stands there where it couldn't. `INTERRUPTING` is the line while it is under way.
export const interruptWords = (agent: string) => ({
  press: `Interrupt ${agent}`,
  does: leafText(
    `${agent} stops what it’s doing and reads this. A running command goes on.`,
  ),
  failed: leafText(`${agent} couldn’t be interrupted.`),
});
export const INTERRUPTING = leafText("Interrupting…");

// A workflow's word, or null where it says none. An update still waiting past the
// pickup grace (`activity.PICKUP_GRACE`) says so, one held by a dialog the user answers
// in the agent's own window says so, whether the agent has started it or not, one a
// harness gave up on says it wasn't answered, an unpicked update on an unclaimed local page
// says the page has no agent, and one on an away local page says it is saved and to ask
// in the agent. A send the server hasn't taken says so while it can't get through.
export const workflowWord = (workflow: Workflow | null | undefined, agent: string) => {
  if (!workflow) return null;
  if (workflow.unsent) return WAITING_TO_SEND;
  const { state, reason } = workflow;
  if (reason === "awaiting_user") return waitsInAgent(agent);
  const waitingWord = workflow.unclaimed
    ? UNCLAIMED
    : workflow.away
      ? leafText(`Saved — ask in ${agent}`)
      : null;
  if (state === "stalled")
    return reason === "undelivered"
      ? (waitingWord ?? leafText(REASON_WORDS.undelivered(agent)))
      : leafText(REASON_WORDS[reason ?? "quiet"](agent));
  if (state === "running") return agentText("On it");
  if (reason === "delivery_failed") return NOT_ANSWERED;
  if (reason === "refused") return refusedInAgent(agent);
  return workflow.delivered
    ? leafText("Delivered")
    : workflow.launching
      ? leafText("Starting the agent")
      : (waitingWord ?? leafText(`Queued for ${agent}`));
};

// When the agent last said it is at work on what its word reads On it for: the start or
// progress message a running workflow's served `ts` dates it by
// (server/records/activity.ts, `resolveWorkflowStatuses`), and a running task's start. That word
// stands until the agent says otherwise (server/records/activity.ts, `startHolds`), so
// every seat that says On it gives this age beside it, and a forgotten item reads as
// old as it is: where the word stands alone, after it (`datedWords`: a thread's margin
// line, the panel field's hint, a preview's reading line), and in a list row (Tasks,
// Threads) at the row's end, as its other ages stand. An open thread dates the agent's
// line for the item instead, so the On it on a message there carries none
// (`thread-card.js`, the working message). Null where the word isn't On it.
export const workflowSince = (workflow: Workflow | null | undefined) =>
  workflow &&
  !workflow.local &&
  workflow.state === "running" &&
  workflow.reason === null
    ? workflow.ts
    : null;
export const ownTaskSince = (task: {
  readonly state: ServedRecordState;
  readonly reason: Workflow["reason"];
  readonly start?: { readonly ts: string } | null;
}) =>
  task.state === "running" && task.reason === null ? (task.start?.ts ?? null) : null;

// A word, and where it is the agent's On it, the age `since` dates it by.
export const datedWords = (word: Said, since: string | null): Words =>
  since ? [word, ageSince(since)] : word;

// Whether the agent has a record or a workflow in hand: at work on it (including while
// held by a dialog in its own window, which the user's answer there frees).
export const inHand = ({ state }: { readonly state: ServedRecordState }) =>
  state === "running";
const atWork = (work: Parameters<typeof inHand>[0] & { readonly reason: unknown }) =>
  inHand(work) && work.reason === null;

// The face a control paints for the agent's progress on a workflow: taken in by a
// turn, or at work. A workflow with a reason (terminal wait, handed back) paints no
// progress face so its own word leads. Its word stays the workflow's own (`workflowWord`).
export const progressFace = (workflow: Workflow | null | undefined) =>
  !workflow || workflow.reason !== null
    ? null
    : workflow.state === "running"
      ? "working"
      : workflow.state === "waiting" && workflow.delivered
        ? "delivered"
        : null;

export const isWorkflowProgress = (workflow: Workflow | null | undefined) =>
  progressFace(workflow) !== null;

// What the agent's last step on a workflow says while it is at work on it: the status
// line of the start or progress message that holds it (`detail`), which the page's
// status says of the newest it holds. Before it says one, and once the work stalls,
// none.
export const workflowStep = (workflow: Workflow | null | undefined) =>
  progressFace(workflow) === "working" && workflow?.detail
    ? agentText(workflow.detail)
    : null;

export const isPageWidgetWorkflow = (workflow: Workflow, revision: number | null) =>
  widgetWorkflow(workflow) &&
  workflow.thread === null &&
  workflow.revision <= Number(revision);

// The strongest workflow: served workflows stay in the server's strongest-first order,
// and a send this tab has not delivered (`local`) ranks below every served workflow. One
// that can't get through to the server (`unsent`) ranks first, since only this tab
// holds it, as with a rewrite of a message the agent already has.
export const strongestWorkflow = (workflows: readonly Workflow[]) =>
  workflows.find((workflow) => workflow.unsent) ??
  workflows.find((workflow) => !workflow.local) ??
  workflows[0] ??
  null;

// An open task's word, wherever it stands, in the agent's voice since it opened the
// task: On it while a start runs on it, else what it means for the user's request,
// which the user chose over "Task open": Waiting on what the agent named its work
// waiting on (`detail`), or On hold when none was named, Later when deferred, or Still
// to do. One whose start stopped, went quiet, or waits on a dialog in the agent's
// window says so in Leaf's voice, as an update's does.
export const ownTaskWord = (
  task: {
    readonly state: ServedRecordState;
    readonly reason: Workflow["reason"];
    readonly detail?: string | null;
  },
  agent: string,
) =>
  task.reason === "awaiting_user"
    ? waitsInAgent(agent)
    : task.reason !== null
      ? leafText(REASON_WORDS[task.reason](agent))
      : task.state === "stalled"
        ? leafText(REASON_WORDS.quiet(agent))
        : agentText(
            task.state === "running"
              ? "On it"
              : task.state === "on_hold"
                ? task.detail
                  ? `Waiting on ${task.detail}`
                  : "On hold"
                : task.state === "later"
                  ? "Later"
                  : "Still to do",
          );

// Whose turn a thread is while it isn't resolved: the user's where the record that
// speaks for it (`leading`) waits on them, else the agent's, with the record, whose
// `state` says how the work stands. `threadLeading` gives it its words.
export function threadTurn(thread: ThreadRecord) {
  const record = thread.resolved ? null : thread.leading;
  if (!record) return null;
  const turn = record.next_actor === "user" ? ("user" as const) : ("agent" as const);
  return { turn, record };
}

// Whether the agent is at work in the thread, with no dialog in its window holding it. It
// reads the thread's workflows and the agent's own tasks rather than whose turn the
// thread is, since the agent can work on one message while a question beside it waits on
// the user.
export const threadAtWork = ({ resolved, workflows, tasks }: ThreadRecord) =>
  !resolved &&
  (workflows.some(atWork) || tasks.some((task) => "start" in task && atWork(task)));

// Whose turn a thread is while it isn't resolved (`threadTurn`), where it stands and
// its `word`. `workflow` is the one an update's record stands by.
export function threadLeading(thread: ThreadRecord, agent: string) {
  const reading = threadTurn(thread);
  if (!reading) return null;
  const { turn, record } = reading;
  // Only a task stands by a workflow, which an update's task names.
  const workflow =
    "workflow" in record
      ? (thread.workflows.find((candidate) => candidate.id === record.workflow) ?? null)
      : null;
  // The agent hands the turn over with a question, its own act; an update that never
  // reached it is Leaf's to hand back, asking the user to send it again.
  if (turn === "user")
    return Object.freeze({
      turn: "user" as const,
      state: record.state,
      word:
        record.source.kind === "update"
          ? leafText("Send it again")
          : agentText("Your turn"),
      workflow,
      since: null,
    });
  return Object.freeze({
    turn: "agent" as const,
    state: record.state,
    // A task the agent opened itself on the thread holds it after the update it
    // answered has settled: the agent's own commitment, in its voice.
    word:
      record.source.kind === "task"
        ? ownTaskWord(record, agent)
        : (workflowWord(workflow, agent) ??
          leafText(record.state === "stalled" ? "Uncertain" : "Waiting")),
    since:
      record.source.kind === "task" ? ownTaskSince(record) : workflowSince(workflow),
    workflow,
  });
}

// The thread's own word, said by whoever says it: Resolved once settled, else its
// leading word (`threadLeading`), or null.
export const threadWord = (thread: ThreadRecord, agent: string) =>
  thread.resolved ? RESOLVED : (threadLeading(thread, agent)?.word ?? null);

// The thread's word as a line says it, with the age an On it carries (`datedWords`).
export function threadWords(thread: ThreadRecord, agent: string): Words | null {
  if (thread.resolved) return RESOLVED;
  const leading = threadLeading(thread, agent);
  return leading ? datedWords(leading.word, leading.since) : null;
}
