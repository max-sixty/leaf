# One mend for the letter's undo faults

**What the faults share.** One draft record held two things: the edit somebody is writing
and the words an undo gave back. A copy of those words (`undone`) told the two apart. So an
open box could be read as holding nothing, another device's typing could be joined to undone
words, and the undone words started again from the letter that stood, which forgot what the
save had left out.

**The rule.** An edit keeps what it began from, the saved words and the agent's changes they
had left out, until it is sent, and Save sends what the box shows. Words an undo takes back
wait in a draft of their own until Resume writing moves them into the box.

## The designs compared

Faults are numbered as in the brief: 1 the agent's changes go untold, 2 Save says nothing, 3
typing done offline is dropped, 4 undone words are saved unasked, 5 the undone paragraph a
box still showed.

- **A. A draft of their own for undone words (built).** State: one more draft context in the
  store every device shares, and `unmerged` beside `over`. It ends 1 to 4. In 5 the letter is
  as before, but the undone words can be found on both devices. `undone`, `unsentEdit`,
  `takeUpEdit`, `clearEdit`, `keptEdit`, the element's own copy of `over` and `LeaveEdit` go.
- **B. Read the undone words from the log.** State: none in the drafts, but each save would
  record the words it began from, so `$events.protocol` moves and the letter stands in the log
  twice for each save. It ends all five. Resume writing, its notice and the writing places read
  drafts, so each would need a second source, and a word that was sent or discarded would need
  a mark to stop being offered. It takes more code than it removes.
- **C. Keep one draft and mend its mark.** Save reads the box, every device moves `over` at an
  undo, and two undone drafts join as undone. It ends 1 to 5, in three more rules at three
  places, and the first letter typed after an undo still writes over the undone words.
- **D. Keep undone words in the browser that undid them**, in its writing place. The least
  state, and it ends 2 to 4. A person who undoes on a laptop would find nothing under Resume
  writing on their phone, and clearing the browser's data would lose the words. The brief asks
  for them on either device, so it is out.

## What A gives up

- While one device types on in a letter that another has just saved, its next save counts the
  other's save as a change to join. Where the two touch one place, the letter stands as typed
  and the agent is told of the rest, where before its other paragraphs were joined at once.
- Two saves undone one after the other, the second not written from the first, wait together,
  the newest first. Resume writing then shows both letters, one under the other. The same
  happens where someone typed over a save that another device then took back.
- A save that goes over another lists again what that one left out, until the agent writes a
  version. An agent that chose to leave a change out hears of it again at the next save.

## Why it is no smaller than its base

It is the same size, not smaller. Two requirements hold it there.

- **Resume writing works on either device** (about 10 lines in `drafts.ts`). Without it, the
  device that didn't press undo would find nothing under Resume writing, as before.
- **The agent is told by any order of saves and undos** (about 15 lines in `lf-draft.ts`, for
  `unmerged` kept beside `over`). Without it, undoing a save and making it again takes the
  agent's changes out of the letter, and nobody hears.

A third is a test's: a package's box that always stands gets its words back at once (about 5
lines in `undo.ts`). Without it, that box stays empty until Resume writing.
