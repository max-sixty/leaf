/* Resolve an id an element gives in that element's authored scope: a registry-declared
   relation, which navigation and typed widget inputs share, and any address a package
   module looks up (anchor-resolution.js, `elementNamed`); and find what a widget's seat
   drew from the widget's identity, whose scope names one drawing of a message where
   several stand. */
import { isWidgetHost, MESSAGE_DRAWING } from "../base/ui-marks.js";
import { drawingWidget } from "../base/widget-roots.js";
import { closestAcross } from "../lib/shadow-tree.js";
import { readAtom } from "../base/state-atom.js";
import { registry } from "../state/registry.js";
import {
  readSourceIndex,
  sourceNodeById,
  type WidgetIdentity,
} from "../state/widget-output.js";
import {
  PAGE_OUTPUT_SCOPE,
  sourceKeysOf,
  type OutputScope,
  type SourceElement,
} from "../state/page-source.js";
import { authoredScope, elementById, pageDocument, pageQueryAll } from "./passages.js";

// Package code names in `Navigate` the `refers` attribute to follow, so an
// undeclared one is that code's error, thrown at the call rather than read as a
// reference to nothing. An input's `reference` attribute is declared by composition
// (Python's `registry.contract.complete_declarations`), so its reader asks nothing here.
export function requireReference(tag: string, attribute: string) {
  if (
    typeof attribute !== "string" ||
    !Object.hasOwn(registry[tag]?.refers ?? {}, attribute)
  )
    throw new TypeError(
      `navigateToDatum ${tag} attribute ${String(attribute)} is not declared by refers`,
    );
}

// The element an id that `from` gives names: in the authored document `from` stands in
// first, so a widget in a message finds its message's element before a page element
// with the same id, as the server's request check does, and then in the page beside
// it, which a message's widget may name. Leaf's own surfaces hold nothing it names
// beyond `from`'s message.
export function authoredElement(id: string, from: Node) {
  const scope = authoredScope(from);
  const page = pageDocument();
  return elementById(id, scope) ?? (scope === page ? null : elementById(id, page));
}

/** The document of `scope`: the page's, or the one drawing of a message's body that the
 *  scope names; null once that drawing has gone. */
export const drawingOf = (scope: OutputScope): Element | null =>
  scope.kind === "page"
    ? pageDocument()
    : (pageQueryAll(`[${MESSAGE_DRAWING}="${scope.drawing ?? ""}"]`)[0] ?? null);

/** The element drawn for the widget `identity` names, in its own drawing; null where it
 *  has no id, or stands drawn no longer. */
export const drawnWidget = ({
  id,
  scope,
}: Pick<WidgetIdentity, "id" | "scope">): Element | null =>
  id ? elementById(id, drawingOf(scope)) : null;

/** The widget at or around `node`, as `drawnWidget` names it: its id and the drawing it
 *  stands in; null where it has no id. */
export function widgetAround(
  node: Element,
): Pick<WidgetIdentity, "id" | "scope"> | null {
  const host = isWidgetHost(node) ? node : drawingWidget(node);
  const source = (host as { lfSourceNode?: SourceElement } | null)?.lfSourceNode;
  const id = source?.attrs.id;
  if (!host || !id) return null;
  const scope = source.scope ?? PAGE_OUTPUT_SCOPE;
  const drawing = closestAcross(host, `[${MESSAGE_DRAWING}]`)?.getAttribute(
    MESSAGE_DRAWING,
  );
  return {
    id,
    scope: scope.kind === "message" && drawing ? { ...scope, drawing } : scope,
  };
}

type SourceWithAttrs = { readonly attrs: Readonly<Record<string, string>> };

/** The widget `attribute` on the widget `caller` names, read from `Source` (by scoped
 *  `id`, or by Seat `key` for un-id'd widgets): in the caller's own drawing where the
 *  caller's message holds the id, and otherwise on the page. */
export function referencedWidget(
  caller: WidgetIdentity,
  attribute: string,
): Pick<WidgetIdentity, "id" | "scope"> | null {
  const own = readSourceIndex(readAtom, caller.scope);
  const source = (
    caller.id
      ? sourceNodeById(readAtom, caller.id, caller.scope)
      : caller.key
        ? sourceKeysOf(own).get(caller.key)
        : undefined
  ) as SourceWithAttrs | undefined;
  const id = source?.attrs[attribute];
  if (!id) return null;
  return {
    id,
    scope:
      caller.scope.kind === "message" && own.has(id) ? caller.scope : PAGE_OUTPUT_SCOPE,
  };
}

/** The element drawn for the widget `attribute` on `caller` names (`referencedWidget`);
 *  null once its drawing has gone. */
export const referencedElement = (
  caller: WidgetIdentity,
  attribute: string,
): Element | null => {
  const widget = referencedWidget(caller, attribute);
  return widget && drawnWidget(widget);
};
