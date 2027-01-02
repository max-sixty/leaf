/* Who says each word a seat shows about the work (reader-facing-words.md).

   Every such word is said by the agent or by Leaf, and each speaker has one face on
   every surface: the agent's words are regular and upright, as its messages are set,
   and Leaf's are set in that face's italic, as a script sets a stage direction apart
   from the lines; a seat sets only their size and leading. A word said is a part
   `{text, voice}` made here, a run of words a list of parts, and every seat draws them
   with `voicedNodes`, whose `data-lf-voice` the theme gives each speaker's face
   (controls.css); a seat with one face for all its words, such as the field's native
   placeholder, wears the run's one voice (`voiceOf`, floating-panel.css). A
   string is said by no one: a name, such as a thread's title or a mode's, or where the
   user stands in a walk, which the interface states in its own face, but for a seat
   that also carries the agent's words, where Leaf says them (reader-facing-words.md;
   panel/field-readings.js). An empty box's words are Leaf's, each ending in an
   ellipsis: a comment box's Reply… or Comment… (`REPLY_HINT`, `COMMENT_HINT`), and a
   search's prompt, such as Find…, which every search box marks as Leaf's.
   So a seat never decides a voice: each word reaches it with its speaker, or as the
   interface's own. */
import type { Html } from "/vendor/effect-ui.js";
import type { ServedStep } from "../../types/contract.js";
import { renderInline, inlineText, type Inline } from "../lib/inline.js";

// What an empty comment box says, in every box, at rest and with the caret in, in
// Leaf's voice. The user chose these, with the ellipsis a box that prompts for words
// may carry and the italic of words the agent didn't write, over Reply and Comment in
// the interface's own face.
export const COMMENT_HINT = "Comment…";
export const REPLY_HINT = "Reply…";
export const REOPEN_HINT = "Reply to reopen…";

// What the grip a floating surface is carried by says to a resting pointer
// (annotations/annotation-overlay/surface-grip.js), which no button names.
export const DRAG_TITLE = "Drag to move";

export type Voice = "agent" | "leaf";
/** A word said, and who says it. */
export type Said = { readonly text: string; readonly voice: Voice };
/** A key sequence shown inline as standard keycaps (`KeySequence`). */
export type KeyPart = { readonly keys: readonly string[] };
/** How long ago a moment was, which a seat draws after the word it dates, set off by a
 * middle dot, as Leaf's own ticking age (`lf-age`, age.js), and a reading of the words
 * as one line leaves out whole. */
export type AgePart = { readonly since: string };
/** Echoed authored inline markup rendered via `renderInline` inside a voiced run. */
type InlinePart = { readonly inline: Inline };
export type WordPart = string | Said | KeyPart | AgePart | InlinePart;
/** What a seat shows: the interface's own words, one part said, keycaps, or a run of them. */
export type Words = WordPart | readonly WordPart[];

export const saidBy = (voice: Voice, text: string): Said =>
  Object.freeze({ text, voice });
export const agentText = (text: string) => saidBy("agent", text);
export const leafText = (text: string) => saidBy("leaf", text);
// An approval or question the user answers in the agent's own window, which may be a
// terminal, an editor's panel or a desktop app, so the agent's name says where.
export const waitsInAgent = (agent: string, call?: ServedStep["call"]) =>
  leafText(`Waiting for you in ${agent}${call ? ` to allow ${callWords(call)}` : ""}`);
// A call the harness refused (`what`, the agent's words for it or its tool's name). Claude
// Code takes the user's go-ahead for it only from its own window, where asking again names
// the call and a bare yes sent while the agent works may not (measured at 2.1.358). The
// call comes last, where a short seat cuts the line.
export const refusedInAgent = (agent: string, what: string) =>
  leafText(`Refused — ask in ${agent}’s window: ${what}`);
const callWords = ({ tool, purpose }: NonNullable<ServedStep["call"]>) =>
  purpose ? `“${purpose}” (${tool})` : tool;
export const keyWords = (keys: readonly string[]): KeyPart =>
  Object.freeze({ keys: Object.freeze([...keys]) });
export const ageSince = (since: string): AgePart => Object.freeze({ since });
export const inlineWords = (inline: Inline): WordPart =>
  typeof inline === "string" ? inline : Object.freeze({ inline });

const isWordList = (words: Words): words is readonly WordPart[] => Array.isArray(words);
export const runOf = (words: Words): readonly WordPart[] =>
  isWordList(words) ? words : [words];

/** The words as one line reads them, for a title, the live region or a native
 * placeholder. */
export const wordsText = (words: Words) =>
  runOf(words)
    .map((part) =>
      typeof part === "string"
        ? part
        : "inline" in part
          ? inlineText(part.inline)
          : "keys" in part
            ? part.keys.join(" ")
            : "since" in part
              ? ""
              : part.text,
    )
    .join("");

/** The one voice every word of a run is said in, which a seat that holds a single
 * face, such as the field's native placeholder, wears whole; null where the run mixes
 * voices or holds the interface's own words. Inline keycaps wear their own face and do
 * not break the surrounding voice. */
export function voiceOf(words: Words): Voice | null {
  const voices = new Set(
    runOf(words)
      .filter((part) =>
        typeof part === "string"
          ? part
          : "inline" in part
            ? inlineText(part.inline)
            : "keys" in part || "since" in part
              ? ""
              : part.text,
      )
      .map((part) =>
        typeof part === "string" ||
        "inline" in part ||
        "keys" in part ||
        "since" in part
          ? null
          : part.voice,
      ),
  );
  const [voice = null] = voices;
  return voices.size === 1 ? voice : null;
}

/** The words in their speakers' faces, drawn by an Effect UI view with its builder `h`.
 * Seats that draw inline keycaps render `KeyPart` with `KeySequence`
 * (panel/panel-helpers.js, `statusNodes`); here a `KeyPart`
 * falls back to its spaced keys so `base/` stays below `dom/`. */
export const voicedNodes = <Msg>(h: Html.H<Msg>, words: Words) =>
  runOf(words).map((part) =>
    typeof part === "string"
      ? part
      : "inline" in part
        ? renderInline(h, part.inline)
        : "keys" in part
          ? part.keys.join(" ")
          : "since" in part
            ? h.span
                .class("lf-phrasing")
                .children(" · ", h.el("lf-age").attr("datetime", part.since))
            : h.span
                .class("lf-phrasing")
                .attr("data-lf-voice", part.voice)
                .children(part.text),
  );
