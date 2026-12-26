# Check of `new-widgets/shared-words` at dd6d91c7c, before it merges

Both faults are gone. No comment, reply or answer was lost or sent twice between two
devices. One thing is new: when both devices send the same answer at the same moment, one
of them usually says "Not saved — Changed elsewhere" although that answer is saved.

A made-up page with one of everything, fresh each time, server and page both from the
commit. The laptop is Firefox at 1440x900. The phone is WebKit at 390x844 or Chromium at a
Pixel 7's size, in its own network, so "no signal" means its packets vanish. "Today" is
09729e9a8, "old" is 1469adb64. The branch holds twelve other commits since today's Leaf, so
a difference isn't always the fix's.

## 1. The two faults

| Steps | Branch | Today | Old |
| --- | --- | --- | --- |
| Laptop types the extra, phone presses Done | 3 of 3 answered | refused, 1 of 1 | answered, 1 of 1 |
| Phone types it, laptop presses Done | 3 of 3 answered | refused, 1 of 1 | answered, 1 of 1 |
| Laptop types it, phone sends it and makes three picks with no signal | 3 of 3 keep all three | loses all three, 1 of 1 | keeps them, 1 of 1 |

Picture: `three-picks-today-and-branch.jpg`.

## 2. Typed on the laptop, sent from the phone

"At once" and "no signal" (sent offline, signal back about 5 s later) should each deliver
the words once. In the third column the phone sends offline while the laptop goes on: it
adds words to every message and saves its own longer edits, or picks an option. What the
laptop did should then stand, and the phone should say what didn't go in.

| Where | At once | No signal | No signal, laptop changes the same thing |
| --- | --- | --- | --- |
| Comment on a sentence | once, 3 of 3 | once, 2 of 2 | phone's words sent once, laptop's longer words kept as a draft, 2 of 2 |
| Reply | once, 3 of 3 | once, 4 of 4 | the same, 3 of 3 |
| Message rewritten with Edit | once, 3 of 3 | once, 4 of 4 | laptop's stands, 3 of 3; phone: "Edit not saved — The message cha…" |
| Comment on a table row's cell | once, 3 of 3 | once, 4 of 4 | as the comment, 3 of 3 |
| Page's own comment box | once, 1 of 1 | once, 3 of 3 | as the comment, 3 of 3 |
| Question with one answer | once, 3 of 3 | once, 4 of 4 | laptop's pick stands, 3 of 3; phone: "Not saved — Changed elsewhere" |
| Editable draft | once, 3 of 3 | once, 4 of 4 | laptop's stands, 3 of 3; phone: "Not saved; edit kept" |

Today and old, once each way: the first two columns are the same as the branch's. In the
third, the last two rows differ. Both replace the laptop's pick, and the laptop's added
words in the draft, without a word. The branch mends that too. The other rows are the same.

Two things in the third column, on the branch:

- "Not saved — Changed elsewhere" covers the phone's own words in the question until the
  field is tapped. They are still there.
- The editable draft doesn't say that the laptop changed it, and the phone shows only its
  own version. Retry then drops the words added on the laptop (1 of 1,
  `retry-drops-laptop-words.jpg`). Not tried on the other two.

## 3. Both press at nearly the same moment, 50 to 80 ms apart

| | Branch | Today | Old |
| --- | --- | --- | --- |
| Question with one answer | one answer, 10 of 10; **false "Not saved", 7 of 10** | one answer, no notice, 3 of 3 | one answer, no notice, 3 of 3 |
| Own words, then Done | one answer, 10 of 10; **false "Not saved", 10 of 10** | one answer, "Not saved" 3 of 3 | Done logged twice with the same content, no notice, 3 of 3 |
| Comment | one, 10 of 10 | one, 3 of 3 | one, 3 of 3 |

The false notice stands on one of the two devices, right under the same words marked as
saved. In 4 of the 10, the words sent as the one answer also stay in its field as something
still to send, in 2 of those doubled ("old carpit", twice). On today's Leaf and the old one
the field was empty each time. Picture: `same-moment-branch.jpg`. For the question
with one answer, the notice is new on this branch.

## 4. One browser with two tabs

| | Branch |
| --- | --- |
| Typed in one tab, Done in the other, both ways round | 12 of 12 answered |
| Typed in one tab, sent with three picks from the other, no signal | 6 of 6 keep all |

Nothing was refused, in Firefox or WebKit. One further case, my own: with no signal, picks
made in both tabs by turns. The tab that sends last replaces the other's whole answer and
neither tab says so, 5 of 5 on the branch. Today and old did the same, 1 of 1 each, so it
is older. In 3 of the 5 it took two picks and the typed words, in 2 it took one pick.

## Not checked

Words typed on the phone and sent from the laptop, beyond Done. The `e` key: I pressed Edit.
A note of the table's own, since its rows take an ordinary comment. A real iPhone or
Android phone. No Claude was attached; "once" is read from each page's log.
