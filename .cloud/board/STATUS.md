# Board review: handed over unfinished, 00:50 PT Tuesday 22 December

**No verdict on the whole change.** In everything I tried, the branch was as good as `main` or better. Two of its parts
have the evidence to land: the drop in WebKit, and the view staying put after "Move to" on a phone. The part added last,
focus going back to the grip one frame after a drop (`81de618ff8`), hasn't been tested where it could fail. Don't move
pull request #10509 until it has.

This is not the final pull request text. What that text has to change is at the end.

## State

- `widgets/board-review` is pushed at `bd35f01b1a`: `main` at `a5e8a94041` with `81de618ff8` (and so the author's
  `e5a10d7b5f`) merged in, no `.cloud/`. I changed no code. `main` has moved since.
- No run of mine is going, here or on GitHub. Both finished, and their output is in the worktree
  `the last reviewer.s machine`, under `.tmp/offload/`: `21235849-24500` (the board in use)
  and `22000553-68545` (tests).
- The second round never left the queue, so **`chase.py` has never been run**. It and the invented pages are untracked, in
  that worktree's `.cloud/board/`. A cloud agent needs that folder copied to it. It runs as
  `bash .cloud/board/round2.sh <main sha> e5a10d7b5f <main sha>`, writing to `$OFFLOAD_OUT`.

## Seen, by using both versions on GitHub's Linux runners

`main` was `249c5d9be6`. All of this ran before 00:17 PT, off this Mac.

- **WebKit, 1440 px, ten cards dragged by the grip.** On `main` the first drop was recorded, then the second card never
  left the hand, and while it was held none of the other eight could be picked up: 1 of 10 recorded. On the branch, 10 of
  10. Pictures of the same moment: `shots/board/webkit-ten-drags_before_…` and `…_after_…`.
- **Chromium and Firefox, the same ten:** 10 of 10 on both versions.
- **"Move to" on a phone, twenty cards in order.** `main` follows each card to its new column, so getting back to the next
  one took 47,310 px of scrolling in WebKit and 47,030 in Chromium. The branch stays, with the next card where the last one
  was: 2,561 and 2,560. A person sorting twenty cards wants the branch. Its cost is that the moved card is out of sight, and
  the only visible sign is the column's count going down. Picture:
  `shots/board/webkit-phone-move-to_before-one-tap_after-one-tap_after-two-taps.png`.
- **A question's card dropped far down, Chromium.** It goes to its place near the top of its column. `main` scrolled after it,
  3,713 to 2,744 px. The branch went to 3,584, which I take to be the page getting shorter (not checked). The dropped card
  is then above the window, with focus on it. WebKit and Firefox end the same way on the branch.
- **After a drop on the branch**, focus was on the moved card's grip in all three engines, Enter picked it up, Tab went to the
  next card, and no tooltip was open half a second later. The one exception is Firefox's stuck card, below. On `main` the
  same already held in Chromium and Firefox. By the author's own report their version loses it, so the refocus keeps
  something `main` has. I didn't run their version.
- **Escape during a drag, undo with Ctrl+Z, keys alone, and mouse and keys mixed:** the branch did what was asked in each,
  Firefox's stuck card apart. A finger's drag by the grip was tried in Chromium only, and records on both.
- **Tests on `bd35f01b1a`:** `test_boards.py` 35 passed in Chromium, its two tests with a WebKit case included, and in Firefox
  31 passed, 1 skipped, 1 expected failure. The 15 story tests and `check:browser` passed.

## Two faults seen once and not explained

- **Firefox, both versions.** Hold a card, Escape, let go, drop it at the window's top edge, then drag it again. The card stays
  in hand, the page goes to its top, nothing is recorded and Ctrl+Z does nothing. The held card's label stands at the
  window's top-left corner, so the board last heard a pointer near (0, 0). It could be the test driver.
  `chase.py`'s `stuck_*` acts take the steps apart.
- **Chromium, `main` only.** A card dropped, then a click elsewhere at once: the move wasn't in the log half a second later. The
  branch recorded it. `drop_then_click` repeats it.

## Still to do

- **Break the refocus.** In my runs focus reached the grip 21 to 77 ms after the release, always before the next input, so
  nothing I sent ever landed inside the wait. That says nothing about whether the wait is safe. From reading only:
  `StandOnGrip` focuses the grip whatever has focus by then, so it could take the keys from a field the user had just
  clicked. If that reproduces, the small fix is to focus only where focus is still on the page. `slow_frame`, `another_tab`,
  `answer_frames` and `answer_slow_cpu` cover this, and `tooltip_after` the tooltip two seconds on.
- **The page thrown to the top on `main` by a plain card**, from a long column into an empty one (`long_column`). My 30-card page
  has equal columns and didn't show it.
- **The look of the linked title on a board with both kinds of card** (`mixed`, `mixed_phone`). Not judged. I only saw a board
  where every card is a question: blue, underlined titles.
- **Effect UI's own drag kit** (`.cloud/board/kit/`). Not run: the first try stopped on a syntax error in my page, since fixed, and it
  now builds. Read, not tried: the kit leaves the row where it is while dragging and marks the landing place, where
  Leaf moves the card itself as the pointer goes. Moving it mid-drag is what loses the pointer in WebKit. The kit also says a
  pointer drop "leaves focus unchanged".
- **The Effect census** couldn't start: the runner has no `origin/main`. `round2.sh` sets it.
- **The lint.** The hooks failed on the census for that reason and on a script the offload tool adds. My script kept only the
  last 30 lines, so an earlier failure could be hidden. Run it again.
- **Review of any code changed from here**, a VoiceOver tap on "Move to", and Safari on a real iPhone.

## What the pull request text has to change

Start from the author's text, in the message of `bffc7c8380`. The text now on #10509 is older.

- Its call to reverse about focus after a drop is false with `81de618ff8`: focus goes back to the grip.
- Its test counts are for `e5a10d7b5f`. Its WebKit count came from a temporary edit to `conftest.py`.
- WebKit's fault is worse than "a dragged card never dropped": one stuck card blocks every other card on the board.
- Name `StandOnGrip` as an addition, and say what it keeps: the next key acts on the card just dropped.
