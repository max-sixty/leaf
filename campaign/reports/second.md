# Second round: whole jobs, with the agent at work

Yes: one thing would have interrupted someone. A card moved on a board is thrown back,
unrecorded, if the agent changed which cards the destination column holds during the drag.
A second, on a phone, needs a version to land in the moment before a tap.

Jobs and the "now" column ran on `main` at a1ab1face8 (most repairs at b5647ff3da); the
board's counts ran on b27546936a. "Before" is 56dfd929bb, what the first round met.

## The repairs

Times the fault showed, of times tried. F, C and W are Firefox, Chromium and WebKit.

| Repair | Before | Now |
|---|---|---|
| Resolve, and Reopen, double-clicked (#13512) | 1/1 each in F, C, W | 0/3 each in F, C, W |
| A page's link double-clicked onto an option (#13512) | F 1/1 | 0/3 in F, C, W |
| A page's toggle double-clicked (#13512) | 1/1 in F, C, W | 0/3 in F, C, W |
| A row under a phone's keyboard (#13564's own test) | fails in C, W | passes in C, W |
| Undo after Reopen; unsent words as their passage goes; a chat's button under a press; a deck's suggestion, and its option double-clicked; the circle beside Something else; Done counted early; the pale pressed answer; code that scrolls itself (#13593, nine cases) | 1/1 each in F, C, W | 0/3 each in F, C, W |
| Digits as a question's Comment is held (#13594) | 1/1 in F, C, W | 0/3 in F, C, W |
| The bar's words as "8 left" is held (#13594) | F 2/2 | 0/2 in F, C, W |
| `c` held, and `/` held (#13619) | 1/1 each in F, C, W | 0/3 each in F, C, W |
| A phone's comment after a scroll (#13604) | still in review, so not tried | |

Nothing near them had broken, twice each in Firefox and Chromium: keys rolled over after
`c`, a letter held in the box it opened, a press let go outside the window, a link and a
toggle pressed twice slowly, a word double-clicked.

## 1. A card moved on a board goes back, unrecorded

**What happens.** You drag a card to another column. During the drag the agent adds a card
to that column, or takes one out. You drop, and the card is back where it began. On
`triage-board` the only sign is a red square on the corner leaf. Opened, it reads "Not
saved: … The page changed while I moved this; move it again". In the job, the square was
gone after the next move that saved. Two later undos then took back moves the person had
meant to keep, since the lost one was not there to undo.

**How often.** Every time. By drag, 8 of 8 in each of Firefox, Chromium and WebKit, half
with a card added and half with one taken out. By keys, 4 of 4 in Firefox and Chromium. A
version landing as the card is dropped did it too, 4 of 4 in Firefox. It held, 0 of 4 each,
where only a card's words changed or another column did. In the job: all 4 runs.

**The code.** `staleMoveError` in `server/records/admission.ts` (920-979) refuses a move
made on an older version when the column's authored order differs. Leaf holds the new
version back until the drop, so a drag always sends its move on the old one. The refusal is
written down (`events.md`, "A move made on an older revision…") and tested
(`refusals.spec.ts:422`). I found no sign that the maintainer chose it.

**The repair, not built.** A move recorded just before the version is kept:
`translatedRanks` (`projection.ts:466`) gives it a place in the new order. Use the same step
for a move that arrives just after, in place of the refusal: about 20 lines in, 30 out. It
mends the drag, the keys and the drop together. It does not mend fault 2.

## 2. On a phone, a tap answers with an option that has just arrived

**What happens.** As your finger comes down on "Move to the school", a version adds "Rent a
store" above it. The options move down 65 px, and "Rent a store" is recorded. It shows as
picked at once.

**How often.** When forced, with the version about 0.2 s before the tap: 3 of 3 in Chromium
and 5 of 5 in WebKit, and in all 3 WebKit runs of the job. With a mouse resting on the
option the page keeps it in place: 0 of 3 in Firefox and Chromium. With a finger already
down the version waits.

**The code.** Nothing tells the page where a finger is about to land, so nothing holds the
place. The smallest repair I see is for `lf-options.ts` to ignore a tap on an option that
was not under that point a moment before, perhaps 10 lines, which I have not tried. It adds
a timer, so I would leave it unless someone meets it.

## Small

- On a phone, a row of two lines still has its second covered by the comment box when the
  words picked are on its first: 2 of the 4 rows tried. #13564 names the opposite case.
- As a thread is resolved while its answer lands, the bar flashes "Working" for about 0.1 s.
- In Firefox, a draft the agent rewrote went blank for one film frame as the next was being
  typed in. Seen once; the page itself never lost it in 3 more tries.
- Accept pressed as the agent rewrites that suggestion accepts the new words, unread (1 of
  1). Leaf's rule is that the agent marks such a change `invalidated`.
- After a comment on a question, Escape leaves the keyboard on nothing, so a digit does not
  answer. #13635, in review, is about this.

None of these, nor 1 or 2, is among the open issues.

## What held

66 runs of twelve jobs: 24 in Firefox, 24 in Chromium, and 9 each by touch in Chromium and
WebKit. That is 706 steps, 410 of the agent's acts landing inside them, and 228,000 frames.

- Every comment and reply that was sent is in the log once, with its own words.
- Typing in a reply while the agent resolved the thread, moved it, removed its passage or
  asked a question in it; editing a message; "Something else" as its options changed; a
  comment as its paragraph was folded away.
- A reaction picker, words selected in a message, and the place in a long thread, as a reply
  landed.
- With the network gone: a comment and two answers each arrived once on its return. After a
  reload, a reply, a draft and "Something else" came back with their words.

## Could the rig see?

I planted a caret that jumps to the start of a half-written reply, but only from the second
version on. The rig reported it in the keyboard report job in Chromium, four steps in. The
plan job in Firefox gave it no chance to show: every version after the first waited until
the comment being written was sent.

## What I couldn't check

- A change within 0.7 s of the person's own key or press counts as theirs, so only the log
  or a step's own check catches it. I looked through the film of three whole jobs and stills
  of four more.
- Each job ran in one to two minutes, with reading pauses cut short. The machine was loaded.
- No real phone, and a phone's selection was made by script. WebKit's finger only taps.
- Two phone jobs in the first pass (plan and report) pressed Enter where a phone needs the
  arrow, so count their later passes, which were clean.
