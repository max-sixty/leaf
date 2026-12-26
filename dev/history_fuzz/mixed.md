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
thing most of the history is about, so that acts and troubles meet; and 8 to 16 steps, often after a first comment on that thing. A step
is `[name, numbers]` and plays the same whichever others are left out.

- `act` writes something or presses something. A trouble strikes at one moment of it: as the
  box has just opened, half way through a word, before Send, or before the server answers.
  The person types on without looking, as people do, and then sends, leaves, leaves and
  presses undo, leaves and presses other keys, or loads the page again.
- `both` takes one device's signal away, has both act on one thing, and brings the signal
  back while the person types in that thing on the other.
- `asleep` takes one device's signal away as the other answers and the agent writes a
  version, brings both to it at once, and goes on there.
- `agent`, `undo`, `trouble` and `reload` do that alone. `rest` lets everything land and looks.

## What it holds Leaf to

At each rest, `mixed_play.py` checks that every word typed is in the log in force, in a draft,
in a box or in the file; that no message is sent twice, or is both sent and unsent; that
nothing is in the log that nobody did, or on another thing than it was done to; that a comment
still quotes its words; that each answer given is shown on every device; that a waiting agent
has heard each act once, with its words; and that every page has come to the server's version.
It doesn't look at movement, focus or what is in view.

`mixed_known.py` holds what it passes by. Each is counted in the table as `KNOWN`.

## What a program can read

`--out DIR` holds `seeds.jsonl`, with a line for each seed as it ends: `seed`, `outcome`
(`passed`, `failed`, or `not judged` where the player itself failed), and what it did as
`acts`. A failed one also has its `kinds` and, as `history`, the path under DIR of the
shortest history that was kept of it. `results.jsonl` holds the counts behind the table.

    dev/history_fuzz/mixed.sh main --compare DIR DIR

says which seeds of two runs ended differently, and how far they did the same.

@AGREE@

## What it doesn't mix

The Decision Inbox, code and timelines, a long press, an on-screen keyboard, a turned phone,
Back, closing a tab, two tabs of one browser, paste and drop, a playground's presets, and an
agent that writes the file someone has open.

`mixed_dropped_option.py` plays by hand a fault this player found: once a version takes out
a picked option, the question refuses every later pick.

## The files, and how to add to them

| to add | where |
| --- | --- |
| a part of the page, or what a version does to one | `mixed_page.py`: `PARTS`, its `part_` method, `KINDS` |
| a box to type in, or a control to press | `mixed_acts.py`: `WRITES`, `PRESSES` |
| something that goes wrong | `mixed_troubles.py`: a `trouble_` method and a weight in `TROUBLES` |
| a hand or an engine | `mixed_device.py` |
| something settled that it should pass by | `mixed_known.py` |

`mixed_leaf.py` runs the `leaf` commands and the server with `ps` and signals alone.
