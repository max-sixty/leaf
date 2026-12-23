/** The words a published page shows before Leaf has loaded.
 *
 * A served page's body stands in a template, which shows nothing until the runtime has
 * loaded and drawn it. Over a phone's connection that takes seconds, so the site's
 * build puts a copy of the body after the template. The runtime takes the copy away as
 * it draws the page and keeps the reader where they were on it
 * (browser/runtime/records/standing-copy.ts); a page that can't start keeps the copy.
 *
 * The copy is only to read: nothing in it runs or plays, and its controls are disabled
 * and look it, since nothing typed or pressed in it would reach the page that replaces
 * it. It wears the marks the runtime will paint for the stylesheets, so the page stands
 * where its words first stood.
 */

import { computeDeclaredMarks } from "../browser/runtime/readings/declared-marks.js";

/** Shows every view to a reader whose browser runs no script, since nothing opens one. */
export const ALL_VIEWS =
  "<noscript><style>[data-lf-view][hidden] { display: block !important; }</style></noscript>";

const attributesOf = (element) =>
  Object.fromEntries([...element.attributes].map(({ name, value }) => [name, value]));

// The element as `computeDeclaredMarks` reads it, recording which element each one is.
function markable(element, registry, elements) {
  const members = registry[element.localName]?.views?.members;
  const children = [...element.childNodes].flatMap((child) => {
    if (child.nodeType === child.TEXT_NODE) return [child.data];
    if (child.nodeType !== child.ELEMENT_NODE) return [];
    const read = markable(child, registry, elements);
    if (members && child.matches(members)) read.view = true;
    return [read];
  });
  const node = { tag: element.localName, attrs: attributesOf(element), children };
  elements.set(node, element);
  return node;
}

/** The markup to show for `template`, a page's source template, under its layer's
 * `registry`, where the page is published at `address`. */
export function standingCopy(template, registry, address) {
  const copy = template.content.cloneNode(true);
  for (const script of copy.querySelectorAll("script")) script.remove();

  const elements = new Map();
  const nodes = [...copy.children].map((child) => markable(child, registry, elements));
  for (const [node, marks] of computeDeclaredMarks(nodes, registry))
    for (const [name, value] of Object.entries(marks))
      elements.get(node).setAttribute(name, value);

  for (const element of elements.values()) {
    for (const name of element.getAttributeNames())
      if (name.startsWith("on") || name === "autoplay") element.removeAttribute(name);
    // A frame keeps its box and loads once, on the page.
    if (element.localName === "iframe")
      for (const name of ["src", "srcdoc"]) element.removeAttribute(name);
    if (element.matches("button, input, select, textarea"))
      element.setAttribute("disabled", "");
    if (element.matches('[contenteditable]:not([contenteditable="false" i])'))
      element.setAttribute("contenteditable", "false");
    // The room of the arrow the runtime marks a link to another site with
    // (browser/runtime/base/links.ts).
    const to = element.matches("a[href]")
      ? URL.parse(element.getAttribute("href"), address)
      : null;
    if (
      /^https?:$/.test(to?.protocol) &&
      to.origin !== new URL(address).origin &&
      element.textContent.trim()
    )
      element.setAttribute("data-lf-external", "");
    // The first of a set's views, as while its code loads
    // (browser/runtime/host/widget-seat.ts, `drawLoadingAuthored`).
    const members = registry[element.localName]?.views?.members;
    if (!members) continue;
    element.setAttribute("data-lf-standing", "");
    const views = [...element.children].filter((child) => child.matches(members));
    for (const view of views) {
      view.setAttribute("data-lf-view", "");
      view.toggleAttribute("hidden", view !== views[0]);
    }
  }

  const holder = copy.ownerDocument.createElement("template");
  holder.content.append(copy);
  return holder.innerHTML + ALL_VIEWS;
}
