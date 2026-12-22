# What a whole session costs with Leaf and without

Measured on 22 December 2026, on Leaf at 02c4040b26. Over six sessions, an agent with
Leaf worked 1.2 to 2.3 times as long as the same agent asked for a plain HTML page, and
cost 1.5 to 2.6 times as much. That is two sessions for each of three requests, with
Claude as both agents and as the person.

## What ran

A model plays a person who has one piece of work done twice, by two real Claude Code
sessions on the same model: one with Leaf installed, whose request ends "Make it a Leaf
page.", and one without, whose request ends "Make it an HTML page I can open in my
browser." The rest of the request is the same, word for word. In each session the person
makes three decisions, one with a condition, asks about a sentence, changes one decision,
leaves, and comes back to see what was done. What they want is fixed before the run, and
both agents got every decision, condition and change right in all six.

The requests:

- **Services**: compare four transcription services for a podcast network and say which to
  pick, for a page that will be shown to the person who holds the budget.
- **Dinners**: plan five dinners round an allergy, a budget and what is in the fridge, with
  a shopping list, for a phone and a laptop.
- **Patch**: review a change to an upload's retries and choose whether to ship it.

## The six pairs

Each cell reads with Leaf / without. Minutes count only the agent's work, over the whole
session. Dollars are at list prices and include the model calls Leaf makes itself.

| Request  | Went first | Minutes   | Times as long | Dollars     | Times the cost |
| -------- | ---------- | --------- | ------------- | ----------- | -------------- |
| Services | Leaf       | 5.3 / 1.9 | 2.8           | 1.76 / 0.59 | 3.0            |
| Services | plain      | 3.1 / 1.8 | 1.7           | 1.23 / 0.58 | 2.1            |
| Dinners  | Leaf       | 7.0 / 4.2 | 1.7           | 2.41 / 1.06 | 2.3            |
| Dinners  | plain      | 7.7 / 8.3 | 0.9           | 2.46 / 1.71 | 1.4            |
| Patch    | Leaf       | 7.8 / 5.3 | 1.5           | 2.78 / 1.64 | 1.7            |
| Patch    | plain      | 4.7 / 5.4 | 0.9           | 2.27 / 1.68 | 1.4            |

The mean of each request's two sessions, as recorded:

| Request  | Times as long | Times the cost |
| -------- | ------------- | -------------- |
| Services | 2.3           | 2.6            |
| Dinners  | 1.2           | 1.8            |
| Patch    | 1.2           | 1.5            |

**Two delays that had nothing to do with either page move two of those times.** In the first
services session, the agent with Leaf waited 83 seconds on a download that never finished.
In the second dinners session, the plain agent spent 126 seconds on ticks its browser lost
on reload. Taken out by hand, services come to 1.9 and dinners to 1.4, so the range is 1.2
to 1.9. The dollars stand as they were.

## What the person preferred

Leaf in all six, clearly in three: both patch reviews and one week of dinners. Each time
they named asking about a sentence where it stands, and coming back to a current page that
counts what waits on them. Nobody preferred Leaf for the first page: three ties, and three
for the plain one.

## What to distrust

- Two sessions a request can't rank small differences: single pairs run from 0.9 to 2.8
  times as long.
- One model wrote every page, played the person and judged. No other model has read these.
- The person's decisions were made not to fit a form's choices, and they looked at a page
  only once its agent had stopped.

The runner, the full requests and every session's chat are at
[89233a93e0](https://github.com/max-sixty/leaf/tree/89233a93e0801ed19aa021133f462d92b20fde0f/dev/real-job),
in `results-8/`.
