# Faults found by playing an agent's histories

Played on Linux (4 cores), with Leaf's server on Bun, from `6867695ba` of `main` on.
`HISTORY_FUZZ_KNOWN=1` plays past a fault listed here, and counts it.

## 1. A comment made just as the user sends a prompt wakes Claude a second time, for nothing

**What the user does.** Claude's turn is over. They comment on the page, and within
about a third of a second of the comment, before or after it, press Enter on a prompt in
the terminal.

**What they see.** The prompt's turn answers the comment. Then Claude is woken again, by
"PAGE has new input, which arrives with this message", and that turn finds no input. The
agent has been told something false, and the user pays for a turn that has nothing to do.
No words are lost.

**The steps.**

```bash
.venv/bin/python dev/history_fuzz/waking.py --times 3 \
  --replay dev/history_fuzz/waking_cases/a-comment-as-a-prompt-is-sent.json
```

**How often.** 3 of 3 for a comment that lands up to 0.25 s after the prompt is sent, on a
quiet machine. The prompt's hook takes that long to record that a turn has opened, and
a loaded machine takes 1 to 2 seconds. 9 times in 20 random histories.

**Where.** `shouldWake` in `server/agents/watch.ts`. The watch that the last turn's Stop
started wakes wherever Leaf's own record says that turn is closed
(`isTurnClosed(lifecycle) ||`), and leaves out what Claude Code's record says, though
`liveTurn` is in its hand and says `busy` since a moment after the turn closed. The
page's server asks that for a session that has just resumed, and `laterTurnWakes` asks it
for a later turn. The rule is older than the server on Bun: `should_wake` in
`src/leaf/commands/session.py` had it before e0b98a7b5 (#7191, 25 November), as far back as
this clone goes, and 8a8312a75 (#11516) carried it over.

A turn whose prompt hook was killed is woken in the same way while it works, for a task it
has just created and not yet started (once in about 100 histories).

**In an ordinary week?** Seldom: someone who comments and then turns to the terminal at
once, or who has two windows open. It costs a turn each time.

## 2. A pick whose question the agent has since taken out reaches it with a wrong account

**What the user does.** Claude asks in a thread, "Which?", with options. The user picks B.
Before Claude has heard that, it edits its message to "Never mind, I'll use A."

**What goes wrong.** The pick is handed over once and names B, but it says nothing of
where it was made: `threads` is empty in the event and in the batch. Its instructions say
"The user already sees the action applied", though the thread no longer shows the pick, and
"This action owes no answer of its own", though the same pick with its question still
there owes a reply. The user chose, sees their choice vanish, and may hear nothing. What
tells Claude is the edit's own output (`edit-answered-widget`), which it may take for old
news.

**The steps.** Comment, ask in the thread, pick, edit the message to plain words, then
open a turn.

```bash
.venv/bin/python dev/history_fuzz/saved.py --times 3 --out /tmp/pick.jsonl \
  dev/history_fuzz/cases/a-pick-as-its-question-is-taken-out.json
```

**How often.** 3 of 3.

**Where.** `threadStructure` keeps only the widgets that a message's latest words hold, so
`threadByWidget` (`threadMarkupReading`, `server/records/projection.ts`) has no thread
for the pick, and `eventFacts` and `answerByInput` have nothing to say of it. The first
"action" clause of `browser/runtime/kernel-registry.json` has no condition. The same on
0ba4195a3^, so #11873 didn't bring it. The Python that 8a8312a75 (#11516) ported read a
message's latest words too, so it's older than the port.

**In an ordinary week?** Rarely: the agent has to edit its own question in the moments
between the pick and its next hook.

## 3. With no tab open, the second of two quick saves can stay unpublished

**What the agent does.** It saves a page twice within a quarter of a second, with no tab
open, as two edits in a row do.

**What goes wrong.** The page's server puts the first save live and not the second, and
looks at the page no more until something else moves. The next turn's end, a command
that reads the page, or a tab that opens puts it live. Until then the page's row on other pages
gives the title, questions and threads of the save before.

**The steps.**

```bash
.venv/bin/python dev/history_fuzz/flurry.py 70 --pairs
```

**How often.** 3 of 70 pairs, and 3 of 40. The last of five quick saves stuck in 5 of 46
runs (without `--pairs`) on a busy machine. None of 70 pairs or 150 longer runs with a
tab open (`--tab`), whose own reads put the save live.

**Where.** `withMoment` in `server/serving/page-source.ts` takes the token of the page's
files inside `withActivatedPage`, after the source was read. A save between the two is in
the token and not in the version, so `runRefresh` (`server/serving/listing-publisher.ts`)
finds `reading === lastReading` and returns. With 150 ms put between the two, 8 of 12
pairs stuck. With the token taken before the source was read, and the same 150 ms, none
of 30 did. 8a8312a75 (#11516) shows it too (1 of 40), and the Python it ported took the
two in the same order (`state_read`), so it's older than the port.

**In an ordinary week?** Often, but nobody is likely to notice.

## 4. A save puts the agent's new sentence in a paragraph it doesn't belong to

**What the user does.** A letter (`lf-draft`) says "We open at nine." / "The door is on Elm
Street." / "Bring a coat." They open it, add the paragraph "Parking is free.", and change
the two after it. Meanwhile Claude adds "Ring twice." to the one about Elm Street. The user
saves.

**What they get.** "Parking is free. Ring twice.", and nothing about ringing by the door on
Elm Street. The same happens when they take a paragraph out and change the next ones, or put
one first and change the next. The letter that goes on the log as the user's words says
something neither of them wrote, and nothing points to it.

**The steps.** The first prints three such letters and counts made-up ones. The second
plays the history in Chromium that met it.

```bash
~/.bun/bin/bun dev/history_fuzz/bun/merge.ts
.venv/bin/python dev/history_fuzz/saved.py --times 3 --out /tmp/letter.jsonl \
  dev/history_fuzz/cases/an-agents-sentence-saved-in-another-paragraph.json
```

**How often.** Each time for those letters, and 3 of 3 for the history. In 20,000 letters
where the user changed one to three paragraphs, 890 saves put the sentence in another
paragraph.

**Where.** `mergeBy` in `packages/default/widgets/lf-draft.ts`. Where the user added or
took out a paragraph and changed one beside it, `diffArrays` pairs paragraphs by position,
so "Parking is free." stands as the new form of the paragraph on Elm Street. `same` then
takes the two for changes to one paragraph, and merges their sentences.

**The commit.** 41ae88c44 (#11846). The `mergeParagraphs` it replaced put none of the same
20,000 in another paragraph, and left more of the agent's sentences out: 6,008 against
2,939.

**In an ordinary week?** Yes, for someone who edits a letter as Claude does. It takes an
added or removed paragraph next to a changed one.

## 5. A pick on a question the page never asked, or settled as it asked afresh, wakes nobody

**What the user does.** A page lists a question the agent has already settled. The user
opens it and picks another option.

**What they get.** The page ticks the new option, and the agent isn't told. The pick goes
to it only beside the next thing that does wake it, so until the user writes something
they wait for work nobody has begun. `leaf page state` leaves the question out of
`questions`, though `state` holds the pick. It happens where

- the page's first version with the question has it `settled`, as a list of decisions
  already made does; or
- the version that settles the question also marks the whole `lf-options` `restated`, a
  small slip from the advice to mark the options they had picked (#11775).

Where the page asked the question first and then settled it, the same pick does wake the
agent (`asked`, below).

**The steps.** Each opens the settled question in Chromium, picks, and waits as an agent
does.

```bash
.venv/bin/python dev/history_fuzz/settled.py born
.venv/bin/python dev/history_fuzz/settled.py restated
.venv/bin/python dev/history_fuzz/settled.py asked
```

**How often.** Each time: 3 of 3 for `restated` and for `born`.

**Where.** `onceAsked` in `server/records/projection.ts` counts a question only where an
earlier version asked it since it was last restated. Neither of these was, so the pick
answers no question, and admission stamps it `attention: false`.

**The commit.** 637902a1c (#8291). The rule is deliberate: `awaits` in
`browser/registry.json` says an element that never asked creates no question. That a pick
there then wakes nobody seems not to have been weighed.

**In an ordinary week?** Yes, for someone who changes their mind about a decision on a
page that lists the ones already made.

## Allowed by a contract, for the maintainer to weigh

- **After a session is resumed, nothing watches its pages until the user's first prompt.**
  If the page's server dies in that time, the page stays down until they type.
  If Claude Code takes the one message the server sends and opens no turn for it, a comment
  waits for the next prompt too. `server/agents/session-lifetime.md`, "Nudging a session
  with no watcher" and "Lifetime".
- **A question stays in Questions while its thread owes an answer to a pick.** The user
  comments on a page question, the agent answers, then asks something in that thread
  with a widget, and the user picks there. The agent now owes an answer in the thread, yet
  the page's question still waits on the user. `events.md` ("While the agent owes an answer
  in a thread") says it should leave Questions, as it does when the user writes words.
  `anchorsWithAgent` (`server/records/questions.ts`) reads `updatesToAnswer`, which counts
  messages and edits but no picks; it did so before the port (8a8312a75) too. Nothing is
  lost. 3 of 3 plays.
