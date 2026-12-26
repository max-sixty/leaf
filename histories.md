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

### 4. Taking back a reply and then its comment sometimes loses the reply's words (#11940)

- **The person**: sends a comment, sends a reply under it, and presses `Ctrl+Z` twice
  within about a second, on a slow network or a busy machine.
- **What they lose**: the reply's words. The comment's box holds only the comment's
  words, and after a reload the reply is in no draft, no box and no notice.
- **Known, with more here**: #11940 asks whether the test or the runtime is at fault.
  It is the runtime: the words were gone from the server's drafts two seconds after a
  reload, with the reply's undo in the log.
- **Steps**: comment, reply, `Ctrl+Z`, `Ctrl+Z`, reload, with 50 to 400 ms on each
  request.
- **How often**: 3 losses in well over 1,000 tries, all in Chromium at phone width and on
  a loaded machine. Seed 110090051 lost it in one of four plays. The one undo, timed to
  the answer, lost it in 4 of 5.
- **Where**: `writtenIn` in `browser/runtime/records/undo.ts`. The first `Ctrl+Z` alone
  loses the words, when it falls just as the page hears the server's answer to the
  comment. `recordings/README.md` has the cause, the recordings and a one-undo play.
- **Brought by**: a43e209f36 (#11848), not d68ce42c67 (#11927).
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
- **The page moves 16 px as a version arrives, in Safari's engine.** A wide window, with
  words typed in a question's field, and a version that adds a paragraph and changes a
  list. What stands below moves down by a line's gap. 3 of 3 in WebKit, never in Chromium
  or Firefox, and also so on 9537fda3a7. Play it with
  `python dev/history_fuzz/reader.py --replay dev/history_fuzz/cases/fail-1101110006.json`.

## Left after the playground mend (`widgets/undone-setting`, 32a5780466)

Fault 1's two plays held on it: 5 of 5 in Firefox and WebKit, 1 of 1 in Chromium. Twenty
new histories (`dev/history_fuzz/form_reloads.py`, seeds 120000000 to 120000019, the first
ten in Firefox, the rest in WebKit) met no undone setting sent again as the person's. On
the mend's base, b67f0ed8d9, a taken-back value was sent again in 15 of the 20. Both faults below are on the
base too, so the mend didn't bring them.

### 5. An undo the server hadn't been sent is dropped by a reload, with no word

- **The person**: sets a field or types in a playground, or picks an option, and undoes it
  before the server's answer comes. The server took the act, but the answer is late or
  lost. They reload.
- **What goes wrong**: the setting, words or pick stands again, and stays on the log as
  theirs. Nothing says "Not undone", which Leaf does say when it had heard the answer.
- **Shortest steps**: `python dev/history_fuzz/shortest.py undo-unheard-setting --browser
  webkit`, and `undo-unheard-pick`
- **How often**: settings 3 of 3 in Firefox and WebKit; picks 1 of 3 and 3 of 3. Seeds
  120000001, 08, 13, 15, 17 and 18.
- **Where**: `notSent` and `keep` in `browser/runtime/records/undo.ts`. The act isn't kept,
  since it is being taken back, and its undo isn't, since the page doesn't know the log
  holds the act. The comment there states this as a choice, so the maintainer may keep it.

### 6. After a reload in Firefox, a playground can show an older reading of the log

- **The person**: ticks a box, changes a number, clears the box, undoes all three on a slow
  network, and reloads while those requests are on their way.
- **What goes wrong**: the form shows the values from before the last of them landed, such
  as the box ticked though the log has it clear. It stays so until the next reload. The
  page has read the newest log by then (`lfReading` is the server's), so it is the form
  that is behind.
- **Shortest steps**: `python dev/history_fuzz/shortest.py undos-on-the-way --browser
  firefox --times 8`
- **How often**: 4 of 32 in Firefox, 0 of 16 in WebKit and 0 of 8 in Chromium; 1 of 8 in
  Firefox on the base. Seed 120000009. The cause isn't found.

## The player's mistake

- **A version that holds no one save** (`version-holds-what-was-saved`, 5100781 and
  5101530). On 40a93bbb5a, one job at a time, 5100781 stopped in 2 of 20 plays and 5101530
  in 0 of 20. The player writes two saves 5 ms apart, each of several files, and stops the
  server with a signal during each. Leaf, let go between them, reads `index.html` of the
  first save, is stopped again, and then reads the second save's `page/pic.svg`. That
  mixture goes live as version 3, and the second save whole as version 4 about 60 ms
  later. An author who saves the picture before the page makes the same version, and Leaf
  promises nothing about several files saved apart. The player's rule is too strict. The
  logs, files and digests are in `recordings/two-saves-5100781-1` and `-7`.

## What ran

982 new histories of 6,541 steps, on nine commits of `main` from 6867695ba to 761ade26c0,
besides the 127 saved ones, played whole on 6867695ba and 91 of them again on 8ee276d821. 882 played a person in a browser: 457 in Chromium, 228 in
Firefox and 197 in WebKit, 299 of them in a 390 px window with touch. The other 100 were
`driver.py`'s. Some near the end ran on an overloaded machine, and their stops (a server
that didn't start, a page that didn't open in 30 s) aren't counted as faults.

How often each kind of step really ran:

| Step | Times |
| --- | ---: |
| Undo pressed | 3,601 |
| Rounds of quick undo | 1,040 |
| Words begun in a box before an undo | 327 |
| Undo after a reload, or from a new tab | 211 |
| An undo lost with its tab | 101 |
| Presses as a version arrived | 510 |
| Two devices answering, one offline | 335 |
| Leaving with something unanswered | 477 |
| Search, Back and moving between threads | 346 |
| Playground fields changed | 2,756 |
| Playground forms sent | 1,015 |
| Comments | 2,748 |
| Replies | 2,473 |
| Edits of a message | 638 |
| Picks | 1,197 |
| Answers in the person's words | 1,574 |
| Done | 483 |
| Resolve | 332 |
| Letter edits | 801 |
| Table rows and their Done | 522 |
| Board moves | 138 |
| Replies as the agent answers | 174 |
| Resume writing, then send again | 71 |
