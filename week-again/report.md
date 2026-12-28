# What holds

All four repeat on `main` (`05f3160dab`), in all three browsers, and each blamed change is
the one that began it (tables in `tables/`, `*-blame.txt`).

| Fault | old | new | main | parent of the blamed change | the change |
|---|---|---|---|---|---|
| 1. sent reply lifts the thread | 0 of 12 | 12 of 12 | 12 of 12 | 0 of 9 | #12340: 9 of 9 |
| 2. corrected message slides under the reply row, five lines | 0 of 12 | 12 of 12 | 12 of 12 | 0 of 9 | #11785: 9 of 9 |
| 3. box in a diff never takes the keyboard | 0 of 12 | 12 of 12 | 12 of 12 | 0 of 9 | #12326: 9 of 9 |
| 4. second message moves a correction in the panel | 0 of 12 | 12 of 12 | 12 of 12 | 0 of 9 | #11438: 9 of 9 |

Each total is split evenly over Chromium, Firefox and WebKit, with no try that differed.

# Causes

1. `claimAndSend` (`draft-delivery.ts:112` and `:114`) posts the message, then masks the
   draft. The card's last placement before focus leaves the box reads the old words in it
   (`keptLine`, `margin-card.ts:650`), so it holds the box's line. #12340 didn't begin the
   two steps: its parent posts first too, but there one more placement came once the box
   was empty (`traces/1-*.txt`).
2. `sendRewrite` (`message-edit.ts:556` and `:562`) sends the words, then closes the editor.
   The thread's hook for the first draw runs inside the second, when the field is gone and
   the words aren't in yet, so `standAgain` (`answers.ts:260`) measures 298 px of a 418 px
   thread (`traces/2-*.txt`).
3. `boxStands` (`box.ts:345`) asks whether the floating box is placed, and not for which
   passage. The first box's placement still stands, so the new box counts as standing at
   once, its one arrival is spent, and by then its field has gone to the diff
   (`traces/3-*.txt`).
4. `holds` (`held-news.ts:836`) never holds an answer in the panel, whoever is correcting.
   `inHandAtom` reads nothing here, since Open in panel leaves the user on the view and not
   in the box (`traces/4-*.txt`).


# Mends

- `mend/one-step`: fault 3, alone, on `main` at `9ba6126e75`.
- `mend/one-step-sends`: faults 1 and 2, on top of it.

`tables/mends.txt` and `tables/1-first-comment.txt` play the faults, and a first comment
come back to, on them. In those tables `f12` is `mend/one-step-sends`. Fault 4 is left.

Correcting the last message of a long card on a desktop failed on `old` too, in Firefox
and WebKit (`tables/2-desktop-long-thread.txt`), so #11785 didn't begin that part.
