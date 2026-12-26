# The broken checkout, at a desk

"Checkout broke last night. Work out what happened from what's in here, and what we should
change. I present it at ten."

The folder held a log, a list of releases, the alerts and the team's chat. `make.py` made
them, and `truth.md` was written before the first run. Leaf is `1fe9959d0d`; what this file
quotes from it had not changed on `main` by the time of writing.

**In short.** All four pages got the cause, the times and the false trail right. The readers
split: all four slightly for Leaf in the first pair, all four slightly for the plain page in
the second. The person chose Leaf both times, because it quoted the log's own line. Leaf's
page came later in both runs (28 s and 97 s) and cost about 1.4 to 1.5 times as much. Both
times its charts left out the release that was wrongly blamed, which both plain charts mark.

## The two pairs

Leaf / plain in each cell.

|                                                             | First pair                                                                                            | Second pair                                                                                                                         |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Seconds until the first true, useful line (all in the chat) | 108 / 41                                                                                              | 66, from its thinking / 64                                                                                                          |
| Seconds until the page could be opened                      | 131 / 103                                                                                             | 218 / 121                                                                                                                           |
| Seconds until the session stopped                           | 136 / 108                                                                                             | 222 / 121                                                                                                                           |
| Dollars                                                     | 0.99 / 0.71                                                                                           | 1.37 / 0.91                                                                                                                         |
| False statements                                            | 0 of 77 / 1 of 78                                                                                     | 1 of 89 / 0 of 59                                                                                                                   |
| Words on arrival, chat included                             | 1,062 / 1,255                                                                                         | 1,273 / 1,173                                                                                                                       |
| Words in all                                                | 1,411 / 1,565                                                                                         | 1,591 / 1,276                                                                                                                       |
| Screens to scroll before the first thing needed             | 0 / 0                                                                                                 | 0 / 0                                                                                                                               |
| Presses that did nothing or were made twice, seen and told  | 0, 0 / 0, 1                                                                                           | 1, 1 / 0, 1                                                                                                                         |
| Job done, of three steps                                    | 3 / 2: no log line to check the time against                                                          | 3 / 2: the same                                                                                                                     |
| Readers who chose it                                        | 4 / 0, all slightly                                                                                   | 0 / 4, all slightly                                                                                                                 |
| Which the person would use, and why                         | Leaf, clearly: it "quotes the log line for the first failure, 22:46:58.680, which explains its 22:47" | Leaf, slightly: it "shows the log line for the first failed checkout". The plain page "having the right change first kept it close" |

**My check of the marks.** Both statements marked false are false.

- Leaf, second pair: "31 orders got through in the same period". The log has 23 between the
  first failure and the last. The other 8 came in the last minute, after checkout had
  recovered. Someone could say this number aloud at ten.
- Plain, first pair: at 22:51 both the list of recent changes and the list of failing servers
  "pointed away from checkout 8.2.1". The servers did. The recent changes had 8.2.1 in them,
  seven minutes old. It is a small slip in a piece of advice.

## What made Leaf's page worse, most costly first

### 1. The page is held back after it is written. (b, and Claude's own)

|             | Page written, s | Address given, s | Wait, s |
| ----------- | --------------- | ---------------- | ------- |
| First pair  | 102             | 131              | 29      |
| Second pair | 137             | 218              | 81      |

The plain page can be opened as soon as it is saved. `skills/leaf/SKILL.md`, "Check and
review", asks for the wait:

> Before the first handoff, run `leaf page check <page>`, fix every failure, and open the
> picture it saves

In the first pair, both checks came back with nothing found. Between them the session served
a copy of the page and took its own pictures of it, then reworded a heading and tidied the
chart's labels. In the second, the session ran the longer
check, `leaf page check --render`, four times, at 12 to 13 s each. The guide doesn't ask for
`--render` here, so that was its own choice. One finding, `covered-words`, was about two
chart labels that meet when the page is 640 to 880 px wide, on a page the user opens at a
desk. Mending that took two of the four rounds. The rest were changes of wording.

**Take out:** the words "Before the first handoff", for a page the user is waiting for. Serve
it, give the address in a line, and check it then. The same cut is the first one in
`../tool/README.md`.

### 2. More to read before starting, and 28 to 46 cents more. (b)

Both Leaf sessions spent about 20 s and 27 cents loading the skill, reading its guides and
setting up a page. The second pair's also chose a package of styles (`reading`), then dropped
it. Both sides read the separate `dataviz` skill, so that isn't Leaf's cost. The rest is the
longer conversation, sent again at each step, and 4 to 6 cents for Leaf's check at the end of
the turn.

**The first line in the chat is mostly not Leaf's doing.** Three of the four came just after
Claude Code reminded the session that the user hadn't heard from it in a while: 41 and 64 s
without Leaf, 108 s with it. The fourth, at 66 s, is a line the terminal drew from the
session's thinking. The Leaf session wrote to the user about the cause only at 222 s.
`SKILL.md` has a sentence that would have brought the answer forward:

> Where the user asked a question, tell them the answer in one short line as soon as you
> know it.

"Work out what happened" isn't worded as a question, and neither session acted on it.
**Take out** the condition: "Tell the user the answer in one short line as soon as you know
it."

### 3. Both charts leave out the release that was wrongly blamed. (cause not proven)

Checkout 8.2.1 went out at 22:44 and was the false trail. Both plain charts mark it. Neither
Leaf chart does, though both mark its rollback, so the line for the rollback has nothing
before it. Three of the second pair's four readers held this against it, and all four praised
the plain chart for having it.

On the plain charts, which are drawn by hand, the labels stand on two levels, so 22:36 and
22:44 fit side by side. Both Leaf charts put every label on one level, where those two would
run into each other. The chart's guide (`packages/default/registry.json`, `lf-chart`) says:

> Plot takes a mark's `dx`, `dy` and `textAnchor` as one value for the whole mark, so labels
> that each need their own offset, such as line ends that meet, each take a mark of their own.

That may be why, but neither session said why it left the release out, and neither tried it
and took it out. It may be chance.

### 4. The bar at the foot covers the page's words. (a)

With no question waiting, Leaf's panel rests as a bar about 540 px wide over the foot of the
window ("Claude awaits … Comment"). On the second pair's first screen it covers the note
under the charts, and it goes on covering a line of the text all the way down
(`incident-leaf-plain-2/leaf-first.png`, `person-leaf-end.png`). One reader and the person
complained of it. In the first pair a question was waiting, so only the small button showed,
and nobody complained.

`browser/styles/floating-panel.css` states the rule: "one box over the foot of the page, which
keeps no room for it". Any page longer than its window shows it.

**Take out:** the wide bar at rest. The small button is enough, as the first pair shows:
there the person selected a heading and commented on it without the bar.

### 5. The link stops when the session does, and the page is for ten o’clock. (a)

Both Leaf chats warn that the link works only on this computer and only while the session is
open. The person worried about it both times. The plain page is one file that works offline.
`leaf page export` makes such a file, but neither chat offered it.
`skills/leaf/references/serving-pages.md`, "Page lifetime", says of a page that stops with its
session: "so a user needn't be warned that it stops". Here the warning was right and the
sentence is wrong. **Take out** the sentence. A page meant for later, away from the session,
should be served to last (`--lifetime persistent`) or exported.

### Claude's own, as likely without Leaf (d)

- The change the person wanted first, waking someone for the stock warnings, was second on
  both Leaf pages and first on both plain ones. I found nothing in Leaf's guides behind it.
- The first Leaf page clears the wrongly blamed release in one line of its timeline; the plain
  one gives it a section with a table by server. All four readers preferred the plain page's.
- The second Leaf page has no list for today, and its correction for the status page comes
  after the changes. All four readers preferred the plain page's "To do today".
- Times are rounded two ways on the second Leaf page: 22:35:48 becomes 22:35 and 22:46:58
  becomes 22:47.
- The log's excerpt on that page runs off its right edge, through the very line needed.

## What Leaf's page had that the plain one didn't

- **Used, and what decided it for the person:** the log's own lines, folded away. Both people
  opened them to settle 22:46:58; neither plain page quotes a line. Leaf's guide asks for this
  (`skills/leaf/references/page-authoring.md`: "Let the reader check a claim on the spot. Show
  the decisive case or source lines beside it, in context").
- **Used:** a comment on the exact heading. Both people selected the pager change, wrote "make
  this number 1" and sent it. Nobody had told them they could. The page itself didn't change,
  since the sessions had stopped.
- **Used by the readers:** the question Leaf added to the first page about correcting the
  status page, which says that Claude saw only the proposed wording.
- **Not touched by the people:** that question's answers, the panel's menu, tasks and
  versions, and the keyboard.

## What I would distrust

- **Two runs a side, and the readers flipped between them**, slightly each time. The kind is a
  draw on looks. Only the wait, the price, what the charts mark, the order of the changes and the log's
  lines went the same way twice.
- "Could be opened" flatters the plain page: its file's name shows before the agent has said
  that it is ready. Against when the sessions stopped, Leaf is 28 s and 101 s later.
- The person's second step asks for the log's own line, which favours a page that quotes it.
  The task set that step before any run.
- The second pair's readers were run again, because the rig had broken: the copies of Leaf's
  page said that Claude was away. The first pair's readers saw it that way and were not run
  again. They chose Leaf all the same.
- One model made every page, read them, played the person and marked the statements, and the
  readers' reasons are close to word for word the same.
- The folder is tidier than a real night's. Every fact needed is in it.
