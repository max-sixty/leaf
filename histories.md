# What random histories of a person found

Newest first within each part. Each command runs from the root of this branch;
`HISTORY_FUZZ_COPIES=PATH` plays it on another checkout of Leaf.

## New faults

### 1. A playground setting that was undone comes back after a reload, and is sent as the person's

- **What they were doing**: they press "Take it" in a playground, think better of it and
  press Ctrl+Z before the server has answered. The page shows the setting undone, and the
  log holds the press and its undo. Any time later they reload the page or come back to it.
- **What they saw**: "Take it" is lit again with the sentence it puts in the field. Leaf
  also records it as a new act of theirs, which no one made, so the agent reads it and the
  next press of "Use it" sends it. For words typed in a field, the undone words come back
  too, and the comment box fills with the field's *first* words, which the person never
  typed: `Words Keep it down.: Keep it down.`
- **Shortest steps**: `python dev/history_fuzz/shortest.py undone-setting --browser firefox`,
  and `... shortest.py undone-words --browser webkit` for the typed words.
- **How often**: 3 of 3 in Chromium, Firefox and WebKit where the server is out of reach
  for the press and the undo. Online, only where Ctrl+Z comes before the server's answer,
  which on one machine is about 30 ms, and over a slow connection as long as a round trip.
- **Where**: `packages/playground/widgets/lf-playground.ts`. `press` and `set` keep the
  setting in the tab (`hold`, `Kept` `unsent`), and `Recorded` clears it only where
  `same(values, mine)`. Once an undo has changed `mine`, nothing clears it, and `init` takes
  the kept setting for one that was never sent and records it.
- **Commit**: d9b93a8fbb, "Make a playground plain HTML inside one tag" (#11642). It still
  stands on a5af692b79, with #11919 in.
- **In an ordinary week**: yes for someone on a train or a phone, or whose server is
  restarting, who tries settings and undoes them. Rarely with the server beside them.
