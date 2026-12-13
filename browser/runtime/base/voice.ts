/* Who says each word a seat shows about the work (glossary.md, "Reader-facing words").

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
   that also carries the agent's words, where Leaf says them (glossary.md,
   "Reader-facing words"; panel/field-readings.js). An empty box's
   words are Leaf's, each ending in an ellipsis: a comment box's Reply… or Comment…
   (`REPLY_HINT`, `COMMENT_HINT`), and a search's prompt, such as Find text…, which
   every search box marks as Leaf's.
   So a seat never decides a voice: each word reaches it with its speaker, or as the
   interface's own. */
import type { Html } from "/vendor/effect-ui.js";

// What an empty comment box says, in every box, at rest and with the caret in, in
// Leaf's voice. The user chose these, with the ellipsis a box that prompts for words
// may carry and the italic of words the agent didn't write, over Reply and Comment in
// the interface's own face.
export const COMMENT_HINT = "Comment…";
export const REPLY_HINT = "Reply…";
export const REOPEN_HINT = "Reply to reopen…";

export type Voice = "agent" | "leaf";
/** A word said, and who says it. */
export type Said = { readonly text: string; readonly voice: Voice };
/** A key sequence shown inline as standard keycaps (`KeySequence`). */
export type KeyPart = { readonly keys: readonly string[] };
/** How long ago a moment was, which a seat draws after the word it dates, set off by a
 * middle dot, as Leaf's own ticking age (`lf-age`, age.js), and a reading of the words
 * as one line leaves out whole. */
export type AgePart = { readonly since: string };
/** One stop of a walk as its pip marks it, in Leaf's marks (tokens.css, "Leaf's own
 *  marks"): what it is (`mark`), one waiting on the user, an open thread whose move is
 *  the agent's or no one's, a draft the user hasn't sent, or a settled thread a draft
 *  keeps on the walk; whether it holds news the user hasn't read; and whether the agent
 *  works on it now. */
export type StopMark = {
  readonly mark: "user" | "thread" | "draft" | "settled";
  readonly unread: boolean;
  readonly working: boolean;
};
/** A walk's stops as a pip each, in the list's order, the one the user is at (`at`,
 *  from 0) ringed (records/walk-position.js, `walkStops`). The words of the walk's
 *  position follow it, so a reading of the words as one line leaves it out whole, and
 *  a reader who can't see it hears those words. */
export type StopsPart = { readonly stops: readonly StopMark[]; readonly at: number };
export type WordPart = string | Said | KeyPart | AgePart | StopsPart;
/** What a seat shows: the interface's own words, one part said, keycaps, or a run of them. */
export type Words = WordPart | readonly WordPart[];

export const saidBy = (voice: Voice, text: string): Said =>
  Object.freeze({ text, voice });
export const agentSays = (text: string) => saidBy("agent", text);
export const leafSays = (text: string) => saidBy("leaf", text);
export const keyWords = (keys: readonly string[]): KeyPart =>
  Object.freeze({ keys: Object.freeze([...keys]) });
export const ageSince = (since: string): AgePart => Object.freeze({ since });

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
        : "keys" in part
          ? part.keys.join(" ")
          : "since" in part || "stops" in part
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
          : "keys" in part || "since" in part || "stops" in part
            ? ""
            : part.text,
      )
      .map((part) =>
        typeof part === "string" || "keys" in part || "since" in part || "stops" in part
          ? null
          : part.voice,
      ),
  );
  const [voice = null] = voices;
  return voices.size === 1 ? voice : null;
}

/** A walk's stops as pips (`StopsPart`), each marked for the theme to colour
 *  (floating-panel.css), with news's one dot on a stop holding unread news, and hidden
 *  from assistive technology, which hears the position's words after them. */
const stopNodes = <Msg>(h: Html.H<Msg>, part: StopsPart) =>
  h.span
    .class("lf-stops")
    .attr("aria-hidden", "true")
    .attr("style", `--lf-stops: ${part.stops.length}`)
    .children(
      part.stops.map((stop, index) =>
        h.span
          .class("lf-stop")
          .attr("data-lf-stop", stop.mark)
          .attr("data-lf-current", index === part.at ? "" : undefined)
          .attr("data-lf-working", stop.working ? "" : undefined)
          .children(
            stop.unread
              ? h.span
                  .class("lf-unread-dot")
                  .attr("data-lf-turn", stop.mark === "user" ? "user" : undefined)
              : null,
          ),
      ),
    );

/** The words in their speakers' faces, drawn by an Effect UI view with its builder `h`.
 * Seats that draw inline keycaps render `KeyPart` with `KeySequence`
 * (panel/panel-helpers.js, `statusNodes`); here a `KeyPart`
 * falls back to its spaced keys so `base/` stays below `dom/`. */
export const voicedNodes = <Msg>(h: Html.H<Msg>, words: Words) =>
  runOf(words).map((part) =>
    typeof part === "string"
      ? part
      : "keys" in part
        ? part.keys.join(" ")
        : "since" in part
          ? h.span.children(" · ", h.el("lf-age").attr("datetime", part.since))
          : "stops" in part
            ? stopNodes(h, part)
            : h.span.attr("data-lf-voice", part.voice).children(part.text),
  );
