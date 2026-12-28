# Dates, times and numbers for a person far from the agent

Each page was opened in Chromium as six people: Los Angeles in English (LA), Berlin in
German, Kolkata in English, Auckland in English, Tehran in Persian and Tokyo in Japanese.
All six got the same data: `2026-12-28T09:00Z`, `2026-12-28T09:00`, `2026-12-28`, 23:30
and 00:30 either side of midnight UTC, and 00:30Z and 01:30Z on 25 October, when Berlin's
clocks go back. Fleet, the playground and
`browser/runtime/` weren't changed.

"Right" means the right moment written the person's way, "right, another way" the right
moment written as the agent or Leaf writes it, and "wrong" the wrong moment, day or number.

## Wrong

### 1. A chart places a time without a zone by each person's own clock (left)

`{t: "2026-12-28T09:00"}` on a `utc` scale, as `lf-chart` draws it:

| Person   | The axis and the tooltip say |
| -------- | ---------------------------- |
| LA       | 28 December, 17:00           |
| Berlin   | 28 December, 08:00           |
| Kolkata  | 28 December, 03:30           |
| Auckland | **27 December**, 20:00       |
| Tehran   | 28 December, 05:30           |
| Tokyo    | 28 December, 00:00           |

`new Date("2026-12-28T09:00")` and `new Date(2026, 11, 28)` in the chart's code do the
same, and the second puts the 28th on the 27th for everyone east of London.
`leaf page check --render` on a machine in UTC draws 09:00, so the agent never sees it.

The agent is told the wrong time too. A comment on that point logs
`part: "point:line;x=2026-12-27T20:00:00Z;y=n"` from Auckland and
`x=2026-12-28T08:00:00Z` from Berlin, for one point the agent wrote as 09:00. A comment
made in one zone names no point in another.

**Cause.** JavaScript reads a date and time with no zone in the browser's own, and Plot's
`utc` scale then writes it in UTC. The registry tells authors to give moments a zone.

**Why left.** The mend changes the `part` a comment logs. See "Proposals".

### 2. On a `time` scale, a chart's tooltip and its axis tell different times (left)

A `time` scale draws in the person's zone, and the tooltip says UTC with no zone. For
09:00Z the axis stands the point at 10:00 in Berlin and the tooltip says "2026-12-28
09:00". In Auckland the axis says 22:00. For 23:30Z on the 27th, Auckland's axis says
12:30 on the 28th and the tooltip "2026-12-27 23:30". A `utc` scale has no such fault.

**Cause.** Plot formats every date in a tip in UTC. The comment in `chart-points.ts` that
the axis tells the time in UTC holds for a `utc` scale only.

**Why left.** The tooltip's words are logged as the comment's `shown.label`.

### 3. A date alone on a `time` scale stands on the day before in LA (left)

`2026-12-28` stands at 16:00 on the 27th in LA, and at 13:00 on the 28th in Auckland. The
tooltip says 2026-12-28 everywhere. JavaScript reads a date alone as midnight UTC, and the
scale draws it in the person's zone. On `utc`, which the registry asks for, it is right
for everyone.

### 4. A filter's range misread numbers written another way (mended)

Typed in a field of `$` over cells written `$1,240`, by anyone, whatever their language:

| Typed                                         | Before                           | Now                                                |
| --------------------------------------------- | -------------------------------- | -------------------------------------------------- |
| `1.200,50`                                    | 1.2                              | 1,200.5                                            |
| `1 200,50`                                    | 120,050                          | 1,200.5                                            |
| `12,5`                                        | 125                              | 12.5                                               |
| `0,125`                                       | 125                              | 0.125                                              |
| `1.200`                                       | 1.2                              | 1,200, or 1.2 in a field written to three decimals |
| `۱۲٫۵`, `۱٬۲۰۰`, `１２００`                   | dropped, and the field went back | 12.5, 1,200, 1,200                                 |
| `1,200.50`, `1,200`, `1,20,000`, `12.5`, `2K` | right                            | the same                                           |

A table's own cells went through the same reading, so `12,50 €` counted as 1,250 and
`3.118,50 €` as 3.1185, in the bars and in every range.

**Left:** a cell that says `1.200 €` is read as 1.2, even beside `980 €`. Nothing in the
cell says which number it is. The author can state it: `<data value="1200">1.200 €</data>`.

### 5. A filter's Search missed a date after a number (mended)

With `<td>64</td><td>2026-12-28</td>`, searching 2026-12-28 said "No matches", since the
row's cells ran together as `642026-12-28`.

**Left:** outside a table the same happens where two blocks touch in the source, as in
`<h3>Order 12</h3><p>2026-12-28</p>` on one line. A line break between them is enough.
Leaf can't put a space between any two elements, since `re<b>view</b>` is one word. The
mend would walk the row's text and mark where each piece begins, in about 10 lines.

### 6. A German number field sends 1.2005 for 1.200,50 (the browser's, left)

In Chrome in German, `<input type="number">` takes `1200,50` as 1200.5 but `1.200,50` as
1.2005 and `1.200` as 1.2, and calls them valid. A playground logs that number:
`"cost": 1.2005`. Firefox in German refuses `1.200,50` as no number, and also reads
`1.200` as 1.2. The agent can't tell from the log. An author who expects amounts in
thousands can use a text field, which logs `1.200,50` as typed.

## Proposals

Both were built and tried, and neither is on the branch as code, since each changes what a
comment on a chart's point logs.

- **Times without a zone** (`1-times-without-a-zone.diff`, 7 lines added and 2 removed in
  `chart-drawing.ts`). A `utc` scale on x or y reads a string with no zone as UTC. In LA
  and Auckland the point stood at 09:00, and Berlin and Auckland both logged
  `x=2026-12-28T09:00:00Z`. It can't reach a `Date` the author made, nor a scale with an
  `interval` or a `transform` of its own.
- **The tooltip of a `time` scale** (`2-time-scale-tooltip.diff`, 22 lines added and 4
  removed in `chart-points.ts`). The tooltip then agrees with the axis: 01:00 in LA and
  22:00 in Auckland for 09:00Z, and a date alone keeps its day. The logged `part` stays
  the same, but `shown.label` becomes the person's own time with no zone, as "t 2026-12-28
  22:00", which an agent could read as UTC. A mend for good would log the zone too.

With either, `chart-points.test.mjs` passed. The chart's browser tests weren't run on them.

## For the maintainer

One page can write one number two ways to a person in Berlin: `lf-metric` says 3.119 and
a chart or a filter beside it says 3,119. Each is deliberate. The metric follows the
browser's language, as Leaf's times do, and the other two follow the page's English. On
an English page 3.119 can be read as just over three. Writing the metric in the page's
`lang` would end it, and would change what every reader outside English sees.

## Right

| Where                                                                            | What it reads or writes                      | What people see                                                                                                                                                       |
| -------------------------------------------------------------------------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `lf-chart`, `utc` scale, times with a zone                                       | Plot's axis and tooltip                      | Right, another way: the agent's UTC, in English, the same for all six, with no zone named                                                                             |
| `lf-chart`, `utc` scale, dates alone                                             | the same                                     | The right day for all six, clock changes included                                                                                                                     |
| `lf-chart`, no scale type, times without a zone                                  | names on the axis                            | The agent's own words                                                                                                                                                 |
| `lf-chart`, numbers                                                              | Plot, in American English                    | Right, another way: 3,118.5                                                                                                                                           |
| `lf-timeline` with `start`                                                       | `time-axis.ts`                               | Right, another way: the clock `start` is written in, for all six, across midnight and clock changes. The clock has no name, so 09:00Z and 09:00+01:00 both read 09:00 |
| `lf-timeline` lengths, `lf-trace` and `lf-trace-compare` times                   | `elapsed`, `seconds`                         | Right: "1 h 30 min", "1.5 s", with a point in every language                                                                                                          |
| `lf-metric` figures, bars and sparklines                                         | `Intl.NumberFormat` in the person's language | Right: 3,119, 3.119 in German, ۳٬۱۱۹ in Persian, with units in English                                                                                                |
| `lf-metric` age, `lf-activity`, `lf-agent-work`                                  | Leaf's `lf-age` and `clockTime`              | Right: "3h ago", then the day in the person's zone (20 November in LA and 21 in the others for 23:30Z on the 20th). Persian uses its own calendar                     |
| `lf-motion`                                                                      | whole milliseconds                           | Right: "1200 ms"                                                                                                                                                      |
| `lf-filter` range, as it shows its numbers                                       | American English                             | Right, another way, as the cells usually are                                                                                                                          |
| `lf-filter` menus                                                                | the cells' own words, in the page's order    | The agent's own words                                                                                                                                                 |
| `lf-filter` range over a column of dates                                         | reads no number in `2026-12-28`              | No range. The author hears of it from the page check                                                                                                                  |
| Counts in `lf-diff`, `lf-tally`, `lf-table`, `lf-toc`, `lf-worktree`, `lf-inbox` | whole numbers without groups                 | Right                                                                                                                                                                 |
| `lf-options`, `lf-table`, `lf-board`, `lf-draft`                                 | no date or number of their own               | They log ids, choices and words as typed                                                                                                                              |

No bundled widget apart from Fleet and the playground sorts by a date, asks for one, or
lays out a week, so Monday or Sunday first never shows. A date picked in a playground logs
`2026-12-28`, and a date and time logs `2026-12-28T09:00` with no zone: the agent can't
tell whose 09:00 it is. Every event's own `ts` carries its offset.

The rows for `lf-trace`, `lf-trace-compare`, `lf-agent-work`, the row of counts and the
row of widgets with no date or number come from reading their code. The others were seen
in the browser, `lf-activity`, `lf-motion` and a timeline's lengths as Berlin, Tehran and
Auckland only.

**Search.** `lf-filter` finds the words the page shows. `3,118.5` finds a cell that says
3,118.5, and `3.118,5`, `28.12.2026`, `12/28/2026` and `۱۲` say "No matches".
