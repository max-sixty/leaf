# What holds still when a version arrives: the words, or the control in use

Working notes for the session that asked; delete this file before landing.

**`main` moves a typed field too.** The brief read it as holding still. Measured in
Chromium, Firefox and WebKit, `main` and `launch/still-after-pick` both move a typed text
field 67 px down when a version adds a paragraph between the first line in view and the
field. This change holds the field and lets the words above it move.

Each cell is how far the control's top moved / how far the first whole line in view moved,
in px, once the version settled (1440×900 window; positive is down). One value stands for
all three browsers where they agree within 2 px; otherwise each is named. The branch is
`launch/still-after-pick` merged with `main` after #10883.

## A paragraph added between the first line in view and the control

| in use | `main` | branch | this change |
|---|---|---|---|
| text field | +67 / 0 | +67 / 0 | 0 / -67 |
| input, mouse moved off before typing | +67 / 0 | +67 / 0 | 0 / -67 |
| input, mouse moved off after typing | +67 / 0 | +67 / 0 | 0 / -67 |
| textarea | +67 / 0 | +67 / 0 | 0 / -67 |
| field in a widget (`lf-draft`) | +67 / 0 | +67 / 0 | 0 / -67 |
| Leaf's comment box in the page | +67 / 0 | +67 / 0 | 0 / -67 |
| picked option, whole in view | +67 / 0 | +67 / 0 | 0 / -67 |
| pick, mouse nudged on it | +67 / 0 | +67 / 0 | 0 / -67 |
| pick, mouse moved off | +67 / 0 | +67 / 0 | +67 / 0 |
| option picked by key | +67 / 0 | +67 / 0 | 0 / -67 |
| pick cut at foot | -344 / -411 | +67 / 0 | 0 / -67 |
| option taller than the window, its foot cut | -278 / -345 | +67 / 0 | 0 / -67 |
| pick cut at top | -1 / -1 | -1 / -1 | -1 / -1 |
| option taller than the window, its top cut | 0 / 0 | 0 / 0 | 0 / 0 |
| pick under header | 0 / 0 | 0 / 0 | 0 / 0 |
| button | +67 / 0 | +67 / 0 | 0 / -67 |
| button by key | +67 / 0 | +67 / 0 | 0 / -67 |
| slider | +67 / 0 | +67 / 0 | 0 / -67 |
| radio, moved to by arrow key | +67 / 0 | +67 / 0 | 0 / -67 |
| input cut at top | +18 / +18 | 0 / 0 | 0 / 0 |
| textarea cut at top | C +14 / +14; F +16 / +16; W +67 / 0 | C 0 / 0; F 0 / 0; W +67 / 0 | C 0 / 0; F 0 / 0; W 0 / -67 |
| input at foot | +67 / 0 | +67 / 0 | +67 / 0 |
| input in a scrolling box | +67 / 0 | +67 / 0 | 0 / -67 |

## A paragraph taken out between them

| in use | `main` | branch | this change |
|---|---|---|---|
| text field | -67 / 0 | -67 / 0 | 0 / +67 |
| input, mouse moved off before typing | -67 / 0 | -67 / 0 | 0 / +67 |
| input, mouse moved off after typing | -67 / 0 | -67 / 0 | 0 / +67 |
| textarea | -67 / 0 | -67 / 0 | 0 / +67 |
| field in a widget (`lf-draft`) | -67 / 0 | -67 / 0 | 0 / +67 |
| Leaf's comment box in the page | -67 / 0 | -67 / 0 | 0 / +67 |
| picked option, whole in view | -67 / 0 | -67 / 0 | 0 / +67 |
| pick, mouse nudged on it | -67 / 0 | -67 / 0 | 0 / +67 |
| pick, mouse moved off | -67 / 0 | -67 / 0 | -67 / 0 |
| option picked by key | -67 / 0 | -67 / 0 | 0 / +67 |
| pick cut at foot | -343 / -276 | -67 / 0 | 0 / +67 |
| option taller than the window, its foot cut | -277 / -210 | -67 / 0 | 0 / +67 |
| pick cut at top | 0 / 0 | 0 / 0 | 0 / 0 |
| option taller than the window, its top cut | 0 / 0 | 0 / 0 | 0 / 0 |
| pick under header | 0 / 0 | 0 / 0 | 0 / 0 |
| button | -67 / 0 | -67 / 0 | 0 / +67 |
| button by key | -67 / 0 | -67 / 0 | 0 / +67 |
| slider | -67 / 0 | -67 / 0 | 0 / +67 |
| radio, moved to by arrow key | -67 / 0 | -67 / 0 | 0 / +67 |
| input cut at top | C +19 / +19; F +18 / +18; W 0 / 0 | +1 / +1 | +1 / +1 |
| textarea cut at top | C +36 / +36; F +16 / +16; W -67 / 0 | C +1 / +1; F 0 / 0; W -67 / 0 | C +1 / +1; F 0 / 0; W 0 / +67 |
| input at foot | -67 / 0 | -67 / 0 | -67 / 0 |
| input in a scrolling box | -67 / 0 | -67 / 0 | 0 / +67 |

## Eight paragraphs added between them

| in use | `main` | branch | this change |
|---|---|---|---|
| text field | +174 / -365 | +174 / -365 | 0 / -539 |
| input, mouse moved off before typing | +174 / -365 | +174 / -365 | 0 / -539 |
| input, mouse moved off after typing | +539 / 0 | +539 / 0 | 0 / -539 |
| textarea | +119 / -420 | +119 / -420 | 0 / -539 |
| field in a widget (`lf-draft`) | +157 / -382 | +157 / -382 | 0 / -539 |
| Leaf's comment box in the page | +263 / -276 | +263 / -276 | 0 / -539 |
| picked option, whole in view | +161 / -378 | +161 / -378 | 0 / -539 |
| pick, mouse nudged on it | +539 / 0 | +539 / 0 | 0 / -539 |
| pick, mouse moved off | +539 / 0 | +539 / 0 | +539 / 0 |
| option picked by key | +161 / -378 | +161 / -378 | 0 / -539 |
| pick cut at foot | -343 / -882 | -343 / -882 | 0 / -539 |
| option taller than the window, its foot cut | -278 / -817 | +539 / 0 | 0 / -539 |
| pick cut at top | 0 / 0 | 0 / 0 | 0 / 0 |
| option taller than the window, its top cut | 0 / 0 | 0 / 0 | 0 / 0 |
| pick under header | 0 / 0 | 0 / 0 | 0 / 0 |
| button | +174 / -365 | +174 / -365 | 0 / -539 |
| button by key | +174 / -365 | +174 / -365 | 0 / -539 |
| slider | C +190 / -349; F +186 / -353; W +186 / -353 | C +190 / -349; F +186 / -353; W +186 / -353 | 0 / -539 |
| radio, moved to by arrow key | +181 / -358 | +181 / -358 | 0 / -539 |
| input cut at top | C +18 / +18; F +18 / +18; W 0 / 0 | 0 / 0 | 0 / 0 |
| textarea cut at top | C +14 / +14; F +16 / +16; W +539 / 0 | C 0 / 0; F 0 / 0; W +539 / 0 | C 0 / 0; F 0 / 0; W 0 / -539 |
| input at foot | +539 / 0 | +539 / 0 | +539 / 0 |
| input in a scrolling box | +174 / -365 | +174 / -347 | 0 / -521 |

## A version that changes nothing

| in use | `main` | branch | this change |
|---|---|---|---|
| text field | 0 / 0 | 0 / 0 | 0 / 0 |
| input, mouse moved off before typing | 0 / 0 | 0 / 0 | 0 / 0 |
| input, mouse moved off after typing | 0 / 0 | 0 / 0 | 0 / 0 |
| textarea | 0 / 0 | 0 / 0 | 0 / 0 |
| field in a widget (`lf-draft`) | 0 / 0 | 0 / 0 | 0 / 0 |
| Leaf's comment box in the page | 0 / 0 | 0 / 0 | 0 / 0 |
| picked option, whole in view | 0 / 0 | 0 / 0 | 0 / 0 |
| pick, mouse nudged on it | 0 / 0 | 0 / 0 | 0 / 0 |
| pick, mouse moved off | 0 / 0 | 0 / 0 | 0 / 0 |
| option picked by key | 0 / 0 | 0 / 0 | 0 / 0 |
| pick cut at foot | -343 / -343 | 0 / 0 | 0 / 0 |
| option taller than the window, its foot cut | -278 / -278 | 0 / 0 | 0 / 0 |
| pick cut at top | 0 / 0 | 0 / 0 | 0 / 0 |
| option taller than the window, its top cut | 0 / 0 | 0 / 0 | 0 / 0 |
| pick under header | 0 / 0 | 0 / 0 | 0 / 0 |
| button | 0 / 0 | 0 / 0 | 0 / 0 |
| button by key | 0 / 0 | 0 / 0 | 0 / 0 |
| slider | 0 / 0 | 0 / 0 | 0 / 0 |
| radio, moved to by arrow key | 0 / 0 | 0 / 0 | 0 / 0 |
| input cut at top | +18 / +18 | 0 / 0 | 0 / 0 |
| textarea cut at top | C +14 / +14; F +16 / +16; W 0 / 0 | 0 / 0 | 0 / 0 |
| input at foot | 0 / 0 | 0 / 0 | 0 / 0 |
| input in a scrolling box | C -18 / 0; F -18 / 0; W 0 / 0 | 0 / 0 | 0 / 0 |

## Four paragraphs added above the window

| in use | `main` | branch | this change |
|---|---|---|---|
| text field | 0 / 0 | 0 / 0 | 0 / 0 |
| input, mouse moved off before typing | 0 / 0 | 0 / 0 | 0 / 0 |
| input, mouse moved off after typing | 0 / 0 | 0 / 0 | 0 / 0 |
| textarea | 0 / 0 | 0 / 0 | 0 / 0 |
| field in a widget (`lf-draft`) | 0 / 0 | 0 / 0 | 0 / 0 |
| Leaf's comment box in the page | 0 / 0 | 0 / 0 | 0 / 0 |
| picked option, whole in view | 0 / 0 | 0 / 0 | 0 / 0 |
| pick, mouse nudged on it | 0 / 0 | 0 / 0 | 0 / 0 |
| pick, mouse moved off | 0 / 0 | 0 / 0 | 0 / 0 |
| option picked by key | 0 / 0 | 0 / 0 | 0 / 0 |
| pick cut at foot | -344 / -344 | 0 / 0 | 0 / 0 |
| option taller than the window, its foot cut | -278 / -278 | 0 / 0 | 0 / 0 |
| pick cut at top | 0 / 0 | 0 / 0 | 0 / 0 |
| option taller than the window, its top cut | 0 / 0 | 0 / 0 | 0 / 0 |
| pick under header | 0 / 0 | 0 / 0 | 0 / 0 |
| button | 0 / 0 | 0 / 0 | 0 / 0 |
| button by key | 0 / 0 | 0 / 0 | 0 / 0 |
| slider | 0 / 0 | 0 / 0 | 0 / 0 |
| radio, moved to by arrow key | 0 / 0 | 0 / 0 | 0 / 0 |
| input cut at top | C +18 / +18; F +18 / +18; W 0 / 0 | 0 / 0 | 0 / 0 |
| textarea cut at top | C +14 / +14; F +16 / +16; W 0 / 0 | 0 / 0 | 0 / 0 |
| input at foot | 0 / 0 | 0 / 0 | 0 / 0 |
| input in a scrolling box | C 0 / 0; F 0 / 0; W -18 / 0 | 0 / 0 | 0 / 0 |

## Two paragraphs added inside the option, after its title

| in use | `main` | branch | this change |
|---|---|---|---|
| picked option, whole in view | 0 / 0 | 0 / 0 | 0 / 0 |
| pick, mouse nudged on it | 0 / 0 | 0 / 0 | 0 / 0 |
| pick, mouse moved off | 0 / 0 | 0 / 0 | 0 / 0 |
| option picked by key | 0 / 0 | 0 / 0 | 0 / 0 |
| pick cut at foot | -478 / -478 | 0 / 0 | 0 / 0 |
| option taller than the window, its foot cut | -278 / -278 | 0 / 0 | 0 / 0 |
| pick cut at top | -135 / 0 | -135 / 0 | -135 / 0 |
| option taller than the window, its top cut | -135 / 0 | -135 / 0 | -135 / 0 |
| pick under header | -135 / 0 | -135 / 0 | -135 / 0 |
| input in a scrolling box | 0 / 0 | 0 / 0 | 0 / 0 |

## Two paragraphs added below the control

| in use | `main` | branch | this change |
|---|---|---|---|
| text field | 0 / 0 | 0 / 0 | 0 / 0 |
| input, mouse moved off before typing | 0 / 0 | 0 / 0 | 0 / 0 |
| input, mouse moved off after typing | 0 / 0 | 0 / 0 | 0 / 0 |
| textarea | 0 / 0 | 0 / 0 | 0 / 0 |
| field in a widget (`lf-draft`) | 0 / 0 | 0 / 0 | 0 / 0 |
| Leaf's comment box in the page | 0 / 0 | 0 / 0 | 0 / 0 |
| picked option, whole in view | 0 / 0 | 0 / 0 | 0 / 0 |
| pick, mouse nudged on it | 0 / 0 | 0 / 0 | 0 / 0 |
| pick, mouse moved off | 0 / 0 | 0 / 0 | 0 / 0 |
| option picked by key | 0 / 0 | 0 / 0 | 0 / 0 |
| pick cut at foot | -343 / -343 | 0 / 0 | 0 / 0 |
| option taller than the window, its foot cut | -278 / -278 | 0 / 0 | 0 / 0 |
| pick cut at top | 0 / 0 | 0 / 0 | 0 / 0 |
| option taller than the window, its top cut | 0 / 0 | 0 / 0 | 0 / 0 |
| pick under header | 0 / 0 | 0 / 0 | 0 / 0 |
| button | 0 / 0 | 0 / 0 | 0 / 0 |
| button by key | 0 / 0 | 0 / 0 | 0 / 0 |
| slider | 0 / 0 | 0 / 0 | 0 / 0 |
| radio, moved to by arrow key | 0 / 0 | 0 / 0 | 0 / 0 |
| input cut at top | C +18 / +153; F +18 / +152; W 0 / +135 | 0 / +135 | 0 / +135 |
| textarea cut at top | C +35 / +170; F +36 / +171; W -134 / +1 | C +35 / +170; F +36 / +171; W -134 / +1 | 0 / +135 |
| input at foot | 0 / 0 | 0 / 0 | 0 / 0 |
| input in a scrolling box | 0 / 0 | 0 / 0 | 0 / 0 |

## A stylesheet that narrows the column

| in use | `main` | branch | this change |
|---|---|---|---|
| text field | +174 / -261 | +174 / -261 | 0 / -435 |
| input, mouse moved off before typing | +174 / -261 | +174 / -261 | 0 / -435 |
| input, mouse moved off after typing | +462 / +27 | +462 / +27 | 0 / -435 |
| textarea | +119 / -316 | +119 / -316 | 0 / -435 |
| field in a widget (`lf-draft`) | +157 / -278 | +157 / -278 | 0 / -435 |
| Leaf's comment box in the page | +263 / -9 | +272 / 0 | 0 / -272 |
| picked option, whole in view | +161 / -220 | +161 / -220 | 0 / -381 |
| pick, mouse nudged on it | +408 / +27 | +408 / +27 | 0 / -381 |
| pick, mouse moved off | +408 / +27 | +408 / +27 | +408 / +27 |
| option picked by key | +161 / -220 | +161 / -220 | 0 / -381 |
| pick cut at foot | -669 / -1158 | -669 / -1158 | 0 / -490 |
| option taller than the window, its foot cut | -278 / -441 | +163 / 0 | 0 / -163 |
| pick cut at top | -109 / 0 | -109 / 0 | -109 / 0 |
| option taller than the window, its top cut | C -299 / +27; F -272 / +54; W -298 / +28 | C -299 / +27; F -272 / +54; W -298 / +28 | C -299 / +27; F -272 / +54; W -298 / +28 |
| pick under header | 0 / +54 | 0 / +54 | 0 / +54 |
| button | +174 / -261 | +174 / -261 | 0 / -435 |
| button by key | +174 / -261 | +174 / -261 | 0 / -435 |
| slider | C +190 / -245; F +186 / -249; W +186 / -249 | C +190 / -245; F +186 / -249; W +186 / -249 | 0 / -435 |
| radio, moved to by arrow key | +182 / -199 | +182 / -199 | 0 / -381 |
| input cut at top | C +770 / +770; F +770 / +770; W +1 / +1 | 0 / 0 | 0 / 0 |
| textarea cut at top | C +35 / +35; F +36 / +36; W +1 / +1 | 0 / 0 | 0 / 0 |
| input at foot | +680 / +27 | +680 / +27 | +680 / +27 |
| input in a scrolling box | +173 / -99 | +173 / -99 | 0 / -272 |

Rows to read with care:

- **pick, mouse moved off**: the pointer has gone elsewhere since the press, so the words
  stay the place, as on `main`.
- **input at foot**: the field stands half behind the floating panel, which
  `focusPlace` counts as out of sight, so the words stay the place, as on `main`.
- **an option cut at its top, or under a sticky header**: the first line in view is inside
  the option, so its text holds and its top moves.
- **below** with a control cut at its top: the first whole line in view is under the added
  words, so it moves by their height everywhere.

## A finger, on a 390 px phone (Chromium, real touch input)

A paragraph added in view above the option; option moved / words read moved.

| in use | `main` | branch | this change |
|---|---|---|---|
| option tapped | -478 / -573 | +95 / 0 | 0 / -95 |
| option tapped, then a finger scrolls 60 px, option still in view | +95 / 0 | +95 / 0 | +95 / 0 |

With `:hover` in place of the pointer's own position, the second row was 0 / -95.

## Why the field in a scrolling box moved -235

The box's words rewrapped and carried the field out of the box's sight. The page was put
back first, and bringing the field back into the box's sight then moved it. The box now
moves first, and the page after: 0. A version could do the same, and that is the test.

## A widget above that draws late

| | `main` | branch | this change |
|---|---|---|---|
| test page: a diff draws 20 more lines above a picked option | +400 | +400 | 0, and no painted frame off it |
| recorded page `s2-i18n-b`, option moved; of its 95 px, in view | +542; 0 | +557; 0 | 0; 95 |

The pages of `gf-s-e`, `gl2-e`, `gl1-e`, `ph1-slug-d` and `o2-bounce-e` aren't on the branch
that holds `replays.jsonl`, so those five moves were not replayed.

## Done under a table

`xto-j` is the only one of the five recorded tables whose page is on that branch.

| | `main` | branch | this change |
|---|---|---|---|
| `xto-j`: Done moved; page's scroll before and after | 0; 1,828 and 1,828 | 0; 1,828 and 1,828 | 0; 1,828 and 1,828 |
| own page in the shape of `xt2-j`: Done at 766, rows in view grow 126 px | +8 | +126 | 0 |
| the same page, Done at 450 | +126 | +126 | 0 |

- `xto-j`: Done stands at 772 px and the table's foot, with the result under it, at 820 px,
  of 900, after the save on each.
- Own page: the result's foot is at 950 px on `main`, 1,068 on the branch and 942 on this
  change when Done stood at 766, so it is under the window's foot on all three, as it was
  before the save (942). With Done at 450 it is in view on all three.
- `xt1-j`, `qto-g`, `xt2-j` and `xl1-j` were not replayed.

**The jump on `xto-j` didn't come back here**: 0 of 3 plays on each tree, and 0 of 2 more with
the stylesheet's answer held back 0.5 s and 1.5 s. The page's height went from 2,728 to 3,708
to 3,746 px in the traced plays, never to about 2,089. So whether the held place would put
the person back after such a dip is not measured. From the code, a dip while the layout
settles reads as a scroll that carried the control, which ends the hold.
