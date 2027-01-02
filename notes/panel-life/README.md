# Where the floating panel stands, through its life

Candidates for the maintainer to try, not to land. Open a page with threads, a question
and a task on it, and something that answers after a few seconds:

```bash
node notes/panel-life/open.mjs chart    # or prose, or work (a workspace)
```

It prints the page's address. Add a candidate to it, which that browser then keeps:

| Candidate                   | Add                                   |
| --------------------------- | ------------------------------------- |
| Today's                     | `&candidate=none`                     |
| Beside the text, always     | `&candidate=home,tall,edge,line`      |
| Movable                     | `&candidate=move,line`                |
| The layout's place, movable | `&candidate=room,move,tall,edge,line` |

Press Enter in the terminal for the next day. `stills.mjs` takes a picture of each
candidate at each stage.

## The panel's life

What the panel does today, read from `panel.ts`, `panel-state.ts`, `thread-place.ts`,
`keys.ts` and `comment-placement.ts`, and the page where each stage is hardest.

| Stage                                   | Today                                                                                                          | Hardest on                                                                       |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| At rest, reading to the last line       | A row 540px wide, centred under the column. It covers two lines until the page's foot, where padding clears it | prose: it is always over the line about to be read; a phone                      |
| Folded                                  | The leaf in the bottom-right corner, where a workspace starts. It gives way only to focus it would hide        | a workspace with a button in that corner: the leaf stands on it                  |
| Writing on words                        | A box beside the words; on a phone, over the keyboard                                                          | right-to-left, whose margin is on the left                                       |
| Writing on a chart                      | The same box, under or over the part where no margin holds it                                                  | a wide chart: it covers the bars compared                                        |
| Writing on the whole page               | The row's own field                                                                                            | a phone: the keyboard leaves 508px                                               |
| Waiting while scrolling on              | The sent comment stays open, centred, over what is read next                                                   | prose, a wide table                                                              |
| An answer lands during reading          | The open thread grows up from the foot, carrying its ✕ with it                                                 | prose and tables: the line being read goes under it                              |
| Reading a long answer beside its place  | Centred over the column, up to the window less 160px                                                           | prose, chart; a phone and a small laptop, where little else shows                |
| Replying                                | At the thread's foot, the same box                                                                             | the same                                                                         |
| `q` from thread to thread               | A card beside each passage; a page's thread in the panel                                                       | wide pages and workspaces, where cards go under or over; the eye moves each time |
| Threads, Tasks, Questions, search, menu | One view over the row, tabs at its foot, growing up                                                            | the menu is 560px tall                                                           |
| Closing                                 | ✕, Escape, or a press on the page; back to the row or the leaf                                                 | ✕ moves with the thread's height                                                 |
| The next day                            | Row or leaf as the person left it, on every page                                                               | a page whose corner is taken: the leaf returns to it                             |

Cover of the page's visible text, in percent, at rest / with Threads / with a 150-word
answer open, scrolled 300px down. "Best corner" is the best of the movable panel's four.
A cell in bold also covers a control the page needs.

| Page                                      | Today          | Beside         | Movable, best corner     | The layout's place |
| ----------------------------------------- | -------------- | -------------- | ------------------------ | ------------------ |
| Column of prose                           | 2 / 16 / 40    | 0 / 0 / 0      | 0 / 0 / 0 (bottom right) | 0 / 0 / 0          |
| Wide chart and table                      | 4 / 13 / 23    | 1 / 2 / 9      | 1 / 2 / 9 (bottom right) | 1 / 2 / 9          |
| Workspace, buttons in both bottom corners | **0 / 0 / 11** | **0 / 0 / 21** | 0 / 7 / 32 (top right)   | 0 / 7 / 32         |
| Contents in the left margin               | 2 / 14 / 37    | 0 / 0 / 0      | 0 / 0 / 0 (bottom right) | 0 / 0 / 0          |
| Sticky header                             | 6 / 19 / 45    | 0 / 0 / 0      | 0 / 0 / 0 (bottom right) | 0 / 0 / 0          |
| Right-to-left                             | 2 / 16 / 40    | 2 / 9 / 27     | 0 / 0 / 0 (top left)     | 0 / 0 / 0          |
| Small laptop window                       | 4 / 11 / 52    | 0 / 0 / 7      | 0 / 0 / 5 (bottom right) | 0 / 0 / 7          |
| Phone                                     | 6 / 22 / 76    | 6 / 22 / 76    | 6 / 22 / 76              | 6 / 22 / 76        |
| Phone, keyboard up (writing)              | 5              | 5              | 5                        | 5                  |

On a phone every candidate leaves a thread about words to `thread-place.ts`, so they
differ little there.

`line` came after the days below: a row as narrow as the margin is two lines tall, so what
Claude is running (#13333) wraps instead of being cut.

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

| The choice                                                                                                                                                     | Where                                | Undone by                                                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ------------------------------------------------------------------------- |
| "On column pages the panel centers under the reading column"                                                                                                   | `floating-panel.css`                 | beside, layout; movable once moved                                        |
| "The box has three sizes, and which it stands at follows what the user does, so no setting chooses it"                                                         | `panel.ts`                           | movable, layout: its place becomes a setting, its size doesn't            |
| "The panel stands on the window's foot, so a view grows and shrinks from its top edge"                                                                         | `panel.ts`                           | movable, layout, at a top corner                                          |
| "**Folded**, the icon alone in the window's corner"; a workspace's panel "starts folded in the bottom-right corner"                                            | `panel.ts`, `page-layout.md`         | movable, layout                                                           |
| "one the user chose to read in the panel there stands at the window's foot"                                                                                    | `thread-place.ts`                    | beside (at the side), movable at a top corner                             |
| "the centered view widens both ways and a long thread grows upward … The user accepted that jump"                                                              | `panel.ts`                           | none: Expand still centres at the foot, so from a corner it jumps further |
| "the window less the row's band and a band of the page above the box, so a long thread or list reads in most of the window while the page still shows over it" | `floating-panel.css`                 | `tall`                                                                    |
| "Right of the commented text where the room holds the card's minimum width; else left of it; else under or over it"                                            | `placement-rules.json`, `side-order` | `edge`                                                                    |
| "Dragging would add snap points, a second direction to unfold in and a click-or-drag threshold to every page, for something the page's author can settle"      | #8982, closed by an agent            | movable, layout                                                           |

Kept: a press on the leaf always opens Threads; "The icon stands on the side it folds to";
"The page keeps no band at the window's foot for the row"; the fold mark at the box's
bottom-left, which the maintainer called a stopgap.

## What happened

Thirty-six fresh Claudes each lived a day of eleven tasks: four candidates, three pages,
by mouse, by keyboard and on an emulated phone. None was told that the panel moves. Then
three judges a page saw the candidates unnamed and shuffled. The days ran before #13333.

|                                                        | Today           | Beside | Movable | The layout's place |
| ------------------------------------------------------ | --------------- | ------ | ------- | ------------------ |
| Visible text under Leaf, mouse and keyboard            | 10%             | 3%     | 7%      | 4%                 |
| The same while replying to a long answer               | 44%             | 13%    | 22%     | 14%                |
| Visible text under Leaf, phone                         | 25%             | 25%    | 26%     | 26%                |
| Workspace's Publish button covered, mouse and keyboard | 64% of the time | 100%   | 70%     | 7%                 |
| Times Leaf's box moved or grew unasked, a day          | 4.1             | 4.0    | 3.7     | 4.3                |
| How far each time                                      | 75px            | 102px  | 95px    | 95px               |
| Times a person closed something of Leaf's, a day       | 9.8             | 9.3    | 8.7     | 8.2                |
| Days on which the person moved the panel               | none            | none   | 2 of 9  | 0 of 9             |
| Judges' mean place, of 4                               | 3.8             | 1.4    | 3.2     | 1.6                |

Of the nine with the movable panel, one dragged an answer by its title, and one found `>`
under `?`. Both left it there, and it was there the next day. One saw Move panel in the menu and left it. One swiped the phone's row, which writes, and nothing moved. Three of twelve
mouse users dragged by a title line unprompted: on the movable panel, on a comment's card,
where the title is no handle, and on today's panel.

What a glance tells, by twelve fresh readers each (three pages, four readers):

| Form                                             | Could say what Claude was doing |
| ------------------------------------------------ | ------------------------------- |
| Today's row, 540px                               | 11 of 12                        |
| A row in the margin or a corner, 376px, line cut | 4 of 12                         |
| The same with `line`                             | 10 of 12                        |
| Folded, in any candidate                         | 0 of 12                         |

Folded, every candidate shows the same leaf: its color, a count and a dot. Only hovering or
opening it says more.

## What each costs

Lines of code without comments, and without the 8 that read the switches.

| Candidate                            | Lines                                                  |
| ------------------------------------ | ------------------------------------------------------ |
| Beside                               | about 65: the place 22, `tall` 8, `edge` 17, `line` 17 |
| The layout's place, without the drag | about 200                                              |
| Movable                              | about 305, of which 120 hear the drag and 50 draw it   |
| The layout's place, movable          | about 415                                              |

## What later panel work must respect

- **Beside**: every view works at 320px wide, with the row's line on two lines; the place
  follows the margin and not the window's middle; Expand leaves it.
- **The layout's place**, besides: a view may grow down as well as up, and stand at the left
  for right-to-left; what counts as a page's fixed control; the choice never changes while
  the page is read.
- **Movable**, besides: every control added to a title line, tab bar or row is a press and
  not a handle; the same title drags on a comment's card, or people find it doesn't; each
  new view, notice and corner mark works at four corners; a remembered corner can be wrong
  on the next page, as over a sticky header's buttons.
