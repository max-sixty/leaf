# Browser support gaps

Leaf runs in current Chrome, Edge, Firefox and Safari, on phones as well as computers.
Chrome and Edge need version 132, Safari on a Mac needs 26.2, and an iPhone or iPad
needs iOS 18.6. From iOS 18.0 to 18.5 a page still starts, and nothing on it says that
comments may not work. Before 18, Safari shows the page to read, under a notice naming
the versions, and takes no comments or answers. The first section lists the differences
someone reading a page may notice. The rest is for whoever changes Leaf: each gap that
Leaf works around or accepts, and how to tell when a browser has closed it. The file
covers the gaps found so far, so a feature that isn't here may still differ.

## Differences you may notice

- **Chrome and Edge.** In version 132 itself, pointing at a
  code block in a message shows no Copy button; Enter on the block copies it. Before
  version 137, a comment on words that run into or out of a formula or a file tree quotes
  only the side the selection began on. Before version 161, a row that a widget moves can
  stay drawn in its old place, or the tab can close, when the row holds a widget drawn in
  a shadow tree of its own.
- **Chrome and Edge on a Mac.** A quote in Arabic is drawn slanted, and so is one in
  Chinese, Japanese or Korean where the page doesn't name its language.
- **Firefox.** A paragraph can end on a single word. Comment boxes have no dictation. A
  thread card opened by a click shows no focus ring when you carry on by keyboard. In a
  scaled slide, pins and cards trail the words during a scroll and catch up as it ends.
  On a Mac, scrolling past the end of the page with a trackpad bounces sticky side
  columns too.
- **Safari on a Mac.** The keyboard can't select words on the page, so commenting on a
  passage takes a pointer; Leaf's own keys still move around the page. Tab stops only at
  text fields unless Safari's “Press Tab to highlight each item on a webpage” is on, and
  it never stops at a wide table or diagram that scrolls: click it, then use the arrow
  keys. Find in page opens a fold that holds a match but may not scroll to it. Option
  titles differ as they do in Chrome. Focus rings after a click and scaled slides differ
  as they do in Firefox. An answer that arrives above what you're reading leaves it in
  place, but when something above is hidden or shown, the page can jump by its height.
  Before Safari 27 it also jumps when a picture above loads late, or when an answer
  arrives above as you scroll. A sent message's card takes its full size at once rather
  than growing into it. A page on your own machine that another site shows in a frame
  doesn't start.
- **Safari on iPhone and iPad, and every other browser there.** The same as Safari on a
  Mac. On an iPad, or an iPhone held sideways, the page can move as the on-screen
  keyboard opens.
- **Safari on a Mac, and every browser on an iPhone or iPad.** While you scroll a pane,
  or a page under a header that sticks, the pins and bars beside the words trail them by
  a frame or two, and so does an open comment box or thread card. A box or card open at
  the page's end trails too. Each catches up as the scroll ends.
- **Safari 26, on a Mac or an iPhone.** A picture pasted into the comment box at a
  page's foot stands over its words.
- **An iPhone or iPad before iOS 26.2.** Back, Forward and a reload don't return you to
  where you were reading, and Back doesn't close an open dialog. Tapping words someone
  commented on doesn't open their thread, which opens from its marker beside the words.
  A draft opens for editing with the caret at its end, not at the word you tapped. A
  button that a page wires to a widget by `command` does nothing, as in Chrome before 135.
- **An iPhone or iPad on iOS 18.** The same as before 26.2. On 18.6, the floating panel
  starts a few pixels off the window's left edge, a question's comment button stands on
  the heading below it, and a comment box opened from that button doesn't follow its
  question as the page scrolls. The gray behind options joined in one strip runs on past
  them where the heading over them is longer. On 18.2, which is older than Leaf
  supports, the panel stands at the foot of the page, so selected words can't be
  commented on, and a question's comment box opens at the top of it. The versions
  between were not tried.
- **Antigravity's built-in browser.** A menu of choices is as wide as the picked one, so
  picking can shift the controls beside it.
- **NVDA, tried with Chrome on Windows.** A page doesn't read itself as it opens: NVDA
  says its title and address, then stops. Ctrl+Home, then NVDA+Down Arrow, reads it
  from the top.

## Record a gap

Record every gap. Correct one only where it shows on a path users take often, or where
it loses typed words, breaks an action, hides a control or moves what the user is aiming
at. A correction is a second answer to a question the browser already answers: every
later change has to keep it working, and someone has to notice when the browser catches
up and delete it. Where browsers differ on one feature, and a second feature does the
same job alike in all of them, use the second feature.

A correction can go once the browser's current release no longer needs it. An older
version that Leaf still supports may then behave a little differently
(`skills/leaf/SOUL.md`, "Keep Leaf's code plain"), as long as typed words survive and
every action stays reachable some way. A missing API alone is no reason to block a
browser, so record what still works as well as what fails.

An entry says what goes wrong, what Leaf does about it and where, and the recheck: the
smallest page or test that shows the gap. Where the gap last showed on another date or
in another build than the ones at the end of this section, the entry gives them. A pass
settles nothing unless the same page fails in the engine the gap was recorded in, so run
it on an older build too (`~/Library/Caches/ms-playwright` on a Mac keeps some). Name
Playwright's engines by build, since two builds can report one version. Rewrite an entry
when its status changes, and delete it when the gap closes; what the code still needs to
say about it, such as an older browser it keeps working, belongs beside the code. A gap
that someone reading a page would notice also goes in the list above.

`dev/leaf-dev probe SOURCE --browser firefox` (or `webkit`) runs a probe or journey
in Playwright's engines, `--browser ios` runs one in Safari on an iPhone simulator, and
`leaf-dev stills --browser` compares a change's states in any of them. Unless its entry
says otherwise, every gap below still stood on December 21, 2026 in Playwright 1.66's
build of the engine it names: Chromium 160 (build 1259), Firefox 162 (build 1586) or
WebKit 27.2 (build 2405).

## Highlights

Leaf paints comment marks, search matches and syntax colors as CSS custom highlights.

### Highlight style inheritance

Firefox gives an element no highlight style from a rule on its ancestor ([bug
1999628](https://bugzilla.mozilla.org/show_bug.cgi?id=1999628)), and neither does Safari
26, though WebKit 27.2 does. So each highlight rule names the elements holding the words
it paints (`browser/elements.css`, `browser/runtime/marks.css`,
`packages/default/styles/text-document.css`, and `comment-marks.ts`, `paintHolders`). Slotted
words are styled from their light parent, the one place all three engines read.

Recheck: a page whose only rule is `:root::highlight(m) { background-color: red }` over
a `<p>`'s words. The gap closes once they paint red. A suggestion's rules could then
name only its slot; the comment marks would still name each element, for its own color
tokens and `color-scheme`.

### A highlight's `light-dark()` color in a dark region

An element that inherits a highlight style takes the color computed where the rule
matched, so a rule on `:root` paints the light half in a dark region. That is the
specification ([CSSWG #13836](https://github.com/w3c/csswg-drafts/issues/13836)
discusses changing it), and the second reason the comment marks name each element.
Chromium also paints the light half where a rule matches the element itself, if its
selector names no element, as `::highlight(m)` does. So Leaf writes no such rule
(`browser/runtime/marks.css`).

Recheck in Chromium: `::highlight(m) { background-color: light-dark(red, blue) }` over
the words of a `<p>` with `color-scheme: dark`. The gap closes once they paint blue, as
`p::highlight(m)` does.

### A highlight that sets no color in WebKit

Where two highlights cover the same words and the upper one sets only a background,
WebKit paints the words in their element's own color rather than the lower highlight's.
The hover and current-location marks set no color, so Leaf paints them under the
comment's mark (`browser/runtime/marks.css`; `browser/widgets/lf-suggestion.ts`).
Writing `color: currentcolor` on the upper rule doesn't help: the words keep their
element's color in WebKit, and take it in Firefox too.

Recheck: in a page with `body { color: red }`, give `[data-m]::highlight(a)` a blue
`color` and `[data-m]::highlight(b)`, of higher priority, a lime background, over the
same words. The gap closes once WebKit paints the words blue.
`test_marked_words_are_seen_and_told_apart` reads the ink off the drawn page.

### A highlight over words WebKit doesn't draw

Before the next frame, WebKit lays out the page again for each highlight range in words
it doesn't draw: in a closed `<details>`, a `hidden` box, or an off-screen
`content-visibility: auto` one. One letter typed in page search matches thousands of
words of a large diff, whose files off screen aren't drawn, and the page froze for
minutes. So page search marks such a match only once its words are near the
window (`browser/runtime/annotations/composing/page-search.ts`, `searchMarksLayer`).

Recheck: put 4,000 short paragraphs, 200 to each closed `<details>`, and highlight one
range in each of 500 of them. The frame after `CSS.highlights.set` took 6 s on January
2, 2027 in Playwright's WebKit (build 2413), and 25 ms with the disclosures open or in
Chromium. The gap closes once the closed ones take no longer.

### Font style in syntax highlights

`::highlight()` carries only properties that don't change layout (css-highlight-api-1),
in every engine, so a plain code block and a text document color a token and drop its
bold or italic (`browser/runtime/lib/syntax-tokens.ts`). Recheck when the specification
allows `font-style` (it didn't on November 3, 2026).

### Highlight hit testing

`CSS.highlights.highlightsFromPoint` could say which comment mark the pointer is on, but
its cost grows with the ranges the page holds, and a hover's work must not grow with the
page. Firefox and WebKit also name a highlight under a box covering its words. So
`markHit` (`comment-marks.ts`) keeps an index of its own. Recheck by timing a call over
a mark on a page of 32 marks and on one of 2,048, and by reading what a call at a point
under a covering box returns. The gap closes once the two timings match and no engine
names the covered highlight.

## Anchored and floating boxes

### An anchor's transforms in Firefox

Firefox resolves `anchor()` against the anchor's box as layout placed it, without any
transform on it or its ancestors. Mozilla [enabled transforms for Firefox
164](https://bugzilla.mozilla.org/show_bug.cgi?id=2059841). `anchorBox`
(`browser/runtime/dom/css-anchors.ts`) measures that laid-out box wherever
`anchorDropsTransforms()` finds the engine drops them, so pins, cards and chips stand on
a widened table and on a reveal.js slide; a mark can stand up to a pixel off. The
correction runs when Leaf places the box, so a transform that changes with no signal
leaves the box behind until the page sends `lf-layout`.

A scroll inside a scaled box is a separate gap: Firefox and WebKit carry an anchored box
by the scroll's layout pixels rather than the distance the words move. Mozilla [fixed it
for Firefox 163](https://bugzilla.mozilla.org/show_bug.cgi?id=2055371). Leaf lays out
the margin again at such a box's `scrollend` (`scrollMisplacesAnchors`), so margin rows
trail during the scroll and are in place again once it ends.

Recheck: `test_marks_stand_on_a_widened_table_in_every_engine` and
`test_marks_stand_on_a_scaled_slide_in_every_engine` fail without the corrections. Once
the released Firefox follows transforms, delete `anchorDropsTransforms`, the reading of
the laid-out box (`laidOut`), the `--lf-block-control-dw`/`dh` pair, and the Firefox
branch of `test_each_legend_box_stays_on_what_it_names_without_a_pass`. Delete the
layout at `scrollend` once Firefox and WebKit both keep a row on its words without it.

### A top-layer box its anchor's visibility hides, in Firefox

Firefox before 163, due January 12, 2027 (bug 2060883), still draws an open popover
whose `position-visibility` should hide it with its anchor. `lf-gloss` hides an open
card while its phrase is out of view (`drawsHiddenTopLayer`,
`packages/default/widgets/lf-gloss.ts`). Once the released Firefox and Playwright's are
both 163, delete `drawsHiddenTopLayer`, the observer it starts and the `data-lf-away`
rule in `gloss.css`, and check that
`test_an_open_card_leaves_the_window_with_its_phrase` still passes.

### A fixed box anchored to what scrolls, in WebKit

WebKit scrolls off its main thread, and moves a fixed box to follow its anchor only when
the main thread next draws ([WebKit bug
311589](https://bugs.webkit.org/show_bug.cgi?id=311589)). So the box trails its anchor
through every scroll, by the distance scrolled since that draw. Chromium and Firefox
move the two together.

Where nothing but the page's own scroll moves a target, Leaf stands what goes beside it
in the document, which every engine scrolls with the page: margin rows in the root lane
(`margin-carriers.ts`), margin bars and sent drawings (`onPage`,
`browser/runtime/readings/target-paint-geometry.ts`), and the comment box and thread card
(`standsInDocument`, `browser/runtime/annotations/annotation-overlay/floating.ts`). Leaf
accepts the trail elsewhere: in a pane or another box that scrolls, under a sticky header,
for a box or card reaching past the page's end, which would lengthen the page if it stood
in the document, and for a key chip, Design mode's boxes and Copy.

Recheck: tag `a pin in a pane paints in the frame its target scrolls`
(`tests/e2e/browser/margin/scrollers.spec.ts`) `@webkit` and run it with
`--project=webkit-main`, where it fails. Once it passes, `onPage` and `standsInDocument`
can go, and paint, boxes and cards can be anchored everywhere.

### A box anchored inside a scroller, in Chromium 158

An absolutely positioned box anchored to something inside a scroller, whose containing
block stands outside that scroller, is drawn where its anchor is, but once the scroller
has scrolled after the first frame, the box also lengthens the scroll of the box around
its containing block by where its anchor would stand unscrolled. That outer box can then
be scrolled, and Chrome on Android scrolls it to show a focused field as the keyboard
rises. Fleet's way back to the latest message did this to Fleet's box and its bar. So
the chat clips what overflows it (`.lf-fleet-chat`, `packages/fleet/defaults.css`). Seen
in Playwright's Chromium 149 (build 1228) and 158 (build 1254) on January 2, 2027, and
in Chrome 149 on Android. Chromium 161 (build 1260) counts only where the box is drawn.

Recheck: in a fixed box 300px tall with `overflow: auto`, put a `position: relative`
box holding a 300px scroller whose content ends in an element named `--a`, followed by
a `position: absolute` sibling with `position-anchor: --a` and
`inset-block-end: anchor(top)`. After a frame, scroll the scroller to its end and, after
another frame, read the fixed box's `scrollHeight`, which stays 300 where the gap is
closed. Once the released Chrome, on Android too, keeps it 300, take the chat's `overflow:
clip` out.

### A stretched iframe in WebKit

A sample opened with Expand gets its width by stretching across a column flex box. The
first press inside it dropped that width to an iframe's own 300px, so the release landed
on something else and picked nothing. Stating the width ends it
(`browser/styles/components/sample.css`, `.lf-sample-view:modal .lf-sample-frame`). Seen
in Playwright's WebKit 2413 on a Mac on January 1, 2027, and not in the same build on
Linux; a plain page with the same boxes keeps the width, so what sets it off isn't known.
Recheck on a Mac: take the width out and run
`a press inside a full view sample leaves the sample its width` in WebKit.

### A press on a box anchored in nested scrollers, in WebKit

Where a fixed box is anchored to a row in a scroller, and the fixed box holding it is
anchored to that scroller, a scroll of the box around the scroller leaves WebKit taking
presses where the box stood before. It draws the box in the right place. So a comment's
marker beside a row of a log or table that scrolls inside a pane couldn't be pressed once
the pane had scrolled. Any style change on the box or around it ends it, so in WebKit the
margin writes a property on those markers at the end of such a scroll (`margin-layout.ts`,
`carryPresses`).

Recheck:
`a marker in a log takes its press after the pane around the log scrolls`
(`tests/e2e/browser/margin/scrollers.spec.ts`) fails in WebKit without that write. Once it
passes, delete the write. Seen on January 2, 2027 in WebKit build 2413.

### An anchor inside an SVG foreignObject in Chromium

A box anchored to HTML inside an SVG `<foreignObject>` takes its `anchor()` fallback,
which puts it outside the window. `anchorElement` (`css-anchors.ts`) anchors through the
drawing instead, in every engine. A mark on a target inside a scroller in the drawing
therefore doesn't follow that scroller's scrolls, which is accepted because no shipped
page has one. Recheck with a fixed box at `left: anchor(--a left, -9999px)` against a
button in a `foreignObject`, or
`test_a_chip_stands_beside_a_link_in_an_svg_drawing_s_html` with the `foreignObject`
step of `anchorElement` removed.

### Copy over a message's code in Chrome 132

A message's code block gets the anchor that Copy stands on from a typed `attr()`, which
Chrome 132 doesn't read (`browser/runtime/marks.css`, `[data-lf-block]`). Pointing at
the block there shows no Copy, and Enter on the block still copies it. Left as it is,
since Chrome 133 reads it.

### Naming a shadow-tree box from the document

`css-anchors.ts` names boxes through document `::part()` rules. Firefox doesn't anchor
through a re-exported `exportparts`, so a box deeper than the first shadow tree anchors
through its host. WebKit doesn't resolve a typed `attr()` anchor name inside `::part()`,
so the runtime writes one rule for each name. Recheck both on a fixed box anchored to a
part.

### A reveal of an anchored fixed box before the next frame in Chromium

After a script scrolls the page, a fixed box anchored to page content moves only at the
next frame, as the specification allows. In Chromium, each reveal made before that frame
(`scrollIntoView`, focus, a caret) uses the box's old position, so it scrolls the page
again. The root drops its scroll padding while the user writes in a floating box
(`base.css`, `data-lf-floating-editor`), and Leaf waits for the rendering update after
its own scroll before reading where things stand, as for Go-to's hints
(`dom/arrivals.ts`, `scrollDrawn`).

Recheck: give a 4000px body an anchor at 2000px, a 20px fixed box standing on it, and a
root with `scroll-padding-bottom: 100px`. In an 860px window, scroll until the anchor is
830px down the window, then call `scrollIntoView({block: "nearest"})` on the box three
times in one task. The gap closes once three calls scroll as far as one.

### A fixed box's new default anchor before the next frame in Chromium

On a scrolled page, a fixed box whose `position-anchor` has just changed measures wrong
by the scroll distance until the next rendering update, though Chromium paints it right.
`floating.ts` takes a card's new place from the position it has just computed for it
(`clientBox`) rather than by measuring the box. Recheck by changing the anchor in an
animation frame callback and reading the box there and in the next frame; the gap closes
once the two agree.

### A fixed box whose anchor's name moves in WebKit

When `anchor-name` moves from one element to another, or goes, as on `:hover`, the box
anchored to it stays where it was until something else on the page restyles. An exported
page's one tip moves this way with no script to restyle anything, so each control it
names also starts a transition that draws nothing (`shared/copied-controls.ts`). Before
Safari 26 no box can be anchored in CSS, so there the tip never shows. Recheck by
removing the transition and pointing at two options of an exported page in turn.

### A fixed box hanging out of a clipped box on an iPhone

Safari on an iPhone cuts off a fixed box that hangs out of an ancestor with
`overflow: clip` and `isolation: isolate`, where the box's containing block is a box
around that ancestor: it draws the box only as far as the ancestor's shadow reaches. A
draft's pictures hang out of the floating panel's card this way, from a panel that the
page seats, whose `contain: layout` makes it their containing block, so a pasted
screenshot showed only its top 20 px. The pictures have a layer of their own
(`will-change: transform`, `floating-panel.css`), which Safari draws whole. Seen on an
iPhone and in the iOS 26.1 simulator; Playwright's WebKit 26.4 (build 2272) and 27.2
(build 2405) draw the box whole without the layer.

Recheck in the simulator (`leaf-dev probe --browser ios`): a fixed `div` with
`contain: layout`, holding a 60px box with `overflow: clip`, `isolation: isolate` and a
shadow, which holds a fixed box 120px tall at `top: 60px`. The gap closes once that box
draws whole.

### A fixed box anchored inside a fixed box, in Safari 26

A fixed box anchored to an element inside another fixed box ignores its anchor in Safari
26 when the window is its containing block, and stands where its flow left it. A draft's
pictures hang outside the floating panel's card this way, anchored to the panel's row, so
in the panel at a page's foot they stand over the words. A panel that the page seats
contains its layout (`floating-panel.css`), which makes it the pictures' containing
block, and there Safari 26 places them by their anchors. Leaf leaves the panel at a
page's foot as it is. Containing that panel's layout would also move its resting outline
(`.lf-fp-rest-box`), a fixed box inside it that keyboard motion reads and that has to
stand by the window.

Recheck in Playwright 1.59's WebKit 26.4 (build 2272): a fixed `div` holding a 60px row
with `anchor-name: --row`, which holds a fixed box with `position-anchor: --row` and
`bottom: anchor(top)`. The gap closes once the box stands on the row without
`contain: layout` on the `div`. WebKit 27.2 (build 2405) places it either way.

## Layout and painting

### Frame margin trimming

The frame-edge rules in `browser/styles/components/rendered.css` stand in for
`margin-trim: block`, which Firefox lacks (bug 1506241), as Chromium 149 did. Once
Firefox ships it, weigh it against those rules, the edge tokens and `--lf-holds-edge`:
Chromium and WebKit leave the margins of a flex or grid box's items untrimmed. Recheck
with `test_block_margins_follow_density_frames_and_the_column_on_one_page` and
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

Recheck once the notes of a Safari release list the fix: with those rules removed, load
a page with a titled `lf-options` group 200px wide, widen it to 402px, and compare its
card heights with a fresh load at 402px.

### A width query inside a style query before Chrome 149

In Chrome 135 to 148, `@container (width >= …)` nested in `@container style(…)` never
matches where the two find different containers. The contents map stayed an inline list
on a wide window there. The map puts the width query outside
(`packages/default/styles/toc.css`), which every version reads. The nested queries left,
for full-height tab lists and playground rails (`packages/default/styles/tabs.css` and
`packages/playground/defaults.css`), draw nothing differently in `examples/`.

Recheck: `body { container-type: inline-size } main { --a: 1 } @container style(--a: 1)
{ @container (width >= 100px) { p { color: red } } }` with a `<p>` in `<main>`; the words
are red in 134.0.6998.35 and 149.0.7827.55 and not in 148.0.7778.96.

### A hanging indent in a box sized to its content in Firefox

Firefox counts a `hanging` text-indent once for each wrapped row when it measures how
wide a box's content needs to be, after the text or style changes. Long lines ran off a
file editor, and a code block widened its table column past the page. Leaf writes every
hanging indent as `min(<hang>, 100%)` (`browser/runtime/marks.css`,
`[data-lf-pre-line]`), which counts as 0 in that measurement and draws the same.

Recheck: in a 300px flex box with one flexible item, give a wrapping line
`text-indent: 10ch hanging`, change its `padding-right`, and read the item's width
before and after; the gap closes once both are 300.
`test_a_file_editor_wraps_a_long_indented_line_inside_it` covers the file editor in
Firefox.

### A moved box's place in flow in Firefox's scroll size

Where a relative offset or a translate has moved a box, Firefox's scroll size also
covers the place the box left, once a restyle such as a focus ring reaches the block
around it. The page can then scroll sideways. `browser/layouts.css` places an
`available` block by a negative margin instead. Recheck: in a 1728px window, put a
paragraph and a block with `position: relative; left: -480px; width: calc(100% + 960px)`
in a 720px centered column, outline the paragraph, and read the root's `scrollWidth`; the
gap closes once it stays 1728.

### A grid scroller's end padding beside a sticky item in Firefox

Firefox leaves a grid scroller's end padding out of its scroll range when one of its
items is sticky. A margin card's transcript is a block scroller for this reason
(`annotation-chrome.css`). Recheck: a 100px grid scroller with 8px of end padding, a
150px item and a 20px sticky item reports a `scrollHeight` of 178 once the gap closes.

### A subgrid scroller's `auto` scrollbar

Every engine lays a subgrid's items out without the room an `overflow: auto` scrollbar
takes, so words run under the bar where bars take room (Linux, Windows, macOS with a
mouse). Chromium and Firefox do leave room for the bar of `overflow: scroll` and for
`scrollbar-gutter: stable`. Headless Firefox can't show it, because its bars take no
room; it last showed in Firefox 155 on Linux, on October 30, 2026. No scroller in Leaf
is a subgrid. Recheck a two-column grid holding an 80px-tall subgrid with
`overflow-y: auto` and tall content, where bars take room: once its `scrollWidth`
matches its `clientWidth` in all three, Leaf can use a subgrid as a scroller.

### A mask smaller than an inline box in WebKit

WebKit paints an inline box's whole background where its only mask layer is smaller than
the box, which drew the mark after an external link as a solid bar. A second,
transparent gradient layer corrects it (`surfaces.css`). Recheck: an inline `<i>` with
40px of inline padding, a red background and a 10px square mask should paint 100 red
pixels.

### `calc()` in `overflow-clip-margin` in Chromium

Chromium rejects `overflow-clip-margin: calc(2px + 5px)`, and WebKit has no such
property, so a text field states a plain length (`annotations/composing/text-field.ts`)
and so does the deck (`packages/deck/defaults.css`). The gap closes once
the computed value reads `7px`.

### A caret after a full line in Firefox

A space typed after a full line hangs past the line's end. Chromium and WebKit draw the
caret after it at the line's end. Firefox draws the caret past the space, where a box
with `overflow: clip` cuts it away. So a text field's clip leaves room for one space and
the caret (`annotations/composing/text-field.ts`). After two or more, the caret can't be
seen until the next word wraps: more room would let a table too wide for a message's
rewrite scroll it sideways. Firefox reports a range there at the line's end, and
Playwright's screenshot leaves Firefox's caret out, so neither shows the gap. Recheck in
Firefox itself: fill a line of a `pre-wrap` editable box whose parent has
`overflow: clip`, then type two spaces. The gap closes once the caret shows.

### A slider's focus ring in Firefox

Firefox gives a control it draws itself no corners, whatever its `border-radius`, so a
slider's focus ring is square there and rounded in Chromium and WebKit (`controls.css`,
"Face: Field"). Left as it is, since rounding it takes drawing the whole slider. Recheck:
focus an `<input type="range">` with an outline and a 6px `border-radius`; the gap closes
once the outline's corners are round.

### Slanted type in Chrome on a Mac

Chrome on a Mac ignores `font-synthesis-style: none` for Arabic, and for Chinese,
Japanese and Korean in an element with no `lang`. So a quote or a code caption in them is
drawn slanted, though their type has no italic. Left as it is, since the words stay
readable. Chrome on Linux draws them upright. Seen on January 2, 2027. Recheck in Chrome
on a Mac: draw قال المدير in an italic `<p>` with `font-synthesis-style: none`, beside one
with `font-style: normal`. The gap closes once the two look the same.

### Pretty line breaking in Firefox

Firefox lacks `text-wrap-style: pretty`, so a paragraph in the reading face can end on
one word. Left as it is, and it needs no change once Firefox supports the value.

### A long formula in WebKit

WebKit keeps a `<math>` on one line whatever its CSS says, so a long formula among words
ran past the column and the page scrolled sideways. There Leaf gives each row that Temml
ends at a place to break a `<math>` of its own (`browser/runtime/shared/formulas.ts`,
`formulaElement`). VoiceOver in Safari then reads the pieces one by one, as separate
formulas, short formulas included. Recheck: in a
200px box, put a `<math>` with `display: inline-flex; flex-wrap: wrap` and twenty
`<mrow>`s, and read its width.

### A stroked line's box in Chromium and WebKit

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
a crop with a native screenshot in each engine (`build/vendor.ts` holds Leaf's
adaptations).

## Folding and motion

### Intrinsic block retirement motion

Firefox has neither `calc-size()` ([bug
1896734](https://bugzilla.mozilla.org/show_bug.cgi?id=1896734)) nor `interpolate-size`
([bug 1945962](https://bugzilla.mozilla.org/show_bug.cgi?id=1945962)), and doesn't
animate `display` ([bug 1834877](https://bugzilla.mozilla.org/show_bug.cgi?id=1834877)).
`foldBlock` and `unfoldBlock` (`browser/runtime/dom/motion.ts`) animate to or from a
height measured in pixels there, and `foldBlock` sets `display` in the `style` of a
block that is going away, to keep it drawn until its fold ends. `lf-deck`
(`packages/deck/widgets/lf-deck.ts`, `animatesDisplay`) likewise holds a leaving card's
or recap's computed `display` inline there so outgoing slides and the answer beat run as
they do under CSS `display ... allow-discrete`. When Firefox has `calc-size()`,
`interpolate-size` and `display` animation, delete the pixel branches, the `display`
that `foldBlock` sets, and `lf-deck`'s `animatesDisplay` / `leavingDisplay` hold.
`tests/e2e/browser/widgets/suggestions.spec.ts` ("a decided change folds away rather
than vanishing") and `tests/e2e/browser/widgets/deck-motion-and-touch.spec.ts` ("deck
steps mirror Back and leave the outgoing card out of tab order") run in Chromium and
Firefox.

### A custom property animated beside a box's height, in WebKit

A message arrives tinted by an animated custom property (`--lf-msg-arrival`,
`records/thread/messages.ts`) as another animation opens its height (`unfoldBlock`,
`browser/runtime/dom/motion.ts`). In WebKit 27.2 the height's does nothing while the
tint's runs, so a sent message's card takes its full size in one frame rather than growing
into it. It takes an element whose unlayered `all: revert-layer`, which the chrome's guard
puts on everything in it (`chrome-guard.css`), rolls back to a layered rule that holds a
`var()`, as the theme's `:where(*)` does. Left as it is, since the card ends where it would
have, and the height plays only if the tint is held still until the card has grown and
starts then, which the message's tint and the thread's unfold would each have to know of
the other. Recheck: with `@layer x { div { padding: var(--p, 0px) } }` and an unlayered
`div { all: revert-layer }`, animate `--n` and `block-size` on one `div`, and read its
height halfway.

### A stuck sticky box bounces with the page

Firefox on macOS bounces a root-sticky box with trackpad overscroll. The contents map
stands fixed (`packages/default/styles/toc.css`); Layout's sticky boxes still bounce
(seen November 26, 2026). Recheck with a native trackpad fling, since headless
Playwright supplies no overscroll.

## Large pages

### Styling content Firefox skips

When a restyle reaches a box whose content Firefox is skipping, Firefox styles every
element inside it, where Chromium leaves them unstyled until they are drawn. So in
Firefox a restyle that reaches a long listing costs all its rows. Leaf keeps its own
writes off the rows while a page loads (`text-document.css`; `lf-text-document.ts`,
`drawLater`), and avoids sibling selectors with no parent named, since Gecko answers an
insertion by restyling every later sibling's subtree. A newly started Firefox also
restyles the page as fonts load.

Recheck: set an inherited custom property on a `<pre>` of 97,000 rows in runs of 128
with `content-visibility: auto`, each row numbered by a `::before` counter, and time the
next frame. It took 70 to 77 ms in Firefox and 17 to 19 in Chromium; the gap closes once
the two are close.

### An `auto` box under a fold in Firefox

Firefox reports every `content-visibility: auto` box under a shut fold as drawn, so a
text document in a reopened disclosure would draw all its runs at once. Leaf sets its
runs to `content-visibility: visible` while the fold is shut
(`packages/default/styles/text-document.css`). Recheck by deleting that declaration and
running the `details` arm of
`test_opening_a_tab_or_disclosure_again_draws_only_the_lines_in_view`; once it passes in
Firefox, the rule can go.

### A landing in a skipped `content-visibility: auto` box in Firefox and WebKit

Firefox doesn't draw a skipped box that a script scrolls into until the next rendering
update, so a landing computed from its estimated size shows another stretch of a long
text. Leaf's travel to an anchor, and its return to a place the user read, draw the box
they land in for the jump (`readings/landing-scroll.ts`, `drawForLanding`). The first row
of a run still moves in Firefox and WebKit even then, when the run above it is drawn at
another height than its estimate; Leaf sizes a text document's runs to their lines, which
keeps the two close.

Recheck: on a page of 200 undrawn runs of 20 wrapped rows, scroll a row to 150px below
the window's top and read its place over the next frames; the gap closes once it stays
at 150. `test_a_long_text_document_draws_the_lines_in_view_and_keeps_the_rest_whole`
covers the landing in Leaf.

### A skipped `content-visibility: auto` box keeps its drawn height

Whatever a skipped box's `contain-intrinsic-size` says, every engine keeps the height
the box was last drawn at, contrary to css-sizing-4 ("Last Remembered Size"). So the End
key stopped short in a long text after a resize. `lf-text-document.ts` (`forget`)
resolves each such run's style once without `auto`, which all three engines answer by
forgetting; the drag after the narrowing in
`test_a_long_text_document_draws_the_lines_in_view_and_keeps_the_rest_whole` fails if
any engine stops forgetting. Recheck: draw a box with
`contain-intrinsic-size: auto 100px`, scroll it away, set
`contain-intrinsic-size: 300px`, and read its height a few frames later; 300 is right.

### A row moved to the head of a skipped run in Chromium

Chromium 158 built no `::before` for a row that `moveBefore` put at the head of a
`content-visibility: auto` box it was skipping, so a counter that the row resets was
never reset, and the rows after it counted from 1 (November 15, 2026). The same move
made with `insertBefore`, or while the box was drawn, numbered right. A text document
numbers its rows this way and moves none of them (`lf-text-document.ts`, `relist`). A
plain page shows the gap in none of 149, 159 and 160. Before a text document moves rows,
try [#5916](https://github.com/max-sixty/leaf/issues/5916)'s reproduction: draw three
such boxes of 40 rows and scroll them out of view, move each box's last row to the head
of the next, and read the numbers.

### A style read lays out a size container's contents

`getComputedStyle` on a stale element inside a size container lays out everything stale
in the container, in Chromium once a size query is evaluated against it and in Firefox
always. Under a page Layout, `body` is such a container (`lf-shell`), so page search's
first read inside a closed fold pays for the whole fold. Left for now, since a narrow
column and a widget's `100cqi` both take the shell's width from the container. Rewriting
the `lf-shell` size queries as style queries may lift it in Chromium; that is untried on
a Leaf page. Recheck by timing `getComputedStyle` on the last of 20,000 rows after
toggling their parent's `display`, with and without
`body { container-type: inline-size }`.

### Words that a container query boxes anew for the sheet are missing from Firefox's paper

Where laying out the sheet changes what an `@container` rule answers, and the rule gives an
element another `display` or a `::before` or `::after`, Firefox 162 prints nothing of that
element. So the rows of an `lf-table` stack only on a screen, and print as a table at any
width (`packages/table/defaults.css`). Recheck by printing
`div { container-type: inline-size } @container (width > 1px) { p { display: flex } }`
with a `<p>` in the `<div>`; its words print once the gap closes.

### A length mixed with a percentage counts as changed on every restyle in Chromium

A registered `<length-percentage>` property whose value mixes a length and a percentage
counts as changed on every restyle of its element, which restyles everything under it.
Making the property non-inheriting doesn't help where the element also states a length
in container units. So Leaf registers `--lf-breakout-end`, the room at the column's end,
as `*` (`browser/layouts.css`). Recheck by registering it `<length-percentage>` again:
`test_a_focus_move_near_a_long_pages_end_restyles_what_focus_marks` fails while the gap
stands.

### A root's touch-action in Firefox

Draw mode and Capture area set `touch-action` on `html` (`browser/runtime/chrome.css`),
and every engine does work for the whole page each time it changes. Chromium restyles
each element it draws, though not what `content-visibility` skips, and Firefox updates
every box, which took it 24 ms on a page of 1.5 million elements. Scoping the rule to
`(any-pointer: coarse)` would avoid that, but Firefox on the Steam Deck reports no
touchscreen, so a finger there would pan the page instead of drawing ([bug
1870900](https://bugzilla.mozilla.org/show_bug.cgi?id=1870900)). Recheck by toggling the
rule on a page of 900,000 rows and reading `document.body.getBoundingClientRect()` each
time; the gap stands while that takes several times as long as toggling an attribute no
rule reads.

### Shared constructed stylesheets in shadow roots in Chromium

Blink merges a constructed stylesheet again for each shadow root that adopts it, but
merges identical `<style>` elements once in total. `shadow-root.ts` therefore gives
each shadow stage the theme as a `<style>`, which cut the CPU a 256-section page took to
load from 4.2 s to 2.4 s. Recheck by adopting one constructed sheet there and running
`dev/leaf-dev bench diffs --read cpu --sizes 64,256 --rounds 3 --base`; the gap
closes once loading 256 sections costs no more CPU that way.

### Style rules Safari 26 loses

Seen in Safari 26.5 on a Mac, the first four on an iPhone too, and gone by 27.2. Those
four drew every anchored comment box unstyled and as tall as the window, and took the
padding from buttons.

- **`@scope` skips an element with a shadow root**, its light children and what they
  hold, and a scope whose own root has one. The chrome's private rules are nested in
  `:where(.lf-chrome)` instead (`chrome.css`), which weighs the same. A scope that no
  such element stands in works, so the reading faces keep theirs. So does a package's
  `chrome.css`, since only a scope keeps `body:has(&)` off the page. In Safari 26 its
  rules therefore miss a text field, which still inherits the tokens they set.
- **`revert-layer` drops a logical shorthand that holds a `var()`**, such as
  `padding-inline: var(--x)` or `border-block-end: 1px solid var(--c)`. The chrome's
  guard resets everything Leaf draws that way (`chrome-guard.css`), so the layered rules
  for it write the longhands, and ESLint refuses the shorthand in
  `browser/styles/components/`. The guard also covers a button, link, heading, label,
  `summary` or `details` in the page that wears one of Leaf's classes, so a package's
  rule for one writes the longhands too.
- **A fixed grid of an intrinsic height gives its `auto` and `1fr` rows the whole
  window.** The anchored comment box is a flex column (`annotation-chrome.css`).
- **Typed `attr()`** (`attr(data-x type(<integer>))`) reads as nothing. The gaps in a
  message and a draft are spelled out by count instead (`rendered.css`, `draft.css`), and a
  block's anchor name is written into its style (`records/block-controls.ts`). A picture
  takes its room only once it loads (`base.css`).
- **`:has()` over `:empty` isn't rechecked** when text arrives in the empty element, though
  one over an attribute is. So the boxes an option's digit stands in are always
  positioned (`packages/default/styles/options.css`).
- **`@container style()` is lost for the children of an element** that restyles inside a
  `display: contents` parent. The contents map's rows are boxes instead (`toc.css`).

A page's own sheet meets the first too: its `@scope` rules miss a Leaf widget that has a
shadow root and what stands inside one.

Recheck each on a plain page: a rule in `@scope` for a custom element with a shadow root
beside one without; `all: revert-layer` over a layered `padding-block: var(--x)`;
`position: fixed; display: grid; height: max-content; grid-template-rows: 1fr`;
`CSS.supports("margin-top", "calc(attr(data-x type(<integer>), 0) * 1px)")`; text set in
an empty `b` under `p:has(> b:not(:empty))`; and a property set on a `p` in a
`display: contents` box, whose child takes a color from `@container style(--on: 1)`.

## Focus, keys and selection

### Composed ranges in Safari 18 and in Chrome before 137

`composedRanges` (`browser/runtime/dom/native-selection.ts`) reads where a selection
stands across shadow roots. Safari takes the roots as options from 26; before that it
takes them as plain arguments and throws at the options. Chrome has no such call before
137, so there each root's own selection answers (`ShadowRoot.getSelection`). It stops at
the edge of the tree the selection began in, though Chrome paints both sides. Delete
each form once Leaf gives up the browsers that need it.

### What Safari lacks before 18, 18.6, 26, 26.2 and 27

- **Before 18**, `URL.parse`, by which Leaf reads every link, so `prepaint.ts` turns the
  browser away.
- **In 18.2, though not in 18.6**, a container (`container-type`) holds the fixed boxes
  inside it. `body` is one, so the floating panel stands at the page's foot rather than
  the window's. Playwright's WebKit 18.2 doesn't show it; in a desktop window that build
  opens comment boxes and threads in the window's top-left corner.
- **Before 26**, anchor positioning, so a box Leaf anchors stands where the page's flow
  leaves it. Leaf makes up for none of that. A computed style there has no `anchorName` or
  `positionAnchor`.
- **Before 26.2**, `window.navigation` and `document.caretPositionFromPoint`. A page with
  no `window.navigation` keeps no place in its history entries, as a sandboxed sample's
  page does (`browser/runtime/records/history.ts`). Where the caret can't be read, a press
  on words names their element.
- **Before 27**, [scroll anchoring](https://webkit.org/blog/17967/). Leaf keeps the
  reader's words in place across its own draws and new versions, but not while the page
  scrolls, nor when a late picture or a page's own script changes the height above.

`test_an_older_safari_answers_comments_and_hears_back` takes away what 18 lacks. Safari
18.6 last did the whole job on December 22, 2026, on an iPhone simulator.

On iOS 27.3, as in Chrome on Android, a page's viewport can ask the browser to shorten the
window for the on-screen keyboard (`interactive-widget=resizes-content`). Leaf doesn't: the
floating panel stands above the keyboard while the user types in it and behind it while
they type on the page, and a shortened window looks the same as one with no keyboard
(`browser/runtime/dom/on-screen-keyboard.ts`).

### A keyboard caret in Safari

Safari has no caret browsing, so the keyboard can't select words to comment on
(`panel/page-keys/page.ts`, `browser.caret`). An age an author wrote takes a Go-to hint
that shows its time (`go-to-targets.ts`, `pageAges`). An age a widget wrote, a
message's time, and the time of a row reached by arrows have no keyboard route there.
Recheck: collapse the selection in a paragraph, press F7 and ArrowRight, and read
whether `getSelection().focusOffset` moved.

### Keyboard-focusable scrollers in Safari and negative-`tabindex` shadow hosts in Chromium

`browser/runtime/dom/reach.ts` lends no `tabindex` for overflow and relies on the
browser to make a scroller focusable, as Chrome 132 and Firefox do.

- **Safari** doesn't, so Option+Tab skips an overflowing table, diagram or pane body
  that holds no control. Clicking into the box and using the arrow keys scrolls it.
  Document code blocks still take Tab (`codeAttributes`,
  `readings/block-attributes.ts`).
- **No engine** gives such a scroller focus from a click, so a press lends it a stop
  (`browser/runtime/dom/focus.ts`, `pressedScroller`) and the scroll keys move the pane
  clicked in, whatever holds it.
- **Chromium** also skips a scroller whose only focusable descendant sits in a shadow
  root on a host with `tabindex="-1"`. Left as it is. Recheck by tabbing into such a
  scroller.

### A control's own arrows after focus leaves it in Chromium and WebKit

When the user has scrolled a focused control out of view and presses a key, Leaf first
takes focus off the control. Chromium and WebKit still apply an arrow to a radio, slider
or select that has lost focus this way. The controller withholds those arrows in every
engine (`panel/page-keys/controller.ts`; `dom/focus-targets.ts`,
`controlNavigationKeys`), so the arrow that takes focus off the control scrolls nothing
either. Recheck on a page holding two radios whose capturing `keydown` listener blurs
the focused element: the gap closes when ArrowDown leaves the first radio checked.

### Keyboard modality after a click in Firefox and WebKit

Firefox and WebKit never match `:focus-visible` on a clicked thread card however the
user then types, so nothing marks the card the thread keys act on. Leaf leaves this as
it is: `visibleFocus` (`dom/focus.ts`) takes the browser's answer. Recheck on
`examples/review-a-plan.html`: click the first margin marker, press Shift, and read
whether the card's `.lf-page-thread` matches `:focus-visible`.

### A radio reached by its arrows in WebKit

WebKit doesn't match `:focus-visible` on a radio that an arrow key chose, even where Tab
brought the user to the group, so the ring goes at the first arrow. Left as it is, since
the filled radio is the one that holds focus. Recheck on two radios of one name: focus the
first, press ArrowDown, and read whether the focused one matches `:focus-visible`.

### Tab after a press inside a control in WebKit

After a press on an element inside a focused `<summary>`, option or other control, WebKit
steps from that element, not from the control. Tab from a `<summary>`, and Shift+Tab from
any of them, then lands back on the control, however often it is pressed. Leaf gives the
control its focus anew before the step (`browser/runtime/dom/focus.ts`,
`currentLocationLayer`). Recheck: click the bold words in
`<details><summary><strong>Words</strong></summary></details><button>Next</button>`, press
Tab, and read `document.activeElement`.

### A tap's click held or dropped on an iPhone

WebKit on an iPhone holds a tap's click while it looks for anything the tap may have
brought up, such as a menu that opens under a pointer. It waits 32 ms, and then for each
timer of 400 ms or less that the page started as it heard the finger land, or the mouse
move that follows its lift (`ContentChangeObserver`, in WebKit's source). A form control
and an element with a control's role take their click at once. On a simulated iPhone (iOS
27.3, December 30, 2026) a 250 ms timer held the click on a picture, a link, an option and
a fold's summary for some 200 ms after the lift, against 40 ms without it. So no code that
hears those events starts such a timer: the activity log, which hears them all, waits
longer (`browser/runtime/transport/interaction-log.ts`, `FLUSH_MS`). Desktop WebKit
doesn't wait, so `tests/e2e/browser/taps.spec.ts` looks for the timers themselves.

If a control came into view while it looked, WebKit takes the tap for a hover and sends
no click, so the user has to tap again. So nothing brings up a control between a finger's
landing and its click, unless the tap is for that control: a surface that a tap puts away
goes as the click arrives (`browser/runtime/dom/press.ts`, `onPressAway`), a heading's
link stays unshown for a tap on a link or commented words in it
(`browser/runtime/records/block-controls.ts`), and Copy shows for a tap on a message's
code rather than anywhere in the message (`browser/styles/components/integration.css`).

Recheck: on an iPhone, tap a `div` with a `click` listener, on a page whose `pointerdown`
listener calls `setTimeout(() => {}, 250)`, and read the time from `pointerup` to `click`.
The gap closes once that is the same without the timer. For the dropped click, have the
`:hover` rule of a box holding the `div` show a hidden button, and see whether the first
tap clicks.

### A caret left behind by a growing box

An iPhone draws the caret in the layer its text field paints in, and draws it again only
once the caret's place in the window, or its color, has changed. A box held at its end or
its foot grows the other way as the user types, and carries the drawn caret with it while
the caret's place in the window stays as it was. So a comment box that widened to the left
showed the caret before the letters just typed, and the floating panel's box showed it a
line up after a blank line. What was typed still went in at the right place. Each edit
therefore changes the caret's color by less than the eye sees
(`annotations/composing/text-field.ts`, `#redrawCaret`). Seen in iOS 26.1 on a simulated
iPhone, and in Firefox on an iPhone. Recheck there with `#redrawCaret` taken out, since
Playwright's WebKit draws its caret another way: press Return twice in the floating
panel's box. The gap has closed once the caret stands on the last line.

### Selecting words inside a button by mouse in WebKit

WebKit starts no text selection inside a form control under a mouse. So a control whose label is the
page's own words is a span with a role (`browser/runtime/lib/controls.ts`,
`selectableAttributes`). Recheck by double-clicking a word in a `<button>` styled
`user-select: text` and reading the selection.

### A drag that ends in a formula in WebKit

A formula's `<math>` stands in a shadow tree, and WebKit ends a selection dragged into
one at the words before it, on the page as in what Leaf quotes. A drag past the formula
takes it whole, as in every browser. Left as it is. Recheck: drag from a word into the
middle of a formula and read what is highlighted.

### `:nth-child(1 of …)` inside `:has()` in WebKit

A nested rule that asks `:has(> :nth-child(1 of S))` can make each `innerHTML` WebKit sets
read the whole page again, even on a page the rule matches nothing in. One such rule took
5ms to 35ms for each changed line of an open diff, which froze the page for 40 seconds
when the user opened every file of a 46-file patch. To ask for one child, pair
`:has(> S)` with `:not(:has(> S ~ S))` (`packages/default/styles/tabs.css`). Seen in
Playwright's WebKit 2413 on January 2, 2027. Recheck on a plain page with 8,000 rows: time
`innerHTML` on one of them with and without
`x-tabs[flow="page"] { & > x-tab:has(> :nth-child(1 of :not(b))) { &:not([hidden]) { display: flex } } }`.

### A focused field inside `:has()` in WebKit

When focus moves into a shadow tree, WebKit doesn't look again at a rule that finds the
tree's host by `:has(host:focus)`, so the rule waits for something else to restyle the
element. `leaf-text` holds its words in such a tree, so a comment box or draft drew no
ring until the user typed. WebKit does follow a custom state there, so the field sets
`words-focused` and the stylesheets read that. `:focus-within` is followed too, but also
matches while a press in the field's light tree has focus. Recheck: give
`div:has(x-field:focus)` an outline, focus an editable box in the shadow root of an
`x-field` inside the `div`, and read the outline.

### Selected words when focus moves in WebKit

WebKit takes the selection off the page's words when anything outside them takes focus, by
Tab or from a script. So words a user selected in Safari are no longer selected
once a layer Leaf opened with `?` has closed, where Chromium and Firefox still have them. A
comment or reaction begun on them keeps its passage. Left as it is, since Tab and the
browser's own focus do it too. Recheck: select a paragraph, call `focus()` on a button
after it, and read `getSelection().toString()`.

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
interface can exist without a working service, as in Codex's built-in browser, where it
ended with the error `network`. Real speech was never transcribed in a test (October 11,
2026); recheck with a microphone in the browser concerned.

### NVDA's reading of a page as it opens

NVDA starts reading a page aloud as soon as the browser reports it loaded. Leaf's page
gives it no words yet then, since the copy that shows first is `inert`
(`runtime/first-paint.ts`) and the runtime draws the rest later, so NVDA reads the
address and stops. It does the same on a plain page that shows its words a second after loading,
and `aria-busy` on that page until its words were drawn didn't change it. Leaf leaves
this as it is. Heard with NVDA 2026.3 in Chrome on December 26, 2026. Recheck on that
plain page: the gap closes when NVDA reads its words without a key.

### A document held only by a node outside its tree in WebKit

Once script holds nothing of a document but a node taken out of its tree, WebKit empties
the document at its next garbage collection: the node's `ownerDocument` still answers,
with no `<html>` and no head (WebKit 26.6, January 1, 2027; 50 of 50, and none in Chromium
or Firefox). Each revision's `<body>` stands apart from its document, so
`browser/runtime/features/version-comparison.ts` (`bodyApart`) has the body hold it.
Recheck: append the body of a `document.implementation.createHTMLDocument()` to a
fragment, keep only the body, collect garbage, and read
`body.ownerDocument.documentElement`.

### A custom state set's own contents in WebKit

WebKit can garbage-collect the `ElementInternals.states` set while a script holds only
the `ElementInternals`, so `has` can say false for a state the element still matches.
The text field holds the set itself (`annotations/composing/text-field.ts`, `#states`).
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

### The kind of an arrival in WebKit

After Back or Forward from `about:blank`, WebKit 27.2 gives the arriving document's
`navigation.activation.navigationType` as `replace`, where other browsers say `traverse`.
Every engine's `performance.getEntriesByType("navigation")[0].type` says `back_forward`,
so `records/document-arrival.ts` reads that first. Recheck: open a page, go to
`about:blank`, go Back, and read both.

### Firefox restores a reload's offset after a press

Firefox 162 keeps trying to put a reloaded document at the offset its entry saved,
reflow after reflow as the page grows, until a scroll moves the page. A press or a key
moves nothing, so a title the user clicked while the page was still too short to scroll
went out of view once the authored script drew the rest. `records/history.ts`
(`beginArrival`) stops the browser's scroll where the page stands at the user's first
input within the entry. `a press while a reload starts keeps the reader at what they
pressed` in `tests/e2e/browser/navigation/arrival-record.spec.ts` covers it. Recheck:
reload a page scrolled down whose content a script draws late, click near the top
before it draws, and read `scrollY` after.

### Firefox drops focus as it applies a same-document traversal

Firefox 160 blurred the focused element in the task that fires `popstate`, so after
Forward the next key started from the top of the page. `records/history.ts` puts the user
back only once the traversal has applied. Recheck: log `focusout` during Forward in a stock
Firefox. A `focusout` just before `popstate` with no script on its stack is this gap.
Playwright's Firefox 162 kept focus through Back on a plain page, so the drop may be
gone.

### WebKit focuses a traversal's fragment target, and scrolls to it twice

WebKit 27.2 focuses the element the destination's fragment names as it applies an
intercepted traversal, where that element takes focus, as a tab's panel does. It scrolls
there before `popstate`, and again in the second rendering update after it, ahead of that
update's frame callbacks. `records/history.ts` moves focus in the first update and puts the
user's place back in both.
`test_back_returns_past_a_place_that_takes_focus` covers it. Recheck: open a page at
`#panel`, whose element has `tabindex="0"`, follow a link, go Back with a handler that
scrolls elsewhere, and read `document.activeElement` and the offset two frames later.

### Firefox goes to a fragment's target again after `load`

Firefox 162 looks for the element a document's address names by its fragment as the
document parses. Where it finds none, as on a page Leaf has yet to draw, it looks again
just after `load`, scrolls to the element and focuses it. Firefox also holds `load`
until every `import()` begun before it has loaded, so that came after the user had begun
to scroll, select or type, and undid it. `runtime/prepaint.ts` has an empty element bear
the name until the entry starts, so Firefox's first look ends its search. Firefox takes
no first look in a document held back by `blocking="render"`, as one Leaf reloads is,
and notes the fragment as the entry starts. So `runtime/bootstrap.ts` keeps it out of
that document's address until then. Without the second look, no element matches
`:target` after a reload, as in Chromium and WebKit, so a popup that only `:target`
shows closes. Aiming it again there (`records/history.ts`, `retarget`) scrolled a tab
panel away from the reader's place in WebKit, and a pane in Firefox. A text fragment
(`#:~:text=`) isn't covered: Firefox still scrolls to its words after `load`. Recheck:
on a page whose script draws `#panel`, with `tabindex="0"`, after `DOMContentLoaded`,
scroll while an image holds `load`, and log `focusin`, `scroll` and `load`.

### `hashchange` and `:target` for an intercepted traversal

Chromium 160 and WebKit 27.2 leave `hashchange` out of a traversal
`NavigateEvent.intercept()` takes, so `records/history.ts` fires it. Chromium also moves
no `:target` there, which Leaf leaves as it is. Recheck: log `popstate`, `hashchange` and
`document.querySelector(":target")` on a page that intercepts every `navigate` event.

### A `Secure` cookie from plain HTTP in WebKit

Chromium and Firefox keep a `Secure` cookie that `127.0.0.1` or `localhost` sets over
plain HTTP. WebKit 27.2 refuses it, and only such a cookie is sent from a frame inside
another site's page. So a local page framed by another site has no key to fetch its modules
with, and shows its bare words. Framed by another local page, as Fleet's pages are, it goes
by the `SameSite=Lax` cookie that the server sets beside that one
(`server/serving/security.ts`, `keyCookies`). Recheck: serve a page from `localhost` that
frames one on `127.0.0.1`, have the framed one set `SameSite=None; Secure; Partitioned`,
and see whether its next request sends it.

### A keyboard scroll's `scrollend` on every frame in WebKit

Playwright's WebKit build 2370 sent `scrollend` on each frame of a PageDown's or Space's
animation, twelve for one PageDown, so each reader of a scroll's end runs on every frame
(`dom/arrivals.ts`, `watchScrollEnds`), and a key that scrolls by Leaf's own step, such
as `d`, is lost during that scroll or cuts it short. Left as it is. Build 2405 sends
one, so the gap may have closed; Safari itself hasn't been tried. Recheck by counting
`scrollend` events across one PageDown there.

### A press on a label whose handler scrolls in WebKit

WebKit focuses a label's control after the click's listeners have run, and scrolls the page
back to it. So a radio or checkbox whose page script goes elsewhere in answer, as
`location.hash = "far"` does, stays put when pressed by its words. Pressed on its mark, it
goes. Left as it is, since a page without Leaf does the same.

### Native reveal bounded to its scroller

Firefox's `scrollIntoView({container: "nearest"})` also moves an outer scroller, so Leaf
walks the scrollers itself (`browser/runtime/readings/landing-scroll.ts`,
`scrollIntoView` with `within`). Recheck before replacing the walk: put a horizontal
strip in a box that slightly clips the strip's edge, scroll to an item in the strip, and
read whether the box moved.

### An anchored box ends scroll anchoring in WebKit

While a page shows a box placed by `anchor()`, `anchor-size()` or `position-area`, WebKit
lets a change of height above the window move what the user reads. It skips noting where
they are for a layout it runs inside a style update
([`LocalFrameView::willDoLayout`](https://github.com/WebKit/WebKit/blob/main/Source/WebCore/page/LocalFrameView.cpp)),
which such a box needs. The floating panel is one, on every page. An answer that also
changes the panel comes in such a layout, so in WebKit Leaf has a layout of its own run
before it draws one (`browser/runtime/readings/user-place.ts`, `ReadingPlace`).

Leaf leaves the other case as it is: setting or clearing `hidden` on a box above the
reader. A `:has()` that names `[hidden]`, which Leaf's stylesheets use, is what brings it
to this.
`test_hiding_a_box_above_the_reader_leaves_what_they_read_in_place` is marked to fail in
WebKit on a Mac; Playwright's WebKit on Linux keeps the text still. Recheck on a plain
page: scroll past a tall box, hide it, and read whether the text moved, with and without
`<div style="position: fixed; left: anchor(--none, 50%)">`.

The same loss moves a list that scrolls by itself, such as Page Map's, as its first change
above the reader arrives after a scroll. A layout of its own run at the list's `scrollend`
keeps the place.

### A layout during a scroll event in WebKit

Once a layout runs while WebKit sends a box's `scroll` event, WebKit holds nothing in that
box still again: whatever grows above the reader moves the page under them. A comment in
WebKit's own source says so
([`adjustScrollPositionForAnchoring`](https://github.com/WebKit/WebKit/blob/main/Source/WebCore/page/scrolling/ScrollAnchoringController.cpp)).
Where a wheel or a key scrolled, a listener that only reads `scrollTop` is enough. Where a
link or a script did, the listener must also have changed the layout before it reads.

So a wheel or a key ends the hold on most Leaf pages, since the runtime's own listeners
and the recorder's read `scrollTop`. Left as it is, because putting those reads off adds
work to each wheel step in every engine. A table of contents, which changes the layout at
each scroll, reads in the frame's pass instead (`packages/default/widgets/lf-toc.ts`,
`scrolled`), so a passage that a link or Leaf opened stays in place. A page whose own
script changes the layout and then reads it in a `scroll` listener still loses it there.

Recheck on a plain page of 80 paragraphs under an empty `div`. Scroll, make the `div`
300px tall, and read whether the text moved. It moves with
`addEventListener("scroll", () => scrollY)` after a wheel or Page Down, and not after
`scrollTo(0, 600)`. It moves after that too where the listener first changes a fixed
box's text and then reads the box's `offsetHeight`.

### Scroll anchoring to a moving block in WebKit

Where a script scrolls, reads the layout and then animates a block's `translate` with
`overflow-anchor: none` in the same keyframes, WebKit can keep that block as the page's
anchor and scroll by the distance it was moved. Chromium and Firefox let it go. So the
dial's blocks glide under `overflow-anchor: none` on the dial itself
(`packages/detail/widgets/dial.ts`, `glide`). Not reproduced on a page without Leaf.
Recheck: put `overflowAnchor` on each block's keyframes there, and run "a turn that glides
keeps the place in every engine" in WebKit.

### A size container's first layout in WebKit

WebKit lays out an element with `container-type` once without anything a change newly
draws in it, and then again with it. So where a change hides one such box and shows
another, the page is short for the first layout, and a page scrolled further than that
leaves it is taken up, often to its top. Leaf puts the page back as a widget's view
switches (`browser/runtime/records/views.ts`, `show`), as by pressing a tab of an
`<lf-tabs>` or picking a recording in an `<lf-trace-compare>`. Left as it is where a
page's own script or CSS makes such a switch, and between a text document's Preview and
Source.

Recheck: on a page scrolled 250px, set `hidden` on a `div` and clear it on another, each
holding a `container-type: inline-size` box of 1,300px at the page's end, and read
`scrollY`.

### Percentage scroll margins in Chromium

On a Leaf page, an observer with `rootMargin: "100%"` and a percentage `scrollMargin`
read a sample far below the window as near it, so `nearObserver`
(`browser/runtime/dom/geometry.ts`) states its scroll margin in pixels. A plain page
reads the percentage right. Seen in Chromium 158 on November 11, 2026. Recheck by
observing the frame of an `<lf-sample>` under a 400vh spacer in `dev/leaf-dev probe`,
with each form.

### Find-in-page scrolling to folded content

WebKit reveals a match inside `hidden="until-found"` without scrolling to it ([bug
304174](https://webkit.org/b/304174), open on December 21, 2026). This is the published
bug, not a local reproduction. Recheck Safari's own find on text in a diff file that the
diff's filter has folded away.

### Find-in-page and a skipped child of a disclosure in WebKit

`window.find` in WebKit 27.2 selects a match in a `content-visibility: auto` box it is
skipping, but doesn't scroll to it where the box is an open `<details>`'s own child.
Any box between the two mends it, so a diff skips each file's `code` rather than the
`pre` its disclosure holds (`packages/diff/styles/diff-drawn.css`). Safari's own find bar
hasn't been tried. Recheck: on a page of 60 paragraphs, then a `<details open>` holding
a `<pre>` of 200 rows with `content-visibility: auto` and
`contain-intrinsic-block-size: 4000px`, find the text of row 180 and read `scrollY`; the
gap closes once it isn't 0.

### State-preserving content reordering

Leaf moves nodes with `moveBefore`, which keeps focus, the caret and a frame's document
(`browser/runtime/dom/dom-move.ts`). WebKit lacks it, so there Leaf inserts the node the
ordinary way and puts focus and caret back, and a moved frame reloads.
`test_retained_moves_keep_native_editor_and_frame_state` exercises both paths.

Chromium has gaps of its own after such a move. `:hover` can stay on the ancestors a
node moved away from until the pointer crosses them again, which `leaf-dev probe` and
`stills` correct for (`catch_up_hover`). Chromium 153 also left a focused node that
moved through a hidden parent unmatched by `:focus-within` (October 12, 2026). A plain
page shows that in none of 149, 159 and 160, so whether it has closed isn't known.

`moveBefore` also scrolls Chromium's page to the focused element it moves, or that the
moved node holds, in the same call. `insertBefore`, and Firefox's `moveBefore`, leave the
page where it is. Effect UI moves keyed nodes this way, so a drag of a board's card
gives its grip no focus and takes off what it has (`lf-board.ts`, `TrackCards`).
Recheck: on a page of 60 paragraphs scrolled to 3,750px, move the paragraph whose button
has focus to the top of the page; the gap closes once the page stays.

Chromium before 161.0.8208 lays a moved row out in its old place, and in builds that
check the layout tree, such as Linux Chromium, ends the tab. It does so when `moveBefore`
moves the row while a shadow tree inside the row has a sheet of its own and is owed a
style update, and the page's CSS holds a sibling rule ending in `*`, as Leaf's sheets do.
A folded `<details>` puts off its contents' style updates until it opens, so a folded row
restyled at any time before the move is enough. Leaf keeps `<lf-age>`'s tree free of
sheets for this, and the age's `white-space` stands on its host
(`browser/styles/components/surfaces.css`). A row that holds a widget's shadow stage,
which carries Leaf's shadow sheets, or an author's element whose tree has a sheet, still
meets the fault until Chrome 161. Recheck in Chromium 160 (build 1259) and in 161.0.8208
or later with `test_a_folded_row_holding_an_age_stands_where_a_move_puts_it`, after
giving the age a sheet again (`shadow: { styles: [":host { white-space: nowrap; }"] }` in
`browser/runtime/age.ts`): Chromium 160 lays the moved row out third. Without Leaf, the
same shows on a page whose CSS holds `i + * { color: red }`, with a list of folded
`<details>` rows, each holding an element whose shadow tree has `<style>:host {
white-space: nowrap }</style>`: restyle a paragraph in one folded row and `moveBefore`
the row to the top in the same task.

### Clearing a shadow host unloads its frames in WebKit

`replaceChildren()` on an element with a shadow root unloads every frame in that shadow
tree, as `textContent = ""` does where the element has children, so `mountShadowRoot`
(`browser/runtime/shadow-root.ts`) removes a host's children one by one. Recheck with
`test_a_diff_revision_leaves_a_line_thread_where_it_stands`.

### A non-inheriting property taken with `inherit` in WebKit

A child that takes a registered `inherits: false` property with `inherit` keeps its
first value when only that property changes on its parent. So `--lf-breakout-start` and
`--lf-breakout-end` inherit, and a box outside the column's flow sets them back to zero
(`browser/layouts.css`). Recheck: change a parent's `--len` from 10px to 30px and read
the height of a child with `--len: inherit; height: var(--len)`.

### A sample's page out of view in Chromium

Chromium renders a sample's page, whose origin is opaque, once as it loads and then not
until its frame shows, so work that waits on a rendering, such as a chart's first
layout, waits too. Firefox 162 and WebKit do the same, though Firefox 159 kept
rendering. So the page around it waits for a sample's work only while the sample's frame
shows, except for the first height of a sample laid out as a block
(`browser/runtime/host/sample.ts`), and `page check --render` brings each waiting frame
into view (`startNearWork` in `server/render/probes.ts`). Recheck with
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

The same Chrome 152 crashes its renderer on a `base-select` select when a `revert-layer`
rule sets its `overflow` or `overflow-clip-margin`. `browser/styles/chrome-guard.css`
gives those properties values of their own on selects in Leaf's own interface. Recheck
with
`<style>select { all: revert-layer; appearance: base-select; }</style><select><option>One</option></select>`
in Antigravity's Chromium; Playwright's Chromium 149 to 160 don't crash. The rule can go
once that page survives or Antigravity stops forcing `base-select`.

## Test browsers

These affect only Leaf's own checks and tools.

### Walking every element of a page of millions in Chromium

Chromium's renderer runs out of memory after a couple of dozen back-to-back walks over a
page of about 3 million elements (Chromium 158, November 15, 2026), and each Playwright
CSS selector is one such walk. A check that drives a page that size finds controls with
`document.querySelector` inside `page.evaluate` and clicks the returned position with
`page.mouse`. A forced full collection between walks (CDP
`HeapProfiler.collectGarbage`) prevents it. Recheck by walking a page of 2.96 million
`div` rows 100 times in a row, with and without that collection: the gap stands while
the run without it ends in `Target crashed`.

### Native select keyboard input in the test engine

In all three of Playwright's headless engines on macOS, a focused native select ignores
the arrows, Space and Enter, on a plain page too, while typing a letter still picks. Try
a plain select with `launchHeadlessShell` (`dev/ts/lib/browser.ts`) before reading such a failure as
Leaf's.

### Page cache

Playwright turns off the back/forward cache in the browsers it launches, so
`test_a_page_cache_round_trip_keeps_the_sample_connected` sends the page's lifecycle
events itself and doesn't show that a browser keeps the page. When changing
`CACHE_CONTROL` (`server/serving/delivery.ts`) or a sample's lifetime, check a
real Back: launch full Chromium (`channel="chromium"`) without
`--disable-back-forward-cache` and wait for Back's commit, since a restored page fires
no `load`. Check Firefox in an installed copy, since Playwright's turns the cache off in
its own code. Safari has not been checked.

### Fixed layers missing from Firefox screencast frames

Playwright's Firefox screencasts sometimes leave out fixed layers that a native
screenshot of the same moment shows (Firefox 155, October 22, 2026), so a Firefox
recording can't prove that something was on screen in every frame
(`dev/ts/panel-paint.ts` samples Chromium's instead).
