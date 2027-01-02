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
