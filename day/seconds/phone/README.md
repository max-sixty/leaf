# "Comment…" in a phone's open panel: the plan, written before any page

Four requests new to this branch (`concert-order`, `gym-letter`, `jumper-size`, `mot-sheet` in `requests/`), each read on a phone by someone who comes away wanting to say something. Their right answers and what each person wants to say are in `requests/index.json` and `requests/beforehand.json`.

One Leaf page each, written from `main` at 6b224fe36. Both sides serve that same page: `main` at 6b224fe36, and `hc/phone-says-comment` at 5d1a9d37e, which is one commit on it. Two people a page a side, told what round two's were told, in an order drawn by a seed, both sides next to each other.

How each count is made, from the steps alone:

- **Began to look:** the first step after the answers that presses, hovers or marks anything, or that names Leaf's own surfaces. Scrolling and looking don't count.
- **Found it by themselves:** typed words went into a box on the page and were sent.
- **Seconds to the first typed word:** from the moment that first step arrived to the moment the first typing step arrived. Also given from the answers, which needs no judgement.
  And from the first press on one of Leaf's own surfaces or the first try at marking words, since a press on the page may be reading on.
- **Through Menu:** a press on Leaf's Menu before the first typed word.
- **Gave up:** what they came to leave went to the chat, and none of it to the page.

# What came of it

16 visits in `visits/`, 4 desktop ones in `desktop/` (what each came to say is in `wishes.json`), all with three right answers. Counted by `kit/writing.py`.

| | `main` | branch |
|---|---|---|
| Wrote on the page, unhelped | 8 of 8 | 8 of 8 |
| Through Menu | 6 of 8 | 1 of 8 |
| Gave up and used the chat | 0 | 0 |
| First look to first word, mean (median) | 10.6 (10.6) | 9.5 (7.2) |

`writing.py` counts seven that wrote on each side, since it counts comments; the eighth on each side wrote in the page's own "Something else…".

On `concert-order` a question stands, so the field offers "Next question" and neither side says "Comment…": both people who opened the panel there went through Menu, one a side. On the other three pages Menu was 5 of 6 against 0 of 6.

`pictures/`: `waiting` has nothing sent, `long` has a 44-character status, `question` has a question open (branch only; `main` draws the same).
