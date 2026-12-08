/* A message as every surface draws it, and the messages agents write in HTML.

   Every surface uses the same message, header and body vocabulary, which the view of a
   thread's messages draws (transcript.js) from a row each drawing of a message reads
   here (`MessageHandle.present`). Generated metadata, prose, workflow and reaction
   placement have one owner. Each message projects pasted attachments separately from
   its words using the draft's media reading, so a retained text viewport never clips an
   attachment. Each message keeps its header and body together, sharing delivery,
   unread and fold state. Its header declares its stationary text-reflow boundary. An
   agent's message holding HTML is one validated authored fragment, its words
   included, prepared again for each edit of it. A new message cues its own words once
   on first presentation, in every surface: one the user just sent, and any turn,
   whoever wrote it, joining a thread view that was already presented. Opening a view
   cues nothing it already holds, and admission and later descriptor paints never replay
   the cue. The fragment is captured inertly before its first upgrade; presentation
   waits for preparation before capturing typed authored state. */
import type { Html } from "/vendor/effect-ui.js";
import { leadChildren, setRenderedChildren } from "../../dom/dom-children.js";
import {
  loadMarkdown,
  markdownReady,
  renderAuthoredMarkdown,
  renderMarkdown,
  renderedWords,
} from "../../lib/markdown.js";
import { pageLinks } from "../page-markdown.js";
import { PENDING_TASK, type PendingTaskEvent } from "../../lib/pending-task.js";
import { reportPageError } from "../../transport/layer-client.js";
import {
  deleted,
  editable,
  isReaction,
  messageKey,
  turns,
} from "../../state/thread/model.js";
import { counted, excerptWords, labelWords } from "../../lib/words.js";
import {
  MessageEditor,
  holdsMessageEdit,
  keptRewrite,
  noRewrite,
  releaseMessageEdit,
  watchRewrite,
} from "./message-edit.js";
import { declarationFor } from "../../state/registry.js";
import {
  isCanonicalMediaUrl,
  readAttachedMedia,
  scopedMediaUrl,
  writeAttachedMedia,
} from "../media.js";
import { stageAuthoredStates } from "../projection/authored.js";
import { stageWidgetDescriptors } from "../widget-descriptors.js";
import {
  strongestWorkflow,
  threadAttention,
  threadWord,
  workflowTitle,
  workflowWord,
} from "./workflow.js";
import {
  agentSays,
  leafSays,
  runOf,
  voicedNodes,
  wordsText,
} from "../../base/voice.js";
import {
  indexSourceById,
  mountTree,
  walkSource,
  type SourceNode,
} from "../../readings/authored-tree.js";
import { dressCode } from "../../readings/code-dressing.js";
import { markdownBody } from "../leaf-root.js";
import {
  dropSourceIndex,
  scopeKeyOf,
  setSourceIndex,
  type OutputScope,
} from "../../state/widget-output.js";
import { disposeKeptScope } from "../../state/tab-store.js";
import { agoAt, clockNow } from "../../state/presence.js";
import { elementById, says } from "../../readings/passages.js";
import { designName } from "../../base/design-readings.js";
import {
  LABEL_WORDS,
  registeredTag,
  sectionLabelWith,
} from "../../readings/addressable-names.js";
import { addressableWord, tagWord } from "../../lib/element-word.js";
import { datumLabel, visualPartLabel } from "../../readings/anchor-resolution.js";
import { loadWidgetDependencies, warmWidgetModules } from "../widget-loader.js";
import { loadDraft } from "../drafts.js";
import { putAwayDraftsAtom } from "../draft-editors.js";
import { draftedThreads, threadStateAtom } from "./state.js";
import { showsContents } from "../../dom/geometry.js";
import { playMotion } from "../../dom/motion.js";
import { motionTime } from "../../lib/motion-timing.js";
import { dropMessageElement, keepMessageElement, messageHolding } from "./selectors.js";
import {
  agentAtom,
  documentChangesAtom,
  pageClaimedAtom,
} from "../../state/semantic-state.js";
import { readAtom, type AtomRead } from "../../base/state-atom.js";
import type { ReactionCommands } from "./reaction-strips.js";
import type { Immutable } from "../../base/snapshot.js";
import type { ThreadRecord } from "./workflow.js";
import type { Draw, Preview } from "../../base/preview-declaration.js";
import type { ListedDraft } from "../drafts.js";
import type { Said, Words } from "../../base/voice.js";
import type { Anchor, Thread, Workflow } from "../../../types/domain.js";
import type { createReadTracking } from "./read.js";
import type { WireInput } from "../composition-input.js";
import type { createThreadActions } from "./actions.js";
import type { threadRewrites } from "./message-edit.js";
import type { readThreadRecords } from "../../state/thread/model.js";

// A message's words, drawn into `element`, the box the view draws them in, and
// reconciled as a revision reconciles authored markup (dom/dom-children.js,
// `setRenderedChildren`): an edit keeps every node it leaves alone and rewrites a changed
// paragraph's words in place, so the browser's scroll anchoring still holds the
// paragraph a reader is in when an edit grows one above it. Setting `innerHTML` replaced
// every one, and neither engine anchors again on a node that replaces its anchor. An
// edit rewriting nearly every paragraph of a long message is drawn whole again
// (`bounded`), as `innerHTML` drew it, rather than diffed at the square of its length.
// Then its code is dressed, as the page's is (readings/code-dressing.js).
export function drawWords(element: Element, markup: string) {
  const parsed = document.createElement("template");
  parsed.innerHTML = markup;
  setRenderedChildren(element, parsed.content.childNodes, { bounded: true });
  void dressCode(element);
}

export const loadMessageMarkdown = () =>
  loadMarkdown((error) => reportPageError(error, `markdown renderer failed to load`));

type MessageReading = ReturnType<typeof messageReading>;
type MessageRecord = Immutable<
  ReturnType<typeof readThreadRecords>[number]["msgs"][number]
>;
type ProseReading = {
  id: string | undefined;
  edited: string | null;
  text: string;
  markdown: boolean;
  html: string;
  mediaHtml: string;
  plainText: string;
};

// Prose parsing is shared across descriptor passes and surfaces. Its value changes
// with admission, edits, or the lazy Markdown renderer becoming ready;
// clock and receipt paint reuse the same HTML without retaining generated DOM.
const renderedProse = new Map<string | undefined, ProseReading>();
function proseReading(message: Parameters<typeof messageText>[0]): ProseReading {
  const key = message.attempt ?? message.id;
  const edited = message.edited?.id ?? null;
  const text = message.text ?? "";
  const markdown = markdownReady();
  let reading = renderedProse.get(key);
  if (
    !reading ||
    reading.id !== message.id ||
    reading.edited !== edited ||
    reading.text !== text ||
    reading.markdown !== markdown
  ) {
    const pasted = readAttachedMedia(text);
    const html = renderMarkdown(pasted.text, pageLinks);
    const mediaHtml = renderMarkdown(writeAttachedMedia("", pasted.paths), pageLinks);
    reading = Object.freeze({
      id: message.id,
      edited,
      text,
      markdown,
      html,
      mediaHtml,
      // An image counts as the thread names it, its alt text (`renderedWords`).
      plainText: renderedWords(html + mediaHtml, true),
    });
    renderedProse.set(key, reading);
  }
  return reading;
}

// Authored messages hold the complete captured reading of their words.
// Other messages and summaries still need their prose rendered here.
// What a deleted message reads in its place, in Leaf's voice, as what the user did.
export const DELETED = leafSays("Deleted");

export function messageText(message: {
  readonly id?: string;
  readonly attempt?: string;
  readonly text?: string | undefined;
  readonly emoji?: string;
  readonly suggestion?: boolean;
  readonly body?: { readonly kind: string; readonly text: string };
  readonly edited?: { readonly id?: string } | null | undefined;
}): string {
  if (message.body?.kind === "authored") return message.body.text;
  if (message.emoji) return message.emoji;
  return message.suggestion ? (message.text ?? "") : proseReading(message).plainText;
}

// A whole message in words, on one line, as a thread holds it: what it renders, its
// widgets' words and its images' alt text included (`messageText`), else Drawing for
// one drawn without words, or Deleted message.
export const messageWords = (
  message: Parameters<typeof messageText>[0] & {
    readonly drawing?: unknown;
    readonly withdrawn?: unknown;
  },
) =>
  labelWords(messageText(message)) ||
  (message.drawing ? "Drawing" : deleted(message) ? "Deleted message" : "");

// A thread's name in words, as search, accessible names and prose read it: its title,
// else its opening message's words (`messageWords`). A surface clips it to its own
// room, and one that draws the name draws `threadHeadingNodes`.
export const threadName = (thread: {
  readonly title: string | null;
  readonly root: Parameters<typeof messageWords>[0];
}) => thread.title ?? messageWords(thread.root);

// Whether a title is on its way to an untitled thread. Leaf asks the claimant's
// harness for one as the user's words are admitted, and the agent's reply names the
// thread (thread_titles.py), so one comes while a session holds the page's claim and
// the agent owes the thread work. A turn that ended, stalled or was never picked up
// sends none. On a page nobody has claimed only an agent's reply names the thread, and
// the page can't tell whether an agent hears it, so the thread goes by its opening
// words, and the head line over its view reads Untitled (`viewHeadingNodes`).
const titlePending = (
  get: AtomRead,
  thread: Parameters<typeof threadName>[0] & {
    readonly attention?: {
      readonly next_actor: string | null;
      readonly state: string;
      readonly source: { readonly kind: string };
    } | null;
  },
) =>
  thread.title == null &&
  thread.attention?.next_actor === "agent" &&
  thread.attention.source.kind === "update" &&
  thread.attention.state !== "stalled" &&
  get(pageClaimedAtom);

// A thread's name wherever a surface draws it, as Threads, Page Map, On cards and the
// head line over the thread's view (`viewHeadingNodes`) do: while a title is on its way,
// a placeholder in the face of a step under way (`.lf-thread-working-words`) rather than
// opening words that would read as its title.
// The opening words stay in its accessible name, after the placeholder, so a screen
// reader still tells two pending threads apart.
/** What the heading says, which reads the page's claim, for a view that draws it later:
 *  its owner reads it through `get` as it reads the rest of what the view draws, and the
 *  view draws it with its builder `h` (`threadHeadingNodes`, `viewHeadingNodes`). */
export const threadHeadingWords = (
  get: AtomRead,
  thread: Parameters<typeof titlePending>[1],
) => ({
  pending: titlePending(get, thread),
  name: threadName(thread),
  titled: thread.title != null,
});

/** The heading `words` says, drawn by an Effect UI view with its builder `h`. */
export const threadHeadingNodes = <Msg>(
  h: Html.H<Msg>,
  { pending, name }: ReturnType<typeof threadHeadingWords>,
) =>
  pending
    ? [
        h.span.class("lf-thread-name-pending").children("Generating thread name…"),
        h.span.class("lf-quiet").children(` ${name}`),
      ]
    : [name];

// What the head line over a thread's view reads where no title is on its way, in
// Leaf's voice, as Deleted is.
const UNTITLED = leafSays("Untitled");

// The heading on the head line over a view of the thread, the floating panel's or a
// margin card's: its heading (`threadHeadingNodes`) where it has a title or one is on
// its way, and otherwise Untitled. Its name is then its opening words, which its first
// message reads just below; the user ruled out both those words and an empty line
// there.
export const viewHeadingNodes = <Msg>(
  h: Html.H<Msg>,
  words: ReturnType<typeof threadHeadingWords>,
) =>
  words.titled || words.pending
    ? threadHeadingNodes(h, words)
    : [h.span.class("lf-thread-name-untitled").children(voicedNodes(h, UNTITLED))];

// A message's opening line, as a preview reads it: its first line of words, else
// Drawing for one drawn without words.
const openingLine = (
  message: Parameters<typeof messageText>[0] & { readonly drawing?: unknown },
) =>
  messageText(message).split("\n").map(labelWords).find(Boolean) ??
  (message.drawing ? "Drawing" : "");

// Who a message's head names: the agent by its name, the user as Me.
const authorName = (message: {
  readonly author: string;
  readonly agent?: string | null;
}) => (message.author === "agent" ? message.agent : "Me");

// The characters of a thread's name or a message's opening line a preview keeps,
// which wrap within its width.
export const PREVIEWED_LINE = 120;
// The characters of a thread's name a preview listing several threads keeps of each,
// and a thread card's own name keeps.
export const LISTED_NAME = 60;
// Where a thread stands, as its preview says it (`threadPreview`): its word
// (`threadWord`) and the agent's line on the work in hand, what it holds unread,
// whether it holds a draft the user put away, and how many messages it holds, each
// said by whoever says it, less the part `said`, which what it describes already says.
function threadStands(thread: ThreadRecord, said: Words | null, hasDraft: boolean) {
  const agent = readAtom(agentAtom);
  const attention = threadAttention(thread, agent);
  const word = threadWord(thread, agent);
  const detail = attention?.turn === "agent" ? attention.workflow?.detail : null;
  const unread = thread.unread.length;
  const saidParts = new Set(said ? runOf(said).map(wordsText) : []);
  return {
    turn: attention?.turn === "user" ? "user" : null,
    words: [
      ...(word ? [word] : []),
      ...(detail ? [agentSays(labelWords(detail))] : []),
      ...(unread ? [leafSays(`${unread} unread`)] : []),
      ...(hasDraft ? [leafSays("Draft")] : []),
      leafSays(counted(turns(thread).length, "message")),
    ]
      .filter((part) => !saidParts.has(wordsText(part)))
      .flatMap((part, at) => (at ? [" · ", part] : [part])),
  };
}

/** What pointing at threads reads (annotations/preview.js), on a passage mark and on a margin entry
 * alike, from the reading every surface paints a thread from, as a name and lines of
 * detail. One thread is named as every surface names it (`threadName`), and its lines
 * say who wrote its last message and when, that message's opening line, and where the
 * thread stands: "Your turn · 1 unread · 5 messages". An untitled thread's name is its
 * opening words, so a thread whose last message is its first says them once. A target
 * holding several threads is named by their count, as the card a press opens lists
 * them, and lists each, its name and where it stands, which the preview owner fits to
 * the room its face stands in (annotations/preview-placement.js, `fit`), saying how many more past those:
 * a press still reaches them, as the card it opens steps through every thread, and on
 * a window too narrow for the card, the thread it opens in the panel goes back to the
 * panel's list of them, where each row previews its thread. A line in the user's turn
 * wears the turn's mark (`data-lf-turn`). Where the preview describes something that already says one
 * thread's word, as a margin entry's name does to the keyboard, `said` is that word,
 * which its line leaves out, so a screen reader hears it once. */
export function threadPreview(
  threads: readonly ThreadRecord[],
  said: Words | null = null,
): Preview | null {
  const [only] = threads;
  if (!only) return null;
  const drafts = readAtom(putAwayDraftsAtom);
  const drafted = drafts.length
    ? draftedThreads(drafts, readAtom(threadStateAtom))
    : null;
  const standing =
    ({ turn, words }: ReturnType<typeof threadStands>, lead: string = ""): Draw =>
    (h) =>
      h.span
        .attr("data-lf-turn", turn ?? undefined)
        .children(lead, voicedNodes(h, words));
  if (threads.length === 1) {
    const last = turns(only).at(-1) ?? only.root;
    const opening = last.id === only.root.id && only.title == null;
    return {
      name: excerptWords(threadName(only), PREVIEWED_LINE),
      detail: [
        `${authorName(last)} · ${agoAt(last.ts, clockNow())}`,
        !opening &&
          (deleted(last) ? DELETED : excerptWords(openingLine(last), PREVIEWED_LINE)),
        standing(threadStands(only, said, Boolean(drafted?.has(only.id)))),
      ],
    };
  }
  return {
    name: counted(threads.length, "thread"),
    list: {
      items: threads.map((thread) =>
        standing(
          threadStands(thread, null, Boolean(drafted?.has(thread.id))),
          `${excerptWords(threadName(thread), LISTED_NAME)} · `,
        ),
      ),
      more: (count) => leafSays(`and ${counted(count, "more thread", "more threads")}`),
    },
  };
}

// A listed draft in words, on one line, as it now stands (records/drafts.js, the drafts list):
// what its message would say, Drawing for ink alone.
export const draftWords = (draft: ListedDraft) =>
  messageWords({
    attempt: `draft:${draft.context}`,
    text: loadDraft(draft.context)?.text ?? "",
    suggestion: draft.part === "comment" && Boolean(draft.payload?.suggest),
    drawing: draft.part === "comment" ? draft.payload?.drawing : undefined,
  });
// A listed draft's words as a preview reads them: a line of them, cut at its length.
export const draftLine = (draft: ListedDraft) =>
  excerptWords(draftWords(draft), PREVIEWED_LINE);
// What drafts say when pointed at, on a row of Threads and on a margin entry: each
// one's words, a line of them, under what it is about where the place pointed at
// doesn't already say it. What Send makes of it stands beside it on both.
export function draftPreview(
  drafts: readonly ListedDraft[],
  about: Words | null = null,
): Preview | null {
  const [only] = drafts;
  if (!only) return null;
  if (drafts.length === 1) return { name: about || "Draft", detail: [draftLine(only)] };
  return {
    name: counted(drafts.length, "draft"),
    list: {
      items: drafts.map(draftLine),
      more: (count) => leafSays(`and ${counted(count, "more draft", "more drafts")}`),
    },
  };
}

// A rollback can withdraw an authored island, but a retry may not instantiate it
// twice. Its native identity is independent of the prose cache. Each wording of a
// message has an island of its own, so a drawing that holds back an agent's edit
// (held-news.js) keeps drawing the words and controls it shows, and the reading the
// page adopts decides which island the message's widgets answer for
// (`islandChange`). Each island lives until the page reloads, one for each edit an
// agent makes to a message holding HTML, which is rare. An edit redraws its
// message's island whole, so a value typed into a field in it, an open disclosure
// or focus there is lost: a rare path, which redraws rather than carrying a
// mechanism of its own (SOUL.md, "Keep Leaf's code plain"). For
// the same reason a thread gesture names no wording: one a tab makes before an
// edit reaches it is read in the wording in force when it lands
// (`events.message_wording`).
type PreparedAuthoredMessage = {
  message: string;
  scope: OutputScope;
  body: {
    text: string;
    heldElsewhere: string;
    document: { thread: string; message: string };
  };
  authored: ReturnType<typeof stageAuthoredStates>;
  descriptors: ReturnType<typeof stageWidgetDescriptors>;
  sourceNodes: readonly SourceNode[];
  sourceIndex: ReadonlyMap<string, unknown>;
  container: HTMLDivElement;
  tree: ReturnType<typeof mountTree> | null;
  indexToken: symbol | null;
};
/** Each message → its islands by the Markdown each was prepared from. */
const authoredMessages = new Map<string, Map<string, PreparedAuthoredMessage>>();
/** Each message → the island the adopted reading draws its widgets from. */
const adoptedIslands = new Map<string, PreparedAuthoredMessage>();
/** Replaced islands still held by an active `IslandHost` Mount until its scope releases. */
const retiredIslands = new Set<PreparedAuthoredMessage>();
/** Live `IslandHost` Mounts holding each prepared island container (Effect scope owned). */
const islandHolders = new Map<PreparedAuthoredMessage, number>();
const islandByContainer = new WeakMap<Element, PreparedAuthoredMessage>();

const closeIsland = (island: PreparedAuthoredMessage) => {
  if (island.indexToken) {
    dropSourceIndex(island.scope, island.indexToken);
    island.indexToken = null;
  }
  island.tree?.close();
  island.tree = null;
  island.container.replaceChildren();
};

/** Acquire a prepared message island inside an `IslandHost` Mount's Effect scope after
 *  its container is connected into the slot; mounts the island's `AuthoredTree` live and
 *  closes a retired island deterministically when its last holder releases. */
export function acquireIsland(container: Element): () => void {
  const island = islandByContainer.get(container);
  if (!island) return () => {};
  islandHolders.set(island, (islandHolders.get(island) ?? 0) + 1);
  if (!island.tree) {
    if (!island.indexToken)
      island.indexToken = setSourceIndex(island.scope, island.sourceIndex);
    island.tree = mountTree(island.container, island.sourceNodes);
    void dressCode(island.container);
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const remaining = (islandHolders.get(island) ?? 1) - 1;
    if (remaining > 0) {
      islandHolders.set(island, remaining);
      return;
    }
    islandHolders.delete(island);
    if (retiredIslands.delete(island)) closeIsland(island);
  };
}
// The markup a drawing that doesn't hold an authored message draws in its place
// (`authoredHolders`): the message less what a second copy would duplicate, each id
// and each custom element, which a module upgrades once. A widget set among words
// (`inline`) leaves its words, and any other goes whole, as a choice the drawing
// asks in its own controls does. The innermost named group round a widget that asks,
// an element whose declaration's `reading-role` is `group` (`obligation_sources.widget_groups`
// in Python), is its question, so it goes whole with it rather than leaving the
// question's words with nothing to answer them. Any other group leaves what it holds,
// less its widgets, as a figure keeps its caption when its chart goes.
/** The innermost named group holding `element`, or null. */
function groupRound(element: Element): Element | null {
  for (let at = element.parentElement; at; at = at.parentElement)
    if (declarationFor(at)?.["reading-role"] === "group") return at;
  return null;
}
function heldElsewhere(message: ParentNode) {
  const copy = document.createElement("template");
  for (const child of message.childNodes) copy.content.append(child.cloneNode(true));
  for (const element of copy.content.querySelectorAll("*")) {
    const declaration = declarationFor(element);
    if (declaration?.awaits && !declaration.inline) groupRound(element)?.remove();
  }
  for (const element of copy.content.querySelectorAll("*")) {
    const declaration = declarationFor(element);
    if (!element.localName.includes("-")) element.removeAttribute("id");
    else if (declaration?.inline || declaration?.["reading-role"] === "group")
      element.replaceWith(...element.childNodes);
    else element.remove();
  }
  return copy.innerHTML;
}

/** What adopting a reading changes about the islands its messages draw their widgets
 * from, against the reading adopted before it: `retired`, the widget ids an island
 * held that its message's island in this reading doesn't, as when an edit rewrote
 * the message or left it no HTML; and `commit`, which makes this reading's islands
 * the adopted ones once the page adopts it. `prepared` is null for a message drawn
 * as Markdown alone. A message whose island is unchanged costs one lookup. */
export function islandChange(
  entries: readonly {
    message: { id: string; attempt?: string | null };
    prepared: PreparedAuthoredMessage | null | undefined;
  }[],
) {
  const changed: [
    string,
    PreparedAuthoredMessage | null,
    PreparedAuthoredMessage | null,
  ][] = [];
  const retired: string[] = [];
  for (const { message, prepared = null } of entries) {
    const key = messageKey(message);
    const prior = adoptedIslands.get(key) ?? null;
    if (prior === prepared) continue;
    changed.push([key, prior, prepared]);
    for (const id of prior?.descriptors.keys() ?? [])
      if (!prepared?.descriptors.has(id)) retired.push(id);
  }
  return {
    retired,
    commit() {
      for (const [key, prior, prepared] of changed) {
        if (prior) {
          for (const id of prior.sourceIndex.keys())
            dropMessageElement(id, prior.container);
          // Keep a held projection's island open until its `IslandHost` scope releases;
          // close unheld islands immediately.
          if ((islandHolders.get(prior) ?? 0) > 0) {
            retiredIslands.add(prior);
          } else {
            retiredIslands.delete(prior);
            closeIsland(prior);
          }
          if (!prepared) disposeKeptScope(scopeKeyOf(prior.scope));
        }
        if (!prepared) {
          adoptedIslands.delete(key);
          continue;
        }
        retiredIslands.delete(prepared);
        adoptedIslands.set(key, prepared);
        // Adoption registers the scope's Source index and mounts the live `AuthoredTree`
        // so adopted message widgets are immediately addressable; `acquireIsland` tracks
        // live `IslandHost` holders so retired islands close deterministically on release.
        if (!prepared.indexToken) {
          prepared.indexToken = setSourceIndex(prepared.scope, prepared.sourceIndex);
        }
        if (!prepared.tree) {
          prepared.tree = mountTree(prepared.container, prepared.sourceNodes);
          void dressCode(prepared.container);
        }
        for (const id of prepared.sourceIndex.keys())
          keepMessageElement(id, prepared.container, prepared.body.document);
      }
    },
  };
}

let onMessagePendingTask: ((event: PendingTaskEvent) => void) | null = null;
/** Register the host pending-task handler so adopted message islands forward
 *  `PendingTaskEvent` before connecting to `document`. */
export function setMessagePendingTaskHandler(
  handler: (event: PendingTaskEvent) => void,
) {
  onMessagePendingTask = handler;
}

export async function prepareAuthoredMessage(
  message: { id: string; attempt?: string; text?: string },
  thread: string,
): Promise<PreparedAuthoredMessage> {
  const key = messageKey(message);
  if (typeof thread !== "string" || !thread)
    throw new TypeError("an authored message needs its thread's id");
  const source = message.text ?? "";
  let islands = authoredMessages.get(key);
  if (!islands) authoredMessages.set(key, (islands = new Map()));
  let prepared = islands.get(source);
  if (!prepared) {
    if (!markdownReady())
      throw new Error("leaf: an authored message needs its loaded Markdown renderer");
    const markup = renderAuthoredMarkdown(source, pageLinks);
    // Parse via `<template>` so `<noscript>` stays text, declarative shadow templates
    // (including `shadowrootmode="closed"`) stay readable as `<template>` children, and
    // no custom elements run before adoption.
    const parser = document.createElement("template");
    parser.innerHTML = markup;
    const sourceBox = document.createElement("div");
    sourceBox.append(parser.content);
    for (const element of sourceBox.querySelectorAll("*"))
      for (const { name, value } of element.attributes)
        if (isCanonicalMediaUrl(value))
          element.setAttribute(name, scopedMediaUrl(value));
    await loadWidgetDependencies(sourceBox);
    warmWidgetModules(sourceBox);
    const elsewhere = heldElsewhere(sourceBox);
    const descriptors = stageWidgetDescriptors(sourceBox, {
      kind: "thread",
      thread,
      message: message.id,
    });
    const authored = stageAuthoredStates(sourceBox);
    const text = says(sourceBox);
    const container = document.createElement("div");
    container.className = "lf-msg-text";
    container.addEventListener(PENDING_TASK, (event) =>
      onMessagePendingTask?.(event as PendingTaskEvent),
    );
    const scope: OutputScope = { kind: "message", thread, message: message.id };
    const sourceNodes = walkSource(sourceBox, {
      scope,
      transformElement: markdownBody,
    });
    prepared = {
      message: message.id,
      scope,
      body: {
        text,
        heldElsewhere: elsewhere,
        document: { thread, message: message.id },
      },
      authored,
      descriptors,
      sourceNodes,
      sourceIndex: indexSourceById(sourceNodes),
      container,
      tree: null,
      indexToken: null,
    };
    islandByContainer.set(container, prepared);
    islands.set(source, prepared);
  }
  for (const descriptor of prepared.descriptors.values())
    if (
      descriptor.document.kind !== "thread" ||
      descriptor.document.thread !== thread ||
      descriptor.document.message !== message.id
    )
      throw new TypeError("an authored message changed its document identity");
  return prepared;
}
// The island of the wording a drawing shows, its Markdown (`messageReading`).
const authoredMessage = (message: {
  id: string;
  attempt?: string | null;
  markdown: string | null;
}) => {
  const prepared = authoredMessages
    .get(messageKey(message))
    ?.get(message.markdown ?? "");
  if (!prepared)
    throw new Error("authored message presentation preceded semantic preparation");
  return prepared;
};

// Which drawing of an authored message holds its widgets, the one instance above. A
// message can stand in several drawings at once (the primary reader's, a margin card, a
// seat on the page, On Me's card), and the shown one of highest `authoredRank`
// (`HOLDS`) holds them, the first to draw it among equals. Every other drawing draws
// only the message's words: the holder is then the one shown, so the widgets already
// stand in view. A drawing shown as it draws takes them where it should hold them, as
// does the first to draw them, and after each draw the holder is settled again among
// the drawings shown, so one hidden in a fold or a closed card gives them to one in
// view. A drawing not yet placed in the page, as a card draws before its owner places
// it, is neither shown nor hidden: it waits for that settling to take them, and keeps
// what it holds. Whichever drawings gain or lose them draw again at once, as their own
// containers would not.
// Each drawing's `authoredRank`, highest first: the primary reader's view of the
// conversation, a margin card, a thread drawn in the page, and a drawing aside from the
// conversation, as On Me's cards are (primary-reader.js, `messagesAside`). A drawing
// aside holds the widgets only while no other drawing shows the message, so opening On
// Me takes no choice out of a thread the user sees, and no arrival lands in it
// (`authoredHolder`). Rejected: On Me's card ranking as the primary
// reader's view, so opening it empties a thread on the page of its widgets.
export const HOLDS = Object.freeze({ reader: 4, margin: 3, page: 2, aside: 1 });
// A drawing of a message: its element, null before its first draw, the reading it drew,
// and how its owner draws it again, whose promise is that draw's.
interface PresentedMessage {
  readonly node: HTMLElement | null;
  readonly model: MessageReading | null;
  redraw: () => Promise<unknown>;
}
const authoredDrawings = new Map<string, Set<PresentedMessage>>();
const authoredHolders = new Map<string, PresentedMessage>();
const shown = (view: PresentedMessage) => {
  const node = view.node;
  return Boolean(node?.isConnected && showsContents(node));
};
const hidden = (view: PresentedMessage) => {
  const node = view.node;
  return Boolean(node?.isConnected && !showsContents(node));
};
const outranks = (a: PresentedMessage, b: PresentedMessage) =>
  (a.model?.authoredRank ?? 0) > (b.model?.authoredRank ?? 0);
// The draws settling the widgets of `key` asks for.
function settleAuthored(key: string): Promise<unknown>[] {
  const drawings = authoredDrawings.get(key) ?? new Set();
  const holder = authoredHolders.get(key);
  const held = holder && drawings.has(holder) && !hidden(holder) ? holder : null;
  let best = null;
  for (const view of drawings)
    if (shown(view) && (!best || outranks(view, best))) best = view;
  if (!best || best === holder || (held && !outranks(best, held))) return [];
  authoredHolders.set(key, best);
  return [best.redraw(), ...(holder && drawings.has(holder) ? [holder.redraw()] : [])];
}
// The messages a drawing drew since the holders were last settled, which its owner
// settles once that draw has committed (`settleDrawn`), since settling reads which
// drawings are shown.
const unsettled = new Set<string>();
// Every settling so far, which resolves once the drawings each moved widgets between
// have drawn again (`authoredSettled`).
let settling: Promise<void> = Promise.resolve();
/** Settle which drawing holds the widgets of each message drawn since the last
 * settling, once `drawn`, the draw its owner just started, has committed. Each owner
 * settles the messages it drew, after its own draw. */
export function settleDrawn(drawn: Promise<unknown>) {
  if (!unsettled.size) return;
  const keys = [...unsettled];
  unsettled.clear();
  // A drawing that gained or lost widgets asks its owner for a draw, whose commit this
  // waits for. Each settling joins those before it, since a later one with no widgets
  // to move ends sooner.
  settling = Promise.all([
    settling,
    drawn.then(() => Promise.all(keys.flatMap(settleAuthored))),
  ]).then(() => {});
}
/** Resolves once the widgets of every message drawn so far stand in the drawing that
 * holds them, as a reader that lands the user in what it drew waits for. */
export const authoredSettled = () => settling;
function releaseAuthored(key: string, view: PresentedMessage) {
  if (authoredHolders.get(key) !== view) return;
  authoredHolders.delete(key);
  const nextDraws = settleAuthored(key);
  // Hand off the live message container atomically (`moveBefore` via `leadChildren`)
  // BEFORE the retiring projection tears down and detaches it, so live iframes and
  // focus survive closing the winning projection when another projection stands open.
  const winner = authoredHolders.get(key);
  const island = adoptedIslands.get(key);
  if (nextDraws.length && winner && winner !== view && island?.container.isConnected) {
    const slot = winner.node?.querySelector(":scope > .lf-msg-body > [data-lf-island]");
    if (slot?.isConnected && island.container.parentNode !== slot) {
      leadChildren(slot, [island.container]);
    }
  }
}
// Lets go of the widgets the drawings under `root` hold, as a card closing does.
export function releaseAuthoredUnder(root: Element) {
  for (const [key, view] of [...authoredHolders])
    if (root.contains(view.node)) releaseAuthored(key, view);
}
// The drawn message holding the widgets of the message `id`, if a drawing holds them,
// where an arrival at the message lands (destination.js). None while a drawing aside
// holds them, since no thread opens there.
export function authoredHolder(id: string) {
  for (const view of authoredHolders.values())
    if (view.model?.id === id && view.model.authoredRank !== HOLDS.aside && shown(view))
      return view.node;
  return null;
}
// What the message said before its last rewrite, as its mark previews it: how long ago
// it was rewritten, read when the preview reads it, so a standing preview, which reads
// at the moment it first read (state/presence.js, `atClock`), holds still.
export const editedWords = (edited: { word: string; ts: string; was: string }) => {
  const age = agoAt(edited.ts, clockNow());
  return `${edited.word}${age ? ` ${age}` : ""}. Before, it said: “${edited.was}”`;
};

// A message as every drawing of it reads it, from its record and `agent`, what the page
// calls its agent.
export function messageReading(
  message: MessageRecord,
  {
    agent,
    authoredRank = 0,
    workflows,
    leaves = null,
    userTurn = false,
  }: {
    agent: string;
    authoredRank?: number;
    workflows: readonly Workflow[];
    leaves?: { word: Said; todo: string | null } | null;
    userTurn?: boolean;
  },
) {
  const workflow = strongestWorkflow(workflows);
  const kind = isReaction(message)
    ? "reaction"
    : deleted(message)
      ? "deleted"
      : message.suggestion
        ? "suggestion"
        : "prose";
  const authored = message.body.kind === "authored";
  const prose = kind === "prose" && !authored ? proseReading(message) : null;
  const removal = message.withdrawn ?? message.edited;
  return Object.freeze({
    key: messageKey(message),
    id: message.id,
    thread: message.thread,
    // The agent's progress message (`ephemeral`): a step of work in hand, which the
    // thread shows as a face, not a message, until something ends it (transcript.js).
    progress: Boolean(message.ephemeral),
    // What an answer leaves standing, while it stands: Leaf's "Waiting on me" for the
    // question the user owes words to, the agent's On it or Still to do (`todoWord`) for
    // work it promised and has not ended (thread-card.js), with that to-do's id.
    leaves,
    version: message.content_version,
    // Original log order: edits move the words without moving where they were said.
    sequence: message.seq ?? Infinity,
    unread: message.unread,
    userTurn,
    attempt: message.attempt ?? null,
    author: message.author,
    by: authorName(message),
    timestamp: message.ts,
    // What the message said before its last rewrite is the edited mark's to tell, or a
    // deleted message's, since answers above may have been about those words.
    edited: removal
      ? {
          word: kind === "deleted" ? "Deleted" : "Edited",
          ts: removal.ts,
          was: removal.was,
        }
      : null,
    editable: editable(message),
    // Whether the user is taking the message back, which the log's answer settles.
    withdrawing: Boolean(message.withdrawing),
    failure: message.failure ?? null,
    pending: Boolean(workflow?.local) && workflow?.reason !== "handed_back",
    // What a rewrite of the message is written over (`base` on an edit): its current
    // content version.
    base: message.content_version,
    workflow,
    workflowWord: workflowWord(workflow, agent),
    workflowTitle: workflowTitle(workflow, agent),
    // A to-do's word opens On <agent> at the to-do's row (`showTodo`).
    opens: `Open On ${agent}`,
    body: Object.freeze({
      kind,
      text: message.text ?? "",
      // An authored message's markup as a drawing that doesn't hold it draws it.
      html: authored ? (message.body.heldElsewhere ?? "") : (prose?.html ?? ""),
      mediaHtml: prose?.mediaHtml ?? "",
      plainText: authored
        ? message.body.text
        : (prose?.plainText ?? message.text ?? ""),
      drawing: Boolean(message.drawing),
      emoji: message.emoji ?? "",
      authored,
    }),
    // The message as its Copy control copies it: its Markdown as written, any HTML in
    // it included. A reaction has none.
    markdown: kind === "reaction" ? null : (message.text ?? ""),
    // Whether a link can name the message (transcript.js, `linkable`): one the log holds, which
    // one this tab is still sending isn't.
    linkable: !message.pending,
    // Where this drawing ranks among those that may hold the message's widgets
    // (`authoredHolders`); 0 for one that never does.
    authoredRank,
    reactions: message.reactions,
  });
}

export type MessageCommands = {
  read: Pick<ReturnType<typeof createReadTracking>, "observeMessage">;
  reply: {
    wireInput: WireInput;
    actions: Pick<ReturnType<typeof createThreadActions>, "edit">;
  };
  reaction: ReactionCommands;
  edit: ReturnType<typeof threadRewrites>["edit"];
  showTodo: (todo: string) => unknown;
};

// The tint a turn arrives in, a message or a step's face (transcript.js):
// one phase drives every paint of its ground (surfaces.css, `--lf-msg-arrival`).
// CSS resolves the tint and resting colour at the node after insertion; Firefox's Web
// Animations interpolates a var() colour keyframe discretely. The shared motion gate
// answers for restoration and reduced motion. It fades on a flash's curve
// (dom/motion.js, `backgroundFlash`).
export const arrivalTint = (node: Element) =>
  playMotion(node, [{ "--lf-msg-arrival": 1, offset: 0 }], {
    duration: motionTime("--lf-motion-flash"),
    easing: "ease",
  });

/** What a drawing of a message draws: the row its handle reads (`MessageHandle.present`),
 * which the view of a thread's messages draws (transcript.js). */
export type MessageRow = ReturnType<MessageHandle["present"]>;

let palettes = 0;

/** One drawing of one message, which the view of its thread's messages draws
 * (transcript.js) from the row this reads (`present`). It holds what the drawing holds
 * beyond the message's reading: the message's rewrite while one stands open here
 * (message-edit.js), whether a kept rewrite waits, and whether this drawing holds the
 * message's widgets (`authoredHolders`). The rewrite's editor and the widgets are
 * retained nodes the view places in the boxes it draws for them. `node` finds the
 * message's element in what the view last drew, `redraw` asks the drawing's owner
 * to draw it again from the reading it drew last, as a drawing taking the widgets from
 * another does, and `committed` resolves once the draw the owner last started or asked
 * for has committed. */
export class MessageHandle implements PresentedMessage {
  // The id of the reply's list of reactions, which its trigger names (reaction-strips.js).
  readonly paletteId = `lf-reactions-${++palettes}`;
  readonly redraw: () => Promise<unknown>;
  readonly committed: () => Promise<unknown>;

  #commands;
  #element: HTMLElement | null = null;
  #model: MessageReading | null = null;
  // Bumped each time this drawing takes the message's widgets back from another.
  #authoredTake = 0;
  #editor: MessageEditor | null = null;
  // A drawing's words under its open rewrite (`present`).
  #drawing: HTMLSpanElement | null = null;
  // Whether the message's head says a kept rewrite waits, as it last drew.
  #kept = false;
  #stopKept: (() => void) | null = null;

  constructor(
    commands: Pick<MessageCommands, "reply" | "edit">,
    {
      redraw,
      committed,
    }: { redraw: () => Promise<unknown>; committed: () => Promise<unknown> },
  ) {
    this.#commands = commands;
    this.redraw = redraw;
    this.committed = committed;
  }

  // The message's element in what the view last drew, or null before its first draw.
  get node() {
    return this.#element;
  }

  // The view drew the message's element, or took away `node`, the one it drew before
  // (transcript.js, `MessageNode`).
  drew(node: HTMLElement) {
    this.#element = node;
  }
  tookAway(node: HTMLElement) {
    if (this.#element === node) this.#element = null;
  }

  // The reading this drawing last drew.
  get model() {
    return this.#model;
  }

  // Whether this drawing draws an open rewrite.
  get editing() {
    return this.#editor !== null;
  }

  // Whether the message's element owes the arrival tint as it first draws
  // (`takeArrival`): one the user just sent, or one new to this drawing that arrives in
  // a thread already drawn. Owed from the first reading until the element mounts, since
  // the view draws only the last of the readings given before its draw lands.
  #arrival = false;

  /** The row the view draws for `model`; `arrived` where a message new to this drawing
   * arrives in a thread already drawn, which tints it as it first draws. */
  present(model: MessageReading, { arrived = false }: { arrived?: boolean } = {}) {
    const prior = this.#model;
    if (!prior && (model.pending || arrived)) this.#arrival = true;
    this.#model = model;
    // The drawing the user opened the rewrite in draws its editor (`message-edit.js`); a
    // closed editor goes with its subscription and keys.
    const editing = model.editable && holdsMessageEdit(model.id, this);
    const editor = editing
      ? (this.#editor ??= new MessageEditor(model.id, {
          wireInput: this.#commands.reply.wireInput,
          said: () => this.#model?.body.text ?? "",
          base: () => this.#model?.base ?? "",
          send: (text, options) =>
            this.#commands.reply.actions.edit(model.thread, model.id, text, options),
          // A drawing its reader closed meanwhile, as a save's answer can find it,
          // has nowhere left to land or draw.
          land: () => this.#drawn((node) => this.#commands.edit.land(node)),
          saved: () => this.#drawn((node) => this.#commands.edit.saved(node)),
          paint: () => this.#drawn((node) => this.#commands.edit.paint(node)),
          committed: this.committed,
          previous: () => this.#commands.edit.previous(model.id),
          reveal: (caretLine) =>
            this.#drawn((node) => this.#commands.edit.reveal(node, caretLine)),
        }))
      : null;
    if (!editor && this.#editor) {
      this.#editor.dispose();
      this.#editor = null;
    }
    editor?.follow();
    // Whether the message says it holds kept words follows the draft, which another tab
    // can change; a keystroke in the open editor changes no such answer.
    const kept = model.editable && !editor && keptRewrite(model.id);
    this.#kept = kept;
    if (model.editable && !this.#stopKept)
      this.#stopKept = watchRewrite(model.id, () => {
        const now = this.#model;
        if (now && keptRewrite(now.id) !== this.#kept && this.node)
          this.#commands.edit.paint(this.node);
      });
    const holds = this.#hold(model);
    const container = holds ? authoredMessage(model).container : null;
    const slot = this.node?.querySelector(":scope > .lf-msg-body > [data-lf-island]");
    if (container && container.parentNode !== slot) this.#authoredTake++;
    if (editor && model.body.drawing && !this.#drawing) {
      this.#drawing = document.createElement("span");
      this.#drawing.className = "lf-drawing-reference";
      this.#drawing.textContent = "Drawing comment";
    }
    this.#commands.edit.drawn();
    return Object.freeze({
      ...model,
      kept,
      holds,
      island: container && { container, take: this.#authoredTake },
      editor: editor && {
        node: editor.node,
        actions: editor.actions,
        drawing: model.body.drawing ? this.#drawing : null,
      },
      palette: this.paletteId,
      handle: this,
    });
  }

  // Whether this drawing holds the message's widgets (`authoredHolders`), taking them
  // where it should, and letting the drawing it took them from draw again.
  #hold(model: MessageReading) {
    if (!model.body.authored) return false;
    const key = messageKey(model);
    if (model.authoredRank) {
      let drawings = authoredDrawings.get(key);
      if (!drawings) authoredDrawings.set(key, (drawings = new Set()));
      drawings.add(this);
      const holder = authoredHolders.get(key);
      const holding = holder && drawings.has(holder);
      if (
        holder !== this &&
        (holding
          ? shown(this) && (hidden(holder) || outranks(this, holder))
          : !hidden(this))
      ) {
        authoredHolders.set(key, this);
        // The drawing these widgets left draws the way here instead.
        if (holding) void holder.redraw();
      }
      unsettled.add(key);
    }
    return authoredHolders.get(key) === this;
  }

  // Act on the message's element, where the view still draws it.
  #drawn(act: (node: HTMLElement) => unknown) {
    const node = this.node;
    if (node) act(node);
  }

  // Open the user's own words for rewriting here, with the caret after them; `walked`
  // where ↑ opened them (message-edit.js, `enter`). False where the message is not one
  // they may rewrite. An editor opening here draws with the view's next draw, and the
  // caret goes in once that draw has committed.
  openEdit({ walked = false }: { walked?: boolean } = {}) {
    const model = this.#model;
    if (!model?.editable) {
      if (model) noRewrite(model.id);
      return false;
    }
    if (this.#editor) {
      this.#editor.enter({ walked });
      return true;
    }
    this.#commands.edit.opening(model, this);
    this.#drawn((node) => this.#commands.edit.paint(node));
    void this.committed().then(() => {
      if (this.#editor) this.#editor.enter({ walked });
      else noRewrite(model.id);
    });
    return true;
  }

  /** Whether the message's element owes the arrival tint, which its first mount takes
   * (transcript.js, `MessageNode`). */
  takeArrival() {
    const owed = this.#arrival;
    this.#arrival = false;
    return owed;
  }

  // Draw the message as it stands, its rewrite having opened in another view.
  closeEdit() {
    this.#drawn((node) => this.#commands.edit.paint(node));
  }

  // Make way for another editor opening in the thread, closing this one where its
  // words are the message's own.
  putEditAside() {
    this.#editor?.putAside();
  }

  // The drawing goes, unless its owner draws it again: it lets go of the widgets it
  // holds and of its rewrite's editor.
  retire() {
    const model = this.#model;
    if (model) {
      const key = messageKey(model);
      authoredDrawings.get(key)?.delete(this);
      if (!authoredDrawings.get(key)?.size) authoredDrawings.delete(key);
      releaseAuthored(key, this);
      releaseMessageEdit(model.id, this);
    }
    this.#editor?.dispose();
    this.#editor = null;
    this.#stopKept?.();
    this.#stopKept = null;
  }
}

// The element an id names: the page's, else one a message keeps, drawn or not.
export const addressableAt = (id: string) =>
  elementById(id) ?? messageHolding(id)?.element ?? null;

// What a coordinate names besides any words it quotes: a design subject, a datum, a
// drawing's part or a section. A passage is named by its words alone. A section the
// page holds no element for goes by `gone`, the label it had where it last stood
// (`goneLabel`), else its id.
function coordinatePlace(
  get: AtomRead,
  anchor: Anchor | null | undefined,
  about: string | null | undefined,
  gone: string | undefined,
) {
  if (about === "design") {
    const addressable = anchor?.section ? addressableAt(anchor.section) : null;
    return addressable
      ? designName(addressable)
      : gone || anchor?.section || "the page";
  }
  const datum = datumLabel(anchor);
  if (datum) return anchor?.quote ? datum : `§ ${datum}`;
  if (anchor?.quote || !anchor?.section) return "";
  const addressable = addressableAt(anchor.section);
  const absent = gone || anchor.section;
  if (anchor.visual) {
    const part = visualPartLabel(addressable, anchor.visual) ?? anchor.visual;
    return `§ ${addressable ? `${addressableWord(addressable)} · ${part}` : `${absent} · ${part}`}`;
  }
  return `§ ${addressable ? sectionLabelWith(get, addressable) : absent}`;
}

type Standing = {
  readonly root: { readonly anchor?: Anchor | null };
  readonly anchor: Anchor | null;
};

// The words or part a thread is about, as its head quotes them: those its opening
// comment named, placed as the thread's anchor places them while it stands on them,
// and as the opening anchor did once a revision or a reply has moved it off them
// (`build_threads`). A comment on a whole element is about where the thread stands
// now, or, while it is detached, the element it opened on.
export const threadPassage = (thread: Standing) => {
  const opened = thread.root.anchor ?? null;
  const now = thread.anchor;
  if (!(opened?.quote || opened?.visual)) return now ?? opened;
  return now?.quote === opened.quote && now?.visual === opened.visual ? now : opened;
};

// Whether a move left the thread standing off what it is about (`threadPassage`): on
// other words, or on the element around them.
export const movedOff = (thread: Standing) =>
  Boolean(thread.anchor) && threadPassage(thread) !== thread.anchor;

// The label of the element a thread is about, while the page holds no element by its
// id, as the message that placed the thread on it recorded it (`gone_element`):
// its kind's word, and its name or else, for plain markup, its words cut short, which
// is as much of `sectionLabel` as the element's markup settles. So the head names it
// as it did while the element stood.
export function goneLabel(thread: Standing & Pick<Thread, "gone_element">) {
  const element = thread.gone_element;
  const section = (thread.anchor ?? thread.root.anchor)?.section;
  if (!element || !section || addressableAt(section)) return undefined;
  const words = registeredTag(element.tag)
    ? ""
    : excerptWords(element.says, LABEL_WORDS);
  return [tagWord(element.tag), element.name || words].filter(Boolean).join(" · ");
}

// Where an anchor stands, apart from the words it quotes: "design · heading · t", or
// "" for a passage, which its words name alone. A named control part belongs to the
// place in every reading, not just Design. `gone` names a section the page no longer
// holds (`coordinatePlace`). The place is read from the page, so a reader that takes
// `get` follows the page as it is presented (`presentDocument`), and a section's label
// from its words, the settlements too (readings/addressable-names.js).
export const anchorPlaceWith = (
  get: AtomRead,
  anchor: Anchor | null | undefined,
  about?: string | null | undefined,
  gone?: string,
) => {
  get(documentChangesAtom);
  return [
    about === "design" && "design",
    anchor?.part,
    coordinatePlace(get, anchor, about, gone),
  ]
    .filter(Boolean)
    .join(" · ");
};

// An anchor in running text, such as an accessible name or a feed's line: its place,
// then the words it quotes, which only the marks set off from the words around them. A
// surface that draws the two apart, as a thread's quote does (thread-card.js,
// `quoteReading`), reads `anchorPlaceWith` and the quote instead. Code that reads it
// once, as a paint or a press does, reads `anchorLabel`.
export const anchorLabelWith = (
  get: AtomRead,
  anchor: Anchor | null | undefined,
  about?: string | null | undefined,
) =>
  [anchorPlaceWith(get, anchor, about), anchor?.quote && `“${anchor.quote}”`]
    .filter(Boolean)
    .join(" · ");
export const anchorLabel = (
  anchor: Anchor | null | undefined,
  about?: string | null | undefined,
) => anchorLabelWith(readAtom, anchor, about);
