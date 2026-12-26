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
