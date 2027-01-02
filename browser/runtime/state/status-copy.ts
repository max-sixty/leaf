/* What the page's status and its explanation say about served activity, worded here from
   the `activity` reading the server sends and from the page's work lists. Nothing here
   reads or writes the document; panel/page-status.js reads what these return, the
   floating panel draws it, and `tests/runtime/status-copy.test.mjs` holds each
   sentence. A wording that dates a silence reads its age through `get` (state/clock.js,
   `ago`), so a reader follows the clock only as far as those words. */
import { capitalized, counted } from "../lib/text-format.js";
import { ago } from "./clock.js";
import { LOOPBACK } from "../base/embed-host.js";
import { eventInvalidation, type AtomRead } from "../base/state-atom.js";
import { itemNoun } from "./work-lists.js";
import { inSample } from "../base/sample-port.js";
import {
  agentText,
  leafText,
  refusedInAgent,
  waitsInAgent,
  wordsText,
} from "../base/voice.js";
import type { ServedActivity, ServedReading } from "../../types/contract.js";
import type { Immutable } from "../base/snapshot.js";
import { isUnclaimed } from "./unclaimed.js";
import type { CurrentWorkListItem, Reach } from "./semantic-application.js";
import type { Said as VoiceSaid } from "../base/voice.js";

type Activity = ServedActivity;
type Publication = ServedReading["publication"];
type Said = VoiceSaid & {
  readonly source?: Activity["detail_source"];
};
export type Words = string | Said | readonly (string | Said)[];
type WorkListItem = Immutable<CurrentWorkListItem>;
type WorkLists = { questions: readonly WorkListItem[]; tasks: readonly WorkListItem[] };
type ActivityReading = {
  activity: Activity;
  publication?: Publication | null;
  agent?: string;
};
type Status = {
  kind: string;
  tone: string;
  summary: string;
  explanation: string;
  adds: string;
  asks?: boolean;
  summaryParts?: Said[];
  explanationParts?: Said[];
  addsParts?: Said[];
  age?: string;
};

// Whether the agent is at work, as the status tells it: with an item of this page in
// hand, or, as the harness shows of its session, on anything at all. The maintainer chose
// "Working" for both, though it's not that clear on a page whose session works on
// another. A category of its own for "working, but not on this page" is worth
// considering. It can't be read off `activity` as it stands: a step with nothing in hand
// here may also be work on this page that the agent hasn't declared.
const atWork = ({ state, step }: Pick<Activity, "state" | "step">) =>
  state === "running" || step !== null;

// The icon's tone for where the agent's side stands (server/records/activity.ts):
// at work (including while held by a dialog in its own window); there with nothing
// stalled; stalled, between turns, or unclaimed with an update unanswered; and no tone
// where no session holds the page otherwise.
const toneOf = (activity: Activity) =>
  atWork(activity)
    ? "working"
    : activity.presence === "here"
      ? activity.state === "stalled" || activity.refused
        ? "away"
        : "ready"
      : activity.presence === "away" || activity.intervention === "reclaim"
        ? "away"
        : "";
// What the status reads off one page's server-owned `activity` before wording it:
//
// - `working` says the agent's turn is at work, including while held by a dialog in its
//   own window (`waits`), which only the user's answer there frees.
// - `left` says the turn's ending retired the belief (reason `stopped`), and
//   `silentSince` dates the silence by the reading's own `ts`, which the server
//   already sets to that ending.
// - `work` names the step, in Leaf's voice since the harness observed it
//   (reader-facing-words.md), which for a dialog in the agent's own window
//   says the user answers it there, since nothing on the page does.
// - `waiting` phrases updates no turn has taken in yet (server/records/activity.ts), or
//   `""` when none.
//   It gives no number, since the server counts the answers owed, and one answer can
//   serve several updates.
function activityFacts(
  get: AtomRead,
  { activity, agent }: { activity: Activity; agent: string },
) {
  const { counts } = activity;
  const waits = activity.step?.kind === "awaiting_user";
  return Object.freeze({
    tone: toneOf(activity),
    working: atWork(activity),
    waits,
    work: waits ? waitsInAgent(agent, activity.step?.call) : leafText("Working"),
    left: activity.reason === "stopped",
    silentSince: ago(get, activity.ts),
    waiting: counts.undelivered
      ? activity.presence === "away"
        ? `Answers and comments are saved and won't wake ${agent} — ask in ${agent}`
        : `Answers and comments are queued for ${agent}`
      : "",
  });
}

// ---------- the page's status ----------

// Words following the status so far: a step the transport watched after a middle dot,
// anything else as a sentence of its own. With nothing before them they stand alone.
const after = (head: string, words: string, step = false) =>
  !head
    ? words
    : step
      ? `${head} · ${words}`
      : `${head}${head.endsWith(".") ? "" : "."} ${words}`;

// The page's status for an unreachable server or a state the page cannot apply, in
// Leaf's voice like every sentence the agent didn't write (reader-facing-words.md).
// A refused key leaves the page as cut off as a dead server, but the server is up and
// only the user can end it. Opening the link in another tab sets the key this tab's
// next request carries, so its pending changes send without a reload. The link is the
// one the agent gave, since the address in this tab's bar carries no key.
const KEY_REFUSED_LINE = "Lost access — open the agent’s link in a new tab";
const BROKEN_LINE = "Latest changes not shown — reload";
// Rendered strings derive from structured parts, each said by the agent or by Leaf
// (base/voice.js), so an authored detail keeps its exact source without recovering its
// position from the combined status. The agent's status line carries its `source`;
// a task's title is the agent's too. The wordings below write Leaf's own words as
// strings, which become Leaf's parts here.
const agentLine = (text: string, source: Activity["detail_source"]) =>
  Object.freeze({ ...agentText(text), source });
const textParts = (words: Words): Said[] =>
  [words]
    .flat()
    .filter(Boolean)
    .map((part) => (typeof part === "string" ? leafText(part) : part));
const appendWords = (parts: Said[], words: string, step = false) => {
  const head = wordsText(parts);
  parts.push(leafText(after(head, words, step).slice(head.length)));
};
// Parts following the status so far, as `after` joins words, each keeping its voice.
const appendParts = (parts: Said[], more: readonly Said[]) => {
  const head = wordsText(parts);
  const joined = wordsText(more);
  const lead = after(head, joined).slice(head.length, -joined.length);
  parts.push(...(lead ? [leafText(lead)] : []), ...more);
};

// Both levels of wording follow server-owned activity. Short summaries retain the
// actionable distinction: at work, there, away, or no agent. Whether updates are
// queued or saved is the disclosure's; the row counts what waits on each side instead
// (`workListWords`). The third wording is what the sentence says that the summary does
// not, for a seat that shows both (`pageStatus`, `adds`), and the fourth whether the
// words ask the user to act (`pageStatus`, `asks`), which only a wording that asks
// sets. Only the agent's `detail` is in its voice; the rest is Leaf's.
function statusWords({
  agent,
  dated,
  detail,
  detailSource,
  invite,
  left,
  presence,
  blocked,
  nudge,
  saved,
  working,
  waits,
  work,
  refused,
  failure,
}: {
  agent: string;
  dated: string;
  detail: string;
  detailSource: Activity["detail_source"];
  invite: string;
  left: boolean;
  presence: Activity["presence"];
  blocked: boolean;
  nudge: boolean;
  saved: string;
  working: boolean;
  waits: boolean;
  work: Said;
  refused: Said | null;
  failure: string | null;
}): [Words, Words, Words, boolean?] {
  if (refused) return [refused, refused, "", true];
  if (presence === "gone") {
    if (inSample) {
      const kept = "A reload starts this sample over.";
      return ["No agent", `No agent is on this page. ${kept}`, kept];
    }
    const rest = `${saved} Ask any session to take over this page.`;
    return ["No agent", `No agent. ${rest}`, rest];
  }
  // While it works, its own sentence is the reason to look at the row, so the row keeps
  // it and the ellipsis fits it to the room the controls leave. The row carries no date:
  // the sentence comes with the agent's call or is one it wrote since, and a sentence the
  // server stops believing becomes a stall, which dates itself. The Tasks list and the
  // folded icon's tooltip say how long ago it was written. Rejected: a row dated by the
  // sentence's age, which can read "3m ago" for most of a turn while the session is
  // visibly moving.
  //
  // Until the agent writes that sentence the row says Working, Leaf's reading of the
  // harness, in Leaf's voice, and the agent's sentence takes its place: the words in
  // the agent's voice are the agent's to choose. The user asked for the row not to go
  // blank until then, and rejected Leaf's guess at the agent's words ("Got your
  // comment", "Working on it"), which puts Leaf's words in the agent's mouth.
  if (working) {
    const sentence = detail ? [agentLine(detail, detailSource)] : [];
    // A wait the user answers in the agent's window leads, ahead of the sentence it
    // interrupts, since it is the one thing on the line the user must act on.
    if (waits) {
      const said = [work, ...(detail ? [" — ", ...sentence] : [])];
      return [said, said, ""];
    }
    if (detail) return [sentence, sentence, ""];
    return [work, work, ""];
  }
  // The stock words say the agent awaits the user; they report and ask nothing. An
  // update still on its way says so on its own label and in the explanation,
  // so the line keeps the invitation (the user's choice, over a separate "listening"
  // while one is).
  if (presence === "here" && !blocked) return [invite, invite, ""];
  // What the agent had in hand ended with its turn, by an interrupt, a failed request or
  // the end of its process, as where the user's connection to the machine it ran on
  // dropped. Nothing goes on with it until the user says so, here or in the agent's
  // window. Where a request failed, the page gives what the agent's window says of it,
  // since asking again does nothing while, say, a usage limit stands. Only that window
  // says what else stopped it, where it is still open.
  if (presence === "here" && left && failure) {
    const why = `${saved} Once that’s sorted, a comment here starts ${agent} again.`;
    return [
      `Stopped — ${failure}`,
      `${dated}: ${failure}. ${why}`,
      `${dated}. ${why}`,
      true,
    ];
  }
  if (presence === "here" && left) {
    const act = `ask ${agent} to go on`;
    const why = `${saved} A comment here starts ${agent} again. Its own window may say why it stopped.`;
    return [
      `Stopped — ${act}`,
      `${dated}. ${why} ${capitalized(act)}.`,
      `${dated}. ${why}`,
      true,
    ];
  }
  // What the agent had in hand went quiet while something still takes input.
  if (presence === "here")
    return [
      dated,
      [dated, ...(detail ? [": ", agentLine(detail, detailSource)] : []), `. ${saved}`],
      [
        ...(detail ? ["Last said: ", agentLine(detail, detailSource), ". "] : []),
        saved,
      ],
    ];
  // Away means nothing can wake the agent when the user sends input
  // (server/records/activity.ts), so once an update is stranded the page asks the user
  // to prompt the agent directly in its own window rather than commenting again.
  return nudge
    ? [
        `Won't wake ${agent} — ask in ${agent}`,
        `${dated}. ${saved} They won't wake ${agent} — ask in ${agent}.`,
        `${dated}. ${saved}`,
        true,
      ]
    : [
        "Away",
        `Away. ${saved} They won't wake ${agent} — ask in ${agent}.`,
        `${saved} They won't wake ${agent} — ask in ${agent}.`,
      ];
}

// Whether the browser has no network to reach a page on another machine by.
const networkMoves = ["online", "offline"].map((type) =>
  eventInvalidation(window, type),
);
function cutOff(get: AtomRead) {
  for (const move of networkMoves) get(move);
  return navigator.onLine === false && !LOOPBACK.has(location.hostname);
}

// The page's status from the server's latest answer: `state` is the reading the page
// adopted, and `reach` how the latest read was answered (the publication's `reach`):
// with that reading, with nothing (`unreachable`, or `refused` where the server refused
// this tab's key rather than going away, or `deleted` where the page's folder is gone),
// with an error of its own (`faulted`, whose words are `fault`), or with a reading the page could not apply (`broken`). The
// answer is the status's reading before the work lists join it (`statusModel`): its
// `kind`, the dot's `tone`, the row's `summary`, the disclosure's `explanation`, what
// that explanation `adds` to the summary for a seat that shows both (the floating
// panel's menu), whether it `asks` the user to act, such as to nudge the agent, answer
// what it declared it waits for, approve in its own session, or reload, which a seat
// can draw louder than a status that only reports, and the `actionableWork` whose
// change is announced. Each wording also comes as parts, each said by the agent or by
// Leaf (`summaryParts`, `explanationParts`, `addsParts`), and `age` dates work under
// way. Each reading the user acts on differently
// has its own `kind`, since a change of kind is what the status announces
// (panel/page-status.js): a server that went away and then starts refusing this tab's key
// asks something new of the user. `sending` says that something the user did still waits
// for the log to take it, so no wording calls it saved.
export function pageStatus(
  get: AtomRead,
  state: ActivityReading | null,
  options: Reach | { reach?: never } = {},
  sending = false,
) {
  const { reach = "reached" } = options;
  if (reach === "broken")
    return {
      kind: "broken",
      tone: "blocked",
      summary: BROKEN_LINE,
      explanation: BROKEN_LINE,
      adds: "",
      asks: true,
    };
  if (reach === "refused")
    return {
      kind: "refused",
      tone: "blocked",
      summary: KEY_REFUSED_LINE,
      explanation: KEY_REFUSED_LINE,
      adds: "",
      asks: true,
    };
  // Nothing brings a deleted page back from here. Words the user hasn't sent, and those a
  // send was refused with, stand in their boxes until this tab closes.
  if (reach === "deleted") {
    const summary = "Page deleted — copy any words you want to keep";
    const adds =
      "Its folder was deleted or moved, so nothing more you do here is saved.";
    return {
      kind: "deleted",
      tone: "blocked",
      summary,
      explanation: after(summary, adds),
      adds,
      asks: true,
    };
  }
  // A server answering with an error of its own is up and failing, which nothing the
  // user does here repairs: the page asks again on its clock, and the server's words say
  // what failed.
  if (options.reach === "faulted") {
    const said = options.fault.replace(/\.$/, "");
    return {
      kind: "faulted",
      tone: "blocked",
      summary: "Hit a problem — trying again",
      explanation: `Hit a problem: ${said}. Trying again.`,
      adds: `${said}. Trying again.`,
    };
  }
  // An unreachable server is reported, and the user asked to act only where they can: the
  // page retries on its own, the words being written are kept as drafts, and a change the
  // user sends meanwhile says itself that it is waiting. Unless the browser says it has no
  // network (`cutOff`), a tab can't tell a server that stopped from a connection that
  // dropped. At another machine's address the connection is the likelier and the user's to
  // mend, so the words begin there. At this computer's own address the page may be on this
  // computer, or come through an SSH tunnel, which a laptop that slept ends while the agent
  // is fine, so the summary blames neither and the rest says what to do about each. No
  // session of the user's can bring back a hosted copy (`publication`). The icon turns red, except where the last reading had already said
  // that no session holds the page.
  if (reach !== "reached") {
    const agent = state?.agent ?? "the agent";
    // A tab that has read no state draws the page as its author wrote it, as one the
    // browser restored from its own copy does, without anything the user did there.
    const [summary, adds, asks = false] = !state
      ? [
          "Not up to date — reconnecting",
          "What Leaf saved is kept, and shows once the page is back.",
        ]
      : state.publication
        ? ["Lost the connection — reconnecting", ""]
        : cutOff(get)
          ? ["You’re offline", "This page catches up once you’re back online.", sending]
          : LOOPBACK.has(location.hostname)
            ? [
                `Page offline — ${agent} or your connection stopped`,
                `If you opened it with an ssh command, run that again. Otherwise ask ${agent} to bring it back, and if ${agent} has quit, start it first.`,
                true,
              ]
            : [
                "Page offline — check your connection",
                `No answer from ${location.hostname}. If this computer is on its network or VPN, ask ${agent} to bring the page back.`,
                true,
              ];
    return {
      kind: "unreachable",
      tone: isUnclaimed(state) ? "" : "blocked",
      summary,
      explanation: adds ? after(summary, adds) : summary,
      adds,
      asks,
    };
  }
  if (!state) throw new Error("A reached page status needs its accepted reading");
  const { activity, publication = null, agent = "the agent" } = state;
  const facts = activityFacts(get, { activity, agent });
  // A host that answers every comment itself, as Leaf's website does (`worker/server`),
  // listens whenever its agent isn't working: no session holds a copy until its first
  // comment, and one that has gone quiet since starts again at the next. Its work
  // reads as on any page.
  const onCall = Boolean(publication) && !facts.working;
  const presence = onCall ? "here" : activity.presence;
  const stalled = !onCall && activity.state === "stalled";
  const unclaimedWaiting = presence === "gone" && activity.intervention === "reclaim";
  const kind = statusKind(presence, facts.working, stalled);
  // The line of work a quiet copy's last session left no longer stands.
  const doing = onCall ? null : activity.doing;
  const detail = onCall ? "" : (doing?.text ?? activity.detail);
  // What the user's words do meanwhile. The log takes them with nobody on the other
  // end; the only thing attendance changes is when they are read.
  const saved = `Answers and comments are ${sending ? "still being sent" : "saved"}.`;
  // The name says who went quiet: without it, readers took their comment to be unseen.
  const quiet = facts.silentSince
    ? `${capitalized(agent)} went quiet ${facts.silentSince}`
    : `Not heard from ${agent} yet`;
  const ended = `Stopped${facts.silentSince ? " " + facts.silentSince : ""}`;
  const since =
    doing?.since ??
    (activity.detail || !activity.step ? activity.ts : activity.step.since);
  const age = facts.working && since ? ago(get, since) : "";
  const [summaryWords, explanationWords, beyond, asked = false] = statusWords({
    agent,
    dated: facts.left ? ended : quiet,
    detail,
    detailSource: doing ? null : activity.detail_source,
    // While nobody works, the line says the agent awaits the user, as it did until 26
    // October 2026: the user chose it on 16 November 2026 over "Ready" alone and over
    // "Ready — select text to comment", which named one route to a comment of several,
    // on every page. How to comment is the field's end's to say (Comment and c).
    invite: `${capitalized(agent)} awaits`,
    left: facts.left,
    presence,
    blocked: stalled,
    nudge: activity.intervention === "nudge",
    saved,
    working: facts.working,
    waits: facts.waits,
    work: facts.work,
    refused: activity.refused ? refusedInAgent(agent, activity.refused) : null,
    failure: activity.failure?.replace(/\.$/, "") ?? null,
  });
  const summaryParts = textParts(summaryWords);
  const explanationParts = textParts(explanationWords);
  if (age) explanationParts.push(leafText(` (${age})`));
  const addsParts = textParts(beyond);
  const append = (words: string, step = false) => {
    appendWords(explanationParts, words, step);
    appendWords(addsParts, words, step);
  };
  // What a transport can watch for itself, when the sentence beside it was written by
  // the agent: two facts about one turn, so the row keeps the one meant for the user
  // and the disclosure holds the step proving the session is still moving.
  if (activity.step?.kind === "background") append("in the background", true);
  if (facts.waiting && ["working", "ready"].includes(kind)) append(`${facts.waiting}.`);
  const actionableWork = facts.waits ? "awaiting_user" : null;
  // An approval or a question the agent's own window holds is answered there, which
  // the work's words say (`activityFacts`), and the page is the one place the user may
  // be looking instead, so the status asks.
  const waitsThere = Boolean(actionableWork) && facts.working;
  return {
    kind,
    tone: onCall ? "ready" : facts.tone,
    summary: wordsText(summaryParts),
    summaryParts,
    explanation: wordsText(explanationParts),
    explanationParts,
    adds: wordsText(addsParts),
    addsParts,
    age,
    asks: asked || waitsThere || unclaimedWaiting,
    actionableWork,
  };
}

// The page's two work lists (server/records/activity.ts, `workLists`), as the status's
// explanation names them: each side's kinds and the title of each open task the agent
// opened itself. The floating panel counts what waits on the user on its leaf. What a
// widget registered is counted as what is left to answer, whichever widget
// asks it.
// A question asked in a message is counted with them, so kinds that share words share
// one count.
const TO_ANSWER = Object.freeze(["to answer", "to answer"] as const);
const TASK = Object.freeze(["task", "tasks"] as const);
const WORK_LIST_WORDS = Object.freeze({
  question: TO_ANSWER,
  resend: ["to send again", "to send again"],
  answer: ["answer", "answers"],
  reply: ["reply", "replies"],
  task: TASK,
} as const);
function workListKinds(items: readonly WorkListItem[]) {
  const byWords: Map<readonly [string, string], { count: number; titles: Said[] }> =
    new Map();
  for (const item of items) {
    const nouns = WORK_LIST_WORDS[itemNoun(item)];
    let group = byWords.get(nouns);
    if (!group) {
      group = { count: 0, titles: [] };
      byWords.set(nouns, group);
    }
    group.count++;
    const title = nouns === TASK ? item.record.prompt.text : null;
    if (title !== null) {
      if (group.titles.length) group.titles.push(leafText(" · "));
      group.titles.push(agentText(title));
    }
  }
  return [...byWords].map(([nouns, { count: size, titles }]) => {
    const count = counted(size, nouns[0], nouns[1]);
    if (nouns !== TASK) return [leafText(count)];
    // A task the agent opened itself outlasts the turns and the thread that opened it
    // (server/records/tasks.ts), so each open one is named, including one on
    // a thread the user has resolved.
    return [leafText(`${count} (`), ...titles, leafText(")")];
  });
}
// What the work lists say of whom the page waits on.
function workListWords({ questions, tasks }: WorkLists, agent: string) {
  const named = (items: readonly WorkListItem[], whom: string) =>
    items.length
      ? [
          leafText(`Waiting on ${whom}: `),
          ...workListKinds(items).flatMap((kind, index) => [
            ...(index ? [leafText(", ")] : []),
            ...kind,
          ]),
          leafText("."),
        ]
      : [];
  const userWords = named(questions, "me");
  const agentWords = named(tasks, agent);
  return Object.freeze([
    ...userWords,
    ...(userWords.length && agentWords.length ? [leafText(" ")] : []),
    ...agentWords,
  ]);
}
const WITHOUT_WORK_LISTS = new Set([
  "broken",
  "refused",
  "deleted",
  "faulted",
  "unreachable",
]);

// Each reading of a reached page the user acts on differently, by a name of its own,
// since a change of name is what the status announces (panel/page-status.js): the agent at
// work, there and ready, there with its work stalled, away, or holding the page no longer.
const statusKind = (
  presence: Activity["presence"],
  working: boolean,
  blocked: boolean,
) =>
  presence === "gone"
    ? "unclaimed"
    : working
      ? "working"
      : presence === "here"
        ? blocked
          ? "stalled"
          : "ready"
        : "away";

// What the chrome shows for a status (`pageStatus`, or a reading of startup's own),
// beside the page's work lists (`workListsAtom`) and the `agent` they wait on: the
// icon's `tone`, the row's `summary`, the `explanation` and what it `adds` to the
// summary, and whether the status `asks` the user to act, which the panel then shows
// wherever they are (panel/field.ts, `unsaidStatus`). The explanation names each open
// task the agent opened itself, so it is joined only when a seat reads it: most reads of
// a status ask only its tone or summary.
export function statusModel(status: Status, lists: WorkLists, agent: string) {
  const { kind, tone, summary, adds, age = "", asks = false } = status;
  let explained: readonly Said[] | null = null;
  const explain = () => {
    if (explained) return explained;
    const parts = [...(status.explanationParts ?? textParts(status.explanation))];
    const counted = WITHOUT_WORK_LISTS.has(kind) ? [] : workListWords(lists, agent);
    if (counted.length) appendParts(parts, counted);
    return (explained = Object.freeze(parts));
  };
  return Object.freeze({
    tone,
    summary,
    summaryParts: status.summaryParts ?? textParts(summary),
    get explanationParts() {
      return explain();
    },
    addsParts: [...(status.addsParts ?? textParts(adds))],
    asks,
    adds,
    age,
  });
}
