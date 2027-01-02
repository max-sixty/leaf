/* `lf-age`: how far a moment or a day is from now, in the wording every age on the page
   has (state/clock.js, `ago`), kept current as the page's clock ticks, with the tooltip
   every time has, the clock time or date behind it, which its own `title` says
   (readings/title-tips.js).

     <lf-age datetime="2026-11-24T18:05:00Z">24 Nov, 18:05 UTC</lf-age>
     <lf-age datetime="2027-01-30"></lf-age>

   An author writes it in the page, in a message or in a widget's template, with
   the time in their own words inside it or with nothing, and changes its `datetime`
   to show another moment.

   The decisions it embodies:

   - It is Leaf's own element, defined on every page, so it upgrades wherever it
     appears, in a shadow tree too, with no import. A package's widget could not be
     drawn from every template: its module loads only where its tag stands in markup
     the loader reads (records/widget-loader.js), and a page's own widget may not import a
     package's module. It would also need Leaf's wording (`ago`) kept public.
   - The words the author wrote in it stay in the document, undrawn: the age stands
     in a shadow root that has no slot, as a typeset formula stands over its LaTeX
     (readings/formulas.js). They are the page's words to every reader of its text, the file
     the server reads and a comment's quote among them, so a quote across an age holds
     the time the author wrote and still finds its passage after the age has ticked,
     where a quote of the age would lose it at the next tick. An age pays what a
     formula pays for that: a thread's mark stands on the words round it and not on
     it, and Leaf's page search finds the written time and not the age. A served
     page draws the words until the runtime has defined the element. A file that runs no script can't keep an age, so a static
     export draws the words too, or the clock time where the author wrote none
     (server/pages/static-export.js).
   - It is an Effect UI component published as a custom element
     (`BrowserHost.defineElement`), each age a small root of its own in its shadow root,
     the one exception to one root per document. A mounted widget would make each age a
     stage Leaf dresses and watches (shadow-root.js), which a list of ages pays
     once for each. Its view reads its words from the clock as every age the page draws
     reads them (state/clock.js, `AgeWords`), so a tick that leaves the words as they
     were draws nothing, and a page nothing ticks, such as an interactive export, keeps
     the age its last tick gave.
   - Its `title` stands on the element itself, which a pointer rests on and Go-to lands
     on.
   - It stays inline, and never breaks across two lines. The kernel's rule on its host
     keeps its words together (`lf-age` in styles/components/surfaces.css), since its own
     tree holds no sheet, for the reason given there. A zero-width no-break
     space (U+FEFF) leads the words, in the same text: Firefox selects nothing on a
     double-click of the first word of a shadow tree that stands flush against its
     host's start, and a comment made from that has no passage. A span round the
     words doesn't cure that. The character stands in the words' own text, so a caret
     either side of it stands before the age's first figure, the letter a measure of
     the caret reads (dom/native-selection.js, `userCaret`); the character has no width to
     measure. JavaScript counts that character as white space, so a reading of the
     age's text that trims it, as a test's text match does, reads the words alone; a
     copy that takes in an age carries the character. Three other cures fail: a word
     joiner (U+2060) stays in every such reading; after a zero-width space (U+200B)
     Chromium drops the space a line break in the source leaves before the tag; and
     an inline block takes no underline or strike from a link or an `<s>` round it,
     parts from an opening bracket before it, lets a comma after it start the next
     line, and is undone by a page that restyles the element. */
import { BrowserHost, Effect, Html, Mount, Schema, Stream } from "/vendor/effect-ui.js";
import { clockTime } from "./lib/clock-time.js";
import { setAttrIfChanged } from "./lib/dom-diff.js";
import { AgeWords } from "./state/clock.js";

/** Says `title` on the age that draws the element this mounts on. */
const HostTitle = Mount.makeStream(
  "Age.hostTitle",
  { args: { title: Schema.NullOr(Schema.String) } },
  (node: Element, _args, changes) =>
    Stream.drain(
      Stream.mapEffect(changes, ({ title }) =>
        Effect.sync(() =>
          setAttrIfChanged((node.getRootNode() as ShadowRoot).host, "title", title),
        ),
      ),
    ),
);

const Age = Html.component({
  name: "leaf/Age",
  props: Schema.Struct({ datetime: Schema.NullOr(Schema.String) }),
  model: Schema.Null,
  message: Schema.Never,
  reads: {
    words: {
      provider: AgeWords,
      select: (_model, { datetime }) => `ago ${datetime ?? ""}` as const,
    },
  },
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const { datetime } = h.props;
    return h.time
      .attr("datetime", datetime ?? undefined)
      .attr("dir", "auto")
      .onMount(HostTitle({ title: clockTime(datetime) || null }))
      .children(`\ufeff${h.reads.words}`);
  },
});

/** Defines `<lf-age>` as its Layer is built; the entry module provides it with the
 *  document's other Layers, before any widget's module loads, so a template that draws
 *  an age needs no import. */
export const AgeElement = BrowserHost.defineElement("lf-age", Age, {
  props: { datetime: null },
  attributes: { datetime: Schema.String },
  shadow: true,
});
