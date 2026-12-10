/* Resolve an id an element gives in that element's authored scope: a registry-declared
   relation, which navigation and typed widget inputs share, and any address a package
   module looks up (anchor-resolution.js, `elementNamed`). */
import { readAtom } from "../base/state-atom.js";
import { registry } from "../state/registry.js";
import {
  readSourceIndex,
  sourceNodeById,
  type WidgetIdentity,
} from "../state/widget-output.js";
import { sourceKeysOf } from "../state/page-source.js";
import { authoredScope, elementById, pageDocument } from "./passages.js";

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

type SourceWithAttrs = { readonly attrs: Readonly<Record<string, string>> };

/** Resolve the target element named by `attribute` on `caller` purely from `Source`
 *  (by scoped `id`, or by Seat `key` for un-id'd widgets); `from` supplies only the
 *  authored message scope for target resolution when the caller is in a message, and
 *  `null` resolves in the page document. */
export function referencedElement(
  caller: WidgetIdentity,
  attribute: string,
  from: Element | null = null,
): Element | null {
  const source = (
    caller.id
      ? sourceNodeById(readAtom, caller.id, caller.scope)
      : caller.key
        ? sourceKeysOf(readSourceIndex(readAtom, caller.scope)).get(caller.key)
        : undefined
  ) as SourceWithAttrs | undefined;
  const targetId = source?.attrs[attribute] ?? null;
  return targetId ? authoredElement(targetId, from ?? pageDocument()) : null;
}
