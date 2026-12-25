# What a whole session costs with Leaf and without

Measured on 24 and 25 December 2026. Over 32 sessions, an agent with Leaf worked 1.3 to 2.1
times as long as the same agent asked for a plain HTML page, and cost 1.6 to 2.7 times as
much. That is eight sessions for each of three requests, and eight more for the request that
came out dearest, with Claude Opus 5.6 as both agents and as the person.

## What ran

A model plays a person who has one piece of work done twice, by two real Claude Code 2.1.358
sessions on Opus 5.6: one with Leaf installed, whose request ends "Make it a Leaf
page.", and one without, whose request ends "Make it an HTML page I can open in my
browser." The rest of the request is the same, word for word. In each session the person
makes three decisions, one with a condition, asks about a sentence, changes one decision,
leaves, and comes back to see what was done. What they want is fixed before the run.

The requests:

- **Services**: compare four transcription services for a podcast network and say which to
  pick, for a page that will be shown to the person who holds the budget.
- **Dinners**: plan five dinners round an allergy, a budget and what is in the fridge, with
  a shopping list, for a phone and a laptop.
- **Patch**: review a change to an upload's retries and choose whether to ship it.

On 24 December, half of each request's sessions ran on Leaf's `main` at 4847c25aa3, and half
on 842135a028, where Leaf's server runs on Bun. On 25 December, with the Bun server merged,
Services ran eight more times on 8a8312a752. In half of each, the agent with Leaf went first.

## What each request came to

The mean of eight sessions, Leaf / without. Minutes count only the agent's work, over
the whole session. Dollars are at list prices and include the model calls Leaf makes itself.

| Request          | Minutes   | Times as long | Dollars     | Times the cost |
| ---------------- | --------- | ------------- | ----------- | -------------- |
| Services, 24 Dec | 3.0 / 1.8 | 1.7           | 1.34 / 0.57 | 2.3            |
| Services, 25 Dec | 3.3 / 1.6 | 2.1           | 1.37 / 0.52 | 2.7            |
| Dinners          | 7.1 / 5.1 | 1.4           | 2.27 / 1.25 | 1.8            |
| Patch            | 6.8 / 5.2 | 1.3           | 2.47 / 1.55 | 1.6            |

From one day to the next, Services with Leaf cost 2% more and the plain sessions 10% less.
Against the plain sessions of 24 December, Leaf's of the 25th come to 1.9 times as long and
2.4 times the cost. One setting changed for both agents: on the 25th Claude Code ran without
its artifacts. Whether that made the plain sessions cheaper is untested.

The two versions of 24 December can't be told apart on twelve pairs each: `main` alone came
to 1.2 to 1.7 times as long and 1.6 to 2.5 times the cost, and Bun to 1.4 to 1.7 and 1.6 to
2.2.

Now and then an agent's own test script, on either side, hung for 30 to 99 seconds. Those
minutes are left in. Without them each request moves by 0.1 or less.

## The 32 pairs

| Request  | Version | Went first | Minutes   | Times as long | Dollars     | Times the cost |
| -------- | ------- | ---------- | --------- | ------------- | ----------- | -------------- |
| Services | `main`  | Leaf       | 2.5 / 1.7 | 1.5           | 1.21 / 0.52 | 2.3            |
| Services | `main`  | Leaf       | 3.2 / 1.7 | 1.9           | 1.41 / 0.54 | 2.6            |
| Services | `main`  | plain      | 3.4 / 1.8 | 1.9           | 1.60 / 0.58 | 2.8            |
| Services | `main`  | plain      | 2.4 / 1.7 | 1.4           | 1.09 / 0.52 | 2.1            |
| Services | Bun     | Leaf       | 2.8 / 1.7 | 1.6           | 1.25 / 0.57 | 2.2            |
| Services | Bun     | Leaf       | 3.2 / 2.0 | 1.6           | 1.37 / 0.63 | 2.2            |
| Services | Bun     | plain      | 3.2 / 1.9 | 1.7           | 1.34 / 0.63 | 2.1            |
| Services | Bun     | plain      | 3.7 / 1.8 | 2.1           | 1.45 / 0.60 | 2.4            |
| Services | 25 Dec  | Leaf       | 3.3 / 1.5 | 2.2           | 1.28 / 0.48 | 2.7            |
| Services | 25 Dec  | Leaf       | 3.8 / 1.5 | 2.5           | 1.52 / 0.46 | 3.3            |
| Services | 25 Dec  | Leaf       | 2.9 / 1.8 | 1.6           | 1.31 / 0.54 | 2.4            |
| Services | 25 Dec  | Leaf       | 3.4 / 1.5 | 2.3           | 1.49 / 0.47 | 3.2            |
| Services | 25 Dec  | plain      | 3.1 / 1.7 | 1.8           | 1.33 / 0.55 | 2.4            |
| Services | 25 Dec  | plain      | 3.5 / 1.6 | 2.2           | 1.36 / 0.55 | 2.5            |
| Services | 25 Dec  | plain      | 3.3 / 1.7 | 1.9           | 1.34 / 0.56 | 2.4            |
| Services | 25 Dec  | plain      | 3.3 / 1.5 | 2.2           | 1.30 / 0.51 | 2.5            |
| Dinners  | `main`  | Leaf       | 7.0 / 5.9 | 1.2           | 2.57 / 1.44 | 1.8            |
| Dinners  | `main`  | Leaf       | 7.3 / 5.8 | 1.3           | 2.29 / 1.48 | 1.5            |
| Dinners  | `main`  | plain      | 8.7 / 4.9 | 1.8           | 2.47 / 1.20 | 2.1            |
| Dinners  | `main`  | plain      | 7.6 / 5.8 | 1.3           | 2.42 / 1.30 | 1.9            |
| Dinners  | Bun     | Leaf       | 7.6 / 5.0 | 1.5           | 2.42 / 1.26 | 1.9            |
| Dinners  | Bun     | Leaf       | 4.0 / 4.3 | 0.9           | 1.46 / 1.02 | 1.4            |
| Dinners  | Bun     | plain      | 8.0 / 4.8 | 1.7           | 2.24 / 1.15 | 1.9            |
| Dinners  | Bun     | plain      | 7.0 / 4.6 | 1.5           | 2.27 / 1.19 | 1.9            |
| Patch    | `main`  | Leaf       | 5.6 / 5.5 | 1.0           | 2.14 / 1.56 | 1.4            |
| Patch    | `main`  | Leaf       | 6.0 / 5.7 | 1.1           | 2.31 / 1.68 | 1.4            |
| Patch    | `main`  | plain      | 7.5 / 5.0 | 1.5           | 2.89 / 1.52 | 1.9            |
| Patch    | `main`  | plain      | 6.1 / 4.9 | 1.2           | 2.56 / 1.53 | 1.7            |
| Patch    | Bun     | Leaf       | 7.6 / 4.6 | 1.7           | 2.58 / 1.44 | 1.8            |
| Patch    | Bun     | Leaf       | 7.4 / 5.8 | 1.3           | 2.25 / 1.64 | 1.4            |
| Patch    | Bun     | plain      | 8.0 / 5.2 | 1.5           | 2.78 / 1.46 | 1.9            |
| Patch    | Bun     | plain      | 6.0 / 5.2 | 1.2           | 2.28 / 1.59 | 1.4            |

## What the person preferred

Leaf in 28 of 32, clearly in twelve, and the plain page in four, each time slightly. For
asking about a sentence where it stands they preferred Leaf in 31. In the other, they typed
before opening the comment box, so the first letters ran as Leaf's keyboard shortcuts and the
comment landed on the wrong sentence. For the first page alone they preferred Leaf in twelve
and the plain one in eleven, with nine ties.

Every decision, condition and change was kept in all 32 Leaf sessions. In four of the eight
patch reviews, though, the Leaf page still marked the old answer as the chosen one after the
person changed it, with a note beside it.

## What to distrust

- Single pairs run from 0.9 to 2.5 times as long and 1.4 to 3.3 times the cost, so one
  session can fall outside the range above.
- Both agents made a page. Answering in the terminal takes less writing than either, so
  Leaf costs more against that than these figures show. How much more wasn't measured.
- One model wrote every page, played the person and judged. No other model has read these.
- The person's decisions were made not to fit a form's choices, and they looked at a page
  only once its agent had stopped.
- The machine already had the browsers and tools the agents used, so installing them isn't
  counted. Up to four sessions shared it.

The runner, the full requests and every session's chat are in `dev/real-job/`, one commit
for each set:
[services](https://github.com/max-sixty/leaf/tree/d4b53da289a5c7f0ca16f066bb157cace30eda31/dev/real-job/results-11-compare-options),
[services again](https://github.com/max-sixty/leaf/tree/4f2f9da107b035bfeb3bffc76a593e890a151f39/dev/real-job/results-12-compare-options),
[dinners](https://github.com/max-sixty/leaf/tree/cff3e6d47b8fd2a16f01bb682a285e56443072b7/dev/real-job/results-11-plan-meals)
and
[patch](https://github.com/max-sixty/leaf/tree/757cc5a18c74023817732d1ebe9693bb8c4fc317/dev/real-job/results-11-patch-review).
