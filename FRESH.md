# Delivery, written today

Working note for this branch; delete it before the branch lands. "Lines" are source lines
without comments, docstrings and blanks. Schema text counts as source.

## The route now

One update takes seven shapes between the log and the agent:

1. the logged event;
2. the event with its facts (`event_facts`) and what is asked now (`answer`, `waiting`, `settled`, `discussed`);
3. the event in a batch with `handling` (`handled`);
4. the event in a frozen envelope with a filled-in `answer.ref` (`envelope`), stored whole in
   `deliveries/<id>.json` under a 365-line schema;
5. that envelope with `ack` beside `acknowledge` (`confirmed_envelope`, `reader_envelope`);
6. 3,500-character slices of the serialized envelope (`delivery_reading`);
7. its `refs` copied into the page log by the pickup, folded into `pickup_refs` by `workflows`, and
   bound back onto `activity.answers` as `ref`.

Shapes 4 to 7 come from one early choice: **a delivery is a frozen copy**. A copy needs a
schema, a shape number and a refusal for another Leaf's shape. An `answer.ref` that points into
the copy stops working when the copy can't be read, so the log needs a second record of refs, a
test for whether each ref is still readable, and a second route that delivers an update again
because its ref died. Everything in the copy but the list of events is a reading of the log.

Text is cut to fit in five places. The hook's inline-or-pointer choice protects a harness that drops
long hook output. `thread_context.SHOWN` bounds a thread, and `elided` says so. A section's `about`
is an excerpt. `READ_BYTES` picks between a whole reading and slices, and `READ_CHARS` cuts the
slices. The last two serve only `leaf delivery read` and `leaf wait`, though `leaf page state` and a delivery
that starts a Codex turn print whole at any size.

No instruction in the kernel registry or `skills/leaf/` tells the agent to use `created_at`, a
batch's `claim` or a batch's `through_seq`.

## What someone could no longer rely on

From memory of the callers, before reading the bodies again. "Untied" marks one I can't tie to
something a person or agent does.

| #   | Guarantee                                                                                                 | Who and how often                            |
| --- | --------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| 1   | What I say or decide on a page reaches the agent, once, with my words whole                               | every update                                 |
| 2   | The agent is told what each update asks of it and how to answer it                                        | every update                                 |
| 3   | The agent gets the thread behind my message, even after a compaction                                      | every reply                                  |
| 4   | An update a harness dropped (Escape, a crash) comes again                                                 | each interrupted prompt                      |
| 5   | An answer goes to the message it answers, on the right page, and is refused if I have added to the thread | every answer                                 |
| 6   | If another session takes the page, it gets what is still owed, and the old one can't answer it            | page handover, occasional                    |
| 7   | The page says Delivered only once a turn has the update                                                   | every update                                 |
| 8   | What I changed without sending goes with my next message                                                  | each saved draft or moved card               |
| 9   | An agent, its worker, or the same session after a compaction can read a delivery again                    | long sessions                                |
| 10  | A long delivery can be read in full                                                                       | rare                                         |
| 11  | A turn that gets a delivery twice is told so                                                              | Codex queue failures, rare                   |
| 12  | The waking line quotes me, so an approval check sees my request                                           | every wake                                   |
| 13  | A second reading is byte for byte the first                                                               | untied                                       |
| 14  | A delivery written by another Leaf version is named as such                                               | untied; the update can be read from the page |
| 15  | A delivery names its creation time and its capture-time owner                                             | untied                                       |

## Each module, written today

| Module                  | Lines now | Written today |
| ----------------------- | --------: | ------------: |
| `agents/delivery.py`    |     1,228 |     about 780 |
| `agents/thread.py`      |     1,156 |   about 1,120 |
| `commands/hooks.py`     |       396 |           396 |
| `records/workflows.py`  |       366 |     about 355 |
| `agents/agent_queue.py` |        76 |            76 |

**`delivery.py`.** A delivery is a list of log events. `deliveries/<id>.json` holds an id and, per page,
the events' ids; reading a delivery reads those events from the log as they now stand. An
`answer.ref` is the page, the input and a digest of the session that holds the page. Gone: the frozen envelope and its schema, the
placeholder ref and its fill-in, `refs` on pickups, `pickup_refs`, ref readability, redelivery for a
dead ref, text slices with `--part`, `next` and `pending_parts`, and the refusal for another Leaf's
delivery. Left: choosing what waits, reading its facts, inline or pointer, pickup and ack,
the transcript's confirmation, and the wake quote.

**`thread.py`.** It takes over resolving a reference, and loses the captured `input` and `claim` fences.
The rest is the agent's own writes and their refusals, one per declaration, and is about as small as
that job.

**`workflows.py`.** It loses `pickup_refs`. The fold itself is the job: which updates are settled, and by
what.

**`hooks.py`, `agent_queue.py`.** About as small as their jobs. `agent_queue` is a list with a wake flag.
`hooks` is one branch per harness event and the pages follower.

## The one to prove

`delivery.py`, as above. The ratio is the best available because one choice holds up all of it, and
the user sees nothing different. What an agent would notice:

- `answer.ref` reads `<page>:<input>:<owner>`, where the owner is a digest of the session that holds
  the page, so it is usually longer. A batch of eight owed answers grew by about 160 bytes.
- Reading a delivery again shows its updates as they stand: an update answered since shows no
  `answer`, and its thread shows what was said since.
- A delivery prints whole, at any size, and `--part` is gone. If a harness cuts the output, the
  agent reads it again into a file.
- A reminder of several owed updates points at one delivery that holds them all.
- `created_at`, `claim` and `through_seq` are gone from what it reads.

The pickup's schema changes (`refs` goes, `reminder` comes), so the page protocol moves to 91.

## Guarantees that cost the most code

For the maintainer to weigh; this branch keeps them all. Lines are in `src/`.

| Guarantee                                                                                                    |                                                            Lines | What a user would see without it                                                             |
| ------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------: | -------------------------------------------------------------------------------------------- |
| Input a harness dropped (Escape, a crash) comes again, and is acknowledged only once the transcript shows it | about 90 in `delivery.py`, plus each harness's transcript reader | After Escape during a prompt's hooks, a comment stays unread until the user nudges the agent |
| A hook hands long input over as a pointer, once a turn                                                       |               about 120 in `hook_transport.py` and `sessions.py` | Always sending a pointer costs one command each time                                         |
| A reminder comes once until the work moves                                                                   |                                                         about 85 | Repeated or missing reminders                                                                |
| What the user changed without sending goes with their next message                                           |                                                               53 | The agent reads the page state to see a saved draft                                          |
| Each input names the questions it may answer (`waiting`, `settled`, `discussed`)                             |                                about 45, plus `log/questions.py` | The agent finds them in `leaf page state`                                                    |
| A turn that gets a delivery twice is told so                                                                 |                                                               43 | Rare repeated work after a failed `codex queue`                                              |
