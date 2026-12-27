# Mixed histories

`mixed.sh` plays random histories of a person, their devices and an agent on one commit of
Leaf, with every condition that the other players of this folder tried apart mixed into
each one. It stops a history when something is lost that a person would mind losing.

    dev/history_fuzz/mixed.sh main --histories 60 --seed 1 --jobs 4
    dev/history_fuzz/mixed.sh main --replay FILE --times 3

It needs git, uv and bun, on Linux or a Mac. It checks the commit out under
`~/.cache/leaf-mixed`, sets the browsers up if they don't start, and prints a table of what
came up, how often, and each fault with its count and the shortest history that shows it.
Every stopped history is a file in the output's `stopped/`, which `--replay` plays. The first
two of a kind are made shorter for up to two minutes each.

## One history

`generate` in `mixed.py` draws everything from the seed: one or two devices, each with an
engine and a hand (mouse, finger, keys alone); three to six of the page's parts; the one
thing most of the history is about, so that acts and troubles meet; and 8 to 16 steps,
often after a first comment on that thing. A step is `[name, numbers]` and plays the same whichever others are left out.

- `act` writes something or presses something. A trouble strikes at one moment of it: as the
  box has just opened, half way through a word, before Send, or before the server answers.
  The person types on without looking, as people do, and then sends, leaves, leaves and
  presses undo, leaves and presses other keys, or loads the page again.
- `both` takes one device's signal away, has both act on one thing, and brings the signal
  back while the person types in that thing on the other.
- `asleep` takes one device's signal away as the other answers and the agent writes a
  version, brings both to it at once, and goes on there.
- `dropped` takes the signal away, goes on, and has the browser drop the tab and load it
  again, or end altogether and open the page from its link once the signal is back.
- `refused` writes something as saves fail, and goes on in the same place once they work.
- `undone` takes back a press made with no signal. Another device may press something
  meanwhile, and the browser may end.
- `aimed` presses where a control stood, as another device answers before the press lands.
- `clash` has the agent and the person write on one line of the open file, mostly with
  another change to it, and makes each choice of the menu that opens.
- `keys` goes through questions the agent asked in threads by Leaf's keys (`q`, `c`, `r`) at a
  typist's pace. `digits` answers a deck's cards one after another by theirs.
- `agent`, `undo`, `trouble` and `reload` do that alone. `rest` lets everything land and looks.

A press on a control is a quick double one 45 times in 100. A version can join, split, swap
or move a letter's sentences, and the person goes on with, or writes over, the last one.

## What it holds Leaf to

At each rest, `mixed_play.py` checks that every word typed is in the log in force, in a draft,
in a box or in the file; that no message is sent twice, or is both sent and unsent; that
nothing is in the log that nobody did, or on another thing than it was done to; that a comment
still quotes its words; that each answer given is shown on every device; that a waiting agent
has heard each act once, with its words; that a letter still says, once, each sentence that
stood in its box and that no version took out; that the file still holds what the agent
wrote and nobody chose against; and that every page has come to the server's version.
It doesn't look at movement, focus or what is in view.

`mixed_known.py` holds what it passes by. Each is counted in the table as `KNOWN`.

## Which known causes it meets

Each count is of histories, played at random with nothing arranged, that met the cause.

| known cause | first draw: 300 on 8fdb491b5 | likelier troubles: 804 there |
| --- | --- | --- |
| 1. A save refused on one device loses its words (#12030) | 10 | 27 |
| 2. Ctrl+Z outside a box empties what was just typed, a file's words included (#12030) | 7 | 15 |
| 3. WebKit: keys pressed after leaving a box change its draft (#12038) | 6 | 8 |
| 4. A thread is resolved as its reply or edit box opens (#12041) | 3 | 7 |
| 5. Another device undoes an edit to the letter being typed (#12047) | 0 | 0 |
| 6. Firefox: a comment on words dragged past a diff's thread loses its quote (#12056) | 0 | 1 |
| 7. An answer from another device deals a deck's card away under typing (#12039) | 5 | 5 |
| 8. A form's setting made with no signal replaces what another device typed (#12043) | 4 | 5 |
| 9. A version takes out or settles a question as its own box is typed in (#12054) | 1 | 5 |
| 10. Done or a table's mark is taken back by a double click (#12045) | 2 | 17 |
| 11. iPhone: a double tap records nothing (#12055) | not on this commit | 0 of 160 |
| 12. The file editor stops saving after a failed save (#12053) | 1 | 2 |
| 13. A letter's box is closed by a save on another device (#12048) | 1 | 0 |
| 14. A version takes the keyboard off a page's own field (#12054) | not drawn | 0 |
| 15. A device wakes to another's setting and a version at once (#12058) | 0 | 2 |
| 16. A form's words go as the browser ends with no signal | not drawn | 4 |
| 17. A letter's words kept over a reload aren't saved as the person clicks away | not drawn | 4 |
| 18. A version joins or splits sentences as one is typed in (#12065) | not drawn | 3 |
| 19. Save draft writes over the rest of a file that changed (#12062) | not drawn | 3 |
| 20. Another device sends the comment being typed (#12064) | 1 | 8 |

The likelier troubles were drawn in five parts as they were tuned, on seeds 40000 to 41319
and 60000 to 60236. Cause 11 stood on `main` only from 8177daf146 to dfa2026f, so 160
histories of seeds 50000 on were played on 8177daf146.

Causes 5, 6, 11, 13 and 14 rest on their own tests: random play meets them less than twice
in 1,000 histories, so a clean run says nothing about them. Arranged by hand, the player stops on 11, 13 and 14. Some causes were
told from others by their log alone, so a count can be off by one or two.

## What a program can read

`--out DIR` holds `seeds.jsonl`, with a line for each seed as it ends: `seed`, `outcome`
(`passed`, `failed`, or `not judged` where the player itself failed), and what it did as
`acts`. A failed one also has its `kinds` and, as `history`, the path under DIR of the
shortest history that was kept of it. `results.jsonl` holds the counts behind the table.

    dev/history_fuzz/mixed.sh main --compare DIR DIR

says which seeds of two runs ended differently, and how far they did the same.


Eighteen seeds played twice on d1b485b1 ended the same each time, and fifteen of them did
exactly the same acts, so a seed whose end differs between two commits is worth a replay.

## 1,000 histories on d51566fb54

Seeds 800000 to 800999: 11,888 steps before the rests, 717 with two devices, 507 with the
file editor and 319 that type in it. Three weren't judged, and held when played again alone.
Two of the 25 stops lost something by a cause of Leaf's not met before (800441 and 800967,
found-mixed.md). Eight were known causes, and fifteen this player's own mistakes, since mended.
A fault that comes up twice in 1,000 histories is met at least once in 86 runs of this size
out of 100, if the player notices it each time.

## A version written over a saved letter

On a Leaf that has #12096, the agent at times replaces a saved letter with its own
(`restated`). One that knows of the save, as after `leaf task status`, first takes up what
it says. One that doesn't is held back. The player stops where the letter then shows
neither the save that stands nor the agent's version, or where a save leaves out what the
agent changed and doesn't name it. On an older Leaf it passes both by.

## What it draws more of

Half the pages have the file editor, and a quarter are about it. Two devices never type in
one box within a second of each other, where a letter or two can go.

## What it doesn't mix

The Decision Inbox, code and timelines, a long press, an on-screen keyboard, a turned phone,
Back, two tabs of one browser, paste and drop, and a playground's presets.

`mixed_dropped_option.py`, `mixed_undone_comment.py`, `mixed_editor_removed.py`,
`mixed_retried_file.py`, `mixed_resolved_box.py`, `mixed_undone_setting.py`,
`mixed_choice_undone.py`, `mixed_stalled_tab.py`, `mixed_file_two_devices.py`,
`mixed_file_reloaded.py` and `mixed_own_reloaded.py` play by hand the faults this player found on `main`
(found-mixed.md).

## The files, and how to add to them

| to add | where |
| --- | --- |
| a part of the page, or what a version does to one | `mixed_page.py`: `PARTS`, its `part_` method, `KINDS` |
| a box to type in, or a control to press | `mixed_acts.py`: `WRITES`, `PRESSES` |
| something that goes wrong | `mixed_troubles.py`: a `trouble_` method and a weight in `TROUBLES` |
| a hand or an engine | `mixed_device.py` |
| something settled that it should pass by | `mixed_known.py` |

`mixed_leaf.py` runs the `leaf` commands and the server with `ps` and signals alone.
