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

## 3 again, at 0d4054e32, with the same answer no longer counted as a change

**The question with one answer is mended. Own words and then Done is worse: in 3 of 10 both
devices were refused, so the question had no answer at all.** At dd6d91c7c, on today's Leaf
and on the old one that never happened.

| | One answer | "Not saved — Changed elsewhere" | Field empty on both |
| --- | --- | --- | --- |
| Together, question with one answer | 10 of 10, logged twice with the same words | none, 0 of 10 | 10 of 10 |
| Together, own words then Done | **7 of 10; in 3 no answer** | **10 of 10**: on one device in 7, on both in 3 | 10 of 10 |
| Phone sent it with no signal, laptop then sent the same, signal back; question with one answer | 3 of 3, logged twice with the same words | none, 0 of 3 | 3 of 3 |
| The same, own words then Done | 3 of 3 | **on the phone, 3 of 3** | **0 of 3: the sent words stand again in the field on both** |
| Must be refused: laptop picks another option while the phone, with no signal, sends its words | laptop's pick stands, 2 of 2 | on the phone, 2 of 2 | words kept, as they should be |
| Must be refused: laptop ticks another extra while the phone, with no signal, presses Done | laptop's tick stands and nothing is answered, 2 of 2 | on the phone, 2 of 2 | words kept, as they should be |

- **Both refused:** the words are ticked on both, both say "Not saved", and Done is unpressed.
  Pressing Done once more answered it (1 of 1). All three were with WebKit as the phone.
  Picture: `both-done-refused.jpg`.
- **Cause:** Done sends two acts, `choose` with the words and `answer`. `staleDecisionError`
  (`server/records/admission.ts:1150`) lets the other device's act pass only when its verb is
  the same too, so an `answer` is still refused over the other's `choose` with equal content.
  When both `choose` acts land before either `answer`, each refuses the other.
- **The same steps today and on the old Leaf:** together, own words then Done, six more on
  today's: one answer 6 of 6, "Not saved" on one device 6 of 6. The slower way, once each:
  one answer on both; today's phone says "Not saved" and the old one's says nothing; the
  field is empty on both. So the words left in the field are new on the branch.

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
