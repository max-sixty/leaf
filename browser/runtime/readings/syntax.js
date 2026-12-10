/* Compiled from syntax.ts by build/typescript.mjs; edit that file. */ /* The page's own code blocks, coloured by syntax-tokens.js, with failures reported
   to the page. state/registry.js (`langForPath`) owns a filename's language reading. */
import { reportPageError } from "../transport/layer-client.js";
import { elementsIn } from "../base/elements-in.js";
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { marks } from "../state/kernel-facts.js";
import { DATA_CONTENT } from "../state/registry.js";
import { codeLanguage, synNodes, syntax } from "../lib/syntax-tokens.js";

// The page's own code blocks: <pre><code class="language-python">, in the language
// syntax-tokens.js reads off the class (`codeLanguage`). A widget whose body is data,
// such as a code walkthrough, reads its `<pre>` the same way and draws it itself, so
// that body (`DATA_BODY`, read off the widget's painted declaration) is no block of
// the page's, nor is a Markdown body, which Leaf draws (state/registry.js, `DATA_CONTENT`).
//
// The spans change no text: a <span> is no text block, so the anchor pass reads exactly
// the run of characters it read before. That is what lets this run over the document
// without the file's reading of the same page needing to know it happened.
const BLOCK = "pre > code[class]";
export const DATA_BODY = `:is(${DATA_CONTENT.map(
  (value) => `[${marks.content.attribute}="${value}"]`,
).join(", ")}) > pre`;
// The language a block declares that Leaf can colour, or none: one the registry
// colours, in a block of the page's that holds text and inline annotations.
//
// Tokens are cut at the text nodes' boundaries, so authored elements keep their
// identity, attributes and listeners. A <br> supplies a line break absent from
// textContent; leave those blocks alone rather than tokenize a different source.
export const colourableAs = (code         ) => {
  if (code.matches(`${DATA_BODY} > code`) || code.querySelector("br")) return undefined;
  return codeLanguage(code);
};
// Whether a `<pre>` wears a Leaf code-block face (`code-face.css` sets the private,
// non-inheriting `--lf-code-block: 1` marker on eligible `<pre>` elements: `<pre><code>`
// in `ui`, and any `<pre>` in `reading`, `reading-prose`, and `DRAWN_TEXT`). Only a
// connected element has computed styles to read: a detached surface Leaf is building,
// such as a message, always wears the face. CSS is the single owner of eligibility in
// both light and shadow trees (`shadow.css` scopes `code-face.css` to `DRAWN_TEXT`).
export const wearsCodeFace = (pre                ) =>
  !pre ||
  !pre.isConnected ||
  getComputedStyle(pre).getPropertyValue("--lf-code-block").trim() === "1";
// The language Leaf colours a block in, or none, read again when its tokens land: the
// one it can colour, where the enclosing `<pre>` wears a Leaf code-block face. The render
// gate reads the two together to name a block that declares a language and goes uncoloured.
//
// The token palette is drawn for Leaf's code ground (`code-face.css`), so a block that
// doesn't wear it, as on a page that takes no theme, keeps the colours its page gives it.
export const colouredAs = (code         ) =>
  wearsCodeFace(code.parentElement) ? colourableAs(code) : undefined;
// Partition the whole-source token stream over text nodes and our earlier token
// spans. Authored elements are traversed, never replaced; a token crossing one is
// cut into pieces with the same style. Equal pieces keep their nodes on a repaint.
function colourText(code         , tokens                                ) {
  const nodes                     = [];
  const collect = (parent      ) => {
    for (const node of parent.childNodes) {
      if (
        node instanceof Text ||
        (node instanceof Element && node.matches("[data-lf-syn]"))
      )
        nodes.push(node);
      else collect(node);
    }
  };
  collect(code);
  let index = 0;
  let offset = 0;
  for (const node of nodes) {
    let remaining = node.textContent.length;
    const pieces                                           = [];
    while (remaining) {
      const token = tokens[index]                                          ;
      const length = Math.min(remaining, token.text.length - offset);
      if (length)
        pieces.push({
          text: token.text.slice(offset, offset + length),
          style: token.style,
        });
      remaining -= length;
      offset += length;
      if (offset === token.text.length) {
        index++;
        offset = 0;
      }
    }
    const painted = synNodes(pieces);
    if (painted.length === 1 && painted.every((piece) => node.isEqualNode(piece)))
      continue;
    if (painted.length) node.replaceWith(...painted);
  }
}
// Blocks whose tokens are on their way, keyed to the in-flight promise so concurrent
// callers (such as `CodeBlock` mounting and `document:installation` awaiting boot
// dressing) share one pass and both await completion. A pass in flight answers for the
// block as it stands when its tokens land, not as it stood when it asked: text or a
// language that changed meanwhile is tokenized again.
const tokenizing = new WeakMap                        ();
// The source each block was last coloured from, so a pass skips blocks already coloured
// for the current language and text while re-colouring one whose text a script rewrote.
const colouredSource = new WeakMap                 ();
export async function highlightBlocks(root                                       ) {
  const waiting                  = [];
  // The root counts, like every other dressing pass: a revision that rewrote a block's
  // code replaces the one element, and what arrives is the `<code>` itself.
  for (const code of elementsIn(root, BLOCK)) {
    const active = tokenizing.get(code);
    if (active) {
      waiting.push(active);
      continue;
    }
    // A block already tokenized for this language and text keeps its spans: the boot
    // installation pass reaches blocks `CodeBlock` already coloured, and widgets such as
    // `lf-draft` and `lf-text-document` dress their whole container on repaint while the
    // user may hold a selection inside a block.
    const lang = colouredAs(code);
    if (
      !lang ||
      (code.getAttribute(RUNTIME_PAINT_ATTRIBUTE.syntax) === lang &&
        colouredSource.get(code) === code.textContent)
    )
      continue;
    const run = async () => {
      let current                            = lang;
      try {
        while (current) {
          const source = code.textContent;
          const { tokens } = await syntax(source, current);
          if (code.textContent !== source || colouredAs(code) !== current) {
            current = colouredAs(code);
            continue;
          }
          colourText(code, tokens);
          code.setAttribute(RUNTIME_PAINT_ATTRIBUTE.syntax, current);
          colouredSource.set(code, source);
          break;
        }
      } catch (err) {
        reportPageError(
          err,
          `<pre><code class="language-${current}"> failed to highlight`,
        );
      }
    };
    const work = run().finally(() => {
      tokenizing.delete(code);
    });
    tokenizing.set(code, work);
    waiting.push(work);
  }
  await Promise.all(waiting);
}
