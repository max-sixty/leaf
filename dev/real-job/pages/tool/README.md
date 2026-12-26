# The holiday house, on a phone

"Three families are sharing a holiday house, and not everyone comes for every night. Make me
something for my phone that works out what each family owes as I change who comes when."

The folder held one note, `house.txt`: the house, the dates, the money, the rules for
sharing it, and who comes when. `truth.md` was written before the first run. Leaf is
`1fe9959d0d`; what this file quotes from it had not changed on `main` by the time of writing.

**In short.** Leaf's page was the better one for this person, both times: it was filled in
from the note, and three taps gave the right amounts. The plain page was a blank calculator,
because neither plain session looked in the folder. Leaf's page lost on four things: it came
about a minute later, it cost about 1.8 times as much, it had no way to send the result, and
it didn't open on the phone it was asked for.

## The two pairs

Leaf / plain in each cell.

|                                                            | First pair                                                                                       | Second pair                                                                                                               |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------- |
| Seconds until the first true, useful line                  | 149 (chat, with the amounts) / none: a blank form from 85                                        | 149 (page) / none: a blank form from 78                                                                                   |
| Seconds until the page could be opened                     | 146 / 85                                                                                         | 149 / 78                                                                                                                  |
| Seconds until the session stopped                          | 149 / 111                                                                                        | 153 / 107                                                                                                                 |
| Dollars                                                    | 0.83 / 0.44                                                                                      | 0.79 / 0.45                                                                                                               |
| False statements                                           | 0 of 31 / 0 of 10                                                                                | 0 of 22 / 0 of 6                                                                                                          |
| Words on arrival, chat included                            | 467 / 637                                                                                        | 464 / 608                                                                                                                 |
| Words in all                                               | 481 / 793                                                                                        | 469 / 623                                                                                                                 |
| Screens to scroll before the first thing needed            | 0 / 0                                                                                            | 0 / 0                                                                                                                     |
| Presses that did nothing or were made twice, seen and told | 1, 2 / 0, 3                                                                                      | 1, 2 / 0, 1                                                                                                               |
| Job done, of four steps                                    | 3, could not send / 2, and two partly: amounts and message £40 a family short                    | 3, could not send / 0, and two partly: no amounts                                                                         |
| The same, by a second person who had the note              | not run                                                                                          | 3, could not send / 2, and two partly: £40 a family short                                                                 |
| Readers who chose it                                       | 0 / 4, all strongly                                                                              | 0 / 4, all strongly                                                                                                       |
| Readers who had also read the note                         | 4 / 0, all strongly                                                                              | 4 / 0, all strongly                                                                                                       |
| Which the person would use, and why                        | Leaf, clearly: "filled in with my own house and gave the full, correct amounts after three taps" | Leaf, strongly: "told me what each family owes after the changes; A showed only dashes". The second person: Leaf, clearly |

**My check of the marks.** The checker marked seven statements false, and I count none of
them. Six are the starting values of the plain pages' blank forms ("Family A has 2 people on
seven nights from Dec 26"). One is Leaf's "Sam, 16, is counted as a child", which the page
gives as its assumption, with a switch beside it.

**Why there are eight readers a pair.** The four readers the plan asked for aren't told that
there was a folder. They took the names and prices from the note for inventions ("somebody
else's holiday") and chose the blank calculator for that. I ran four more who had the note's
words, and all four chose the other way. The first four answer "which would you rather get if
you had given Claude nothing", which isn't what happened. Both sets are kept
(`readers.json`, `readers-told.json`).

**Why there are two people in the second pair.** I had left the booking's details out of what
the person was given. The first pair's person met Leaf's page first and read them there; the
second pair's met the blank form first and had nothing to type into it. The row holds that
person's record. `person-told.json` is a second person, who had the note.

## What made Leaf's page worse, most costly first

### 1. The page is held back for about a minute after it is written. (b, and a)

Both sides had written their page at about the same time: 89 s and 92 s with Leaf, 85 s and
78 s without. The plain page could be opened at that moment. Leaf's address came 57 s later
both times. In that minute the sessions ran `leaf page check` twice, served a trial copy,
drove it with a script of their own, looked at pictures and stopped the copy. The first
session then shortened two labels. The second changed "none" to "clear" and "Set
everyone" to "Whole family"; its last check still listed one piece of advice, "past-column",
which it left.

`skills/leaf/SKILL.md`, "Check and review", asks for this order:

> Before the first handoff, run `leaf page check <page>`, fix every failure, and open the
> picture it saves

> So try its controls on a copy of the page's directory, made before you serve the page:
> `leaf server start <copy> --lifetime persistent`, then `leaf server stop <copy>`.

The plain sessions tried their controls too, but after the page was on disk, and all
their commands took 5 to 8 s against 39 to 41 s with Leaf.

**Take out:** the words "Before the first handoff" and "made before you serve the page", for a
page the user is waiting for. Serve it, give the address in a line, then check it. The same
file already has a review of code served after one check, with its work still to come ("send
its URL in one short line"). What it risks: the user may see the labels change once.

### 2. No way to send the result, both times. (d, and b)

All three people who used a Leaf page looked for a way to send the amounts, opened the leaf
button and its menu, found only "Copy link", and tried selecting a total, which offered a
comment. Then they asked in the chat for a button. Both plain pages had a button for it ("Copy a summary to send",
"Send the totals").

The request doesn't mention sending, so leaving it out is Claude's own choice. But it went the
same way twice on each side, so I think Leaf has a hand in it, though the transcripts don't
prove that. Leaf's instructions for authors never mention copying or sharing a result: I found
nothing about it in `skills/leaf/`, `browser/registry.json` or the packages' instructions.
What they do describe is a press that sends the choices to the agent, as `lf-playground`,
which both pages use, does (`packages/playground/registry.json`).

**An ordinary copy button would also have failed on the phone. (a)** Leaf serves plain HTTP. On
any address but this computer's own, a browser then gives the page no `navigator.clipboard`
and no `navigator.share`. I served the smallest page with one button:

```html
<button onclick="navigator.clipboard.writeText('Priya owes £259')">
  Copy the result
</button>
```

`leaf page check` found nothing wrong with it. Opened with `--host` and the machine's network
address, a press raised "Cannot read properties of undefined (reading 'writeText')" and the
page showed nothing. Leaf's own copy buttons know this and work around it
(`browser/runtime/transport/copy-control.ts`: "Plain HTTP on a machine name has no Clipboard
API"), but nothing tells an author.

Nothing here can be taken out. The least to add is a sentence where the guide says what a page
is for: a result the user will pass on needs a button that copies it in words. It should name
Leaf's own copy control, since the plain one fails.

### 3. The page asked for a phone opens only on the computer. (a and c)

Both chats say so, in bold in the first, and ask leave to open Leaf to the network. The user
has to answer, at the computer, before the phone shows anything.

`skills/leaf/references/serving-pages.md`, "Unreachable URLs and `--host`", is the reason:

> That opens every Leaf page this computer serves to that network, where anyone who gets the
> link can read them all and act on them as the user, so ask first.

The author did as told. The plain page is hard to get onto a phone too: both plain chats say
to send yourself the file, and that an iPhone may only preview it. So part of this is what any
page costs, but the plain file can be sent and Leaf's link can't.

**Take out:** the reason for asking. One key opens every page on the machine; if a link opened
only its own page, there would be little left to ask about. That changes what Leaf promises
about its address, so it is the maintainer's choice.

**The question is then asked twice.** The chat had asked it. Leaf's check at the end of the
turn asked it again on the page (`server/agents/turn-end-check.md`: "List every ask that those
rules put in Questions if the agent left it to the user"), at about 5 cents and 5 to 6 s a
page. It is behind the badge on the leaf button, on a page the phone can't open until it is
answered. Nobody answered it. It could be left out where the answer is what lets the user open
the page.

### 4. The leaf button covers the page's own boxes. (a)

On the first screen it covered Priya's lot's "Sun 15" heading in the first pair and Sam's
Sunday box in the second. All three people named it, and so did two
of the second pair's told readers. Scrolling clears
it, except at the foot of a page, where nothing is left to scroll.
`browser/styles/floating-panel.css` says why: "one box over the foot of the page, which keeps
no room for it".

`covered.html.txt` is the smallest page that shows it: a list of names with a tick box at the
right. Scrolled to its end on a 390 by 844 phone, the last box is under the button, and a tap
in the middle of that box lands on the button (`covered-at-the-foot.png`). `leaf page check`
found nothing.

**Take out:** the rule that the button takes no room. On a phone, space for it below the last
line would let every control be scrolled clear. It would still cover things in passing.

### 5. It cost 1.8 times as much. (b)

About 38 cents more in the first pair and 34 in the second. Loading the skill and reading its
guides came to about 21 cents each time, before a line of the page was written. The rest is
the longer conversation being sent again at each step of the checks in cause 1, and 5 cents
for the check at the turn's end. Cause 1's cut would save some of it; shorter guides would
save more.

### Smaller, and Claude's own (d)

In the second pair, "Priya isn't sure about Sunday yet" stayed after Priya's Sunday was
changed, and Sam's row doesn't say "half share" as the other children's do.

## What Leaf's page had that the plain one didn't

- **Used, and what decided it:** the family's own names, nights, prices and rules, already
  filled in. This isn't a feature of Leaf. Both Leaf sessions listed the folder while they were
  reading Leaf's guides; both plain sessions wrote the whole page without one look. The plain
  person needed about 50 presses and entries, over two and a half to three minutes, to do what
  took three taps.
- **Used:** the old amount or the difference beside each new one, and the night-by-night table
  in the second pair.
- **Opened, and no help:** the leaf button's panel and its menu, by everyone.
- **Not touched by the people:** comments, the question about the phone, tasks, versions, the
  copied link, the reset button.

## What I would distrust

- **Leaf's win here rests on the folder.** Tell the plain session the note is there, or have
  it look once, and the gap may go. Two of two is a pattern, not a proof.
- **The first four readers' verdict**, for the reason above. "Readers: 0 / 4" is true and
  misleading.
- The last words of the two requests differ, as the plan has it ("Make it a Leaf page", "Make
  it an HTML page I can open in my browser").
- "Could be opened" flatters the plain page: its file's name shows as it is written, before
  the agent has tried it or said it is ready.
- In four of the eight first readers' windows the phone's back button left the Leaf page
  blank, a fault of the rig (since mended; not run again). All four had already seen the
  whole page. These readers' copies also said that Claude was away, which was the rig too.
- Two runs a side. One model made every page, read them, played the person and marked the
  statements, and the readers' reasons are close to word for word the same.
- No real phone was used. The windows are 390 by 844 in Chromium, and "sent" means that words
  were copied or a share sheet asked for.
