# Browser support gaps

Leaf runs in current Chrome, Edge, Firefox and Safari, on phones as well as computers.
Chrome and Edge need version 132. Safari needs 26.2 (iOS 26.2): an earlier one stops at
“Couldn't show the latest — reload”. The first section lists the differences someone
reading a page may notice. The rest is for whoever changes Leaf: each gap that Leaf works
around or accepts, and how to tell when a browser has closed it. The file covers the gaps
found so far, so a feature that isn't here may still differ.

## Differences you may notice

- **Chrome and Edge.** Option cards laid side by side can set their titles a line apart
  where one card's labels wrap. In version 132 itself, pointing at a code block in a
  message shows no Copy button; Enter on the block copies it.
- **Firefox.** A diff's folds close at once, without animation. A paragraph can end on a
  single word. Comment boxes have no dictation. A thread card opened by a click shows no
  focus ring when you carry on by keyboard. In a scaled slide, pins and cards trail the
  words during a scroll and catch up as it ends. On a Mac, scrolling past the end of the
  page with a trackpad bounces sticky side columns too.
- **Safari on a Mac.** The keyboard can't select words on the page, so commenting on a
  passage takes a pointer; Leaf's own keys still move around the page. Tab stops only at
  text fields unless Safari's “Press Tab to highlight each item on a webpage” is on, and
  it never stops at a wide table or diagram that scrolls: click it, then use the arrow
  keys. Find in page opens a fold that holds a match but may not scroll to it. Option
  titles differ as in Chrome, and diff folds, focus rings after a click and scaled slides
  as in Firefox.
- **Safari on iPhone and iPad, and every other browser there.** The same as Safari on a
  Mac. Before iOS 27.3 the on-screen keyboard can cover the floating panel and an open
  comment box.
- **Antigravity's built-in browser.** A menu of choices is as wide as the picked one, so
  picking can shift the controls beside it.

## Record a gap

Record a gap and leave it, unless it shows on a path users take often, or loses typed
words, breaks an action, hides a control or moves what the user is aiming at. A
correction is a second answer to a question the browser already answers: every later
change has to keep it working, and someone has to notice when the browser catches up and
delete it. Where browsers differ on one feature and another does the job the same way in
all of them, use the second. An older browser may behave a little differently rather
than carry code that only it needs (`skills/leaf/SOUL.md`, "Keep Leaf's code plain"), as
long as typed words survive and every action stays reachable some way. A missing API
alone is no reason to block a browser, so record what still works as well as what fails.

An entry says what goes wrong, what Leaf does about it and where, and the recheck: the
smallest page or test that shows the gap, with the date and engine it last showed there
where that isn't the one below. A pass settles nothing unless the same page fails in the
engine the gap was recorded in. Name Playwright's engines by build, since two builds can
report one version. Rewrite an entry when its status changes, and delete it when the gap closes; what the code still needs to say about it, such as an older browser it keeps working, belongs beside the code. A gap that someone reading a page would notice also goes in the list above.

`uv run leaf-dev probe SOURCE --browser firefox` (or `webkit`) runs a probe or journey
in Playwright's engines, `--browser ios` runs one in Safari on an iPhone simulator, and
`leaf-dev stills --browser` compares a change's states in any of them. Every gap below
stood on December 21, 2026 in the engine it names as Playwright 1.66 ships it (Chromium
160, build 1259; Firefox 162, build 1586; WebKit 27.2, build 2405), unless its entry
says otherwise.

## Highlights

Leaf paints comment marks, search matches and syntax colours as CSS custom highlights.

### Highlight style inheritance

Firefox gives an element no highlight style from a rule on its ancestor ([bug
1999628](https://bugzilla.mozilla.org/show_bug.cgi?id=1999628)), and Safari 26 doesn't
either. So each highlight rule names the elements holding the words it paints
(`browser/elements.css`, `browser/runtime/marks.css`,
`packages/default/styles/text-document.css`, and `comment-marks.ts`, `holds`). Slotted
words are styled from their light parent, the one place all three engines read.

Recheck: a page whose only rule is `:root::highlight(m) { background-color: red }` over
a `<p>`'s words. The gap closes once they paint red. A suggestion's rules could then
name only its slot; the comment marks would still name each element, for its tokens and
`color-scheme`.

### A highlight's `light-dark()` colour in a dark region

An element that inherits a highlight style takes the colour computed where the rule
matched, so a rule on `:root` paints the light half in a dark region. That is the
specification ([CSSWG #13836](https://github.com/w3c/csswg-drafts/issues/13836)
discusses changing it), and the second reason the comment marks name each element.
Chromium also paints the light half where the element does match, if the rule names no
element, so Leaf writes no such rule (`browser/runtime/marks.css`).

Recheck in Chromium: `::highlight(m) { background-color: light-dark(red, blue) }` over
the words of a `<p>` with `color-scheme: dark`. The gap closes once they paint blue, as
`p::highlight(m)` does.

### A highlight that sets no colour in WebKit

Where two highlights cover the same words and the upper one sets only a background,
WebKit paints the words in their element's own colour rather than the lower highlight's.
The hover and current-location marks set no colour, so they paint under the comment's mark (`browser/runtime/marks.css`; `browser/widgets/lf-suggestion.ts`). Writing `color: currentcolor` on the upper rule doesn't help: the words keep their element's colour in WebKit, and take it in Firefox too.

Recheck: in a page with `body { color: red }`, give `[data-m]::highlight(a)` a blue
`color` and `[data-m]::highlight(b)`, of higher priority, a lime background, over the
same words. The gap closes once WebKit paints the words blue.
`test_marked_words_are_seen_and_told_apart` reads the ink off the drawn page.

### Font style in syntax highlights

`::highlight()` carries only properties that don't change layout (css-highlight-api-1),
in every engine, so a plain code block and a text document colour a token and drop its
bold or italic (`browser/runtime/lib/syntax-tokens.ts`). Recheck when the specification
allows `font-style` (it didn't on November 3, 2026).

### Highlight hit testing

`CSS.highlights.highlightsFromPoint` could say which comment mark the pointer is on, but
its cost grows with the ranges the page holds, and a hover's work must not grow with the
page. Firefox and WebKit also name a highlight under a box covering its words. So
`markHit` (`comment-marks.ts`) keeps an index of its own. Recheck by timing a call over
a mark on pages of 32 and 2,048 marks, and at a point under a covering box.

## Anchored and floating boxes

### An anchor's transforms in Firefox

Firefox resolves `anchor()` against the box layout gave the anchor, without any
transform on it or its ancestors. Mozilla [enabled transforms for Firefox
164](https://bugzilla.mozilla.org/show_bug.cgi?id=2059841). `anchorBox`
(`browser/runtime/dom/css-anchors.ts`) measures that laid-out box wherever
`anchorDropsTransforms()` finds the engine drops them, so pins, cards and chips stand on
a widened table and on a reveal.js slide; a mark can stand up to a pixel off. The
correction runs when Leaf places the box, so a transform that changes with no signal
leaves the box behind until the page sends `lf-layout`.

A scroll inside a scaled box is a separate gap: Firefox and WebKit carry an anchored box
by the scroll's layout pixels rather than the distance the words move. Mozilla [fixed it
for Firefox 163](https://bugzilla.mozilla.org/show_bug.cgi?id=2055371). The margin runs
a pass at such a box's `scrollend` (`scrollMisplacesAnchors`), so rows trail during the
scroll and stand right after it.

Recheck: `test_marks_stand_on_a_widened_table_in_every_engine` and
`test_marks_stand_on_a_scaled_slide_in_every_engine` fail without the corrections. Once
release Firefox follows transforms, delete the offset walk, the
`--lf-block-control-dw`/`dh` pair and the Firefox signal in
`test_each_legend_box_stays_on_what_it_names_without_a_pass`. Delete the `scrollend`
pass once Firefox and WebKit both keep a row on its words with the listener removed.

### A top-layer box its anchor's visibility hides, in Firefox

Firefox before 163, due January 12, 2027 (bug 2060883), still draws an open popover
whose `position-visibility` should hide it with its anchor. `lf-gloss` hides an open
card while its phrase is out of view (`drawsHiddenTopLayer`,
`packages/default/widgets/lf-gloss.ts`). Once release and Playwright's Firefox are both
163, delete it, its observer and the `data-lf-away` rule in `gloss.css`, and check that
`test_an_open_card_leaves_the_window_with_its_phrase` still passes.

### An anchor inside an SVG foreignObject in Chromium

A box anchored to HTML inside an SVG `<foreignObject>` takes its `anchor()` fallback and
stands off the window. `anchorElement` (`css-anchors.ts`) anchors through the drawing
instead, in every engine, so a mark against a target in a scroller inside a drawing
stays put as that scroller scrolls. Recheck with a fixed box at `left: anchor(--a left,
-9999px)` against a button in a `foreignObject`, or
`test_a_chip_stands_beside_a_link_in_an_svg_drawing_s_html` with that step removed.

### Naming a shadow-tree box from the document

`css-anchors.ts` names boxes through document `::part()` rules. Firefox doesn't anchor
through a re-exported `exportparts`, so a box deeper than the first shadow tree anchors
through its host. WebKit doesn't resolve a typed `attr()` anchor name inside `::part()`,
so the runtime writes one rule for each name. Recheck both on a fixed box anchored to a
part.

### A reveal of an anchored fixed box before the next frame in Chromium

A fixed box anchored to page content takes a scroll at the next frame, as the
specification allows. In Chromium, each reveal made in the meantime (`scrollIntoView`,
focus, a caret) scrolls the page again for where the box stood. The root drops its
scroll padding while the user writes in a floating box (`base.css`,
`data-lf-floating-editor`), and Leaf waits for the rendering update after its own scroll
before reading a scene (`dom/arrivals.ts`, `scrollDrawn`).

Recheck: in an 860px window, stand a 20px fixed box on an anchor at 2000px of a 4000px
body whose root has `scroll-padding-bottom: 100px`, 830px down, and call
`scrollIntoView({block: "nearest"})` three times in one task. The gap closes once three
calls scroll as far as one.

### A fixed box's new default anchor before the next frame in Chromium

A fixed box whose `position-anchor` changes, on a scrolled page, reads off by the scroll
until the next rendering update, though Chromium paints it right. `floating.ts` reads a
card's new place from the placement rather than the box (`clientBox`). Recheck by
changing the anchor in an animation frame callback and reading the box there and in the
next frame; the gap closes once the two agree.

## Layout and painting

### Frame margin trimming

The frame-edge rules in `browser/styles/components/rendered.css` stand in for
`margin-trim: block`, which Firefox lacks (bug 1506241). Once Firefox ships it, weigh it
against those rules, the edge tokens and `--lf-holds-edge`: Chromium and WebKit leave
the margins of a flex or grid box's items untrimmed. Recheck with
`test_block_margins_follow_density_frames_and_the_column_on_one_page` and
`test_a_row_at_a_frame_edge_holds_the_trim_by_declaring_it`.

### A pane's body sized by `stretch` in Firefox

A pane's body with an `auto` inline margin would draw 0px wide, so
`browser/elements.css` gives it `inline-size: stretch`, which Firefox takes only as
`-moz-available`. Once `CSS.supports("inline-size", "stretch")` is true in Firefox, drop
the prefixed declaration.

### A grid item's height after its grid changes width, in Safari

WebKit reused the height a grid item had at its grid's previous width, where the row is
`auto` and the item's `min-block-size` isn't ([bug
326939](https://bugs.webkit.org/show_bug.cgi?id=326939)): on an iPhone, option cards
stood several times too tall. WebKit fixed it in `324127@main`, and builds 2388 and 2405
draw it right, but the Safari 27.3 notes don't list the fix. The live `lf-options` grid
and `.lf-rows` size their rows `minmax(min-content, auto)`
(`packages/default/styles/options.css`, `browser/styles/components/controls.css`), which
avoids it.

Recheck once a Safari release notes the fix: with those rules removed, load a page with
a titled `lf-options` group 200px wide, widen it to 402px, and compare its card heights
with a fresh load at 402px.

### Baseline content-alignment

Option cards laid across align their titles with `align-content: first baseline`
(`packages/default/styles/options.css`). Chromium and WebKit parse it and leave the
contents at their start, so a card whose chips wrap sets its title a chip line lower
than its neighbours'. Firefox aligns them, but only through a layout of the whole row, so `lf-options.ts` reads no layout while it renders. Table cells with `vertical-align: baseline` can't stand in: Firefox leaves their row short and clips the contents it moved. Recheck with the `browser` case of
`test_cards_laid_across_align_their_titles_whatever_chips_open_them`, extended to its
`all` row; its Firefox case catches a render that splits the row's first layout.

### A hanging indent in a box sized to its content in Firefox

Firefox counts a `hanging` text-indent once for each wrapped row when it measures how
wide a box's content needs to be, after the text or style changes. Long lines ran off a
file editor, and a code block widened its table column past the page. Leaf writes every
hanging indent as `min(<hang>, 100%)` (`browser/runtime/marks.css`,
`[data-lf-pre-line]`), which counts as 0 there and draws the same.

Recheck: in a 300px flex box with one flexible item, give a wrapping line `text-indent:
10ch hanging`, change its `padding-right`, and read the item's width before and after;
the gap closes once both are 300.
`test_a_file_editor_wraps_a_long_indented_line_inside_it` holds the file editor to it.

### A moved box's place in flow in Firefox's scroll size

After a restyle such as a focus ring, Firefox counts a box moved by a relative offset or
a translate at its place in flow too, so the page can scroll sideways.
`browser/layouts.css` places an `available` block by a negative margin instead. Recheck:
in a 1728px window, put a paragraph and a block with `position: relative; left: -480px;
width: calc(100% + 960px)` in a 720px centred column, outline the paragraph, and read
the root's `scrollWidth`; the gap closes once it stays 1728.

### A grid scroller's end padding beside a sticky item in Firefox

Firefox leaves a grid scroller's end padding out of its scroll range when one of its
items is sticky. A margin card's transcript is a block scroller for this reason (`annotation-chrome.css`). Recheck: a 100px grid scroller with 8px of end padding, a
150px item and a 20px sticky item reports a `scrollHeight` of 178 once the gap closes.

### A subgrid scroller's `auto` scrollbar

Every engine lays a subgrid's items out without the room an `overflow: auto` scrollbar takes, so words run under the bar where bars take room (Linux, Windows, macOS with a mouse). Firefox last showed it on Linux on October 30, 2026, since headless Firefox draws only bars that take no room. No scroller in Leaf is a subgrid. Recheck a two-column grid holding an 80px-tall
subgrid with `overflow-y: auto` and tall content, where bars take room: once its
`scrollWidth` matches its `clientWidth` in all three, a scroller may be one.

### A mask smaller than an inline box in WebKit

WebKit paints an inline box's whole background where its only mask layer is smaller than
the box, which drew the mark after an external link as a solid bar. A second,
transparent gradient layer corrects it (`surfaces.css`). Recheck: an inline `<i>` with
40px of inline padding, a red background and a 10px square mask should paint 100 red
pixels.

### `calc()` in `overflow-clip-margin` in Chromium

Chromium rejects `overflow-clip-margin: calc(2px + 5px)`, and WebKit has no such
property, so a text field states a plain length (`annotations/composing/text-field.ts`)
and the deck avoids the shorthand (`packages/deck/defaults.css`). The gap closes once
the computed value reads `7px`.

### Pretty line breaking in Firefox

Firefox lacks `text-wrap-style: pretty`, so a paragraph in the reading face can end on
one word. Left as it is; Firefox takes the value once it ships it.

### A stroked line's box in Chromium

Chromium and WebKit measure an SVG shape without its stroke, so a part drawn as one
straight line has a box 0px tall and Leaf's ⌥ aim draws nothing on it, though an ⌥-click
still comments on it. Left as it is, since a chart's bars are usually rectangles.
Recheck by reading the height of a horizontal stroked `<path>`'s
`getBoundingClientRect()`.

### Capture area rendering

`browser/runtime/host/page-image.ts` redraws the DOM with SnapDOM. Text can wrap
differently, native form controls look different, a sample's empty editor loses its
placeholder, and other sites' frames stay blank. Missing images are reported on the
attachment; missing CSS backgrounds and fonts may not be. When updating SnapDOM, compare
a crop with a native screenshot in each engine (`build/vendor.mjs` holds Leaf's
adaptations).

## Folding and motion

### Intrinsic block retirement motion

Firefox has neither `calc-size()` ([bug
1896734](https://bugzilla.mozilla.org/show_bug.cgi?id=1896734)) nor `interpolate-size`
([bug 1945962](https://bugzilla.mozilla.org/show_bug.cgi?id=1945962)), and doesn't
animate `display` ([bug 1834877](https://bugzilla.mozilla.org/show_bug.cgi?id=1834877)).
`foldBlock` and `unfoldBlock` (`browser/runtime/dom/motion.ts`) animate to or from a height measured in pixels there, and `foldBlock` holds a retired block drawn with an inline `display` until its fold ends. The folds of a diff's files (`packages/diff/styles/disclosure.css`) also need `interactivity`, which WebKit lacks too, so they close at once in both. When Firefox ships all three, delete the pixel branches and the `display` hold.
`test_a_decided_change_folds_away_rather_than_vanishing` runs in both engines.

### A stuck sticky box bounces with the page

Firefox on macOS bounces a root-sticky box with trackpad overscroll. The contents map
stands fixed (`packages/default/styles/toc.css`); Layout's sticky boxes still bounce
(seen November 26, 2026). Recheck with a native trackpad fling, since headless
Playwright supplies no overscroll.

## Large pages

### Styling content Firefox skips

Firefox styles every element inside a box whose content it skips on each restyle that
reaches it, where Chromium leaves it unstyled until drawn. So in Firefox a restyle that
reaches a long listing costs all its rows. Leaf keeps its own writes off the rows while
a page loads (`text-document.css`; `lf-text-document.ts`, `drawLater`), and avoids
sibling selectors with no parent named, since Gecko answers an insertion by restyling
every later sibling's subtree. A newly started Firefox also restyles the page as fonts
load.

Recheck: set an inherited custom property on a `<pre>` of 97,000 rows in runs of 128
with `content-visibility: auto`, each numbered by a `::before` counter, and time the
next frame: 70 to 77 ms in Firefox, 17 to 19 in Chromium.

### An `auto` box under a fold in Firefox

Firefox reports every `content-visibility: auto` box under a shut fold as drawn, so a
text document in a reopened disclosure would draw all its runs at once. Its runs are
`visible` under a fold (`packages/default/styles/text-document.css`). Recheck by
deleting that declaration and running the `details` arm of
`test_opening_a_tab_or_disclosure_again_draws_only_the_lines_in_view`; once it passes in
Firefox, the rule can go.

### A landing in a skipped `content-visibility: auto` box in Firefox and WebKit

Firefox doesn't draw a skipped box that a script scrolls into until the next rendering
update, so a landing computed from its estimated size shows another stretch of a long
text. Travel draws the box it lands in for the jump (`features/anchor-travel.ts`,
`drawForLanding`). The first row of a run still moves in Firefox and WebKit even then,
when the run above it is drawn at another height than its estimate; Leaf sizes a text
document's runs to their lines, which keeps the two close.

Recheck: on a page of 200 undrawn runs of 20 wrapped rows, scroll a row 150px below the
window's top and read its place over the next frames.
`test_a_long_text_document_draws_the_lines_in_view_and_keeps_the_rest_whole` covers the
landing in Leaf.

### A skipped `content-visibility: auto` box keeps its drawn height

Every engine keeps the height a skipped box was drawn at whatever its
`contain-intrinsic-size` says, against css-sizing-4 ("Last Remembered Size"), so End
fell short in a long text after a resize. `lf-text-document.ts` (`forget`) resolves each
such run's style once without `auto`, which all three engines answer by forgetting; the
drag after the narrowing in
`test_a_long_text_document_draws_the_lines_in_view_and_keeps_the_rest_whole` fails if
one stops. Recheck: draw a box with `contain-intrinsic-size: auto 100px`, scroll it
away, write `300px`, and read its height; 300 is right.

### A style read lays out a size container's contents

`getComputedStyle` on a stale element inside a size container lays out everything stale
in the container, in Chromium once a size query is evaluated against it and in Firefox
always. Under a page Layout, `body` is such a container (`lf-shell`), so page search's first read inside a closed fold pays for the whole fold. Left for now: the container gives a narrow column and a widget's `100cqi` the shell's width. Rewriting the `lf-shell` size queries as style queries may lift it in Chromium; that is untried on a Leaf page. Recheck by timing
`getComputedStyle` on the last of 20,000 rows after toggling their parent's `display`,
with and without `body { container-type: inline-size }`.

### A recomputed length less a percentage counts as a change in Chromium

A registered `<length-percentage>` property whose value mixes a length and a percentage counts as changed on every restyle of its element, which restyles everything under it. Making the property non-inheriting doesn't help where the element also states a length in container units.
The column states its end room, `--lf-breakout-end`, registered `*`
(`browser/layouts.css`). Recheck by registering it `<length-percentage>` again:
`test_a_focus_move_near_a_long_pages_end_restyles_what_focus_marks` fails while the gap
stands.

### A root's touch-action in Firefox

Draw mode and Capture area set `touch-action` on `html` (`browser/runtime/chrome.css`),
and every engine does work for the whole page each time it changes. Chromium restyles
each element it draws, though not what `content-visibility` skips, and Firefox updates
every box: 24 ms on a page of 1.5 million elements. Scoping the rule to `(any-pointer:
coarse)` would avoid that, but Firefox on the Steam Deck reports no touchscreen, so a finger there would pan the page instead of drawing
([bug 1870900](https://bugzilla.mozilla.org/show_bug.cgi?id=1870900)). Recheck by
toggling the rule on a page of 900,000 rows and reading
`document.body.getBoundingClientRect()` each time; the gap stands while that takes
several times as long as toggling an attribute no rule reads.

### Shared constructed stylesheets in shadow roots in Chromium

Blink merges a constructed stylesheet once for every shadow root that adopts it, and an identical `<style>` element once in all. `shadow-stage.ts` therefore gives each shadow
stage the theme as a `<style>`, which cut the CPU a 256-section page took to load from
4.2 s to 2.4 s. Recheck by adopting one constructed sheet there and running `uv run
leaf-dev bench diffs --read cpu --sizes 64,256 --rounds 3 --base`.

## Focus, keys and selection

### Safari before 27.3 and iOS 26.1

Safari 26.1 has neither `window.navigation` (`browser/runtime/records/history.ts`) nor
`document.caretPositionFromPoint`, and a page stops at "Couldn't show the latest —
reload". Both arrive in [Safari
26.2](https://webkit.org/blog/17640/webkit-features-for-safari-26-2/). The viewport's
`interactive-widget=resizes-content`, which keeps the floating panel and an open comment
box above the on-screen keyboard, arrives in [Safari
27.3](https://webkit.org/blog/18661/webkit-features-for-safari-27-3/) (December 14,
2026). Left unguarded, since current stable browsers have all three. Playwright's Linux
WebKit logs the unread viewport key as a console error, which
`src/leaf/pages/render_check/scheme.py` drops until Playwright bundles 27.3.

Recheck on iOS 27.3 by opening `examples/catch-up.html`, sending an image from the
bottom comment box, and opening an anchored comment box: the panel, thumbnail, Send and
field should stay above the keyboard.

### A keyboard caret in Safari

Safari has no caret browsing, so the keyboard can't select words to comment on
(`panel/page-keys/page.ts`, `browser.caret`). An age an author wrote takes a Go-to hint
that shows its time (`go-to-sequence.ts`, `pageAges`). An age a widget wrote, a
message's time, and the time of a row reached by arrows have no keyboard route there.
Recheck: collapse the selection in a paragraph, press F7 and ArrowRight, and read
whether `getSelection().focusOffset` moved.

### Keyboard-focusable scrollers in Safari and negative-`tabindex` shadow hosts in Chromium

`browser/runtime/dom/reach.ts` lends no `tabindex` for overflow and relies on the
browser to make a scroller focusable, as Chrome 132 and Firefox do.

- **Safari** doesn't, so Option+Tab skips an overflowing table, diagram or pane body
  that holds no control. Clicking into the box and using the arrow keys scrolls it.
  Document code blocks still take Tab (`claimReachStop`, `dom/focus.ts`).
- **Chromium and Firefox** give such a scroller no focus from a click, so `dom/focus.ts`
  lends the innermost one a `-1` stop for the press (`pressedScroller`).
- **Chromium** also skips a scroller whose only focusable descendant sits in a shadow
  root on a host with `tabindex="-1"`. Left as it is. Recheck by tabbing into such a
  scroller.

### A control's own arrows after focus leaves it in Chromium and WebKit

A key pressed at a control the user scrolled away from lets go of it first, and Chromium
and WebKit still apply a radio's, slider's or select's own arrow to it. The controller
withholds those arrows in every engine (`panel/page-keys/controller.ts`;
`dom/focus-targets.ts`, `controlNavigationKeys`), so the arrow that lets go scrolls
nothing. Recheck on a page holding two radios whose capturing `keydown` listener blurs
the focused element: the gap closes when ArrowDown leaves the first radio checked.

### Keyboard modality after a click in Firefox

Firefox and WebKit never match `:focus-visible` on a clicked thread card however the
user then types, so nothing marks the card the thread keys act on. `dom/focus.ts`
(`visibleFocus`) follows the browser. Recheck on `review-a-plan`: click the first margin
marker, press Shift, and read whether the card's `.lf-page-thread` matches
`:focus-visible`.

### Selecting words inside a button in WebKit

WebKit starts no text selection inside a form control. So a control whose label is the
page's own words is a span with a role (`browser/runtime/lib/controls.ts`,
`selectableAttributes`). Recheck by double-clicking a word in a `<button>` styled
`user-select: text` and reading the selection.

### A selection written during focus in WebKit

WebKit reveals a selection written inside an editor's `focus` event even where the focus
call prevented scrolling, which scrolled a page to a sample's editor (WebKit 26.6,
October 25, 2026). `LeafEditorView` (`browser/runtime/annotations/editor-view.ts`)
writes the caret after its own `focus()` returns; an arrival by Tab still writes it
inside the event, and whether that scrolls is unverified. Recheck
`test_sample_editor_focus_preserves_outer_scroll_and_the_caret[webkit_browser]` with the
listener writing the selection on every arrival (`#focusing` never set).

### Browser dictation in comment boxes

A comment box offers dictation where `SpeechRecognition` or `webkitSpeechRecognition`
exists (`browser/runtime/records/comment-field.ts`), which excludes Firefox. The
interface can exist without a working service, as in Codex's built-in browser, which
answered `network`. Real speech was never transcribed in a test (October 11, 2026);
recheck with a microphone in the browser concerned.

### A custom state set's own contents in WebKit

WebKit collects `ElementInternals.states` while a script holds only the
`ElementInternals`, so `has` can say false for a state the element still matches. The
text field holds the set itself (`annotations/composing/text-field.ts`, `#states`).
Recheck: on an element holding only its internals, add a state, make garbage for a few
turns, and compare `internals.states.has(name)` with `matches(":state(name)")`.

## Scrolling, history and frames

### A traversal's own scroll restoration under the Navigation API

Firefox restores a history entry's saved offset just after `popstate`, though Leaf
intercepted the traversal with `scroll: "manual"`, and Firefox and WebKit reveal the
fragment's `hidden="until-found"` target. `browser/runtime/records/history.ts`
(`traversalApplied`) scrolls the page back to its placement in the next rendering
update. `test_back_to_a_fragment_the_page_has_hidden_since_lands_on_it` covers it in
Chromium and Firefox. Recheck: intercept a traversal, scroll in the handler, and read
the offset after `popstate`.

### Firefox drops focus as it applies a same-document traversal

Firefox 160 blurred the focused element in the task that fires `popstate`, so after
Forward the next key started from the top of the page. `records/history.ts` puts focus
back once the traversal has applied. Recheck: log `focusout` during Forward in a stock
Firefox; one with no script on its stack just before `popstate` is the drop.
Playwright's Firefox 162 kept focus through Back on a plain page, so the drop may be
gone.

### A keyboard scroll's `scrollend` on every frame in WebKit

WebKit sends `scrollend` on each frame of a PageDown's or Space's animation, so each
reader of a scroll's end runs on every frame (`dom/arrivals.ts`, `watchScrollEnds`), and
a Leaf step pressed during the scroll is lost or cuts it short. Left as it is. Recheck
by counting `scrollend` events across one PageDown in Safari. Playwright's build 2370
sent twelve and its build 2405 sends one, so the gap may have closed.

### Native reveal bounded to its scroller

Firefox's `scrollIntoView({container: "nearest"})` could also move an outer scroller, so
Leaf walks the scrollers itself (`browser/runtime/readings/landing-scroll.ts`,
`scrollIntoView` with `within`). Recheck a partly clipped strip's inner and outer
offsets before replacing the walk.

### Percentage scroll margins in Chromium

On a Leaf page, an observer with `rootMargin: "100%"` and a percentage `scrollMargin`
read a sample far below the window as near it, so `nearObserver`
(`browser/runtime/dom/geometry.ts`) states its scroll margin in pixels. A plain page
reads the percentage right. Seen in Chromium 158 on November 11, 2026. Recheck by
observing the frame of an `<lf-sample>` under a 400vh spacer in `uv run leaf-dev probe`,
with each form.

### Find-in-page scrolling to folded content

WebKit reveals a match inside `hidden="until-found"` without scrolling to it ([bug
304174](https://webkit.org/b/304174), open on December 21, 2026). This is the published
bug, not a local reproduction. Recheck native find on text inside a diff file the filter
leaves out.

### State-preserving content reordering

Leaf moves nodes with `moveBefore`, which keeps focus, the caret and a frame's document
(`browser/runtime/dom/dom-move.ts`). WebKit lacks it, so there an ordinary insertion
restores focus and caret and reloads a moved frame.
`test_retained_moves_keep_native_editor_and_frame_state` exercises both paths.

Chromium has two gaps of its own after such a move. `:hover` can stay on the ancestors a node moved away from until the pointer crosses them again, which `leaf-dev probe` and `stills` correct for (`catch_up_hover`). Before Chromium 160, a focused node moved through a hidden parent also stops matching `:focus-within`, so a selector for the focused editor asks for `:focus`.

### Clearing a shadow host unloads its frames in WebKit

`replaceChildren()` on an element with a shadow root unloads every frame in that shadow tree, as `textContent = ""` does where the element has children, so `shadowStage` (`browser/runtime/shadow-stage.ts`) removes a host's children one
by one. Recheck with `test_a_diff_revision_leaves_a_line_thread_where_it_stands`.

### A non-inheriting property taken with `inherit` in WebKit

A child that takes a registered `inherits: false` property with `inherit` keeps its
first value when only that property changes on its parent. So the column's room
properties inherit, and a box outside the column's flow sets them back to zero
(`browser/layouts.css`). Recheck: change a parent's `--len` from 10px to 30px and read
the height of a child with `--len: inherit; height: var(--len)`.

### A sample's page out of view in Chromium

Chromium renders a sample's page, whose origin is opaque, once as it loads and then not until its frame shows, so work that waits on a rendering, such as a chart's first layout, waits too. Firefox 162 and WebKit do the same, though Firefox 159 kept rendering. Leaf counts what a sample's page still has to do only while its frame
shows, apart from the first height of one laid out as a block
(`browser/runtime/host/sample.ts`), and `page check --render` brings each waiting frame
into view (`render_probes.py`, `start_near_work`). Recheck with
`test_a_chart_in_a_sample_off_screen_waits_for_the_reader_and_a_check_shows_it`.

## Antigravity's built-in browser

### Select width under Antigravity

Antigravity's desktop app injects a user-origin `appearance: base-select !important` on
single-line selects, which no page style can override, so a select takes its picked
option's width. `browser/styles/components/controls.css` keeps the control aligned and
legible, and the width is accepted. Seen in 2.40.0, and 2.42.0 has the same Chrome 152;
recheck by reading a select's computed `appearance` and its width before and after a
pick.

### Select crash under Antigravity

The same Chrome 152 crashes its renderer on a `base-select` select whose `overflow` or
`overflow-clip-margin` a `revert-layer` rule decides. `browser/styles/chrome-guard.css`
gives those properties values of their own on selects in Leaf's chrome. Recheck with
`<style>select { all: revert-layer; appearance: base-select;
}</style><select><option>One</option></select>` in Antigravity's Chromium; Playwright's
Chromium 149 to 160 don't crash. The rule can go once that page survives or Antigravity
stops forcing `base-select`.

## Test browsers

These affect only Leaf's own checks and tools.

### Walking every element of a page of millions in Chromium

Chromium's renderer runs out of memory after a couple of dozen back-to-back walks over a
page of about 3 million elements (Chromium 158, November 15, 2026), and each Playwright
CSS selector is one such walk. A check that drives a page that size finds controls with
`document.querySelector` inside `page.evaluate` and clicks the returned position with
`page.mouse` (`dev/leaf_dev/browser.py`). A forced full collection between walks (CDP
`HeapProfiler.collectGarbage`) prevents it, which is the recheck.

### Native select keyboard input in the test engine

In all three of Playwright's headless engines on macOS, a focused native select ignores
the arrows, Space and Enter, on a plain page too, while typing a letter still picks. Try a plain select with `leaf_dev.browser.headless_shell` before reading such a failure as Leaf's.

### Page cache

Playwright turns off the back/forward cache in the browsers it launches, so `test_a_page_cache_round_trip_keeps_the_sample_connected` sends the page's lifecycle events itself and doesn't show that a browser keeps the page. When changing `CACHE_CONTROL` (`src/leaf/serving/http_security.py`) or a sample's lifetime, check a real Back: launch full Chromium (`channel="chromium"`) without `--disable-back-forward-cache` and wait for Back's commit, since a restored page fires no `load`, and use an installed Firefox. Safari has not been checked.

### Fixed layers missing from Firefox screencast frames

Playwright's Firefox screencasts sometimes leave out fixed layers that a native
screenshot of the same moment shows (Firefox 155, October 22, 2026), so a Firefox
recording can't prove that something was on screen in every frame
(`dev/leaf_dev/panel_paint.py` samples Chromium's instead).
