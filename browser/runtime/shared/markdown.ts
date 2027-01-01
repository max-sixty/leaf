/* Leaf's Markdown dialect: one reading of Markdown to HTML (`renderMarkdown`) and the
   source offset under a caret in a rendering (`markdownSourceOffset`). The server reads
   the same dialect (server/source/passages.ts), and the shared case files
   (`tests/*markdown*_cases.json`, `tests/message_html_cases.json`) hold the two to the
   same words.

   A renderer returns an HTML string, and `markdownBodyFragment` returns an inert
   fragment, which a view walks into Source (records/page-markdown.js, `markdownSource`). Each is safe for any source, since it
   shows a tag as the words that spell it, except `renderAuthoredMarkdown`, which keeps
   raw HTML; a Markdown file's reading, with its HTML, is the default package's
   `/widgets/markdown-file.js`. A destination the
   reading doesn't admit leaves its words and no link. `renderMarkdown` takes `links`
   (`MarkdownLinks`) to say how to write each link and picture (`{}` writes each as the
   source wrote it); a Leaf page's `markdownSource` (`/runtime/leaf.js`) applies
   the page's link and media rules automatically.

   The parser loads with this module, so every reading is a function of its source,
   ready the first time a view draws it. */
import {
  admittedUrl,
  createMarkdownDialect,
  parserItem,
  type YamlParser,
} from "./markdown-dialect.js";
import { alignText } from "./text-alignment.js";
import { MarkdownIt as Parser, taskLists } from "/vendor/markdown-it.esm.js";
import type { MarkdownIt, StateInline, Token } from "markdown-it";

/** How a host writes the links and pictures a reading admits. `link(href)` gives
 * attributes for a link's opening tag, an `href` among them taking the written one's
 * place. `picture(image)` gives the node to write for an image the reading built: the
 * image, changed or not, or an element holding it. The image stands in an inert
 * document, where the browser fetches nothing, so `picture` makes any element it adds
 * in `image.ownerDocument`: one from the live `document` would adopt the image there and
 * fetch its source. Only the markup of what `picture` returns is kept. */
export type MarkdownLinks = {
  link?: (href: string) => Record<string, string> | undefined;
  picture?: (image: HTMLImageElement) => Element;
};

type NativeToken = Token;
type LinkMatch = NonNullable<ReturnType<MarkdownIt["linkify"]["match"]>>[number];
type TokenSnapshot = {
  token: NativeToken;
  source: [number, number] | undefined;
  spellings: [number, number, string][];
};
type BeforeLink = {
  token: NativeToken;
  content: string;
  source: [number, number] | undefined;
  links: LinkMatch[];
};
export type TokenSource = {
  source?: [number, number];
  sourceAt?: number;
  indent?: number;
  spelled?: [number, number, string][];
  markers?: [number, number, number][];
  sourceContent?: string;
  url?: string | null;
  beforeJoin?: TokenSnapshot[];
  beforeLinks?: BeforeLink[];
  aligns?: string[];
};

// What a person writes on a page, a message or a draft's body, keeps the line breaks and
// spaces its writer typed, and reads neither a line's leading spaces as code nor a `---`
// under a line as a heading's underline, since a person typing rarely means either. A
// fence is its one way to write code, and the words on its opening line are that code's
// first line, unless one word names the language of the code below (`fence_words`). A
// line also says by its own start which block it opens or stands in (`line_start`).
// Two or more underscores together are words, so a name such as `__init__` stays as
// typed, and only `**` makes bold (`underscores`). A backslash at a line's end is one of
// its words, as in `C:\temp\`, since the line breaks without it (`line_backslash`).
// A Markdown file (`/widgets/markdown-file.js`) reads as CommonMark and GitHub render
// one: a soft line break is a space, since a file's lines wrap for its editor rather than
// its reader, four spaces after a blank line open code, a line of `=` or `-` underlines a
// heading, and the YAML front matter it opens with is a table (`frontMatter`).
export const renderMarkdown = (
  text: string,
  links: MarkdownLinks = {},
  block?: FencedBlock,
) => dialect().render(text, { links, block });
/** What the view drawing rendered Markdown adds to the `pre` of each fenced block in
 *  turn, such as the attribute its Copy finds it by (records/block-controls.js). */
type FencedBlock = () => Readonly<Record<string, string>>;
/** `text` as HTML that shows it as written, as the renderer escapes a text token. */
export const escapeMarkup = (text: string) => dialect().utils.escapeHtml(text);
// An agent's message holding HTML (`html` on its served message) reads as a message
// that keeps the raw HTML in it, which its caller draws through the sanitizer
// (records/thread/messages.js, `authoredFragment`). Every other reading shows a tag as
// the words that spell it. The HTML reads by CommonMark's rules, as GitHub reads a
// comment's, which agents already write to. Rejected: a widget's block running past
// blank lines to its closing tag, and a `<code>` holding its words as written, since no
// author knows either rule from Markdown.
export const renderAuthoredMarkdown = (text: string, links: MarkdownLinks) =>
  (authored ??= makeMarkdown({ html: true })).render(text, { links });
// A Markdown body's reading (`renderMarkdown`) as an inert fragment, which the page and a
// draft walk into Source (records/page-markdown.js, `markdownSource`).
export function markdownBodyFragment(text: string): DocumentFragment {
  const parsed = document.createElement("template");
  parsed.innerHTML = renderMarkdown(text);
  return parsed.content;
}
// The words a user sees in rendered Markdown, for a surface that shows them as plain
// text: an excerpt, a label, a passage. With `imageAlt`, an image counts as the words
// its control is named by, its alt text, else Image.
function renderedWords(html: string, imageAlt: boolean = false) {
  const parsed = document.createElement("template");
  parsed.innerHTML = html;
  return fragmentWords(parsed.content, imageAlt);
}

/** Replace each `<img>` in a disposable fragment with its trimmed `alt` text (or
 *  `"Image"`), creating text nodes in the fragment's own inert document. */
export function replaceImagesWithAlt(fragment: DocumentFragment | HTMLElement) {
  const doc = fragment.ownerDocument;
  for (const image of fragment.querySelectorAll("img"))
    image.replaceWith(doc.createTextNode(image.alt.trim() || "Image"));
}

// Read a disposable fragment so excerpts and caret coordinates count the same
// semantic breaks, including a break with no formatting text node after it.
export function fragmentWords(
  fragment: DocumentFragment | HTMLElement,
  imageAlt: boolean = false,
) {
  const doc = fragment.ownerDocument;
  for (const br of fragment.querySelectorAll("br"))
    br.replaceWith(doc.createTextNode("\n"));
  if (imageAlt) replaceImagesWithAlt(fragment);
  return fragment.textContent;
}
export const renderInlineMarkdown = (text: string) =>
  dialect().renderInline(text, { links: {} });

const characters = new Intl.Segmenter(undefined, { granularity: "grapheme" });
// Align within the parser's declared block span, rather than reimplement its block
// normalization. That normalization can both remove prefixes and expand a tab into
// spaces. The shared lossless aligner maps either transformation back to source.
function inlineSourcePositions(
  source: string,
  raw: string,
  at: number,
  limit: number,
  cell: boolean,
) {
  // A verbatim block ends with its words, past the opening markers. A cell's words are
  // the first on its row past the cell before it, spelled with a `\` before each `|`:
  // the table reads `\|` as a pipe in a cell's words, and a bare `|` as one between
  // cells.
  const span = source.slice(at, limit);
  const spelled = cell ? raw.replaceAll("|", "\\|") : raw;
  const start =
    at + (cell ? span.indexOf(spelled) : span.trimEnd().length - raw.length);
  if (start >= at && source.startsWith(spelled, start)) {
    const positions = [start];
    let sourceAt = start;
    for (let i = 0; i < raw.length; i++)
      positions.push((sourceAt += cell && raw[i] === "|" ? 2 : 1));
    return positions;
  }
  // Even an empty inline token has one boundary.
  const positions = [at];
  let sourceAt = at;
  let inlineAt = 0;
  for (const run of alignText(source.slice(at, limit), raw, characters, Infinity)) {
    if (run.kind === "delete") sourceAt += run.text.length;
    else {
      for (let i = 0; i < run.text.length; i++) {
        positions[inlineAt++] = sourceAt;
        if (run.kind === "same") sourceAt++;
      }
      positions[inlineAt] = sourceAt;
    }
  }
  return positions;
}

const isInlineToken = (
  token: NativeToken,
): token is NativeToken & {
  type: "inline";
  children: NativeToken[];
  map: [number, number];
} => token.type === "inline";
/** After source_content, inline tokens carry their original words through the remaining core passes. */
const isPositionedInline = (
  token: NativeToken,
): token is NativeToken & {
  type: "inline";
  children: NativeToken[];
  map: [number, number];
  lfSource: TokenSource & { sourceContent: string };
} => token.type === "inline";
const hasSourceSpan = (
  token: NativeToken,
): token is NativeToken & { lfSource: TokenSource & { source: [number, number] } } =>
  token.lfSource?.source !== undefined;

const isBeforeLinkifiedInline = (
  token: NativeToken,
): token is NativeToken & {
  type: "inline";
  children: NativeToken[];
  lfSource: TokenSource & { beforeLinks: BeforeLink[] };
} => token.type === "inline";
const isBeforeJoinedInline = (
  token: NativeToken,
): token is NativeToken & {
  type: "inline";
  children: NativeToken[];
  lfSource: TokenSource & { beforeJoin: TokenSnapshot[] };
} => token.type === "inline";

// Native parser tokens, each located in the exact source. Opening inline tokens carry
// the paired construct's whole span and the span of its words for editor decoration.
// Native block rules record markers before container prefixes are restored. Their
// line-relative spans survive newline normalization when mapped onto the source.
export type PlacedToken = {
  token: Token;
  from: number;
  to: number;
  markers?: [number, number][] | undefined;
  content?: [number, number];
  words?: string | null;
  spelled?: [number, number, string][];
};
/** Source metadata supplied by the native block producers and the completed placement pass. */
export type BlockPlacement = {
  heading_open: { markers: [number, number][] };
  fence: { markers: [number, number][] };
  blockquote_open: { markers: [number, number][] };
  // Each cell's source between its `|`s, as the row's split found it, cells past the
  // head's count included.
  tr_open: { markers: [number, number][] };
  list_item_open: {
    markers: [[number, number], ...[number, number][]];
    token: NativeToken & { lfSource: TokenSource & { indent: number } };
  };
};
export const isBlockPlacement = <K extends keyof BlockPlacement>(
  placed: PlacedToken,
  type: K,
): placed is PlacedToken & BlockPlacement[K] & { token: NativeToken & { type: K } } =>
  placed.token.type === type;

/** @param file given for a source that reads as a Markdown file with its HTML: the YAML
 *   parser it is drawn with (`markdownFileFragment`), or null in an editor */
export function placedMarkdownTokens(
  source: string,
  file?: YamlParser | null,
): PlacedToken[] {
  const tokens = markdownTokens(source, file);
  const starts = [0];
  for (let at = 0; at < source.length; at++) {
    if (source[at] === "\r" && source[at + 1] === "\n") at++;
    if (source[at] === "\r" || source[at] === "\n") starts.push(at + 1);
  }
  starts.push(source.length);
  const found: PlacedToken[] = [];
  // The blockquotes and list items open around the token, outermost first. Only their
  // markers can stand on an inline's first line, so an inline reads these rather than
  // every block placed before it, and of each only the markers past the lines already
  // read (`passed`).
  const open: { block: PlacedToken | null; passed: number }[] = [];
  let inlineAt = 0;
  let previous: NativeToken | undefined;
  let row: [number, number] | null = null;
  for (const token of tokens) {
    const before = previous;
    previous = token;
    if (token.type === "tr_open") row = token.map;
    // A table cell's words name no lines of their own; they stand on their row's.
    const map = token.map ?? (isPositionedInline(token) ? row : null);
    const from = map ? parserItem(starts, map[0]) : 0;
    const to = map ? parserItem(starts, map[1]) : source.length;
    if (!isPositionedInline(token)) {
      // Every block the parser maps is placed: an opening, a block it emits whole,
      // and a link's definition, which the field's parser keeps (`markdownTokens`).
      const placed: PlacedToken | null = token.map
        ? {
            token,
            from,
            to,
            markers: token.lfSource?.markers?.map(([line, a, b]) => [
              parserItem(starts, line) + a,
              parserItem(starts, line) + b,
            ]),
            // A block of HTML shows the words its source draws (`htmlText`). The
            // white space around them belongs to no word, and a caret just past it
            // stands at the next block's first word, not at this block's end.
            words: token.nesting
              ? null
              : token.type === "html_block"
                ? htmlText(token.content).text.trim()
                : token.content,
          }
        : null;
      if (placed) found.push(placed);
      if (token.type === "blockquote_open" || token.type === "list_item_open")
        open.push({ block: placed, passed: 0 });
      else if (token.type === "blockquote_close" || token.type === "list_item_close")
        open.pop();
      continue;
    }
    // Container prefixes precede the inline words; a list marker is not emphasis.
    let wordsAt = Math.max(from, inlineAt);
    if (map)
      for (const holder of open) {
        const markers = holder.block?.markers ?? [];
        while ((markers[holder.passed]?.[0] ?? Infinity) < from) holder.passed++;
        const end = parserItem(starts, map[0] + 1);
        for (let at = holder.passed; (markers[at]?.[0] ?? end) < end; at++) {
          const [a, b] = parserItem(markers, at);
          if (a >= wordsAt && b > wordsAt) wordsAt = b;
        }
      }
    const positions = inlineSourcePositions(
      source,
      token.lfSource.sourceContent,
      wordsAt,
      to,
      before?.type === "td_open" || before?.type === "th_open",
    );
    const stack: (PlacedToken & { content: [number, number] })[] = [];
    for (const child of token.children) {
      if (!hasSourceSpan(child)) continue;
      let [a, b] = child.lfSource.source;
      if (child.nesting === 1) {
        if (child.markup && child.markup !== "linkify" && child.markup !== "autolink")
          a = b - child.markup.length;
        const placed: PlacedToken & { content: [number, number] } = {
          token: child,
          from: parserItem(positions, a),
          to: parserItem(positions, b),
          content: [parserItem(positions, b), parserItem(positions, b)],
        };
        found.push(placed);
        stack.push(placed);
      } else if (child.nesting === -1) {
        const placed = stack.pop();
        if (!placed) continue;
        if (child.markup && child.markup !== "linkify" && child.markup !== "autolink")
          b = a + child.markup.length;
        placed.to = parserItem(positions, b);
        placed.content[1] = parserItem(positions, a);
      } else {
        found.push({
          token: child,
          from: parserItem(positions, a),
          to: parserItem(positions, b),
          words:
            child.type === "softbreak" || child.type === "hardbreak"
              ? "\n"
              : child.type === "image"
                ? admittedUrl(child.attrGet("src"), location.href) !== null
                  ? ""
                  : renderedWords(
                      renderInlineMarkdown(
                        source.slice(
                          parserItem(positions, a),
                          parserItem(positions, b),
                        ),
                      ),
                    )
                : child.type === "html_inline"
                  ? ""
                  : child.content,
          spelled: (child.lfSource.spelled ?? []).map(([from, to, shown]) => [
            parserItem(positions, from),
            parserItem(positions, to),
            shown,
          ]),
        });
      }
    }
    inlineAt = parserItem(positions, positions.length - 1);
  }
  return found;
}

// Locate a rendered caret in the parser's leaf token, then align only that token's
// exact source and rendered text. The history diff's bounded whole-document alignment
// is unsuitable here: its deliberate coarse replacement must never send a caret to
// the end of a long formatted document. Token placement gives an ordered source span;
// the local exact alignment handles omitted delimiters, entities and escapes. `body`
// holds the rendering of `source`: a body's (`renderMarkdown`), or with `file`, the YAML
// parser it was read with, a Markdown file's (`markdownFileFragment`). Placement parses
// the source as that rendering did, so a file's HTML's words, and the Markdown it wraps,
// stand in the order drawn.
export function markdownSourceOffset(
  body: HTMLElement,
  source: string,
  node: Node,
  offset: number,
  file?: YamlParser,
) {
  if (!body.contains(node)) return null;
  const range = document.createRange();
  range.selectNodeContents(body);
  const shown = fragmentWords(range.cloneContents());
  range.setEnd(node, offset);
  const aim = fragmentWords(range.cloneContents()).length;
  let shownAt = 0;
  let sourceEnd = 0;
  for (const placed of placedMarkdownTokens(source, file)) {
    const { token, from, to } = placed;
    if (token.nesting) continue;
    const words = placed.words;
    if (!words) continue;
    const start = shown.indexOf(words, shownAt);
    if (start < 0) continue;
    if (aim < start) return from;
    if (aim <= start + words.length) {
      // A fence's code starts after its opening marker, which holds the language, so a
      // language never aligns with the code's first word, as `sh` can in a fence of shell
      // commands, while words the opening line holds as code (`fence_words`) do.
      const begin = isBlockPlacement(placed, "fence")
        ? parserItem(placed.markers, 0)[1]
        : from;
      // A block of HTML aligns its words with what its source draws (`htmlText`), so a
      // word never lands in a tag's attribute or a comment. A caret where markup
      // stands between two characters takes the side of the text it is in: the next
      // character's at a text's start, else the previous one's.
      const drawn =
        token.type === "html_block"
          ? htmlText(source.slice(begin, to))
          : placed.spelled?.length
            ? spelledText(source, begin, to, placed.spelled)
            : false;
      const text = drawn ? drawn.text : source.slice(begin, to);
      const place = (index: number) =>
        begin +
        (!drawn
          ? index
          : offset === 0 && index < drawn.starts.length
            ? parserItem(drawn.starts, index)
            : index > 0
              ? parserItem(drawn.ends, index - 1)
              : 0);
      let index = 0;
      let tokenAt = start;
      for (const run of alignText(text, words, characters, Infinity)) {
        if (run.kind === "delete") index += run.text.length;
        else {
          if (aim <= tokenAt + run.text.length)
            return place(index + (run.kind === "same" ? aim - tokenAt : 0));
          tokenAt += run.text.length;
          if (run.kind === "same") index += run.text.length;
        }
      }
      return to;
    }
    shownAt = start + words.length;
    sourceEnd = to;
  }
  return sourceEnd;
}

// The words an inline token draws once its escapes and entities (`placed.spelled`)
// resolve, with each drawn character's start and end offset from `begin`, so aligning
// `words` against source never matches a character inside an entity's spelling (as the
// `s` in `sparkjoy&rsquo;s` would against `&rsquo;`).
function spelledText(
  source: string,
  begin: number,
  to: number,
  spelled: readonly [number, number, string][],
): { text: string; starts: number[]; ends: number[] } {
  let text = "";
  const starts: number[] = [];
  const ends: number[] = [];
  let at = begin;
  const plain = (until: number) => {
    for (; at < until; at++) {
      text += source.charAt(at);
      starts.push(at - begin);
      ends.push(at + 1 - begin);
    }
  };
  for (const [a, b, shown] of spelled) {
    if (a < at || b > to) continue;
    plain(a);
    for (let i = 0; i < shown.length; i++) {
      text += shown.charAt(i);
      starts.push(a - begin);
      ends.push(b - begin);
    }
    at = b;
  }
  plain(to);
  return { text, starts, ends };
}

// The pieces HTML's tokenizer reads, each at the scan's place: a comment, declaration or
// stray `</`; a tag up to its attributes; one attribute, whose value alone opens a quote;
// and a character, reference or line ending.
const COMMENT = /<!--(?:-?>|[^]*?(?:--!?>|$))|<(?:[!?]|\/(?=[^a-zA-Z]))[^>]*>?/y;
const TAG = /<(\/?)([a-zA-Z][^\t\n\f\r />]*)/y;
const ATTRIBUTE =
  /[\t\n\f\r /]+|=?[^\t\n\f\r />=]*(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"[^"]*"?|'[^']*'?|[^\t\n\f\r >]*))?/y;
const TEXT = /&(?:#\d+|#[xX][\da-fA-F]+|[a-zA-Z][a-zA-Z\d]*);?|\r\n?|[^]/y;
// Rawtext and non-rendered RCDATA elements whose bodies draw no visible words.
const HIDES = new Set([
  "script",
  "style",
  "title",
  "xmp",
  "iframe",
  "noembed",
  "noframes",
  "noscript",
]);

// The words a span of HTML source draws, as a rendering's words read them
// (`fragmentWords`): its text outside markup, each character reference as what the
// browser reads it as, each line ending as a newline, and a `<br>`, which a browser
// also reads `</br>` as, as a line break. Non-rendered rawtext/RCDATA bodies (`HIDES`)
// are skipped, and `<textarea>` decodes entities without parsing child tags. For each
// character of `text`, `starts` holds where in the span it starts and `ends` where it
// ends, so a caret between two characters can stand on either one's line, wherever markup
// puts the other.
function htmlText(span: string): { text: string; starts: number[]; ends: number[] } {
  let text = "";
  const starts: number[] = [];
  const ends: number[] = [];
  const read = (words: string, start: number, end: number) => {
    text += words;
    for (let at = 0; at < words.length; at++) {
      starts.push(start);
      ends.push(end);
    }
  };
  let at = 0;
  const next = (piece: RegExp) => {
    piece.lastIndex = at;
    const found = piece.exec(span);
    if (found) at = piece.lastIndex;
    return found;
  };
  // The element whose content the scan is in, which only its own end tag ends.
  let within = "";
  while (at < span.length) {
    const start = at;
    if (!within && next(COMMENT)) continue;
    const [, closing, name = ""] = next(TAG) ?? [];
    const tag = name.toLowerCase();
    if (tag && (!within || (closing && tag === within && at < span.length))) {
      while (at < span.length && span[at] !== ">") next(ATTRIBUTE);
      const closed = at++ < span.length;
      if (within) within = "";
      else if (closed && tag === "br") read("\n", start, at);
      else if (closed && !closing && (HIDES.has(tag) || tag === "textarea"))
        within = tag;
      continue;
    }
    at = start;
    if (HIDES.has(within)) {
      const lt = span.indexOf("<", at + 1);
      at = lt < 0 ? span.length : lt;
      continue;
    }
    const found = next(TEXT)![0];
    if (found.length > 1 && found.startsWith("&")) {
      read(parsedMarkup(found).textContent, start, at);
    } else read(found.startsWith("\r") ? "\n" : found, start, at);
  }
  return { text, starts, ends };
}

// One template reads each small piece of markup in turn. It is made on the first, since an
// app that renders on a server imports this module where there is no document.
let probe: HTMLTemplateElement | undefined;
function parsedMarkup(markup: string): DocumentFragment {
  probe ??= document.createElement("template");
  probe.innerHTML = markup;
  return probe.content;
}
function renderedElement(markup: string, tag: string) {
  const element = parsedMarkup(markup).firstElementChild;
  if (!element || element.localName !== tag)
    throw new Error(`leaf: Markdown renderer did not produce its ${tag} element`);
  return element;
}

// Native Markdown tokens are the editor's reading, too. Link admission annotates the
// opening token before it reaches either renderer, so both draw the same safe label.
const positioned: Map<YamlParser | null | undefined, MarkdownIt> = new Map();
function markdownTokens(text: string, file: YamlParser | null | undefined) {
  let parser = positioned.get(file);
  if (!parser) {
    parser = makeMarkdown({ file });
    // The field reads the lines a link's definition stands on from the block the
    // parser reads it as, before it drops the definitions from its tokens.
    parser.core.ruler.disable("strip_references");
    sourcePositions(parser);
    positioned.set(file, parser);
  }
  return parser.parse(text, {});
}

// Source spans are recorded where the parser consumes them, before its presentation
// passes join text tokens or recognize bare links. No second Markdown grammar lives
// here: the same native rules decide the renderer's constructs and the editor's.
function sourcePositions(markdown: MarkdownIt) {
  const NativeState = markdown.inline.State;
  markdown.inline.State = class extends NativeState {
    sourcePendingFrom: number | null = null;
    pushPending() {
      const from = this.sourcePendingFrom ?? this.pos - this.pending.length;
      const to = from + this.pending.length;
      const token = super.pushPending();
      token.lfSource = { ...token.lfSource, source: [from, to] };
      this.sourcePendingFrom = null;
      return token;
    }
    push(...args: Parameters<StateInline["push"]>) {
      const token = super.push(...args);
      token.lfSource = { ...token.lfSource, sourceAt: this.pos };
      return token;
    }
  };
  const nativeRules = markdown.inline.ruler.getRules.bind(markdown.inline.ruler);
  type InlineRule = (state: StateInline, silent: boolean) => boolean;
  const wrapped: WeakMap<InlineRule, InlineRule> = new WeakMap();
  markdown.inline.ruler.getRules = (chain) =>
    nativeRules(chain).map((rule) => {
      const known = wrapped.get(rule);
      if (known) return known;
      const instrumented: InlineRule = (state, silent) => {
        const from = state.pos;
        const pendingFrom = from - state.pending.length;
        if (!silent && !state.pending) state.sourcePendingFrom = from;
        const count = state.tokens.length;
        const ok = rule(state, silent);
        if (!ok || silent) return ok;
        const emitted = state.tokens.slice(count).filter(
          (
            token,
          ): token is NativeToken & {
            lfSource: TokenSource & { sourceAt: number };
          } => !token.lfSource?.source,
        );
        let delimiterAt = from;
        for (const token of emitted) {
          let span: [number, number] = [from, state.pos];
          if (token.type === "text" && emitted.every((item) => item.type === "text")) {
            span = [delimiterAt, delimiterAt + token.content.length];
            delimiterAt = span[1];
          } else if (token.type === "link_open") {
            span = [from, token.lfSource.sourceAt];
          } else if (token.type === "link_close") {
            span = [token.lfSource.sourceAt, state.pos];
          }
          // A bare URL's inline rule starts at its colon, with the scheme still pending.
          if (
            token.markup === "linkify" ||
            (emitted.some((item) => item.markup === "linkify") && token.type === "text")
          ) {
            const kept = state.tokens
              .slice(count)
              .find((item) => !emitted.some((emitted) => emitted === item));
            const start = kept?.lfSource?.source?.[1] ?? pendingFrom;
            span =
              token.type === "link_open"
                ? [start, start]
                : token.type === "link_close"
                  ? [state.pos, state.pos]
                  : [start, state.pos];
          } else if (emitted.some((item) => item.markup === "autolink")) {
            span =
              token.type === "link_open"
                ? [from, from + 1]
                : token.type === "link_close"
                  ? [state.pos - 1, state.pos]
                  : [from + 1, state.pos - 1];
          } else if (token.type === "hardbreak" && state.src[from] === "\n") {
            // The newline rule consumes its trailing-space marker from pending text.
            let start = from;
            while (state.src[start - 1] === " ") start--;
            span = [start, state.pos];
          }
          token.lfSource = {
            ...token.lfSource,
            source: span,
            spelled:
              token.type === "text_special" && token.content !== token.markup
                ? [[...span, token.content]]
                : token.type === "hardbreak" && state.src[span[0]] === "\\"
                  ? [[span[0], span[0] + 1, ""]]
                  : [],
          };
        }
        return ok;
      };
      wrapped.set(rule, instrumented);
      return instrumented;
    });
  // Joining is a parser optimization. Preserve the first source coordinate when it
  // merges several native text tokens into their final survivor.
  const keepJoined = (before: TokenSnapshot[], after: NativeToken[]) => {
    const alive = new Set(after);
    let first: [number, number] | null = null;
    let spelled: [number, number, string][] = [];
    for (const { token, source, spellings } of before) {
      spelled.push(...spellings);
      // Emphasis combines two delimiter tokens and erases the spare text token.
      // Its source delimiter must not become part of the following joined words.
      if (source && !first && (token.type !== "text" || token.content)) first = source;
      if (alive.has(token)) {
        if (source && first && token.type === "text")
          token.lfSource = { ...token.lfSource, source: [first[0], source[1]] };
        if (token.lfSource) token.lfSource.spelled = spelled;
        first = null;
        spelled = [];
      }
    }
  };
  const snapshot = (tokens: NativeToken[]): TokenSnapshot[] =>
    tokens.map((token) => ({
      token,
      source: token.lfSource?.source,
      spellings: token.lfSource?.spelled ?? [],
    }));
  const secondRules = markdown.inline.ruler2.getRules.bind(markdown.inline.ruler2);
  markdown.inline.ruler2.getRules = (chain) =>
    secondRules(chain).map((rule) => (state) => {
      const before = snapshot(state.tokens);
      rule(state);
      keepJoined(before, state.tokens);
    });
  markdown.core.ruler.after("inline", "source_content", (state) => {
    for (const token of state.tokens)
      if (isInlineToken(token))
        token.lfSource = { ...token.lfSource, sourceContent: token.content };
  });
  markdown.core.ruler.before("linkify", "source_before_linkify", (state) => {
    for (const token of state.tokens)
      if (isPositionedInline(token)) {
        let inLink = 0;
        token.lfSource.beforeLinks = token.children.map((child, index) => {
          if (child.type === "link_open") inLink++;
          else if (child.type === "link_close") inLink--;
          let source = child.lfSource?.source;
          if (!inLink && source && child.type === "text" && child.content) {
            // Task-list presentation removes its checkbox prefix from the text token.
            // Retain the exact words' source, before linkify splits or normalizes them.
            const raw = token.lfSource.sourceContent.slice(source[0], source[1]);
            const box = token.children[index - 1];
            // `markdown-it-task-lists` slices the 3-character checkbox (`[ ]`/`[x]`/`[X]`)
            // from the start of the text token; checking from offset 3 avoids matching
            // the space inside `[ ]` when the remaining text is `" "` before inline markup.
            const at =
              box?.type === "html_inline" &&
              /^\[[ xX]\] /.test(raw) &&
              raw.startsWith(child.content, 3)
                ? 3
                : raw.indexOf(child.content);
            if (at < 0) throw new Error("leaf: Markdown text token lost its source");
            if (at && box?.type === "html_inline")
              box.lfSource = { source: [source[0], source[0] + at] };
            source = [source[0] + at, source[0] + at + child.content.length];
            child.lfSource = { ...child.lfSource, source };
          }
          return {
            token: child,
            content: child.content,
            source,
            links:
              !inLink && child.type === "text"
                ? (markdown.linkify.match(child.content) ?? [])
                : [],
          };
        });
      }
  });
  markdown.core.ruler.after("linkify", "source_after_linkify", (state) => {
    for (const inline of state.tokens)
      if (isBeforeLinkifiedInline(inline)) {
        const before = inline.lfSource.beforeLinks;
        let at = 0;
        let textAt = 0;
        let link: LinkMatch | null = null;
        for (const token of inline.children) {
          if (token.lfSource?.source || before[at]?.token === token) {
            while (at < before.length && parserItem(before, at).token !== token) at++;
            at++;
            textAt = 0;
            link = null;
            continue;
          }
          if (textAt === before[at]?.content.length && token.type !== "link_close") {
            at++;
            textAt = 0;
          }
          const original = before[at];
          if (!original?.source) continue;
          let span: [number, number];
          if (token.type === "link_open") {
            link =
              original.links.find(
                (match) =>
                  match.index >= textAt &&
                  markdown.normalizeLink(match.url) === token.attrGet("href"),
              ) ?? null;
            if (!link) throw new Error("leaf: Markdown autolink lost its source");
            textAt = link.index;
            span = [textAt, textAt];
          } else if (token.type === "link_close") {
            if (!link)
              throw new Error("leaf: Markdown autolink closed without its source");
            textAt = link.lastIndex;
            span = [textAt, textAt];
            link = null;
          } else if (link) {
            span = [link.index, link.lastIndex];
            textAt = link.lastIndex;
          } else {
            const from = original.content.indexOf(token.content, textAt);
            if (from < 0)
              throw new Error("leaf: Markdown linkified text lost its source");
            textAt = from + token.content.length;
            span = [from, textAt];
          }
          token.lfSource = {
            ...token.lfSource,
            source: [original.source[0] + span[0], original.source[0] + span[1]],
          };
        }
        Reflect.deleteProperty(inline.lfSource, "beforeLinks");
      }
  });
  markdown.core.ruler.before("text_join", "source_before_join", (state) => {
    for (const token of state.tokens)
      if (isPositionedInline(token))
        token.lfSource.beforeJoin = snapshot(token.children);
  });
  markdown.core.ruler.after("text_join", "source_after_join", (state) => {
    for (const token of state.tokens)
      if (isBeforeJoinedInline(token)) {
        keepJoined(token.lfSource.beforeJoin, token.children);
        Reflect.deleteProperty(token.lfSource, "beforeJoin");
      }
  });
}

// A render's `links` ride in the parser's per-render `env`, which markdown-it hands
// every rule, the nested renders of an image's label included.
const linksOf = (env: unknown): MarkdownLinks | undefined =>
  (env as { links?: MarkdownLinks } | undefined)?.links;

// The parser for a reading (`renderMarkdown`, `renderAuthoredMarkdown`, and a Markdown
// `file`'s, `markdownFileFragment`), configured by the shared dialect (`markdown-dialect.js`).
export function makeMarkdown({
  file,
  html,
}: { file?: YamlParser | null | undefined; html?: boolean } = {}) {
  return createMarkdownDialect({
    Parser,
    taskLists,
    baseUrl: location.href,
    renderedWords,
    file,
    html,
    wrapPicture: (markup, env) => {
      const picture = linksOf(env)?.picture;
      // The image stands in the parser's inert template document, where its source
      // isn't fetched, and only the markup of what `picture` returns is kept.
      return picture
        ? picture(renderedElement(markup, "img") as HTMLImageElement).outerHTML
        : markup;
    },
  });
}

// The parsers, each made as a reading first asks for it.
let written: MarkdownIt | undefined;
let authored: MarkdownIt | undefined;
const dialect = () => (written ??= makeMarkdown());
