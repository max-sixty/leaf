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
