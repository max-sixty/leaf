---
name: leaf-session-review
description:
  Reviews the user's Leaf pages and the conversations behind them, to say what got in
  their way and draft a note they can send to Leaf's author. Use when the user asks to
  review their Leaf sessions, how Leaf is working for them, or for feedback on Leaf.
allowed-tools:
  - Bash(leaf --version)
  - Bash(leaf page list:*)
  - Bash(jq:*)
  - Read(~/.local/state/leaf/pages/**)
  - Read(/${CLAUDE_PLUGIN_ROOT}/**)
---

# Leaf session review

Find out how Leaf has worked for this user, from the record their pages and
conversations left. The user learns what they could do differently, and Leaf's author
learns what Leaf should do better. Both rest on what only real use shows, such as a
comment the user had to make twice, an answer that came late or missed the question, a
page they gave up on for the chat, or a command that the agent had to work around.

## Where the record is

Cover the last 14 days, unless the user names a period.

**Pages.** Each directory in `~/.local/state/leaf/pages/` is a page, and `leaf page list`
names any kept elsewhere. If `leaf` isn't on `PATH`, run `../../bin/leaf` from the
directory holding this file. A page's directory holds:

- `events.jsonl`: what the user and the agent did on the page, oldest first.
- `revisions/`: the page as it stood after each change.
- `observations.jsonl`, with older days compressed in `observations/`: what happened
  around those events, such as each `leaf` command the agent ran and why it was
  `refused`, each model call Leaf made in the background and its `usage`, and errors in
  the browser. Leaf deletes these after about 14 days.

Read these files yourself, since `leaf`'s own commands can fail on a page that another
version of Leaf wrote.

**Conversations.** In `events.jsonl`, what the agent did names its conversation, as
`session`. The transcript is at:

- Claude Code: `~/.claude/projects/*/<session>.jsonl`
- Codex: `~/.codex/sessions/*/*/*/rollout-*-<session>.jsonl`, or the same name in
  `~/.codex/archived_sessions/`
- Antigravity: `~/.gemini/antigravity*/brain/<session>/.system_generated/logs/`
- Pi: `~/.pi/agent/sessions/*/*<session>.jsonl`

These are all of the user's files that you need, since their own instructions are already
in your context. Read them with `jq`, `grep` and `gzip -dc` alone, on the paths above and
one command at a time, so that the user approves each folder once rather than every
command:

```bash
jq -c 'select(.author == "user") | [input_filename, .ts, .text]' ~/.local/state/leaf/pages/*/events.jsonl
```

## Findings

Read everything the user said and did on the pages first, then the conversation around
each moment that went badly, to learn why it did. Then look for costs they may never have
noticed, such as a command refused again and again, what Leaf spent in the background, or
an instruction lost when a long conversation was compacted.

A finding says what happened, how often and out of how many, and what to change so that
it doesn't happen again. The change is Leaf's to make, or the user's where a habit, a
setting or their own instructions would do it.

An update may have fixed a fault in Leaf since. Where a `leaf` command can show it, load
the `leaf` skill, try it on a scratch page, and drop it if it's gone. Report any other as
"seen on <date>, not tried since", since reading the code doesn't settle it.

## What the user gets

Give the user the few findings that cost them most, each with the moment it comes from,
and say what worked well.

Then draft the note to Leaf's author from the findings about Leaf. Write it as if anyone
will read it, because it may be posted in public. Describe each situation in general
words, such as "a review page with about 40 comments", and leave out names of people,
projects and pages, paths, ids, and anything quoted from a page or a conversation. Add
the version (`leaf --version`) and the harness.

Show the user the note and ask whether to send it. Once they agree, open it as an issue
on `max-sixty/leaf`, or leave it with them to send another way. Post nothing, and change
none of their settings or instructions, before they agree.
