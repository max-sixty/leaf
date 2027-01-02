/* Operations on durable anchor coordinates. */

// Anchors are shallow records of primitive coordinates. When an emitter identifies a
// subject, source_revision and item describe the observed rendering; identity names
// the subject across replacements. `shown`, which isn't primitive, is what the user saw
// there and names nothing, and `passages` are the coordinates of each run a selection
// over hidden words holds. Every other field still distinguishes coordinates:
// a whole visual is not its part, and one quoted passage is not another.
//
// `anchorKey` is that identity as one string, the primitive fields in key order, so
// whatever keys a record by its anchor agrees with `sameAnchor`. Null keys as the empty
// record.
const RENDERING = new Set(["source_revision", "item"]);
const PRIMITIVE = new Set(["string", "number", "boolean"]);
type Anchor = Readonly<Record<string, unknown>>;

export const anchorKey = (anchor: Anchor | null | undefined): string => {
  const identified = typeof anchor?.identity === "string";
  return JSON.stringify(
    Object.entries(anchor ?? {})
      .filter(
        ([key, value]) =>
          (PRIMITIVE.has(typeof value) || key === "passages") &&
          !(identified && RENDERING.has(key)),
      )
      .map(
        ([key, value]) =>
          [key, Array.isArray(value) ? value.map(anchorKey) : value] as const,
      )
      .sort(([left], [right]) => left.localeCompare(right)),
  );
};

export const sameAnchor = (
  a: Anchor | null | undefined,
  b: Anchor | null | undefined,
) => a === b || (Boolean(a) && Boolean(b) && anchorKey(a) === anchorKey(b));

// A URL fragment names an element by its id, `#<id>`, or a part of a widget by the
// widget's id and a key the widget answers (`addressedElement`), `#<id>:<key>`, as
// `#build-log:3-5` names lines 3 to 5 of a code block. Resolution reads the whole
// fragment as an id first (readings/anchor-resolution.js, `fragmentAddress`), so an authored id
// holding a colon keeps its link. A widget's id is split at the fragment's first colon,
// and `fragmentOf` percent-encodes any colon in the id; the key is the rest, decoded
// once, so a key may hold colons and slashes of its own.
//
// Rejected: a query parameter beside the fragment, as a thread's link is
// (`?thread=<id>`). A link in a reply must stay in the document, and only a change of
// fragment does. Also rejected: a separator HTML forbids in an id, such as a space,
// which spells `#items%20b/3` in every link an agent writes.
export const decoded = (raw: string) => {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
};

export const fragmentId = (fragment: string) => decoded(fragment.slice(1));

/** The widget id and key a fragment spells as `#<id>:<key>`, or null. */
export function fragmentKey(fragment: string): { id: string; key: string } | null {
  const raw = fragment.slice(1);
  const at = raw.indexOf(":");
  if (at < 1 || at === raw.length - 1) return null;
  return { id: decoded(raw.slice(0, at)), key: decoded(raw.slice(at + 1)) };
}

/** The fragment naming the element `id` names, or the part of it `key` names.
 * The URL parser encodes what a fragment can't hold; escaping `%` first keeps a key
 * that holds one, such as a diagram's `node:Line%20Item`, from decoding to another. */
export const fragmentOf = (id: string, key: string | null = null) =>
  `#${encodeURIComponent(id)}${key === null ? "" : `:${key.replaceAll("%", "%25")}`}`;

// A `#thread=<id>` fragment names a thread, or one of its messages, rather than a place
// on the page (records/thread/address.js, `follow`).
const THREAD_FRAGMENT = "#thread=";

/** The thread or message id a fragment spells as `#thread=<id>`, or null. */
export const fragmentThread = (fragment: string) =>
  (fragment.startsWith(THREAD_FRAGMENT) &&
    decoded(fragment.slice(THREAD_FRAGMENT.length))) ||
  null;

/** The fragment naming the thread or message `id`. */
export const threadFragment = (id: string) =>
  `${THREAD_FRAGMENT}${encodeURIComponent(id)}`;

/** This page's URL with the fragment naming `element`, or the part of it `key` names. */
export const fragmentUrl = (element: Element, key: string | null = null) =>
  new URL(fragmentOf(element.id, key), location.href).href;
