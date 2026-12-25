# One person, one job, two real agents

A model plays a person who has a piece of work done twice: once by a real Claude Code
session with Leaf installed, and once by the same agent without it, asked for an HTML page.
The person asks for the page, makes three decisions (one with a condition), asks about one
sentence, changes a decision, leaves, and comes back to see what was done. What they want
is fixed in `jobs.json` before any counted run, so each side can be checked against it.

- `run.py` plays one run. `side.py` holds each session: the `claude-code` journey's own
  interactive session, in a terminal, alive from the request to the end. `tools.py` is what
  the person has: a chat with each agent, a browser window for each, and leaving the desk.
  `person.md` is all the person is told, and never says that one side has Leaf.
- `score.py` counts what a run cost the person and the agent, from its records.
- `keep.py` copies a run's evidence to `results/`, without paths or page keys.
- `leaf-faults.py` shows two Leaf faults the runs met, each on the smallest page that has it.
- `later.py` times each message after the first page, with the person's messages fixed and a
  tab left open, so no model plays the person.
- `phases.py` and `timeline.py` say where a session's minutes went, and `holds.py` checks
  that a page still sends, reloads and undoes.
- `waits.py` times each message of a finished run and says what the session's minutes were
  spent on. `early.py` says what someone who starts on a Leaf page before it is finished
  loses. `results-2/`, `results-3/` and `results-4/`
  hold the eight runs again on three later versions.
- `saved.py`, left running beside the runs, keeps the plain side's versions for `waits.py`.
  `tables.py` prints a kept set's tables. `extra.py` says where a Leaf session's seconds and
  dollars beyond its plain one went. `results-8/` holds six runs on `main`'s `02c4040b26`.
  `steps.py` lists each step of the first page and of each message, on both sides.
  `results-11-patch-review/` holds eight runs on `4847c25aa3` and the Bun server.
- `run.py`'s `leaf-nopage` and `nopage-leaf` put Leaf beside an agent nobody asks for a page,
  with `person-no-page.md` for the person. `nopage.py` sums up such a set, and
  `results-12-patch-no-page/` holds eight runs.
- `routes.py` lists how each message of a kept run was sent: the page's form, a comment or
  the chat. `copies.py` times each answer beside the phone copy it came with.

The request is the one in `evals/launch/` on `hc/form-first`, or patch-review's in
`evals/patch-review/request.md`, word for word, with one sentence after it: "Make it a Leaf page." or "Make it an HTML page I can open in my
browser."

## Run it

`--leaf` names the commit of Leaf to run, `HEAD` unless you say:

```bash
uv run --frozen python dev/real-job/run.py plan-meals leaf-plain --leaf <commit> --run 1
uv run --frozen python dev/real-job/score.py .tmp/real-job/runs/plan-meals-leaf-plain-1
```

`leaf-plain` gives the person the Leaf session first, and `--way chat` makes them someone who
writes only in the chat. A run takes 15 to 25 minutes, and four can run at once. It needs `tmux`, `bwrap` and a Claude Code login.

It stands outside `evals/` because Promptfoo runs one prompt at a time, and here two
sessions and a person stay alive together.
