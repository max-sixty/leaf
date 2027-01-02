/* A message as every surface draws it, and the messages agents write in HTML.

   Every surface uses the same message, header and body vocabulary, which `ThreadMessage`
   (transcript.js) draws directly from `messageReading`. Generated metadata, prose,
   workflow and reaction placement have one owner. Each message projects pasted
   attachments separately from its words using the draft's media reading, so a retained
   text viewport never clips an attachment. Each message keeps its header and body
   together, sharing delivery, unread and fold state. Its header declares its stationary
   text-reflow boundary. An agent's message holding HTML is one validated authored
   fragment, its words included, prepared again for each edit of it. A new message cues
   its own words once on first presentation, in every surface: one the user just sent,
   and any turn, whoever wrote it, joining a thread view that was already presented.
   Opening a view cues nothing it already holds, and admission and later descriptor
   paints never replay the cue. The fragment is captured inertly before its first
   upgrade; presentation waits for preparation before capturing typed authored state. */
import { blockAnchor, codeAttributes } from "../../readings/block-attributes.js";
import {
  Atom,
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  UiAtom,
} from "/vendor/effect.js";
import { DOMPurify } from "/vendor/purify.esm.js";
import { contents, registered } from "../../lib/effect-helpers.js";
import { tooltipFace } from "../../shared/tooltip.js";
import { setRenderedChildren } from "../../dom/dom-children.js";
import { collectingLinks, linkMarks, pageLink } from "./message-links.js";
import {
  fragmentWords,
  renderAuthoredMarkdown,
  renderMarkdown,
  replaceImagesWithAlt,
} from "../../shared/markdown.js";
import { pageLinks } from "../page-markdown.js";
import { deleted, editable, isReaction, turns } from "../../state/thread/model.js";
import {
  renderInline,
  excerptInline,
  inlineFromNodes,
  inlineText,
  joinInline,
  type Inline,
} from "../../shared/inline.js";
import { counted, excerptWords, labelWords } from "../../lib/text-format.js";
import {
  isCanonicalMediaUrl,
  readAttachedMedia,
  scopedMediaUrl,
  writeAttachedMedia,
} from "../media.js";
import { stageAuthoredStates } from "../projection/authored.js";
import { stageWidgetDescriptors } from "../widget-descriptors.js";
import {
  RESOLVED,
  strongestWorkflow,
  threadLeading,
  threadAtWork,
  threadTurn,
  threadWord,
  waitWords,
  workflowWord,
} from "./workflow.js";
import {
  ageSince,
  agentText,
  leafText,
  runOf,
  voicedNodes,
  wordsText,
} from "../../base/voice.js";
import { walkSource } from "../../readings/authored-tree.js";
import { markdownBody } from "../leaf-root.js";
import {
  indexSource,
  type MessageOutputScope,
  type SourceIndex,
  type SourceNode,
} from "../../state/page-source.js";
import { setMessageIndexes, sourceNodeById } from "../../state/widget-output.js";
import { ago } from "../../state/clock.js";
import { clockTime } from "../../lib/clock-time.js";
import {
  elementById,
  followDrawn,
  followId,
  formulaAncestor,
  inlineOfSegments,
  says,
  saysInline,
  textNodesUnder,
} from "../../readings/passages.js";
import { designName } from "../../base/design-readings.js";
import {
  kindWord,
  LABEL_WORDS,
  sectionLabelWith,
} from "../../readings/addressable-names.js";
import { addressableWord } from "../../lib/element-label.js";
import { itemLabel } from "../../readings/anchor-resolution.js";
import { visualPartLabel } from "../../state/visual-parts.js";
import { warmWidgetModules } from "../widget-loader.js";
import { draftAtom } from "../drafts.js";
import { putAwayDraftsAtom } from "../draft-editors.js";
import { draftedThreads, threadNamed, threadStateAtom } from "./state.js";
import { playMotion } from "../../dom/motion.js";
import { motionTime } from "../../lib/motion-timing.js";
import { dropMessageElement, keepMessageElement, messageHolding } from "./selectors.js";
import { registeredTag, registry } from "../../state/registry.js";
import { agentAtom, pageClaimedAtom, reachAtom } from "../../state/semantic-state.js";
import { readAtom, type AtomRead } from "../../base/state-atom.js";
import type { Immutable } from "../../base/snapshot.js";
import { halo } from "../../shared/symbols.js";
import { isNews, quotedWords } from "../../shared/thread-readings.js";
import type { ThreadRecord } from "./workflow.js";
import type { ListedDraft } from "../drafts.js";
import type { Said, WordPart, Words } from "../../base/voice.js";
import type { Anchor, Thread, Workflow } from "../../../types/domain.js";
import type { readThreadRecords } from "../../state/thread/model.js";

// A message's words, drawn into `element`, the box the view draws them in, and
// reconciled as a revision reconciles authored markup (dom/dom-children.js,
// `setRenderedChildren`): an edit keeps every node it leaves alone and rewrites a changed
// paragraph's words in place, so the browser's scroll anchoring still holds the
// paragraph a reader is in when an edit grows one above it. Setting `innerHTML` replaced
// every one, and neither engine anchors again on a node that replaces its anchor.
// A link among them to a place the shown revision lacks wears its marks as it is drawn
// (message-links.js, `linkMarks`).
export function drawWords(
  element: Element,
  markup: string,
  missing: readonly string[] = [],
) {
  const parsed = document.createElement("template");
  parsed.innerHTML = markup;
  const marked = new Set(missing);
  for (const link of marked.size ? parsed.content.querySelectorAll("a[href]") : []) {
    const href = link.getAttribute("href");
    if (href !== null && marked.has(href))
      for (const [name, value] of Object.entries(linkMarks(href)))
        link.setAttribute(name, value);
  }
  setRenderedChildren(element, parsed.content.childNodes);
}

export type MessageReading = ReturnType<typeof messageReading>;
type MessageRecord = Immutable<
  ReturnType<typeof readThreadRecords>[number]["msgs"][number]
>;
type ProseReading = {
  edited: string | null;
  text: string;
  html: string;
  // The id of each code block `html` holds, whose Copy the message's view draws
  // (records/block-controls.js, `MessageCopies`).
  codeBlocks: readonly string[];
  mediaHtml: string;
  plainText: string;
  inline: Inline;
  openingInline: Inline;
  // The places on the page its links name, as its words render them (message-links.js,
  // `collectingLinks`).
  links: readonly string[];
};

// The enclosing line-level container of a passage segment's non-phrasing `words` holder:
// table cells share their `<tr>` row, nested custom elements share their outer custom
// widget so sibling choices stay on one line, and every native non-phrasing element
// (`<p>`, `<div>`, `<li>`, `<pre>`, headings, `<section>`, etc.) forms its own line.
function lineUnitOf(words: Element | null, root: Element): Element | null {
  if (!words || words === root) return null;
  const tag = words.localName;
  if (tag === "td" || tag === "th") {
    let row = words.parentElement;
    while (row && row !== root && row.localName !== "tr") row = row.parentElement;
    return row && row !== root ? row : words;
  }
  if (tag.includes("-")) {
    let outer = words;
    while (
      outer.parentElement &&
      outer.parentElement !== root &&
      outer.parentElement.localName.includes("-")
    )
      outer = outer.parentElement;
    return outer;
  }
  return words;
}

const insidePre = (node: Node, root: Element): boolean => {
  for (let at = node.parentElement; at && at !== root; at = at.parentElement)
    if (at.localName === "pre") return true;
  return false;
};

// First-line `Inline` reader built over `textNodesUnder(..., "says")` and
// `inlineOfSegments`, shared by rendered Markdown messages and authored HTML `sourceBox`
// messages so both agree on block boundaries, `<br>` breaks, `<textarea>` exclusions,
// table cells, widget choices, and atomic `<code class="language-math">` formulas.
// `softNewlines` breaks on `\n` inside Markdown paragraphs (excluding inter-cell `\n`
// between table cells); authored HTML breaks on `\n` only inside `<pre>`.
function openingInlineFrom(root: Element, softNewlines: boolean): Inline {
  const segments = textNodesUnder(root, "says");
  const first: (typeof segments)[number][] = [];
  let started = false;
  let unit: Element | null = null;
  for (const seg of segments) {
    const segUnit = lineUnitOf(seg.words, root);
    const raw = seg.node.data.slice(seg.start, seg.end);
    if (!started && !raw.trim()) continue;
    if (started && (seg.breakBefore || segUnit !== unit)) break;
    const inFormula = formulaAncestor(seg.node, root) !== null;
    const inRowWhitespace = !raw.trim() && seg.words?.localName === "tr";
    const splitNewline =
      !inFormula && !inRowWhitespace && (softNewlines || insidePre(seg.node, root));
    if (!splitNewline || !raw.includes("\n")) {
      if (!started) {
        started = true;
        unit = segUnit;
      }
      first.push(seg);
      continue;
    }
    const parts = raw.split("\n");
    let offset = seg.start;
    let ended = false;
    for (let i = 0; i < parts.length; i += 1) {
      const part = parts[i]!;
      const hasMore = i < parts.length - 1;
      if (part.trim()) {
        if (!started) {
          started = true;
          unit = segUnit;
        }
        first.push({ ...seg, start: offset, end: offset + part.length });
        if (hasMore) {
          ended = true;
          break;
        }
      } else if (started) {
        if (part) first.push({ ...seg, start: offset, end: offset + part.length });
        if (hasMore) {
          ended = true;
          break;
        }
      }
      offset += part.length + 1;
    }
    if (ended) break;
  }
  return inlineOfSegments(first, root);
}

// Parse HTML into an inert `<template>` document's `<div>` so reading thread previews
// never triggers speculative image or media fetches while still supplying an Element root
// for `textNodesUnder`.
const inertBox = (html: string): HTMLDivElement => {
  const parsed = document.createElement("template");
  parsed.innerHTML = html;
  const box = parsed.content.ownerDocument.createElement("div");
  box.append(parsed.content);
  return box;
};

// Prose parsing is shared across descriptor passes and surfaces. Its value changes
// with admission or edits; clock and receipt paint reuse the same HTML without
// retaining generated DOM.
const renderedProse = new Map<string | undefined, ProseReading>();
function proseReading(message: Parameters<typeof messageText>[0]): ProseReading {
  const key = message.id;
  const edited = message.edited?.id ?? null;
  const text = message.text ?? "";
  let reading = renderedProse.get(key);
  if (!reading || reading.edited !== edited || reading.text !== text) {
    const pasted = readAttachedMedia(text);
    const codeBlocks: string[] = [];
    const links: string[] = [];
    const html = renderMarkdown(pasted.text, collectingLinks(links), () => {
      const anchor = blockAnchor(`${key}#${codeBlocks.length}`);
      codeBlocks.push(anchor);
      return codeAttributes(anchor);
    });
    const mediaHtml = renderMarkdown(writeAttachedMedia("", pasted.paths), pageLinks);
    const body = inertBox(html);
    replaceImagesWithAlt(body);
    const bodyInline = inlineFromNodes(body);
    const openingBody = openingInlineFrom(body, true) || bodyInline;
    let mediaInline: Inline = "";
    let mediaText = "";
    if (mediaHtml) {
      const media = inertBox(mediaHtml);
      replaceImagesWithAlt(media);
      mediaInline = inlineFromNodes(media);
      mediaText = fragmentWords(media, false);
    }
    reading = Object.freeze({
      edited,
      text,
      html,
      codeBlocks,
      mediaHtml,
      links,
      // An image counts as the thread names it, its alt text (`replaceImagesWithAlt`).
      plainText: fragmentWords(body, false) + mediaText,
      inline: joinInline([bodyInline, mediaInline], " "),
      openingInline: openingBody || mediaInline,
    });
    renderedProse.set(key, reading);
  }
  return reading;
}

// Authored messages hold the complete captured reading of their words.
// Other messages and summaries still need their prose rendered here.
// What a deleted message reads in its place, in Leaf's voice, as what the user did.
export const DELETED = leafText("Deleted");

export function messageText(message: {
  readonly id?: string;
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

const preparedAuthored = (
  message: Pick<Parameters<typeof messageText>[0], "id" | "text">,
): PreparedAuthoredMessage | null => {
  const key = message.id;
  return (
    (key !== undefined && authoredMessages.get(key)?.get(message.text ?? "")) ||
    (key !== undefined && adoptedMessages.get(key)) ||
    null
  );
};

// A whole message on one line, as a thread holds it: what it renders, keeping safe
// inline markup from Markdown or authored HTML (its widgets' words and images' alt text
// included), else Drawing for one drawn without words, or Deleted message.
export function messageWords(
  message: Parameters<typeof messageText>[0] & {
    readonly drawing?: unknown;
    readonly withdrawn?: unknown;
  },
): Inline {
  let inline: Inline;
  if (message.body?.kind === "authored") {
    inline = preparedAuthored(message)?.inline ?? labelWords(message.body.text);
  } else if (message.emoji) {
    inline = message.emoji;
  } else if (message.suggestion) {
    inline = labelWords(message.text ?? "");
  } else {
    inline = proseReading(message).inline;
  }
  return (
    inline || (message.drawing ? "Drawing" : deleted(message) ? "Deleted message" : "")
  );
}

// A thread's name, as every surface reads it: its title, else its opening message's words
// (`messageWords`). A surface clips it to its own room, draws it with `renderInline` or
// `threadHeadingNodes`, and reads `inlineText` for search, accessible names, and logs.
export const threadName = (thread: {
  readonly title: string | null;
  readonly root: Parameters<typeof messageWords>[0];
}): Inline => thread.title ?? messageWords(thread.root);

// Whether a title is on its way to an untitled thread. Leaf asks the claimant's
// harness for one as the user's words are admitted, and the agent's reply names the
// thread (server/agents/thread-titles.ts), so one comes while a session holds the
// page's claim and the agent owes the thread work. A turn that ended, stalled or was
// never picked up sends none, none is asked for before the server has the opening words,
// and none reaches a tab that can't reach it. On a page nobody has claimed only an
// agent's reply names the thread, and the page can't tell whether an agent hears it, so
// the thread goes by its opening words, and the head line over its view reads Untitled
// (`viewHeadingNodes`).
const titlePending = (
  get: AtomRead,
  thread: Parameters<typeof threadName>[0] & {
    readonly id: string;
    readonly leading?: {
      readonly next_actor: string | null;
      readonly state: string;
      readonly source: { readonly kind: string };
    } | null;
    readonly workflows?: ReadonlyArray<{
      readonly input: string;
      readonly unsent?: boolean;
    }>;
  },
) =>
  thread.title == null &&
  !thread.workflows?.some(({ input, unsent }) => unsent && input === thread.id) &&
  thread.leading?.next_actor === "agent" &&
  thread.leading.source.kind === "update" &&
  thread.leading.state !== "stalled" &&
  get(pageClaimedAtom) &&
  get(reachAtom).reach !== "unreachable";

// A thread's name wherever a surface draws it, as Threads, Page Map, work-list cards and
// the head line over the thread's view (`viewHeadingNodes`) do: while a title is on its
// way, a placeholder in the face of a step under way (`.lf-thread-working-words`) rather
// than opening words that would read as its title. The opening words stay in its
// accessible name, after the placeholder, so a screen reader still tells two pending
// threads apart.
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

/** Stops the sheen over `words` while they are out of view (surfaces.css), for which
 *  Chromium would otherwise restyle and repaint the page at every refresh. */
export function restSheenOutOfView(words: HTMLElement) {
  const seen = new IntersectionObserver((entries) => {
    if (entries.at(-1)!.isIntersecting) words.style.removeProperty("--lf-motion-sheen");
    else words.style.setProperty("--lf-motion-sheen", "0s");
  });
  seen.observe(words);
  return () => seen.disconnect();
}

export const NamePending = Mount.make(
  "ThreadMessages.naming",
  { args: {} },
  (words: HTMLElement) =>
    registered(() => restSheenOutOfView(words)).pipe(
      Effect.andThen(Effect.never),
      Effect.as(Component.noop),
    ),
);

/** The heading `words` says, drawn by an Effect UI view with its builder `h`. */
export const threadHeadingNodes = <Msg>(
  h: Html.H<Msg>,
  { pending, name }: ReturnType<typeof threadHeadingWords>,
) =>
  pending
    ? [
        h.span
          .class("lf-thread-name-pending")
          .onMount(NamePending())
          .children("Naming thread…"),
        h.span.class("lf-quiet").children(` ${inlineText(name)}`),
      ]
    : [renderInline(h, name)];

/** What a thread's row wears in Threads and Page Map, for a view that draws it later
 *  (`threadRowParts`). */
export const threadRowWords = (get: AtomRead, thread: ThreadRecord) => ({
  key: thread.id,
  heading: threadHeadingWords(get, thread),
  unread: isNews(thread),
  working: threadAtWork(thread),
  userTurn: threadTurn(thread)?.turn === "user",
});

/** The parts of that row: its dot, for news, green on the user's turn, which the
 *  row's `data-lf-unread` shows (controls.css), on the halo while the agent works there;
 *  its name; and what pointing at it says. */
export const threadRowParts = <Msg>(
  h: Html.H<Msg>,
  { key, heading, unread, working, userTurn }: ReturnType<typeof threadRowWords>,
) => {
  const dot = h.span
    .class("lf-unread-dot")
    .attr("data-lf-turn", userTurn ? "user" : undefined)
    // A screen reader reads a row's parts as one run of text, which only a space
    // that CSS doesn't collapse keeps apart.
    .children(unread ? h.span.class("lf-quiet").children("New\u00a0") : null);
  return {
    dot: working ? halo(h, dot) : dot,
    name: threadHeadingNodes(h, heading),
    says: ThreadsSay(h, { props: { threads: [key], row: true } }),
  };
};

// What the head line over a thread's view reads where no title is on its way, in
// Leaf's voice, as Deleted is.
const UNTITLED = leafText("Untitled");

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
// Drawing for one drawn without words, preserving inline markup for Markdown prose.
export const openingLine = (message: Parameters<typeof messageWords>[0]): Inline => {
  if (message.body?.kind === "authored") {
    return (
      preparedAuthored(message)?.openingInline ||
      (message.body.text ?? "").split("\n").map(labelWords).find(Boolean) ||
      (message.drawing ? "Drawing" : "")
    );
  }
  if (message.emoji) return message.emoji;
  if (message.suggestion)
    return (
      (message.text ?? "").split("\n").map(labelWords).find(Boolean) ??
      (message.drawing ? "Drawing" : "")
    );
  return proseReading(message).openingInline || (message.drawing ? "Drawing" : "");
};

// Who a message's head names: the agent by its name, the user as Me.
const authorName = (message: {
  readonly author: string;
  readonly agent?: string | null;
}) => (message.author === "agent" ? message.agent : "Me");

// The characters of a thread's name or a message's opening line a preview keeps,
// which wrap within its width.
const PREVIEWED_LINE = 120;
// The characters of a thread's name a preview listing several threads keeps of each,
// and a thread card's own name keeps.
export const LISTED_NAME = 60;
// Where a thread stands, as a preview says it: its word (`threadWord`) and the agent's
// line on the work in hand, what it holds unread, whether it holds a draft the user put
// away, and how many messages it holds, each said by whoever says it, less the part
// `said`, which what it describes already says.
function threadStands(
  get: AtomRead,
  thread: ThreadRecord,
  said: Words | null,
  hasDraft: boolean,
) {
  const agent = get(agentAtom);
  const leading = threadLeading(thread, agent);
  const word = threadWord(thread, agent);
  const since = thread.resolved ? null : (leading?.since ?? null);
  const detail = leading?.turn === "agent" ? leading.workflow?.detail : null;
  const unread = thread.unread.length;
  const saidParts = new Set(said ? runOf(said).map(wordsText) : []);
  const parts = [
    ...(word ? [word] : []),
    ...(detail ? [agentText(labelWords(detail))] : []),
    ...(unread ? [leafText(`${unread} unread`)] : []),
    ...(hasDraft ? [leafText("Draft")] : []),
    leafText(counted(turns(thread).length, "message")),
  ].filter((part) => !saidParts.has(wordsText(part)));
  // The age an On it carries follows its word, where the line says the word at all.
  const dated = since && word && parts[0] === word;
  return {
    turn: leading?.turn === "user" ? "user" : null,
    words: parts.flatMap((part, at): WordPart[] =>
      at ? [" · ", part] : dated ? [part, ageSince(since)] : [part],
    ),
  };
}

// The threads a preview lists before it counts the rest, which the card a press opens
// steps through.
const LISTED = 6;
type ThreadLine = { turn: string | null; lead: Inline; words: Words };
type ThreadsSaid = { name: Inline; lines: readonly (Inline | ThreadLine)[] };
const isThreadLine = (line: Inline | ThreadLine): line is ThreadLine =>
  typeof line === "object" && !Array.isArray(line);
// What pointing at threads says, from the reading every surface paints a thread from, as
// a name and lines. One thread is named as every surface names it (`threadName`), and
// its lines say who wrote its last message and when, that message's opening line, and
// where the thread stands: "Your turn · 1 unread · 5 messages". An untitled thread's
// name is its opening words, so a thread whose last message is its first says them
// once. Several are named by their count and listed, each its name and where it stands.
function threadsSaid(
  get: AtomRead,
  names: readonly string[],
  row: boolean,
): ThreadsSaid | null {
  const state = get(threadStateAtom);
  const threads = names.flatMap((name) => threadNamed(name, state) ?? []);
  const [only] = threads;
  if (!only) return null;
  const drafts = get(putAwayDraftsAtom);
  const drafted = drafts.length ? draftedThreads(drafts, state) : null;
  const stands = (
    thread: ThreadRecord,
    lead: Inline = "",
    said: Words | null = null,
  ) => ({
    lead,
    ...threadStands(get, thread, said, Boolean(drafted?.has(thread.id))),
  });
  if (threads.length > 1)
    return {
      name: counted(threads.length, "thread"),
      lines: [
        ...threads
          .slice(0, LISTED)
          .map((thread) =>
            stands(
              thread,
              joinInline([excerptInline(threadName(thread), LISTED_NAME), " · "], ""),
            ),
          ),
        ...(threads.length > LISTED
          ? [
              {
                turn: null,
                lead: "",
                words: leafText(
                  `and ${counted(threads.length - LISTED, "more thread", "more threads")}`,
                ),
              },
            ]
          : []),
      ],
    };
  const last = turns(only).at(-1) ?? only.root;
  const opening = last.id === only.root.id && only.title == null;
  // A row's end says the thread's word already.
  const resolved = row ? only.resolved?.ts : null;
  const shown = resolved ? RESOLVED : row && threadLeading(only, get(agentAtom))?.word;
  return {
    name: excerptInline(threadName(only), PREVIEWED_LINE),
    lines: [
      `${authorName(last)} · ${ago(get, last.ts)}`,
      ...(opening
        ? []
        : [
            deleted(last)
              ? { turn: null, lead: "", words: DELETED }
              : excerptInline(openingLine(last), PREVIEWED_LINE),
          ]),
      stands(only, "", shown || null),
      // A resolved thread's row ends in that word and how long ago.
      ...(resolved
        ? [{ turn: null, lead: "", words: [RESOLVED, ` ${clockTime(resolved)}`] }]
        : []),
    ],
  };
}
const ThreadsSaidAtom = UiAtom.family(
  Atom.family((key: string) =>
    Atom.make((get) => {
      const { threads, row }: { threads: string[]; row: boolean } = JSON.parse(key);
      return threadsSaid(get, threads, row);
    }),
  ),
  { name: "ThreadsSaid" },
);
/** What pointing at threads says, on their words in the page and on their row in Threads
 *  (`row`), drawn in a preview's face and read only while the preview stands. A line in
 *  the user's turn wears the turn's mark (`data-lf-turn`). */
export const ThreadsSay = Html.component({
  name: "leaf/ThreadsSay",
  props: Schema.Struct({
    threads: Schema.Array(Schema.String),
    row: Schema.optional(Schema.Boolean),
  }),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    said: {
      provider: ThreadsSaidAtom,
      select: (_model, { threads, row = false }) => JSON.stringify({ threads, row }),
    },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const { said } = h.reads;
    return contents(
      h,
      said
        ? tooltipFace(h, {
            name: renderInline(h, said.name),
            detail: said.lines.map((line) =>
              isThreadLine(line)
                ? h.span
                    .attr("data-lf-turn", line.turn ?? undefined)
                    .children(renderInline(h, line.lead), voicedNodes(h, line.words))
                : renderInline(h, line),
            ),
          })
        : [],
    );
  },
});

// A listed draft in words, on one line, as it now stands (records/drafts.js, the drafts list):
// what its message would say, Drawing for ink alone, or the reply it holds where it says
// nothing of its own, read through `get`, so the words follow each edit, which the list
// itself doesn't move for.
export const draftWords = (draft: ListedDraft, get: AtomRead): Inline => {
  const reading = get(draftAtom(draft.context));
  const text = reading && !reading.sending ? reading.text : "";
  const drawing = draft.part === "comment" ? draft.payload?.drawing : undefined;
  return messageWords({
    id: `draft:${draft.context}`,
    text: text.trim() || drawing ? text : (draft.held ?? ""),
    suggestion: draft.part === "comment" && Boolean(draft.payload?.suggest),
    drawing,
  });
};
// Each wording of an agent's authored message parses once into immutable `SourceNode`s
// and an inert `sourceBox` (for closed-thread element metadata). Every surface drawing
// the message mounts its own `WidgetHost` widgets from those shared `SourceNode`s backed by
// the shared `WidgetState`, `Kept`, and `Views` atoms, with per-drawing `Output` scoped
// by `DrawingScope` (`transcript.ts`).
// An edit redraws the message with the new wording's `SourceNode`s; local DOM state
// (such as an open native disclosure) resets on that rare path (`SOUL.md`, "Keep Leaf's
// code plain").
type PreparedAuthoredMessage = {
  message: string;
  scope: MessageOutputScope;
  body: {
    text: string;
    document: { thread: string; message: string };
  };
  authored: ReturnType<typeof stageAuthoredStates>;
  descriptors: ReturnType<typeof stageWidgetDescriptors>;
  sourceBox: HTMLDivElement;
  inline: Inline;
  openingInline: Inline;
  sourceNodes: readonly SourceNode[];
  // The places on the page its links name, raw HTML's among them (message-links.js).
  links: readonly string[];
  sourceIndex: SourceIndex;
};
/** Each message → its prepared wordings by the Markdown each was prepared from. */
const authoredMessages = new Map<string, Map<string, PreparedAuthoredMessage>>();
/** Each message → the wording adopted in the current semantic reading. */
const adoptedMessages = new Map<string, PreparedAuthoredMessage>();

export type MessagePreparation = {
  message: { id: string; attempt?: string | null };
  prepared: PreparedAuthoredMessage | null;
};

/** What adopting a reading changes about its authored messages against the reading
 * adopted before it: `retired`, the widget ids a prior wording held that the new reading
 * drops, and `commit`, which activates each message's `Source` index and inert metadata. */
export function authoredChange(entries: readonly MessagePreparation[]) {
  const changed: [
    string,
    PreparedAuthoredMessage | null,
    PreparedAuthoredMessage | null,
  ][] = [];
  const retired: string[] = [];
  for (const { message, prepared } of entries) {
    const key = message.id;
    const prior = adoptedMessages.get(key) ?? null;
    if (prior === prepared) continue;
    changed.push([key, prior, prepared]);
    for (const id of prior?.descriptors.keys() ?? [])
      if (!prepared?.descriptors.has(id)) retired.push(id);
  }
  return {
    retired,
    commit() {
      setMessageIndexes(
        changed.map(([, prior, prepared]) => [
          (prepared ?? prior)!.scope,
          prepared?.sourceIndex ?? null,
        ]),
      );
      for (const [key, prior, prepared] of changed) {
        if (prior)
          for (const id of prior.sourceIndex.byId.keys())
            dropMessageElement(id, prior.sourceBox);
        if (!prepared) {
          adoptedMessages.delete(key);
          continue;
        }
        adoptedMessages.set(key, prepared);
        for (const id of prepared.sourceIndex.byId.keys())
          keepMessageElement(id, prepared.sourceBox, prepared.body.document);
      }
    },
  };
}

// An instance of the runtime's own, since a file's preview shares the library's. The
// library drops an `id` that names a property of `document` or of a form, such as
// `title`. Only an image or a form's field can stand in for one, so everything else
// keeps its address. It also drops `for` outside a label, which on a widget says what it
// is about.
const sanitizer = DOMPurify(window);
sanitizer.addHook("uponSanitizeAttribute", (element, attribute) => {
  const widget = registeredTag(element.localName);
  const readByName =
    element.localName === "img" || (element as Partial<HTMLInputElement>).form;
  if (
    (attribute.attrName === "id" && (widget || !readByName)) ||
    (attribute.attrName === "for" && widget)
  )
    attribute.forceKeepAttr = true;
});
/** An agent's message as an inert fragment: the sanitizer's own HTML, SVG and MathML
 * without styles, which would reach the page around it, and each element the page's
 * registry declares, with the attributes it declares. An element outside those leaves
 * its words. */
const authoredFragment = (source: string): DocumentFragment =>
  sanitizer.sanitize(renderAuthoredMarkdown(source, pageLinks), {
    RETURN_DOM_FRAGMENT: true,
    FORBID_TAGS: ["style"],
    FORBID_ATTR: ["style"],
    CUSTOM_ELEMENT_HANDLING: {
      tagNameCheck: registeredTag,
      attributeNameCheck: (name: string, tag?: string) =>
        Object.hasOwn(registry[tag!]!.attributes.properties ?? {}, name),
    },
  })!;

export function prepareAuthoredMessage(
  message: { id: string; text?: string },
  thread: string,
): PreparedAuthoredMessage {
  const key = message.id;
  if (typeof thread !== "string" || !thread)
    throw new TypeError("an authored message needs its thread's id");
  const source = message.text ?? "";
  let wordings = authoredMessages.get(key);
  if (!wordings) authoredMessages.set(key, (wordings = new Map()));
  let prepared = wordings.get(source);
  if (!prepared) {
    const sourceBox = document.createElement("div");
    sourceBox.append(authoredFragment(source));
    for (const element of sourceBox.querySelectorAll("*"))
      for (const { name, value } of element.attributes)
        if (isCanonicalMediaUrl(value))
          element.setAttribute(name, scopedMediaUrl(value));
    warmWidgetModules(sourceBox);
    const descriptors = stageWidgetDescriptors(sourceBox, {
      kind: "thread",
      thread,
      message: message.id,
    });
    const authored = stageAuthoredStates(sourceBox);
    const text = says(sourceBox);
    const inline = saysInline(sourceBox);
    const openingInline = openingInlineFrom(sourceBox, false) || inline;
    const scope: MessageOutputScope = { kind: "message", thread, message: message.id };
    const sourceNodes = walkSource(sourceBox, {
      scope,
      transformElement: markdownBody,
    });
    prepared = {
      message: message.id,
      scope,
      body: {
        text,
        document: { thread, message: message.id },
      },
      authored,
      descriptors,
      sourceBox,
      inline,
      openingInline,
      sourceNodes,
      links: [...sourceBox.querySelectorAll("a[href]")].flatMap((link) => {
        const href = link.getAttribute("href");
        return pageLink(href) ? [href] : [];
      }),
      sourceIndex: indexSource(sourceNodes),
    };
    wordings.set(source, prepared);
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
// The prepared wording a drawing shows, keyed by its Markdown (`messageReading`).
export const authoredMessage = (message: { id: string; markdown: string | null }) => {
  const prepared = authoredMessages.get(message.id)?.get(message.markdown ?? "");
  if (!prepared)
    throw new Error("authored message presentation preceded semantic preparation");
  return prepared;
};
// One list for a message whose words name no place, so its reading of them stays one.
const NO_LINKS: readonly string[] = Object.freeze([]);
/** The places on the page a message's links name, as its words or its authored markup
 *  hold them, one list for each rendering: none for an authored wording not yet
 *  prepared. */
export const messageLinks = (message: {
  id: string;
  markdown: string | null;
  body: { authored: boolean; links: readonly string[] };
}) =>
  message.body.authored
    ? (authoredMessages.get(message.id)?.get(message.markdown ?? "")?.links ?? NO_LINKS)
    : message.body.links;
// What the message said before its last rewrite, as its mark's title says it, and when
// it was rewritten.
export const editedWords = (edited: { word: string; ts: string; was: string }) => {
  const at = clockTime(edited.ts);
  return `${edited.word}${at ? ` ${at}` : ""}. Before, it said: “${edited.was}”`;
};

// A message as every drawing of it reads it, from its record and `agent`, what the page
// calls its agent.
export function messageReading(
  message: MessageRecord,
  {
    agent,
    workflows,
    leaves = null,
    userTurn = false,
    drawing = null,
  }: {
    agent: string;
    workflows: readonly Workflow[];
    leaves?: { word: Said; task: string | null } | null;
    userTurn?: boolean;
    drawing?: { href: string; words: string } | null;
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
    id: message.id,
    thread: message.thread,
    // The agent's progress message (`progress`): a step of work in hand, which the
    // thread shows as a face, not a message, until something ends it (transcript.js).
    progress: Boolean(message.progress),
    // What an answer leaves standing, while it stands: Leaf's "Waiting on me" for the
    // question the user owes words to, the agent's On it or Still to do (`ownTaskWord`)
    // for a task it opened itself and has not ended (thread-card.js), with that task's
    // id.
    leaves,
    // The link to what the message's drawing was drawn on (message-links.js).
    drawing,
    version: message.content_version,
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
    pending: Boolean(workflow?.local),
    // What a rewrite of the message is written over (`base` on an edit): its current
    // content version.
    base: message.content_version,
    workflow,
    workflowWord: workflowWord(workflow, agent),
    waitWords: workflow && waitWords(workflow, agent),
    // An own task's word opens Tasks at the task's row (`showTask`).
    opens: "Open Tasks",
    body: Object.freeze({
      kind,
      text: message.text ?? "",
      html: prose?.html ?? "",
      links: prose?.links ?? NO_LINKS,
      codeBlocks: prose?.codeBlocks ?? [],
      mediaHtml: prose?.mediaHtml ?? "",
      plainText: authored
        ? message.body.text
        : (prose?.plainText ?? message.text ?? ""),
      emoji: message.emoji ?? "",
      authored,
    }),
    // The message as its Copy control copies it: its Markdown as written, any HTML in
    // it included. A reaction has none.
    markdown: kind === "reaction" ? null : (message.text ?? ""),
    // Whether a link can name the message (transcript.js, `linkable`): one the log holds, which
    // one this tab is still sending isn't.
    linkable: !message.pending,
    reactions: message.reactions,
  });
}

// The tint a turn arrives in, a message or a step's face (transcript.js):
// one phase drives every paint of its ground (surfaces.css, `--lf-msg-arrival`).
// CSS resolves the tint and resting color at the node after insertion; Firefox's Web
// Animations interpolates a var() color keyframe discretely. The shared motion gate
// answers for restoration and reduced motion. It fades on a flash's curve
// (dom/motion.js, `backgroundFlash`).
export const arrivalTint = (node: Element) =>
  playMotion(node, [{ "--lf-msg-arrival": 1, offset: 0 }], {
    duration: motionTime("--lf-motion-flash"),
    easing: "ease",
  });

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
): Inline {
  if (about === "design") {
    // A design subject is named by the element the page draws by its id, and by what
    // it draws there, as a `<pre>` whose contents become `<code>` is a code block.
    const addressable = anchor?.element ? drawnAt(get, anchor.element) : null;
    if (addressable) followDrawn(get, addressable);
    return addressable
      ? designName(addressable)
      : gone || anchor?.element || "the page";
  }
  const datum = itemLabel(get, anchor);
  if (datum) return anchor?.quote ? datum : `§ ${datum}`;
  if (anchor?.quote || !anchor?.element) return "";
  // The section's word and name are what its Source says, in the page or the message
  // that holds it; a section only the page draws is read as the page draws it.
  const source = sourceNodeById(get, anchor.element);
  const absent = gone || anchor.element;
  if (anchor.part) {
    // A picture's part is named as its drawing registers it, or else by the label the
    // comment was made with (`shown`). Once the picture has gone, it is named alone.
    const addressable = drawnAt(get, anchor.element);
    if (addressable) followDrawn(get, addressable);
    const part =
      visualPartLabel(addressable, anchor.part) ?? anchor.shown?.label ?? anchor.part;
    const named = source ?? addressable;
    if (named) return `§ ${kindWord(named)} · ${part}`;
  }
  // A section no Source holds is named as the page draws it, which its label follows,
  // or by `absent` until it does.
  const at = source ?? drawnAt(get, anchor.element);
  const section = at ? sectionLabelWith(get, at) : absent;
  // What was pressed in a widget's drawing or the picture pressed, where the section's
  // own name doesn't say it.
  const label = anchor.shown?.label;
  const more = label && !names(inlineText(section), label) ? ` · ${label}` : "";
  return joinInline(["§ ", section, more], "");
}
// Whether a place's words name `thing`, as one of the things they name. A longer name that
// only holds its letters, as "Figure 1" does a tick's "1", names something else.
const names = (place: string, thing: string) =>
  ` · ${place} · `.includes(` · ${thing} · `);
// The element the page draws or a message holds by `id`, read through `get`, which
// follows an element bearing the id coming or going (passages.js, `followId`).
const drawnAt = (get: AtomRead, id: string) => {
  followId(get, id);
  return addressableAt(id);
};

type Standing = {
  readonly root: { readonly anchor?: Anchor | null };
  readonly anchor: Anchor | null;
};

// The words or part a thread is about, as its head quotes them: those its opening
// comment named, placed as the thread's anchor places them while it stands on them,
// and as the opening anchor did once a revision or a reply has moved it off them
// (server/records/threads.ts, `buildThreads`). A comment on a whole element is about
// where the thread stands now, or, while it is detached, the element it opened on.
export const threadPassage = (thread: Standing) => {
  const opened = thread.root.anchor ?? null;
  const now = thread.anchor;
  if (!(opened?.quote || opened?.part)) return now ?? opened;
  return now?.quote === opened.quote && now?.part === opened.part ? now : opened;
};

// Whether a move left the thread standing off what it is about (`threadPassage`): on
// other words, or on the element around them.
export const movedOff = (thread: Standing) =>
  Boolean(thread.anchor) && threadPassage(thread) !== thread.anchor;

// The label of the element a thread is about, while the page holds no element by its
// id, as the message that placed the thread on it recorded it (`gone_element`):
// its kind's word, and its name or else, for plain markup, its words cut short, which
// is as much of `sectionLabelWith` as the element's markup settles. So the head names it
// as it did while the element stood.
export function goneLabel(thread: Standing & Pick<Thread, "gone_element">) {
  const element = thread.gone_element;
  const section = (thread.anchor ?? thread.root.anchor)?.element;
  if (!element || !section || addressableAt(section)) return undefined;
  const words = registeredTag(element.tag)
    ? ""
    : excerptWords(element.excerpt, LABEL_WORDS);
  return [addressableWord({ tag: element.tag, attrs: {} }), element.name || words]
    .filter(Boolean)
    .join(" · ");
}

// Where an anchor stands, apart from the words it quotes: "design · heading · t", or
// "" for a passage, which its words name alone. A named control part belongs to the
// place in every reading, not just Design. `gone` names a section the page no longer
// holds (`coordinatePlace`). A section's word and name and a datum's label are what the
// page's Source and its widgets' modules settle (readings/addressable-names.js), so a
// reader that takes `get` follows the Source, the settlements and the modules' options;
// a design subject and a picture's part are the page's drawing, read as it stands.
export const anchorPlaceWith = (
  get: AtomRead,
  anchor: Anchor | null | undefined,
  about?: string | null | undefined,
  gone?: string,
): Inline =>
  joinInline(
    [
      about === "design" ? "design" : null,
      // Outside Design, a place says what was pressed (`shown`), a picture's name too.
      about !== "design" &&
      anchor?.name &&
      names(anchor.shown?.label ?? "", anchor.name)
        ? null
        : anchor?.name,
      coordinatePlace(get, anchor, about, gone),
    ],
    " · ",
  );

// An anchor in running text, such as an accessible name or a feed's line: its place,
// then the words it quotes, which only the marks set off from the words around them, or
// the term the user selected of a formula it quotes whole (`shown`). A
// surface that draws the two apart, as a thread's quote does (thread-card.js,
// `quoteReading`), reads `anchorPlaceWith` and the quote instead. Code that reads it
// once, as a paint or a press does, reads `anchorLabel`.
export const anchorLabelWith = (
  get: AtomRead,
  anchor: Anchor | null | undefined,
  about?: string | null | undefined,
): Inline =>
  joinInline(
    [anchorPlaceWith(get, anchor, about), anchor?.quote && `“${quotedWords(anchor)}”`],
    " · ",
  );
export const anchorLabel = (
  anchor: Anchor | null | undefined,
  about?: string | null | undefined,
): Inline => anchorLabelWith(readAtom, anchor, about);
/** The name of what `anchor` points at, as a field that comments on it says it, without
 *  the section sign a heading's name starts with. */
export const targetNameWith = (
  get: AtomRead,
  anchor: Anchor | null,
  about?: string | null,
) => inlineText(anchorLabelWith(get, anchor, about)).replace(/^§\s*/, "");
