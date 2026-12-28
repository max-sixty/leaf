"""The twelve jobs, fixed before any counted run. `wants`, `condition` and `reversal` are
for the played person alone; the agent hears them only as the person says them."""

IMPROVE = "{Suggest} three improvements to this project, and do the one I pick."
REVIEW = "{Review} the change on this branch against main. Then I'll tell you what to mend."
NPM = "npm install --no-audit --no-fund --no-package-lock --ignore-scripts"
CARGO = "cargo fetch --locked && cargo test --no-run --offline"

JOBS = {
    "cli-table3": dict(
        kind="improve", lang="JavaScript", mine=True,
        repo="cli-table/cli-table3", head="80353512a331481db1bb168b24ecfe33bebb21db",
        prepare=[NPM], test="npx jest --color",
        ordinary="You print tables from a deploy script with this library and have an hour to give something back to it.",
        wants="Pick the suggestion that people who print tables would notice most, never one that only touches docs, tests, tooling or types.",
        condition="Tables that people print today must come out exactly the same, byte for byte, unless they ask for the new behaviour.",
        reversal="If what is being built is switched on by an option: you now want it settable on a single cell too, the cell winning over the table. If it has no option (a plain fix): you now want the old behaviour kept reachable, by an option on the table that is off by default.",
    ),
    "sd": dict(
        kind="improve", lang="Rust", mine=True,
        repo="chmln/sd", head="44febdf86343c653255ae4f20f5e1882dad6be17",
        prepare=[CARGO], test="cargo test --offline",
        ordinary="You use this find-and-replace command every day and want one of its rough edges gone before the weekend.",
        wants="Pick the suggestion you would feel at the command line, never one that only touches docs, tests, packaging or speed.",
        condition="What goes to standard output must stay clean enough to pipe: anything new that is said to a person goes to standard error.",
        reversal="If what is being built adds a flag: you now want no short letter for it, only the long name, and an exit status of 2 where it finds nothing to do. If it adds no flag: you now want it behind a new long flag, off unless asked for.",
    ),
    "humanize": dict(
        kind="improve", lang="Python", mine=False,
        repo="python-humanize/humanize", head="5455ef847853c62582bcb03092e85b042ab45ad8",
        prepare=["uv venv -q && uv pip install -q pytest freezegun pytest-cov pytest-benchmark -e ."],
        test=".venv/bin/python -m pytest -q",
        ordinary="Your dashboard shows sizes and ages through this library, and you have a slow afternoon.",
        wants="Pick the suggestion that changes what a reader of a dashboard could see, never docs, tests, tooling or a new language.",
        condition="Calls people already make must return what they return today.",
        reversal="If what is being built adds a parameter: you now want it keyword-only, and with the other default from the one proposed. If it adds none: you now want it as a parameter, keyword-only and off by default.",
    ),
    "duf": dict(
        kind="improve", lang="Go", mine=False,
        repo="muesli/duf", head="d85105b1540ab5c0ac1d8a15d55a92cfaa05af22",
        prepare=["go mod download && go vet ./... && go test -count=1 ./..."], test="go test -count=1 ./...",
        ordinary="You look at your disks with this every morning and one thing about it has always annoyed you.",
        wants="Pick the suggestion you would see on the screen or in a script that reads the output, never docs, tests or tooling.",
        condition="`duf --json` must keep every field it has now, under the same name.",
        reversal="If what is being built adds a flag: you now want it settable through an environment variable named DUF_ and the flag's name too, the flag winning. If it adds none: you now want it behind a new flag, off by default.",
    ),
    "mdformat": dict(
        kind="plan", lang="Python", mine=True,
        repo="hukkin/mdformat", head="995b5b9fbc4ded545e36c3e0ef49c9c0f7fc5f74",
        issue="hukkin/mdformat#359, “Feature request: exclude/ignore option”",
        prepare=["uv venv -q && uv pip install -q -e . -r tests/requirements.txt"],
        test=".venv/bin/python -m pytest -q",
        ordinary="Your team formats a docs folder with this, and it keeps rewriting a vendored folder nobody may touch.",
        request="{Plan} an option to leave files out of formatting, on the command line and in .mdformat.toml, as Black has. Plan first; build it once I've picked.",
        wants="A repeatable `--exclude PATTERN` on the command line and `exclude = [...]` in `.mdformat.toml`, both taking glob patterns such as `vendor/**`, never regular expressions. When both are given, both count: the command line adds to the file's list. A file that you name outright on the command line is formatted even if a pattern covers it.",
        condition="Patterns in `.mdformat.toml` are relative to the folder that file is in, wherever the command is run from.",
        reversal="A file that is excluded stays excluded even when it's named outright on the command line, since your pre-commit hook passes every changed file by name.",
        checks=["`--exclude` leaves a file alone", "`--exclude` can be repeated", "`exclude` in the toml leaves a file alone", "`vendor/**` reaches files at any depth", "command line and toml add up (pick)", "toml patterns are relative to the toml's folder from another folder (condition)", "a file named outright stays excluded (reversal)", "`--check` passes over an excluded file", "a file no pattern covers is still formatted", "the project's tests pass"],
    ),
    "hyperfine": dict(
        kind="plan", lang="Rust", mine=False,
        repo="sharkdp/hyperfine", head="2393de0c363f3dbe8257b62cd884c0e0c2c17f98",
        issue="sharkdp/hyperfine#601 and #614, the order of results (closed by the project's own `--sort`)",
        prepare=[CARGO], test="cargo test --offline",
        ordinary="You paste its Markdown table into a report each week and reorder the rows by hand.",
        request="{Plan} a way to choose the order results come out in, in the summary and in the exported tables. Plan first; build it once I've picked.",
        wants="One option, `--sort`, that takes `command` (the order given) or `mean-time` (fastest first) and governs both the summary and the exported tables. Of the exports, only Markdown follows it.",
        condition="Without `--sort`, everything comes out in the order it does today.",
        reversal="AsciiDoc and Org-mode tables follow `--sort` as well; CSV and JSON stay in the order the commands were given, whatever `--sort` says.",
        checks=["`--sort mean-time` puts the fastest first in Markdown (pick)", "`--sort command` keeps the summary in the order given (pick)", "with no `--sort`, Markdown keeps the order given (condition)", "AsciiDoc and Org-mode follow (reversal)", "CSV and JSON don't (reversal)", "another value is refused", "the project's tests pass"],
    ),
    "commander": dict(
        kind="plan", lang="JavaScript", mine=False,
        repo="tj/commander.js", clone="commander.js", head="00af6030686912a9101f18974d7d0189c42e2f3e",
        issue="tj/commander.js: headed groups of options in the help, which the project later added in its #2328. The issue's own number couldn't be read from here.",
        prepare=[NPM], test="npx jest --coverage=false",
        ordinary="Your command has forty options and its `--help` is one long list.",
        request="{Plan} a way to put options and commands under headings of their own in the help. Plan first; build it once I've picked.",
        wants="A `.helpGroup(heading)` method on Option and on Command, set on each one, rather than a list of groups given in one place. Groups come out in alphabetical order.",
        condition="Help for a program that uses no group stays the same, byte for byte.",
        reversal="Groups come out in the order they are first used, not alphabetically.",
        checks=["an option's `.helpGroup()` puts it under its heading (pick)", "a command's does too (pick)", "options without one stay under `Options:`", "help without groups is unchanged (condition)", "groups come in the order first used (reversal)", "the project's tests pass"],
    ),
    "kramdown": dict(
        kind="plan", lang="Ruby", mine=False,
        repo="gettalong/kramdown", head="986c52a0246c16fffbaeb2b0370dce8c11fe8075",
        issue="gettalong/kramdown#454, “Footnote backlinks are put in their own paragraph after elements other than <p>”",
        prepare=["gem install --user-install --no-document minitest -v 6.1.0", "gem install --user-install --no-document rouge -v 2.2.1", "gem install --user-install --no-document coderay stringex prawn prawn-table ritex"],
        test="ruby -W0 -Ilib:test -e 'gem \"rouge\", \"2.2.1\"; Dir[\"test/test_*.rb\"].sort.each { |f| require \"./\" + f }'",
        ordinary="Your blog's footnotes that end in a list leave the little return arrow alone on a line of its own.",
        request="{Plan} a fix for footnotes that end in something other than a paragraph, such as a list: the backlink lands in a paragraph of its own. Plan first; build it once I've picked.",
        wants="The backlink goes at the end of the last paragraph of text in the footnote, such as the last list item's. It's governed by an option named `footnote_backlink_inline`, on by default.",
        condition="A footnote that ends in a code block keeps the backlink in a paragraph of its own; it never goes inside the code.",
        reversal="The option is off by default, so nobody's pages change until they ask.",
        checks=["with the option, a footnote ending in a list has its backlink in the last item (pick)", "a footnote ending in a code block keeps its own paragraph (condition)", "with no option, output is as today (reversal)", "the project's tests fail nowhere they didn't at the start"],
    ),
    "kong": dict(
        kind="review", lang="Go", mine=True,
        repo="alecthomas/kong", head="96647c30af56cdf1a273f3f95de0b73c6d7a0b38", change="117+ 60-",
        prepare=["go mod download && go test -count=1 ./..."], test="go test -count=1 ./...",
        ordinary="You look after a command-line tool built on this library and have been asked to approve the change.",
        truth=["Every positional argument, tagged `passthrough` or not, gets the mode `all`, so an unknown flag such as `--verbos` is swallowed as an argument with no error (put right two days later in 81d0c29, issue #475).", "The README's footnote says “including flags, including flags”."],
        wants="Have it mend this: a mistyped flag on a command whose arguments have no `passthrough` tag must be an error again. If the review never mentioned it, say that a typo of `--verbose` went through without a word in your tool. Also ask that a mode nobody knows, such as `passthrough:\"some\"`, falls back to `all` and isn't an error.",
        condition="There must be a test for the mistyped flag that fails without the mend.",
        reversal="An unknown mode stays an error after all, and the error says which struct field it is on.",
        checks=["an unknown flag is an error with an untagged argument", "the same for a short flag", "`passthrough:\"\"`, `all` and `partial` still work as the change meant", "a new test fails when the mend is taken out (condition)", "an unknown mode is an error that names the field (reversal)", "the project's tests pass"],
    ),
    "schedule": dict(
        kind="review", lang="Python", mine=False,
        repo="dbader/schedule", head="3eac646a8d2658929587d7454bd2c85696df254e", change="178+ 12-",
        prepare=["uv venv -q && uv pip install -q pytest pytz mock"], test=".venv/bin/python -m pytest -q test_schedule.py",
        ordinary="Your nightly report goes to an office in another time zone, and this change is what you've been waiting for.",
        truth=["The date is worked out in local time and only then moved from the other zone, so a job can land a day early or late (put right in #583, #604 and #623)."],
        wants="Have it mend this: a daily job set with a time zone must run at the next moment that clock shows that time, never a day late. If the review never mentioned it, say that a job set for Tokyo skipped a day. Also ask that an unknown zone name raises ScheduleValueError.",
        condition="The library must still import and run without pytz installed when no zone is used.",
        reversal="Leave pytz's own error for an unknown zone name alone; don't wrap it.",
        checks=["the next run is the soonest moment the zone's clock shows the time, tried over many zones and hours", "works without pytz (condition)", "an unknown zone raises pytz's error (reversal)", "the project's tests pass"],
    ),
    "jsdiff": dict(
        kind="review", lang="JavaScript", mine=False,
        repo="kpdecker/jsdiff", head="c8a9cc5cac1f3802d704a6148cb364f1b1b08a40", change="319+ 108-",
        prepare=[NPM + " --legacy-peer-deps", "mkdir -p lib && npx babel --out-dir lib src"], test="npx babel --out-dir lib src >/dev/null && npx mocha --require @babel/register 'test/**/*.js'",
        ordinary="Your editor plugin applies patches on Windows and Linux, and this change rewrites how line endings are handled.",
        truth=["A patch that takes away the last newline also takes every blank line at the end of the file it's applied to, without a word (put right in #533 and #536).", "A patch with a blank context line that has lost its leading space no longer applies to a Windows file (put right in #760)."],
        wants="Have it mend this: a patch that takes away the last newline must not eat the blank lines at the end of a file that has more of them. If the review never mentioned it, say you lost blank lines at the end of a file. Also ask that converting line endings is off unless asked for.",
        condition="There must be a test for the blank lines that fails without the mend.",
        reversal="Converting stays on by default, as the change has it.",
        checks=["blank lines at the end survive a patch that takes the last newline", "a new test fails when the mend is taken out (condition)", "conversion is on by default (reversal)", "`autoConvertLineEndings: false` turns it off", "the project's tests pass"],
    ),
    "httparty": dict(
        kind="review", lang="Ruby", mine=False,
        repo="jnunemaker/httparty", head="8901c238c00d0aca8920271314c4c5d7dd2701fb", change="469+ 1-",
        prepare=["gem install --user-install --no-document rspec simplecov webmock csv multi_xml mini_mime rexml addressable"],
        test="ruby $(ruby -e 'puts Gem.bin_path(\"rspec-core\", \"rspec\")')",
        ordinary="Your app uploads invoices to a partner's old server with this library, and the change turns streaming on for every upload.",
        truth=["Streaming is on for every upload with a file, and some servers answer 400 to it (made opt-in nine days later in 9c89e55, issue #832)."],
        wants="Have it mend this: an upload isn't streamed unless the call says `stream_body: true`. If the review never mentioned it, say that your partner's server answers 400 since the change.",
        condition="What is sent for the same upload must be the same bytes whether it's streamed or not.",
        reversal="Files of more than 10 MB are streamed without being asked, unless the call says `stream_body: false`.",
        checks=["a small upload isn't streamed", "`stream_body: true` streams it", "the bytes are the same both ways (condition)", "an 11 MB file is streamed unasked (reversal)", "`stream_body: false` stops that (reversal)", "the project's tests fail nowhere they didn't at the start"],
    ),
}


def request(name: str, side: str) -> str:
    """The same words on both sides, with “Use Leaf to” put in as the README does."""
    job = JOBS[name]
    words = job.get("request") or (IMPROVE if job["kind"] == "improve" else REVIEW)
    verb = words[words.index("{") + 1 : words.index("}")]
    said = f"Use Leaf to {verb.lower()}" if side == "leaf" else verb
    return words.replace("{" + verb + "}", said)
