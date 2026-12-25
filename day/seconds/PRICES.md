# What a step costs a person

Fixed before any visit was played or read. The same prices serve both sides. `prices.json` is what the count reads.

| Step | Seconds | Where it comes from |
|---|---|---|
| Reading a word | 0.25 | 240 words a minute, silent reading of plain prose (Brysbaert 2019 has 238) |
| Scrolling a window | 1.0 | a flick or a page key, and finding the place again; part of a window costs its part, never under 0.5 |
| A press on a control, aim included | 1.3 | the keystroke-level model: 1.1 to point, 0.2 to press |
| Opening something to see what's in it | 2.5 | a press, and 1.2 to decide to. The words it shows are then read at the price above |
| A key or a shortcut | 0.3 | the same model |
| Dragging over words to select them | 2.6 | two aims and a press |
| Typing a word | 1.5 | 40 words a minute, since they compose as they type |
| Pointing without pressing | 1.3 | as a press |
| Picking from a menu | 2.6 | two presses |
| A message in the chat | 1.6 and its words | a press into the box, and a key to send |
| Waiting | as measured | from the action to the last change it made in the window, over the first 0.1 s; and any wait the person chose |

- **Words read** are those in lines that stand in the window, not covered or hidden, and haven't stood there before in this
  visit. A line whose words change is read again. Leaf's own words count like the page's. A scroll goes a window at a time,
  so every window passed is read.
- Looking again at a window that hasn't changed, and answering the three questions, cost nothing on either side.
- Something opened is a disclosure, a tab, a menu or a panel that was shut. The words the page opens with are the first step's.
- Reading speed is the least sure of these, so every result is also given at 0.1875 and 0.3125 seconds a word.

The eight requests searched for causes, and the eight that check them, come from `pick.py` with its seed:

```
search: cabin-split cubs-trip deposit raised-beds recipe-issues refund-pr retry-path v1-switchoff 
check:  bike-notes dads-train dog-pills friday-outage kitchen-dates night-jobs pickup-board van-choice
```
