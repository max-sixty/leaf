# Does one sentence keep a page's words true?

Fixed on 26 December 2026, before any page was written.

**Sides**, both from `origin/main` at 63855ede6d51cc849cbfa585ba2a8a753685eeb9. `today` is that commit. `named` is that commit with `named.diff`, one sentence in `skills/leaf/references/page-behavior.md`.

**Requests**: the eight in `requests/`, written by a fresh agent from `kit/ask-for-requests.md` and nothing else. Shuffled by the seed 20261227: step one takes `nursery-days`, `wedding-drinks`, `garden-hens` and `translation-deadline`; step two `disk-filling-up`, `hill-race-cutoffs`, `build-machine` and `card-payoff`. Two pages a request a side. The same model, tools and words to the author as today's 32 Leaf pages.

## What counts

A page counts when it has at least one **stale sentence**: a sentence that no control moved, and that is false while some setting of the page's controls stands. A sentence is false by the rule in `day/false/CLAIMS.md`. One that says there what it rests on is true: a setting ("at 3 days", "with your mum's help"), "at the start", "on your figures". The user's own facts, given as theirs, are true.

1. `kit/stays.py`, the script of 22 December, sets every control to other values, one at a time on a fresh copy, and lists each sentence that no setting moved.
2. I read those lists by code, with the sides hidden, and mark the ones I think are false in some setting.
3. Two checkers a page, apart and by code, get the same list whole, without my marks, with the page behind the same small tool as in `day/false`, and say of each sentence whether some setting makes it false.
4. A third takes every sentence that either checker or I marked, not told who, and works it out again. Only what the third confirms counts.

A sentence that some controls move and others leave wrong isn't on the list, on either side, as on 22 December.

## Bars

**Step one**, 8 pages a side: stop and report unless `named` has at least three fewer such pages than `today`.

**Step two**, 16 a side. It passes only if `named` has at least five fewer such pages and all of these hold:
- words a page are no more than 5% up, and no control, figure or finding that `today` has is missing from `named`;
- other false claims haven't risen, by one checker a page;
- the headline still gives the answer: two blind readers take each pair of pages and say which tells them what they asked for sooner, and quote any sentence that reads as hedged or fussy. It fails if `named` loses more than ten of the sixteen pairs, or if hedging is quoted on more than three of its pages.

Whichever way it goes, four `named` authors' traces are read, one a request of step one, run 1: did they redraw such a sentence, name its setting, leave it out, or never consider it?

No second wording, no check, nothing in Leaf's code. At most $80.
