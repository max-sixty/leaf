/* Compiled from drawn-source.ts by build/typescript.mjs; edit that file. */ /* What the page draws from its source rather than as the words in it, and the source of
   each such element as a comparison reads it (features/version-comparison.js).

   `drawnFromSource` selects those elements: a native drawing or control, and a widget
   whose module draws what the author gave it as data, attributes or a template. The
   registry says which widgets those are, so a package's own widget is one by its
   declaration.

   `sourceKey` is what the author wrote for such an element, less what no reader sees, so
   two revisions of one element have the same key exactly where they look the same. It
   leaves out ids, which a tool that draws anew often mints anew, and reads a reference to
   an id inside the element as the place of what it names. It leaves out what sizes and
   dresses the element as a whole, as the comparison does for a block of words. It can't
   leave out what only a widget's own notation knows is unseen, such as a diagram's
   description or a comment in a chart's code. */
import { DRAWING_TAGS } from "../lib/shown-box.js";
import { bodyIsData, elementDeclarations, upgrades } from "../state/registry.js";


const CONTROLS = ["input:not([type='hidden' i])", "meter", "progress"];
const HELD_PAGE = "template:not([shadowrootmode])";

/** The selector of every element the page draws from its source. */
export function drawnFromSource()         {
  const declared = elementDeclarations();
  // Whether everything `tag` shows comes from data or attributes, its own or its members'.
  // `over` holds the tags being asked about, since a member may hold its own kind.
  const holdsNoWords = (
    [tag, entry]                                      ,
    over                    = [],
  )          => {
    if (over.includes(tag)) return true;
    if (entry.verbatim) return false;
    if (entry.content === "empty" || bodyIsData(entry) || entry.inputs) return true;
    if (entry.content !== "members") return false;
    const members = declared.filter(([, { owners }]) => owners?.includes(tag));
    return (
      members.length > 0 && members.every((each) => holdsNoWords(each, [...over, tag]))
    );
  };
  return [
    ...DRAWING_TAGS,
    ...CONTROLS,
    // Its own module draws an element, or its owner's.
    ...declared
      .filter(([tag, { owners }]) => upgrades(tag) || owners)
      .map((each) =>
        holdsNoWords(each) ? each[0] : `${each[0]}:has(> ${HELD_PAGE})`,
      ),
  ].join(",");
}

// What a native drawing or control shows, of all its attributes.
const SHOWS = new Set(
  "src srcset srcdoc data poster type value checked min max placeholder".split(" "),
);
// What sizes and dresses the outermost element as a whole, and Leaf's own marks on one.
const WHOLE = new Set(["class", "style", "restated", "overruled"]);
const WHOLE_SVG = new Set(["class", "style", "width", "height", "version"]);
const UNSEEN = /^(id|role|alt|tabindex|focusable|xmlns|aria-.*|.*:.*)$/;
const seen = (el         ) => !["title", "desc", "metadata"].includes(el.localName);

// Where a document's delivery serves the page's own files (`DeliveryAddress`), which
// differs between two revisions that name the same file.
const DELIVERY = /(^|[\s"'(,])(?:\/[^\s"'(),/]+)*(?=\/(?:page|media)\/)/g;
const REFERENCE = /#([^\s"'(),;{}.>+~[\]:]+)/g;

const childrenOf = (el         ) =>
  (el.localName === "template" ? (el                       ).content : el).childNodes;

/** What the author wrote for `root`, less what no reader sees. */
export function sourceKey(root         )         {
  const svg = root.localName === "svg";
  const native = !svg && !root.localName.includes("-");
  const whole = svg ? WHOLE_SVG : WHOLE;
  const places = new Map                ();
  let place = 0;
  const count = (el         ) => {
    if (el.id && !places.has(el.id)) places.set(el.id, place);
    place++;
    for (const child of childrenOf(el))
      if (child instanceof Element && seen(child)) count(child);
  };
  count(root);
  const read = (value        , delivered = true) => {
    let out = value.replace(/\s+/g, " ").trim();
    if (delivered && (out.includes("/page/") || out.includes("/media/")))
      out = out.replace(DELIVERY, "$1");
    if (places.size && out.includes("#"))
      out = out.replace(REFERENCE, (all, id) =>
        places.has(id) ? `#${places.get(id)}` : all,
      );
    return out;
  };
  const key           = [];
  const write = (el         ) => {
    const attrs           = [];
    for (const { name, value } of el.attributes) {
      const plain = name === "xlink:href" ? "href" : name;
      if (plain !== name && el.hasAttribute(plain)) continue;
      if (native ? !SHOWS.has(plain) : UNSEEN.test(plain)) continue;
      if (el === root && whole.has(plain)) continue;
      attrs.push(`${plain}=${read(value)}`);
    }
    key.push(`<${el.localName}`, ...attrs.sort());
    let words = "";
    const close = () => {
      const said = read(words, el.localName === "style");
      if (said) key.push(`"${said}`);
      words = "";
    };
    for (const child of childrenOf(el))
      if (child instanceof Text) words += child.data;
      else if (child instanceof Element && seen(child)) {
        close();
        write(child);
      }
    close();
    key.push(">");
  };
  // An image in a `picture` is drawn from the sources beside it.
  const { parentElement: around } = root;
  write(around?.localName === "picture" ? around : root);
  return key.join("\n");
}
