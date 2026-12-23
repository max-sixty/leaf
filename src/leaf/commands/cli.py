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
from leaf.base.state import PLUGIN_ROOT
from leaf.pages.render_check.browser import VARIABLES as BROWSER_VARIABLES


class Reported(NamedTuple):
    """A result that also sets the exit status, as a check's report does."""

    result: dict
    status: int


def resolve_dir(dir_arg: str, *, renew: bool = True) -> Path:
    """The page a command names. A write may renew an older layer for its owning
    session (`vendoring.renew_layer`); reads and service stops leave it alone."""
    from leaf.base.files import refuse_stray_link
    from leaf.log.event_log import initialized
    from leaf.log.observation_log import acting_on

    page_dir = page_path(dir_arg)
    if page_dir.is_file():
        raise click.ClickException(
            f"{page_dir} is a file, and a page is a directory holding index.html;"
            " `leaf page init <directory>` makes one to save this file in"
        )
    refuse_stray_link(page_dir)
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
        "page_dir",
        metavar="PAGE" if required else "[PAGE]",
        type=_Page(renew=renew),
        required=required,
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
    """Build and run interactive pages a session shares with its user.

    PAGE is a page's directory; `leaf page list` prints each one served or claimed. Most
    commands print one JSON object on stdout; one that is refused prints `error` there and
    exits non-zero.

    The Leaf skill says when to use each command and what makes a good page. It is
    skills/leaf/SKILL.md in the directory `leaf --root` prints, with its references/ beside
    it.
    """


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
@click.option("--ended-at", type=int)
def session_end(ended_at: int | None) -> None:
    """End the harness instance named by the JSON payload on stdin.

    Codex stops a session's end hook after 3 seconds, which Leaf's start can outlast on
    a busy machine. So its hook leaves this running and returns, and passes the second
    the session ended (`--ended-at`), since the user may have resumed it by now."""
    from leaf.base.sessions import end_harness_instance
    from leaf.commands.hooks import read_payload

    payload = read_payload()
    if payload.get("hook_event_name") == "SessionEnd":
        end_harness_instance(
            payload.get("session_id") or "",
            # The session ended somewhere in that second, so allow for all of it.
            ended_at=None if ended_at is None else ended_at + 1,
        )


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
@click.option("--harness", required=True)
@click.option("--handshake", type=int, required=True)
def codex_run(codex_path: str, harness: str, handshake: int) -> None:
    """Run the detached adapter child."""
    from leaf.base.detached import Handshake
    from leaf.base.harness import harness_from_argument
    from leaf.base.leases import release_on_termination
    from leaf.commands.codex_run import run_adapter

    release_on_termination()
    # Exiting inside the handshake tells a parent still waiting on it the status.
    with Handshake(handshake) as answer:
        task = harness_from_argument(harness)
        assert task is not None
        sys.exit(run_adapter(task, codex_path, answer))


@cli.group(short_help="Create, check, stamp, and read pages.")
def page() -> None:
    """Create, check, stamp, and read pages.

    The author writes PAGE/index.html and PAGE/page/. A valid save goes live without a
    command where the page is served, and otherwise when a command such as `leaf page
    state` or `leaf thread reply` next activates it. An invalid save leaves the last valid one live; an error only a browser finds
    doesn't make a save invalid."""


@page.command(short_help="Create a page directory or change its packages.")
@click.argument("dir", metavar="PAGE")
@click.option(
    "--package",
    "selected",
    multiple=True,
    metavar="PACKAGE",
    help="a name from `leaf package list`, or a path written ./dir or ~/dir, which is "
    "copied into the page, so name it again after editing it; repeat for each package",
)
@click.option(
    "--no-packages",
    is_flag=True,
    help="select none, so the page has the browser's own look",
)
@click.option(
    "--dry-run",
    is_flag=True,
    help="print whether this would change an existing page, and change nothing",
)
def init(
    dir: str,
    selected: tuple[str, ...],
    no_packages: bool,
    dry_run: bool,
) -> dict:
    """Create a page directory, or change the packages an existing page selects.

    Write the page at PAGE/index.html. --package names every package the page is to
    have, its theme (such as `reading`) first, and replaces any earlier selection, which
    is `layer.packages` in `leaf page state`. With neither --package nor --no-packages, a
    new page has the browser's own look and an existing page keeps its packages. The
    result's `packages` is the selection now in force. A changed selection restarts the
    page's server at the same URL.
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
    """Create a package's registry.json and defaults.css, keeping any file that exists.

    --widget adds a working yes-or-no choice under each TAG to change into your own: its
    declaration in registry.json, its module in widgets/ and its rule in defaults.css.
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
    help="also draw the package's worked examples in a browser and press their controls",
)
def package_check(package_path: Path, render: bool) -> Reported:
    """Check a package on the layer a page would compose it into.

    Prints what `leaf page check` prints and exits 1 on an error. With --render, a finding
    is advice for the widgets' author unless a widget fails, as where a press throws,
    and `browser.screens` names the screens saved of each widget.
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
    """Check the package at SOURCE and install a copy for this user, replacing any
    installed under the same name.

    `leaf page init --package NAME` then selects it by its directory's name. A later edit to
    SOURCE needs another install.
    """
    from leaf.pages.packages import cmd_package_install

    return cmd_package_install(package_path)


@package.command("list", short_help="List bundled and installed packages.")
def package_list() -> dict:
    """Print each package this machine can select, bundled or installed: when to select
    it, the elements it adds (`entries`) and its data contracts. Every page has
    `default` (`always: true`)."""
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

    PACKAGE is a bundled or installed package's name. The script has this command's
    stdin, stdout and exit status, and LEAF_BIN in its environment is this Leaf's
    launcher.
    """
    from leaf.pages.packages import cmd_package_run

    cmd_package_run(name, script, arguments)


@page.command(
    short_help="Check the saved page source.",
    help=(
        "Check PAGE/index.html without making it live.\n\nPrints `findings`, each an "
        "`error`, which exits 1, or `advice`. Reads the markup, then draws the page in "
        "a browser, which runs its code and saves pictures of the top of it at the user's "
        "window, named in `browser.screens`. The browser is Firefox where the user last viewed "
        "the page in it and this host has it, else the executable "
        f"{' or '.join(BROWSER_VARIABLES)} names, else the installed Chrome, else "
        "the first browser on PATH. `browser` says what ran there, and is null where an "
        "error left nothing to draw."
    ),
)
@page_argument(renew=False)
@click.option(
    "--render",
    is_flag=True,
    help="also check the drawn page's layout, from a phone to a wide window, and save "
    "more screens, which takes longer",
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


@page.command(
    "inspect", short_help="Count a page's words and list its CSS and scripts."
)
@page_argument(renew=False)
@click.option(
    "--revision",
    type=click.IntRange(min=1),
    metavar="N",
    help="inspect revision N instead of the saved source",
)
@click.option(
    "--compare-to",
    type=click.IntRange(min=1),
    metavar="N",
    help="also print what changed since revision N",
)
def inspect_page(page_dir: Path, revision: int | None, compare_to: int | None) -> dict:
    """Count the words of a page's source and list its CSS, scripts and own widgets.

    `words` counts prose `shown` on arrival, prose `collapsed` in a closed `<details>` or
    under `hidden`, and words `scanned` in short blocks such as headings and labels; each
    `coverage` says what its counts leave out. These are measurements, not a check.
    Opens no browser and leaves the saved source as it is.
    """
    from leaf.serving.page_inspection import cmd_inspect

    return cmd_inspect(page_dir, revision, compare_to)


@page.command(short_help="Add images, video, or audio to the page.")
@page_argument(renew=True)
@click.argument(
    "files",
    nargs=-1,
    required=True,
    type=click.Path(exists=True, dir_okay=False),
    metavar="FILE...",
)
def media(page_dir: Path, files) -> dict:
    """Copy images, video, or audio into the page and print the path each has there.

    `files` pairs each `source` FILE with the `path` to write in index.html or a message.
    """
    from leaf.serving.media import cmd_media

    return {"files": cmd_media(page_dir, [Path(f) for f in files])}


@page.command(short_help="Print the elements a page may use, and how to use them.")
@page_argument(renew=False)
def reference(page_dir: Path) -> dict:
    """Print the registry PAGE/index.html is checked against: what its packages and the
    page itself declare.

    Keys are element names or CSS selectors. `$` keys hold facts of the whole layer, such
    as `$data.contracts`, and `$instructions` the packages' instructions, by audience
    and then package."""
    from leaf.source.vocabulary import cmd_reference

    return cmd_reference(page_dir)


@page.command("list", short_help="List this machine's pages and who holds each.")
def page_list() -> dict:
    """Print this machine's pages in `pages`: each one a server is serving or a session
    has claimed.

    `page` is the page's directory, `url` its address or null when nothing serves it, and
    `page_key` the id other pages know it by. `restarting` is true while its server
    starts. `claim_session` is the session that claimed it, with its `session_name` and
    `session_cwd`; `session_alive` says whether that session still exists, which it can
    with no process running, since a reply on the page resumes it. A session on an older
    Leaf can read as not alive while it works. A served page also has the number of
    items On Me (`on_user`) and its open and unread `threads`."""
    from leaf.agents.presence import page_list as listing

    return {"pages": listing()}


@page.command(short_help="Print where the page, a thread, or a widget stands.")
@page_argument(renew=False)
@click.argument("target", metavar="[MESSAGE_OR_WIDGET]", required=False)
@click.option(
    "--after",
    type=click.IntRange(min=0),
    metavar="SEQ",
    help="only the thread's messages after this sequence",
)
@click.option(
    "--limit",
    type=click.IntRange(min=1, max=100),
    help="how many of the thread's messages to print (default: 50)",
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
    """Print where the page stands, as one JSON object.

    This first activates the saved source, so a valid save goes live even on a page
    nothing serves; `leaf page events` reads a page without doing so.

    `active` names the live revision and its HTML `file`; `source` has the saved source's
    `digest`, and its `error` where it can't go live. `state` holds the widget actions in
    force and `reports` the workers' reports. `on_lists`, `questions`, `tasks` and `plan`
    say what waits on the user and on you, and `activity.answers` the answers you owe,
    each with the `answer.ref` that `leaf thread reply` takes once its update has been
    delivered. `threads` lists the open threads,
    each with the ids of your messages the user hasn't read (`unread`). `data_bindings`
    gives each data source's contract and the elements that read it. `viewed` is when a
    browser last showed the user the page, in epoch seconds. `omitted` counts the ended
    questions and tasks and the resolved threads that only --all prints.

    MESSAGE_OR_WIDGET is an id. A message prints its thread, with the messages in it; a
    widget prints its element, actions, reports, questions and tasks."""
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
    help="first replace the page's index.html and its whole page/ with DIR's; refused "
    "if the page's source has changed since `leaf page state` printed DIGEST as its "
    "`source.digest`",
)
def stamp(
    page_dir: Path,
    text: str | None,
    body_file,
    replace: tuple[Path, str] | None,
) -> dict:
    """Record the saved source as the page's next version, with a version note.

    The note is required, and the user reads it beside the version. A save goes live
    without a stamp. Refuses a source with an error `leaf page check` finds
    without a browser, or one already stamped, and leaves the page as it was.
    """
    from leaf.records.stamping import cmd_stamp

    return cmd_stamp(
        page_dir,
        read_body(text, body_file),
        replace=replace,
    )


@page.command(short_help="Export a page to one HTML file that opens offline.")
@page_argument(renew=False)
@click.option(
    "-o",
    "--out",
    required=True,
    type=click.Path(dir_okay=False, path_type=Path),
    help="the file to write, replacing any there",
)
@click.option(
    "--version",
    type=click.IntRange(min=1),
    metavar="N",
    help="the version to export (default: latest)",
)
@click.option(
    "--draft",
    is_flag=True,
    help="export the saved source, as the page now shows it, without stamping it; a "
    "save not yet live goes live",
)
@click.option(
    "--runtime",
    is_flag=True,
    help="let the file's reader operate its widgets; adds megabytes",
)
def export(
    page_dir: Path, out: Path, version: int | None, draft: bool, runtime: bool
) -> dict:
    """Export a stamped version or the saved source to one HTML file that opens offline.

    Exports the latest stamped version, which lacks anything saved since, unless
    --version or --draft says otherwise. The file shows the page with the decisions
    recorded on its widgets, and none of the conversation: no threads, tasks, plan or
    version notes. The host's browser draws it once and it holds no script, so its
    widgets don't respond, and every tab and card is shown, one after another. With
    --runtime they respond, and no browser is needed. Prints its `file`, `version` and
    `revision`.
    """
    from leaf.pages.exporting import cmd_export

    return cmd_export(page_dir, out, version, draft=draft, runtime=runtime)


@page.command(short_help="Picture a drawing comment as the user saw it.")
@page_argument(renew=False)
@click.argument("message", metavar="MESSAGE")
def picture(page_dir: Path, message: str) -> dict:
    """Draw the drawing in comment MESSAGE over the page as the user saw it, and print
    the PNG's path as `file`.

    The page is drawn in the host's browser as it stood at the comment, cropped to the
    drawing. Its bound data is as it stands now, and fonts may differ from the user's.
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

    VERB is one of the widget's `verbs` in `leaf page reference` whose `writer` is `agent`,
    and each NAME=VALUE one of its fields: `leaf page report <page> t-parser status
    value=review` moves a task. The page shows the report at once, marked provisional,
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
    help="only the events after this `seq`",
)
@click.option(
    "--follow",
    is_flag=True,
    help="then print each new event as it is appended, until stopped",
)
def events(page_dir: Path, after: int, follow: bool) -> None:
    """Print the page's event log, one JSON record a line, in order of `seq`.

    This only reads: it acknowledges no update, activates no saved source, and works on a
    page another session holds. `leaf page state PAGE MESSAGE_OR_WIDGET` reads what the
    events on one thread or widget add up to.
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
    "--tab", metavar="ID", help="only one browser tab's records, by their `tab`"
)
@click.option(
    "--since",
    metavar="ISO_TIME",
    help="only from this time on, such as 2026-05-04T09:00:00Z",
)
@click.option(
    "--until",
    metavar="ISO_TIME",
    help="only before this time",
)
@click.option(
    "--type",
    "types",
    multiple=True,
    metavar="TYPE",
    help="only records of this `type`, and any `interaction_gap`, which marks lost ones; "
    "repeat for more; an unknown type is not refused",
)
def observations(
    page_dir: Path,
    tab: str | None,
    since: str | None,
    until: str | None,
    types: tuple[str, ...],
) -> None:
    """Print diagnostics, oldest first, one JSON record a line: gestures in the user's
    browser, request timings, `leaf` commands and, as type `event`, the page's event log.

    This acknowledges no update. A gesture's record names the kind of control and the command it ran, and holds typed, pasted or
    selected text only if `full_trace = true` stood in ~/.config/leaf/config.toml when it
    was written.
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


_ALONGSIDE_HELP = "hold PAGE beside the pages this session already holds"


@page.command(short_help="Hold a page, so its updates come to this session.")
# Renew after claiming so taking over an older-protocol page renews it too.
@page_argument(renew=False)
@click.option("--alongside", is_flag=True, help=_ALONGSIDE_HELP)
def claim(page_dir: Path, alongside: bool) -> dict:
    """Claim PAGE for this session, without starting or stopping its server.

    The user's updates there then come to this session. A session that held PAGE loses it
    without being asked, so first see in `leaf page list` whether that session is alive
    (`session_alive`). Activates the saved source, and prints how many items wait on the user
    (`on_user`) and on you (`on_agent`), and why the saved source can't go live
    (`source_error`). Refuses while this session holds another page, unless --alongside.
    """
    from leaf.base.findings import note
    from leaf.base.harness import session_harness
    from leaf.pages.hosting import cmd_claim, handoff_page
    from leaf.pages.vendoring import renew_layer

    result = cmd_claim(page_dir, alongside=alongside)
    if unready := renew_layer(page_dir, session_harness()):
        note(unready)
    return {**result, **handoff_page(page_dir)}


@page.command(short_help="Stop holding a page, whatever is left undone.")
@page_argument(renew=False)
def release(page_dir: Path) -> dict:
    """Drop this session's claim on PAGE, whatever it leaves undone.

    Notes the unread updates, owed answers and open tasks left behind; `leaf page close`
    refuses while any remain. A session server stops once no session holds its page; a
    persistent one keeps running. Works on a page this Leaf can't read. Refuses while
    another session holds PAGE.
    """
    from leaf.pages.hosting import cmd_release

    return cmd_release(page_dir)


@cli.group(short_help="Read a delivery by its id, or confirm one explicitly.")
def delivery() -> None:
    """Read or acknowledge a delivery: user updates that Leaf named by an id, as in a
    `<leaf-delivery>` pointer.

    Acknowledging one marks its updates Delivered for the user."""


@delivery.command(
    "read", short_help="Print a delivery, acknowledging it with the last part."
)
@click.argument("delivery_id", metavar="DELIVERY_ID")
@click.option(
    "--part",
    type=click.IntRange(min=1),
    default=1,
    help="the part to print, of a large delivery",
)
@click.option(
    "--no-ack",
    is_flag=True,
    help="leave the delivery unacknowledged",
)
def delivery_read(delivery_id: str, part: int, no_ack: bool) -> dict:
    """Print DELIVERY_ID and, with its last part, acknowledge it.

    A large delivery prints in parts: run each part's `next` command. Where `ack` is
    still `required`, as for a delivery `leaf wait` printed, `acknowledge` says what to
    run."""
    from leaf.commands.delivery_ack import cmd_delivery_read

    return cmd_delivery_read(delivery_id, part=part, no_ack=no_ack)


@delivery.command("ack", short_help="Acknowledge a delivery explicitly.")
@click.argument("delivery_id", metavar="DELIVERY_ID")
def delivery_ack(delivery_id: str) -> dict:
    """Acknowledge DELIVERY_ID, once every part of it is in your context. Run it where a
    delivery's `acknowledge` names it."""
    from leaf.commands.delivery_ack import cmd_delivery_ack

    return cmd_delivery_ack(delivery_id)


@cli.group(short_help="Create, answer, edit, summarize, or resolve a thread.")
def thread() -> None:
    """Create and answer threads as the agent, and maintain them.

    MESSAGE is the id of any message in the thread; `leaf page state` lists each thread
    by its first message's. A command prints the record it appended, as `leaf page
    events` does; `edit` prints a list of them in `records`."""


@thread.command(
    "summarize",
    short_help="Fold a run of messages under a summary, to shorten a thread.",
)
@page_argument(renew=True)
@click.option(
    "--from",
    "from_message",
    required=True,
    metavar="MESSAGE",
    help="the first message to fold",
)
@click.option(
    "--through",
    "through_message",
    required=True,
    metavar="MESSAGE",
    help="the last message to fold",
)
@body_options("the summary's Markdown")
@click.option(
    "--label", help="a name for the folded messages, shown before the summary"
)
def thread_summarize(
    page_dir: Path,
    from_message: str,
    through_message: str,
    text: str | None,
    body_file,
    label: str | None,
) -> dict:
    """Fold a run of messages in one thread under a summary. The user can unfold them.

    An empty summary, `--text ''`, folds them without words. A later summary that overlaps
    this one replaces it.
    """
    from leaf.agents.thread import cmd_summarize

    return cmd_summarize(
        page_dir,
        from_message,
        through_message,
        read_body(text, body_file),
        label=label,
    )


@cli.group(short_help="Show and edit local text files on a page, live.")
def file() -> None:
    """Let a page read and edit local text files."""


@file.command("bind", short_help="Show a text file live; `data set` stores a copy.")
@page_argument(renew=True)
@click.argument("binding", metavar="ID")
@click.argument("path", type=click.Path(path_type=Path), metavar="PATH")
def file_bind(page_dir: Path, binding: str, path: Path) -> dict:
    """Show the text file at PATH, with every later change to it, in the elements on the
    page that name the source ID, as in `source="ID"`.

    An element that takes JSON, or whose text must stay as it is now, needs a copy from
    `leaf data set` instead. An editor widget on the page can write the file. The file is
    UTF-8 of at most 256 KiB. ID is a lowercase letter, then lowercase letters, digits and
    hyphens."""
    from leaf.source.file_bindings import bind_file

    return bind_file(page_dir, binding, path)


@file.command("unbind", short_help="Take a bound file off a page.")
@page_argument(renew=True)
@click.argument("binding", metavar="ID")
def file_unbind(page_dir: Path, binding: str) -> dict:
    """Stop the page reading or writing ID's file, in open tabs too. The file and the
    edits saved to it stay."""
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
    """Let a page's scripts read an HTTPS API with a credential they never see."""


@connection.command(
    "bind", short_help="Grant authenticated GET access to an HTTPS origin."
)
@page_argument(renew=True)
@click.argument("name")
@click.argument("origin")
@click.option(
    "--credential-env",
    required=True,
    metavar="VARIABLE",
    help="the name of the environment variable holding the credential",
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
    help="text sent before the credential in that header; '' for none",
)
@click.option(
    "--max-requests",
    default=200,
    type=click.IntRange(min=1),
    show_default=True,
    help="requests the page may make until NAME is bound again",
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
    """Let the page send GET requests to ORIGIN, such as https://api.example.com, under
    NAME, with a credential Leaf adds to each.

    The credential is read from the environment now and kept on this host, outside the
    page and its exports. Binding NAME again replaces it and renews its allowance.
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


@cli.group(short_help="Give a page's elements the data they show, JSON or text.")
def data() -> None:
    """Set or remove the values a page's data sources hold."""


@data.command("set", short_help="Store a JSON or text value, kept until set again.")
@page_argument(renew=True)
@click.argument("source", metavar="SOURCE")
@body_options("the value (JSON, or text with --raw)")
@click.option(
    "--contract",
    metavar="CONTRACT",
    help="the contract of a SOURCE that no element on the page names yet",
)
@click.option(
    "--raw",
    is_flag=True,
    help="store the text as it is instead of parsing it as JSON",
)
def data_set(
    page_dir: Path,
    source: str,
    text: str | None,
    body_file,
    contract: str | None,
    raw: bool,
) -> dict:
    """Replace the value of SOURCE, the name elements on the page read their data by, as in
    `source="SOURCE"`.

    A value that doesn't fit the source's contract is refused, saying where. The contract's
    shape is under `$data.contracts` in `leaf page reference`. The page keeps this copy
    whatever becomes of the file it came from.
    """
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


@data.command("clear", short_help="Remove a source's value.")
@page_argument(renew=True)
@click.argument("source", metavar="SOURCE")
def data_clear(page_dir: Path, source: str) -> dict:
    """Remove SOURCE's value. `cleared` is false where it had none."""
    from leaf.records.page_data import cmd_data_clear

    return cmd_data_clear(page_dir, source)


@cli.group(short_help="Start, run, or stop the local server.")
def server() -> None:
    """Start, run, or stop the local server."""


LIFETIMES = {
    "session": "this session claims the page, and the server stops once no live "
    "session holds it (persistent from a shell outside any session)",
    "persistent": "claims nothing; only `leaf server stop` ends it, and every later "
    "start of the page is persistent too",
    "temporary": "a server of its own on loopback, claiming nothing, until interrupted "
    "or until the process that ran this command exits",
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
            help="listen on PORT instead of one the system picks; kept for later starts",
        )(command)
        command = click.option(
            "--host",
            metavar="NAME",
            help="put NAME in the URL and listen on every network, for a user the default "
            "address can't reach; localhost or a loopback address listens on this machine "
            "alone; kept for later starts. The default is `host` in "
            "~/.config/leaf/config.toml, else the address an SSH session arrived at, else "
            "loopback",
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
    """Start a page's server in the background and print its `url`.

    A page already served keeps its URL unless --host or --port changes it. Its server
    restarts only where one of those or --lifetime persistent changes how it serves, or
    where another Leaf started it.

    This session claims the page as `leaf page claim` does, taking it from a session that
    holds it, and the same counts and `source_error` are printed. With --lifetime
    persistent it takes no claim, so also run `leaf page claim` for the page's updates to
    reach you. A claim it already has stands until `leaf page release`.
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

    This blocks, so an agent serving a page to its user runs `leaf server start`. Except
    with --lifetime temporary, a page already served prints that server's URL and exits,
    or replaces that server where --host, --port or --lifetime persistent differs.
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
    """Stop a page's server, leaving any claim on the page. `stopped` is false where none
    ran. `leaf server start` serves it again at the same URL."""
    from leaf.pages.hosting import cmd_stop

    return {"stopped": cmd_stop(page_dir)}


@page.command("close", short_help="Stop holding a page whose work is done.")
@page_argument(renew=True)
def page_close(page_dir: Path) -> dict:
    """Drop this session's claim on a page whose work is done.

    Refuses while updates, workers' reports or page errors are unread, an answer is owed,
    a task of yours is open, or another session holds PAGE. Questions on the user stay
    open and don't prevent it. A session server stops once no session holds its page; a
    persistent one keeps running.
    """
    from leaf.pages.hosting import cmd_close

    return cmd_close(page_dir)


@cli.command(
    short_help="Wait for the user's next updates.",
)
@page_argument(renew=False, required=False)
def wait(page_dir: Path | None) -> int:
    """Wait for the user's next updates on the pages this session holds, or on PAGE alone.
    Prints one page's updates, as a delivery.

    Its `acknowledge` says how to confirm it; `leaf delivery read <id>` prints it again.
    Exits 2 without a delivery where the wait can't go on, with the reason in `findings`,
    as for a PAGE this session doesn't hold. `leaf page events PAGE --follow` watches one
    another session holds."""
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
    "create", short_help="Open a thread on words, an element or the whole page."
)
@page_argument(renew=True)
@click.option("--quote", help="the exact words on the page to anchor the thread to")
@click.option(
    "--element", metavar="ID", help="the element to anchor to, or to find --quote in"
)
@click.option(
    "--part",
    metavar="ID",
    help="a part of the picture --element draws, from its `parts` in `page state`",
)
@body_options("the comment's text")
@click.option(
    "--title",
    required=True,
    help="the thread's subject, in a few words",
)
@click.option(
    "--question",
    is_flag=True,
    help="put the message On Me until the user answers it",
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
    """Open a thread on the words --quote gives or on --element, or, with neither, on the
    page as a whole. The printed record's `id` is the thread's.

    The text is Markdown. HTML in it draws, and is checked before the thread opens. A
    --question is answered by a widget in the text that asks (such as an `lf-options`
    choice), or else by the user's next message in the thread. The saved source goes live
    first, so --quote its words. A quote Leaf doesn't find exactly once in the page's files
    is noted; unless the page as drawn shows it once, the thread stands on its element or,
    with none, in Threads.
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


@thread.command("reply", short_help="Answer an update, or add a message to a thread.")
@click.argument("destination", metavar="REFERENCE_OR_PAGE")
@click.argument("message", metavar="[MESSAGE]", required=False)
@click.option(
    "--done", is_flag=True, help="answer: the reply delivers all that was asked"
)
@click.option(
    "--no-reply",
    is_flag=True,
    help="answer: settle the update with no message, as for thanks",
)
@click.option(
    "--resolve",
    is_flag=True,
    help="then resolve the thread; with --done, --no-reply, or PAGE MESSAGE",
)
@body_options("the reply's text")
@click.option(
    "--emoji",
    metavar="EMOJI",
    help="reply with one emoji, a reaction, in place of text",
)
@click.option(
    "--task",
    metavar="TITLE",
    help="answer: you owe more work; opens a task of yours under the reply's id, not "
    "yet started, which `leaf task status` updates",
)
@click.option(
    "--running",
    metavar="LINE",
    help="with --task: you are on it now; LINE says what you are doing",
)
@click.option(
    "--later",
    is_flag=True,
    help="with --task: put it off, with no reminders",
)
@click.option(
    "--on-hold",
    metavar="WHAT",
    help="with --task: it waits on WHAT, which you don't control, with no reminders",
)
@click.option(
    "--gates",
    metavar="widget:ID",
    multiple=True,
    help="with --task: keep widget ID's question off On Me until the task ends; "
    "repeat for more",
)
@click.option(
    "--ephemeral",
    is_flag=True,
    help="post a one-line progress message, which answers nothing",
)
@click.option(
    "--question",
    metavar="[ID]",
    multiple=True,
    is_flag=False,
    flag_value="",
    callback=_asked_questions,
    help=(
        "answer: the reply asks the user something, and stays On Me until they answer "
        "it; with the ID of a question their reply left standing, ask that again, "
        "repeated for more. Write it after the arguments, or it takes the next one as ID"
    ),
)
@click.option("--quote", help="move the thread onto these exact words on the page")
@click.option(
    "--element", metavar="ID", help="move it onto this element, or find --quote in it"
)
@click.option(
    "--part",
    metavar="ID",
    help="move it onto this part of the picture --element draws",
)
@click.option(
    "--detach", is_flag=True, help="take the thread off the page, leaving it in Threads"
)
def thread_reply(
    destination: str,
    message: str | None,
    done: bool,
    no_reply: bool,
    resolve: bool,
    **options,
) -> dict | None:
    """Answer an update, or add a message to a thread.

    \b
    leaf thread reply REF ...            answers the update whose `answer.ref` is REF, in
                                         its delivery and, once you have received that, in
                                         `activity.answers` in `leaf page state`
    leaf thread reply PAGE MESSAGE ...   adds to MESSAGE's thread, and answers nothing

    An answer needs exactly one of --done, --no-reply, --task and --question, which say
    who acts next. PAGE MESSAGE needs none of them, takes --done only where the
    thread owes no answer, and refuses --no-reply.

    The text is Markdown. HTML in it draws, and is checked before the reply posts. Any reply
    but --ephemeral activates the saved source, and is refused while that is invalid.

    A message reopens a thread you resolved, unless --resolve closes it again. One the user
    resolved stays resolved unless the reply asks something or you run `leaf thread reopen`.
    Only the reply's own record is printed.
    """
    from leaf.agents.delivery import ANSWER_REF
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
            raise click.UsageError(
                f"{' and '.join(declared)} cannot be used together. Give the one that "
                "says who acts next: --question for the user, --task for you, --done for "
                "nobody. An asking widget in the text, such as <lf-options>, asks by itself"
            )
        if declared and options["ephemeral"]:
            raise click.UsageError(
                f"{declared[0]} declares what an answer leaves; progress answers nothing"
            )
    options |= {"done": done, "no_reply": no_reply}
    if message is not None:
        for argument, extra in ((destination, message), (message, destination)):
            if ANSWER_REF.fullmatch(argument):
                raise click.UsageError(
                    f"{argument} is the whole address of an answer, so leave out {extra!r}"
                )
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
    help="the thread's new title, in a few words",
)
def thread_edit(
    page_dir: Path, message: str, text: str | None, body_file, title: str | None
) -> dict:
    """Replace the text of MESSAGE, which you wrote, rename its thread with --title, or
    do both. --title alone leaves the text as it is, and takes a message by anyone.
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
    """Resolve the thread MESSAGE is in.

    This takes the questions asked in it off On Me, as where the user answered one
    elsewhere, and drops any answer you owe there, until the thread is reopened.
    The user ordinarily closes a thread; the Leaf skill's references/threads.md, "Keeping a
    thread current", says when you may. To add a last word in the same step, use `leaf
    thread reply --resolve` instead.
    """
    from leaf.agents.thread import cmd_resolve

    return cmd_resolve(page_dir, message)


@thread.command("reopen", short_help="Reopen a resolved thread as the agent.")
@page_argument(renew=True)
@click.argument("message", metavar="MESSAGE")
def thread_reopen(page_dir: Path, message: str) -> dict:
    """Reopen the thread MESSAGE is in, which puts one the user resolved back in their
    list. It brings back the questions your resolving ended, but not those the user's
    resolving ended. The Leaf skill's
    references/threads.md, "Keeping a thread current", says when to.
    """
    from leaf.agents.thread import cmd_reopen

    return cmd_reopen(page_dir, message)


@cli.group(short_help="Create tasks, update work status, and plan.")
def task() -> None:
    """Create tasks, update the status of tasks on your list, and lay out your plan.

    Your list, On <your name>, holds each update you owe an answer and each task you
    opened. What waits on the user is a question, never a task: ask it with `leaf thread
    create --question` or a widget. A write prints the record it appended. The Leaf skill's
    references/conversation-loop.md, "Long-running work" and "The On lists", says when to use
    each."""


def _task_text(status: str, text: str | None, prefix: str = "") -> None:
    if status in {"running", "on_hold"} and text is None:
        raise click.UsageError(f"{prefix}{status} requires --text")
    if status in {"waiting", "later"} and text is not None:
        raise click.UsageError(f"{prefix}{status} does not take --text")


@task.command("create", short_help="Create a task of yours.")
@page_argument(renew=True)
@click.argument("subject", metavar="SUBJECT")
@click.option("--title", required=True, help="what you will do, in a few words")
@click.option(
    "--status",
    type=click.Choice(["waiting", "running", "later", "on_hold"]),
    default="waiting",
    show_default=True,
    help="where it starts, as `leaf task status` has it",
)
@click.option(
    "--text",
    "detail",
    help=(
        "what you are doing, required with running, or what the task waits on, required "
        "with on_hold"
    ),
)
@click.option(
    "--gates",
    metavar="widget:ID",
    multiple=True,
    help="keep widget ID's question off On Me until this task ends; repeat for more",
)
def task_create(
    page_dir: Path,
    subject: str,
    title: str,
    status: str,
    detail: str | None,
    gates: tuple[str, ...],
) -> dict:
    """Open a task of yours about SUBJECT: the id of a thread or an element, or `page` for
    the whole page. The printed `id` names it from then on.

    A reply in its thread doesn't end it; `leaf task status` does."""
    from leaf.commands.tasks import cmd_create

    _task_text(status, detail, "--status ")
    return cmd_create(page_dir, subject, title, status=status, text=detail, gates=gates)


@task.command("show", short_help="Read one task, including its outcome.")
@page_argument(renew=False)
@click.argument("item", metavar="ID")
def task_show(page_dir: Path, item: str) -> dict:
    """Print one task by ID, ended or not, with its `state` and `outcome`. This only reads,
    so it works on a page another session holds."""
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
        "a line the user reads: what you are doing, required with running; what the task "
        "waits on, required with on_hold; where the result is, or why, with an end"
    ),
)
@click.option(
    "--follow",
    type=(str, str),
    metavar="PAGE ID",
    help="with on_hold: the task it waits on, by its page's directory and id, saved unchecked",
)
@click.option(
    "--gates",
    metavar="widget:ID",
    multiple=True,
    help="with waiting, later, or on_hold: keep widget ID's question off On Me until the "
    "task ends, in place of any named before; repeat for more",
)
def task_status(
    page_dir: Path,
    item: str,
    status: str,
    detail: str | None,
    follow: tuple[str, str] | None,
    gates: tuple[str, ...],
) -> dict:
    """Say where task ID stands.

    \b
    running                   you are on it
    waiting                   to do, not started
    later                     put off, with no reminders
    on_hold                   waits on something you don't control, with no reminders
    done | failed | dropped   ended for good

    ID is a task you opened, or the id of an update from the user. A message of theirs you
    owe an answer takes only running, since `leaf thread reply` ends it; a press on a page
    widget takes running and done. A status replaces the one before, its --text included.
    done is refused while the page's source has an error `leaf page check` finds without
    a browser.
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


@task.command("plan", short_help="Write the plan for the page's work as one outline.")
@page_argument(renew=True)
@body_options("the JSON outline")
def task_plan(page_dir: Path, text: str | None, body_file) -> dict:
    """Write the page's plan, an outline of its work, in place of the one there. It is a
    JSON list of steps in order.

    A step has a `depth`, 0 for a goal and one more for each level under it, and one of:

    \b
    title   a heading, done once the steps under it are
    task    new work: opens a task of yours with this title, in `later`
    item    the id of an open task or a question

    \b
    [{"depth": 0, "title": "Review the pull request"},
     {"depth": 1, "task": "Check the snapshot diffs"},
     {"depth": 1, "item": "<task id>"},
     {"depth": 1, "item": "widget:<widget-id>"}]

    The printed plan names each new task by its id. To change a plan, write it whole and
    name the tasks it holds by `item`, since `task` opens another; `leaf page state` has it
    as `plan`. A task left out stays open. `[]` clears the plan."""
    from leaf.commands.tasks import cmd_plan

    steps = json_body(text, body_file)
    return cmd_plan(page_dir, steps)
