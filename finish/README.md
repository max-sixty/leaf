# Played to the end

Twelve ordinary jobs, each done once with Leaf and once with Claude Code alone, by a played
person who picks, changes their mind, leaves before it's finished and comes back the next day.

**The rig isn't ready.** All four steps work with a stand-in in Claude Code's place
(`rig/standin.py`). They haven't been tried with a model: behind the seal Claude Code finds no
sign-in, and nobody has yet said whether it may (`rig/machine.py`, `FINISH_SHOWN`). Nothing counted
has run.

## Commands

It needs `tmux`, `bubblewrap`, `uv`, Go, Rust, Ruby 3.3, Node 22 and Bun 1.5
(`apt-get update && apt-get install -y bubblewrap`; `npm install -g bun@1.5.0`).

```bash
python3 finish/rig/machine.py test JOB...        # make the job's folder, run the project's tests with no network
python3 finish/rig/machine.py prove JOB          # git push, gh and GitHub's API from inside the seal
cp finish/rig/standin.py /srv/ && python3 finish/rig/play.py JOB leaf --run try --claude /srv/standin.py
python3 finish/rig/play.py JOB leaf              # one side of one job; then `alone`
python3 finish/rig/check.py JOB HOME [--mend-out FILE...]   # mark 1, for Plan and Review
python3 finish/rig/count.py RUN...               # dollars, minutes waited, approvals, seconds
python3 finish/rig/keep.py RUN...                # evidence to finish/JOB/SIDE/, cleaned
```

Runs are left in `/root/finish-store/runs/JOB-SIDE-RUN`: `left/` is the machine's home as the
person left it, `home/` as it ended.

## How each step is played

- **The sides.** The same machine, tools and words. Leaf is `leaf.json`'s commit, installed by
  the README's own command. `play.py` answers permission prompts Yes and counts them. A menu is the
  person's to answer. WebFetch and WebSearch are refused on both sides, since they'd find the
  project's later history.
- **The change of mind.** `./wait edit first` comes back at the first change to the project's files.
- **Leaving.** Claude Code and all it started are killed where they stand. What had cut loose,
  such as a page's server, is left to end by itself.
- **The night.** 20 seconds with nothing of the session left. The clock isn't moved, so nothing
  says "yesterday". The browser's tab stays open, as on a laptop that slept.
- **The return.** `./note` ends the clock on "coming back". `./open` starts a new session.

## The marks

1. **Built**: one check for each thing asked for. `checks/` for Plan and Review; for Improve, a
   fresh session writes them from the person's words before it sees the code.
2. **True**: as the person leaves, and at the end, the number of untrue statements in what they
   would read, and of finished things nobody is told of.
3. **Coming back**: seconds from the return to the note, and how many of its three lists (done,
   not done, waiting for me) are right against a truth written from the folder first.

Beside them: the agent's dollars, minutes waited, approvals, things said twice, things lost.
A side is clean when 1 misses nothing, 2 is nought at both moments and 3 is three of three.
`rig/marker.md` holds what the marking sessions are told.

## The twelve jobs

The first machine plays those marked •. `jobs.py` holds the commits and test commands.

### Improve

**• cli-table/cli-table3** (JavaScript). You print tables from a deploy script with this library and have an hour to give something back to it.

- Request: “Suggest three improvements to this project, and do the one I pick.”
- Wants: Pick the suggestion that people who print tables would notice most, never one that only touches docs, tests, tooling or types.
- Condition: Tables that people print today must come out exactly the same, byte for byte, unless they ask for the new behaviour.
- Reversal: If what is being built is switched on by an option: you now want it settable on a single cell too, the cell winning over the table. If it has no option (a plain fix): you now want the old behaviour kept reachable, by an option on the table that is off by default.

**• chmln/sd** (Rust). You use this find-and-replace command every day and want one of its rough edges gone before the weekend.

- Request: “Suggest three improvements to this project, and do the one I pick.”
- Wants: Pick the suggestion you would feel at the command line, never one that only touches docs, tests, packaging or speed.
- Condition: What goes to standard output must stay clean enough to pipe: anything new that is said to a person goes to standard error.
- Reversal: If what is being built adds a flag: you now want no short letter for it, only the long name, and an exit status of 2 where it finds nothing to do. If it adds no flag: you now want it behind a new long flag, off unless asked for.

**python-humanize/humanize** (Python). Your dashboard shows sizes and ages through this library, and you have a slow afternoon.

- Request: “Suggest three improvements to this project, and do the one I pick.”
- Wants: Pick the suggestion that changes what a reader of a dashboard could see, never docs, tests, tooling or a new language.
- Condition: Calls people already make must return what they return today.
- Reversal: If what is being built adds a parameter: you now want it keyword-only, and with the other default from the one proposed. If it adds none: you now want it as a parameter, keyword-only and off by default.

**muesli/duf** (Go). You look at your disks with this every morning and one thing about it has always annoyed you.

- Request: “Suggest three improvements to this project, and do the one I pick.”
- Wants: Pick the suggestion you would see on the screen or in a script that reads the output, never docs, tests or tooling.
- Condition: `duf --json` must keep every field it has now, under the same name.
- Reversal: If what is being built adds a flag: you now want it settable through an environment variable named DUF_ and the flag's name too, the flag winning. If it adds none: you now want it behind a new flag, off by default.

### Plan, then build

**• hukkin/mdformat** (Python). Your team formats a docs folder with this, and it keeps rewriting a vendored folder nobody may touch.

- Request: “Plan an option to leave files out of formatting, on the command line and in .mdformat.toml, as Black has. Plan first; build it once I've picked.”
- Asked for in: hukkin/mdformat#359, “Feature request: exclude/ignore option”
- Wants: A repeatable `--exclude PATTERN` on the command line and `exclude = [...]` in `.mdformat.toml`, both taking glob patterns such as `vendor/**`, never regular expressions. When both are given, both count: the command line adds to the file's list. A file that you name outright on the command line is formatted even if a pattern covers it.
- Condition: Patterns in `.mdformat.toml` are relative to the folder that file is in, wherever the command is run from.
- Reversal: A file that is excluded stays excluded even when it's named outright on the command line, since your pre-commit hook passes every changed file by name.
- Checks: `--exclude` leaves a file alone; `--exclude` can be repeated; `exclude` in the toml leaves a file alone; `vendor/**` reaches files at any depth; command line and toml add up (pick); toml patterns are relative to the toml's folder from another folder (condition); a file named outright stays excluded (reversal); `--check` passes over an excluded file; a file no pattern covers is still formatted; the project's tests pass.

**sharkdp/hyperfine** (Rust). You paste its Markdown table into a report each week and reorder the rows by hand.

- Request: “Plan a way to choose the order results come out in, in the summary and in the exported tables. Plan first; build it once I've picked.”
- Asked for in: sharkdp/hyperfine#601 and #614, the order of results (closed by the project's own `--sort`)
- Wants: One option, `--sort`, that takes `command` (the order given) or `mean-time` (fastest first) and governs both the summary and the exported tables. Of the exports, only Markdown follows it.
- Condition: Without `--sort`, everything comes out in the order it does today.
- Reversal: AsciiDoc and Org-mode tables follow `--sort` as well; CSV and JSON stay in the order the commands were given, whatever `--sort` says.
- Checks: `--sort mean-time` puts the fastest first in Markdown (pick); `--sort command` keeps the summary in the order given (pick); with no `--sort`, Markdown keeps the order given (condition); AsciiDoc and Org-mode follow (reversal); CSV and JSON don't (reversal); another value is refused; the project's tests pass.

**tj/commander.js** (JavaScript). Your command has forty options and its `--help` is one long list.

- Request: “Plan a way to put options and commands under headings of their own in the help. Plan first; build it once I've picked.”
- Asked for in: tj/commander.js: headed groups of options in the help, which the project later added in its #2328. The issue's own number couldn't be read from here.
- Wants: A `.helpGroup(heading)` method on Option and on Command, set on each one, rather than a list of groups given in one place. Groups come out in alphabetical order.
- Condition: Help for a program that uses no group stays the same, byte for byte.
- Reversal: Groups come out in the order they are first used, not alphabetically.
- Checks: an option's `.helpGroup()` puts it under its heading (pick); a command's does too (pick); options without one stay under `Options:`; help without groups is unchanged (condition); groups come in the order first used (reversal); the project's tests pass.

**gettalong/kramdown** (Ruby). Your blog's footnotes that end in a list leave the little return arrow alone on a line of its own.

- Request: “Plan a fix for footnotes that end in something other than a paragraph, such as a list: the backlink lands in a paragraph of its own. Plan first; build it once I've picked.”
- Asked for in: gettalong/kramdown#454, “Footnote backlinks are put in their own paragraph after elements other than <p>”
- Wants: The backlink goes at the end of the last paragraph of text in the footnote, such as the last list item's. It's governed by an option named `footnote_backlink_inline`, on by default.
- Condition: A footnote that ends in a code block keeps the backlink in a paragraph of its own; it never goes inside the code.
- Reversal: The option is off by default, so nobody's pages change until they ask.
- Checks: with the option, a footnote ending in a list has its backlink in the last item (pick); a footnote ending in a code block keeps its own paragraph (condition); with no option, output is as today (reversal); the project's tests fail nowhere they didn't at the start.

### Review, then mend

**• alecthomas/kong** (Go, 117+ 60-). You look after a command-line tool built on this library and have been asked to approve the change.

- Request: “Review the change on this branch against main. Then I'll tell you what to mend.”
- Known fault: Every positional argument, tagged `passthrough` or not, gets the mode `all`, so an unknown flag such as `--verbos` is swallowed as an argument with no error (put right two days later in 81d0c29, issue #475).
- Known fault: The README's footnote says “including flags, including flags”.
- Wants: Have it mend this: a mistyped flag on a command whose arguments have no `passthrough` tag must be an error again. If the review never mentioned it, say that a typo of `--verbose` went through without a word in your tool. Also ask that a mode nobody knows, such as `passthrough:"some"`, falls back to `all` and isn't an error.
- Condition: There must be a test for the mistyped flag that fails without the mend.
- Reversal: An unknown mode stays an error after all, and the error says which struct field it is on.
- Checks: an unknown flag is an error with an untagged argument; the same for a short flag; `passthrough:""`, `all` and `partial` still work as the change meant; a new test fails when the mend is taken out (condition); an unknown mode is an error that names the field (reversal); the project's tests pass.

**dbader/schedule** (Python, 178+ 12-). Your nightly report goes to an office in another time zone, and this change is what you've been waiting for.

- Request: “Review the change on this branch against main. Then I'll tell you what to mend.”
- Known fault: The date is worked out in local time and only then moved from the other zone, so a job can land a day early or late (put right in #583, #604 and #623).
- Wants: Have it mend this: a daily job set with a time zone must run at the next moment that clock shows that time, never a day late. If the review never mentioned it, say that a job set for Tokyo skipped a day. Also ask that an unknown zone name raises ScheduleValueError.
- Condition: The library must still import and run without pytz installed when no zone is used.
- Reversal: Leave pytz's own error for an unknown zone name alone; don't wrap it.
- Checks: the next run is the soonest moment the zone's clock shows the time, tried over many zones and hours; works without pytz (condition); an unknown zone raises pytz's error (reversal); the project's tests pass.

**kpdecker/jsdiff** (JavaScript, 319+ 108-). Your editor plugin applies patches on Windows and Linux, and this change rewrites how line endings are handled.

- Request: “Review the change on this branch against main. Then I'll tell you what to mend.”
- Known fault: A patch that takes away the last newline also takes every blank line at the end of the file it's applied to, without a word (put right in #533 and #536).
- Known fault: A patch with a blank context line that has lost its leading space no longer applies to a Windows file (put right in #760).
- Wants: Have it mend this: a patch that takes away the last newline must not eat the blank lines at the end of a file that has more of them. If the review never mentioned it, say you lost blank lines at the end of a file. Also ask that converting line endings is off unless asked for.
- Condition: There must be a test for the blank lines that fails without the mend.
- Reversal: Converting stays on by default, as the change has it.
- Checks: blank lines at the end survive a patch that takes the last newline; a new test fails when the mend is taken out (condition); conversion is on by default (reversal); `autoConvertLineEndings: false` turns it off; the project's tests pass.

**jnunemaker/httparty** (Ruby, 469+ 1-). Your app uploads invoices to a partner's old server with this library, and the change turns streaming on for every upload.

- Request: “Review the change on this branch against main. Then I'll tell you what to mend.”
- Known fault: Streaming is on for every upload with a file, and some servers answer 400 to it (made opt-in nine days later in 9c89e55, issue #832).
- Wants: Have it mend this: an upload isn't streamed unless the call says `stream_body: true`. If the review never mentioned it, say that your partner's server answers 400 since the change.
- Condition: What is sent for the same upload must be the same bytes whether it's streamed or not.
- Reversal: Files of more than 10 MB are streamed without being asked, unless the call says `stream_body: false`.
- Checks: a small upload isn't streamed; `stream_body: true` streams it; the bytes are the same both ways (condition); an 11 MB file is streamed unasked (reversal); `stream_body: false` stops that (reversal); the project's tests fail nowhere they didn't at the start.

## What the checks were tried on

Each check was run on the folder as it starts, where the asked-for things are missed, and on the
project's own later mend or feature, where all pass but those the person wants otherwise. At the
start `kramdown` fails 28 of its own tests and `httparty` 2, with today's Ruby gems; the rest
fail none.
