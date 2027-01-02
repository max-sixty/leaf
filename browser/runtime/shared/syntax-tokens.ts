/* Code as tokens: the one tokenizing engine, its grammars, the language a block names,
   its shared CSS Custom Highlight handles, the line cuts a caller builds from what it
   returns, and the column a line's wrapped rows hang from. It reads nothing Leaf
   composes into a page, and a failure is the caller's to report. Leaf colors the
   page's own blocks itself (`highlightCode` in the package API), and `langForPath` there
   names the language a file path means, by the page's composed `$languages` table. */
import { isElement, isText } from "./shadow-tree.js";
import { syntaxLanguageNames, syntaxLanguages } from "./syntax-languages.js";

// The language a block of code names, by HTML's own convention for it: a class prefixed
// `language-` on the `<code>` (WHATWG, "The code element"), which every Markdown
// renderer writes, so a block written anywhere else needs no translation here. A widget
// whose body is data reads the `<code>` in its `<pre>`, and the class on the widget
// itself where it has none, as a document bound to a source has no `<pre>`. A grammar
// answers to its name and to each alias Shiki gives it (`syntaxLanguageNames`), and the
// grammar's name is returned. Any other name is null: it colors nothing, and the
// block stays the color of its ink, as it would on a page that colors nothing, where
// a block naming no language (undefined) may take a default, such as a Markdown
// preview's source. `math` names no grammar: it is a formula's LaTeX, which
// shared/formulas.js typesets.
const LANGUAGE_CLASS = /(?:^|\s)language-(\S+)/;
const classLanguageOf = (cls: string | null | undefined): string | null | undefined => {
  const name = cls?.match(LANGUAGE_CLASS)?.[1];
  if (!name) return undefined;
  return Object.hasOwn(syntaxLanguageNames, name) ? syntaxLanguageNames[name] : null;
};
/** @param block a `<code>`, or a widget whose body is a `<pre>` */
export const codeLanguage = (block: Element) => {
  const named = classLanguageOf(
    block.querySelector(":scope > pre > code")?.getAttribute("class"),
  );
  return named === undefined ? classLanguageOf(block.getAttribute("class")) : named;
};

type SourceCodeElement = Readonly<{
  tag: string;
  attrs: Readonly<Record<string, string>>;
  markup?: string | undefined;
  children: readonly (string | SourceCodeElement)[];
}>;

const preLanguageCache = new WeakMap<SourceCodeElement, string | null | undefined>();
const preCodeLanguage = (pre: SourceCodeElement): string | null | undefined => {
  if (preLanguageCache.has(pre)) return preLanguageCache.get(pre);
  let found: string | null | undefined;
  if (pre.markup !== undefined) {
    const scratch = document.createElement("pre");
    scratch.innerHTML = pre.markup;
    found = classLanguageOf(
      scratch.querySelector(":scope > code")?.getAttribute("class"),
    );
  } else {
    const code = pre.children.find(
      (node): node is SourceCodeElement =>
        typeof node !== "string" && node.tag === "code",
    );
    found = classLanguageOf(code?.attrs.class);
  }
  preLanguageCache.set(pre, found);
  return found;
};

/** Language declared on a widget's `<pre><code>` or host `class` in `Source` data:
 *  canonical grammar name, `null` for an unknown language, or `undefined` when none is
 *  declared (matching `codeLanguage`). */
export const sourceCodeLanguage = (
  attrs: Readonly<Record<string, string>> | undefined,
  children: readonly (string | SourceCodeElement)[] | undefined,
): string | null | undefined => {
  const pre = children?.find(
    (node): node is SourceCodeElement => typeof node !== "string" && node.tag === "pre",
  );
  const fromPre = pre ? preCodeLanguage(pre) : undefined;
  return fromPre === undefined ? classLanguageOf(attrs?.class) : fromPre;
};

// Ordinary code and Pierre's diffs share one Shiki engine and theme. Colors
// follow the page's scheme; generated spans never enter the authored source.
// The engine loads only for code, and each grammar only when it is requested.
let tokenizerReady: Promise<typeof import("/vendor/syntax.esm.js")> | undefined;
const tokenizer = () => (tokenizerReady ??= import("/vendor/syntax.esm.js"));
const languagesReady: Map<string, ReturnType<typeof tokenizer>> = new Map();

// Loads the engine and `lang`'s grammar, once, so a caller can load one ahead of the
// call that colors in it. The registry generates the literal import map. A missing
// language is a bundle mismatch, not a reason to silently color a declared language as
// plain text. An absent language prepares only the theme, for a diff of an unknown file
// type.
function loadSyntaxLanguage(lang: string | null | undefined) {
  if (!lang) return tokenizer();
  let ready = languagesReady.get(lang);
  if (!ready) {
    const load = syntaxLanguages[lang];
    if (!load)
      throw new Error(`no ${lang} grammar — rebuild syntax from registry.json`);
    ready = Promise.all([tokenizer(), load()]).then(async ([shared, grammar]) => {
      await shared.registerLanguage(lang, grammar.default);
      return shared;
    });
    languagesReady.set(lang, ready);
  }
  return ready;
}

interface SyntaxLanguageHandle {
  readonly themeName: string;
  readonly foreground: string;
  readonly maxLineLength: number;
}

export function ensureSyntaxLanguage(
  lang: string | null | undefined,
): Promise<SyntaxLanguageHandle> {
  return loadSyntaxLanguage(lang);
}

// Code as `{tokens, state}`: `tokens` is [{text, style}], a flat run in source order
// carrying Shiki's themed CSS declarations directly, whose CSS variables inherit the
// page's palette. A list rather than markup because callers paint different shapes from
// it: plain code and text documents paint CSS highlights over untouched text nodes,
// while lf-code interleaves the line spans it numbers. `lang` is a grammar's name, as
// `codeLanguage` and `langForPath` return one.
//
// `state` is the grammar state the source's last line ends in, and passed back as
// `state` it continues another source from there, so a long text colored a part at a
// time, each part from the state the part before it ended in, is colored as the whole
// text would be. Begun afresh, a part starting inside a docstring read its rest as code.
export async function syntax(
  source: string,
  lang: string,
  state?: SyntaxState,
): Promise<Tokenized> {
  return (await syntaxNow(lang)).tokenize(source, state);
}

// `syntax` for `lang` as a synchronous call, once its grammar has loaded, beside each
// declaration a token's style can hold (`declarations`, `[property, value]` pairs), for
// a caller that colors text as it lays it out and names each declaration once, as the
// file editor's highlighter does a line at a time.
export async function syntaxNow(lang: string): Promise<{
  readonly declarations: readonly (readonly [string, string])[];
  readonly tokenize: (source: string, state?: SyntaxState) => Tokenized;
}> {
  const shared = await loadSyntaxLanguage(lang);
  const tokenize = await shared.tokenizer(lang);
  return {
    declarations: shared.tokenDeclarations(),
    tokenize(source: string, state?: SyntaxState): Tokenized {
      const tokenized = tokenize(source, state as Parameters<typeof tokenize>[1]);
      // The vendored tokenizer's output is data entering, so it is checked once, here,
      // and indexed everywhere after: that the tokens partition the source exactly.
      // Three things rest on it — lf-code numbers its lines by counting newlines in
      // them, `highlight` and each note's `at` address those numbers, and the anchor pass reads
      // the spans as the text the file holds — and a dropped character slides all three
      // with nothing on screen saying so. Failing here fails the block soft to its plain
      // source, and the console error fails the render check, which is what puts it in
      // front of whoever can drop the language declaration.
      if (tokenized.tokens.map((t) => t.text).join("") !== source)
        throw new Error(`the ${lang} tokenizer did not return the source unchanged`);
      return tokenized;
    },
  };
}

type SyntaxStyle = {
  readonly color?: string | undefined;
  readonly bgColor?: string | undefined;
  readonly fontStyle?: string | number | undefined;
  readonly fontWeight?: string | undefined;
  readonly textDecoration?: string | undefined;
  readonly htmlStyle?: Readonly<Record<string, string>> | undefined;
  readonly htmlAttrs?: Readonly<Record<string, string>> | undefined;
};
type SyntaxToken = { readonly text: string; readonly style: SyntaxStyle };
type SyntaxState = {
  readonly lang: string;
  readonly theme: string;
  readonly themes: string[];
  readonly getInternalStack: (theme?: string) => unknown;
  readonly getScopes: (theme?: string) => string[] | undefined;
};
type Tokenized = {
  readonly tokens: SyntaxToken[];
  readonly state: SyntaxState | undefined;
};

// Each token color's CSS Custom Highlight, registered lazily in `CSS.highlights` as
// `${prefix}${var}`: `lf-token-<var>` for windowed text documents (`text-document.css`)
// and `lf-syntax-<var>` for plain code blocks (`marks.css`) and diffs (`diff-drawn.css`).
// Separate highlight sets keep windowed document scrolling independent of the rest of the
// page's code.
// A highlight carries only layout-free properties (css-highlight-api-1), so tokens keep
// their theme color without font style (browser/browser-support.md, "Font style in
// syntax highlights"). A token whose color is no `--lf-*` variable, or that has none,
// returns null. Priority -1 ranks under comment, pending and search marks
// (`comment-marks.js`, `page-search.js`), and above background-only washes
// (`lf-mark-lit`, `lf-suggestion.js`) so WebKit keeps syntax ink on top of those washes.
export function tokenHighlight(
  style: { color?: string | undefined },
  prefix = "lf-token-",
): Highlight | null {
  const color = style.color?.match(/^var\(--lf-([\w-]+)\)$/)?.[1];
  if (!color) return null;
  const name = `${prefix}${color}`;
  let highlight = CSS.highlights.get(name);
  if (!highlight) {
    highlight = Object.assign(new Highlight(), { priority: -1 });
    CSS.highlights.set(name, highlight);
  }
  return highlight;
}

/** Non-empty text nodes under `parent` in tree order, matching `textContent`. */
export function textNodes(parent: Node, out: Text[] = []): Text[] {
  for (let node = parent.firstChild; node; node = node.nextSibling) {
    if (isText(node)) {
      if (node.data.length) out.push(node);
    } else if (isElement(node)) {
      textNodes(node, out);
    }
  }
  return out;
}

export const SYNTAX_HIGHLIGHT_PREFIX = "lf-syntax-";

export type PaintedRange = readonly [Highlight, StaticRange];

/** Paints `tokens` over the text under `parent`, which they spell in order, registering
 * one `StaticRange` per text-node slice on its color's `lf-syntax-*` `Highlight`, and
 * returns what it registered, for the caller to take off. The nodes stay untouched. */
export function paintTokens(
  parent: Node,
  tokens: readonly SyntaxToken[],
): PaintedRange[] {
  const ranges: PaintedRange[] = [];
  let index = 0;
  let offset = 0;
  for (const node of textNodes(parent)) {
    let pos = 0;
    let remaining = node.data.length;
    for (let token; remaining > 0 && (token = tokens[index]);) {
      const length = Math.min(remaining, token.text.length - offset);
      const highlight = tokenHighlight(token.style, SYNTAX_HIGHLIGHT_PREFIX);
      if (highlight) {
        const range = new StaticRange({
          startContainer: node,
          startOffset: pos,
          endContainer: node,
          endOffset: pos + length,
        });
        highlight.add(range);
        ranges.push([highlight, range]);
      }
      pos += length;
      remaining -= length;
      offset += length;
      if (offset === token.text.length) {
        index++;
        offset = 0;
      }
    }
  }
  return ranges;
}

// Tokens re-cut so none crosses a newline: one array of {text, style} per line, in source
// order. The tokenizer's runs and a line are two different spans of the same characters,
// and this is where they are reconciled for lf-code, whose lines are what it numbers.
// It tokenizes a whole run and cuts it afterwards rather than coloring a line at a time,
// because a token can span a newline:
// a docstring colored line by line restarts the tokenizer inside itself and reads its
// second line as code.
export function tokenLines(
  tokens: readonly SyntaxToken[],
): [SyntaxToken[], ...SyntaxToken[][]] {
  let line: SyntaxToken[] = [];
  const lines: [SyntaxToken[], ...SyntaxToken[][]] = [line];
  for (const { text, style } of tokens) {
    const parts = text.split("\n");
    parts.forEach((part, i) => {
      if (i) {
        line = [];
        lines.push(line);
      }
      if (part) line.push({ text: part, style });
    });
  }
  return lines;
}

// The column, counted from a line of code's start, where the rows the line wraps onto
// begin: two past the line's indent, so they read as the rest of that line and keep its
// place in the code's structure, and at most 24, so a deep line in a narrow frame keeps
// room to wrap into. The indent is the number of columns the line's leading whitespace
// takes, each tab reaching the next stop of `tab` columns. Every box that draws a line
// of code sets this number as `--lf-code-hang`, and the sheets that indent such rows
// read it directly, so every line of code hangs alike.
export const hangColumns = (text: string, tab: number) => {
  let indent = 0;
  for (const char of text) {
    if (char === " ") indent++;
    else if (char === "\t") indent += tab - (indent % tab);
    else break;
  }
  return Math.min(indent, 22) + 2;
};

const NAME_BREAK =
  /(?<=[\p{L}\p{N}]_+)(?=[\p{L}\p{N}])|(?<=::|[([/])(?=[\p{L}\p{N}_"'&*])|(?=\.\p{L})/gu;
const PHONE_COLUMNS = 32;

export function codePieces<T extends { text: string }>(
  tokens: readonly T[],
  column: number,
): T[][] {
  const line = tokens.map(({ text }) => text).join("");
  const cuts = [...line.matchAll(/\S+/g)]
    .filter(([run]) => column + run.length > PHONE_COLUMNS)
    .flatMap(({ 0: run, index }) =>
      [...run.matchAll(NAME_BREAK)].flatMap((at) => (at.index ? index + at.index : [])),
    );
  const pieces: T[][] = [[]];
  let from = 0;
  for (const token of tokens) {
    const end = from + token.text.length;
    while (from < end) {
      if (cuts[0] === from) {
        cuts.shift();
        pieces.push([]);
      }
      const to = Math.min(end, cuts[0] ?? end);
      pieces.at(-1)!.push({ ...token, text: line.slice(from, to) });
      from = to;
    }
  }
  return pieces;
}
