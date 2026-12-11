/* The page's own code blocks, coloured by syntax-tokens.js through the CSS Custom
   Highlight API (`CSS.highlights`), with failures reported to the page. Authored text
   nodes and inline elements stay untouched in place. state/registry.js (`langForPath`)
   owns a filename's language reading. */
import { LayerClient } from "../transport/layer-client.js";
import { getService } from "../base/document-context.js";
import { elementsIn } from "../base/elements-in.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { marks } from "../state/kernel-facts.js";
import { DATA_CONTENT } from "../state/registry.js";
import { keeps } from "../lib/keeps.js";
import { isElement, isText } from "../lib/shadow-tree.js";
import { codeLanguage, syntax, tokenHighlight } from "../lib/syntax-tokens.js";

// The page's own code blocks: <pre><code class="language-python">, in the language
// syntax-tokens.js reads off the class (`codeLanguage`). A widget whose body is data,
// such as a code walkthrough, reads its `<pre>` the same way and draws it itself, so
// that body (`DATA_BODY`, read off the widget's painted declaration) is no block of
// the page's, nor is a Markdown body, which Leaf draws (state/registry.js, `DATA_CONTENT`).
//
// Painting uses `StaticRange` entries in `CSS.highlights` (`tokenHighlight`), leaving
// authored text nodes and inline elements untouched so selections, anchor ranges, and
// listeners survive colouring and re-colouring in place. Only connected blocks are
// painted: detached fragments (such as Markdown previews prepared ahead of DOM
// reconciliation) may be discarded without connecting, and callers dress again once
// connected.
const CODE = "pre > code";
export const DATA_BODY = `:is(${DATA_CONTENT.map(
  (value) => `[${marks.content.attribute}="${value}"]`,
).join(", ")}) > pre`;
// The language a block declares that Leaf can colour, or none: one the registry
// colours, in a block of the page's that holds text and inline annotations.
//
// Tokens are cut at the text nodes' boundaries, so authored elements keep their
// identity, attributes and listeners. A <br> supplies a line break absent from
// textContent; leave those blocks alone rather than tokenize a different source.
export const colourableAs = (code: Element) => {
  if (code.matches(`${DATA_BODY} > code`) || code.querySelector("br")) return undefined;
  return codeLanguage(code);
};
// Whether a `<pre>` wears a Leaf code-block face (`code-face.css` sets the private,
// non-inheriting `--lf-code-block: 1` marker on eligible `<pre>` elements: `<pre><code>`
// in `ui`, and any `<pre>` in `reading`, `reading-prose`, and `DRAWN_TEXT`). Only a
// connected element has computed styles to read: a detached surface Leaf is building,
// such as a message, always wears the face. CSS is the single owner of eligibility in
// both light and shadow trees (`shadow.css` scopes `code-face.css` to `DRAWN_TEXT`).
export const wearsCodeFace = (pre: Element | null) =>
  !pre ||
  !pre.isConnected ||
  getComputedStyle(pre).getPropertyValue("--lf-code-block").trim() === "1";
// The language Leaf colours a block in, or none, read again when its tokens land: the
// one it can colour, where the enclosing `<pre>` wears a Leaf code-block face. The render
// gate reads the two together to name a block that declares a language and goes uncoloured.
//
// The token palette is drawn for Leaf's code ground (`code-face.css`), so a block that
// doesn't wear it, as on a page that takes no theme, keeps the colours its page gives it.
export const colouredAs = (code: Element) =>
  wearsCodeFace(code.parentElement) ? colourableAs(code) : undefined;

type SyntaxTokens = Awaited<ReturnType<typeof syntax>>["tokens"];
type PaintedRange = readonly [Highlight, StaticRange];
type PaintedBlock = {
  source: string;
  nodes: readonly Text[];
  lengths: readonly number[];
  ranges: readonly PaintedRange[];
};

// Non-empty text nodes under `parent` in tree order, matching `textContent`.
function textNodes(parent: Node, out: Text[] = []): Text[] {
  for (let node = parent.firstChild; node; node = node.nextSibling) {
    if (isText(node)) {
      if (node.data.length) out.push(node);
    } else if (isElement(node)) {
      textNodes(node, out);
    }
  }
  return out;
}

const SYNTAX_HIGHLIGHT_PREFIX = "lf-syntax-";

// Partition the whole-source token stream over `nodes`, registering one `StaticRange`
// per text-node slice on its colour's `lf-syntax-*` `Highlight`. Authored nodes stay
// untouched.
function paintRanges(nodes: readonly Text[], tokens: SyntaxTokens): PaintedRange[] {
  const ranges: PaintedRange[] = [];
  let index = 0;
  let offset = 0;
  for (const node of nodes) {
    let pos = 0;
    let remaining = node.data.length;
    while (remaining > 0) {
      const token = tokens[index]!;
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

// Each painted block's source, text nodes (with lengths, so a line split or replacement
// with identical text invalidates its static ranges), and highlight ranges. Tracked per
// block and per `highlightBlocks(root)` container in WeakMaps so updates and unmounts
// touch only that block or container's ranges, never scanning the rest of the page.
const painted = new WeakMap<Element, PaintedBlock>();
const paintedByRoot = new WeakMap<Node, Set<Element>>();

function unpaint(code: Element) {
  const entry = painted.get(code);
  if (!entry) return;
  painted.delete(code);
  for (const [highlight, range] of entry.ranges) highlight.delete(range);
}

function clearBlock(code: Element) {
  unpaint(code);
  keeps(code, RUNTIME_PAINT_ATTRIBUTE.syntax, null);
}

const sameNodes = (prev: PaintedBlock, nodes: readonly Text[]) =>
  prev.nodes.length === nodes.length &&
  prev.nodes.every(
    (node, i) => node === nodes[i] && prev.lengths[i] === node.data.length,
  );

const alreadyColoured = (
  code: Element,
  lang: string,
  nodes: readonly Text[],
  source: string,
) => {
  const prev = painted.get(code);
  return (
    prev !== undefined &&
    prev.source === source &&
    code.getAttribute(RUNTIME_PAINT_ATTRIBUTE.syntax) === lang &&
    sameNodes(prev, nodes)
  );
};

// Remove syntax highlight ranges for any painted `<code>` block at or under `root`.
export function clearHighlights(root: Document | DocumentFragment | Element) {
  const under = paintedByRoot.get(root);
  if (under) {
    for (const code of under) unpaint(code);
    paintedByRoot.delete(root);
  }
  for (const code of elementsIn(root, "code")) unpaint(code);
}

export async function highlightBlocks(root: Document | DocumentFragment | Element) {
  const prior = paintedByRoot.get(root);
  if (prior) {
    for (const code of prior) {
      if (!code.isConnected || !root.contains(code)) {
        unpaint(code);
        prior.delete(code);
      }
    }
    if (!prior.size) paintedByRoot.delete(root);
  }
  const waiting: Promise<void>[] = [];
  // The root counts, like every other dressing pass: a revision that rewrote a block's
  // code replaces the one element, and what arrives is the `<code>` itself.
  for (const code of elementsIn(root, CODE)) {
    const lang = code.hasAttribute("class") ? colouredAs(code) : undefined;
    if (!lang) {
      if (painted.has(code)) clearBlock(code);
      paintedByRoot.get(root)?.delete(code);
      continue;
    }
    if (!code.isConnected) continue;
    const initialNodes = textNodes(code);
    const initialSource = code.textContent;
    if (alreadyColoured(code, lang, initialNodes, initialSource)) continue;
    const run = async () => {
      let current: string | null | undefined = lang;
      try {
        while (current) {
          const source = code.textContent;
          const { tokens } = await syntax(source, current);
          if (!code.isConnected) {
            unpaint(code);
            paintedByRoot.get(root)?.delete(code);
            break;
          }
          if (code.textContent !== source || colouredAs(code) !== current) {
            current = colouredAs(code);
            if (!current) {
              clearBlock(code);
              paintedByRoot.get(root)?.delete(code);
            }
            continue;
          }
          const nodes = textNodes(code);
          if (alreadyColoured(code, current, nodes, source)) break;
          unpaint(code);
          const ranges = paintRanges(nodes, tokens);
          keeps(code, RUNTIME_PAINT_ATTRIBUTE.syntax, current);
          painted.set(code, {
            source,
            nodes,
            lengths: nodes.map((node) => node.data.length),
            ranges,
          });
          let under = paintedByRoot.get(root);
          if (!under) paintedByRoot.set(root, (under = new Set()));
          under.add(code);
          break;
        }
      } catch (err) {
        getService(LayerClient).reportPageError(
          err,
          `<pre><code class="language-${current}"> failed to highlight`,
        );
      }
    };
    waiting.push(run());
  }
  await Promise.all(waiting);
}
