/* Authored document baselines, inert revision document loading, and in-place DOM
 * patching rules for live revision activation (`features/version.js`).
 *
 * Served identity is captured before upgrade: upgraded DOM cannot supply those
 * baselines. The patch retains unchanged widgets and recaptures replaced widgets
 * against the arriving source. A widget whose class declares
 * `static lfPatch = "members"` is patched inside its members instead, while the
 * revision keeps its shell.
 */
import { RUNTIME_PAINT_ATTRIBUTE } from "../base/page-paint.js";
import { SourcePairs, tree } from "../dom/dom-children.js";
import type { RetentionRules } from "../dom/dom-children.js";
import { authoredHolder } from "../base/widget-roots.js";
import { keeps } from "../lib/keeps.js";
import { under } from "../lib/shadow-tree.js";
import { LEAF_SURFACE, inPage, pageDocument } from "../readings/passages.js";
import { layerRoot } from "../state/context.js";
import { registry, upgrades } from "../state/registry.js";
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

// ---------- live revision patching ----------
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
  // Inline style is the one root attribute whose members can have different owners.
  // Registered runtime properties survive; every other declaration is authored and
  // retires with its revision like every other source attribute. Declarations are
  // compared by name, not value, since an empty custom property (`--x: ;`) reads
  // back as "", and `setProperty` with "" removes rather than declares, so an empty
  // one is written as the single space that parses to it.
  const declared = new Set(source.style);
  const priorStyle = document.createElement(target.localName).style;
  priorStyle.cssText = prior.get("style") ?? "";
  for (const property of priorStyle)
    if (!runtimeState.styles.has(property) && !declared.has(property))
      target.style.removeProperty(property);
  const existing = new Set(target.style);
  for (const property of declared) {
    if (runtimeState.styles.has(property)) continue;
    const value = source.style.getPropertyValue(property);
    const priority = source.style.getPropertyPriority(property);
    if (
      !existing.has(property) ||
      target.style.getPropertyValue(property) !== value ||
      target.style.getPropertyPriority(property) !== priority
    )
      target.style.setProperty(property, value || " ", priority);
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

export const upgraded = (element: Element) => upgrades(element.localName);

// Every element under a root in document order, including inert template contents.
export function* elementsWithin(root: Element): Generator<Element> {
  const inner = root instanceof HTMLTemplateElement ? root.content : root;
  for (const child of inner.children) {
    yield child;
    yield* elementsWithin(child);
  }
}

// Two source elements spelled the same way once the address each revision was
// delivered at is read out of them. Delivery writes the revision's own root into every
// page and media reference, so the same `<img>` differs between two revisions that
// never touched it. Any attribute may name media; comparison removes only the
// exact delivery root rather than keeping a second list of resource attributes.
// Script and style bodies use that same rule without reclassifying their content.
const deferredScript = "data:text/javascript;charset=utf-8,";
const unrooted = (value: string, root: string | null) => {
  if (value.startsWith(deferredScript)) {
    // revision_delivery defers inline classics as URL-encoded source, padded to
    // their document line. That diagnostic padding is not the script's identity.
    value =
      deferredScript + value.slice(deferredScript.length).replace(/^(?:%0A)+/, "");
    if (root) value = value.split(encodeURIComponent(root)).join("%2F");
  }
  return root && value.includes(root) ? value.split(root).join("/") : value;
};

// One attribute, read the same way: an address that differs only by the revision it
// was delivered under is the same address, and the page keeps the one it has, which
// is still served because revisions are immutable.
const sameValue = (
  held: string,
  value: string,
  authoredRoot: string | null,
  arrivingRoot: string | null,
) => unrooted(held, authoredRoot) === unrooted(value, arrivingRoot);

// A <template>'s markup is its content, which isn't among its children, so
// isEqualNode passes two templates whose content differs, and a revision that
// rewrites only that content would leave the page holding the old one.
function sameTemplates(
  before: Element | DocumentFragment,
  after: Element | DocumentFragment,
): boolean {
  const templates = (node: Element | DocumentFragment) =>
    [node, ...node.querySelectorAll("template")].filter(
      (each) => each instanceof HTMLTemplateElement,
    );
  const held = templates(before);
  const arriving = templates(after);
  return (
    held.length === arriving.length &&
    held.every((template, at) => {
      const other = arriving[at] as HTMLTemplateElement;
      return (
        template.content.isEqualNode(other.content) &&
        sameTemplates(template.content, other.content)
      );
    })
  );
}

function sameAuthoredMarkup(
  before: Element,
  after: Element,
  authoredRoot: string | null,
  arrivingRoot: string | null,
) {
  if (before.isEqualNode(after) && sameTemplates(before, after)) return true;
  const strip = (element: Element, root: string | null) => {
    const copy = element.ownerDocument.importNode(element, true);
    if (!root) return copy;
    for (const node of [copy, ...elementsWithin(copy)]) {
      if (node.matches("style, script"))
        node.textContent = unrooted(node.textContent, root);
      for (const attribute of node.attributes)
        attribute.value = unrooted(attribute.value, root);
    }
    return copy;
  };
  const held = strip(before, authoredRoot);
  const arriving = strip(after, arrivingRoot);
  return held.isEqualNode(arriving) && sameTemplates(held, arriving);
}

// A widget's module says how a revision reaches it, as its class's static `lfPatch`
// (extending-leaf.md, "Connection and Effect lifetimes"). The module of every widget standing in the
// page has run by the time a patch asks: startup awaits each import before the state
// feed starts, and an activation awaits the arriving revision's (`prepareActivation`).
// A `members` container retains authored markup while the inputs its renderer
// consumes stay the same. A structured member list, or a declared `views` list,
// consumes its direct members' identities and attributes, and the face a member
// opens with: a leading <template>, whose markup the list draws in place of the
// member's label (lf-tabs.js). A template's markup is its content, which isn't
// among its children, so the shell carries that content. A markup container
// without views consumes only its own attributes: the patch owns its evidence,
// including native attributes. A widget that draws its content itself
// (`content` `data`, `markdown` or `empty`) reads the text a revision would edit,
// so a revision that changes it replaces it whatever its class declares.
const shell = (element: Element, members: boolean) => {
  const copy = element.ownerDocument.importNode(element, false);
  if (members)
    for (const child of element.childNodes) {
      const face = child instanceof Element ? child.firstElementChild : null;
      const member = child.cloneNode(false);
      if (face instanceof HTMLTemplateElement && member instanceof Element)
        member.append(face.content.cloneNode(true));
      copy.append(member);
    }
  return copy;
};

const reachesMembers = (
  before: Element,
  after: Element,
  authoredRoot: string | null,
  arrivingRoot: string | null,
) => {
  const entry = registry[before.localName];
  const content = entry?.content;
  if (
    !entry ||
    customElements.get(before.localName)?.lfPatch !== "members" ||
    (content !== "members" && content !== "markup")
  )
    return false;
  const members = content === "members" || entry.views !== undefined;
  return sameAuthoredMarkup(
    shell(before, members),
    shell(after, members),
    authoredRoot,
    arrivingRoot,
  );
};

// Preparation and installation use the same matching, widget ownership, and resource
// equality. A retained subject is proved through every containing owner, not by an
// id or matching markup alone.
export function patchRules(
  doc: Document,
  {
    authoredRoot,
    sourcePairs,
  }: { authoredRoot: string | null; sourcePairs: SourcePairs },
): RetentionRules {
  const arrivingRoot = layerRoot(doc);
  return {
    pairs: sourcePairs,
    // Body owns page content and shares its DOM with runtime surfaces. A source
    // descendant still owns everything removed with it, including an inline
    // runtime editor; only the body's shared boundary excludes Leaf's surfaces.
    contains: (node, owner) =>
      owner === pageDocument() ? inPage(node) : under(node, owner),
    declared: upgraded,
    // `main` holds nearly all of a page's content, so a page module that moves or
    // replaces one of its children is patched around rather than rebuilding the page
    // beneath the user.
    traversed: (element) =>
      element.localName === "main" && element.parentElement === pageDocument(),
    // A widget whose view holds its authored children in an outlet (`authored`,
    // effect-widget.js) is patched inside that outlet, as it would be inside itself.
    holder: (element) => tree(authoredHolder(element)),
    reaches: (before, after) =>
      reachesMembers(before, after, authoredRoot, arrivingRoot),
    same: (before, after) =>
      sameAuthoredMarkup(before, after, authoredRoot, arrivingRoot),
    sameValue: (held, value) => sameValue(held, value, authoredRoot, arrivingRoot),
    diffWork: Infinity,
  };
}
