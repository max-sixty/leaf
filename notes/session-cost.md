# What a Leaf session costs beyond Claude Code alone

Measured 2 January 2027 on `main` at 20fdf2dd65, to find what makes Leaf cost more than
Claude Code alone and what would cut it. Eight jobs were each played once with Leaf and
once without, by a scripted person in a real browser and terminal: the two sides got the
same words at the same pauses. Opus 5.6 did a plan settled and built, a code review of
three rounds, a contract marked up with 30 comments in 19 minutes, and a letter. Sonnet
5.6 did a report with charts, a choice between designs, a list kept over an hour-long
pause, and a phone-deal comparison. Every request's tokens came from Claude Code's own
telemetry, priced at the API's rates, and each session's parts sum to its bill.

## Where the difference goes

Leaf cost $15.90 against $4.96, so 3.2 times as much. The contract alone is $5.16 of the
$10.94 difference.

| Cause                                                              |     $ | Share |
| ------------------------------------------------------------------ | ----: | ----: |
| Turn-end checks                                                    |  1.85 |   17% |
| Progress-line forks                                                |  1.61 |   15% |
| Reading the skill, its references and the page reference           |  1.42 |   13% |
| Answering in threads, less the chat the plain side writes          |  1.36 |   12% |
| Deliveries, mostly the same handling texts each time               |  1.25 |   11% |
| Writing the page, whole and by edits                               |  1.16 |   11% |
| Carrying the guides in every later request                         |  0.79 |    7% |
| Checks and pictures                                                |  0.53 |    5% |
| Closing chat after page work, a second telling                     |  0.33 |    3% |
| Claude Code's own prompt, carried over more requests               |  0.25 |    2% |
| The work itself                                                    |  0.23 |    2% |
| Writing the questions a check found, and titles                    |  0.17 |    2% |
| The cache lost over the hour-long pause                            |  0.13 |    1% |
| Claude Code's prompt suggestions, which the plain side had more of | -0.14 |   -1% |

| Job (model)      |  Leaf | Alone | Times |
| ---------------- | ----: | ----: | ----: |
| Contract (Opus)  | $7.08 | $1.92 |   3.7 |
| Plan (Opus)      | $2.87 | $1.08 |   2.7 |
| Review (Opus)    | $2.49 | $0.72 |   3.5 |
| Report (Sonnet)  | $1.01 | $0.59 |   1.7 |
| List (Sonnet)    | $0.97 | $0.21 |   4.7 |
| Designs (Sonnet) | $0.71 | $0.30 |   2.4 |
| Letter (Opus)    | $0.51 | $0.10 |   5.4 |
| Phones (Sonnet)  | $0.26 | $0.05 |   5.3 |

- A third of the difference goes on forks the user never asked for. Each sends the whole
  conversation again, and the newest part of it, 1,000 to 20,000 tokens, isn't cached.
  In the contract a check ran after each of 11 turns, and 4 were thrown away because
  another turn had begun.
- After a pause of over an hour the line fork writes the whole cache again, and the
  session's own turn then writes it a second time.
- No session used a subagent. A 6-minute pause lost no cache.
- Waking itself is cheap. A turn costs about 3 cents whatever it answers, and each answer
  about 9 cents, since comments that land during a turn already join it.

## What cuts it

Each change was replayed on `main` with Opus, three times a side, on the contract's first
12 comments. Figures are means. Parts of the bill a change doesn't touch vary by about
$0.50 between runs, so the part it targets says more than the whole.

| Change                                                    | The part it targets | Whole bill     |
| --------------------------------------------------------- | ------------------- | -------------- |
| Check the pages after a quiet minute                      | $0.59 to $0.17      | $3.23 to $2.70 |
| Write the progress line from the thread alone, with Haiku | $0.37 to under 1¢   | $3.23 to $2.67 |
| Point to handling texts the conversation holds            | $0.34 to $0.20      | $3.23 to $3.09 |

Sonnet writes the line for half a cent, against Opus's 3 cents for a fork, and passed all
10 of its eval cases, where Haiku failed 3.

The first two together, the line written by Sonnet, were played once on three whole jobs:

| Job      | Before | After | Median wait for an answer |
| -------- | -----: | ----: | ------------------------- |
| Contract |  $7.08 | $4.89 | 39 s to 28 s              |
| Report   |  $1.01 | $0.86 | 45 s to 59 s              |
| Designs  |  $0.71 | $0.51 | 55 s to 81 s              |

The report and the designs had 4 and 3 answers, too few to compare waits.

## Trades

Holding a comment back so that others can join it saves little, since comments that land
during a turn already share the next one. Simulated on the contract's 30 comments:

| Held for | Turns | Median wait | Slowest tenth | Saved |
| -------- | ----: | ----------: | ------------: | ----: |
| 0–30 s   |    30 |        25 s |               |    $0 |
| 60 s     |    19 |        32 s |          52 s | $0.37 |
| 90 s     |    13 |        41 s |          69 s | $0.58 |
| 120 s    |     9 |        60 s |         107 s | $0.71 |
| 180 s    |     6 |       105 s |         164 s | $0.82 |

With comments coming twice as fast it saves nothing. Two replays that held them 90 s cost
$2.78 and $3.20, within the noise of $3.11 to $3.35 without.

How many of the eight jobs' checks each quiet period leaves:

| Quiet for | 0 s | 10 s | 30 s | 60 s | 120 s | 300 s |
| --------- | --: | ---: | ---: | ---: | ----: | ----: |
| Checks    |  37 |   30 |   29 |   22 |    11 |    11 |
