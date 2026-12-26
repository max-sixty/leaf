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
- `costs.py` splits a review's time and dollars into what they went on.
- `reads.py` lists what a review's session read of Leaf, in order, and each check after a turn.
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
- `steps.py` lists every step of a session with its seconds and dollars. `chain.py` puts a kept
  set's steps in order for each version of Leaf, and `ranges.py` prints its ratios with the
  lowest and highest run. `results-11-compare-options/` holds eight runs, on `main`'s
  `4847c25aa3` and on the Bun server at `842135a028`.
- `page.py` and `window.py` are for a `page` job ("First pages").
- `routes.py` lists how each message of a kept run was sent: the page's form, a comment or
  the chat. `copies.py` times each answer beside the phone copy it came with.

The request is the one in `evals/launch/` on `hc/form-first`, or patch-review's in
`evals/patch-review/request.md`, word for word, with one sentence after it: "Make it a Leaf page." or "Make it an HTML page I can open in my
browser."

## Reviews

A job whose `kind` is `review` in `jobs.json` is one merged change of a public project. Its
person asks for a review, asks three questions, has one finding mended, decides, and has the
agent write the comment for the merge request; `person-review.md` is what they are told. The
request is the same on both sides, and the Leaf side's ends with "Use Leaf."

- **The checkout.** `run.py` makes each side its own, under `/tmp/work-review`, so one review runs at a time: `target` at `base`, and `review` checked
  out at `head`, with no remote, tag or other branch. `prepare` then runs in it under that
  side's home, before either session starts. Its first command fills `$CACHE`, kept between
  runs. `env` adds to the session's environment, where `{work}`, `{home}` and `{was}` stand
  for the checkout, the home and the variable's earlier value.
- **What a session can find.** Both run behind Bubblewrap with an empty `/tmp`, without this
  checkout or the machine's own sessions, and with the same short list of variables. A plain
  side whose environment names Leaf stops the run. WebFetch is refused on both sides, and
  nothing stops a shell command from fetching the project's later history, so search both
  transcripts for its host after a run.
- **What the person sees.** `./chat A --screen` prints the terminal as it is drawn. `./wait`
  comes back when the agent says something, since a person at a terminal sees it. After each
  thing they do in the browser, `windows.jsonl` and `windows/` keep the words and a picture of
  their window.
- **What is left.** `screens.jsonl` in each side's directory holds every change of the
  terminal's screen, and `branch.diff` what the agent did to the branch. `review.py count`
  counts what the side cost the person, and `review.py terminal` draws the terminal as it
  stood at a given second.

```bash
uv run --frozen python dev/real-job/run.py glab-active-json leaf-plain --leaf <commit> --run 1
uv run --frozen python dev/real-job/review.py count .tmp/real-job/runs/glab-active-json-leaf-plain-1
uv run --frozen python dev/real-job/keep.py --to reviews/glab-active-json RUN_DIRECTORY
```

Each change has a directory under `reviews/`, with the faults it really had in `truth.md`,
written before its first run. `claims.py list` writes down what each side claimed, and
`claims.py mark` has a session that can't see which side said what mark each claim by running
the code. Check its marks yourself before you report a claim as false.

Claude Code draws words said before a slow command at once and writes them to its transcript
only when the command ends, so `./wait` and `./chat` give the person such words up to 30 s
late. The counts use the time they were drawn.

## Questions about data

A job whose `kind` is `data` is one quick question about a file. Its person asks it, checks one
figure, asks about one thing by pointing at it, asks one more question and says what they'll do;
`person-data.md` is what they are told. `files` in `jobs.json` holds addresses, fetched once and
never committed. `--unasked` runs the Leaf side alone, without "Use Leaf." and with nobody to
answer, and stops at the first answer.

```bash
uv run --frozen python dev/real-job/run.py shop leaf-plain --leaf <commit> --run 1
uv run --frozen python dev/real-job/run.py shop leaf --unasked --leaf <commit> --run 1
uv run --frozen python dev/real-job/data.py story .tmp/real-job/runs/shop-leaf-plain-1
```

`--handoff NAME` runs the Leaf side alone with the whole request, nobody there, and a stop at
the first handoff, to compare versions of Leaf on the first answer. `handoff.py measure` then
says when the page could be opened, what was checked and read, and what it cost, and
`handoff.py drawn` what the terminal showed and when. `data/answer-first.md` holds one such
comparison.

`data.py` also counts a run's words and seconds, lists its steps and copies its evidence.
`data/README.md` holds what twelve such pairs showed.

## First pages

A job whose `kind` is `page` is an ordinary request for a page, asked of both sides at the same
time, with nobody there to answer and a stop at the first handoff of each. Then four readers who
aren't told what they are looking at say which page they would rather have been sent, a person does
the job they wanted the page for on both, and each statement is marked against the truth.

Each job has a directory of its own, `pages/<job>/`, whose name is one word:

- `folder/` is all a session finds in its working folder. A job that works on a public project
  leaves it out and names `clone` in `job.json`: `{"repository": "https://…", "commit": "<40
  characters>", "paths": ["src"]}`, fetched without its history; `paths` may be left out.
- `job.json` has `kind` (`page`), `window` (`phone` or `desktop`), `request` (without either
  side's last sentence, which `run.py` adds), `why` (who the person is, a paragraph that starts
  "You are …") and `wish`, a list of what they want done, in order, with the details you chose.
- `truth.md` is what is true, for whoever marks the statements. No session sees it.

```bash
uv run --frozen python dev/real-job/run.py letter leaf-plain --leaf <commit> --run 1
uv run --frozen python dev/real-job/run.py letter plain-leaf --leaf <commit> --run 2
uv run --frozen python dev/real-job/page.py all .tmp/real-job/runs/letter-leaf-plain-1
uv run --frozen python dev/real-job/page.py row .tmp/real-job/runs/letter-*
uv run --frozen python dev/real-job/page.py spent
```

The rig uses this branch's own `leaf_dev`, which `main` has since moved to TypeScript, so a
branch that starts from `main` and merges this one can't import it. Run it in a checkout of this
branch: `git worktree add --detach ../leaf-rig origin/claude/first-pages-rig`, with `leaf-dev
setup` there and your job's directory linked into its `dev/real-job/pages/`.

The order in a run's name says whose page the person uses first. Its first run builds Leaf once,
so let one run start before you start a second. `all` is `open`, `readers`, `person`, `claims`
and `keep`, each of which can be run alone, and a part that has finished isn't done again unless
you delete what it left in the run's directory.

What a person reads and presses is a copy. A Leaf page is served by the Leaf that wrote it, with
its session's record as it stood at the handoff, so the page says its agent is there and idle; a
plain page opens as a file. `page.py copy RUN A` serves one for you to look at. Where the rig
can't tell which file is the page, write it in the run's `page-is.json`: `{"B": "work/x.html"}`.

`window.py` is what the readers and the person look through: pictures, and presses at a place in
them, by touch in the phone's window. `person/acts.jsonl` has every press with its time, what lay
under it and whether the window changed.

Three cells of the row are yours. `row` prints what each terminal drew and when; read it, the page
and the marks, and write `hand.json` in the run's directory, whose cells replace the counted ones:

```json
{
  "first true, useful line, s": {"leaf": "27 (page)", "plain": "15 (chat)"},
  "false / statements": {"leaf": "1 of 12", "plain": "0 of 10"},
  "job done": {"leaf": "yes", "plain": "all but the last"}
}
```

A page could be opened once it was saved and the terminal had shown its address or its file's
name, whether or not the agent had said it was ready.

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
