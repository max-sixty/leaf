# One home per concern for Leaf's forks

A proposal for #8282, for the maintainer to review before any code moves. Every
code reference here is to main at `dc5660eed` (the forks modules are unchanged since
`f1cfe4bae`).

Leaf asks the Claude Code session's model for four kinds of work: the turn-end check
(a light fork), the repair of stale page text (a spawn fork the check starts), the
working line on a thread's waiting messages (a light fork) and a long thread's summary
(a light fork made beside the line fork). The turn-end check also asks for one
completion, the writer of its asks' threads, and page servers ask for completions such
as thread titles. This note maps which piece decides each concern today, names where
two pieces decide the same thing, and proposes the smallest set of homes that covers
them. Nothing here changes behavior: every step below is a move, a merge of two copies
or a deleted repeat.

## Concerns and who decides them today

| Concern                                                                                                                   | Decided today by                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| How a model call runs and reports: the instruction's form, the call kinds, the report's shape, what a failed step reports | `carrier.py` (contract and constructors), `hooks/claude-code.ts` (`carry`, `perform`, `lightFork`, `spawnFork`, `complete`), `hooks/pi.ts` (completions only)                                                                                                                                   |
| When each fork is due                                                                                                     | turn end: the module's `turnEnded` and `clerk.turn_ended`; line fork: the pages follower's `forks.look` and `forks.ask`; summary: `summary_fork.due`, called from `forks.ask`; repair: `clerk.checked` / `clerk.apply_answer` via `clerk.repair`; page-server completions: `completions.listed` |
| Which step takes a report                                                                                                 | `hooks.cmd_fork` (an `if` chain over the basis `kind`: `check`, `ask`, `repair`, `completion`, `line`, `beside`), then `forks.step` again (`line` against `beside`), then `forks.BESIDE` (`beside` by duty)                                                                                     |
| What a fork is told                                                                                                       | each duty's own prompt: `clerk.fork_prompt` and `turn-end-check.md`, `clerk._repair_prompt`, `forks.line_prompt`, `summary_fork.prompt`; the line and summary prompts share `forks.thread_json`                                                                                                 |
| Quoting the agent's guidance into a prompt                                                                                | `clerk.reference_paragraph` and `clerk.guidance`, which `summary_fork` imports                                                                                                                                                                                                                  |
| Reading an answer against its schema                                                                                      | `clerk.read_answer`, which `forks` and `summary_fork` import                                                                                                                                                                                                                                    |
| The effort a fork thinks at                                                                                               | stated three times: the `clerk.py` header, the `forks.py` header, `carrier.light_fork`'s docstring                                                                                                                                                                                              |
| Whether a result may still land                                                                                           | each duty's own fence: `clerk.basis` (no turn opened since the fork read), `forks._awaits_line` (the round is still unanswered), `summary_fork._fence` (the summary would still be in force); the repair lands whatever turns opened                                                            |
| Whether the page is still the session's                                                                                   | read separately in `forks.look`, `forks.ask`, `summary_fork._fence`, `clerk.apply_answer`, and `thread.post_reply`'s `claimed_session`                                                                                                                                                          |
| Writing a result as the agent's own                                                                                       | `thread.py` for all three: `open_thread` (asks), `post_reply` (the line), `cmd_summarize` (summary)                                                                                                                                                                                             |
| Changing page text for the agent                                                                                          | `clerk._fix` / `fixed_source` / `_place` (an in-place edit) and `clerk.repair` / `repaired` / `_changes` / `_published` (the spawn fork), sharing one form for telling the agent what changed                                                                                                   |
| How a result reaches the agent when it isn't on the page                                                                  | `QUEUED`, `queue`, `queued`, `waking` and `heard` in `clerk.py`, used by `summary_fork`, `vendoring.follow_copy`, `hook_transport.carry_turn` and `session.py`                                                                                                                                  |
| The rule that the agent hears each result as its own, at its next step, without being woken                               | stated in the `carrier.py`, `clerk.py` and `summary_fork.py` headers                                                                                                                                                                                                                            |
| Diagnostics                                                                                                               | `interaction_log.note` everywhere, with `carrier.run_facts`: `turn_end_check` and `page_repair` (`clerk._note`), `fork_asked` and `fork_outcome` (`forks`), `summary_fork`                                                                                                                      |

## Where two pieces decide the same thing

1. **The queue of lines for the agent lives in the turn-end check.** `QUEUED` is a
   session-level record with three writers (the clerk, the summary fork, a held-back
   renewal in `vendoring.py`) and two readers (`hook_transport`, `session.py`). Its
   schema already describes all three writers. Because it sits in `clerk.py`, the
   summary fork and vendoring import the turn-end check to tell the agent anything.
2. **Shared helpers live in the turn-end check.** `read_answer` and
   `reference_paragraph` serve every fork, so `forks.py` and `summary_fork.py` both
   import `clerk.py`, and a reader looking for how answers are read starts in the
   wrong module.
3. **Three tables decide which step takes a report.** `cmd_fork` dispatches on
   `kind`, `forks.step` dispatches again on `line` against `beside`, and `BESIDE`
   dispatches a third time by duty. Adding a fork beside the line fork means knowing
   all three.
4. **Repeated rules.** The effort rule and the "agent hears it as its own, at its next
   step" rule each have three copies in module headers. A change to either has three
   texts to keep in step.
5. **`clerk.py` holds two concerns.** At 1,785 lines it holds the check (its
   question, its answer, and putting asks On Me) and the mechanics of changing a
   page's words for the agent (placing and swapping words in the source, reading what
   a revision says, and the repair fork's prompt). Changing page text is the one place
   something other than the agent writes a page's source, so it is the code a reviewer
   most needs to find on its own.

Two things look alike but are not duplicates, so the proposal keeps them as they are:

- **The fences.** Each measures something different (the turn, the round, whether
  the summary is still in force), and each belongs with the duty whose result it
  guards.
- **The claim reads.** Each one sits inside the transaction that acts on its answer.
  A shared predicate would save a line in each place and move no decision.

## Proposed homes

Six modules where there are four today: `clerk.py` splits in two, and the queue gets a module of its own.

| Home                                                    | Holds                                                                                                                                                                                                                                                                                                                                                          | From                                                                                                           |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `carrier.py`                                            | The instruction contract and constructors as now; `run_facts`; `read_answer` and `reference_paragraph` / `guidance`; the one statement of the effort rule; and a table in its header of every duty: its moment, its call, its module and what the agent hears back                                                                                             | adds `read_answer`, `reference_paragraph`, `guidance` from `clerk.py`; the duty table is new prose             |
| `next_step.py` (name open)                              | `QUEUED`, `queue`, `queued`, `waking`, `heard`, and the one statement of the rule that the agent hears each result as its own at its next step                                                                                                                                                                                                                 | moved from `clerk.py`; the copies of the rule leave the `carrier.py`, `clerk.py` and `summary_fork.py` headers |
| `turn_end_check.py`, with `turn-end-check.md` beside it | the check and the steps it runs: `turn_ended`, `checked`, `writer`, `written`, `apply_answer`, `page_facts`, `page_text`, `fork_prompt`, `ANSWER`, putting asks On Me (`_ask`, `_put`, `_told`, `_unasked`, `_owed`), the line for a finding (`_found`), and starting and taking the repair (`repair`, `repaired`)                                             | the rest of `clerk.py`, with its part of the header                                                            |
| `page_repair.py`                                        | How Leaf changes a page's words for the agent and says what changed: the in-place fix (`_fix`, `fixed_source`, `_place`, `_changed`), the page's words at a revision and the difference between two (`_reading`, `_lines`, `_changes`), the line naming the change (`_published`), and the repair fork's prompt and answer form (`_repair_prompt`, `REPAIRED`) | moved from `clerk.py`, with the header's paragraphs on fixing and repairing                                    |
| `forks.py`                                              | the line fork and the round trigger it shares with forks beside it (`look`, `listed`, `ask`, `step`, `route`)                                                                                                                                                                                                                                                  | unchanged, except that `BESIDE` and the second dispatch in `step` go (below)                                   |
| `summary_fork.py`                                       | the summary duty                                                                                                                                                                                                                                                                                                                                               | unchanged, except that it imports `next_step` and `carrier` instead of `clerk`                                 |

`hooks.cmd_fork` stays the one table of report steps. The summary fork's basis carries
`kind: "summary"` in place of `kind: "beside", duty: "summary"`, so `cmd_fork` sends
it straight to `summary_fork.take_answer`, and `forks.step` handles only `line`. A new
duty beside the line fork then adds one entry to `cmd_fork`, one row to `carrier.py`'s
duty table and its module.

`hooks/claude-code.ts` and `hooks/pi.ts` don't change. The module changes only for a
new call kind or a new moment (`carrier.py` already says so). #8278 touched the module
because a spawn fork was a new call kind, which no consolidation in Python avoids.
Under these homes, the repair would have touched `carrier.py`, the module,
`page_repair.py` for its prompt, and the check's `repair` / `repaired` steps.

The split puts `repair` and `repaired` with the check, not with the edit mechanics.
They share the check's basis, its notes and its finding lines, and `apply_answer` calls
`_fix` inside its page transaction. Placing them this way keeps the imports one-way:
`turn_end_check` imports `page_repair`, and `page_repair` imports nothing from the
check.

After the moves, no duty imports another except `forks.ask`, which calls
`summary_fork.due` and `summary_fork.prompt`. That one import is the design the
summary fork's header records: the summary is made at the line fork's moment.

### What moves with the code

- The consumers of the moved names: `commands/hooks.py`, `commands/agent_state.py`
  (`page_facts`), `commands/hook_transport.py`, `commands/session.py`,
  `pages/vendoring.py`, `dev/leaf_dev/prompts.py`, `dev/leaf_dev/fork_eval.py`
  (`_found`), `dev/tests/test_evals.py`, and the tests that name `clerk`
  (`tests/model/test_clerk.py` would split along the module line).
- The contract prose that names `clerk.py` or `.clerk`: `src/leaf/session-lifetime.md`,
  `src/leaf/agent-context.md`, `docs/how-it-works.html`'s Forks tab, and
  `skills/leaf-session-review/SKILL.md`. The queue's state file would take the new
  module's record name. Old `.clerk` files are disposable under "Stage" and need no
  migration.
- The diagnostics' record types (`turn_end_check`, `page_repair`, `fork_outcome`,
  `summary_fork`) keep their names, so `leaf-dev logs timeline` and session review
  read them unchanged.

### Steps, each landing alone

1. Move the queue to `next_step.py` and `read_answer` / `reference_paragraph` /
   `guidance` to `carrier.py`; delete the repeated rule statements.
2. Flatten `BESIDE` into `cmd_fork`.
3. Split `clerk.py` into `turn_end_check.py` and `page_repair.py`, and add the duty
   table to `carrier.py`'s header.

Step 3 is the largest diff and the one most worth the maintainer's judgment: it buys
findability, not fewer mechanisms. Steps 1 and 2 stand without it.

## Effect on #5724 and #5954

**#5724** (the `overtaken` finding misses the package-interface pile) is a question of
what the turn-end fork is asked and how it answers. Its work stays in
`turn-end-check.md` and the check's `FOUND` / `ANSWER`, which move to
`turn_end_check.py` unchanged, and its replay method is untouched. The homes neither
help nor hinder it. A fix lands in one module rather than in a module that also holds
the repair, and `fork_eval.py`'s import of `_found` follows the move.

**#5954** (whether a fork of the session should title Claude Code threads) would land
in `forks.py` alone under these homes. Either the line fork's `ANSWER` gains a
`title` that `route` writes through `thread_titles` while the thread is untitled, or a
title duty sits beside the line fork as the summary does, as one `cmd_fork` entry and
one duty-table row. Neither needs `carrier.py` or the module to change. The completion
path (`completions`, `thread_titles.name_admitted_thread`) stays for threads no line
fork reaches, as that issue's last point requires. The duty table would also show the
one thing the issue must settle that the homes don't: two moments then title the same
thread, the page server's admission and the follower's line fork, and whichever lands
first wins while the thread is untitled. The homes make that overlap visible in one
table. They don't decide it.

## Questions for the maintainer

- Whether to split `clerk.py` (step 3) or stop after steps 1 and 2.
- The new queue module's name (`next_step.py` is a placeholder) and whether its
  record keeps the name `clerk`.
- Whether `carrier.py` should hold the duty table, or `forks.py`, whose header already
  covers the line fork's moment.
