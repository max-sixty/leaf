# Browser support gaps

Track unresolved browser failures, accepted visual differences, and missing
capabilities that still require a fallback or constrain Leaf's implementation.
Coverage includes Chrome (floor: Chrome 132), Edge, Firefox, Safari, their mobile
versions and embedded browsers where Leaf is used. This is a list of known gaps, not a
claim that every other feature has been tested across those browsers.

## Recording and assessing a gap

Keep the current user-visible effect, code owner, dated browser evidence,
disposition, and a regression test or minimal reproduction that can settle a
recheck. A recheck settles nothing unless it fails on the engine the gap was
recorded in, so confirm that before citing a pass as the gap closing, and name
Playwright engines by build as well as version, since two builds can report one
version. Distinguish an installed test engine from a current stable browser,
and observed behavior from published compatibility data. A successful API
adoption needs no entry. Resolved failures leave this list; reasons the current
implementation still needs belong beside its code. Rewrite an entry when its
status changes rather than appending the investigation's chronology.
`uv run leaf-dev probe SOURCE --browser firefox` (or `webkit`) runs a probe or
journey in Playwright's Firefox or WebKit, and `--browser ios` runs a probe in
Safari on an iPhone simulator, whose WebKit can differ from Playwright's desktop
build. `leaf-dev stills --browser` compares a change's states in any of them.

Minor visual differences are acceptable when content remains readable and controls
remain usable. In a current browser, lost drafts, broken actions, inaccessible
controls, and movement that disrupts a gesture need a fix or an explicit support
decision. An older browser Leaf still supports may behave a little differently rather
than carry code that only it needs (`skills/leaf/SOUL.md`, "Keep Leaf's code plain"),
as long as the user's words survive and every action stays reachable some way. Chrome
132 reads no typed `attr()`, so no rule names a thread message's code block
(`browser/runtime/marks.css`): a pointer there reaches no Copy over a message's code,
and Enter on the block still copies it.
An unsupported API alone does not justify blocking the whole browser: record
what fails and what still works.

Record a gap and leave it, rather than correcting it in Leaf's code, unless it
shows on a path users take often or does one of the things above that need a
fix. A correction is a second answer to a question the browser already answers,
so every later change has to keep it working, and someone has to notice when the
engine catches up and delete it. The entry's recheck says when that has
happened. Where engines differ on a feature and another feature does the job the
same way in every engine, use the second.

## Known gaps

### Safari before 27.3 and iOS 26.1

On 2026-12-17, Mobile Safari on the Xcode 26.1 `iPhone 17 Pro` simulator (iOS 26.1, build
`23B86`, plain `http://`) failed unshimmed startup because `window.navigation` is
undefined (`browser/runtime/records/history.ts`, `mountHistory`), leaving the page in
"Couldn't show the latest — reload" without activating reads or uploads. Through a local
proxy that stubbed `window.navigation` (and stripped CSP) so startup finished, a
subsequent state read threw because `document.caretPositionFromPoint` is undefined
(`browser/runtime/readings/user-place.ts`), `.lf-floating-panel` stayed behind the
on-screen keyboard (`top: 652–692` while `visualViewport.height` dropped to `367` of
`innerHeight` `714–754`), and an open anchored comment box's painted frame stretched
behind the keyboard while its editable field stayed 24 px tall. At `402×714` (`scrollY`
0 and 342), Playwright WebKit 27.2 (build `2405`) and Chromium 160.0.8195.19 (build
`1259`) rendered `.lf-compose-field` at 50 px.

Published WebKit notes add `window.navigation` and `document.caretPositionFromPoint` in
[Safari 26.2](https://webkit.org/blog/17640/webkit-features-for-safari-26-2/) and
`interactive-widget=resizes-content` in
[Safari 27.3](https://webkit.org/blog/18661/webkit-features-for-safari-27-3/)
(2026-12-14). On Linux, Playwright 1.66's `webkit-2405` (27.2) in mobile contexts also
logs `Viewport argument key "interactive-widget" not recognized and ignored.` as a
console error while ignoring the key (`src/leaf/pages/render_check/scheme.py` drops that
exact error until Playwright bundles WebKit 27.3+). Disposition: left unguarded, because
current stable engines ship these APIs (`browser/AGENTS.md`). Recheck on an iOS 27.3+
simulator or device by opening
`examples/catch-up.html` unshimmed, pasting and sending an image from the bottom comment
box, and opening an anchored comment box to verify the panel, thumbnail, Send, and
single-line anchored field stay above the keyboard.

### A grid item's height after its grid changes width, in Safari

Playwright WebKit build `2359` (WebKit 626.1.6) reuses the height a grid item had at its
grid's previous width when the item sits in an `auto` row and its `min-block-size` isn't
`auto` ([bug 326939](https://bugs.webkit.org/show_bug.cgi?id=326939)). After a widening
the item stands as tall as before, blank under its words; after a narrowing its last
lines run over the item below. A change to the item itself, such as a pick on an option
card, has it measured again. WebKit fixed this in `324127@main` on 2026-10-19, and the
Safari 27.3 release notes don't list that fix (rdar://190192125).

On 2026-12-19 a two-line `lf-option` card stood at least 450 px tall on the user's iPhone,
in Firefox for iOS 162.1 inside Fleet's frame. Firefox for iOS draws with the system's
WebKit, and its user agent doesn't give the iOS version. In build `2359`, that page loaded
200 px wide and widened to 402 px keeps its three cards 191, 148 and 295 px tall, where
builds `2388` (627.1.5) and `2405` (627.1.10) draw them 107, 85 and 127 px tall. Across
`examples/`, laid out at 402 px and shown at 900 px and the reverse, the cells that kept a
stale height in build `2359` were option cards and `.lf-row`s in `.lf-rows` lists. Mobile
Safari on the Xcode 26.1 simulator, started through the stub the entry above describes,
lays the cards out correctly.

Disposition: worked around. The live `lf-options` grid
(`packages/default/styles/options.css`) and `.lf-rows` lists and their row wrappers
(`browser/styles/components/controls.css`) size their rows as `minmax(min-content, auto)`,
which reads each cell's content rather than its minimum and is the same as `auto` for a
grid of `auto` height. Recheck once a Safari release notes the fix: with those rules
removed, load a page with a titled `lf-options` group 200 px wide in that release, widen
it to 402 px, and compare its card heights with a fresh load at 402 px. The minimal
reproduction is WPT's
`css/css-grid/grid-items/grid-item-min-block-size-dynamic-container-shrink-001.html`.

### Select width under Antigravity

On 2026-12-13, Antigravity Desktop 2.40.0 (embedded Chrome 152.0.7977.167) injected a
user-origin `!important` stylesheet (`NON_ELEVATED_POPUP_SUPPRESSION_CSS`) setting
`appearance: base-select !important` on single-line `<select>` and `::picker(select)`
while the webview is not elevated. Author CSS cannot restore `appearance: none`, so a
single-line `<select>` resizes to its picked option's width instead of holding its widest
option's width, shifting neighboring controls in a row. `browser/styles/components/controls.css`
centers the button label, hides `::picker-icon`, and styles `::picker(select)` and
`option` so the control stays aligned and legible; the width change remains an accepted
difference for native `<select>` inside Antigravity.

Recheck in Antigravity Desktop by opening a page containing a single-line `<select>`
with options of different widths and checking `getComputedStyle(select).appearance` and
its `getBoundingClientRect().width` before and after picking a shorter option. The gap
closes once Antigravity stops injecting user-origin `appearance: base-select !important`.

### Select crash under Antigravity

On 2026-12-15, Antigravity Desktop 2.41.1 (Electron 44.9.1, Chrome 152.0.7977.167) on
macOS 26.5.1 crashed its renderer process (`SIGSEGV` at the main-thread stack guard)
whenever a single-line `<select>` mounted inside `.lf-chrome` in a webview tab opened
from a web link, leaving a blank page. Any route to the On Me or On `<agent>` view
crashed the tab, since both draw the arrangement chooser (`.lf-fp-chooser > select`),
including clicking the Leaf icon when an On Me item waited on the user. The same press
in the sidecar aux pane (`sidecar://leaf/leaf/`) succeeded 6 of 6 times.

Standalone Electron 44.9.1 (`Chrome 152.0.7977.167`) reproduced the crash with
`<style>select { all: revert-layer; appearance: base-select; }</style><select><option>One</option></select>`.
Property bisection isolated the trigger to `revert-layer` (or `revert`) on
`overflow-x`, `overflow-y`, `overflow-inline`, `overflow-block`, and
`overflow-clip-margin`, whose UA rules on single-line `<select>` switch values on
`base-select`. Playwright Chromium 149.0.7827.55 (build 1228), 153.0.8010.12 (build
1243), and 159.0.8154.6 (build 1255) did not crash. The `select` rule in
`browser/styles/chrome-guard.css` gives `overflow` and `overflow-clip-margin` values of
their own on `<select>` elements inside `.lf-chrome`, so the guard's `revert-layer`
never decides them; the guard still rolls back every other property.

Recheck by loading the minimal snippet above in Antigravity Desktop's current Chromium,
and by reading `appearance` as "Select width under Antigravity" describes. The rule can
go once the snippet no longer crashes there or Antigravity no longer forces
`base-select`.

### Native select keyboard input in the test engine

On 2026-11-01, Playwright 1.64.1's Chromium headless shell 156.0.8078.4,
build 1248, on macOS 26.5.1 left a focused native select unchanged after
ArrowDown, Space → ArrowDown → Enter, Alt+ArrowDown → ArrowUp → Enter, and
Home → Enter. Keyboard events reached the select without being prevented.
The same sequences behaved alike on a Leaf page and a plain, script-free
select. Typing `t` then Enter changed Page to Ticket in both, providing a
working keyboard route. This observation does not establish a Leaf defect or
the behavior of the host's Chrome or another test-engine build.

Recheck with `leaf_dev.browser.headless_shell`: give a plain select the options
Page, Ticket and Off, focus it, and send those sequences with
`page.keyboard.press`, reading its value after each sequence. Compare the
same actions on the page under review. Native selection remains browser-owned;
there is no Leaf workaround.

### Report metadata in a revealed table

On 2026-10-31, installed Google Chrome 156.0.8078.76, driven headlessly through
Playwright's `chrome` channel at 1280×800, repeatedly crashed its renderer when
the continuing hill-climb report opened Cases & outputs → Overview. The report's
output table includes several `<small>` metadata lines in each Version cell.
Changing only their `display: block` to `display: flow-root` preserved the layout
and allowed repeated visits. The report stylesheet in
`dev/leaf_dev/commands/eval/report.py` keeps that formatting context.

Recheck the populated report produced by `leaf-dev eval report`: override
`.sample-table small { display: block !important; }`, visit another tab, then
open the output index and capture the viewport. Compare the same source and
browser with `display: flow-root`. Inline metadata without line breaks also
survived, but explicit `<br>` breaks did not. Disabling CSS highlights, table
containment, masks or background painting did not repair the observed crash.
This is a bounded report reproduction, not a standalone browser-engine diagnosis
or a claim about other Chrome builds or engines.

### Walking every element of a page of millions in Chromium

The pages Leaf's checks and measurements drive are opened by
`dev/leaf_dev/browser.py`. On 2026-11-15, on macOS 26.5.1, Playwright 1.65.0's
Chromium headless shell 158.0.8127.18, build 1254, and installed Google Chrome
157.0.8103.51, driven headlessly through Playwright's `chrome` channel, crashed
the renderer of a page of 2.96 million elements partway through a run of
back-to-back walks over every element. Playwright reported `Target crashed`,
and the browser's log `V8 process OOM (ExternalEntityTable::AllocateEntry)`. A
script's `for (const el of document.querySelectorAll("*"))` is such a walk, and
crashed on the 24th to 26th. Each `page.query_selector` for a CSS selector is
one too, because Playwright's injected CSS engine walks every element that way
to look inside shadow roots, and crashed between the 22nd and the 32nd. A page
of plain `div` rows built by a script crashed as the page of issue #4781 did,
30 text documents of 4 MB with as many elements. With a forced full garbage
collection after each walk (CDP `HeapProfiler.collectGarbage`), 100 walks
passed, and 60 walks over 1.48 million elements passed without one. The counts
fit one entry for each element a walk wraps, in a V8 pointer table of 2^26
entries whose dead entries only a full collection frees; that mechanism is
inferred from the counts, not read from V8.

Opening #4781's 30 tabs walks only each opened document, and clicking them one
after another crashed neither Chromium nor Playwright's Firefox 159.0, build
1572; Firefox also survived the same journey driven by `page.query_selector`. A
check or measurement that drives a page this size through Playwright selectors
crashes the renderer itself, so it finds controls with `document.querySelector`
inside `page.evaluate` and clicks the returned position with `page.mouse`.
There is no Leaf workaround.

Recheck: in a blank page opened by `leaf_dev.browser.launch("chromium")`, build
2.96 million `div` rows by script and run the script walk above 100 times in a
row, then again with a forced full collection after each walk. The gap stands
while the first run ends in `Target crashed` and the second passes all 100.

### Tab underline travel between anchors

The selected-tab underline in `packages/default/styles/tabs.css` follows its
label with CSS anchors. Playwright Firefox 155.0, build 1543, moved directly to
the new anchor on 2026-10-26, without a transition or `transitionrun` event;
Chromium 153.0.8010.12 interpolated its position and width. On 2026-12-18
Playwright Firefox 162.0 (build 1586) still started no transition when an
`anchor()` position changed, where Chromium 160.0.8195.19 did. Instant selection
is an accepted visual difference: the selected label, panel, keyboard routes
and nested strips remain usable. Recheck by opening `code-comparison` with
`leaf-dev probe --browser firefox --motion no-preference`, selecting the adjacent tab
with the pointer and inspecting `.lf-tab-selection` across animation frames.
The Chromium behavior and interruption contract are covered by
`test_pointer_tab_underline_moves_without_delaying_the_view` in
`tests/browser/widgets/test_tabs.py`.

### Baseline content-alignment

Option cards laid across align their titles with `align-content: first baseline`
(`packages/default/styles/options.css`). Playwright Chromium 153.0.8010.12 parsed
the value but left grid items' contents at their start on 2026-10-25, while
Playwright Firefox 155.0 shifted each item's contents onto the row's shared
baseline. In Chromium a card whose chips wrap past the state seat's line, such as
the canary card in `examples/alert-review.html`, still sets its title a chip line
lower than its neighbours' (22px there); chips that fit beside the seat stay
aligned in both engines. Table cells' `vertical-align: baseline` aligns them in
Chromium, but Firefox 155.0 then leaves the row short of the shifted contents and
clips them, so it can't stand in. Recheck with the `browser` case of
`test_cards_laid_across_align_their_titles_whatever_chips_open_them` in
`tests/browser/widgets/test_questions.py`, extended to its `all` row.

Firefox 155.0 holds that shift only through a layout of the whole row. After a
later reflow dirties one card, such as an absolutely positioned child inserted or
its padding changed, it lays the row out again and drops another card's shift,
on 2026-10-26 in a plain grid with no Leaf code as well. A forced layout in the
middle of the options render, between its insertions of key badges and marks,
therefore left a card whose chips wrap a chip line or two below its neighbours on
load, until a resize; `lf-options.ts` reads no layout while it renders for that
reason. The test's `firefox_browser` case
catches a render that splits the row's first layout again.

### A recomputed length less a percentage counts as a change in Chromium

Playwright Chromium 158.0.8127.18 (build 1254) counted an inheriting registered
`<length-percentage>` whose value mixes a length with a percentage, such as
`calc(10px - 50%)` or `max(0px, 10px - 50%)`, as changed each time its element
was restyled, the value unchanged, so every restyle of that element restyled its
children too, and children that set the property again a level further. A plain
length, a plain percentage, or the same expression registered `*`, restyled the
element alone. On 2026-11-10, a class on a column page's `main` that changed
nothing restyled 246 elements at 10 sections, and 6 with the room set to a
constant; focus marking `main` as the user landed on a passage did the same.

It holds for a property that doesn't inherit too, where the element also states
a length in container units: on 2026-11-11, with the column's room in
non-inheriting `<length-percentage>` properties and its shell's width in `cqi`, a
`:has()` asked again of `main` as focus moved restyled every element under it:
7,152 elements a move at 1,024 sections, and 1,014 with the room registered `*`.
So the column resolves the lengths in its room in registered `<length>`
properties (`--lf-room-length` and `--lf-breakout-start`,
`browser/layouts.css`) and states the end room from them, percentage and all,
only in `--lf-breakout-end`, registered `*`.
Firefox and WebKit were not checked. Recheck by registering `--lf-breakout-end`
`<length-percentage>` again:
`test_a_focus_move_near_a_long_pages_end_restyles_what_focus_marks` in
`tests/browser/test_chrome_contracts.py` fails while the gap stands.

### A near-grey colour's hue in relative `oklch()` in Chromium

Playwright Chromium 158.0.8127.18 (build 1254) reads the hue of a low-chroma colour as
`none` in a relative `oklch()`: on 2026-11-14,
`oklch(from #d1d0cc l calc(c * 3.4) h)` computed to `oklch(0.857 0.019 none)` and
painted `rgb(219, 203, 207)`, a pink, where Firefox 159 and WebKit 27.2 kept the hue
(95) and painted `rgb(212, 208, 195)`. The colour's chroma is 0.0055, and a hue of
`none` is drawn at 0. The theme's neutrals are near-grey mixes of the paper and ink
whose chroma is raised (`browser/styles/tokens.css`, at `--lf-paper`), so they scale
the two axes of `oklab()` instead, which holds no hue and paints the same in all three
engines. Recheck by loading that `oklch()` declaration in the engine: the gap stands
while it computes a hue of `none`.

### Highlight style inheritance

Firefox and shipping Safari have no highlight inheritance (css-pseudo-4, "Cascading
and Per-Element Highlight Styles"). Firefox resolves a `::highlight()` style as it
paints a run of text, only from the rules that match the run's own element
(`nsIFrame::ComputeHighlightSelectionStyle`), and
[bug 1999628](https://bugzilla.mozilla.org/show_bug.cgi?id=1999628) is open for it,
unassigned. On 2026-11-11, Playwright Firefox 159.0 (build 1572) and release Firefox
160.0 on macOS painted nothing from a rule on `:root` or `:host`, in the document or
a shadow tree, and `getComputedStyle(element, "::highlight(name)")` read the
rule's background as transparent on every element below the root. On 2026-11-12,
Safari 26.1 on the iOS simulator answered the same way. Playwright Chromium
158.0.8127.18 (build 1254) and Playwright's WebKit 27.2 (build 2388) painted the rule
on every element below the root and read it there, shadow trees included.

So each highlight rule names the elements holding the words it paints: a
suggestion's rules name its slot and every element in it (`browser/elements.css`),
syntax highlights name `[data-lf-syntax]` and every element in it
(`browser/runtime/marks.css`) and each row of a text document
(`packages/default/styles/text-document.css`), and the comment
marks name each element the runtime marks as holding marked words
(`browser/runtime/annotations/comment-marks.ts`, `holds`). Slotted words
are styled from their light parent: on 2026-11-14 a rule naming the host painted
slotted words in all three Playwright engines, one naming the slot painted them only
in Chromium, and one naming an element between the slot and the shadow root painted
them in Chromium and WebKit but not Firefox. Recheck in Firefox and in iOS Safari
with a page whose only rule is `:root::highlight(m) { background-color: red }` over
a `<p>`'s words; the gap has closed once they paint red. A suggestion's rules could
then name only its slot; the comment marks would still name each element, for its own
tokens and `color-scheme` (the next entry).

### A highlight's `light-dark()` colour in a dark region

An element that inherits a highlight style, rather than matching a rule for it, takes
the colour computed where the rule matched. `light-dark()` computes to one of its
colours on that element (css-color-5), so a rule on `:root` alone paints the root
scheme's half inside a `color-scheme: dark` region: on a light page, marked words in
a dark panel would wear the light violet ink and wash on the panel's dark ground. On
2026-11-14 Playwright Chromium 158.0.8127.18 (build 1254) and WebKit 27.2 (build 2388) painted and read it that way. This is the specification, not an engine gap:
[CSSWG #11011](https://github.com/w3c/csswg-drafts/issues/11011) resolved in January
2025 that a highlight takes `color-scheme` from its originating element, which
reaches only an element a rule matches, and
[CSSWG #13836](https://github.com/w3c/csswg-drafts/issues/13836), to resolve
`light-dark()` at used-value time instead, was discussed in May 2026 without a
resolution, against concerns about breaking pages. The comment marks therefore name
each element holding marked words (`browser/runtime/marks.css`).

Chromium also paints the light half where the element does match the rule, when the
rule names no element (`::highlight(m)`), though `getComputedStyle` reports the dark
half. On 2026-11-14, Chromium 158.0.8127.18 (build 1254) painted the page below red
and read it blue; WebKit 27.2 (build 2388) and Firefox 159.0 (build 1572) painted it
blue. A selector naming an element, as `p::highlight(m)`, `[data-m]::highlight(m)` or
`p > *::highlight(m)`, painted blue in Chromium too. Chromium's own test of
`light-dark()` in a highlight, WPT `css/css-pseudo/highlight-styling-004.html` (added
February 2025), names the element (`p::selection`). A web search on 2026-11-14 found
no Chromium issue for the universal form; none is filed. Leaf writes no highlight rule
that names no element (`browser/runtime/marks.css` says why).

```html
<style>
  .dark {
    color-scheme: dark;
    background: black;
    color: white;
  }
  ::highlight(m) {
    background-color: light-dark(red, blue);
  }
</style>
<p class="dark" id="p">marked words</p>
<script>
  const r = new Range();
  r.selectNodeContents(p);
  CSS.highlights.set("m", new Highlight(r));
</script>
```

Recheck by loading that page in Chromium: the gap has closed once the words paint
blue.

### A highlight that sets no colour in WebKit

Where two highlights cover the same words and the upper one sets only a background,
css-pseudo-4 paints the words in the colour of the highlight below ("Painting the
Highlight"), since the upper one's `color` inherits `currentcolor` from the root's
highlight ("Cascading and Per-Element Highlight Styles"). From a rule naming the words' own element, WebKit paints them in that
element's colour instead. On 2026-11-14, Playwright WebKit 27.2 (build 2388) painted
words red under the page below, and blue with the two rules on `:root`, though red
again once `:root` also set `color: red`; Chromium 158.0.8127.18 (build 1254) and
Firefox 159.0 (build 1572) painted them blue under the page below. Writing
`color: currentcolor` on the upper rule kept them red in WebKit and turned Firefox's red
too. So the hover and current-location marks, which set no colour, paint under the
comment's mark, whose ink stays on top
(`browser/runtime/marks.css`), and
`test_marked_words_are_seen_and_told_apart` reads their words' ink off the drawn page
in WebKit. Recheck by loading the page in WebKit: the gap has closed once the words
paint blue. The two marks could then paint above the comment's again, which nothing
needs today.

```html
<style>
  body {
    color: red;
  }
  [data-m]::highlight(a) {
    background-color: rgba(255, 255, 0, 0.4);
    color: blue;
  }
  [data-m]::highlight(b) {
    background-color: lime;
  }
</style>
<p id="p" data-m>marked words</p>
<script>
  const r = new Range();
  r.selectNodeContents(p);
  CSS.highlights.set("a", new Highlight(r));
  CSS.highlights.set("b", Object.assign(new Highlight(r), { priority: 2 }));
</script>
```

### A mask smaller than an inline box in WebKit

On 2026-11-20, Playwright 1.65.2's WebKit 27.2 on macOS 26.5.1 painted the whole
background of an inline box whose only mask layer was a no-repeat image smaller than
the box, rather than only where the image covers it; an inline-block, Chromium 159
and Firefox 159 painted only the image. The mark after a link that leaves the page is
such a box (`surfaces.css`), and without a correction WebKit drew it as a solid bar
the height of the line. A second mask layer, a transparent gradient, makes WebKit
paint only the image, as USWDS's external-link mark also does.

Recheck: give an inline `<i>` 40px of inline padding, a red background and
`mask: <a black square> center / 10px no-repeat` in a 40px font, and count the red
pixels; 100 is right. Once WebKit draws 100, drop the gradient layer.

### A custom state set's own contents in WebKit

`ElementInternals.states` is `[SameObject]`, but WebKit doesn't keep the set alive
while a script holds only the `ElementInternals`. On 2026-11-20, Playwright 1.65.2's
WebKit 27.2 (build 2388) on macOS 26.5.1 collected it within a few garbage
collections, and `states` then read as a new, empty set: `has` said false for a state
the element still matched with `:state()`. Chromium 159.0.8154.6 (build 1255) and
Firefox 159.0 (build 1572) kept one set. Writes through the new set still reach the
element (deleting the state stopped the match), so only reads go wrong: a write that
skips a state `has` reports absent never deletes it, and in a floating panel's field
`:state(more-above)` stayed on a one-line draft. Holding the set itself keeps it
whole, so the text field holds it (`annotations/composing/text-field.ts`, `#states`) and every
read and write goes through that. An element that only adds and deletes needs no such
hold.

Recheck: on an element holding only its `ElementInternals`, add a state, make
garbage for a few event-loop turns, and compare `internals.states.has(name)` with
`matches(":state(name)")`. Once they agree in WebKit, this entry and the comment at
`#states` go.

### Font style in syntax highlights

Plain code blocks (`browser/runtime/readings/syntax.ts`) and `lf-text-document`
(`packages/default/widgets/lf-text-document.ts`, `RunColours`) colour source with CSS
custom highlights (`browser/runtime/lib/syntax-tokens.ts`, `tokenHighlight`), and
`::highlight()` carries only properties that don't change layout (css-highlight-api-1),
so a token keeps its theme colour but not its font style: Markdown bold, italic, and link
underlines keep their font style in `lf-code` and a diff, and stand plain in a plain code
block and a text document. This is the
specification, not an engine gap. On 2026-11-03, Playwright's Chromium 156.0.8078.4
(build 1248), Firefox 157.0 (build 1555) and WebKit 27.2 (build 2370) each painted a
`StaticRange` highlight's colour, ignored its `font-style`, kept that colour under a
higher-priority highlight that set only `background-color`, and painted one in a shadow
root; Chromium's printed PDF kept the colour. Recheck when css-highlight-api allows
`font-style`: a highlight rule setting it on a range of monospace text, read by eye or
from a screenshot.

### Intrinsic block retirement motion

`browser/runtime/dom/motion.ts` (`foldBlock`) animates block retirement for a decided
block suggestion with `calc-size()`. Where
intrinsic-size interpolation is missing it folds from the block's measured pixel
height, and where `display` can't be animated it keeps an already-retired slot
drawn with an inline `display` the effect's end removes. Playwright Firefox 155
needed both on 2026-10-25 and folded the same curve as Chromium. On 2026-11-20
Playwright Firefox 159.0 (build 1572) still lacked both `calc-size()` and
`interpolate-size` (`CSS.supports`), while WebKit 27.2 (build 2388) reported
both, so it takes the native path; its folds were not watched.
lf-draft's return from its editor (`packages/default/widgets/lf-draft.ts`)
still needs `calc-size()`: its end height is known only after the close lays
out, and reading it then would clamp a reader at the document foot. In Firefox
it returns in one frame, an accepted visual difference.

On 2026-10-25 neither capability was coming to Firefox soon. `calc-size()`
([bug 1896734](https://bugzilla.mozilla.org/show_bug.cgi?id=1896734)) and
`interpolate-size`
([bug 1945962](https://bugzilla.mozilla.org/show_bug.cgi?id=1945962)) were
unassigned; on 2026-09-17 Mozilla called `calc-size()` a "would be nice"
feature for "sometime soon (during the next year perhaps)" with no release
committed, though its [standards position](https://github.com/mozilla/standards-positions/issues/1022)
is positive. Animating `display`
([bug 1834877](https://bugzilla.mozilla.org/show_bug.cgi?id=1834877)) was
unassigned. Interop 2026 [declined](https://github.com/web-platform-tests/interop/issues/1008)
the feature. WebKit implemented `interpolate-size`
([bug 324460](https://bugs.webkit.org/show_bug.cgi?id=324460), fixed
2026-09-18), shipped it in Safari Technology Preview 254 and
[supports](https://github.com/WebKit/standards-positions/issues/348) it.
Recheck those bugs; when Firefox ships both, delete the fallback branch and the
`display` hold. `test_a_decided_change_folds_away_rather_than_vanishing` in
`tests/browser/widgets/test_suggestions.py` runs in both engines.

### Evidence disclosure motion

`packages/diff/styles/disclosure.css` enhances native file and call-tree
closures only where intrinsic-size interpolation and `interactivity` both work.
Other engines close immediately and retain native disclosure behavior, an
accepted visual difference. Playwright Chromium 153.0.8010.12 folded pointer
closures on 2026-10-21; Firefox 155 closed immediately. Firefox's intrinsic
interpolation is not near ("Intrinsic block retirement motion" has the bugs,
checked 2026-10-25). Recheck both capabilities and keyboard access when
changing this enhancement.

### Browser dictation in comment boxes

The comment box offers dictation when `SpeechRecognition` or
`webkitSpeechRecognition` exists (`browser/runtime/records/comment-field.ts`). Browsers without it
keep typing and Send. Interface availability does not establish microphone
permission or access to the recognition service.
On 2026-10-11, Chrome 155 began listening but synthetic microphone audio ended
with `no-speech`; successful real transcription was unverified. The user's
Codex embedded-browser trial returned `network`. Native event tests cover
transcripts and failure recovery, but do not establish service availability.
Recheck with real speech in the affected browser.

### Find-in-page scrolling to folded content

Widgets fold content with `hidden="until-found"`, which Leaf's own travel reveals
too (`runtime/dom/widget-elements.ts`, `reveal`). WebKit's reported gap is that finding a match reveals folded content without
scrolling to the match. [WebKit 304174](https://webkit.org/b/304174) remained
open when checked on 2026-10-22; this is published evidence, not a local Safari
reproduction. Recheck native find-in-page on text inside a fold, such as a diff file
the filter leaves out, before removing this entry.

### An `auto` box under a fold in Firefox

A box with `content-visibility: auto` whose ancestor skips its content, as a
`hidden="until-found"` box or a shut `<details>` does, should skip nothing itself
until the fold opens, when the browser decides which such boxes are in view. On
2026-11-14 Playwright Firefox 159.0 (build 1572) instead reported every such box
drawn (`contentvisibilityautostatechange` with `skipped: false`) as the fold closed
or the box arrived under it, kept them drawn as the fold opened, and reported the
ones out of view over the following frames. In a 300px scroller holding 50 such
boxes of five 20px rows, under either fold, all 50 reported drawn while folded and
46 reported skipped on opening; with the boxes `content-visibility: visible` while
folded, none reported anything until the fold opened, then 4 drawn and 46 skipped.
Playwright Chromium 158.0.8127.18 (build 1254) reported nothing under a fold either
way, then 17 drawn and 33 skipped.

A text document's runs are `visible` under a fold
(`packages/default/styles/text-document.css`), so a fold Firefox opens reads and
colours only the runs in view; with `auto` there, opening a tab of 95,000 lines on
#4781's page, when a closed tab was such a fold, held the main thread for 6.6 s rather
than 2 s, the page reading and colouring every line. A closed tab is `display: none`
now, which leaves no box to report drawn. On 2026-12-04, in the same Firefox build,
a text document in a shut `<details>` on a Leaf page showed the gap only once the
disclosure had been open: shut from the start, it drew only the run in view as it
opened. So the `details` arm of
`test_opening_a_tab_or_disclosure_again_draws_only_the_lines_in_view` in
`tests/browser/widgets/test_code_and_documents.py` opens, shuts and opens the
disclosure again, and fails in Firefox without the rule, drawing all 32 runs of its
document in the first frame after the press. Recheck by deleting the rule's
`content-visibility: visible` and running that arm: once it passes in Firefox, the
rule can go.

### A root's touch-action in Firefox

Draw mode states `touch-action: pinch-zoom` on `html` and Capture area
`touch-action: none` (`browser/runtime/chrome.css`), so one finger draws or drags
out an area while two still pan and zoom. On 2026-11-15, on macOS 26.5.1, Playwright
1.65.0's Firefox 159.0 (build 1572) updated every box of the page each time the
root's touch-action changed. On #4781's shape, thirty text documents of 50,000 lines
in side tabs (1.51 million elements), toggling Draw mode's attribute on `html`
alone, with a layout read after each toggle, took 24 ms, and 73 to 94 ms the first
time; the Gecko profiler put the time in `RestyleManager::ProcessRestyledFrames`,
with one element styled. On a page of 900,000 plain rows it took 8 to 12 ms, against
under 1 ms for an attribute no rule reads. Playwright's Chromium 158.0.8127.18
restyles every element it draws when the root's touch-action changes, 691 elements on
a page of 600 paragraphs, though not what `content-visibility` skips, so on #4781's
shape a whole Draw mode toggle took it 30 to 65 ms; the restyle count in
`test_a_page_mode_restyles_only_what_the_pointer_is_over`
(`tests/browser/test_chrome_contracts.py`) holds the root's touch-action through the
page for that reason.

Leaf keeps the rule on the root whenever either mode stands. Stating it only under
`(any-pointer: coarse)` removed the cost on a computer without a touchscreen, but
Firefox on the Steam Deck reports no touchscreen while it receives touch events, so
`any-pointer: coarse` doesn't match there
([Mozilla bug 1870900](https://bugzilla.mozilla.org/show_bug.cgi?id=1870900)), and
one finger would pan the page rather than draw. Recheck with Playwright's Firefox on
a page of 900,000 `div` rows and the rule `html[data-x] { touch-action: pinch-zoom; }`:
toggle `data-x` on `html` and read `document.body.getBoundingClientRect()` after each
toggle. The gap stands while a toggle takes several times as long as one of an
attribute no rule reads.

### Native focus and scrolling inside samples

An opaque sample's sandbox isolates DOM and storage, but authored JavaScript's
native focus and reveal calls can still move focus or scroll its containing
page. Leaf contains its own placements through `browser/runtime/dom/focus.ts`,
`dom/layer-stack.ts`, `readings/landing-scroll.ts` and `annotations/editor-view.ts`; this is a
cooperative runtime contract, not a security boundary for authored scripts.
Chrome 155 and Chromium 153.0.8010.12 allowed autonomous child focus transfers
on 2026-10-09. On 2026-10-10, typing into an already focused offscreen native
editor also revealed its frame without a JavaScript reveal call.
Reproduce by focusing the parent, then invoking native focus or reveal from a
child message handler; separately type into an offscreen focused child editor.

### Percentage scroll margins in Chromium

What Leaf calls near the window (`browser/runtime/dom/geometry.ts`, `nearObserver`), which
decides where anchored controls stand in layout and when a live sample's page starts
(`whenNear`), is an IntersectionObserver with `rootMargin: "100%"` and a
`scrollMargin` in pixels. A percentage there misreads in Chromium: on 2026-11-11, on a
Leaf column page with a sample frame about 3,800px down a 900px window, HeadlessChrome
158.0.8127.18 (Playwright 1.65.0) read the frame as intersecting under
`rootMargin: "100% 0px"` with `scrollMargin: "100% 0px"`, though under either alone it
did not and the reported root ended at 1,800px. With `scrollMargin: "600px"` it read the
frame correctly. Playwright Firefox 159.0 read every form correctly but grew the window
by the scroll margin as well as the root margin, so the window reaches 1,500px further
there than in Chromium. Plain test pages, even with the body as an inline-size
container, read the percentage correctly in both. Recheck by observing `#far iframe`
with each option in `uv run leaf-dev probe` of a page that places `<lf-sample id="far">`
under a 400vh spacer, in both engines.

### A selection written during focus in WebKit

Playwright WebKit 26.6 revealed an editor's selection written inside its
`focus` event, before the platform finished its focus steps, although the focus
call prevented scrolling, and the reveal crossed a sample's frame: on
2026-10-25 the containing page scrolled 1,386px to a sample's editor. Chromium
153 kept the page still. `LeafEditorView` in `browser/runtime/annotations/editor-view.ts`
writes the caret after native focus returns when its own `focus()` moved focus,
and inside the focus event only for arrivals that bypass it, such as Tab;
whether WebKit reveals those across a frame is unverified. Recheck
`test_sample_editor_focus_preserves_outer_scroll_and_the_caret[webkit_browser]`
in `tests/journeys/test_render_controls.py` with the focus listener writing the
selection on every arrival (`#focusing` never set).

### Selecting words inside a button in WebKit

WebKit begins no text selection inside a form control, whatever its
`user-select`: `HTMLFormControlElement::canStartSelection` is final and returns
false. On 2026-10-30, a `<button>` in a paragraph styled `user-select: text;
-webkit-user-select: text` selected nothing in Playwright WebKit 27.2, build
2370, under a drag, a double click or a triple click inside it, nor with
`appearance: none`, `display: inline` or `contents`, or an inner span of its
own; `user-select: all` selected the whole label at once. Chromium 156.0.8078.4
and Firefox 157.0, build 1555, selected part of the label, a word and the
paragraph. A drag beginning outside still extends into the button in all three.
So a control whose label is the page's own words is a span with a role
(`selectableAttributes`, `browser/runtime/lib/controls.ts`), and one with a
button's role takes Enter and Space there (`ROLE_BUTTON_OFFER`),
on a page with Leaf or without it. Recheck with that button and a double click
on one of its words, reading `getSelection().toString()`.

### Sample document admission and native navigation

`browser/runtime/host/sample.ts` admits the initial document with a credentialless
HEAD and the server's `Leaf-Document` header. The parent cannot inspect the
opaque child's destination to prove it receives that same response or distinguish
a failed reload from departure to a non-Leaf document. The native destination remains visible;
Reset is the recovery route. The current contract is
[Live samples](../skills/leaf/references/live-samples.md).

Departure fault handling in `browser/runtime/prepaint.ts` is checked in
Chromium and Firefox; Safari's ordering of navigation and request cancellation
remains unverified. A press during a slow navigation can report aborted loads
before that navigation commits. Recheck canceled departure and slow navigation
with `tests/journeys/test_render_sample_delivery.py` and
`tests/browser/startup/test_readiness.py` when changing document lifetime.

### A sample's page out of view in Chromium

Chromium renders a sample's page, whose origin is opaque, once as it loads and then
not again while its frame is off screen or in a closed disclosure; its timers keep
running. Work that waits on a rendering, such as an `lf-chart` sized by its first
layout and the widget upgrade that waits for it, waits until the frame shows. Over 5 s
on 2026-11-19, in Chromium 159.0.8154.6 (Playwright 1.65.2, headless), an opaque frame
on screen ran 300 animation frames, one 300 px below the window 1, one in a closed
`<details>` 1, and a same-origin frame off screen 300; a ResizeObserver attached after
the first second delivered nothing in either hidden opaque frame. No Chromium switch
tried lifted it, `--disable-blink-features=RenderingPipelineThrottling` among them.
Firefox renders such a frame anyway: on 2026-11-22, in Playwright's Firefox 159.0, an
opaque frame 300 px below the window ran 600 animation frames in 5 s, where Chromium
159.0.8154.6 ran none. Leaf counts what a sample's page does after loading only while
its frame shows, except that a block's page counts until it arrives or a deadline
passes, since its arrival sets the frame's height (`browser/runtime/host/sample.ts`), and
`page check --render` scrolls each frame still waiting into view, or waits for the page
of one no scroll can show (`src/leaf/source/render_probes.py`, `start_near_work`). A sample the reader saw as it started
holds the page's presentation, or the jump that showed it, only while they still see
its frame (`browser/runtime/host/sample.ts`). Recheck with
`tests/journeys/startup/test_hosting.py`,
`test_a_chart_in_a_sample_off_screen_waits_for_the_reader_and_a_check_shows_it`,
whose first assertion fails once Chromium draws the chart out of view.

### Page cache

Every Leaf server, locally and on leaf.page, sends `no-cache` for a page's
document and state (`CACHE_CONTROL`, `src/leaf/serving/http_security.py`), so a browser may keep
the page in its back/forward cache. On 2026-10-20, Chromium 153.0.8010.12 and
installed Firefox 158.0.1 restored a local `release-notes` page on Back and
applied state changes made while away. Firefox loaded a page containing samples
afresh. On 2026-11-08, Playwright's full Chromium 156.0.8078.4 restored
`heat-loss`, served by leaf.page's container server after a choice, on 5 of 5
Backs, keeping the reader's selection; with that server's former `no-store` it
reloaded the page each time (`MainResourceHasCacheControlNoStore`,
`JsNetworkRequestReceivedCacheControlNoStoreResource`). Safari remains
unverified.

Playwright disables back/forward caching in its normal test browsers: launch its
full Chromium (`channel="chromium"`) without `--disable-back-forward-cache`, and
wait for Back's commit, since a restored page fires no `load`. Its Firefox
disables the cache in the docshell, so check Firefox in an installed one.
`test_a_page_cache_round_trip_keeps_the_sample_connected` in
`tests/browser/test_render_sample_delivery.py` checks synthetic lifecycle events,
so it does not prove native cache eligibility. Recheck a real Back traversal
with caching enabled when changing the policy or sample lifetime.

### Frame margin trimming

The frame-edge rules in `browser/styles/components/rendered.css` stand in for
`margin-trim: block`. On 2026-12-11 Firefox 162 lacked it (bug 1506241). Playwright
Chromium 159.0.8154.6 and WebKit 27.2 trimmed through a wrapper or a `display: contents`
outlet and past a floated, absolute or undisplayed sibling, and left the margins of a flex
or grid box's items. Once Firefox ships it, weigh it against the rules, the edge tokens and
`--lf-holds-edge`, rechecking
`test_block_margins_follow_density_frames_and_the_column_on_one_page` and
`test_a_row_at_a_frame_edge_holds_the_trim_by_declaring_it` in
`tests/browser/test_render_check.py`.

### A pane's body sized by `stretch` in Firefox

A pane's body is a grid item and an inline-size container (elements.css). A grid
item with an `auto` inline margin is sized to fit its content, which containment
counts as empty, so a body an author centred with `margin-inline: auto` and a
`max-inline-size` drew 0px wide inside its padding. `browser/elements.css` gives a
body `inline-size: stretch`, which fills the pane before the margins share what the
`max-inline-size` leaves. On 2026-11-25 Playwright Firefox 159.0 (build 1572)
rejected `stretch` in the inline axis and took `-moz-available`; Playwright Chromium 159.0.8154.6 and WebKit 27.2 took `stretch`.
Recheck with `uv run leaf-dev probe --browser firefox` on a pane whose body has
`margin-inline: auto; max-inline-size: 30rem`; once Firefox centres it without the
prefixed value, the prefixed declaration can go.

### A moved box's place in flow in Firefox's scroll size

Firefox recomputes a block's overflow without laying it out again when a child's
outline or other painted extent changes, as a focus ring does. That recomputation
counts each child moved by a relative offset or a translate at its place in flow as
well as where it is drawn, and the page keeps the larger scroll size until the block
is laid out again. On 2026-11-03, in Playwright Firefox 157.0 (build 1555), a 1680px
block moved 480px back by `left: -480px` or `translate: -480px` from a 720px column
centred in a 1728px window left `document.documentElement.scrollWidth` at 1728 until
a paragraph beside it took an outline, and at 2184 after that, outline removed or
not; the same block placed by `margin-left: -480px` left it at 1728. Playwright
Chromium 156.0.8078.4 kept 1728 throughout. In the user's Firefox 159, closing a
thread card, which rings the paragraph it leaves the user at, left the page
scrolling 456px sideways while breakouts were placed by an offset.

So `browser/layouts.css` places an `available` block by a negative start margin, so
its place in flow is where it is drawn.

Mozilla's bugs [1801710](https://bugzilla.mozilla.org/show_bug.cgi?id=1801710) and
[1820266](https://bugzilla.mozilla.org/show_bug.cgi?id=1820266) report a relatively
positioned box's place in flow counting toward scroll size on first layout; this
case, right after layout and wrong after a restyle, is not filed. Recheck with that
fixture in Firefox: a 720px `main` centred in the window, holding a paragraph and a
`position: relative; left: -480px; width: calc(100% + 960px)` block. Give the
paragraph an outline and read the root's `scrollWidth`; once it stays at the
window's width, a breakout may move by an offset again. In Leaf,
`test_a_breakout_grows_only_from_a_holder_that_spans_the_column` and
`test_a_table_granted_room_grows_from_the_prose_start_edge` ring a paragraph beside
breakouts and fail if the page then scrolls sideways.

### A non-inheriting property taken with `inherit` in WebKit

A child or `::after` that takes a registered custom property declared
`inherits: false` with `inherit` keeps its first value in Playwright WebKit 27.2
when only that property changes on its parent; Chromium 158.0.8127.18 and
Firefox 159.0 restyle it (2026-11-12, a parent's `--len` set from 10px to 30px
left a child's and an `::after`'s `height: var(--len)` at 10px). On 2026-10-31
the same engine kept a child's copy of the column's room through a window resize:
an `available` block sized from it stayed 1392px wide at 1200 and 900px wide
windows. So the column's room (`--lf-breakout-start` and `--lf-breakout-end`,
`browser/layouts.css`) inherits, and a box outside the
column's flow sets the breakout room back to zero. Recheck with a page holding
that pair of
rules in `leaf-dev probe --browser webkit`, then with
`test_a_breakout_grows_only_from_a_holder_that_spans_the_column` in
`tests/browser/test_render_pages.py` under `webkit_browser` after making the
column's properties non-inheriting and passing them down with `inherit`.

### State-preserving content reordering

`browser/runtime/dom/dom-move.ts` uses `moveBefore` for retained nodes within one
composed root. In engines without it, ordinary insertion restores focus and
caret but still blurs the descendant and reloads an iframe. Playwright WebKit
26.6 lacked the API on 2026-10-10, and WebKit 27.2 (build 2388) still lacked it on
2026-11-20. That day Playwright Firefox 159.0 (build 1572) had it: a focused input
moved with its iframe to another parent kept focus, its caret and the frame's
document, as in Chromium 159.0.8154.6 (build 1255). Recheck native state
preservation before removing the fallback;
`test_retained_moves_keep_native_editor_and_frame_state` in
`tests/browser/controls/test_focus.py` exercises native and forced-fallback paths
in Chromium. API presence alone does not prove preservation.

Chromium 153.0.8010.12 also left a focused node unmatched by its own
`:focus-within` after moves through a hidden parent on 2026-10-12. Leaf's focus
marks follow rendered ancestry; selectors for the focused editor use `:focus`.
Recheck with a focused input moved into a hidden parent and back out.

Chromium 158.0.8127.18 kept `:hover` on a node moved while the pointer was over
it, and on the ancestors it left, on 2026-11-14; Firefox 159.0 (Playwright build 1572) left it on neither. A node Leaf moves by hand from under the pointer
(`browser/runtime/dom/dom-move.ts`) so matches `:hover` until the pointer crosses it
again, which `leaf-dev probe` and `stills` read as a hover that never reaches the
element under the pointer (`catch_up_hover`). Reproduce with a node moved by
`moveBefore` from under the pointer, then the pointer moved to an empty part of the
page.

### Clearing a shadow host unloads its frames in WebKit

In Playwright WebKit 26.6 on 2026-10-24, `replaceChildren()` on an element
with a shadow root unloaded every iframe in that shadow tree, leaving it
connected with a null `contentWindow`, even when the host had no children to
remove; `textContent = ""` did the same when it had some. Removing each child
with `remove()` kept the frames, as Chromium 153.0.8010.12 and Firefox 155.0
did for all three. `shadowStage` (`browser/runtime/shadow-stage.ts`) removes a host's
light children child by child, the one place a widget clears its host, since a thread
outlet in a stage can hold a frame. Recheck with `test_a_diff_revision_leaves_a_line_thread_where_it_stands`
in `tests/browser/widgets/test_diffs.py`.

### Capture area rendering

`browser/runtime/host/page-image.ts` reconstructs the DOM with SnapDOM.
Accepted differences include text wrapping, native form controls and a live
sample editor's missing placeholder text. Other cross-origin frames keep
placeholders. SnapDOM's reported missing images produce an attachment notice,
but omissions of CSS backgrounds and fonts can go unreported. These resource limits were
observed or found in source review on 2026-10-09; a capture is not guaranteed to
contain every resource visible on screen.

When updating SnapDOM, compare the same crop with a native screenshot in each
installed engine. The anchored capture and live-sample journeys in
`tests/journeys/test_render_threads.py` cover Leaf's integration;
`build/vendor.mjs` owns the current vendor adaptations.

### Naming a shadow-tree box from the document

`browser/runtime/dom/css-anchors.ts` names boxes through document `::part()` rules.
Boxes deeper than the first shadow tree anchor through their host: Playwright
Firefox 155 failed to anchor through re-exported `exportparts` on 2026-10-14.
WebKit 26.6 failed to resolve a typed `attr()` anchor name inside `::part()`, so
the runtime writes one rule per name.
Recheck a fixed anchored box against a part-named child after scrolling its
shadow scroller, then repeat one host deeper through `exportparts` and with a
name read through `attr()` before lifting those limits.

### Keyboard modality after a click in Firefox

A thread card opened by a click keeps no ring in Firefox however the user then
types, so nothing marks the card the thread keys act on. Playwright Chromium
156.0.8078.4 matched `:focus-visible` on the clicked thread at the next key, Shift
included; Playwright Firefox 157.0 never did, on 2026-11-02. `dom/focus.ts`
(`visibleFocus`) follows the browser's answer, and the open card is the only thread
keys reach; a key pressed after scrolling it away lets go of it
(`panel/page-keys/controller.ts`).
Recheck with a probe on
`review-a-plan`: click the first margin marker, press Shift, and read whether the
card's `.lf-page-thread` matches `:focus-visible`.

### A keyboard caret in Safari

Safari has no caret browsing, so a keyboard user there can't put the caret on words
that take no focus, and the keyboard can't select words to comment on (`browser.caret` in `panel/page-keys/page.ts`).
Safari's Tab, as Playwright WebKit runs it, stops only at text fields and elements with
their own `tabindex`, so Leaf's own keys move a keyboard user there: walks, Go-to and
arrows in the panel's lists.

These reach an age's clock time without a caret, the same in every engine:

- An age an author wrote in the page takes a Go-to hint, which lands on it and shows
  its time (`go-to-sequence.ts`, `pageAges`). An age a widget wrote takes none, so
  three in the examples have no keyboard route in Safari: the command hub's atlas
  tree and each of its workers' "Last heard", and the PR walkthrough's brief.
- An activity row's target says its row's time in its tooltip. Safari's Tab reaches the
  target only with Option+Tab or "Press Tab to highlight each item", and Go-to presses it
  rather than landing on it.

A message has no keyboard route to its time in Safari, and neither does a row of
Threads or of an On list reached by arrows, or a plan step's running time.

On 2026-11-24, in Playwright WebKit 27.2 (build 2388), F7, ArrowRight and
Shift+ArrowRight each left a collapsed caret where a script had put it in a
paragraph's words, while arrows walked it into an age's words in Playwright Chromium
159.0.8154.6 (build 1255) with `--enable-caret-browsing` and Firefox 159.0 (build 1572) with `accessibility.browsewithcaret`. Recheck in WebKit: collapse the selection
in a paragraph's text, press F7 and then ArrowRight, and read whether
`getSelection().focusOffset` moved.

### A control's own arrows after focus leaves it in Chromium and WebKit

A key pressed at a control the user has scrolled away from lets go of it first
(`panel/page-keys/controller.ts`), and Chromium and WebKit still apply a radio's, slider's
or select's own arrows at the control the key was aimed at: a radio's ArrowDown
checked the next radio and scrolled the page back to it, a slider's ArrowRight
stepped its value, and a closed select's ArrowDown kept focus and scrolled the page
back to it. Playwright Chromium 156.0.8078.4 did each of these, and Playwright
Firefox 157.0 did none, scrolling the page by the arrow from where focus had gone,
on 2026-11-04. On 2026-11-20, on a plain page whose capturing `keydown` listener
blurs the focused element, Playwright Chromium 159.0.8154.6 (build 1255) and WebKit
27.2 (build 2388) each checked the next radio and left focus on it, stepped the
slider, and left focus on the select, while Firefox 159.0 (build 1572) did none of
these; that page didn't scroll the controls away first. The controller withholds
those arrows in every engine (dom/focus-targets.ts, `controlNavigationKeys`), so the arrow that
lets go scrolls nothing. Recheck on a plain page holding two radios of one name, the
first checked and focused, whose capturing `keydown` listener on the document blurs
the focused element: the gap is closed in an engine when ArrowDown leaves the first
radio checked there.

### A stuck sticky box bounces with the page

Firefox on macOS bounces a root-sticky box with trackpad overscroll (2026-10-20,
2026-11-26). The contents map stands fixed (`packages/default/styles/toc.css`) and
holds still; Layout's sticky boxes (`browser/layouts.css`) still bounce. Recheck with
a native trackpad fling at the document's top and end; headless Playwright supplies
no overscroll.

### An anchor inside an SVG foreignObject in Chromium

A fixed box anchored to an HTML element inside an SVG `<foreignObject>` takes
its `anchor()` fallback, so a key chip, aim, mark or margin row there stood at
-9999px, off the window. Playwright Chromium 158.0.8127.18 (build 1254) did so
on 2026-11-12; Firefox 159.0 (build 1572) and WebKit 27.2 (build 2388) placed
the box on the element, and all three placed it on the drawing's `<svg>`.
`anchorElement` in `browser/runtime/dom/css-anchors.ts` anchors such an element
through the drawing in every engine, as it does the drawing's own shapes, with
the box's insets measured from the drawing. A scroller inside the drawing's HTML
doesn't move the drawing, so a mark or anchored comment box against a target in it stays
where it was placed as that scroller scrolls, until it is placed again;
accepted, since no shipped page scrolls inside a drawing. Recheck with
`test_a_chip_stands_beside_a_link_in_an_svg_drawing_s_html` with the
`foreignObject` step removed from `anchorElement`, or a fixed box whose `left`
is `anchor(--a left, -9999px)` against a button in a `foreignObject`.

### An anchor's transforms in Firefox

Playwright Firefox 157 (build 1555) resolved `anchor()` and `anchor-size()`
against the box layout gave the anchor, leaving out every transform on it and
its ancestors (translate, scale, rotate, nested), on 2026-11-01; it kept CSS
zoom. Release Firefox 159 still drops transforms, as checked the same day.
Chromium 156 (build 1248) and WebKit 27.2 (build 2370) read the transformed
bounding box. Mozilla [enabled transform support for Firefox 164](https://bugzilla.mozilla.org/show_bug.cgi?id=2059841).

`anchorBox` in `browser/runtime/dom/css-anchors.ts` measures that laid-out box from
offsets wherever `anchorDropsTransforms()` finds the engine drops transforms, so
pins, rows, key chips, the design label, floating cards and previews stand on a
widened table (translated) and on a reveal.js slide (translated and scaled), and the
block controls (`readInsets` in `browser/runtime/records/block-controls.ts`) add the
size difference to their far edges. Engines that keep transforms skip this walk.
Offsets are whole pixels, so a mark can stand up to a pixel off.

The correction runs when Leaf places the box. In Playwright Firefox 162 (build 1586) on 2026-12-19, a stylesheet moved a paragraph 30px to the right. Its
Design mode legend box stayed behind until the page sent `lf-layout`. Setting the
transform on the paragraph's style instead let the legend's mutation observer
place it again. An unannounced transform can leave pins and chips behind too.
Accepted until the browser catches up. Recheck by removing the Firefox layout
signal in `test_each_legend_box_stays_on_what_it_names_without_a_pass`.

A scroll inside a scaled box is a separate gap. Firefox 157 and WebKit 27.2
carry an anchored box by the scroll's layout pixels, not the smaller or larger
distance the words move on screen; Chromium 156 follows the words. Scrolling 60px
in a box scaled to 0.6 left a row 24px off its words in both, until something
else ran a margin pass. Mozilla [fixed scroll compensation for Firefox 163](https://bugzilla.mozilla.org/show_bug.cgi?id=2055371).
A CSS zoom drifts no anchor in any of the three. The margin
now runs a pass at a box's `scrollend` where a row's carrier stands in the box
and the box's on-screen width differs from its zoomed layout width
(`scrollMisplacesAnchors`), so rows stand on their words a frame after it
ends, drifting during the scroll itself in Firefox and WebKit. WebKit 27.2's Linux build (Playwright build
2370, which CI runs) has no `currentCSSZoom`, unlike its macOS build of the same
number, so there a zoomed box also gets the pass, which moves no row. Inside a rotated box, a mark anchored to an
SVG drawing or to a scroller's first words stands off by the rotation, since
its place is mapped through the nearest HTML box's bounding rectangle.

`test_marks_stand_on_a_widened_table_in_every_engine` and
`test_marks_stand_on_a_scaled_slide_in_every_engine` fail in Firefox without
the correction, and the second fails in Firefox and WebKit without the
`scrollend` pass. Once release Firefox follows transforms, delete the offset walk and
the `--lf-block-control-dw`/`dh` pair. Delete the `scrollend` pass once release
Firefox and WebKit both keep a row on its words through a scroll inside a scaled
box. The test passes whatever the engines do while the pass is in place, so
recheck with the `scrollend` listener removed, which left the row 24.1px off in
Firefox 157 and 24.0px off in WebKit 27.2, or by reading the row in the frame
after the scroll, before `scrollend`.

### A `left`-inset anchored control after a resize in Firefox

`.lf-heading-link` in `browser/styles/components/integration.css` carries its
place in its `right` inset because Playwright Firefox 155, on 2026-10-25, left
a `left`-inset link where its heading had stood before the window widened, as
commit 00e03385c records without a reproduction. The same day, a `left` form of
the current arithmetic followed its heading in Firefox 155 when
`leaf-dev probe --browser firefox` narrowed `release-notes`, `review-a-plan`,
`live-progress` and a one-heading page to 440px and widened them to 1200px, so
the gap is unconfirmed. The `right` form costs nothing else. Recheck by
swapping in the `left` form and comparing the link's box after that resize with
a fresh page's at the same width across the corpus; if none differ, drop this
entry and the reason in the stylesheet.

### A keyboard scroll's `scrollend` on every frame in WebKit

On 2026-11-03, Playwright WebKit 27.2 (build 2370) sent a `scrollend` on each
frame of a PageDown's or Space's animation, 12 for one PageDown, where Chromium
156 and Firefox 157 send one as the scroll lands. So in WebKit one keypress makes
a scroll sequence per frame (`dom/arrivals.ts`, `watchScrollEnds`), and each reader
of a scroll's end runs on every frame of it. A Leaf step pressed during such a
scroll waits for it to end (`dom/scrolling.ts`, `afterBrowserScroll`), which in
WebKit is the first frame's end, so the step moves from where that frame left
the page and the rest of the browser's move is lost, or the step is: Space and
then `d` 40 ms later ended at 651 px, and PageDown and then `d` at 720, PageDown
alone, where Chromium and Firefox end at 1246 and 1254, the landing plus the
step. Waiting a rendering update past each end did not help, since WebKit's
main thread hears its keyboard scroll's frames up to 110 ms apart. To recheck,
count `scrollend` events on the document across one PageDown in WebKit; one
means the gap has closed.

### Native reveal bounded to its scroller

`scrollIntoView(node, {within})` in `browser/runtime/readings/landing-scroll.ts` reveals
an item without moving the containing page. On 2026-10-14, Playwright Firefox
155's native `scrollIntoView({container: "nearest"})` also moved an outer
scroller when a horizontal strip's edge extended just beyond its band.
Recheck a partly clipped strip's inner and outer scroll offsets before
replacing Leaf's bounded walk with native reveal.

### PageDown's own step after a keydown handler scrolls, in Chromium on a slow host

Chromium sometimes drops its page step for an unprevented PageDown whose keydown
handler has just scrolled the page with instant writes. The page then stays where
the handler left it, where the step should carry it a page further. This needs a
starved host. On GitHub's macOS runner (`leaf-dev suite flake`, Playwright Chrome
for Testing 159.0.8154.6, build 1255, 2026-11-29), a bare page with no Leaf code
dropped the step in 3 of 432 copies:

- the page glides the window toward a goal by instant writes in frame callbacks,
  under `held_frames`;
- `t` first moves focus with `preventScroll`, either to a `tabindex=-1` div in flow
  or to one inside a `position: fixed` carrier anchored to a paragraph;
- PageDown, pressed two frames into the glide, cancels the glide, makes three
  instant write-and-restore pairs and writes the goal.

The variants that moved no focus passed all 594 copies. That includes the same
handler and an `overflow-anchor: none` animation cancelled in it, as Leaf's
`holdBox` does. PageDown with no glide passed too. On Linux the bare page passed every copy, and
Leaf's cases passed 48 of 48 even under `--cpu-throttle 8`.

In Leaf, PageDown pressed while a walk glides, `t` to a thread card or `m` to a
question, lands the glide (dom/scrolling.ts, `landForKey`) and leaves the key to
the browser. On that runner
Chromium dropped the step in 3 to 10 of 108 such presses in each dispatch. The
user's press is then ignored, and a second press steps as usual. Left as it is: the
press must fall inside the glide's 140ms on a starved machine. A correction would
mean Leaf stepping the page itself, and a script can't read the native step's
distance (dom/scrolling.ts header). The glide matrix in
`tests/journeys/navigation/test_reading_place.py` reports a walk-then-PageDown case
(`t` or `m`) in Chromium as an expected failure only once its other assertions pass,
Leaf left the press unprevented, and the press left the page where the walk landed,
while the press after the landing stepped down past it. The bare page is
`test_bare_pagedown_steps_after_a_handler_scrolls` in
`tests/journeys/navigation/test_probe_bare_pagedown.py`, kept out of main at commit
`85941db3b5a2b848d83266fad570a05d1f35bd7a` on the branch
`flake/issue-6744-bare-pagedown`. To recheck, put that file on a branch of main and
dispatch `ci` there with `flake` naming its `focus-flow-probe` and
`focus-anchored-probe` cases beside Leaf's `[browser-t-PageDown-*]` and
`[browser-m-PageDown-*]` cases. A few hundred copies of the bare page that all pass,
beside Leaf's cases passing with none reported as `xfailed`, mean the gap has closed
and the expected failure can go.

### A reveal of an anchored fixed box before the next frame in Chromium

A `position: fixed` box anchored to page content takes a scroll at the next
frame: read after a script scrolls the page 200px, it stands where it stood
until a frame passes, in Playwright Chromium 158.0.8127.18 (build 1254) and
Firefox 159 alike on 2026-11-15, as the anchor positioning spec's scroll
snapshot allows. Chromium and WebKit reveal a caret in such a box by scrolling
the page, which carries the box, and Chromium reveals the box itself the same
way (`scrollIntoView`, focus), so in Chromium a reveal made before the next
frame scrolls for where the box stood. Playwright Chromium 156.0.8078.4 (build
1248), on 2026-11-05, scrolled the page again for each such reveal, as if the
first had not moved the box. Give
a 4000px body an absolutely positioned anchor at `top: 2000px`, a 20px fixed
box at `top: anchor(top)` through `position-anchor`, and the root
`scroll-padding-bottom: 100px`; scroll the anchor 830px down an 860px window
and call `scrollIntoView({block: "nearest"})` on the box. One call scrolled
90px, two 180px and three 270px. Typing four keys back to back into such a
box's contenteditable at the window's foot scrolled 240px where one key
scrolled 60px. Playwright WebKit 27.2 (build 2370) scrolled 0px for the calls
and 60px for the keys, however many; Playwright Firefox 157 (build 1555)
reveals no fixed box through the page.

In Leaf the root drops its scroll padding while the user writes in a floating
box (`base.css`, `data-lf-floating-editor`), so only a caret outside the window
is revealed, and each key that lands in the same frame adds another reveal's
scroll; #5417 accepted that overshoot. Tab pressed in the frame `t` sets off
in lands the walk's glide first (dom/scrolling.ts, `landForKey`), and Chromium then
reveals the thread card's next control where the card stood before the landing,
scrolling the page on past where the walk leaves it; the glide matrix in
`tests/journeys/navigation/test_reading_place.py` holds that case as known.
Leaf's own readers ask where the glides land instead of reading an anchored box
after a landing (readings/scroll-containers.ts, `seenAhead`), and a reading of the whole
scene, as a hint map's, waits until the rendering update after the runtime's own scroll
write (dom/arrivals.ts, `scrollDrawn`). Recheck the three calls in
Chromium; a 90px scroll means the gap has closed, and the matrix's known case
then passes.

### A fixed box's new default anchor before the next frame in Chromium

A `position: fixed` box whose `position-anchor` changes from one anchor to
another, under a scrolled page, reads off by that scroll until the next
rendering update, though Chromium paints it where the new anchor puts it.
Give a 4000px body two absolutely positioned anchors at `top: 1000px` and
`top: 1100px`, a fixed box at `top: anchor(top)` naming the first, scroll the
page 231px, and name the second in an animation frame callback: the box reads
at 638 in that callback and at 869 in the next frame's, and Chromium's
layout-shift entry records it moving from 769 straight to 869. That was
Playwright Chromium 159.0.8154.6 (build 1255) on 2026-11-21. Playwright Firefox
159.0 (build 1572) reads 869 at once, and both read right at once where the box
takes an anchor from none, drops one, or changes only its insets.

In Leaf it reaches a floating surface whose placement moves it from one
anchor's plane to another's (floating.ts), such as a thread card that an answer
grows against a pane's foot. floating.ts reads where an answer stands the box
from the answer (`clientBox`), not off the box. `tests/shift_watch.js` reads the
box in an animation frame callback, where the offset shows. A CDP screencast of
such a card showed no frame at the offset spot, so with no user-visible effect
Leaf leaves the gap. Recheck with the reproduction above; 869 in the switching
callback means the gap has closed.

### `calc()` in `overflow-clip-margin` in Chromium

Playwright Chromium 153.0.8010.12 rejected `overflow-clip-margin: calc(2px + 5px)`
on 2026-10-26, leaving the computed margin `0px`, while Playwright Firefox accepted
it. A text field's clip margin (`annotations/composing/text-field.ts`, `.lf-field`)
therefore uses a plain `2px` length rather than a `calc(...)` expression. Recheck by
setting the calc value on an element and reading
`getComputedStyle(element).overflowClipMargin`; once it reads `7px`, `calc()` can be
used in `overflow-clip-margin`.

### Fixed layers missing from Firefox screencast frames

Playwright Firefox 155 screencasts intermittently omitted fixed layers on
2026-10-22, including a stationary marker outside Leaf's chrome. Native
screenshots sampled during the same journeys retained those layers; whether
the omission occurs in native-window paint remains unresolved.
The probe journey in `dev/leaf_dev/panel_paint.py` reports missing mark and
focus-outline paint in Chromium's sampled frames; the functional test checks
their settled paint.
Firefox recordings remain diagnostic
evidence and cannot establish all-frame visibility. Recheck the same
fold/unfold journey with a stationary fixed marker, native screenshots and a
native-window recording when available; filtering missing frames would conceal
the unresolved gap.

### A subgrid scroller's `auto` scrollbar

Chromium (156 on macOS, 153 on Linux) and Firefox 155 on Linux lay a subgrid's
items on its parent's tracks without the room an `overflow: auto` scrollbar takes,
against css-grid-2's rule that the subgrid's scrollbar gutter is extra margin on
its edge items. Where the bar takes room (Linux, Windows, macOS with a mouse), a
margin card's transcript, then a subgrid, ran its words under the bar. On
2026-10-30 Linux Chromium's 10px bar left the transcript 10px of sideways travel;
Firefox's 6px bar fit within the transcript's 6px of room, so its words reached the
bar without scrolling sideways. Both engines count the bar of `overflow: scroll`
and a `scrollbar-gutter: stable` gutter. No scroller in Leaf is a subgrid: the
transcript lays out its own track (`annotation-chrome.css`), so its bar takes room
in both. WebKit is unrecorded,
since Playwright's WebKit draws only overlay scrollbars on macOS and Linux. No
Chromium or Firefox bug tracks the `auto` case (searched 2026-10-30), and Leaf
has left it unreported, so only a recheck shows when a browser fixes it.

Recheck with a two-column grid holding an 80px-tall `grid-template-columns:
subgrid` child with `overflow-y: auto` and tall content, comparing its
`scrollWidth` with its `clientWidth` where bars take room: in the Playwright Linux
image (`mcr.microsoft.com/playwright/python`, arm64 on this Mac), Chromium
launched without `--hide-scrollbars`, and Firefox launched headed under
`xvfb-run` with `GTK_OVERLAY_SCROLLING=0` and
`widget.gtk.overlay-scrollbars.enabled` false (headless Firefox draws overlay
bars). Once they match in both, a scroller may be a subgrid.
`test_a_card_that_scrolls_gives_its_scrollbar_room` in
`tests/browser/margin/test_card_reply.py` covers the card in Chromium.

### A grid scroller's end padding beside a sticky item in Firefox

Firefox leaves a grid scroll container's block-end padding, and its last item's
end margin, out of its scroll range whenever one of its items is `position:
sticky`. A block or flex scroller, or a sticky box inside a grid item, keeps the
padding. In the user's Firefox on 2026-11-24 a margin card's transcript, then such
a grid with New reply sticking in it, lost the bottom side of a focus ring a
rewrite of its last turn draws in the room the transcript keeps below its turns as
padding. In Playwright Firefox 159.0 (build 1572), a 100px grid scroller with
8px of end padding holding a 150px item reports a `scrollHeight` of 158, and
170 with a 20px sticky item added; Chromium 159.0.8154.6 (build 1255) and WebKit
27.2 (build 2388) report 178. A playground's controls pane is such a grid too,
and loses its 16px of end padding the same way when a sticky widget, such as
`lf-dial`, stands directly in it, which no page does yet. No Mozilla bug found
matches (searched 2026-11-24), and Leaf has left it unreported.

The transcript is a block scroller (`annotation-chrome.css`), so every engine
keeps its padding. Recheck with that fixture: once Firefox reports 178, a
scroller holding a sticky item may be a grid.
`test_a_rewrite_at_the_foot_of_a_card_that_scrolls_keeps_its_whole_ring` in
`tests/browser/threads/test_rewrites.py` fails in Firefox while the transcript is
such a grid.

### A landing in a skipped `content-visibility: auto` box in Firefox and WebKit

Firefox 157 (Playwright's build, macOS) leaves a `content-visibility: auto` box skipped
after script scrolls to an element inside it until the box itself intersects the view
at a rendering update; it doesn't activate the box for the scroll, and the box keeps
its estimated size meanwhile. Geometry read from inside the skipped box is the drawn
layout's, so where the estimate was off, a landing computed from it showed another
stretch. On 2026-11-02, before a long text document's runs were sized to their lines,
`t` to line 11,000 of a 1 MB wrapped text reported the line 214 px into its listing,
while `elementFromPoint` there found line 11,041, the box showed line 11,035 onwards
with no comment mark, and the run was still skipped 1.5 s later. Setting the run
`content-visibility: visible` drew line 11,000 where it was reported. So travel draws
the box it lands in for the jump and releases it two frames later (`features/anchor-travel.ts`,
`drawForLanding`), and the hit-test finds the line because its run is drawn. Runs are
sized to the lines their rows fill (`lf-text-document.ts`, `RunView`), but long
tokens, which Firefox also breaks after a slash, fill more lines than that: with the
run left skipped, a jump past them stopped 104 px short and a second scroll followed.
`test_a_long_text_document_draws_the_lines_in_view_and_keeps_the_rest_whole` covers it
in both engines.

A row at the head of its run moves even with the run drawn, in Firefox and WebKit. On
2026-11-20 a plain page held 200 runs of 20 wrapped rows, each run
`content-visibility: auto; contain-intrinsic-size: auto 400px`, never drawn and
several times taller drawn than that estimate, in a 400 by 600 px window. An instant
scroll write put a row 150 px below the window's top, so the run above it stood
partly in view, and the row's top was read over the next five frames. Playwright
Chromium 159.0.8154.6 (build 1255) held every row at 150 px. In Firefox 159.0
(build 1572) a row inside its run moved 2,000 px up at the second frame, and held
with its run drawn for the jump, as `drawForLanding` draws it; the run's first row moved
2,000 px down at the second frame either way. In WebKit 27.2 (build 2388) rows
inside the run held without drawing, and the run's first row moved 1,400 px down at
the first frame either way. A `scrollIntoView` to the window's top landed every row
in all three engines. Whether a text document's landings, with its runs sized to
their lines, meet the head-row case was not assessed. To recheck, drop
`drawForLanding` and travel past long tokens in Firefox, and run that page in
Firefox and WebKit: the first gap stands while a row inside an undrawn run moves, and
the second while the run's first row moves with its run drawn.

### A skipped `content-visibility: auto` box keeps its drawn height

Chromium 156, Firefox 157 and WebKit (Playwright's builds, macOS) keep the height a
`content-visibility: auto` box was drawn at for as long as it is skipped, whatever its
`contain-intrinsic-size` says: written without `auto`, or never given `auto`, the box
still stood at its drawn height frames later. They drop it only when the box's style
resolves with neither `auto` nor `content-visibility: auto`, which a `getComputedStyle`
read does within the same task. css-sizing-4 ("Last Remembered Size") keeps a
remembered size only while `contain-intrinsic-size` has `auto`, and removes it at
ResizeObserver timing once `auto` is gone; no engine does either. On 2026-11-02 a long
text document narrowed from 718 to 460 px after its last runs were drawn left End
240 px short in Chromium, 1,700 px in Firefox and 1,834 px in WebKit. So when a run's
size changes, `lf-text-document.ts` (`forget`) resolves each drawn, skipped run's
style once as `hidden` without `auto`, then takes both back in the same task, and End
and a drag to the bottom land in all three. The forgetting rests on that uniform but
unspecified behaviour: should an engine keep the height through that resolution, or
drop it only as specified, the drag after the narrowing in
`test_a_long_text_document_draws_the_lines_in_view_and_keeps_the_rest_whole` stops
short. To recheck, draw a `content-visibility: auto` box with
`contain-intrinsic-size: auto 100px`, scroll it out of view, write
`contain-intrinsic-size: 300px` and read its height a few frames later: 300 px is the
specified behaviour.

### A row moved to the head of a skipped run in Chromium

Playwright Chromium 158.0.8127.18 (build 1254) builds no `::before` box for a row that
`moveBefore` moves to the head of a `content-visibility: auto` box it is skipping, so
where the head row resets a counter for the rows after it, as a text document's first
row in each run does (`text-document.css`), that row draws no line number and the
rows after it count from 1, also once the box comes into view. The same move made with
`insertBefore` or `prepend`, or while the box is drawn, numbers right. On 2026-11-15
#5916's reproduction (three such boxes of 40 rows, each drawn once and scrolled back
out of view, then each box's last row moved to the head of the next with `moveBefore`)
drew no number on the moved row in the third box and numbered the rows after it from
1; with `insertBefore`, every row read its line. A text document moves no row: each
row stays in its run (`lf-text-document.ts`, `relist`), and Effect UI moves a keyed
row only where a list reorders it, which a text's rows never are. Recheck by running
that reproduction before a text document moves rows.

### A style read lays out a size container's contents

Playwright Chromium 158.0.8127.18 (build 1254) answers `getComputedStyle` for an
element whose style is out of date inside a size container by laying out everything out
of date in that container, once a size query is evaluated against the container,
whether it matches or not; a style query doesn't do it. Playwright Firefox 159 does it
for the size container alone. Under a page Layout, `body` is the `lf-shell` inline-size
container, and `@container lf-shell (width >= 44rem)` queries it (`layouts.css`), so on
such a page a script's style read inside
`body` pays for layout too, inside a `hidden="until-found"` fold as well, which the
read unlocks. On 2026-11-16, 20,000 `div` rows in such a fold, shown again
after `display: none`, took 20 ms of style and 46 ms of the layout the read forced in
Chromium (a trace's `UpdateLayoutTree` and `Layout`), and 6.5 ms for the whole read
with no Leaf sheets. Page search's first read inside a fold pays it for the
whole fold (`readings/passage-search.ts`, `searchableWords`). Leaf leaves it for now, since the
container gives a narrow column and a widget's `100cqi` the shell's width. Rewriting
its `lf-shell` size queries would cost less than giving up the container and may
lift it in Chromium, though not in Firefox; it is untested on a Leaf page, where the
`cqi` lengths read the same container. Recheck on a plain page of 20,000 `div` rows
under `body { container-type: inline-size }`, timing `getComputedStyle(lastRow).color`
after toggling the rows' parent's `display`: in Chromium, 46 to 47 ms with
`@container (max-width: 1px) { div { color: red } }`, which matches nothing, and 7.5 ms with
`@container style(--x: 1) { div { color: red } }` in its place; in Firefox, 33 to 35
ms with either rule or none, against 6 ms without the container.

### Styling content Firefox skips

Firefox 157 (Playwright build 1555, macOS) styles every element inside a box whose
content it skips, a `content-visibility: auto` run out of view and a
`hidden="until-found"` fold included, on each restyle that reaches it. Chromium 156
leaves skipped content unstyled until it is drawn. So in Firefox a restyle that
reaches a long text document's listing styles every row and its line number. On
2026-11-04 the Firefox Profiler's `Styles` marker counted 194,514 elements when the
runtime's scroll mark changed three inherited values on a listing of 97,000 rows (250
to 330 ms; 25 to 45 in Chromium), and 2.1 million when a page of 30 documents of
50,000 lines presented (2.6 s).

Leaf keeps its own writes off the rows while a page loads: a listing states its slot
restart from the first paint (`text-document.css`), and a closed tab's document draws
after the page presents (`lf-text-document.ts`, `drawLater`). Two restyles still reach
every row in Firefox. A newly started Firefox restyles every page on each
`font-info-updated` in its first seconds, 1.4 s each on the page of 30 documents. And
Gecko answers an insertion into an element whose children a `+`, `~` or
`:nth-*(… of …)` selector has been matched against by restyling every later
sibling's subtree. Previously, unkeyed frame-edge trims in `rendered.css`,
`.lf-inspection-body :is(h2, h3) + *` (`chrome.css`), and the reading theme's
`.eyebrow + :is(h1, h2, h3)` matched broadly enough that a paragraph added at the top of
`main` restyled the whole page: 280 to 310 ms over 97,000 rows, and 24 ms with the trims
written as `:first-child` and `:last-child` and the two sibling rules taken out. The
first is Firefox's to change. The eyebrow rules (`prose-face.css`) now end at an `hgroup`
or a heading's place in it, and the inspection dialog (`chrome.css`) parts its sections
with bands and body padding instead of sibling rules. The frame-edge trims
(`rendered.css`) use `:first-child` and `:last-child`, and the one `+` among them names
its parent's tag, `lf-old` or `lf-new`: Stylo drops a rule at once for an element whose
ancestors lack a tag it names, before it matches the `+`. Written with no parent, that
`+` took an insertion at the top of a 150-section page from under 1 ms to 20 in
Playwright Firefox 159 on 2026-12-11.

To recheck, build a `pre` of 97,000 `div` rows in runs of 128 with
`content-visibility: auto`, each row numbered by a `::before` counter, let it paint,
then set an inherited custom property on the `pre` and time the next frame: 70 to 77
ms in Firefox, 17 to 19 in Chromium.

### A traversal's own scroll restoration under the Navigation API

Firefox 157 (Playwright build 1555, macOS) applies a same-document traversal after
its `navigate` event, and restores the destination entry's saved offset just after
the traversal's `popstate` even when a handler intercepted it with
`scroll: "manual"`: `nsDocShell::HandleSameDocumentNavigation` never reads the
`mSuppressNormalScrollRestorationDuringOngoingNavigation` flag `Navigation.cpp` sets.
It can also blur the focused element then. Firefox and WebKit 27.2 (build 2370) both
reveal the fragment's `hidden="until-found"` target as they apply the traversal,
firing `beforematch`, and WebKit scrolls to it; Chromium 156 does none of this. On
2026-11-02, Back to a code block in a tab the user had closed since, with a
disclosure opened above it, landed it 471 px down in Firefox, at the offset the entry
was left at, where Chromium landed it at 59. A closed tab was `hidden="until-found"`
then; it is plain `hidden` now, which neither engine reveals, and Firefox still
restores the offset. So `browser/runtime/records/history.ts` places
the page before the browser applies the traversal, reading what is hidden before the
browser reveals it. In the rendering update after the traversal's `popstate`
(`traversalApplied`), it scrolls the first block on screen back to where its
placement stood it; Firefox's blur still leaves focus on `body` after Back.
`test_back_to_a_fragment_the_page_has_hidden_since_lands_on_it` covers it in Chromium
and Firefox. To recheck, intercept a traversal with `scroll: "manual"`, scroll in the
handler, and read the offset after `popstate`; once Firefox keeps the handler's offset
and neither engine reveals or scrolls to the target, that step can go.

### Firefox drops focus as it applies a same-document traversal

Stock Firefox 160.0 (macOS) blurs the focused element, leaving focus on `body`, as it
applies a same-document traversal, in the task that fires `popstate`, though Leaf
intercepts the traversal with `focusReset: "manual"`. Leaf returns the user's place
before the browser applies the traversal (`records/history.ts`), so after Forward to a
followed link's target, focus was on `body` rather than on the target, and the next
command started from the top of the page. Observed 2026-11-22 through Marionette;
disposition: corrected, since Back and Forward are a path users take often:
`records/history.ts` puts focus back on the node the return placed it on once the traversal
has applied. To recheck, log `focusout` during Forward in stock Firefox: a
`focusout` with no script on its stack just before `popstate` is the drop.

### Highlight hit testing

`CSS.highlights.highlightsFromPoint(x, y, {shadowRoots})` (CSS Custom Highlight API)
names the highlights under a point and the ranges of each there, and Playwright's
Chromium headless shell 156.0.8078.4, Firefox 157 and WebKit 27.2 all ship it. On
2026-11-05 it answered correctly at a range's edges and inside a shadow tree passed in
`shadowRoots`, which it needs in every engine. Two things keep a thread's passage
marks from using it to say which mark the pointer is on
(`browser/runtime/annotations/comment-marks.ts`, `markHit`):

- Its cost grows with the ranges the page's highlights hold, every one of them read
  on each call. At the last of a paragraph's marks, one call took 20 µs at 32 and
  320 µs at 512 in Chromium, and 15 µs and 100 µs in Firefox. Read again on
  2026-11-06 over a mark in the middle of a page of 32 and of 512 paragraphs, one
  thread each, it took 15 µs and 235 µs in Chromium 156.0.8078.4 and 15 µs and 80 µs
  in Firefox 157, against 1 µs and 5 µs for `caretPositionFromPoint` at both sizes.
  A hover's work must not grow with the page (root `AGENTS.md`, "Responsiveness").
- Firefox and WebKit name a highlight under a box covering its words, as the chrome
  over the page is; Chromium names none there.

So `markHit` takes the caret lookup's text node and offset, reads the one or two
characters' boxes around the offset, and finds the marks covering that character in
an index of the marks' live ranges, the ones the highlight paints. After a change to
the page's words, anchor placement places again only the threads whose quotes the
page's index of quotes says the change moved (readings/quote-search.ts, `told`). The
index is built whole from the marks as they then stand, on the first hit test after
any mark moves (`markIndexAtom`), so a hover reads it as it was built and a change to
the marks costs one build, of every mark's pieces. Recheck by timing
`highlightsFromPoint` over a mark on pages of 32 and 512 marks, and at a point under a
covering box; once its cost holds still and every engine names nothing under a cover,
`markHit` can ask it instead of keeping its own index.

### Two spellings of position-visibility

Firefox gap. The CSS working group renamed `position-visibility: anchors-visible` to
`anchor-visible` ([Chrome Platform Status
5136123851571200](https://chromestatus.com/feature/5136123851571200), which plans to
remove the plural later). On 2026-11-10, `CSS.supports("position-visibility", …)`
and the computed value read:

| Engine                                                    | `anchors-visible`            | `anchor-visible` |
| --------------------------------------------------------- | ---------------------------- | ---------------- |
| Chromium headless shell 158.0.8127.18 (Playwright 1.65.0) | read, with a console warning | read             |
| Google Chrome 157.0.8103.50, installed                    | read                         | read             |
| WebKit 27.2 (Playwright build 2388)                       | read                         | read             |
| Firefox 159.0 (Playwright 1.65.0)                         | read                         | refused          |

Chromium 158 warns on the plural wherever it parses it, a second declaration after it
or a false `@supports` block included, and `page check --render` reports that warning
as a finding against the page. So Leaf names the value once, as `--lf-anchor-visible`
(`browser/styles/tokens.css`), set to the singular where `@supports` reads it, and every
`position-visibility` that hides a box with its anchor reads the property. A custom
property's value is parsed only where a declaration uses it, so Chromium never parses
the plural and Firefox never the singular. To recheck, read
`CSS.supports("position-visibility", "anchor-visible")` in Playwright's Firefox; once it
is true, spell `anchor-visible` in each declaration and drop the property.

### A top-layer box its anchor's visibility hides, in Firefox

Firefox bug 2060883, fixed for Firefox 163, due for release on 2027-01-12. On 2026-12-04,
Playwright Firefox 159.0 (build 1572) and release Firefox 161.0.1 computed
`position-visibility: anchors-visible` on an open popover anchored to a phrase, yet
still drew it, and it took presses, once the phrase scrolled out of the window. With
`position-try-fallbacks` they stood it at the window's top or bottom edge; without,
they carried it out of the window with its anchor. Firefox Nightly 164.0a1 (build
20261204215948) drew nothing there and stood the popover beside its anchor again when
the anchor came back. Chromium 159.0.8154.6 carries the popover out of the window with
its anchor, fallbacks or not. Scroll this page down 1,500 px after the popover opens:

```html
<style>
  #anchor {
    anchor-name: --a;
  }
  #tip {
    position: fixed;
    position-anchor: --a;
    inset: auto;
    position-area: block-end center;
    position-try-fallbacks: flip-block;
  }
</style>
<p style="margin: 300px 0 3000px"><span id="anchor">phrase</span></p>
<div id="tip" popover>Words</div>
<script>
  tip.showPopover();
</script>
```

`lf-gloss` hides a card the user opened while its phrase is out of view, in Firefox
before 163 (`drawsHiddenTopLayer` in `packages/default/widgets/lf-gloss.ts`), from an
IntersectionObserver of the phrase. The card changes when the observer next reports:
in a Firefox 159 scroll, it hid one frame after the phrase left and showed one frame
after the phrase returned. The observer misses a phrase that a `position: fixed`
scrolling box hides, so there the card stays drawn beside the box. A side list's drawer
declares fallbacks too, so it likely stays pinned in those releases (not checked). `test_an_open_card_leaves_the_window_with_its_phrase`
fails in Firefox 159 without the correction. Once release Firefox and Playwright's
Firefox are both 163 or later, delete `drawsHiddenTopLayer`, its observer and the
`data-lf-away` rule in `gloss.css`, and check that the test still passes.

### A stroked line's box in Chromium

Leaf stands the ⌥ aim on a drawing's part only where the part's box has area
(`placement` in `browser/runtime/readings/target-paint-geometry.ts`, from `shownBox`).
Chromium measures an SVG shape's box by its geometry alone, without its stroke, so a
part drawn as one straight stroked line, such as a bar matplotlib draws with
`ax.plot(…, lw=6)`, is 0px tall: on 2026-11-17, HeadlessChrome 158.0.8127.18
(Playwright 1.65.0) gave such a horizontal `<path>` and its `<g>` a box 0px tall, and
Playwright Firefox 159.0 one 8.5px tall. Holding ⌥ over the bar in Chromium draws no
aim, though an ⌥-click still comments on it. Bars drawn as rectangles and curves have
area and aim in both. Recorded rather than corrected, since a chart's bars are usually
rectangles. Recheck with `uv run leaf-dev probe` of a page whose inline `<svg>` holds
`<g id="bar"><path d="M0 10 L100 10" stroke="black" stroke-width="6"/></g>`, reading
`document.querySelector('#bar').getBoundingClientRect().height` in Chromium.

### Pretty line breaking in Firefox

The reading face breaks a paragraph's lines with `text-wrap-style: pretty`
(`browser/styles/components/prose-face.css`, `p`), so a paragraph doesn't end on one
word alone. Firefox doesn't accept the value and breaks greedily, as it did before,
so a paragraph there can still end on one word. On
2026-11-26 the installed Firefox 160.0.1 and Playwright Firefox 159.0 (build 1572)
both answered `CSS.supports("text-wrap-style", "pretty")` with false, and the
`review-a-plan` example at 1280×800 ended its lede on "Codex." and its close on
"harnesses."; Playwright Chromium 159.0.8154.6 and WebKit 27.2 ended neither on one
word. Left as it is: nothing breaks, and Firefox takes the value once it ships it.
Recheck with `uv run leaf-dev probe review-a-plan --browser firefox --viewport
desktop --js "CSS.supports('text-wrap-style', 'pretty')"`.

### A hanging indent in a box sized to its content in Firefox

Firefox measures how wide a block's content needs to be (its min-content and
max-content widths) from the rows its last layout drew. For each row after a soft
wrap it adds a `hanging` text-indent, and it adds them all to one line
(`nsBlockFrame::MinISize`, `TextIndentAppliesTo`). So a hung line that has wrapped,
and whose text or style then changes, as when syntax colours arrive, asks a box sized
to its content for its rows times its hang. In a file editor 414px wide, a long line
indented 30 columns held CodeMirror's content, a flex item, at 1343px, and the
editor's long lines ran off its side. A code block in a grid or flex item or a table
cell widened its column past the page.

On 2026-12-12 this page reported 300px and then 386px in the installed Firefox 162.0
and in Playwright Firefox 159.0 (build 1572), and 300px twice in Playwright Chromium
159.0.8154.6 (build 1255) and WebKit 27.2 (build 2388):

```html
<div style="display: flex; width: 300px; font: 16px monospace">
  <div style="flex: 1 1 auto">
    <div id="line" style="text-indent: 10ch hanging">
      word word word word word word word word word word word word word word word word
      word word word word
    </div>
  </div>
</div>
<script>
  const item = line.parentElement;
  console.log(item.getBoundingClientRect().width);
  line.style.paddingRight = "1px";
  console.log(item.getBoundingClientRect().width);
</script>
```

Mozilla's [1915452](https://bugzilla.mozilla.org/show_bug.cgi?id=1915452) reports the
same code miscounting a hanging indent after forced breaks; the soft-wrap case isn't
filed.

Leaf writes every hanging indent as `min(<hang>, 100%)` (`browser/runtime/marks.css`,
`[data-lf-pre-line]`). CSS Text counts a percentage indent as 0 when it measures a
line's width, and resolves it against the line's width in layout, so the hang draws
as before and adds no width in any engine. Chromium and WebKit counted one hang in
the min-content width of a code line, which wraps anywhere, and now count none, as
Firefox does when it first measures a line. So a code block in a table cell beside
prose takes a narrower column in Chromium than it did (381px rather than 465px in an
884px table), the column Firefox gives it.
`test_a_file_editor_wraps_a_long_indented_line_inside_it` holds the file editor to
this in Firefox. Recheck with the page above in Firefox; once it reports 300px twice,
a hang no longer needs the `min()`.

### Shared constructed stylesheets in shadow roots in Chromium

In Blink (`third_party/blink/renderer/core/css/resolver/scoped_style_resolver.cc:153-165`),
`ScopedStyleResolver::CollectFeaturesTo` skips `visited_shared_style_sheet_contents`
whenever `contents->HasOneClient()` is true. A constructed `CSSStyleSheet` keeps
`ClientSize() == 1` no matter how many shadow roots adopt it via `adoptedStyleSheets`,
so every dirty `Document::updateActiveStyle` re-merges the whole shared shadow sheet
once per shadow root instead of deduplicating it. Identical `<style>` elements hit
Blink's `StyleEngine::text_to_sheet_cache_`, giving `ClientSize() == N > 1` so
`HasOneClient()` is false and Blink merges the sheet once.

On 2026-11-30 in Playwright Chromium 159.0.8154.6 (build 1255) on macOS, replacing the
shared constructed `shadow.css` sheet (340.8 KB, 2,083 rules) with a `<style
data-lf-gen="1">` sibling per shadow stage cut `leaf-dev bench asks --input reply --read
cpu --sizes 64,256 --rounds 3` main-thread CPU at 256 sections from 4,174.3 ms to
2,426.1 ms on load (exponent 1.44 to 1.11) and from 53.8 ms to 36.6 ms on reply (64
sections: load 849.4 to 791.2 ms, reply 36.9 to 29.3 ms).

`browser/runtime/shadow-stage.ts` therefore inserts the shared theme as a `<style
data-lf-gen="1">` sibling before each shadow stage's content, keeping `marksSheet` in
`adoptedStyleSheets`. `<style>` cascades before `adoptedStyleSheets`, so renderer-owned sheets
still cascade after the theme. Recheck by adopting one constructed `CSSStyleSheet` in
`browser/runtime/shadow-stage.ts` and running a bench page with many declared shadow
stages — `uv run leaf-dev bench diffs --read cpu --sizes 64,256 --rounds 3 --base`: once load and interaction CPU
no longer regress at 256 sections, `shadow-stage.ts` can adopt one shared sheet
again.

### Keyboard-focusable scrollers in Safari and negative-`tabindex` shadow hosts in Chromium

Under Leaf's Chrome 132 browser floor, `browser/runtime/dom/reach.ts` lends no
`tabindex="0"` for overflow and relies on Chrome 132+ and Firefox making scrollable
containers keyboard-focusable natively.

- **Safari:** WebKit has no native keyboard-focusable scrollers, so Option+Tab skips an
  overflowing table, diagram, or pane body that holds no control of its own (document
  code blocks still take Tab through `claimReachStop` in `dom/focus.ts`). Accepted under
  the maintainer's Chrome 132 floor decision; clicking into the box and using arrow keys
  still scrolls it.
- **A press focuses no scroller:** in Chromium and Firefox a natively keyboard-focusable
  scroller without a `tabindex` takes no focus from a click, which focuses the nearest
  ancestor with a `tabindex` or nothing. `dom/focus.ts` lends the innermost overflowing
  box under a primary press a `-1` stop for the press (`pressedScroller`).
- **Chromium shadow-host edge case:** on 2026-12-10 in Playwright Chromium 159 (build
  1255), Tab skipped an overflowing scroller whose only focusable descendant sat inside
  an open shadow root hosted on an element with `tabindex="-1"`, whereas Playwright
  Firefox 159 (build 1572) focused the scroller. Clicking into the box and using arrow
  keys still scrolls it. Left as it is. Recheck by tabbing into a narrow `overflow-x:
  auto` container holding a `<span tabindex="-1">` shadow host with a `<button>` inside.
