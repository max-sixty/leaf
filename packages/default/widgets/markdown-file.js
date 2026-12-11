/* Compiled from markdown-file.ts by build/typescript.mjs; edit that file. */ /* A Markdown file read with the HTML its author wrote, as a file's preview draws it:
   `markdownFileFragment`, which a file widget walks into Source (`markdownSource`) or
   dresses in place. The sanitizer loads with this module, so the reading is a function
   of its text that a view can call. The module stands among the widgets that read a
   file, which import it at `/widgets/markdown-file.js`, rather than in the runtime's
   library, which every page loads as one bundle, so a page without such a widget
   never fetches the sanitizer. */
import { makeMarkdown,                    } from "/runtime/lib/markdown.js";
import { DOMPurify } from "/vendor/purify.esm.js";


const parser = makeMarkdown(false, true);

const holdsHtml = (token       )          =>
  token.type === "html_block" ||
  token.type === "html_inline" ||
  Boolean(token.children?.some(holdsHtml));

// A Markdown file with the HTML its author wrote, so a README's folds, pictures, styles
// and centred headers draw. DOMPurify's defaults take out what would run script, which
// would act as the user on the page, and elements HTML doesn't define, such as Leaf's
// widgets, whose controls would act for the page. A `data-` attribute goes
// too, since Leaf's own marks are spelled so, and a file's would speak for Leaf. Only a
// file's preview reads a file so. A draft's body shows a tag as the words that spell
// it, since the server draws a body too (`leaf.source.passages.markdown_markup`) and
// has no sanitizer. The host's `links` apply after the sanitizer, to each link and
// picture of the file's HTML as of its Markdown, so what they add is the host's. The
// rest of a file's HTML draws in the page's own tree, so a hostile file can still
// restyle or cover the page, with a `<style>` or a fixed box, point a `<label for>` at
// a page control, or take the tab elsewhere with a form, as a link can. Only a
// document of its own would stop that, and comments couldn't reach inside one; a list
// of tags to forbid would stop some of it and leave the rest, as GitHub's did.
export function markdownFileFragment(
  text        ,
  links               ,
)                   {
  const env = { links: {} };
  const tokens = parser.parse(text, env);
  const markup = parser.renderer.render(tokens, parser.options, env);
  const parsed = document.createElement("template");
  parsed.innerHTML = tokens.some(holdsHtml)
    ? DOMPurify.sanitize(markup, { ALLOW_DATA_ATTR: false })
    : markup;
  for (const link of parsed.content.querySelectorAll("a[href]")) {
    const children                                        = [];
    for (const node of link.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) children.push(node.textContent ?? "");
      else if (node.nodeType === Node.ELEMENT_NODE)
        children.push({ tag: (node           ).localName });
    }
    for (const [name, value] of Object.entries(
      links.link?.(link.getAttribute("href")          , children) ?? {},
    ))
      link.setAttribute(name, value);
  }
  // An image of an HTML `<picture>` stays its own, since its sources choose among
  // themselves only while it stands in the `<picture>`.
  const picture = links.picture;
  if (picture)
    for (const image of parsed.content.querySelectorAll("img")) {
      if (image.parentElement?.localName === "picture") continue;
      // `picture` may move the image into what it returns, so that takes its place.
      const place = image.ownerDocument.createTextNode("");
      image.before(place);
      place.replaceWith(picture(image));
    }
  return parsed.content;
}
