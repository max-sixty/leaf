# The audit, on a desktop

"Audit these GitHub workflows: what can each one write to, and which actions aren't pinned to a
commit? I'll work through them one by one." Made twice with Leaf at `1fe9959d0d` and twice
without, over ruff's 30 workflow files at one commit. The person had to find the riskiest one,
find everything that uses `simple-token-service`, and mark three as dealt with. `job.json`
and `truth.md` were fixed before the first run. Each folder here is one pair.

## What came out

Leaf / plain in each cell.

|                                       | `audit-leaf-plain-1`    | `audit-plain-leaf-2`    |
| ------------------------------------- | ----------------------- | ----------------------- |
| first true, useful line, s            | 94 / 20                 | 20 / 77                 |
| page could be opened, s               | 303 / 202               | 234 / 316               |
| session stopped, s                    | 306 / 207               | 236 / 331               |
| dollars                               | 3.03 / 2.31             | 2.33 / 2.79             |
| false statements                      | 0 of 73 / 3 of 147      | 1 of 96 / 0 of 114      |
| words on arrival, in all              | 2101, 3973 / 2585, 2585 | 1581, 2537 / 3302, 3302 |
| screens before the first thing needed | 0 / 1                   | 1 / 4                   |
| presses in vain or twice              | 2 / 1                   | 1 / 2                   |
| job done                              | 1 of 3 / 2 of 3         | 1 of 3 / 2 of 3         |
| readers                               | 3 / 1                   | 0 / 4                   |
| the person would use                  | Leaf, slightly          | plain, clearly          |

All four pages found the one unpinned reference and said that most write access comes from a
token service rather than from `permissions:`. Speed and cost went one way in one pair and the
other way in the other, so they show nothing about Leaf.

I checked the seven marks of "false" against the files and struck three: two say "only" or "needs" of
one way among several ("only a branch rule would stop it", "it needs the PR trigger moved to
its own file"), and one about a cache can't be settled. The four that stand: a comment in
`build-docker.yml` said to say more than it does (once a side), "almost every workflow writes
artifacts, caches or summaries" (19 of 30 do so in their own steps), and signing counted as
publishing while `publish-docs.yml` was not.
The second plain page's claims about the token service's policy file couldn't be marked from
the folder. I read that file at the same commit: it names a branch in all but seven write
rules and allows the security review at another commit than the one called, as the page said.

## Why Leaf's was worse

**No way to say "dealt with"** (b, then a). It is the one part of the job that Leaf's page
failed in both runs and the plain page did in both. Both plain pages had a "Reviewed" tick on
each workflow and "3 of 30 reviewed". Both Leaf pages had two marks a row, "Change" and
"Keep", for the agent to act on. Both people pressed Keep on workflows they had finished with,
so that nobody would edit them, and explained that in the chat. Two readers of the second pair
said that the page had turned their audit into a form with 30 rows to approve.

The author did as told. `lf-table`'s description in `packages/table/registry.json` says: "Use it
wherever a table would hold a status, verdict or recommendation column the user might disagree
with, at 5 rows or 50, such as findings to act on". The widget can't hold a tick:
`smallest/tick.html.txt` is a table with `answers="Dealt with"`, and `leaf page check` refuses
it, since `answers` takes two to nine. Neither page's author tried.

**"2 changed"** (a). Beside Done, the table counted "3 answered: 3 Keep · 2 changed · 27 left".
Two of the three went against what the agent had proposed. One person said it reads as though
two files had been changed, and the other listed it among what was wrong.

**The marks pushed out of the window** (d, and a check that didn't see it). In the second pair, opening
"Lines in the file" widened the table until Keep was off the right edge. All four readers and
the person met it. The page's own styles let quoted source take 44rem inside a cell and gave
three other columns a least width, which would do the same to a plain table. I couldn't
get it from Leaf's defaults with one such cell. `leaf page check` doesn't open a disclosure, so it said nothing.

**An action that can't be traced** (d). In the second pair the quoted lines for most workflows began
below the line that names the action, so a search found one workflow of eleven, and the page had no
links to the files. In the first pair the Leaf page quoted and linked those lines, a search found
ten by name, and that is why the person chose it. Neither plain page names the action either; the
second's links to the files let the person find all eleven.

**Less looked into** (d). The second plain session read the token service's policy, and could say
what pinning would break. The second Leaf session stopped at "if". All four readers counted that.

**Covered rows** (a). In the second pair the panel stood open as a bar over the table's rows, because
its `<main>` has the class `layout-column` (`chromeRest`, `browser/runtime/state/storage.ts`).
In the first, without that class, it was an icon.

**Rounds for pictures** (a). Both Leaf sessions photographed a copy of their page themselves,
since `leaf page check` takes the first screen at one desktop size. The first spent about 90 s
after its first check on this and on a layout whose headings and table had different left edges.
The plain sessions spent 15 to 20 s.

Smaller, and nobody remarked on it: a coloured group row in an `lf-table` stops short of the
answer columns, because its `colspan` counts only the author's columns (`smallest/band.png`,
from `smallest/band.html.txt`).

## What could be taken out

1. From `lf-table`'s description, the claim on every table with a status or recommendation. Say
   that it is for rows the agent will act on. A list the person works through is then a plain
   table with ticks, if Leaf keeps those ticks.
2. The lower limit of two on `answers`, so that one answer makes a tick.
3. "N changed" in the table's count.
4. The panel's special case for `layout-column`.

## What Leaf's page had that somebody used

The source lines folded under each row, searched and opened by both people and praised by the
first pair's four readers. The count of rows left, and its link to the next one. A proposed
answer with a reason, which readers of both pairs called its strongest point. Nobody pressed Done,
commented on a row, or answered the question that Leaf's check added after the second session
stopped (whether to add two files that weren't in the folder). One person opened the panel and
shut it.

## What else to distrust

Two runs a side, and they disagree on which page is better. The author, the readers and the
person are the same model. In the first pair the person was asked again: the rig's window named
Control+F and didn't have it. Without it they chose the plain page, slightly
(`set-aside-no-find-person.json`), and with it Leaf, slightly. So that choice hung on being able
to search. Nobody answered on either page.
