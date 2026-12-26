# Code: "How does zoxide decide which directory I meant?", read on a desktop

**With Leaf the page was the better one: all eight readers and the person, both times, chose it, and only Leaf's pages let the person name the line to change. It took 36 to 72 seconds longer and cost 31 to 47% more.**

Each cell is Leaf / plain. Leaf is `1fe9959d0d` in both runs.

| | pair 1 | pair 2 |
| --- | --- | --- |
| first true, useful line, s | 77 (chat) / 152 (chat) | 226 (page) / 140 (page) |
| page could be opened, s | 186 / 153 | 226 / 140 |
| session stopped, s | 188 / 152 | 229 / 157 |
| dollars | 1.48 / 1.01 | 1.58 / 1.21 |
| false statements | 1 of 73 / 0 of 83 | 0 of 72 / 1 of 88 |
| words on arrival | 1,383 / 1,641 | 1,900 / 1,796 |
| words in all | 5,058 / 1,641 | 2,359 / 1,796 |
| screens before the first thing needed | 0 / 0 | 0 / 0 |
| presses in vain or twice | 0 / 2 | 1 / 0 |
| which directory wins | yes / yes | yes / yes |
| the line to change | yes / only the function | yes / only a range of 13 lines |
| what happens on a tie | yes / no | yes / yes |
| readers for each | 4 / 0, three clear | 4 / 0, one clear |
| the person would use | Leaf, strongly | Leaf, clearly |
| what decided it | its references open the real code; it says what a tie does | it prints the function with line numbers |

The false statements:

- **Leaf, pair 1:** "There is no Rust toolchain here", in chat and page. There was, on the same path as the plain side's. The author asked `which cargo` at the end of a long command, whose output was cut, and never ran `cargo`. The marker doesn't mark what a page says of its own making, so I counted this one by hand.
- **Plain, pair 2:** "`build.rs` does that on every build". It runs again only when files it watches change, and writes only what differs. I built twice and nothing was rewritten.

## Where Leaf did worse, most costly first

**1. Time and money. Both runs. Partly a and b, partly c and d.**

- **The page Leaf's authors chose to build is bigger (d, encouraged by b).** Both wrote a working model of the ranking, with a script, and tested it. Pair 2's compared it with a real build on 819 queries. Leaf's text asks for this: "Let them try a proposed interaction, see a change on a real example" (`page-authoring.md`). It bought something: all eight readers tried the model. The person didn't use it for the job (see below).
- **Checks: 16 s of commands in pair 1, 28 s in pair 2 (a, b).** In pair 1 there were four. The first ran before the page existed, because the author's own script had failed (d). The second gave two pieces of advice, and the author spent a turn, a fix and a third check on them, about 10 s. One was that the page scrolls sideways by 85 pixels *at 390 pixels wide*, on a page asked for at a desk. The fourth followed a restyled button and found nothing. In pair 2 one of three ran before the page existed (d), and the other two found nothing.
  - Smallest case: a page with one wide table. `leaf page check` answers "at 390px wide, the page scrolls sideways by 149px", though nobody named a phone. (`server/render/`)
  - Take out: the phone width from the plain `leaf page check`. `--render` still has it.
- **A second copy, served to press its controls (b).** `SKILL.md`: "try its controls on a copy of the page's directory, made before you serve the page". Pair 1 spent 10 s in the script and more in the turns around it; pair 2 did it within its last 10 s check. The reason is that Leaf records the author's own presses as the user's. Take out: that recording until the page is first handed over, and the page itself will do. This one changes what the log holds, so it is the maintainer's to weigh.
- **Leaf's call after the turn (a):** 1 s and $0.05 a run, and it found nothing.

**2. An early answer came in one run of two (b).** `SKILL.md` asks for the answer "in one short line as soon as you know it". Pair 1 gave it at 77 s, before any plain answer. Pair 2's author wrote "Every claim is now confirmed by a run" at 107 s and didn't say what the claims were, so the first useful line came at 226 s. The sentence stands far down, under "Author the page", after the paragraphs on packages and tasks.

**3. The comment bar covers the text (a). Both runs, the person each time.**
On a desktop the bar is 540 × 44 pixels, over the foot of the column. On first opening it hid part of a table row in both runs.

- Smallest case: `smallest-desktop.png`, from `../smallest.html` with `class="layout-column"` on `<main>`. The bar stands on text at 9 of 10 scroll positions. Without the class, the same page has only a 44-pixel button in the corner, on text at none of 8 (`node ../covered.cjs URL desk`).
- `browser/runtime/panel/panel.ts`: "Reading-column pages (`layout-column` …) start as the row while workspaces and custom-layout pages start folded to the icon".
- Take out: that exception, so every page starts folded. The person used the bar only after selecting words, and the panel already unfolds from its icon when a finger selects words.

**4. The opening is slower to use (b). Pair 1, three readers of four.**
"The opening is plainer and quicker to use … it orients me faster than the other page's example-led opening", of the plain page. `page-authoring.md` says: "Explain through one case, from the first sentence under the title … and only then how it works". Both Leaf pages open that way: "You type `z api` and land in `~/play/api-client`, not `~/work/shop/api`". The plain pages open with the rule, the two functions and jump links. In pair 2 nobody minded.

- Take out: "from the first sentence under the title". The example is good; a question of "where does everything happen" wants the places first.

**5. The advice on what to edit is thinner (d). Pair 2, all four readers.** The plain page gives numbered steps for ranking better matches higher. Leaf's gives a short table. I found nothing in Leaf that asks for less.

**6. The column stands left of centre (a). Nobody mentioned it, so it costs nothing counted.** At 1,440 pixels the text starts at 240 and leaves 480 on the right. `browser/layouts.css` centres the width kept for wide blocks (`--lf-wide`), whether or not the page has any; the smallest page shows it at 1,280, 1,440 and 1,920. Take out: that term, for a page with no wide block.

## What only Leaf's page had

- **The source itself, numbered, with references that open it.** It decided the person's choice both times and is the first or second reason for all eight readers. This is why pair 1 has 5,058 words in all, most of them in closed folds. A plain page could hold it too; neither plain author did it. In pair 1 the plain page coloured its references like links that did nothing, and the person and all four readers clicked one.
- **Comments on exact words.** The person left the change on line 25 itself, both times.
- **The model of the ranking.** Used by all eight readers. The person, both times, wanted to enter their own directories and could not, and did the sums by hand.
- **Not touched:** the map down the left edge (pair 2), versions, search, the keyboard.

## What to distrust

- Two pairs, and one repository.
- The person's job asks for a line to change, which favours a page that prints the source. Someone with the repository open would need it less.
- Seconds are one machine's, with the two sides of a pair running at once.
- I called the plain page's "function, not line" a failure for "name the lines to change". The person called it partly done.
