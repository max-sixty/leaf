# Shorter authoring instructions

The text on this branch replaces most of what an agent reads before it writes a page. It
waits until after the posts at the end of December 2026, because its pages still lost
answers that `main`'s keep, and it changes every page. This says what it gains, how it lost
answers, which cuts could still cost something, and what's left before it can go in.

`hc/leaf-page-short-ready` has it on `main` as of 23 December. `hc/leaf-page-short-dec` has
the same text on the December update.

## What it gains

|                                                       | `main`      | this text    |
| ----------------------------------------------------- | ----------- | ------------ |
| Characters read before a page that asks one question  | 53,621      | 28,526       |
| Characters read before a review with a patch          | 64,932      | 32,847       |
| Characters read before a tool with a playground       | 53,771      | 34,311       |
| Words in `SKILL.md`                                   | 2,207       | 1,956        |
| A design conversation of six messages                 | 1,185 s     | 967 s        |
| The same, in dollars                                  | $7.33       | $6.10        |
| Pages with a false statement (and that would mislead) | 8 of 30 (1) | 21 of 44 (3) |

The last row counts against it. The two sides were read by different checkers, who weighed
like sentences differently, and the reading that would have treated them alike was stopped.

## How its pages lost answers

All of these are one fault: the user fills something in, and nothing on the page sends it.

- **A control outside the form that sends.** On one page the letter stood beside the form.
- **A letter in a box of the page's own.** 23 of the 35 pages read for this had one, by far
  the commonest case. In an earlier trial 12 of 12 letters were lost, and none on `main`.
- **No `playground` package.** Its form is what sends. Three authors of five ran `leaf
  page init --package diff` without it, and all three pages lost the picks.
- **A form in a playground with no button.** Three pages. Nearly always this is a tool of
  the user's own, with nothing to send, so a check can't call it a fault.

Today's authors lose something on 1 page of 52, so the check for it isn't on `main`:
`hc/says-what-stays` has the count and what was built. This text needs that check, or
`playground` as a default package, which would add 24 KB to every page and 7% to what
`leaf page reference` prints.

## Sentences put back, and what was lost without them

- **One element round the form sends and keeps the answer:** 48 of 48 answers went nowhere
  without it, and 99 of 99 were recorded with it.
- **A draft of an existing screen holds everything on it:** three design sessions dropped
  features, such as search by tag, and said nothing.
- **Pages led by prose take the `reading` theme:** without it they lost to `main`'s in three
  comparisons of three.
- **Bring the whole page up to date each time the work moves on:** two pages of two kept 640
  and 1,130 words of finished work open.
- **A choice the page already acts on goes in the form:** 2 of 8 pages kept one to
  themselves.
- **Choices that settle one result share a form:** 4 of 7 pages asked the real question below
  the first screen, against none of 6.
- **Keep `playground` whatever else you add:** the three pages above.
- **`color-scheme` on `:root`:** a review found status labels at 1.6 to 1 on a dark page.
- **Where a data source's shape is:** nothing told an author what to send `lf-metric`.

## Cuts that could still cost something

A list of every sentence cut, with what each protected, was started and not finished. These
are the ones its author trusts least. They are judgment, not counts.

- **A fresh author for large new material.** Every trial's author started fresh, so no count
  could show this loss. After a long session a page would use that session's own names and
  leave out what its claims rest on.
- **When to open each reference.** None of 14 authors opened `authoring-on-me.md`. An approval
  might not name the exact action, and wording the user had approved might be rewritten
  without asking.
- **Keep each step to about a minute.** It's now only in `conversation-loop.md`. A comment
  would wait while the agent sits on a long build.
- **The slow browser review before handing over.** Only errors wake the agent now, so words
  that overlap at a middle width would reach the user first.
- **The two layout guides.** Their rules moved into entries an author has little reason to
  open. A wide page built by hand could leave comments no room, or put its fixed header under
  Leaf's.
- **The guide on evidence.** Pictures of before and after might not match in size, and a
  copied figure could go stale.

## What's left

1. The check above, tried on pages from this text: every answer and every edited letter
   arrives, and no filter becomes a question.
2. `hc/chosen-means-sent`. The text says a record shows only while the fields are as sent,
   which isn't true of the code until that lands.
3. The list of cuts, then a trial of each whose loss nobody has looked for.
4. False statements read again, both sides mixed and by the same reader.
5. The review's first page: `hc/first-settle` sends it before the tests and asks nothing until
   they're in, which held on six plays of six. Squash it onto this branch.
6. On this branch: two snapshots to record, then the suites once more. On the December one: six
   snapshots, `build/browser/protocol-baseline.json`, and
   `test_a_form_is_excerpted_beside_the_values_it_sent`, which wants an excerpt of a sent form
   where this text sends only its name and values.

Delete this note when the text lands.
