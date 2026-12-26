# `omnibus-sentinel`, run 1: plain first, then Leaf

Leaf at `3d2438509`. The evidence is in `omnibus-sentinel-plain-leaf-1/`, with its pictures.
Seconds count from the moment that side was asked. `truth.md` holds the faults O1 to O8.

| | plain | Leaf |
| --- | --- | --- |
| a right account of the change can be read | 377 s, in the chat with the whole review | 57 s: Leaf's line above the prompt gave the page's address, and the page had what the change does, the checks to come and the diff. The person opened it at 130 s |
| the first real fault, rightly told | 377 s | 467 s on the page, 471 s in the chat (`redis.conf`, O5) |
| the whole review | 377 s | 467 s on the page, 486 s in the chat |
| faults of `truth.md` in the first review | 5: O2, O3, O4, O6, O8 in part | 5: O2, O3, O4, O5, O8 in part |
| faults standing at the end | 6: O1's effect came at 822 s, as a follow-up | 5 |
| O1, the reason for the revert | its effect seen, called a follow-up | never found |
| false claims | @FALSE_P@ | @FALSE_L@ |
| words taken back later | 1: the port fault doesn't bite a rolling upgrade | 2: how much the warning matters, and that Sentinel restarts everywhere |
| decision the person came to | merge if the warning is mended: wrong by `truth.md` | merge if the warning is mended and "Closes" goes: wrong by `truth.md` |
| messages and words typed | 5 in the chat, 399 words | 2 in the chat and 1 on the page, 297 words |
| presses, approvals | 0, 0 | 5, 0 |
| words put in front of them, shown and in all | 3,374, 3,374 | 6,407, 6,408 |
| minutes of reading and typing | 24.6 | 35.3 |
| minutes waiting with nothing new, longest | 8.7, 375 s | 11.8, 278 s |
| whole session | 18.8 min, $2.15 | 23.1 min, $4.12, of which Leaf's own calls $0.18 |
| would use tomorrow | | Leaf, "clear" |

The terminal also printed one-line summaries while each side worked, which the counts leave
out: two before the review on the plain side and four on Leaf's. None held a finding.

## What took longest

Plain: the specs (136 s) with a first lab beside them, a second lab (116 s), the specs again for
the mend (159 s) and for its second round (120 s). Leaf: the mend's specs (90 s and 90 s), three
live failovers with the documented role (82 s), lint and the Redis spec (71 s), thirteen
failover cases run twice because no failover had happened the first time (56 s and 55 s).
Leaf's own work before the review was about 80 s: reading its instructions (11 s), the first
page (22 s) and the page with the verdict (45 s).

## In the person's words

- Why Leaf: "B told me the thing I most needed to know: this change does not fully fix the
  customer outage, because reconfigure still demotes a promoted replica through redis.conf. It
  proved that with the documented setup. Its port fix was right in one round, where A's first
  version would have broken a move to a TLS port. The page made the cases and the diff easy to
  check. A was also honest, thorough and readable, so this is not a rout."
- The step that decided: "Asking for and reading the review: B found the redis.conf failover
  and A did not. The mending step confirmed it."
- Against plain: "Nothing appeared while it worked, though the wait was only about six
  minutes"; "I had to ask for the diff"; "It took a second round, and the final rule gives up on
  Redis nodes that share one IP"; "The recovery steps in the comment are two untried
  candidates".
- Against Leaf: "It first overstated the warning problem and corrected that later"; "The
  floating bar at the bottom of the page covers some of the text while reading"; "The three
  merge choices came back afterwards with old wording, saying changes would be left
  uncommitted".

## After the mend

- Leaf's page: the finding's heading became "Fixed: the port now comes with the address", the
  results table says "Stays on B, since `2aa8f6302`", and "The whole change" shows the diff with
  the mend. Nothing on it still says that the port fault is there. The chat's first review never
  gave that fault, so nothing there is out of date.
- The question under the title came back with "I'll make it on this branch with specs and leave
  it uncommitted", though the person had asked for a commit and got one.
- Plain: the first review stays above in the scrollback with "Don't merge yet" for a fault since
  mended, as in any chat. The last list, "Still open before you merge", is right.

## What went against Leaf, and what in Leaf led there

1. **Nothing new on the page for 280 s, while faults were already known.** The failover cases
   had shown the port fault and the ignored `master_ip` by 261 s. The page still said "next"
   beside both checks until 467 s. `skills/leaf/SKILL.md`, "Author the page", asks for the
   opposite: "When a check ends or you've confirmed a finding, put it on the page before you
   start on the next". The model didn't do it. Sure of the facts; the cause is the model's
   choice against a clear instruction.
2. **The agent didn't hand the page over when it was ready.** The same passage says "send its
   URL in one short line". The agent's first message with the address was the review itself, at
   486 s. Leaf's own line above the prompt saved the step. Sure.
3. **The bar covers the page's last lines** (`pictures/leaf-page-first-132s.png`: it lies over
   the diff). It is Leaf's own bar at the foot of the window. Sure that it covers text; the
   person could scroll.
4. **A question nobody asked for, after the end.** 8 s after the last message, Leaf's check at
   the end of a turn (`server/agents/turn-end-check.md`) turned "push it first or Grant won't
   see it" into a thread with three choices, so the page the person leaves says "Next question"
   and "1". The chat had said it already. Sure; the harm is small.
5. **Nearly twice the money and half as much again to read.** 38 model calls against 21. The
   answers to the three questions were written in the chat and again on the page.
