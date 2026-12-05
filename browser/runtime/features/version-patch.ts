/* Authored document baselines, inert revision document loading, and the authored share
 * of the document's roots and head, which a live revision activation replaces
 * (`features/version.js`); Leaf's root draws the body (records/leaf-root.js).
 *
 * Served identity is captured before Leaf's root draws the body: a drawn DOM cannot
 * supply those baselines.
 */
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { SourcePairs } from "../dom/dom-children.js";
import { keeps } from "../lib/keeps.js";
import { LEAF_SURFACE, pageDocument } from "../readings/passages.js";
import { runtimeRootState } from "../state/root-state.js";
import type { ServedRevision } from "../../types/contract.js";

// The document roots may carry authored classes, data attributes, and inline custom
// properties that page-local styles read. The live document also paints its own facts
// onto those same two elements. Most arrive after this module, but the server's prepaint
// bootstrap deliberately runs before the module graph and has already written sample
// presentation facts. Authored markup cannot use the `data-lf-` or `lf-` namespaces,
// but for the kernel idioms' classes, which a page writes on a scroll box and never on
// a root, so that boundary identifies the authored share without mistaking
// early runtime state for page source. An activation can then replace exactly that share
// without erasing the presentation, layout, and mode facts the surviving runtime owns.
function authoredAttributes(root: Element) {
  const attributes = new Map<string, string>();
  for (const { name, value } of root.attributes) {
    if (name.startsWith("data-lf-")) continue;
    if (name === "class") {
      const authoredClasses = [...root.classList]
        .filter((token) => !token.startsWith("lf-"))
        .join(" ");
      if (authoredClasses) attributes.set(name, authoredClasses);
    } else attributes.set(name, value);
  }
  return attributes;
}

// The authored share of the head, which a revision brings with it. Delivery marks
// what it inserts — the identity markers, the page's canonical address, a
// publication's card — and that share belongs to the document the user was
// served rather than to the revision arriving inside it.
const versionedHeadNode = (node: Element) =>
  !node.hasAttribute("data-lf-runtime") &&
  (node.localName === "title" ||
    node.localName === "style" ||
    node.localName === "base" ||
    (node.localName === "meta" &&
      (node.hasAttribute("name") || node.hasAttribute("property"))) ||
    node.localName === "link");

// Keep one inert authored baseline before Leaf mounts or upgrades anything. Live
// revisions compare against it and pair retained source nodes with their live peers.
// Delivery's Markdown preview is presentation, so neither baseline includes it.
const authoredMarkup = <T extends Element | Document | DocumentFragment>(
  root: T,
): T => {
  // Prepaint can already have painted the first document. Both source snapshots
  // exclude runtime-owned attributes; their live values stay with their writers.
  for (const member of root.querySelectorAll(`[${RUNTIME_PAINT_ATTRIBUTE.viewMember}]`))
    member.removeAttribute("hidden");
  for (const name of Object.values(RUNTIME_PAINT_ATTRIBUTE))
    for (const element of root.querySelectorAll(`[${name}]`))
      element.removeAttribute(name);
  for (const preview of root.querySelectorAll("[data-lf-prepaint]")) preview.remove();
  const body =
    root instanceof Document
      ? root.body
      : root instanceof Element && root.localName === "body"
        ? root
        : null;
  if (body) {
    for (const surface of body.querySelectorAll(LEAF_SURFACE)) surface.remove();
    const attributes = authoredAttributes(body);
    for (const { name } of [...body.attributes]) body.removeAttribute(name);
    for (const [name, value] of attributes) body.setAttribute(name, value);
  }
  return root;
};

export const pairSources = (
  source: Node,
  live: Node,
  pairs: SourcePairs,
): SourcePairs => {
  pairs.pair(source, live);
  const held = source instanceof HTMLTemplateElement ? source.content : source;
  const shown = live instanceof HTMLTemplateElement ? live.content : live;
  const children = [...shown.childNodes].filter(
    (child) =>
      !(
        child instanceof Element && child.matches(`[data-lf-prepaint], ${LEAF_SURFACE}`)
      ),
  );
  for (const [at, child] of [...held.childNodes].entries()) {
    const peer = children[at];
    if (peer) pairSources(child, peer, pairs);
  }
  return pairs;
};

export type InitialDocument = ReturnType<typeof captureInitialDocument>;

// Only the version controller keeps this baseline; replacing a revision releases
// its source and the source/live node pairs together.
export function captureInitialDocument() {
  const body = pageDocument();
  const inert = document.implementation.createHTMLDocument("");
  const source = authoredMarkup(inert.importNode(body, true));
  // Cloning transfers native dirty properties too. Read the initial condition from
  // the defaults, leaving markup and its exact text intact (reparsing drops a leading
  // newline in pre/textarea). Native setters apply each control's sanitization.
  for (const input of source.querySelectorAll("input")) {
    if (
      !["file", "checkbox", "radio"].includes(input.type) &&
      input.value !== input.defaultValue
    )
      input.value = input.defaultValue;
    input.checked = input.defaultChecked;
  }
  for (const textarea of source.querySelectorAll("textarea"))
    textarea.value = textarea.defaultValue;
  const pairs = pairSources(source, body, new SourcePairs());
  // The parser attaches a shadow root the page declares (`<template shadowrootmode>`)
  // to its host and keeps no template, and a copy takes no shadow root, so the source
  // declares each again, as a revision's source, which no parser attached, does. No
  // widget has drawn yet, so each open root on an authored element is one the page
  // declared.
  for (const copy of source.querySelectorAll("*")) {
    const root = pairs.get(copy)?.shadowRoot;
    if (!root) continue;
    const declared = inert.createElement("template");
    declared.setAttribute("shadowrootmode", root.mode);
    if (root.delegatesFocus) declared.setAttribute("shadowrootdelegatesfocus", "");
    if (root.clonable) declared.setAttribute("shadowrootclonable", "");
    if (root.serializable) declared.setAttribute("shadowrootserializable", "");
    declared.innerHTML = root.innerHTML;
    copy.prepend(declared);
  }
  // Native disclosures can already have been used while modules were loading.
  // Their parse-time owner supplies the authored default for the source baseline;
  // the live node keeps the user's choice, as it does for every later revision.
  for (const disclosure of source.querySelectorAll("details")) {
    const open = window.lfStorage.initialDisclosureOpen(pairs.require(disclosure));
    if (open !== undefined) disclosure.toggleAttribute("open", open);
  }
  return {
    authoredHeadNodes: new Set([...document.head.children].filter(versionedHeadNode)),
    authoredHtmlAttributes: authoredAttributes(document.documentElement),
    authoredBodyAttributes: authoredAttributes(source),
    source,
    pairs,
  };
}

// ---------- another version's document ----------
// Comparison reads an inert document. A revision keeps the layer it captured, and the
// server says so — both this document and the projection beside it answer for that
// generation rather than the page's — so neither is a delivery answer and neither goes
// through the gate. A layer that really did move under the user reaches them through
// the state feed, which is the live channel.
export async function authoredDocument(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`couldn't load ${url} (${response.status})`);
  const doc = authoredMarkup(
    new DOMParser().parseFromString(await response.text(), "text/html"),
  );
  // The parser always makes a body, but `authoredMarkup` drops one the answer marks as
  // prepaint, and every reader of a revision reads its body.
  if (!doc.body) throw new Error(`${url} holds no authored document`);
  return doc;
}

// Preparing an activation of the same immutable revision again shares its document fetch.
const revisionDocuments = new Map<number, Promise<Document>>();
export function revisionDocument(revision: ServedRevision) {
  const saved = revisionDocuments.get(revision.revision);
  if (saved) return saved;
  const arriving = authoredDocument(revision.url).catch((error) => {
    revisionDocuments.delete(revision.revision);
    throw error;
  });
  revisionDocuments.set(revision.revision, arriving);
  return arriving;
}
export function dropRevisionDocument(revision: number) {
  revisionDocuments.delete(revision);
}

// ---------- the document's roots ----------
// What the outgoing revision wrote on a root and the arriving one does not comes off,
// what the arriving one writes differently goes on, and what both write is left
// in place. These roots are `html` and `body`, where a class or attribute that comes
// off and goes back on restyles the whole document, so the layer's rule against
// rewriting what a node already says (`keeps`) matters most here.
export function replaceAuthoredAttributes(
  target: HTMLElement,
  source: HTMLElement,
  prior: Map<string, string>,
) {
  const runtimeState = runtimeRootState(target);
  const next = authoredAttributes(source);
  const tokens = (value: string | undefined) => new Set(value?.split(" "));
  const nextTokens = tokens(next.get("class"));
  for (const token of tokens(prior.get("class")))
    if (!nextTokens.has(token)) target.classList.remove(token);
  for (const token of nextTokens)
    if (!target.classList.contains(token)) target.classList.add(token);
  // Inline style is the one root attribute whose members can have different owners:
  // the author's, the runtime's registered properties, and a page script's. A revision
  // that leaves the author's text alone writes none of it. Otherwise each property
  // either revision's text names comes off, the runtime's aside, and the arriving text
  // goes on whole, last. It goes as text, since a shorthand written with `var()` reads
  // back "" longhand by longhand, and as the attribute's end, so a `calc(` or quote it
  // leaves open closes there, as it would alone, and its `margin-inline-start` beats a
  // script's `margin-left`, which the names alone don't match.
  const heldStyle = prior.get("style") ?? "";
  const nextStyle = next.get("style") ?? "";
  if (heldStyle !== nextStyle) {
    const parse = (text: string) => {
      const parsed = document.createElement(target.localName).style;
      parsed.cssText = text;
      return parsed;
    };
    const carried = parse(target.getAttribute("style") ?? "");
    for (const property of [...parse(heldStyle), ...parse(nextStyle)])
      if (!runtimeState.styles.has(property)) carried.removeProperty(property);
    const text = [carried.cssText, nextStyle.trim()].filter(Boolean).join(" ");
    if (text) target.setAttribute("style", text);
    else target.removeAttribute("style");
  }
  const plain = (name: string) =>
    name !== "class" && name !== "style" && !runtimeState.attributes.has(name);
  for (const name of prior.keys())
    if (plain(name) && !next.has(name)) target.removeAttribute(name);
  for (const [name, value] of next) if (plain(name)) keeps(target, name, value);
  return next;
}

// The chrome's sheets are adopted, not head nodes, so they cascade after everything
// the head holds whatever order it is written in; the authored share goes at the end.
export function activateHead(
  doc: Document,
  revision: ServedRevision,
  authoredHeadNodes: Set<Element>,
) {
  const source = [...doc.head.children].filter(versionedHeadNode);
  const current = [...document.head.children].filter((node) =>
    authoredHeadNodes.has(node),
  );
  let nextHeadNodes = authoredHeadNodes;
  if (
    current.length !== authoredHeadNodes.size ||
    current.length !== source.length ||
    current.some((node, index) => !node.isEqualNode(source[index] ?? null))
  ) {
    for (const node of authoredHeadNodes) node.remove();
    const next = new Set<Element>();
    for (const node of source) {
      const imported = document.importNode(node, true);
      document.head.append(imported);
      next.add(imported);
    }
    nextHeadNodes = next;
  }
  let marker: HTMLMetaElement | null = document.querySelector(
    'meta[name="lf-revision"][data-lf-runtime]',
  );
  if (!marker) {
    marker = document.createElement("meta");
    marker.name = "lf-revision";
    marker.dataset.lfRuntime = "1";
    document.head.append(marker);
  }
  marker.content = String(revision.revision);
  return nextHeadNodes;
}
