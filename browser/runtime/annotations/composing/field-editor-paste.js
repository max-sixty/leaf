/* Compiled from field-editor-paste.ts by build/typescript.mjs; edit that file. */ /* A formatted passage pasted into a field, as the Markdown that draws it the same way. */
import { TurndownService } from "/vendor/turndown.esm.js";
import { EditorView } from "/vendor/codemirror.esm.js";
import { codeAt, item, lineParts } from "./field-editor-reading.js";


const markdown = new TurndownService({
  headingStyle: "atx",
  hr: "---",
  bulletListMarker: "-",
  codeBlockStyle: "fenced",
  emDelimiter: "*",
  br: "",
});
// The passage's own characters stand as they do in a plain paste, so `a_name` gains no
// backslash.
markdown.escape = (text) => text;
markdown.addRule("item", {
  filter: "li",
  replacement(content, node) {
    const list = node.parentElement;
    const marker =
      list?.localName === "ol"
        ? `${(list                    ).start + [...list.children].indexOf(node)}. `
        : "- ";
    const words = content.trim().replaceAll("\n", `\n${" ".repeat(marker.length)}`);
    return `${marker}${words}${node.nextSibling ? "\n" : ""}`;
  },
});
// Google Docs wraps what it copies in a `<b>` it draws at normal weight.
markdown.addRule("plain b", {
  filter: (node) => node.localName === "b" && node.style.fontWeight === "normal",
  replacement: (content) => content,
});
markdown.addRule("picture", { filter: "img", replacement: () => "" });

// What a passage loses as plain text. `<b>` and `<i>` alone don't count: macOS hands a
// browser a terminal's bold output as HTML, a paragraph to each line.
const FORMATTED = "a[href], li, h1, h2, h3, h4, h5, h6, blockquote, pre, strong, em";
const ONE_BLOCK = "h1, h2, h3, h4, h5, h6, p, div, blockquote, ul, ol, li, pre, code";

/** The Markdown for `html`, or null where its plain text says as much. */
function markdownOf(html        ) {
  const { body } = new DOMParser().parseFromString(html, "text/html");
  // Words copied from within one block, such as a heading's, arrive without it.
  let passage          = body;
  for (
    let only = passage.firstElementChild;
    only?.matches(ONE_BLOCK) &&
    only.textContent .trim() === passage.textContent .trim();
    only = passage.firstElementChild
  )
    passage = only;
  // A link within this page keeps the part it names and leaves out the page's address,
  // which holds the key that opens it.
  const address = (href        ) => href.split("#")[0];
  for (const link of passage.querySelectorAll("a"))
    if (address(link.href) === address(location.href))
      link.setAttribute("href", link.hash);
  return passage.querySelector(FORMATTED) && !passage.querySelector("table")
    ? markdown.turndown(passage               )
    : null;
}

/** What a paste of `html` writes at the selection, or null to paste its plain text. */
export function pastedMarkdown(state             , html        ) {
  const { from } = state.selection.main;
  if (state.readOnly || codeAt(state, from)) return null;
  const text = markdownOf(html);
  if (!text) return null;
  const { containers, markers } = lineParts(state, state.doc.lineAt(from));
  // A list or heading pasted after words begins a line, and a list pasted into an item
  // the user has just begun starts with that item.
  if (state.sliceDoc(markers, from).trim())
    return /^(?:[-#>`]|\d+\. )/.test(text) ? `\n${text}` : text;
  return item(containers.at(-1)) ? text.replace(/^(?:-|\d+\.) /, "") : text;
}

export const pastes = EditorView.domEventHandlers({
  paste(event, view) {
    const html = event.clipboardData?.getData("text/html");
    const text = html ? pastedMarkdown(view.state, html) : null;
    if (text === null) return false;
    view.dispatch(view.state.replaceSelection(text), {
      scrollIntoView: true,
      userEvent: "input.paste",
    });
    return true;
  },
});
