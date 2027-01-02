# Where the floating panel stands, through its life

Candidates for the maintainer to try, not to land. Open a page with threads, a question
and a task on it, and something that answers after a few seconds:

```bash
node notes/panel-life/open.mjs chart    # or prose, or work (a workspace)
```

It prints the page's address. Add a candidate to it, which that browser then keeps:

| Candidate                   | Add                              |
| --------------------------- | -------------------------------- |
| Today's                     | `&candidate=none`                |
| Beside the text, always     | `&candidate=home,tall,edge`      |
| Movable                     | `&candidate=move`                |
| The layout's place, movable | `&candidate=room,move,tall,edge` |

Press Enter in the terminal for the next day. `stills.mjs` takes a picture of each
candidate at each stage.

## The panel's life

What the panel does today, read from `panel.ts`, `panel-state.ts`, `thread-place.ts`,
`keys.ts` and `comment-placement.ts`, and the page where each stage is hardest.

| Stage                                  | Today                                                                                                       | Hardest on                                                                          |
| -------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| At rest, reading to the last line      | A row 540px wide, centred under the column. It covers two lines until the page's foot, where padding clears it | prose: it is always over the line about to be read; a phone                         |
| Folded                                 | The leaf in the bottom-right corner, where a workspace starts. It gives way only to focus it would hide     | a workspace with a button in that corner: the leaf stands on it                     |
| Writing on words                       | A box beside the words; on a phone, over the keyboard                                                       | right-to-left, whose margin is on the left                                          |
| Writing on a chart                     | The same box, under or over the part where no margin holds it                                               | a wide chart: it covers the bars compared                                           |
| Writing on the whole page              | The row's own field                                                                                         | a phone: the keyboard leaves 508px                                                  |
| Waiting while scrolling on             | The sent comment stays open, centred, over what is read next                                                | prose, a wide table                                                                 |
| An answer lands during reading         | The open thread grows up from the foot, carrying its ✕ with it                                              | prose and tables: the line being read goes under it                                 |
| Reading a long answer beside its place | Centred over the column, up to the window less 160px                                                        | prose, chart; a phone and a small laptop, where little else shows                   |
| Replying                               | At the thread's foot, the same box                                                                          | the same                                                                            |
| `q` from thread to thread              | A card beside each passage; a page's thread in the panel                                                    | wide pages and workspaces, where cards go under or over; the eye moves each time     |
| Threads, Tasks, Questions, search, menu | One view over the row, tabs at its foot, growing up                                                         | the menu is 560px tall                                                              |
| Closing                                | ✕, Escape, or a press on the page; back to the row or the leaf                                              | ✕ moves with the thread's height                                                    |
| The next day                           | Row or leaf as the person left it, on every page                                                            | a page whose corner is taken: the leaf returns to it                                |

Cover of the page's visible text, in percent, at rest / with Threads / with a 150-word
answer open, scrolled 300px down. "Best corner" is the best of the movable panel's four.
A cell in bold also covers a control the page needs.

MATRIX

Under a phone, every candidate leaves the thread to `thread-place.ts`.

## What each candidate settles

**Movable** (`panel-seat.ts`)

- A press that travels 4px by mouse or 10px by finger is a drag, and its click presses
  nothing. Handles: the leaf, a view's top line, the tab bar and the row's padding. A
  press on the field writes, so words in it stay selectable.
- Let go, it goes to the corner of the window's quarter the pointer is in, or today's
  place at the foot's middle. Escape puts it back.
- It grows from the edge it stands at: down from the top, up from the foot. The leaf
  stands on the side of the row it folds to.
- `>` steps round the corners, and the menu has Move panel.
- A comment's card stays by its words or its part of the chart, wherever the panel
  stands. On a phone the row takes the top or the foot, and a thread about words on the
  page keeps the end its subject leaves.

**The layout's place, movable** (`room`): beside the column on a column page, on the side
with the margin, right or left; on any other page, the first corner with none of the
page's fixed controls in it. Read at load and on resize, never on scroll or on opening.
The person's own corner, once chosen, wins on every page.

## Choices these undo

Words from the code, and the candidate that undoes them.

| The choice                                                                                                                                                         | Where                                 | Undone by               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------- | ----------------------- |
| "On column pages the panel centers under the reading column"                                                                                                       | `floating-panel.css`                  | beside, layout; movable once moved |
| "The box has three sizes, and which it stands at follows what the user does, so no setting chooses it"                                                             | `panel.ts`                            | movable, layout: its place becomes a setting, its size doesn't |
| "The panel stands on the window's foot, so a view grows and shrinks from its top edge"                                                                             | `panel.ts`                            | movable, layout, at a top corner |
| "**Folded**, the icon alone in the window's corner"; a workspace's panel "starts folded in the bottom-right corner"                                                | `panel.ts`, `page-layout.md`          | movable, layout         |
| "one the user chose to read in the panel there stands at the window's foot"                                                                                        | `thread-place.ts`                     | beside (at the side), movable at a top corner |
| "the centered view widens both ways and a long thread grows upward … The user accepted that jump"                                                                  | `panel.ts`                            | none: Expand still centres at the foot, so from a corner it jumps further |
| "the window less the row's band and a band of the page above the box, so a long thread or list reads in most of the window while the page still shows over it"     | `floating-panel.css`                  | `tall`                  |
| "Right of the commented text where the room holds the card's minimum width; else left of it; else under or over it"                                                | `placement-rules.json`, `side-order`  | `edge`                  |
| "Dragging would add snap points, a second direction to unfold in and a click-or-drag threshold to every page, for something the page's author can settle"          | #8982, closed by an agent             | movable, layout         |

Kept: a press on the leaf always opens Threads; "The icon stands on the side it folds to";
"The page keeps no band at the window's foot for the row"; the fold mark at the box's
bottom-left, which the maintainer called a stopgap.
