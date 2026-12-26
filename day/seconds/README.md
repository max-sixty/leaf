# Where the seconds go on a Leaf page

Sixteen requests, two pages a side, one fresh agent playing the person on each page, played twice over (`visits/`, then `again/`). Leaf at 88931620f. Seconds are Leaf less plain. People here are agents, so the machine's account is measured and the person's is priced (`PRICES.md`, written before any visit was read).

| | First round | Second round | Chance alone |
|---|---|---|---|
| Machine, up to the last answer | -0.6 | -0.6 | ±1.6, ±2.0 |
| Machine, whole visit | +6.1 (30.0 against 23.9) | +8.5 (31.5 against 23.0) | ±4.7 |
| Person, up to the last answer | +4.1 | -0.8 | ±29, ±28 |
| Person, whole visit | +10.7 (294 against 283) | +6.0 (296 against 290) | ±29, ±22 |

Finding answers costs nothing extra. The gap is after them, in writing to the agent and in dealing with Leaf itself.

- `split.md`, `split-again.md`: every number, by cause, by kind, by request
- `causes.md`: the causes found in the search eight, counted on the check eight and in the second round
- `trial.md`: 24 visits a side with and without "Sent to Claude" where the answer stands (`kit/sent-words.css`, added in the rig, nothing in Leaf changed)
- `KINDS.md`, `kinds*.json`: how each step was sorted; a second reader agreed on 204 of 208
- `pictures/`: the cases and faults named in the report; `trial-*` show the trial
- `kit/`: the rig. `visit.py` plays, `sort.py` sorts, `split.py`, `causes.py` and `trial.py` count

Known faults of the rig:

- It types a comment on the page key by key (about 1.3 s a visit) and takes a chat message at once.
- It can't hold a finger on words, so phone visits couldn't select any.
- In the first round it told players the hidden name of a button with no words. The second round doesn't, and the counts hold.
- Asked to press "Comment…", it pressed the word "comment" in the page on `pickup-board-leaf-2`, in both rounds. That is no fault of Leaf's.
- It says in words what a mark or colour shows only through a picture the player may open, so a tick that a sighted person sees at once may be missed.
