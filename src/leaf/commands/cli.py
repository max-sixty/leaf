"""Click declarations and production command wiring.

Every command speaks JSON, since agents are its only readers: one JSON object on
stdout. That is its result, or the refusal ending the command, `{"error",
"findings"}` (`LeafGroup`), which its exit status marks. Agents often throw stdout
away or take one field of it, so where stderr goes somewhere stdout doesn't
(`output_streams`), the refusal's words print there as well. What a command says
beside its result, such as a server it restarted, goes to the agent's next step where
the command runs in a session whose hooks print the agent queue (`agent_queue.tell`),
and otherwise, as with a failing command's notes, in the record's `findings`
(`findings.note`). stdout is the one stream only Leaf writes. stderr also carries
whatever the launcher, the interpreter and Leaf's dependencies print, such as a
warning, a traceback or a library's log record, so Leaf puts nothing a reader parses
there. Findings stay off stderr, where a library's log line breaks a parse of them.
`--help`, `--version` and `--root` print text.

A command returns its result and never prints it: `LeafGroup.main` prints what it
returns, so every result has one presentation and a `cmd_*` function answers its
caller directly. Only output that cannot wait for the command to end prints where it
arises, carrying what the command noted before it (`findings.with_held`): the URL a
foreground server prints before serving, and a wait's delivery, printed while the
wait still holds its watch. A command whose stdout carries something else, such as
a stream like `page events`, a hook's answer or a package script's output, prints
itself (`PrintsItself`), and what it notes goes to stderr.
"""

import json
import sys
from collections.abc import Callable
from pathlib import Path
from typing import NamedTuple, TextIO

import click

from leaf.base.machine import sandbox_refusal
from leaf.base.output_streams import stderr_apart
from leaf.base.schema import WAIT_BATCH_OUTPUT_INSTRUCTION
from leaf.base.state import PLUGIN_ROOT
from leaf.pages.render_check.browser import VARIABLES as BROWSER_VARIABLES


class Reported(NamedTuple):
    """A result that also sets the exit status, as a check's report does."""

    result: dict
    status: int


def resolve_dir(dir_arg: str, *, renew: bool = True) -> Path:
    """The page a command names. A write may renew an older layer for its owning
    session (`vendoring.renew_layer`); reads and service stops leave it alone."""
    from leaf.log.event_log import initialized
    from leaf.log.observation_log import acting_on

    page_dir = page_path(dir_arg)
    if page_dir.is_file():
        raise click.ClickException(
            f"{page_dir} is a file, and a page is a directory holding index.html;"
            " `leaf page init <directory>` makes one to save this file in"
        )
    if not initialized(page_dir):
        raise click.ClickException(
            f"{page_dir} is not an initialized page; `leaf page init` makes it one and"
            " keeps its files"
            if page_dir.is_dir()
            else f"no page at {page_dir}; name the page's whole directory, which"
            " `leaf page list` prints, or create one there with `leaf page init`"
        )
    acting_on(page_dir)
    if not renew:
        return page_dir
    from leaf.base.findings import note
    from leaf.base.harness import session_harness
    from leaf.pages.vendoring import renew_layer

    if unready := renew_layer(page_dir, session_harness()):
        note(unready)
    return page_dir


def page_path(dir_arg: str) -> Path:
    """The page's directory a page argument spells, by its own path or by its
    `index.html`'s, whether or not it holds a page yet."""
    from leaf.base.locations import canonical_path

    named = Path(dir_arg).expanduser()
    return canonical_path(named.parent if named.name == "index.html" else named)


class _Page(click.ParamType):
    """A PAGE argument, resolved by `resolve_dir` before the command runs."""

    name = "page"

    def __init__(self, *, renew: bool):
        self.renew = renew

    def convert(self, value, param, ctx) -> Path:
        return resolve_dir(value, renew=self.renew)


def page_argument(*, renew: bool, required: bool = True):
    """Declare a command's PAGE, passed as `page_dir`, the page it names. Every
    command says whether naming the page renews its layer: a write may, while a read
    or a service stop must not renew the page it acts on."""
    return click.argument(
        "page_dir", metavar="PAGE", type=_Page(renew=renew), required=required
    )


def body_options(subject: str):
    """Declare the options a command takes its body by, such as a reply's text or a
    plan's JSON: `--text` inline, or `--file` naming a file, `-` for stdin. With
    neither, the body is what a pipe or heredoc gives stdin (`read_body`)."""

    def decorate(command):
        command = click.option(
            "--file",
            "body_file",
            type=click.File("r", encoding="utf-8"),
            metavar="PATH",
            help=f"read {subject} from PATH, - for stdin; with neither option, "
            "from piped stdin",
        )(command)
        return click.option("--text", help=subject)(command)

    return decorate


def read_body(text: str | None, body_file: TextIO | None) -> str | None:
    """The body `body_options` took: `--text`, the file `--file` named, or what was
    piped to stdin (`piped_input`); None when none of them gave one."""
    if text is not None and body_file is not None:
        raise click.UsageError("give the body as --text or --file, not both")
    if body_file is not None:
        return body_file.read()
    if text is not None:
        return text
    from leaf.base.piped_input import piped_stdin

    return piped_stdin() or None


def _stdout_records(invocation: dict) -> Callable[[dict], None]:
    """Write Leaf's JSON lines and count the UTF-8 bytes actually emitted."""
    from leaf.log.event_log import write_json_line

    outcome = invocation.setdefault("outcome", {})
    outcome.setdefault("stdoutBytes", 0)

    def write(record: dict) -> None:
        outcome["stdoutBytes"] += write_json_line(record)

    return write


class PrintsItself(click.Command):
    """A command whose stdout carries something other than a result, such as a
    stream, a hook's answer or a script's output, so nothing on stdout carries what it
    notes: each note prints on stderr (`findings.note`), as its refusal does
    (`LeafGroup`)."""


def _leaf_version(ctx: click.Context, _param: click.Parameter, value: bool) -> None:
    """Print the source identity of the Leaf payload running this command."""
    if not value or ctx.resilient_parsing:
        return
    from leaf.source.layer import payload_provenance, provenance_label

    click.echo(f"leaf {provenance_label(payload_provenance())}")
    ctx.exit()


def _leaf_root(ctx: click.Context, _param: click.Parameter, value: bool) -> None:
    """Print the payload directory and stop.

    `--version` identifies the source; this distinguishes a harness's installed
    plugin from a checkout of that same source.
    """
    if not value or ctx.resilient_parsing:
        return
    click.echo(PLUGIN_ROOT)
    ctx.exit()


class _Refusal(click.ClickException):
    """A domain refusal on its way out of `LeafGroup.main`, carrying its JSON."""

    def __init__(self, said: dict):
        super().__init__(said["error"])
        self.said = said


class LeafGroup(click.Group):
    """Print what a command returns and exit 0, or exit with the
    status it returns as an integer or as a `Reported` beside its result. End a
    command that cannot do what it was asked with one JSON object on stdout,
    `{"error", "findings"}`, and its exit status, saying the error on stderr as well
    where that goes somewhere stdout doesn't. Either carries what the command
    noted (`findings.hold`). A command that `PrintsItself` leaves stdout to its own
    output, so its notes and refusal go to stderr.

    A domain refusal (`refusals.Refused`) gives `Refused.json`, whose `findings` carry
    each refusal's code and fields; Click's own refusals, a usage error among them,
    give their message, with the command's usage line as `usage`. An agent's sandbox
    refusing the command a file or socket, directly or as the cause of a refusal,
    adds what the agent does about it (`machine.sandbox_refusal`). Exit statuses
    (including a package script's) keep their meaning and output, a bare group
    prints its help, and any other exception surfaces with its traceback.
    """

    group_class = type

    def resolve_command(self, ctx, args):
        try:
            name, command, remaining = super().resolve_command(ctx, args)
        except click.NoSuchCommand as error:
            has = [n for n in self.list_commands(ctx) if not self.commands[n].hidden]
            # Some guesses leave out the group, such as `leaf media`. Most of the
            # others are at a command that reads: `thread show`, `task list`,
            # `server status`.
            grouped = [
                f"`{ctx.command_path} {name} {error.command_name}`"
                for name in has
                if isinstance(group := self.commands[name], click.Group)
                and error.command_name in group.commands
            ]
            reads = (
                "`leaf page state PAGE` reads a page's threads, tasks, data and server"
                " with its URL, `leaf page state PAGE MESSAGE` one thread, and `leaf"
                " page list` every page's URL"
            )
            raise click.NoSuchCommand(
                error.command_name,
                f"{error.message} There is {' and '.join(grouped)}."
                if grouped
                else f"{error.message} {reads}; `{ctx.command_path}` has"
                f" {', '.join(has)}.",
                ctx=ctx,
            ) from error
        # Click has resolved this path, including options before its subcommand.
        ctx.ensure_object(dict)["leaf_command"] = (
            f"{ctx.command_path} {name}".removeprefix(f"{ctx.find_root().info_name} ")
        )
        if isinstance(command, PrintsItself):
            from leaf.base.findings import release

            ctx.obj["prints_itself"] = True
            release()
        return name, command, remaining

    def invoke(self, ctx: click.Context):
        from leaf.base.refusals import Refused

        try:
            return super().invoke(ctx)
        except Refused as error:
            reason = sandbox_refusal(error) or str(error)
            raise _Refusal(error.json() | {"error": reason}) from error
        except OSError as error:
            if (reason := sandbox_refusal(error)) is None:
                raise
            raise click.ClickException(reason) from error

    def main(
        self,
        args=None,
        prog_name=None,
        complete_var=None,
        standalone_mode=True,
        **extra,
    ):
        if not standalone_mode:
            return super().main(args, prog_name, complete_var, False, **extra)
        invocation = extra.setdefault("obj", {})
        outcome = invocation["outcome"] = {}
        try:
            self._run_standalone(args, prog_name, complete_var, **extra)
        except SystemExit as exit:
            outcome["exitCode"] = (
                exit.code if isinstance(exit.code, int) else int(exit.code is not None)
            )
            raise
        except BaseException as error:
            outcome["exception"] = type(error).__name__
            raise
        finally:
            from leaf.log.observation_log import record_command

            if not invocation.get("prints_itself"):
                outcome.setdefault("stdoutBytes", 0)
            record_command(invocation.get("leaf_command", ""), outcome)

    def _run_standalone(self, args, prog_name, complete_var, **extra) -> None:
        from leaf.agents.agent_queue import tell
        from leaf.base.findings import hold, note, release

        invocation = extra["obj"]
        hold(lambda record, held: tell(invocation["leaf_command"], record, held))
        try:
            self._run_held(args, prog_name, complete_var, **extra)
        except BaseException:
            # A stop signal's exit outranks whatever unwinding raised after it
            # (`leases.release_on_termination`).
            from leaf.base.leases import end_if_terminated

            end_if_terminated()
            raise
        finally:
            # A command that ends without printing a record, as with a traceback,
            # says what it noted on stderr.
            note(*release())

    def _run_held(self, args, prog_name, complete_var, **extra) -> None:
        from leaf.base.findings import with_held

        invocation = extra["obj"]
        outcome = invocation["outcome"]
        say_apart = stderr_apart()
        refused = False
        status = 0
        findings = ()
        try:
            result = super().main(args, prog_name, complete_var, False, **extra)
        except click.exceptions.NoArgsIsHelpError as error:
            error.show()
            sys.exit(error.exit_code)
        except click.ClickException as error:
            said: dict = getattr(error, "said", None) or {
                "error": error.format_message(),
                "findings": [],
            }
            if isinstance(error, click.UsageError) and error.ctx is not None:
                said["usage"] = error.ctx.get_usage().removeprefix("Usage: ")
            refused = True
            outcome["refused"] = said["error"]
            findings = said["findings"]
            result, status = said, error.exit_code
        except click.Abort:
            refused = True
            result, status = {"error": "interrupted", "findings": []}, 1
        else:
            if isinstance(result, Reported):
                result, status = result
                findings = result.get("findings", ())
            elif isinstance(result, int):
                result, status = None, result
        if findings:
            outcome["findingCodes"] = list(dict.fromkeys(f["code"] for f in findings))
        record = with_held(result or {}, failed=status != 0)
        if refused and invocation.get("prints_itself"):
            print(json.dumps(record, ensure_ascii=False), file=sys.stderr)
        elif result is not None or record:
            if refused and say_apart:
                usage = f"\nusage: {record['usage']}" if "usage" in record else ""
                print(f"leaf: {record['error']}{usage}", file=sys.stderr, flush=True)
            _stdout_records(invocation)(record)
        sys.exit(status)


@click.group(cls=LeafGroup)
@click.option(
    "--version",
    is_flag=True,
    expose_value=False,
    is_eager=True,
    callback=_leaf_version,
    help="Print the commit this Leaf runs from, with its commit or install date.",
)
@click.option(
    "--root",
    is_flag=True,
    expose_value=False,
    is_eager=True,
    callback=_leaf_root,
    help="Print the payload directory this leaf runs from.",
)
def cli() -> None:
    """Build and run interactive pages a session shares with its user."""


@cli.command(cls=PrintsItself, hidden=True)
@click.option("--harness", required=True)
@click.option("--if-claimed", is_flag=True)
@click.option("--watch", is_flag=True)
@click.option("--pages", is_flag=True)
@click.option("--fork", is_flag=True)
def hook(harness: str, if_claimed: bool, watch: bool, pages: bool, fork: bool) -> None:
    """Answer a native harness hook from its JSON payload on stdin."""
    if watch + pages + fork > 1:
        raise click.UsageError("--watch, --pages and --fork are mutually exclusive")
    from leaf.commands.hooks import main

    main(harness, if_claimed=if_claimed, watch=watch, pages=pages, fork=fork)


@cli.command(cls=PrintsItself, hidden=True)
def session_end() -> None:
    """End the harness instance named by the JSON payload on stdin."""
    from leaf.base.sessions import end_harness_instance
    from leaf.commands.hooks import read_payload

    payload = read_payload()
    if payload.get("hook_event_name") == "SessionEnd":
        end_harness_instance(payload.get("session_id") or "")


@cli.command(cls=PrintsItself, hidden=True)
def mcp() -> None:
    """Run Leaf's stdio MCP server for Codex."""
    from leaf.agents.mcp_tool import main as mcp_main

    mcp_main()


@cli.command("session-review", hidden=True)
@click.option(
    "--days",
    type=click.IntRange(min=1),
    default=14,
    show_default=True,
    help="Look back this many days when --since is omitted.",
)
@click.option(
    "--since",
    help="Start of window as YYYY-MM-DD or timezone-qualified ISO timestamp.",
)
@click.option(
    "--until",
    help="Exclusive end of window as YYYY-MM-DD or timezone-qualified ISO timestamp; defaults to now.",
)
@click.option(
    "--harness",
    help="Limit the survey to one harness (e.g. claude-code, antigravity, codex, pi).",
)
def session_review_cmd(
    days: int,
    since: str | None,
    until: str | None,
    harness: str | None,
) -> dict:
    """Survey local Leaf state over a time window with linked session paths."""
    from datetime import date, datetime, time, timedelta

    from leaf.base.state import now_iso
    from leaf.commands.session_review import review_sessions
    from leaf.log.observation_log import observation_time

    def parse_bound(value: str) -> datetime:
        if "T" not in value and len(value) == 10:
            return datetime.combine(date.fromisoformat(value), time.min).astimezone()
        return observation_time(value)

    try:
        cutoff = (
            parse_bound(until) if until is not None else observation_time(now_iso())
        )
        beginning = (
            parse_bound(since) if since is not None else cutoff - timedelta(days=days)
        )
    except ValueError as error:
        raise click.ClickException(str(error)) from error
    return review_sessions(since=beginning, until=cutoff, harness=harness)


@cli.group(hidden=True)
def codex() -> None:
    """Run Leaf's Codex delivery adapter."""


@codex.command("run", cls=PrintsItself, hidden=True)
@click.option("--codex-path", required=True)
@click.option("--handshake", type=int, required=True)
def codex_run(codex_path: str, handshake: int) -> None:
    """Run the detached adapter child."""
    from leaf.base.detached import Handshake
    from leaf.base.leases import release_on_termination
    from leaf.commands.codex_run import run_adapter

    release_on_termination()
    # Exiting inside the handshake tells a parent still waiting on it the status.
    with Handshake(handshake) as answer:
        sys.exit(run_adapter(codex_path, answer))


@cli.group(short_help="Create, check, stamp, and read pages.")
def page() -> None:
    """Create, check, stamp, and read pages."""


@page.command(short_help="Create a page directory or change its packages.")
@click.argument("dir", metavar="PAGE")
@click.option(
    "--package",
    "selected",
    multiple=True,
    metavar="PACKAGE",
    help="include a name from `leaf package list`, or an explicit "
    "project-relative/~ path; repeat for more",
)
@click.option(
    "--no-packages",
    is_flag=True,
    help="select no packages, so the page starts from the browser's defaults",
)
@click.option(
    "--dry-run",
    is_flag=True,
    help="report whether initialization would change an initialized page",
)
def init(
    dir: str,
    selected: tuple[str, ...],
    no_packages: bool,
    dry_run: bool,
) -> dict:
    """Create a page directory, recording the packages it selects.

    The author writes PAGE/index.html; every Leaf that serves or checks the page
    composes its layer from the selection, in the order listed. A page's look is
    one of its packages, such as `reading`; a page that lists none starts from
    the browser's defaults. Re-running preserves the page's packages unless
    --package or --no-packages replaces them, and validates the current vocabulary
    and markup. The result names the packages the page now selects. A changed
    selection restarts its server at the same URL; identical initialization leaves
    it running. --dry-run reports the planned change without writing it.
    A package may contain any subset of the package layout, including zero, one,
    or many widgets.
    """
    from leaf.pages.vendoring import cmd_init

    if selected and no_packages:
        raise click.UsageError("--package and --no-packages cannot be used together")
    if any(not selection for selection in selected):
        raise click.UsageError("--package selections cannot be empty")
    # A selection named twice means it once.
    selections = () if no_packages else tuple(dict.fromkeys(selected)) or None
    return cmd_init(page_path(dir), selections, dry_run=dry_run)


@cli.group(short_help="Create, check, install, and run packages.")
def package() -> None:
    """Create, check, install, and run packages."""


@package.command("init", short_help="Create a package directory.")
@click.argument(
    "package_path",
    type=click.Path(path_type=Path, file_okay=False),
    metavar="PACKAGE",
)
@click.option(
    "--widget",
    "widgets",
    multiple=True,
    metavar="TAG",
    help="add a starter widget under this tag; repeat for more",
)
def package_init(package_path: Path, widgets: tuple[str, ...]) -> dict:
    """Create a package's registry.json and defaults.css without replacing
    existing files.

    With --widget, add a working starter widget under each TAG, a yes-or-no choice
    to change into your own: its declaration in registry.json, its module in
    widgets/ and its rule at the end of defaults.css.
    """
    from leaf.pages.packages import cmd_package_init

    return cmd_package_init(package_path, widgets)


@package.command("check", short_help="Check a package as one unit.")
@click.argument(
    "package_path",
    type=click.Path(path_type=Path, file_okay=False),
    metavar="PACKAGE",
)
@click.option(
    "--render",
    is_flag=True,
    help="also report on the package's widgets as its worked examples render",
)
def package_check(package_path: Path, render: bool) -> Reported:
    """Check the package as one composed unit.

    --render also draws each worked example the package's own widgets declare in
    the host's browser, the one `page check --render` finds, presses each control it
    draws, reports what the widget quality checks find there, and saves a screen of
    each widget it draws under browser.screens. A finding is advice for the widgets'
    author unless it says a widget fails, as a press that throws does, which exits 1.
    Prints one object, in the shape `page check` prints.
    """
    from leaf.pages.packages import cmd_package_check

    report = cmd_package_check(package_path, render)
    return Reported(report, report["status"])


@package.command("install", short_help="Install a package for selection by name.")
@click.argument(
    "package_path",
    type=click.Path(path_type=Path, file_okay=False),
    metavar="SOURCE",
)
def package_install(package_path: Path) -> dict:
    """Check SOURCE and copy it into this user's package store.

    `page init --package NAME` then selects it by its directory name, on the
    same terms as a package Leaf ships.
    """
    from leaf.pages.packages import cmd_package_install

    return cmd_package_install(package_path)


@package.command("list", short_help="List bundled and installed packages.")
def package_list() -> dict:
    """Print each bundled or installed package, including `default` (`always: true`),
    with the first paragraph of its author instructions and the names of its declared
    entries and `$data.contracts`."""
    from leaf.pages.packages import cmd_package_list

    return cmd_package_list()


@package.command(
    "run",
    cls=PrintsItself,
    short_help="Run one of a package's scripts.",
    context_settings={"ignore_unknown_options": True, "allow_interspersed_args": False},
)
@click.argument("name", metavar="PACKAGE")
@click.argument("script", metavar="SCRIPT")
@click.argument("arguments", nargs=-1, type=click.UNPROCESSED, metavar="[ARGS]...")
def package_run(name: str, script: str, arguments: tuple[str, ...]) -> None:
    """Run SCRIPT from PACKAGE's scripts/ with ARGS.

    PACKAGE is a bundled or installed package's name, as `page init --package`
    takes it. LEAF_BIN in the script's environment names this Leaf's launcher.
    The script reads and writes stdin and stdout itself, so it sits in a
    pipeline as printed, and its exit status is the command's.
    """
    from leaf.pages.packages import cmd_package_run

    cmd_package_run(name, script, arguments)


@page.command(
    short_help="Check the saved page source.",
    help=(
        "Check PAGE/index.html.\n\nRuns the markup checks, then the page's code in the "
        "host's browser, and saves a picture of the page as its reader's window opens "
        "it. --render also checks the drawn page. The browser is the executable "
        f"{' or '.join(BROWSER_VARIABLES)} names, else the installed Chrome, else "
        "the first browser on PATH; a host with none is told why in place of each "
        "browser check."
    ),
)
@page_argument(renew=False)
@click.option(
    "--render", is_flag=True, help="also check the rendered page in the host's browser"
)
def check(page_dir: Path, render: bool) -> Reported:
    from leaf.pages.validation.command import cmd_check

    report = cmd_check(page_dir, render)
    return Reported(report, report["status"])


@page.command("_read", hidden=True)
@page_argument(renew=False)
def _read(page_dir: Path) -> None:
    """Private child process of a page's server (`handover_pass`)."""
    from leaf.pages.validation.command import check_page
    from leaf.serving.handover_pass import cmd_read

    cmd_read(page_dir, check_page)


@page.command("inspect", short_help="Read page source metrics and prose word counts.")
@page_argument(renew=False)
@click.option(
    "--revision",
    type=click.IntRange(min=1),
    metavar="N",
    help="inspect captured revision N instead of the saved source",
)
@click.option(
    "--compare-to",
    type=click.IntRange(min=1),
    metavar="N",
    help="compare inspected source with captured revision N",
)
def inspect_page(page_dir: Path, revision: int | None, compare_to: int | None) -> dict:
    """Report attributed source inventories and prose word counts as JSON.

    `words` counts prose in blocks of a sentence or more apart from code: `shown`
    is visible on arrival, `collapsed` sits inside a closed `<details>` or under
    `hidden`, and `scanned` is words shown on arrival in shorter blocks such as
    headings, labels and short cells.

    Metrics are measurements, not a quality score or a pass/fail check. Opens no
    browser and changes no page state.
    """
    from leaf.serving.page_inspection import cmd_inspect

    return cmd_inspect(page_dir, revision, compare_to)


@page.command()
@page_argument(renew=True)
@click.argument(
    "files",
    nargs=-1,
    required=True,
    type=click.Path(exists=True, dir_okay=False),
    metavar="FILE...",
)
def media(page_dir: Path, files) -> dict:
    """Add images, video, or audio and print their page paths.

    Copies each file into the page under a content-addressed name and prints its
    `files`, each its page `path` and its `source` file.
    """
    from leaf.serving.media import cmd_media

    return {"files": cmd_media(page_dir, [Path(f) for f in files])}


@page.command(short_help="Print the page's registry and package instructions as JSON.")
@page_argument(renew=False)
def reference(page_dir: Path) -> dict:
    """Print the registry PAGE/index.html is checked against: the layer this Leaf
    composes for the page's packages, with the page's own declarations over it, plus
    the packages' shared instructions under `$instructions`, keyed by audience and
    then package name in layer precedence order. Ordinary keys are element names or
    CSS selectors; `$` keys are layer-wide facts, such as `$data.contracts`."""
    from leaf.source.vocabulary import cmd_reference

    return cmd_reference(page_dir)


@page.command("list", short_help="List this machine's pages and who holds each.")
def page_list() -> dict:
    """Print each page on this machine in `pages`: every serving page, and every
    page a session claimed, served or not.

    A page names its directory, its stable `page_key` (the one a tab's list of other
    pages names),
    its title, its `url` (null when nothing serves it), whether its server is
    restarting or waiting for its first page listing
    (`restarting`), and the session that holds it: `claim_session`, the name its
    harness gives it now (`session_name`), the directory it claimed from
    (`session_cwd`), and whether that session still exists (`session_alive`). A
    session can exist with no process running: a background job whose idle worker
    the daemon retired is alive, and a reply on the page resumes it. A session
    running an older Leaf than this one can read as not alive while it works, since
    this Leaf may not read its records. A serving page also carries how many rows
    On Me holds (`on_user`, none on a developer preview, whose asks are test
    material) and its open and unread thread counts (`threads`). `page state PAGE` reads one page whole."""
    from leaf.agents.presence import page_list as listing

    return {"pages": listing()}


@page.command(short_help="Print where the page, a thread, or a widget stands.")
@page_argument(renew=False)
@click.argument("target", metavar="[MESSAGE_OR_WIDGET]", required=False)
@click.option(
    "--after",
    type=click.IntRange(min=0),
    metavar="SEQ",
    help="a thread's history after this sequence (default: from its start)",
)
@click.option(
    "--limit",
    type=click.IntRange(min=1, max=100),
    help="how many of a thread's messages to print (default: 50)",
)
@click.option(
    "--all",
    "include_finished",
    is_flag=True,
    help="include ended questions and tasks and resolved threads",
)
def state(
    page_dir: Path,
    target: str | None,
    after: int | None,
    limit: int | None,
    include_finished: bool,
) -> dict:
    """Print the page as it is now, as one JSON object: the active revision's
    file, the current widget actions and workers' reports, the user's On Me list and
    yours, open thread summaries, versions, presence, and bound data. By default,
    whole-page state omits ended questions and tasks and resolved threads (listing
    omitted counts under `omitted`); pass --all for the complete history. Read the active
    revision's HTML beside it for the document.

    MESSAGE_OR_WIDGET narrows the output to what it names. A message, or a widget
    in one, names its thread: the output is that thread with a page of its
    messages and the state of their widgets, paged by --after
    and --limit. Each action in force and each message carries what its delivery
    added to it, such as a choice's words and a message's `unsent`. A widget on the page names itself: its element, its current
    actions and reports, its questions and tasks, and its workflows."""
    from leaf.commands.agent_state import cmd_page_state

    return cmd_page_state(
        page_dir,
        target,
        after=after,
        limit=limit,
        include_finished=include_finished,
    )


@page.command(short_help="Stamp the saved source as the next version.")
@page_argument(renew=True)
@body_options("the version note")
@click.option(
    "--replace",
    type=(click.Path(exists=True, file_okay=False, path_type=Path), str),
    metavar="DIR DIGEST",
    help="replace index.html and page/ together from candidate DIR, if the "
    "source still has DIGEST, the source.digest page state printed",
)
def stamp(
    page_dir: Path,
    text: str | None,
    body_file,
    replace: tuple[Path, str] | None,
) -> dict:
    """Stamp PAGE/index.html with a version note.

    Checks the source first, then records it as the next stamped version.

    --replace DIR DIGEST replaces index.html and the whole page/ tree from DIR and
    stamps them in one step. DIGEST is source.digest from page state before editing;
    if the source has changed since, the stamp is refused and the page is left as it
    was.
    """
    from leaf.records.stamping import cmd_stamp

    return cmd_stamp(
        page_dir,
        read_body(text, body_file),
        replace=replace,
    )


@page.command(
    short_help="Export a stamped version or the saved source to one HTML file."
)
@page_argument(renew=False)
@click.option(
    "-o",
    "--out",
    required=True,
    type=click.Path(dir_okay=False, path_type=Path),
    help="output HTML file",
)
@click.option(
    "--version",
    type=click.IntRange(min=1),
    metavar="N",
    help="stamped version to export (default: latest)",
)
@click.option(
    "--draft",
    is_flag=True,
    help="export the saved source without stamping (cannot combine with --version)",
)
@click.option(
    "--runtime",
    is_flag=True,
    help="carry Leaf's runtime, so the file's reader can operate its widgets",
)
def export(
    page_dir: Path, out: Path, version: int | None, draft: bool, runtime: bool
) -> dict:
    """Export a stamped version or the saved source to one HTML file that opens offline.

    By default exports the latest stamped version, including its version number in
    the result. --draft checks and captures the saved source without adding a stamp.
    The result names the captured revision in either mode.

    The file is the page as it stands, drawn by the host's browser: its markup, each
    widget in its current state, and its images and fonts, with no script, so it reads
    the same with scripts off. It shows every tab and card, one after another, since
    nothing in it could open another. --runtime instead carries Leaf's runtime, which runs
    against the captured state with no Leaf server or host behind it, so its reader
    can operate the widgets; it needs no browser, and makes the file megabytes larger.
    Either way it holds the page and the decisions recorded on its widgets, and
    nothing of the conversation: no threads, tasks, plan or version notes.
    """
    from leaf.pages.exporting import cmd_export

    return cmd_export(page_dir, out, version, draft=draft, runtime=runtime)


@page.command(short_help="Picture a drawing comment as the user saw it.")
@page_argument(renew=False)
@click.argument("message", metavar="MESSAGE")
def picture(page_dir: Path, message: str) -> dict:
    """Draw comment MESSAGE's drawing over the page as the user saw it, and print the
    PNG's path as `file`.

    Opens the comment's revision in the host's browser, with the log applied
    through the comment, at the window size and color scheme the drawing was
    made in, and crops to the ink and the page around it. Bound data is read as
    it stands now, and the host's fonts may differ from the user's.
    """
    from leaf.pages.render_check.picture import cmd_picture

    return cmd_picture(page_dir, message)


@page.command(
    short_help="Report a state change onto a page widget, as a worker.",
)
@page_argument(renew=True)
@click.argument("widget", metavar="WIDGET")
@click.argument("verb", metavar="VERB")
@click.argument("fields", metavar="[NAME=VALUE]...", nargs=-1)
def report(page_dir: Path, widget: str, verb: str, fields: tuple) -> dict:
    """Report a state change onto a page widget, as a worker.

    VERB is one of the widget's agent-written `verbs`, and each NAME=VALUE
    one of its fields: `leaf page report <page> t-parser status value=review text="Ready
    for review"` moves a task. The page shows the report at once, marked provisional,
    until a stamped version writes it into the markup or overrules it.
    """
    from leaf.records.reports import cmd_report

    return cmd_report(page_dir, widget, verb, fields)


@page.command(cls=PrintsItself, short_help="Print the event log as JSON lines.")
@page_argument(renew=False)
@click.option(
    "--after",
    type=click.IntRange(min=0),
    default=0,
    metavar="SEQ",
    help="print events after this sequence",
)
@click.option(
    "--follow",
    is_flag=True,
    help="keep printing each event as it is appended, until stopped",
)
def events(page_dir: Path, after: int, follow: bool) -> None:
    """Print the event log as JSON lines.

    Each line is one stored event record; `seq` is its position, and `--after`
    resumes from the last one a reader saw. This is read-only and does not
    acknowledge user events. `page state PAGE MESSAGE_OR_WIDGET` reads one thread or
    widget.
    """
    from leaf.log.event_log import cmd_events

    cmd_events(
        page_dir, after, _stdout_records(click.get_current_context().obj), follow=follow
    )


@page.command(
    cls=PrintsItself,
    short_help="Read observations: browser interactions and request diagnostics.",
)
@page_argument(renew=False)
@click.option(
    "--tab", help="one browser tab's records, without unassociated server requests"
)
@click.option(
    "--since",
    metavar="ISO_TIME",
    help="include observations at or after this time, with its timezone offset",
)
@click.option(
    "--until",
    metavar="ISO_TIME",
    help="exclude observations at or after this time, with its timezone offset",
)
@click.option(
    "--type",
    "types",
    multiple=True,
    help="an observation type to include; repeat for more",
)
def observations(
    page_dir: Path,
    tab: str | None,
    since: str | None,
    until: str | None,
    types: tuple[str, ...],
) -> None:
    """Read diagnostics chronologically, one JSON record per line, as `page events`
    prints the log, without acknowledging user input.

    Retries are deduplicated and sequence gaps remain visible even with a type
    filter. Stored timestamps use the host clock. A browser record names the kind of
    control and the command it ran, and holds typed, pasted or selected text only if
    `full_trace = true` stood in ~/.config/leaf/config.toml as it was written.
    """
    from leaf.log.observation_log import observation_time, read_observations

    write = _stdout_records(click.get_current_context().obj)
    try:
        start = observation_time(since) if since else None
        stop = observation_time(until) if until else None
    except ValueError as error:
        raise click.ClickException(str(error)) from error
    if start is not None and stop is not None and start >= stop:
        raise click.ClickException("--since must precede --until")
    for record in read_observations(
        page_dir, tab=tab, since=start, until=stop, types=types
    ):
        write(record)


_ALONGSIDE_HELP = "claim PAGE while this session holds other pages"


@page.command(short_help="Claim a page for this session.")
# Renew after claiming so taking over an older-protocol page renews it too.
@page_argument(renew=False)
@click.option("--alongside", is_flag=True, help=_ALONGSIDE_HELP)
def claim(page_dir: Path, alongside: bool) -> dict:
    """Claim PAGE for this session without starting or stopping its server.

    Delivery is ready before ownership moves; renewing an older page protocol
    still restarts a running server under this Leaf. Also activates saved source
    and reports `on_user`, `on_agent`, and `source_error`. A watch another
    session runs on PAGE stops watching it. Refuses while this session already
    holds another page unless `--alongside` is passed.
    """
    from leaf.base.findings import note
    from leaf.base.harness import session_harness
    from leaf.pages.hosting import cmd_claim, handoff_page
    from leaf.pages.vendoring import renew_layer

    result = cmd_claim(page_dir, alongside=alongside)
    if unready := renew_layer(page_dir, session_harness()):
        note(unready)
    return {**result, **handoff_page(page_dir)}


@page.command(short_help="Drop this session's claim on a page.")
@page_argument(renew=False)
def release(page_dir: Path) -> dict:
    """Drop this session's claim on PAGE, leaving the page's files in place.

    Works on a page this Leaf can't read, as one an earlier Leaf wrote; on a
    readable page, notes any unacknowledged events, answers owed, or open tasks left
    behind. A session server stops once no session holds its page; a persistent
    one keeps running. Refuses while another session holds PAGE.
    """
    from leaf.pages.hosting import cmd_release

    return cmd_release(page_dir)


@cli.group(short_help="Read a delivery by its id, or confirm one explicitly.")
def delivery() -> None:
    """Read a delivery that Leaf names by its id instead of printing it, as a
    `<leaf-delivery>` pointer, or acknowledge one whose `ack` is `required`.

    Run `leaf delivery read <id>` and follow each part's `next` command; reading
    the single or final part acknowledges it automatically (`ack: "confirmed"`).
    Pass `--no-ack` for read-only inspection. Acknowledging a delivery marks its
    updates Delivered for the user."""


@delivery.command("read", short_help="Print a delivery, confirming on the final part.")
@click.argument("delivery_id", metavar="DELIVERY_ID")
@click.option(
    "--part",
    type=click.IntRange(min=1),
    default=1,
    help="this numbered part of a large delivery",
)
@click.option(
    "--no-ack",
    is_flag=True,
    help="print without acknowledging it (for read-only inspection)",
)
def delivery_read(delivery_id: str, part: int, no_ack: bool) -> dict:
    """Print DELIVERY_ID, or one part of a large one.

    Follow each part's `next` command. Reading the last part acknowledges it,
    unless `--no-ack` is given or the delivery's `acknowledge` names its own
    command, as `leaf wait`'s does."""
    from leaf.commands.delivery_ack import cmd_delivery_read

    return cmd_delivery_read(delivery_id, part=part, no_ack=no_ack)


@delivery.command("ack", short_help="Acknowledge a delivery explicitly.")
@click.argument("delivery_id", metavar="DELIVERY_ID")
def delivery_ack(delivery_id: str) -> dict:
    """Confirm that every part of DELIVERY_ID is in your context, so its updates
    read Delivered. Run it where a delivery's `acknowledge` names it."""
    from leaf.commands.delivery_ack import cmd_delivery_ack

    return cmd_delivery_ack(delivery_id)


@cli.group(short_help="Create, answer, edit, summarize, or resolve a thread.")
def thread() -> None:
    """Create and answer threads as the agent, and maintain them.

    Every write prints the record it appended, as `page events` prints it, and
    `thread edit` prints those it appended in `records`. `page state PAGE MESSAGE`
    reads one thread."""


@thread.command("summarize", short_help="Summarize a contiguous message range.")
@page_argument(renew=True)
@click.option(
    "--from",
    "from_message",
    required=True,
    metavar="MESSAGE",
    help="the first message folded",
)
@click.option(
    "--through",
    "through_message",
    required=True,
    metavar="MESSAGE",
    help="the last message folded",
)
@body_options("the summary's Markdown")
@click.option("--label", help="a name for the folded range, leading the summary")
def thread_summarize(
    page_dir: Path,
    from_message: str,
    through_message: str,
    text: str | None,
    body_file,
    label: str | None,
) -> dict:
    """Replace --from through --through with a Markdown summary wherever the thread
    shows.

    Both name messages in one thread, which is the thread summarized. An empty
    summary, such as `--text ''`, folds them without prose. The original messages remain in the append-only transcript and can
    always be revealed. A later overlapping summary replaces this one in full.
    """
    from leaf.agents.thread import cmd_summarize

    return cmd_summarize(
        page_dir,
        from_message,
        through_message,
        read_body(text, body_file),
        label=label,
    )


@cli.group(short_help="Manage a page's access to local files.")
def file() -> None:
    """Grant or withdraw access to explicitly chosen local text files."""


@file.command("bind", short_help="Grant a page read/write access to one file.")
@page_argument(renew=True)
@click.argument("binding", metavar="ID")
@click.argument("path", type=click.Path(path_type=Path), metavar="PATH")
def file_bind(page_dir: Path, binding: str, path: Path) -> dict:
    """Bind PATH as ID so widgets on the page can read it as a live source or edit it.
    Prints the binding, the file it grants, the label the page shows for it and its
    size in bytes."""
    from leaf.source.file_bindings import bind_file

    return bind_file(page_dir, binding, path)


@file.command("unbind", short_help="Withdraw a page's access to one bound file.")
@page_argument(renew=True)
@click.argument("binding", metavar="ID")
def file_unbind(page_dir: Path, binding: str) -> dict:
    """Remove ID's grant. The file and its saved edits stay intact; later reads
    find no file and saves are refused, including from already-open editors."""
    from leaf.source.file_bindings import unbind_file

    return unbind_file(page_dir, binding)


def json_body(text: str | None, body_file: TextIO | None):
    """The JSON value a command's body holds (`read_body`)."""
    text = read_body(text, body_file)
    if text is None or not text.strip():
        from leaf.base.piped_input import NO_BODY

        raise click.ClickException(f"no JSON given ({NO_BODY})")
    try:
        return json.loads(text)
    except json.JSONDecodeError as error:
        raise click.ClickException(
            f"invalid JSON ({error.msg}, line {error.lineno})"
        ) from error


@cli.group(short_help="Grant pages authenticated HTTPS reads.")
def connection() -> None:
    """Host credentials and origin grants for page-authored integrations."""


@connection.command(
    "bind", short_help="Grant authenticated GET access to an HTTPS origin."
)
@page_argument(renew=True)
@click.argument("name")
@click.argument("origin")
@click.option(
    "--credential-env",
    required=True,
    help="the environment variable holding the credential, read as you bind",
)
@click.option(
    "--header",
    default="Authorization",
    show_default=True,
    help="the request header that carries the credential",
)
@click.option(
    "--prefix",
    default="Bearer ",
    show_default=True,
    help="text sent before the credential in that header",
)
@click.option(
    "--max-requests",
    default=200,
    type=click.IntRange(min=1),
    show_default=True,
    help="requests the page may make before it must be bound again",
)
def connection_bind(
    page_dir: Path,
    name: str,
    origin: str,
    credential_env: str,
    header: str,
    prefix: str,
    max_requests: int,
) -> dict:
    """Bind NAME to ORIGIN. Rebinding renews its request allowance.

    The credential is read from the binding process's environment and stored
    privately on this host, outside page files and exports.
    """
    from leaf.serving.http_connections import bind

    return bind(
        page_dir,
        name,
        origin,
        credential_env=credential_env,
        header=header,
        prefix=prefix,
        max_requests=max_requests,
    )


@connection.command("unbind", short_help="Withdraw one page connection.")
@page_argument(renew=True)
@click.argument("name")
def connection_unbind(page_dir: Path, name: str) -> dict:
    """Withdraw NAME's grant for later requests; one already sent may finish."""
    from leaf.serving.http_connections import unbind

    return unbind(page_dir, name)


@cli.group(short_help="Set or clear page-bound external data.")
def data() -> None:
    """Manage each bound source's current value, one JSON file per source."""


@data.command("set", short_help="Replace one bound source value.")
@page_argument(renew=True)
@click.argument("source", metavar="SOURCE")
@body_options("the value (JSON, or text with --raw)")
@click.option(
    "--contract",
    metavar="CONTRACT",
    help="validate an unbound source against CONTRACT in the page's $data.contracts, "
    "or confirm a bound source's contract",
)
@click.option(
    "--raw",
    is_flag=True,
    help="store the text as given instead of parsing it as JSON",
)
def data_set(
    page_dir: Path,
    source: str,
    text: str | None,
    body_file,
    contract: str | None,
    raw: bool,
) -> dict:
    """Validate and replace SOURCE with one complete value."""
    from leaf.records.page_data import cmd_data_set

    if raw:
        body = read_body(text, body_file)
        if body is None:
            from leaf.base.piped_input import NO_BODY

            raise click.ClickException(f"no text given ({NO_BODY})")
        value = body
    else:
        value = json_body(text, body_file)
    return cmd_data_set(page_dir, source, value, contract=contract)


@data.command("clear", short_help="Remove one source's current value.")
@page_argument(renew=True)
@click.argument("source", metavar="SOURCE")
def data_clear(page_dir: Path, source: str) -> dict:
    """Remove SOURCE's current value; its next write uses the current binding."""
    from leaf.records.page_data import cmd_data_clear

    return cmd_data_clear(page_dir, source)


@cli.group(short_help="Start, run, or stop the local server.")
def server() -> None:
    """Start, run, or stop the local server."""


LIFETIMES = {
    "session": "claimed by this agent session, ending when no live session claims "
    "the page (persistent from a shell outside any session)",
    "persistent": "declines the session claim, so only `leaf server stop` ends it, "
    "for a page kept up across sessions",
    "temporary": "serves on loopback without claiming the page, until interrupted or "
    "until the process that ran this command exits",
}


def serve_flags(*lifetimes: str):
    """The statements a serve takes: `--lifetime`, among `lifetimes`, `--host`,
    and `--port`. `server start` hands them to the `server _serve` it spawns
    (`hosting._starting_server`), so one spelling keeps them from drifting.
    The values are the `lifetime` a started server prints
    (`hosting.server_reading`)."""

    def decorate(command):
        command = click.option(
            "--port",
            type=click.IntRange(1, 65535),
            metavar="PORT",
            help="listen on PORT instead of an OS-assigned port; recorded in "
            "service.json",
        )(command)
        command = click.option(
            "--host",
            metavar="NAME",
            help="bind every interface and put NAME in the URL, for a user the "
            "derived address can't reach; localhost or a loopback address binds "
            "only this machine; recorded in service.json. A page with no "
            "service.json takes NAME from `host` in ~/.config/leaf/config.toml "
            "where that is set",
        )(command)
        return click.option(
            "--lifetime",
            type=click.Choice(lifetimes),
            default="session",
            show_default=True,
            help="; ".join(f"{name}: {LIFETIMES[name]}" for name in lifetimes),
        )(command)

    return decorate


@server.command(short_help="Start a page's server and print its URL.")
# Renewing refuses an older page another session holds (`vendoring.renew_for_serve`).
@page_argument(renew=False)
@serve_flags("session", "persistent")
@click.option("--alongside", is_flag=True, help=_ALONGSIDE_HELP)
def start(
    page_dir: Path,
    host: str | None,
    port: int | None,
    lifetime: str,
    alongside: bool,
) -> dict:
    """Start a page's server and print its URL.

    Returns once the server and this harness's watcher are ready; the server
    itself keeps running in a session of its own. `leaf server stop` takes one
    down, and a session server goes down with the session that claimed it
    besides. A page already served reconnects delivery and prints that server's
    URL, restarting it in place where another Leaf started it or `--host`,
    `--port`, or `--lifetime persistent` changes how it serves. A persistent
    server claims no page and prepares no agent delivery. Refuses a session claim
    while this session already holds another page unless `--alongside` is passed.
    Beside the URL it prints the server's lifetime and the Leaf serving it; a
    session server also activates saved source and prints `on_user`, `on_agent`,
    and `source_error`.
    """
    from leaf.base.findings import note
    from leaf.base.harness import session_harness
    from leaf.base.service import prepare_claim
    from leaf.pages.hosting import handoff_page, start_page, started_server
    from leaf.pages.vendoring import renew_for_serve

    harness = session_harness()
    taking = harness is not None and lifetime == "session"
    # Before the renewal, since this refuses a page the session's hooks couldn't read.
    claim = prepare_claim(harness, page_dir) if taking else None
    if unready := renew_for_serve(page_dir, harness):
        note(unready)
    started = start_page(
        page_dir,
        host,
        lifetime == "persistent",
        port=port,
        alongside=alongside,
        claim=claim,
    )
    result = started_server(page_dir, started.url, harness=harness)
    if claim is not None:
        result |= handoff_page(page_dir)
    return result


@server.command(short_help="Serve a page in the foreground until stopped.")
# Renewing refuses an older page another session holds (`vendoring.renew_for_serve`).
@page_argument(renew=False)
@serve_flags("session", "persistent", "temporary")
def run(page_dir: Path, host: str | None, port: int | None, lifetime: str) -> None:
    """Serve a page in the foreground, printing its URL and running until stopped.

    Run this in a terminal of your own to hold a page up where you can watch it.
    Browser harnesses use `--lifetime temporary`; a user page in an agent session
    uses `server start`. A page already served with matching flags prints that
    server's URL and exits; differing `--host`, `--port`, or
    `--lifetime persistent` replaces it.
    """
    from leaf.base.findings import note
    from leaf.base.harness import session_harness
    from leaf.base.leases import release_on_termination
    from leaf.base.service import prepare_claim
    from leaf.pages.hosting import cmd_serve, cmd_serve_temporary
    from leaf.pages.vendoring import renew_for_serve

    # As for `_serve`, except that a temporary server, which holds no lease,
    # unwinds on every stop.
    release_on_termination()
    harness = session_harness()
    taking = harness is not None and lifetime == "session"
    # Before the renewal, as for `server start`.
    claim = prepare_claim(harness, page_dir) if taking else None
    if unready := renew_for_serve(page_dir, harness):
        note(unready)
    write = _stdout_records(click.get_current_context().obj)
    if lifetime == "temporary":
        cmd_serve_temporary(page_dir, host, port=port, write=write)
        return
    cmd_serve(
        page_dir,
        host,
        lifetime == "persistent",
        port=port,
        harness=harness,
        acquire=True,
        prepared_claim=claim,
        write=write,
    )


@server.command("_serve", cls=PrintsItself, hidden=True)
# Renewing the layer here would restart the server this process is becoming.
@page_argument(renew=False)
@serve_flags("session", "persistent")
@click.option("--revive", is_flag=True, hidden=True)
@click.option("--acquire", is_flag=True, hidden=True)
@click.option("--claim", hidden=True)
@click.option("--harness", required=True, hidden=True)
@click.option("--handshake", type=int, required=True, hidden=True)
def _serve(
    page_dir: Path,
    host: str | None,
    port: int | None,
    lifetime: str,
    revive: bool,
    acquire: bool,
    claim: str | None,
    harness: str,
    handshake: int,
) -> None:
    """Private child process spawned by server start and Watch revival."""
    from leaf.base.detached import Handshake
    from leaf.base.harness import harness_from_argument
    from leaf.base.leases import release_on_termination
    from leaf.pages.hosting import cmd_serve

    # Until the server commits its service, a SIGTERM or SIGHUP unwinds and
    # retires what preparation holds. From then on a stop signal ends the process
    # through `exit_serving` (`server_lifetime.exit_serving_on_signals`).
    release_on_termination()
    with Handshake(handshake) as answer:
        cmd_serve(
            page_dir,
            host,
            lifetime == "persistent",
            revive,
            port=port,
            harness=harness_from_argument(harness),
            handshake=answer,
            acquire=acquire,
            prepared_claim=json.loads(claim) if claim is not None else None,
        )


@server.command("_follow", cls=PrintsItself, hidden=True)
@page_argument(renew=False)
@click.option("--server-id", required=True, hidden=True)
@click.option("--handshake", type=int, required=True, hidden=True)
def _follow(page_dir: Path, server_id: str, handshake: int) -> None:
    """Private child that restarts a page's server under this copy
    (`vendoring.follow_copy`), started by the server through the launcher of the copy
    that replaced its own (`server_lifetime.stop_when_service_ends`), or by a hook of
    the session holding the page (`reconnect`). Loading `follow_copy` before
    `announce()` ensures a half-deleted copy fails the handshake for the caller to
    retry rather than announcing takeover and crashing on import."""
    from leaf.base.detached import Handshake
    from leaf.pages.vendoring import follow_copy

    with Handshake(handshake) as answer:
        if not answer.announce():
            return
        follow_copy(page_dir, server_id)


@server.command(short_help="Stop a page's server.")
@page_argument(renew=False)
def stop(page_dir: Path) -> dict:
    """Stop a page's server."""
    from leaf.pages.hosting import cmd_stop

    return {"stopped": cmd_stop(page_dir)}


@page.command("close", short_help="Finish a page and drop this session's claim.")
@page_argument(renew=True)
def page_close(page_dir: Path) -> dict:
    """Finish PAGE by dropping this session's claim once no work remains.

    Refuses while updates, workers' reports or page errors remain unread,
    updates need an answer, the agent's tasks remain open, or another session holds
    PAGE. A session server stops once no session holds its page; a persistent
    one keeps serving the page with no session connected.
    """
    from leaf.pages.hosting import cmd_close

    return cmd_close(page_dir)


@cli.command(
    short_help="Wait for the next batch.",
    help=(
        "Watch every page this session holds, or observe PAGE without taking "
        "ownership. Claim a foreign page explicitly with `leaf page claim`.\n\n"
        + WAIT_BATCH_OUTPUT_INSTRUCTION
    ),
)
@page_argument(renew=False, required=False)
def wait(page_dir: Path | None) -> int:
    """Wait for the next batch."""
    from leaf.base.leases import release_on_termination
    from leaf.commands.session import cmd_wait

    release_on_termination()
    return cmd_wait(page_dir)


def _asked_questions(_ctx, _param, given: tuple[str, ...]) -> bool | list[str]:
    """What `thread reply --question` declares (`questions.question_ids`): `True`
    for a new question, from the flag alone, or the ids of questions to ask again."""
    if "" not in given:
        return list(given) or False
    if len(given) > 1:
        raise click.UsageError(
            "--question takes the ids of questions to ask again, or no id for one "
            "new question, not both"
        )
    return True


def _with_drawn_visuals(call):
    """Run a thread write `call(drawn)` that may raise `UndrawnPart` when no render
    reading or visual cache holds the target visual yet, draw the visuals once
    outside the page lease, and retry `call(drawn)`."""
    from leaf.agents.thread import Drawn, UndrawnPart

    try:
        return call(None)
    except UndrawnPart as undrawn:
        # No render check has read what the visual draws in this revision, so the
        # page is drawn for it, outside the page's lease, since a browser takes a
        # second or more.
        from leaf.pages.render_check.drawn_anchor import drawn_visuals

        drawn = Drawn(
            undrawn.revision,
            undrawn.digest,
            drawn_visuals(
                undrawn.page_dir,
                undrawn.revision,
                document=undrawn.document,
                artifact=undrawn.artifact,
            ),
        )
    return call(drawn)


@thread.command(
    "create", short_help="Create an agent thread — on a passage, or on the page whole."
)
@page_argument(renew=True)
@click.option("--quote", help="passage text from the active revision")
@click.option("--element", metavar="ID", help="element ID to anchor or scope --quote")
@click.option(
    "--part",
    metavar="ID",
    help="a visual part within --element, such as one `page state` lists in its `parts`",
)
@body_options("the comment's text")
@click.option(
    "--title",
    required=True,
    help="a few words naming the thread's subject",
)
@click.option(
    "--question",
    is_flag=True,
    help="put this message on On Me until the user answers",
)
def thread_create(
    page_dir: Path,
    quote: str,
    element: str,
    part: str,
    text: str | None,
    body_file,
    title: str,
    question: bool,
) -> dict:
    """Create a thread as the agent: anchored where --quote or
    --element points at a passage, a page comment where neither does — a question
    about the work as a whole. The text is Markdown, and HTML in it draws, checked here.

    Use --question when the next move is the user's: an asking widget in the
    text (such as an `lf-options` choice) waits until they answer it, and plain
    text waits until their next message in the thread. The browser
    marks a --quote's words where it can tell which copy is meant. Otherwise the
    thread stands on its element: the --element named, or else the element around
    the one copy Leaf's reading of the files finds. Without either, it stands in
    Threads. The result notes where that reading doesn't find the words once. Refuses an
    --element the active revision doesn't hold, and a --part the page would show
    nowhere. The comment's id is the thread's.
    """
    from leaf.agents.thread import cmd_comment
    from leaf.pages.render_check.messages import message_check

    body = read_body(text, body_file)
    return _with_drawn_visuals(
        lambda drawn: cmd_comment(
            page_dir,
            quote,
            element,
            part,
            body,
            title=title,
            question=question,
            drawn=drawn,
            check=message_check,
        )
    )


@thread.command(
    "reply", short_help="Reply using an answer reference or a page and message."
)
@click.argument("destination", metavar="REFERENCE_OR_PAGE")
@click.argument("message", metavar="[MESSAGE]", required=False)
@click.option(
    "--done", is_flag=True, help="the reply delivers what the message asked for"
)
@click.option(
    "--no-reply",
    is_flag=True,
    help="settle the update quietly with no visible message, as for a thumbs-up or thanks",
)
@click.option(
    "--resolve",
    is_flag=True,
    help="also resolve the thread in the same step (with --done, --no-reply, or PAGE MESSAGE)",
)
@body_options("the reply's text")
@click.option(
    "--emoji",
    metavar="EMOJI",
    help="the reply as one emoji, a reaction, in place of --text or --file",
)
@click.option(
    "--task",
    metavar="TITLE",
    help="work the reply owes and doesn't deliver; opens that task on the "
    "thread, updated by `leaf task status` with the reply's id",
)
@click.option(
    "--running",
    metavar="LINE",
    help="with --task: also start the task immediately with LINE as its status line",
)
@click.option(
    "--later",
    is_flag=True,
    help="with --task: defer the task to Later (no reminder until started or promoted)",
)
@click.option(
    "--on-hold",
    metavar="WHAT",
    help="with --task: park the task on hold waiting on WHAT (something you don't "
    "control, in a few words); stays on hold until you change its status or end it",
)
@click.option(
    "--gates",
    metavar="WIDGET:ID",
    multiple=True,
    help="with --task: keep this widget question (widget:<id>) off On Me "
    "until the task ends; repeatable",
)
@click.option("--ephemeral", is_flag=True, help="one-line progress, without answering")
@click.option(
    "--question",
    metavar="[ID]",
    multiple=True,
    is_flag=False,
    flag_value="",
    callback=_asked_questions,
    help=(
        "the next move is the user's — an asking widget in the text carries the "
        "On Me ask, otherwise the message waits until they reply; with the ID "
        "of a question their reply left standing, ask that question again, once per "
        "question"
    ),
)
@click.option("--quote", help="new passage text to move this thread onto")
@click.option("--element", metavar="ID", help="new element ID, or scope for --quote")
@click.option(
    "--part",
    metavar="ID",
    help="a new visual part within --element, such as one `page state` lists in its `parts`",
)
@click.option("--detach", is_flag=True, help="remove the thread's page target")
def thread_reply(
    destination: str,
    message: str | None,
    done: bool,
    no_reply: bool,
    resolve: bool,
    **options,
) -> dict | None:
    """Answer a delivered update by its `answer.ref` alone, or post into the
    thread PAGE MESSAGE names, which answers nothing that thread owes.
    The text is Markdown, and HTML in it draws, checked here; --emoji says
    one emoji in its place, and --no-reply settles the update with no visible
    message.

    An answer declares what it leaves with --done, --no-reply, --task, or
    --question; --ephemeral progress declares nothing. Where the thread owes an
    answer, --done and --no-reply need its reference. Add --resolve with --done,
    --no-reply, or PAGE MESSAGE to resolve the thread atomically. The reply
    activates your saved source, checked as `page check` checks it without a
    browser.
    """
    from leaf.agents.thread import post_answer, post_reply
    from leaf.pages.render_check.messages import message_check

    text, body_file = options.pop("text"), options.pop("body_file")
    running = options.pop("running")
    later = options.pop("later")
    on_hold = options.pop("on_hold")
    gates = options.pop("gates")
    if no_reply:
        if text is not None or body_file is not None or options["emoji"] is not None:
            raise click.UsageError(
                "--no-reply posts no message; omit --text, --file and --emoji"
            )
        if (
            any(options[flag] for flag in ("quote", "element", "part", "detach"))
            or running is not None
            or later
            or on_hold is not None
        ):
            raise click.UsageError(
                "--no-reply cannot move a thread or carry --running, --later or --on-hold"
            )
    task_modes = [
        flag
        for flag, given in (
            ("--running", running is not None),
            ("--later", later),
            ("--on-hold", on_hold is not None),
        )
        if given
    ]
    if len(task_modes) > 1:
        raise click.UsageError(f"{' and '.join(task_modes)} cannot be used together")
    if (task_modes or gates) and options["task"] is None:
        raise click.UsageError(
            "--running, --later, --on-hold and --gates require --task"
        )
    if running is not None:
        options["running"] = running
    if later:
        options["task_state"] = "later"
    elif on_hold is not None:
        options["task_state"] = "on_hold"
        options["waiting_on"] = on_hold
    if gates:
        options["gates"] = gates
    if resolve and (
        options["question"] or options["task"] is not None or options["ephemeral"]
    ):
        raise click.UsageError(
            "--resolve cannot be combined with --question, --task, or --ephemeral"
        )
    if resolve:
        options["resolve"] = True
    if options["emoji"] is not None and (text is not None or body_file is not None):
        raise click.UsageError("give the reply as --text, --file or --emoji, not two")
    text = (
        None
        if (options["emoji"] is not None or no_reply)
        else read_body(text, body_file)
    )
    # The agent places a thread a revision moved (`rewritten-anchor`).
    options["choices_owed"] = True
    declared = [
        flag
        for flag, given in (
            # `--no-reply` is a `--done` with nothing to say, so the two agree.
            ("--done", done and not no_reply),
            ("--no-reply", no_reply),
            ("--task", options["task"] is not None),
            ("--question", bool(options["question"])),
        )
        if given
    ]
    if message is None or done or no_reply:
        if len(declared) > 1:
            raise click.UsageError(f"{' and '.join(declared)} cannot be used together")
        if declared and options["ephemeral"]:
            raise click.UsageError(
                f"{declared[0]} declares what an answer leaves; progress answers nothing"
            )
    options |= {"done": done, "no_reply": no_reply}
    if message is not None:
        page_dir = resolve_dir(destination)
        return _with_drawn_visuals(
            lambda drawn: post_reply(
                page_dir,
                {"parent": message},
                text,
                validate_source=True,
                drawn=drawn,
                check=message_check,
                **options,
            )
        )

    if resolve and not (done or no_reply):
        raise click.UsageError(
            "--resolve with an answer reference requires --done or --no-reply"
        )
    if not declared and not options["ephemeral"]:
        raise click.UsageError(
            "declare what the answer leaves with --done, --no-reply, --task TITLE, or --question"
        )
    return _with_drawn_visuals(
        lambda drawn: post_answer(
            destination, text, drawn=drawn, check=message_check, **options
        )
    )


@thread.command("edit", short_help="Edit a message's text, or its thread's title.")
@page_argument(renew=True)
@click.argument("message", metavar="MESSAGE")
@body_options("the replacement text")
@click.option(
    "--title",
    help="rename MESSAGE's thread: a few words",
)
def thread_edit(
    page_dir: Path, message: str, text: str | None, body_file, title: str | None
) -> dict:
    """Replace the visible text of MESSAGE, an agent-authored comment or reply,
    or with --title rename the thread MESSAGE is in, whoever opened it. --title
    alone leaves the text as it is.

    The replacement may hold HTML, checked as a new message's is. Keep a title
    stable unless the thread's subject changes.
    """
    from leaf.agents.thread import cmd_edit
    from leaf.pages.render_check.messages import message_check

    renames_only = title is not None and text is None and body_file is None
    body = None if renames_only else read_body(text, body_file)
    return {
        "records": cmd_edit(page_dir, message, body, title=title, check=message_check)
    }


@thread.command("resolve", short_help="Resolve a thread as the agent.")
@page_argument(renew=True)
@click.argument("message", metavar="MESSAGE")
def thread_resolve(page_dir: Path, message: str) -> dict:
    """Resolve the thread MESSAGE is in, as the agent.

    The user ordinarily resolves a thread; the Leaf skill's
    references/threads.md says when the agent does.
    """
    from leaf.agents.thread import cmd_resolve

    return cmd_resolve(page_dir, message)


@thread.command("reopen", short_help="Reopen a resolved thread as the agent.")
@page_argument(renew=True)
@click.argument("message", metavar="MESSAGE")
def thread_reopen(page_dir: Path, message: str) -> dict:
    """Reopen the thread MESSAGE is in, as the agent.

    It brings a thread the user resolved back to their list; the Leaf skill's
    references/threads.md says when to.
    """
    from leaf.agents.thread import cmd_reopen

    return cmd_reopen(page_dir, message)


@cli.group(short_help="Create tasks, update work status, and plan.")
def task() -> None:
    """Create tasks, update the status of tasks on your list, and lay out your plan.

    Your list, On <your name>, holds your tasks: each update you owe an answer and
    each task you opened yourself. What waits on the user is a question, asked by a
    widget or a message with --question, never a task. Every write prints the record it appended, one JSON
    line, as `page events` prints it. The Leaf skill's references/conversation-loop.md,
    "Long-running work" and "The On lists", says when to use each.
    """


def _task_text(status: str, text: str | None, prefix: str = "") -> None:
    if status in {"running", "on_hold"} and text is None:
        raise click.UsageError(f"{prefix}{status} requires --text")
    if status in {"waiting", "later"} and text is not None:
        raise click.UsageError(f"{prefix}{status} does not take --text")


@task.command("create", short_help="Create a task of yours.")
@page_argument(renew=True)
@click.argument("subject", metavar="SUBJECT")
@click.option("--title", required=True, help="the task, in a few words")
@click.option(
    "--status",
    type=click.Choice(["waiting", "running", "later", "on_hold"]),
    default="waiting",
    show_default=True,
    help="initial status (mirrors `leaf task status`)",
)
@click.option(
    "--text",
    "detail",
    help=(
        "required with --status running (what you are doing) and --status on_hold "
        "(what you wait on); not used with waiting or later"
    ),
)
@click.option(
    "--gates",
    metavar="WIDGET:ID",
    multiple=True,
    help="keep this widget question (widget:<id>) off On Me until this task "
    "ends; repeatable",
)
def task_create(
    page_dir: Path,
    subject: str,
    title: str,
    status: str,
    detail: str | None,
    gates: tuple[str, ...],
) -> dict:
    """Create a task titled --title on SUBJECT and print it; its `id` names it later.

    SUBJECT is a thread id, an element's id, or `page` for the whole page.
    A thread attachment provides discussion context; replying does not complete
    the task. New tasks start in `waiting` unless `--status` sets `running`
    (with `--text "<line>"`), `later`, or `on_hold` (with `--text "<what>"`),
    mirroring `leaf task status`. To leave the user something to do or answer,
    send a message with --question instead."""
    from leaf.commands.tasks import cmd_create

    _task_text(status, detail, "--status ")
    return cmd_create(page_dir, subject, title, status=status, text=detail, gates=gates)


@task.command("show", short_help="Read one task, including its outcome.")
@page_argument(renew=False)
@click.argument("item", metavar="ID")
def task_show(page_dir: Path, item: str) -> dict:
    """Read ID on PAGE, even after it ends or the server stops. This reads the
    active revision; it activates no saved source, claims no page and acknowledges
    no input."""
    from leaf.commands.tasks import cmd_show

    return cmd_show(page_dir, item)


@task.command("status", short_help="Update a task's status.")
@page_argument(renew=True)
@click.argument("item", metavar="ID")
@click.argument(
    "status",
    type=click.Choice(
        ["running", "waiting", "later", "on_hold", "done", "failed", "dropped"]
    ),
)
@click.option(
    "--text",
    "detail",
    help=(
        "required with running (what you are doing) and on_hold (what you wait on); "
        "optional with done/failed/dropped (where the result is, or why); "
        "not used with waiting or later"
    ),
)
@click.option(
    "--follow",
    type=(str, str),
    metavar="PAGE ID",
    help="with on_hold, also save the other task's page directory and id",
)
@click.option(
    "--gates",
    metavar="WIDGET:ID",
    multiple=True,
    help="with waiting, later, or on_hold: set the widget questions (widget:<id>) "
    "gated off On Me while this task is open; repeatable",
)
def task_status(
    page_dir: Path,
    item: str,
    status: str,
    detail: str | None,
    follow: tuple[str, str] | None,
    gates: tuple[str, ...],
) -> dict:
    """Set the status of ID, an open task's id: the event id of an update you owe an
    answer, or the id of a task you opened.

    \b
    running --text "<line>"   mark the task On it (promotes a later or on_hold
                              task you opened to waiting)
    waiting                   move a task you opened to waiting; clears any start
                              and any on-hold wait
    later                     defer a task you opened to later (no reminder);
                              clears any start and any on-hold wait
    on_hold --text "<what>"   park a task you opened waiting on WHAT (no reminder);
                              clears any start and keeps it in `on_hold` on deliveries;
                              add --follow PAGE ID to save a task reference
    done                      end a task you opened, or settle the task a press on
                              a page widget opened (optional --text "<detail>")
    failed|dropped            end a task you opened (optional --text "<detail>")

    --follow saves the directory and task id without checking either. The directory
    may be unavailable until handoff. When accessible, `leaf task show PAGE ID`
    checks the address.

    A question you asked in a thread is the user's to answer, not a task: once they
    answer it elsewhere, or you see the step it asked for take effect, or it no longer
    applies, resolve its thread with `leaf thread resolve`.
    """
    from leaf.commands.tasks import cmd_status

    _task_text(status, detail)
    following = None
    if follow:
        if status != "on_hold":
            raise click.UsageError("--follow is only used with on_hold")
        # A pasted browser URL could persist its access key in the log and deliveries.
        if any("://" in part for part in follow):
            raise click.UsageError(
                "--follow takes a directory from `leaf page list` and a task id, not a URL"
            )
        page, task_id = follow
        following = {"page": str(page_path(page)), "task": task_id}
    if gates and status not in {"waiting", "later", "on_hold"}:
        raise click.UsageError(
            f"--gates is only used with waiting, later, or on_hold, not {status}"
        )
    return cmd_status(page_dir, item, status, detail, following=following, gates=gates)


@task.command("plan", short_help="Write your plan for the page's work as one outline.")
@page_argument(renew=True)
@body_options("the JSON outline")
def task_plan(page_dir: Path, text: str | None, body_file) -> dict:
    """Replace the page's plan with the JSON list of steps given, in order, and
    print it.

    Each step has a `depth`, 0 for a goal and one more for each level under it. A
    heading has a `title` and groups the steps under it. Every other step is work:
    `task` opens a task with that title in `later`, and `item` names an open
    task's or a question's id. A step shows its item's title and state, and
    a heading is done once its steps are:

    \b
    [{"depth": 0, "title": "Review the pull request"},
     {"depth": 1, "task": "Check the snapshot diffs"},
     {"depth": 1, "item": "<task id>"},
     {"depth": 1, "item": "widget:<widget-id>"}]

    The printed plan names each new task by its id. Update a step's task with
    `leaf task status` (`running`, `waiting`, `later`, `on_hold`, `done`, `failed`,
    `dropped`). Rewrite the plan only when the breakdown changes, naming the steps it
    already holds by `item`; a `task` opens a new task each time. Leaving out an
    open task ends nothing; it stays on your list. `[]` clears the plan."""
    from leaf.commands.tasks import cmd_plan

    steps = json_body(text, body_file)
    return cmd_plan(page_dir, steps)
