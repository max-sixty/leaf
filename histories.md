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

### 2. Words refused from one device come back twice in the field

- **What they were doing**: on a phone with no signal they answer a question in their own
  words, then change their mind and pick an option. Meanwhile, on another device, they
  pick a different option and leave some words in the same field.
- **What they saw**: when the phone comes back both its answers are refused ("Not saved —
  Changed elsewhere"), and the field holds the phone's words twice, once before and once
  after the other device's: `Own w1 / Own w2 / Own w1`. Nothing is lost, but pressing
  Enter sends the words twice.
- **Shortest steps**: `python dev/history_fuzz/shortest.py refused-words-twice`
- **How often**: 3 of 3 in one engine, 2 of 3 and 1 of 3 in the others.
- **Where**: `giveBackWords` in `browser/runtime/records/draft-delivery.ts`. The pick had
  already put the words back in the field. `given` sees that only where the draft *starts*
  with them, and by then `adopt` (`records/drafts.ts`) has joined the other device's words
  in front.
- **Commit**: 5524712774, "Keep an answer given on another device when a late tap arrives
  over it" (#11777), which began refusing late answers. Its parent holds 3 of 3.
- **In an ordinary week**: rarely.

## Older than the last day, not in an open issue

### 3. A comment's words are gone for good when it is taken back while its picture uploads

- **What they were doing**: they write a comment, paste a picture and press Send. Leaf
  says "Sending once the image is added". They press Ctrl+Z before it is.
- **What they lost**: every word. Ctrl+Z takes the send back and also, as the text box's
  own undo, the typing. Then the picture lands as a new step of the box's history, which
  ends Redo, so neither Ctrl+Shift+Z nor Ctrl+Y brings the words back, and the draft is
  the picture alone.
- **Shortest steps**: `python dev/history_fuzz/shortest.py undo-as-an-image-uploads`
- **How often**: 3 of 3 in Chromium and WebKit. Firefox takes no made-up paste, so it
  wasn't played there.
- **Where**: the upload in `browser/runtime/records/editor-sessions.ts`, where it calls
  `field.land`. Already so on 9537fda3a7, before the last day.
- **In an ordinary week**: seldom, as the press must come within the upload, which is
  seconds for a phone's photo.

## Small, and older than the last day

- **Done stands pressed on a question that Questions still asks.** Two tabs of one page:
  the first, on a slow network, ticks an option and clears it, and the second presses Done
  meanwhile. Done stays pressed in both tabs, while the count of questions waiting still
  holds this one and the log's last act says `answered: false`. Each act carries `answered`
  as its own tab saw it, and the server never works it out again
  (`server/records/events.md`, "Widget answers"). Play it with
  `python dev/history_fuzz/shortest.py done-yet-asked`.
- **`c` does nothing beside an open page search.** With the search left open and the focus
  out of it, selecting words with the mouse shows the comment box, and `c` doesn't go to
  it (`browser/runtime/dom/keyboard/key-reading.ts`). Also so on 9537fda3a7.
