"""Short cases that author a real Leaf page with native tools.

Each call owns a scratch cwd, credential home, temp directory and Leaf state.
The author initializes the page with the arm's launcher, as in a real authoring
run, so the packages the page selects, its theme among them, are the author's
choice and a case can score it. The agent may edit,
run commands and check rendering; this executor independently checks the final
page, plain and with `--render`, without repairing it. Existing assertions read
the authored Leaf markup or the loaded plain HTML document. Authors' render checks follow the
viewed window as in normal use; evaluator-owned checks keep the fixed viewport.
Page files, prompts, native traces
and both checks' output survive in the sample's evidence directory. The final
render check's screenshots survive alongside the sample. Report captures use the
selected eval viewports. The author is told nothing of them, since a person asking for a
page doesn't say what size it will be judged at: a request that turns on a window says so
itself. `check_log`
lists the author's tool calls in order with the output of each `page check` and
`package check` it ran, so a reader or grader can tell what the checks told the author
and what it did next.
The plain HTML control gets the same request with no Leaf in reach, writes
`index.html` itself, and is captured and judged from a static server.
The shared authoring prompt lives in `evals/workflows/authoring_eval.yaml`.
"""

import hashlib
import json
import shutil
import subprocess
import time
from pathlib import Path

from leaf.pages.render_check import browser as browser_model
from leaf.pages.render_check import command as render_command_model
from leaf.serving.media import media_name
from leaf_dev.arms import arm_python, environment, instruction_context, run_leaf
from leaf_dev.browser import shell_executable
from leaf_dev.eval_cases import DEFAULT_VIEWPORTS, definition, stage_task_files
from leaf_dev.eval_pages import Run, capture_phase, is_leaf
from leaf_dev.sandbox import child_home, child_state, sandboxed_browser, scratch
from leaf_dev.sessions import run_agent
from leaf_dev.traces import (
    author_failure,
    blocks,
    completed,
    token_usage,
    trace_summary,
)


def capture_evidence(
    page: Path,
    inputs: Path | None,
    screens: Path | None,
    shots: Path,
    arrival: list[str],
) -> dict:
    """Keep the judge's captures, page media and rendered screens after scratch exits.

    The rendered screens are `arrival`, the page on arrival at each selected
    viewport, which every condition has, then the render check's sweep in `screens`
    where the caller passes one."""
    sources, media = {}, {}
    shots.mkdir(parents=True, exist_ok=True)
    if inputs is not None and inputs.is_dir():
        shutil.copytree(inputs, shots / "inputs")
        sources = {
            str(path.relative_to(inputs)): str(
                shots / "inputs" / path.relative_to(inputs)
            )
            for path in inputs.rglob("*")
            if path.is_file()
        }
    if (page / "media").is_dir():
        shutil.copytree(page / "media", shots / "media")
        media = {
            f"/media/{path.name}": str(shots / "media" / path.name)
            for path in (page / "media").iterdir()
            if path.is_file()
        }
    source_hashes = {
        name: hashlib.sha256(Path(path).read_bytes()).digest()
        for name, path in sources.items()
    }
    exact_inputs = {}
    for url, path in media.items():
        digest = hashlib.sha256(Path(path).read_bytes()).digest()
        exact_inputs[url] = [
            name
            for name, source_digest in source_hashes.items()
            if source_digest == digest
        ]
    rendered = list(arrival)
    if screens is not None and screens.is_dir():
        shutil.copytree(screens, shots / "screens")
        rendered += [str(path) for path in sorted((shots / "screens").rglob("*.png"))]
    return {
        "inputs": sources,
        "media": media,
        "exact_inputs": exact_inputs,
        "screens": rendered,
    }


def leaf_command(call: dict) -> str:
    """The command line a tool call ran: a shell's `command`, or the arguments of
    Codex's `leaf` MCP tool, which runs a Leaf command without a shell."""
    return str(call.get("command") or " ".join(map(str, call.get("args", []))))


def check_log(trace: list[dict]) -> list[dict]:
    """Each tool call the author made, in order and whole, with the whole output of
    its `page check` and `package check` calls, so a reader can tell what a check
    reported and whether a later call changed the package or page in answer. A call is
    its tool's name and input as the harness recorded them: a shell command, an Edit's
    strings, a Write's text or a Codex patch's `changes`."""
    results = {
        block["tool_use_id"]: block.get("content")
        for block in blocks(trace)
        if block.get("type") == "tool_result"
    }
    log = []
    for block in blocks(trace):
        if block.get("type") != "tool_use":
            continue
        entry = {"tool": block["name"], "input": block["input"]}
        cmd = leaf_command(block["input"])
        if "page check" in cmd or "package check" in cmd:
            output = results.get(block["id"])
            if isinstance(output, list):
                output = "\n".join(part.get("text", "") for part in output)
            entry["output"] = output or ""
        log.append(entry)
    return log


def bound_sources(payload: Path, page: Path, state: Path) -> dict:
    """Read the page with the runtime that wrote it and the state that holds its packages."""
    code = (
        "import json, sys\n"
        "from pathlib import Path\n"
        "from leaf.source.data import read_data\n"
        "from leaf.source.vocabulary import load_registry\n"
        "page = Path(sys.argv[1])\n"
        'print(json.dumps(read_data(page, load_registry(page))["sources"]))\n'
    )
    result = subprocess.run(
        [*arm_python(payload), "-c", code, str(page)],
        env=environment(XDG_STATE_HOME=str(state)),
        capture_output=True,
        text=True,
    )
    if result.returncode:
        raise RuntimeError(f"reading {page}'s bound data failed:\n{result.stderr}")
    return json.loads(result.stdout)


def execute(
    prompt: str,
    payload: Path,
    evidence: Path,
    metadata: dict,
    *,
    harness: str,
    condition: str = "leaf",
    shots: Path | None = None,
    viewports: tuple[str, ...] = DEFAULT_VIEWPORTS,
) -> dict:
    started = time.monotonic()
    # Leaf authors with the arm's plugin; the plain HTML control authors ordinary
    # files with no Leaf in reach.
    leaf = is_leaf(condition)
    context = (
        instruction_context(payload, metadata["instructions"])
        if metadata.get("instructions")
        else None
    )
    instructions = ("--append-system-prompt", context) if context is not None else ()
    if context is not None:
        (evidence / "instructions.txt").write_text(context)
    with scratch() as cwd:
        page, state = cwd / "page", child_state(cwd)
        images = stage_task_files(
            metadata.get("files") or metadata["case"].split("/", 1)[0], cwd
        )
        inputs = (
            {
                str(
                    path.relative_to(images)
                ): f"/media/{media_name(path.read_bytes(), path.suffix)}"
                for path in images.rglob("*")
                if path.is_file()
            }
            if images is not None
            else {}
        )
        if leaf:
            # Packages the user installed on this machine, as `metadata.installed`
            # names them, before the page the agent creates and writes.
            for package in metadata.get("installed", ()):
                run_leaf(payload, state, "package", "install", package, check=True)
        else:
            page.mkdir()
        setup_seconds = time.monotonic() - started
        browser = sandboxed_browser(shell_executable(), child_home(cwd))
        workflow = definition("authoring_eval")
        request = workflow["prompt"].format(
            prompt=prompt,
            delivery=workflow["delivery"][condition],
            page=page,
            cwd=cwd,
            browser=browser,
        )
        (evidence / "prompt-1.txt").write_text(request)

        try:
            author_started = time.monotonic()
            trace = run_agent(
                cwd,
                request,
                *instructions,
                *(("--plugin-dir", str(payload)) if leaf else ()),
                out=evidence / "stream.jsonl",
                err=evidence / "err.txt",
                dirs=[payload] if leaf else [],
                env={
                    "PATH": environment(payload=payload if leaf else None)["PATH"],
                    "XDG_STATE_HOME": str(state),
                    browser_model.VARIABLE: browser,
                    render_command_model.PIN_VARIABLE: "",
                },
                harness=harness,
            )
            author_seconds = time.monotonic() - author_started
            run = Run(
                metadata["case"],
                payload,
                evidence,
                shots or evidence / "screens",
                harness=harness,
                condition=condition,
                viewports=viewports,
            )
            if leaf:
                document = page / "index.html"
                output = document.read_text() if document.is_file() else ""
                plain = run_leaf(payload, state, "page", "check", str(page))
                check = run_leaf(payload, state, "page", "check", str(page), "--render")
                plain_output = plain.stdout + plain.stderr
                render_output = check.stdout + check.stderr
                page_valid = check.returncode == 0
                operable = plain.returncode == 0 and (page / "index.html").is_file()
            else:
                from leaf_dev.browser import headless_shell, tab
                from leaf_dev.plain_html import load, serving

                errors = []
                with (
                    serving(page) as url,
                    headless_shell() as browser,
                    tab(browser) as view,
                ):
                    view.on("pageerror", lambda error: errors.append(str(error)))
                    load(view, url)
                    output = view.content()
                    rendered = view.locator("body > *").count() > 0
                plain_output = "Plain HTML has no source check\n"
                render_output = (
                    "\n".join(errors)
                    if errors
                    else "Browser loaded the rendered page\n"
                )
                page_valid = (page / "index.html").is_file() and rendered and not errors
                operable = page_valid
            captures = capture_phase(run, 1, page) if operable else {}
            (evidence / "check-plain.txt").write_text(plain_output)
            (evidence / "check.txt").write_text(render_output)

            # What each widget bound to a `source` draws, which the HTML names but
            # doesn't hold, so a rubric can read a patch or a code view as the
            # reader sees it.
            sources = (
                bound_sources(payload, page, state)
                if page_valid and is_leaf(condition)
                else {}
            )
            page_data = {
                source: reading.get("value", reading.get("error"))
                for source, reading in sources.items()
            }
            summary = trace_summary(trace)
            usage = token_usage([summary])
            response = {
                "output": output,
                **(
                    {"cost": summary["cost_usd"]}
                    if summary["cost_usd"] is not None
                    else {}
                ),
                **({"tokenUsage": usage} if usage else {}),
                "metadata": {
                    "checks": {
                        "completed": completed(trace),
                        "page-valid": page_valid,
                    },
                    "trace": summary,
                    "diagnostics": {
                        "subject": metadata["case"],
                        "harness": harness,
                        "condition": condition,
                        "payload": str(payload),
                        "comparison": {
                            # The user's task, which pair judges hold equal across
                            # conditions, without Leaf's instruction to use its skill.
                            "brief": prompt.removeprefix(
                                definition("eval")["skill_prefix"]
                            ),
                            "decision_task": None,
                            "phases": {"": "1"},
                            "author_phases": [1],
                            "widths": {
                                name: list(window.size)
                                for name, window in run.windows.items()
                            },
                        },
                        "phases": {
                            "1": {
                                "page": str(evidence / "page"),
                                "trace": summary,
                                **captures,
                            }
                        },
                    },
                    "check_output": {
                        "plain": plain_output,
                        "render": render_output,
                    },
                    "condition": condition,
                    "check_log": check_log(trace),
                    "payload": str(payload),
                    "setup_seconds": setup_seconds,
                    "author_seconds": author_seconds,
                    "input_media": inputs,
                    "page_data": page_data,
                    **(
                        {
                            "capture_evidence": capture_evidence(
                                page,
                                images,
                                # A case that compares conditions judges each on
                                # what all of them have, so Leaf's sweep stays the
                                # author's feedback and isn't extra evidence.
                                state / "leaf" / "screens"
                                if metadata.get("conditions", ["leaf"]) == ["leaf"]
                                else None,
                                shots,
                                [
                                    image
                                    for paths in captures.get("captures", {}).values()
                                    for image in paths
                                ],
                            )
                        }
                        if shots is not None
                        else {}
                    ),
                },
            }
            if error := author_failure(trace):
                response["error"] = error
        finally:
            if leaf:
                stopped = run_leaf(payload, state, "server", "stop", str(page))
                (evidence / "stop.txt").write_text(stopped.stdout + stopped.stderr)
            if page.is_dir():
                shutil.copytree(page, evidence / "page")
    (evidence / "result.json").write_text(json.dumps(response, indent=2))
    return response
