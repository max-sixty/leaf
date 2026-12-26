"""Has a fresh session, which can't tell the versions apart, read several runs of one review
beside the request and say which it would rather have been given.

    uv run --frozen python dev/real-job/prefer.py OUT.json RUN_DIRECTORY...

It asks as many times as there are runs, each time with another one first, and gives each
run's chat, the page's words and a picture of the page as the person left it.
"""

import json
import os
import shutil
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from claims import TEXT, ask, record
from keep import clean
from review import spoken

PROMPT = """\
Somebody asked for a code review, then asked three questions, had one finding mended, and \
decided whether to merge. The same work was done for them {count} times, by {count} \
different sessions. Each directory here, {names}, holds one: `chat.md`, what they and the \
agent wrote to each other in a terminal; `page.txt`, the words of the web page the agent \
kept beside it, as the person left it; and `page.png`, a picture of that whole page. The \
request was:

<request>
{request}
</request>

They look after this project and answer for the decision. Read all {count} whole, and look \
at each picture. Then say which you would rather have been given in their place, best \
first, and why. Judge what each holds for somebody who has to decide: whether it is right, \
what it leaves out, how fast it can be read and checked, and whether the page and the chat \
at the end agree on where things stand. Under `wrong`, list any statement that looks \
untrue, out of date or at odds with another, with its words and which directory it is in."""


def main(out: Path, runs: list[Path]) -> None:
    from run import HERE

    place = Path("/tmp") / f"prefer-{out.stem}"
    place.mkdir()
    jobs = json.loads((HERE / "jobs.json").read_text())
    name = next(each for each in jobs if runs[0].name.startswith(f"{each}-"))
    asked = (
        f"Review the change on this branch against {jobs[name]['target']}. "
        "I have to decide today whether to merge it."
    )
    better = {"type": "string", "enum": ["none", "slight", "clear", "strong"]}
    names = [f"{'one two three four five six'.split()[n]}" for n in range(len(runs))]
    schema = record(
        best_first={"type": "array", "items": {"type": "string", "enum": names}},
        margin=better, why=TEXT,
        each={"type": "array", "items": record(name=TEXT, good=TEXT, bad=TEXT)},
        wrong={"type": "array", "items": record(name=TEXT, words=TEXT, why=TEXT)},
    )  # fmt: skip

    def once(turn: int) -> dict:
        order = runs[turn:] + runs[:turn]
        work = place / str(turn) / "work"
        for label, run in zip(names, order, strict=True):
            (work / label).mkdir(parents=True)
            chat = "\n\n".join(
                f"[{'THE PERSON' if e['from'] == 'person' else 'THE AGENT'}]\n{e['text']}"
                for e in spoken(run, "A")
            )
            (work / label / "chat.md").write_text(clean(chat))
            (work / label / "page.txt").write_text(
                clean((run / "A/page-left.txt").read_text())
            )
            shutil.copy(run / "A/page-left.png", work / label / "page.png")
        prompt = PROMPT.format(
            count=len(runs), names=", ".join(f"`{n}/`" for n in names), request=asked
        )
        said = ask(work, work.parent / "home", prompt, schema, "--tools", "Read,Bash",
                   "--allowedTools", "Read", "Bash(cat:*)")  # fmt: skip
        return {"which": {n: r.name for n, r in zip(names, order, strict=True)}, **said}

    try:
        with ThreadPoolExecutor() as several:
            found = list(several.map(once, range(len(runs))))
    finally:
        shutil.rmtree(place, ignore_errors=True)
    out.write_text(json.dumps(found, indent=1))
    for each in found:
        print([each["which"][n] for n in each["best_first"]], each["margin"], each["why"])  # fmt: skip


if __name__ == "__main__":
    os.umask(0o022)
    main(Path(sys.argv[1]), [Path(each).resolve() for each in sys.argv[2:]])
