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
| text field | +67 / 0 | +67 / 0 | C –; F 0 / -67; W 0 / -67 |
| input, mouse moved off before typing | C +67 / 0; F –; W – | C +67 / 0; F –; W – | C –; F 0 / -67; W 0 / -67 |
| input, mouse moved off after typing | C +67 / 0; F –; W – | C +67 / 0; F –; W – | C –; F 0 / -67; W 0 / -67 |
| textarea | +67 / 0 | +67 / 0 | C –; F 0 / -67; W 0 / -67 |
| field in a widget (`lf-draft`) | +67 / 0 | +67 / 0 | C –; F 0 / -67; W 0 / -67 |
| Leaf's comment box in the page | +67 / 0 | +67 / 0 | C –; F 0 / -67; W 0 / -67 |
| picked option, whole in view | +67 / 0 | +67 / 0 | C –; F 0 / -67; W 0 / -67 |
| pick, mouse nudged on it | C +67 / 0; F –; W – | C +67 / 0; F –; W – | C –; F 0 / -67; W 0 / -67 |
| pick, mouse moved off | C +67 / 0; F –; W – | C +67 / 0; F –; W – | C –; F +67 / 0; W +67 / 0 |
| option picked by key | +67 / 0 | +67 / 0 | C –; F 0 / -67; W 0 / -67 |
| pick cut at foot | -344 / -411 | +67 / 0 | C –; F 0 / -67; W 0 / -67 |
| option taller than the window, its foot cut | -278 / -345 | +67 / 0 | C –; F 0 / -67; W 0 / -67 |
| pick cut at top | -1 / -1 | -1 / -1 | C –; F 0 / 0; W 0 / 0 |
| option taller than the window, its top cut | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| pick under header | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| button | +67 / 0 | +67 / 0 | C –; F 0 / -67; W +1 / -66 |
| button by key | +67 / 0 | +67 / 0 | C –; F 0 / -67; W +1 / -66 |
| slider | +67 / 0 | +67 / 0 | C –; F 0 / -67; W +1 / -66 |
| radio, moved to by arrow key | +67 / 0 | +67 / 0 | C –; F 0 / -67; W +1 / -66 |
| input cut at top | +18 / +18 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| textarea cut at top | C +14 / +14; F +16 / +16; W +67 / 0 | C 0 / 0; F 0 / 0; W +67 / 0 | C –; F 0 / 0; W 0 / -67 |
| input at foot | +67 / 0 | +67 / 0 | C –; F +67 / 0; W +67 / 0 |
| input in a scrolling box | +67 / 0 | +67 / 0 | C –; F 0 / -67; W 0 / -67 |

## A paragraph taken out between them

| in use | `main` | branch | this change |
|---|---|---|---|
| text field | -67 / 0 | -67 / 0 | C –; F 0 / +67; W 0 / +67 |
| input, mouse moved off before typing | C -67 / 0; F –; W – | C -67 / 0; F –; W – | C –; F 0 / +67; W 0 / +67 |
| input, mouse moved off after typing | C -67 / 0; F –; W – | C -67 / 0; F –; W – | C –; F 0 / +67; W 0 / +67 |
| textarea | -67 / 0 | -67 / 0 | C –; F 0 / +67; W 0 / +67 |
| field in a widget (`lf-draft`) | -67 / 0 | -67 / 0 | C –; F 0 / +67; W 0 / +67 |
| Leaf's comment box in the page | -67 / 0 | -67 / 0 | C –; F 0 / +67; W 0 / +67 |
| picked option, whole in view | -67 / 0 | -67 / 0 | C –; F 0 / +67; W +1 / +68 |
| pick, mouse nudged on it | C -67 / 0; F –; W – | C -67 / 0; F –; W – | C –; F 0 / +67; W +1 / +68 |
| pick, mouse moved off | C -67 / 0; F –; W – | C -67 / 0; F –; W – | C –; F -67 / 0; W -67 / 0 |
| option picked by key | -67 / 0 | -67 / 0 | C –; F 0 / +67; W +1 / +68 |
| pick cut at foot | -343 / -276 | -67 / 0 | C –; F 0 / +67; W +1 / +68 |
| option taller than the window, its foot cut | -277 / -210 | -67 / 0 | C –; F 0 / +67; W +1 / +68 |
| pick cut at top | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| option taller than the window, its top cut | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| pick under header | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| button | -67 / 0 | -67 / 0 | C –; F 0 / +67; W +1 / +68 |
| button by key | -67 / 0 | -67 / 0 | C –; F 0 / +67; W +1 / +68 |
| slider | -67 / 0 | -67 / 0 | C –; F 0 / +67; W +1 / +68 |
| radio, moved to by arrow key | -67 / 0 | -67 / 0 | C –; F 0 / +67; W +1 / +68 |
| input cut at top | C +19 / +19; F +18 / +18; W 0 / 0 | +1 / +1 | C –; F 0 / 0; W 0 / 0 |
| textarea cut at top | C +36 / +36; F +16 / +16; W -67 / 0 | C +1 / +1; F 0 / 0; W -67 / 0 | C –; F 0 / 0; W 0 / +67 |
| input at foot | -67 / 0 | -67 / 0 | C –; F -67 / 0; W -67 / 0 |
| input in a scrolling box | -67 / 0 | -67 / 0 | C –; F 0 / +67; W 0 / +67 |

## Eight paragraphs added between them

| in use | `main` | branch | this change |
|---|---|---|---|
| text field | +174 / -365 | +174 / -365 | C –; F 0 / -539; W 0 / -539 |
| input, mouse moved off before typing | C +174 / -365; F –; W – | C +174 / -365; F –; W – | C –; F 0 / -539; W 0 / -539 |
| input, mouse moved off after typing | C +539 / 0; F –; W – | C +539 / 0; F –; W – | C –; F 0 / -539; W 0 / -539 |
| textarea | +119 / -420 | +119 / -420 | C –; F 0 / -539; W 0 / -539 |
| field in a widget (`lf-draft`) | +157 / -382 | +157 / -382 | C –; F 0 / -539; W 0 / -539 |
| Leaf's comment box in the page | +263 / -276 | +263 / -276 | C –; F 0 / -539; W 0 / -539 |
| picked option, whole in view | +161 / -378 | +161 / -378 | C –; F 0 / -539; W 0 / -539 |
| pick, mouse nudged on it | C +539 / 0; F –; W – | C +539 / 0; F –; W – | C –; F 0 / -539; W 0 / -539 |
| pick, mouse moved off | C +539 / 0; F –; W – | C +539 / 0; F –; W – | C –; F +539 / 0; W +539 / 0 |
| option picked by key | +161 / -378 | +161 / -378 | C –; F 0 / -539; W 0 / -539 |
| pick cut at foot | -343 / -882 | -343 / -882 | C –; F 0 / -539; W 0 / -539 |
| option taller than the window, its foot cut | -278 / -817 | +539 / 0 | C –; F 0 / -539; W 0 / -539 |
| pick cut at top | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| option taller than the window, its top cut | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| pick under header | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| button | +174 / -365 | +174 / -365 | C –; F 0 / -539; W 0 / -539 |
| button by key | +174 / -365 | +174 / -365 | C –; F 0 / -539; W 0 / -539 |
| slider | C +190 / -349; F +186 / -353; W +186 / -353 | C +190 / -349; F +186 / -353; W +186 / -353 | C –; F 0 / -539; W 0 / -539 |
| radio, moved to by arrow key | +181 / -358 | +181 / -358 | C –; F 0 / -539; W 0 / -539 |
| input cut at top | C +18 / +18; F +18 / +18; W 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| textarea cut at top | C +14 / +14; F +16 / +16; W +539 / 0 | C 0 / 0; F 0 / 0; W +539 / 0 | C –; F 0 / 0; W 0 / -539 |
| input at foot | +539 / 0 | +539 / 0 | C –; F +539 / 0; W +539 / 0 |
| input in a scrolling box | +174 / -365 | +174 / -347 | C –; F 0 / -539; W 0 / -539 |

## A version that changes nothing

| in use | `main` | branch | this change |
|---|---|---|---|
| text field | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| input, mouse moved off before typing | C 0 / 0; F –; W – | C 0 / 0; F –; W – | C –; F 0 / 0; W 0 / 0 |
| input, mouse moved off after typing | C 0 / 0; F –; W – | C 0 / 0; F –; W – | C –; F 0 / 0; W 0 / 0 |
| textarea | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| field in a widget (`lf-draft`) | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| Leaf's comment box in the page | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| picked option, whole in view | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| pick, mouse nudged on it | C 0 / 0; F –; W – | C 0 / 0; F –; W – | C –; F 0 / 0; W 0 / 0 |
| pick, mouse moved off | C 0 / 0; F –; W – | C 0 / 0; F –; W – | C –; F 0 / 0; W 0 / 0 |
| option picked by key | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| pick cut at foot | -343 / -343 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| option taller than the window, its foot cut | -278 / -278 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| pick cut at top | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| option taller than the window, its top cut | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| pick under header | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| button | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| button by key | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| slider | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| radio, moved to by arrow key | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| input cut at top | +18 / +18 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| textarea cut at top | C +14 / +14; F +16 / +16; W 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| input at foot | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| input in a scrolling box | C -18 / 0; F -18 / 0; W 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |

## Four paragraphs added above the window

| in use | `main` | branch | this change |
|---|---|---|---|
| text field | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| input, mouse moved off before typing | C 0 / 0; F –; W – | C 0 / 0; F –; W – | C –; F 0 / 0; W 0 / 0 |
| input, mouse moved off after typing | C 0 / 0; F –; W – | C 0 / 0; F –; W – | C –; F 0 / 0; W 0 / 0 |
| textarea | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| field in a widget (`lf-draft`) | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| Leaf's comment box in the page | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| picked option, whole in view | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| pick, mouse nudged on it | C 0 / 0; F –; W – | C 0 / 0; F –; W – | C –; F 0 / 0; W 0 / 0 |
| pick, mouse moved off | C 0 / 0; F –; W – | C 0 / 0; F –; W – | C –; F 0 / 0; W 0 / 0 |
| option picked by key | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| pick cut at foot | -344 / -344 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| option taller than the window, its foot cut | -278 / -278 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| pick cut at top | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| option taller than the window, its top cut | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| pick under header | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| button | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| button by key | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| slider | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| radio, moved to by arrow key | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| input cut at top | C +18 / +18; F +18 / +18; W 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| textarea cut at top | C +14 / +14; F +16 / +16; W 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| input at foot | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| input in a scrolling box | C 0 / 0; F 0 / 0; W -18 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |

## Two paragraphs added inside the option, after its title

| in use | `main` | branch | this change |
|---|---|---|---|
| picked option, whole in view | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| pick, mouse nudged on it | C 0 / 0; F –; W – | C 0 / 0; F –; W – | C –; F 0 / 0; W 0 / 0 |
| pick, mouse moved off | C 0 / 0; F –; W – | C 0 / 0; F –; W – | C –; F 0 / 0; W 0 / 0 |
| option picked by key | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| pick cut at foot | -478 / -478 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| option taller than the window, its foot cut | -278 / -278 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| pick cut at top | -135 / 0 | -135 / 0 | C –; F -135 / 0; W -135 / 0 |
| option taller than the window, its top cut | -135 / 0 | -135 / 0 | C –; F -135 / 0; W -135 / 0 |
| pick under header | -135 / 0 | -135 / 0 | C –; F -135 / 0; W -134 / +1 |
| input in a scrolling box | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |

## Two paragraphs added below the control

| in use | `main` | branch | this change |
|---|---|---|---|
| text field | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| input, mouse moved off before typing | C 0 / 0; F –; W – | C 0 / 0; F –; W – | C –; F 0 / 0; W 0 / 0 |
| input, mouse moved off after typing | C 0 / 0; F –; W – | C 0 / 0; F –; W – | C –; F 0 / 0; W 0 / 0 |
| textarea | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| field in a widget (`lf-draft`) | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| Leaf's comment box in the page | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| picked option, whole in view | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| pick, mouse nudged on it | C 0 / 0; F –; W – | C 0 / 0; F –; W – | C –; F 0 / 0; W 0 / 0 |
| pick, mouse moved off | C 0 / 0; F –; W – | C 0 / 0; F –; W – | C –; F 0 / 0; W 0 / 0 |
| option picked by key | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| pick cut at foot | -343 / -343 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| option taller than the window, its foot cut | -278 / -278 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| pick cut at top | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| option taller than the window, its top cut | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| pick under header | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| button | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| button by key | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| slider | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| radio, moved to by arrow key | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| input cut at top | C +18 / +153; F +18 / +152; W 0 / +135 | 0 / +135 | C –; F 0 / +135; W 0 / +135 |
| textarea cut at top | C +35 / +170; F +36 / +171; W -134 / +1 | C +35 / +170; F +36 / +171; W -134 / +1 | C –; F 0 / +135; W 0 / +135 |
| input at foot | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| input in a scrolling box | 0 / 0 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |

## A stylesheet that narrows the column

| in use | `main` | branch | this change |
|---|---|---|---|
| text field | +174 / -261 | +174 / -261 | C –; F 0 / -435; W 0 / -435 |
| input, mouse moved off before typing | C +174 / -261; F –; W – | C +174 / -261; F –; W – | C –; F 0 / -435; W 0 / -435 |
| input, mouse moved off after typing | C +462 / +27; F –; W – | C +462 / +27; F –; W – | C –; F 0 / -435; W 0 / -435 |
| textarea | +119 / -316 | +119 / -316 | C –; F 0 / -435; W 0 / -435 |
| field in a widget (`lf-draft`) | +157 / -278 | +157 / -278 | C –; F 0 / -435; W 0 / -435 |
| Leaf's comment box in the page | +263 / -9 | +272 / 0 | C –; F 0 / -272; W 0 / -272 |
| picked option, whole in view | +161 / -220 | +161 / -220 | C –; F 0 / -381; W +1 / -380 |
| pick, mouse nudged on it | C +408 / +27; F –; W – | C +408 / +27; F –; W – | C –; F 0 / -381; W +1 / -380 |
| pick, mouse moved off | C +408 / +27; F –; W – | C +408 / +27; F –; W – | C –; F +408 / +27; W +408 / +27 |
| option picked by key | +161 / -220 | +161 / -220 | C –; F 0 / -381; W +1 / -380 |
| pick cut at foot | -669 / -1158 | -669 / -1158 | C –; F 0 / -490; W +1 / -488 |
| option taller than the window, its foot cut | -278 / -441 | +163 / 0 | C –; F 0 / -163; W +1 / -162 |
| pick cut at top | -109 / 0 | -109 / 0 | C –; F -109 / 0; W -108 / +1 |
| option taller than the window, its top cut | C -299 / +27; F -272 / +54; W -298 / +28 | C -299 / +27; F -272 / +54; W -298 / +28 | C –; F -272 / +54; W -298 / +28 |
| pick under header | 0 / +54 | 0 / +54 | C –; F 0 / +54; W 0 / +54 |
| button | +174 / -261 | +174 / -261 | C –; F 0 / -435; W +1 / -434 |
| button by key | +174 / -261 | +174 / -261 | C –; F 0 / -435; W +1 / -434 |
| slider | C +190 / -245; F +186 / -249; W +186 / -249 | C +190 / -245; F +186 / -249; W +186 / -249 | C –; F 0 / -435; W +1 / -434 |
| radio, moved to by arrow key | +182 / -199 | +182 / -199 | C –; F 0 / -381; W +1 / -380 |
| input cut at top | C +770 / +770; F +770 / +770; W +1 / +1 | 0 / 0 | C –; F 0 / 0; W 0 / 0 |
| textarea cut at top | C +35 / +35; F +36 / +36; W +1 / +1 | 0 / 0 | C –; F 0 / 0; W +1 / +1 |
| input at foot | +680 / +27 | +680 / +27 | C –; F +680 / +27; W +680 / +27 |
| input in a scrolling box | +173 / -99 | +173 / -99 | C –; F -235 / -435; W -235 / -435 |

Rows to read with care:

- **pick, mouse moved off**: the pointer has gone elsewhere since the press, so the words
  stay the place, as on `main`.
- **input at foot**: the field stands half behind the floating panel, which
  `focusPlace` counts as out of sight, so the words stay the place, as on `main`.
- **an option cut at its top, or under a sticky header**: the first line in view is inside
  the option, so its text holds and its top moves.
- **below** with a control cut at its top: the first whole line in view is under the added
  words, so it moves by their height everywhere.
