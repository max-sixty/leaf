# What a whole session costs with Leaf and without

Measured from 24 to 26 December 2026, over 48 pairs of sessions with Claude Opus 5.6 as both
agents and as the person. In the median pair, an agent with Leaf worked 1.6 times as long as
the same agent asked for a plain HTML page, and cost 1.9 times as much. The middle half of
the pairs run from 1.3 to 2.0 times as long and from 1.5 to 2.5 times the cost. The gap is
widest for a page that is quick to make: a letter took 48 seconds with Leaf and 16 without.

In 32 pairs the person has a whole job done, over several turns. In the other 16, two for
each of eight kinds of page, the session ends when the agent hands over the page.

## The whole jobs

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

## Eight kinds of page

On 26 December, eight other requests ran twice each on 1fe9959d0d, with the same two endings
and nobody there to answer the agent. The mean of two sessions, Leaf / without:

| Request                                                  | Seconds   | Times as long | Dollars     | Times the cost |
| -------------------------------------------------------- | --------- | ------------- | ----------- | -------------- |
| **Audit** the GitHub workflows of a large repository     | 271 / 269 | 1.0           | 2.68 / 2.55 | 1.1            |
| **Code**: explain how a program picks a directory        | 209 / 155 | 1.3           | 1.53 / 1.11 | 1.4            |
| **House**: work out what three families owe for a rental | 151 / 109 | 1.4           | 0.81 / 0.45 | 1.8            |
| **Incident**: what broke last night, and what to change  | 179 / 115 | 1.6           | 1.18 / 0.81 | 1.5            |
| **Status** of a move to a new billing system             | 90 / 53   | 1.7           | 0.57 / 0.37 | 1.5            |
| **Meeting**: notes to send round, with who does what     | 78 / 31   | 2.6           | 0.61 / 0.22 | 2.7            |
| **Form**: a few ways to ask one more thing on a form     | 212 / 70  | 3.0           | 1.09 / 0.41 | 2.7            |
| **Letter** to parents about a changed school trip        | 48 / 16   | 3.0           | 0.42 / 0.10 | 4.4            |

One pair of Meeting was replaced because the runner closed Leaf's side too early. It had come
to 1.6 times as long and 1.6 times the cost.

Leaf's agent on Letter took last year's letter, which was in the folder, for this year's.
With the year written in it, three more pairs averaged 41 seconds against 16, and $0.39
against $0.10.

## The 48 pairs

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

The sixteen of 26 December:

| Request  | Seconds   | Times as long | Dollars     | Times the cost |
| -------- | --------- | ------------- | ----------- | -------------- |
| Audit    | 306 / 207 | 1.5           | 3.03 / 2.31 | 1.3            |
| Audit    | 236 / 331 | 0.7           | 2.33 / 2.79 | 0.8            |
| Code     | 188 / 152 | 1.2           | 1.48 / 1.01 | 1.5            |
| Code     | 229 / 157 | 1.5           | 1.58 / 1.21 | 1.3            |
| House    | 149 / 111 | 1.3           | 0.83 / 0.44 | 1.9            |
| House    | 153 / 107 | 1.4           | 0.79 / 0.45 | 1.8            |
| Incident | 222 / 121 | 1.8           | 1.37 / 0.91 | 1.5            |
| Incident | 136 / 108 | 1.3           | 0.99 / 0.71 | 1.4            |
| Status   | 95 / 54   | 1.8           | 0.61 / 0.36 | 1.7            |
| Status   | 85 / 51   | 1.7           | 0.53 / 0.38 | 1.4            |
| Meeting  | 91 / 32   | 2.8           | 0.67 / 0.24 | 2.8            |
| Meeting  | 65 / 29   | 2.2           | 0.56 / 0.21 | 2.7            |
| Form     | 214 / 64  | 3.3           | 1.09 / 0.34 | 3.2            |
| Form     | 209 / 75  | 2.8           | 1.09 / 0.47 | 2.3            |
| Letter   | 42 / 16   | 2.6           | 0.43 / 0.10 | 4.3            |
| Letter   | 54 / 16   | 3.4           | 0.41 / 0.09 | 4.6            |

## What the person preferred

In the whole jobs, Leaf in 28 of 32, clearly in twelve, and the plain page in four, each time slightly. For
asking about a sentence where it stands they preferred Leaf in 31. In the other, they typed
before opening the comment box, so the first letters ran as Leaf's keyboard shortcuts and the
comment landed on the wrong sentence. For the first page alone they preferred Leaf in twelve
and the plain one in eleven, with nine ties.

Every decision, condition and change was kept in all 32 Leaf sessions. In four of the eight
patch reviews, though, the Leaf page still marked the old answer as the chosen one after the
person changed it, with a note beside it.

On 26 December the person got both pages and did one job on each, such as naming the line to
change. They preferred Leaf in 11 of 16 and the plain page in 5: both of Status, both of Form
and one of Audit. Both picks for Letter were partly for a warning about a clash of dates that
came from last year's letter, and was wrong.

## What to distrust

- Single pairs run from 0.7 to 3.4 times as long and 0.8 to 4.6 times the cost. Two pairs
  are too few to rely on one kind of page's figure.
- Services is 16 of the 48 pairs. Counting each of the eleven requests once, the median is
  1.6 times as long and 1.8 times the cost.
- Both agents made a page. Answering in the terminal takes less writing than either, so
  Leaf costs more against that than these figures show. In code reviews of three merged
  changes on 26 December, it cost about twice as much as plain Claude Code answering in the
  terminal: 1.9 times for
  [GitLab's language server](https://github.com/max-sixty/leaf/tree/0ed6cb8c437052f4ddbc887298c3db6a10c86bf0/dev/real-job/reviews/openings),
  and 2.2 for Omnibus GitLab and 2.3 for Wireshark
  ([both](https://github.com/max-sixty/leaf/tree/5f74458d7ecc110be376ee558326e471aa1dff0a/dev/real-job/reviews/openings-3)).
  Its review ended 3 to 6 minutes later. Each side ran three to nine times, and with Leaf a
  subagent did the reviewing.
- One model wrote every page, played the person and judged. No other model has read these.
- In the whole jobs, the person's decisions were made not to fit a form's choices, and they
  looked at a page only once its agent had stopped.
- The machine already had the browsers and tools the agents used, so installing them isn't
  counted. Up to four sessions shared it.

The runner, the full requests and every session's chat are in `dev/real-job/`, at these
commits:
[services](https://github.com/max-sixty/leaf/tree/d4b53da289a5c7f0ca16f066bb157cace30eda31/dev/real-job/results-11-compare-options),
[services again](https://github.com/max-sixty/leaf/tree/4f2f9da107b035bfeb3bffc76a593e890a151f39/dev/real-job/results-12-compare-options),
[dinners](https://github.com/max-sixty/leaf/tree/cff3e6d47b8fd2a16f01bb682a285e56443072b7/dev/real-job/results-11-plan-meals),
[patch](https://github.com/max-sixty/leaf/tree/757cc5a18c74023817732d1ebe9693bb8c4fc317/dev/real-job/results-11-patch-review),
[audit and letter](https://github.com/max-sixty/leaf/tree/c78ceb4335c8fd6ef6a437fd269ea3a8fe71d711/dev/real-job/pages),
[code, status and the letter again](https://github.com/max-sixty/leaf/tree/ec41074284f25bda512b7eb81d703235cec07c5b/dev/real-job/pages),
[meeting and form](https://github.com/max-sixty/leaf/tree/8e378f967c48238532ef8dc0b7d9c75a5890c2a0/dev/real-job/pages)
and
[house and incident](https://github.com/max-sixty/leaf/tree/d59b34e473457eeb77936411581714b9be16e93c/dev/real-job/pages).
