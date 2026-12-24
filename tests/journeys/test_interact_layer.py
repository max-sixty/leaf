"""CLI, plugin payload, layer, and customization tests."""

import gc
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.request
import weakref
from pathlib import Path

import pytest
from click.testing import CliRunner
from conftest import LEAF_COMMAND
from interact_support import (
    COMMAND_HUB_PACKAGE,
    COMPOSITE_TIMEOUT,
    PAGE,
    PLUGIN_ROOT,
    ROOT,
    STATED_TIMEOUT,
    TOKEN,
    WIDGET_FIXTURES,
    add_test_widget,
    check,
    fetch,
    install_payload,
    leaf,
    refused_on,
    stamp_version,
    vendored_at_another_protocol,
)
from model.test_interact_layer import PLAIN_PAGE, layer_files, layer_files_of_revision
from model_folds import leaf_page

from leaf.agents import delivery as delivery_model
from leaf.base import files as interact_files
from leaf.base import page_memory
from leaf.commands import cli as cli_model
from leaf.log import event_log as events_model
from leaf.pages import hosting as hosting_model
from leaf.pages import packages as packages_model
from leaf.records.revisioning import activate_source
from leaf.source import layer as layer_model
from leaf.source import revision_artifact as artifact_model
from leaf.source.layer import selected_layer
from leaf.source.registry import storage as registry_storage
from leaf.source.registry.contract import stamp_grammars
from leaf.source.registry.storage import layer_record
from leaf.source.vocabulary import load_registry, page_layer

# What a copy's first command says before uv downloads its environment (`bin/leaf`).
FIRST_RUN = (
    "Leaf's first run downloads its environment, "
    "which can take minutes on a slow line\n"
)


def test_an_installed_payload_is_complete_and_launches_outside_the_checkout(tmp_path):
    commit = "4cb17dc60870"
    installed = install_payload(
        tmp_path / "host" / ".claude" / "plugins" / "cache" / "leaf" / "leaf" / commit
    )

    conflicts = []
    for path in installed.rglob("*"):
        if not path.is_file() or "vendor" in path.parts:
            continue
        try:
            text = path.read_text()
        except UnicodeDecodeError:
            continue
        for line_no, line in enumerate(text.splitlines(), 1):
            if re.match(r"^(<{7}|={7}|>{7})(?: |$)", line):
                conflicts.append(f"{path.relative_to(installed)}:{line_no}")
    assert conflicts == []

    elsewhere = tmp_path / "unrelated-project"
    elsewhere.mkdir()
    work = elsewhere / "work"
    shutil.copytree(COMMAND_HUB_PACKAGE, work)
    selected = ("./work", "diagram", "diff")
    launcher = installed / "bin" / "leaf"
    page = tmp_path / "state" / "page"

    help_result = subprocess.run(
        [launcher, "--help"],
        cwd=elsewhere,
        capture_output=True,
        text=True,
        check=False,
    )
    assert help_result.returncode == 0, help_result.stderr
    assert help_result.stderr == FIRST_RUN
    assert (
        "Build and run interactive pages a session shares with its user."
        in help_result.stdout
    )

    init_result = subprocess.run(
        [
            launcher,
            "page",
            "init",
            *(arg for name in selected for arg in ("--package", name)),
            page,
        ],
        cwd=elsewhere,
        capture_output=True,
        text=True,
        check=False,
    )
    assert init_result.returncode == 0, init_result.stderr
    reference = subprocess.run(
        [launcher, "page", "reference", page],
        cwd=elsewhere,
        capture_output=True,
        text=True,
        check=False,
    )
    assert reference.returncode == 0, reference.stderr
    installed_registry = json.loads(reference.stdout)
    assert "lf-test-plan" in installed_registry
    # The page holds its copy of the project package, so it reads the same anywhere.
    assert installed_registry["$layer"]["packages"] == [
        "./package-copies/work",
        *selected[1:],
    ]
    (page / "index.html").write_text(PAGE)
    publish_result = subprocess.run(
        [
            launcher,
            "page",
            "stamp",
            page,
            "--text",
            "installed-payload smoke",
        ],
        cwd=elsewhere,
        capture_output=True,
        text=True,
        check=False,
    )
    assert publish_result.returncode == 0, publish_result.stderr
    assert interact_files.version_revisions(events_model.read_events(page)) == {1: 1}


@pytest.mark.network
def test_the_launcher_installs_quietly_with_an_empty_cache(tmp_path):
    """First-time installation really downloads the payload's dependencies.

    An empty cache exercises uv's install summary, which `bin/leaf` must silence
    on success, leaving only its own word that the download can take minutes. The
    ordinary installed-payload smoke test uses the setup cache; only this test
    requires an external package index.
    """
    installed = install_payload(tmp_path / "leaf")
    cold = subprocess.run(
        [installed / "bin" / "leaf", "--help"],
        cwd=tmp_path,
        env={**os.environ, "UV_CACHE_DIR": str(tmp_path / "first-run-cache")},
        capture_output=True,
        text=True,
        check=False,
    )
    assert cold.returncode == 0, cold.stderr
    assert cold.stderr == FIRST_RUN
    assert (
        "Build and run interactive pages a session shares with its user." in cold.stdout
    )


def test_page_packages_are_explicit_and_survive_reinitialization(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    home = tmp_path / "home"
    monkeypatch.setenv("HOME", str(home))
    config = tmp_path / "config"
    monkeypatch.setenv("XDG_CONFIG_HOME", str(config))
    runner = CliRunner()
    baseline = tmp_path / "baseline"
    initialized = runner.invoke(cli_model.cli, ["page", "init", str(baseline)])
    assert initialized.exit_code == 0, initialized.output
    user = home / ".config" / "leaf"
    project = tmp_path / ".leaf"
    for package, marker in (
        (user, "user"),
        (project, "project"),
        (config / "leaf", "xdg"),
    ):
        (package / "widgets").mkdir(parents=True)
        (package / "overrides.css").write_text(f":root {{ --{marker}-package: 1; }}\n")
        (package / "widgets" / f"{marker}.js").write_text(f"// {marker}\n")
    page = tmp_path / "page"
    initialized = runner.invoke(cli_model.cli, ["page", "init", str(page)])
    assert initialized.exit_code == 0, initialized.output

    def composed(page):
        layer_2 = layer_record(page)
        assert layer_2 is not None
        return selected_layer(layer_2, page)

    assert composed(page) == composed(baseline)
    assert load_registry(page)["$layer"]["packages"] == []
    assert "/widgets/user.js" not in composed(page).files
    chosen = runner.invoke(
        cli_model.cli,
        [
            "page",
            "init",
            "--package",
            "~/.config/leaf",
            "--package",
            "./.leaf",
            str(page),
        ],
    )
    assert chosen.exit_code == 0, chosen.output
    theme = composed(page).files["/theme.css"].decode()
    # Selected packages follow the kernel in order, and the Layouts close the theme.
    assert (
        theme.index("--user-package")
        < theme.index("--project-package")
        < theme.index("@layer lf-layouts")
    )
    files = composed(page).files
    assert "/widgets/user.js" in files and "/widgets/project.js" in files
    assert "/widgets/xdg.js" not in files
    repeated = runner.invoke(cli_model.cli, ["page", "init", str(page)])
    assert repeated.exit_code == 0, repeated.output
    registry = load_registry(page)
    # The record names the page's copies of the packages selected by path.
    assert registry["$layer"]["packages"] == [
        "./package-copies/leaf",
        "./package-copies/.leaf",
    ]
    assert composed(page).files["/theme.css"].decode() == theme
    cleared = runner.invoke(cli_model.cli, ["page", "init", "--no-packages", str(page)])
    assert cleared.exit_code == 0, cleared.output
    assert composed(page) == composed(baseline)


def test_package_continues_when_the_project_root_is_the_page(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    runner = CliRunner()
    created = runner.invoke(cli_model.cli, ["package", "init", ".leaf"])
    assert created.exit_code == 0, created.output
    initialized = runner.invoke(
        cli_model.cli, ["page", "init", "--package", "./.leaf", "."]
    )
    assert initialized.exit_code == 0, initialized.output
    record = layer_record(tmp_path)

    package = tmp_path / ".leaf"
    add_test_widget(package, "lf-after-init", upgrade=True)
    checked = runner.invoke(cli_model.cli, ["package", "check", ".leaf"])

    assert checked.exit_code == 0, checked.output
    assert layer_record(tmp_path) == record
    assert (package / "widgets" / "lf-after-init.js").is_file()


@pytest.mark.parametrize("name", ["callout", "diagram", "default"])
def test_package_install_replaces_a_name_without_changing_held_readers(
    tmp_path, monkeypatch, name
):
    """Installation publishes one complete snapshot; invalid replacements preserve it.

    This holds for an existing installed name and an override of any bundled name,
    including an explicitly selected default overlay.
    """
    monkeypatch.chdir(tmp_path)
    runner = CliRunner()
    source = tmp_path / "src" / name
    created = runner.invoke(cli_model.cli, ["package", "init", str(source)])
    assert created.exit_code == 0, created.output
    add_test_widget(source, "lf-installed", upgrade=True)
    (source / "overrides.css").write_text("lf-installed { color: teal; }\n")
    first = runner.invoke(cli_model.cli, ["package", "install", str(source)])
    assert first.exit_code == 0, first.output
    held = layer_model.named_package(name)
    assert held == Path(json.loads(first.output)["package"])
    first_registry = (held / "registry.json").read_bytes()
    (source / "overrides.css").write_text("lf-installed { color: purple; }\n")
    source_registry = source / "registry.json"
    updated = json.loads(source_registry.read_text())
    updated["lf-installed"]["description"] = "Replacement snapshot."
    source_registry.write_text(json.dumps(updated))
    replace = packages_model.os.replace
    observations = []

    def at_publication(staged, destination):
        if Path(staged).name == "selection":
            observations.append(layer_model.named_package(name))
            assert (
                held / "overrides.css"
            ).read_text() == "lf-installed { color: teal; }\n"
        replace(staged, destination)
        if Path(staged).name == "selection":
            observations.append(layer_model.named_package(name))

    with monkeypatch.context() as publication:
        publication.setattr(packages_model.os, "replace", at_publication)
        second = runner.invoke(cli_model.cli, ["package", "install", str(source)])
    assert second.exit_code == 0, second.output
    current = layer_model.named_package(name)
    assert observations == [held, current] and held != current
    assert (held / "registry.json").read_bytes() == first_registry
    assert (held / "overrides.css").read_text() == "lf-installed { color: teal; }\n"
    assert current is not None
    assert (
        json.loads((current / "registry.json").read_text())["lf-installed"][
            "description"
        ]
        == "Replacement snapshot."
    )
    assert (
        current / "overrides.css"
    ).read_text() == "lf-installed { color: purple; }\n"

    page = tmp_path / "page"
    vendored = runner.invoke(
        cli_model.cli, ["page", "init", "--package", name, str(page)]
    )
    assert vendored.exit_code == 0, vendored.output
    assert load_registry(page)["lf-installed"]["description"] == "Replacement snapshot."
    layer_3 = layer_record(page)
    assert layer_3 is not None
    theme = selected_layer(layer_3, page).files["/theme.css"].decode()
    assert "lf-installed { color: purple; }" in theme
    (source / "overrides.css").write_text(".bad { color: red; } }\n")
    refused = runner.invoke(cli_model.cli, ["package", "install", str(source)])
    assert refused.exit_code != 0 and "syntax error" in refused.output
    assert layer_model.named_package(name) == current
    assert (
        current / "overrides.css"
    ).read_text() == "lf-installed { color: purple; }\n"


def test_a_package_installed_under_a_running_server_reloads_its_tabs(
    tmp_path, monkeypatch
):
    """`package install` points a name a served page selects at a new snapshot, and
    the server already running reads the page in it from then on (`layer-registry.md`,
    "Layer identity"). Every reading a tab compares, the answer's `Leaf-Layer`, the
    state's layer, the registry its probe reads and the document it reloads into,
    names one new identity, so the page's open tabs reload onto the new bytes; and
    the server admits and projects the user's actions in the new package's
    declarations, so a verb it renamed is the one a reloaded tab can send, and an
    action taken in the old name stands in history only. A name Leaf ships counts its
    bytes once the user installs over it, and an install of the same bytes leaves the
    identity, and the tabs, alone."""
    monkeypatch.chdir(tmp_path)
    source = tmp_path / "ui"
    assert leaf("package", "init", source, "--widget", "lf-signal").exit_code == 0
    registry = json.loads((source / "registry.json").read_text())
    module = (source / "widgets" / "lf-signal.js").read_text()

    def declare(verb):
        """The starter widget, its one verb named `verb`."""
        registry["lf-signal"]["verbs"] = {
            verb: registry["lf-signal"]["verbs"].pop(
                next(iter(registry["lf-signal"]["verbs"]))
            )
        }
        (source / "registry.json").write_text(json.dumps(registry))
        (source / "widgets" / "lf-signal.js").write_text(module.replace("choose", verb))
        assert leaf("package", "install", source).exit_code == 0

    page = tmp_path / "page"
    assert leaf("page", "init", "--package", "ui", page).exit_code == 0
    (page / "index.html").write_text(leaf_page("Installed", "<p>Words.</p>"))
    assert activate_source(page).error is None

    with hosting_model.TemporaryPageServer(page, token=TOKEN) as server:

        def read(path):
            with urllib.request.urlopen(f"{server.origin}{path}?t={TOKEN}") as answer:
                return answer.headers["Leaf-Layer"], answer.read().decode()

        def identity():
            """The one identity every reading a tab compares names."""
            state_layer, state = read("/api/state")
            probe_layer, served = read("/registry.json")
            document = re.search(r'data-lf-layer="([^"]+)"', read("/")[1])
            assert document is not None
            readings = {
                state_layer,
                json.loads(state)["layer"]["identity"],
                probe_layer,
                json.loads(served)["$layer"]["identity"],
                document[1],
            }
            assert len(readings) == 1, readings
            return readings.pop()

        presses = iter(range(100))

        def act(verb):
            """The server's answer to the user pressing `lf-signal` with `verb`, in
            a press of its own."""
            return fetch(
                f"{server.origin}/api/event",
                data=json.dumps(
                    {
                        "kind": "action",
                        "widget": "signal",
                        "verb": verb,
                        "detail": {"value": "yes"},
                        "revision": 2,
                        "attempt": f"press-{next(presses):011}",
                    }
                ).encode(),
            )

        def in_force():
            """The verbs of the actions the page's projection holds in force."""
            state = json.loads(read("/api/state")[1])
            entries = state["browser"]["views"]["2"]["document"]["projection"]
            return [
                entry["event"]["verb"]
                for entry in entries["entries"]
                if entry["in_force"]
            ]

        bundled = identity()
        declare("first")
        installed = identity()
        assert installed != bundled
        assert leaf("package", "install", source).exit_code == 0
        assert identity() == installed

        (page / "index.html").write_text(
            leaf_page("Installed", '<p>Words.</p><lf-signal id="signal"></lf-signal>')
        )
        assert activate_source(page).revision == 2
        assert act("first")[0] == 200
        assert in_force() == ["first"]

        declare("second")
        assert identity() not in (installed, bundled)
        assert in_force() == []
        status, refused = act("first")
        assert status == 400 and refused_on(refused).code == "undeclared-verb"
        assert act("second")[0] == 200
        assert in_force() == ["second"]


def test_package_writers_only_wait_for_contract_destinations_they_share(
    tmp_path, monkeypatch, spawn
):
    """An unrelated package proceeds while registry aliases and installs wait,
    even from environments with different state and temporary homes. Observe the
    real child lock's nonblocking refusal rather than infer waiting from a delay.
    """
    monkeypatch.chdir(tmp_path)
    package = tmp_path / "package"
    packages_model.cmd_package_init(package)
    alias = tmp_path / "alias"
    alias.symlink_to(package, target_is_directory=True)
    registry_alias = tmp_path / "registry-alias"
    packages_model.cmd_package_init(registry_alias)
    (registry_alias / "registry.json").unlink()
    (registry_alias / "registry.json").symlink_to(package / "registry.json")
    (registry_alias / "widgets").symlink_to(
        package / "widgets", target_is_directory=True
    )
    other_state = tmp_path / "other-state"
    other_tmp = tmp_path / "other-tmp"
    other_tmp.mkdir()
    environment = os.environ | {
        "XDG_STATE_HOME": str(other_state),
        "TMPDIR": str(other_tmp),
    }
    observe = """
import contextlib
import fcntl
import sys
from leaf.commands import cli
from leaf.base import locations
real_lock = locations.flocked
@contextlib.contextmanager
def observed(path):
    with open(path, "a+b") as probe:
        try:
            fcntl.flock(probe, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print("waiting on shared destination", flush=True)
    with real_lock(path) as held:
        yield held
locations.flocked = observed
cli.cli.main(args=sys.argv[1:], standalone_mode=False)
"""
    routes = [package, alias, registry_alias]
    case_path = package.with_name(package.name.swapcase())
    if case_path.exists() and package.samefile(case_path):
        routes.append(case_path)
    for index, destination in enumerate(routes):
        widget = f"lf-parallel-{index}"
        with packages_model.package_write_lock(package):
            other = (
                package / "vendor" / "nested"
                if index == 0
                else tmp_path / f"other-{index}"
            )
            independent = subprocess.run(
                [*LEAF_COMMAND, "package", "init", str(other)],
                env=environment,
                capture_output=True,
                text=True,
                timeout=STATED_TIMEOUT,
                check=False,
            )
            assert independent.returncode == 0, independent.stdout + independent.stderr
            child = spawn(
                [
                    sys.executable,
                    "-c",
                    observe,
                    "package",
                    "init",
                    str(destination),
                    "--widget",
                    widget,
                ],
                env=environment,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
            )
            assert child.stdout.readline().strip() == "waiting on shared destination"
        out, err = child.communicate(timeout=STATED_TIMEOUT)
        assert child.returncode == 0, out + err
    assert set(json.loads((package / "registry.json").read_text())) == {
        f"lf-parallel-{index}" for index in range(len(routes))
    }

    for held_package in (
        package,
        other_state / "leaf" / "packages" / "locks" / package.name,
    ):
        with packages_model.package_write_lock(held_package):
            installing = spawn(
                [sys.executable, "-c", observe, "package", "install", str(package)],
                env=environment,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
            )
            assert (
                installing.stdout.readline().strip() == "waiting on shared destination"
            )
        out, err = installing.communicate(timeout=STATED_TIMEOUT)
        assert installing.returncode == 0, out + err


def test_package_is_the_unit_that_init_creates_checks_and_vendors(
    tmp_path, monkeypatch
):
    monkeypatch.chdir(tmp_path)
    runner = CliRunner()

    created = runner.invoke(cli_model.cli, ["package", "init", ".leaf"])
    assert created.exit_code == 0, created.output

    package = tmp_path / ".leaf"
    # Only the registry and the sheet a theme's or a widget's rules go in; the author
    # adds any other part of the layout when it has something to hold.
    assert sorted(path.name for path in package.iterdir()) == [
        "defaults.css",
        "registry.json",
    ]
    assert json.loads((package / "registry.json").read_text()) == {}

    entry = add_test_widget(package, "lf-callout", upgrade=True)
    (package / "overrides.css").write_text(".callout-note { font-weight: bold; }\n")
    (package / "instructions").mkdir()
    (package / "vendor").mkdir()
    (package / "instructions" / "author.md").write_text(
        "# Callouts\n\nUse them for short notices.\n"
    )
    (package / "widgets" / "callout-format.js").write_text(
        'export const label = "Heads up";\n'
    )
    (package / "vendor" / "callout-schema.json").write_text('{"kind":"callout"}\n')

    checked = runner.invoke(cli_model.cli, ["package", "check", ".leaf"])
    assert checked.exit_code == 0, checked.output

    page = tmp_path / "page"
    initialized = runner.invoke(
        cli_model.cli, ["page", "init", "--package", "./.leaf", str(page)]
    )
    assert initialized.exit_code == 0, initialized.output
    layer_5 = layer_record(page)
    assert layer_5 is not None
    layer = selected_layer(layer_5, page)
    # The package's widget rule reaches the page among its defaults, unscoped.
    theme = layer.files["/theme.css"].decode()
    assert "lf-callout {\n  display: block;" in theme
    assert theme.index("lf-callout {") < theme.index("@layer lf-overrides")
    # The package's entry, as composition completes it.
    assert (
        load_registry(page)["lf-callout"]
        == stamp_grammars({"lf-callout": entry})["lf-callout"]
    )
    ref = subprocess.run(
        [*LEAF_COMMAND, "page", "reference", str(page)],
        capture_output=True,
        text=True,
        timeout=STATED_TIMEOUT,
        check=False,
    )
    assert ref.returncode == 0, ref.stderr + ref.stdout
    assert (
        "Use them for short notices."
        in json.loads(ref.stdout)["$instructions"]["author"][".leaf"]
    )
    assert "/widgets/lf-callout.js" in layer.files
    assert (
        layer.files["/widgets/callout-format.js"]
        == (package / "widgets" / "callout-format.js").read_bytes()
    )
    assert (
        layer.files["/vendor/callout-schema.json"]
        == (package / "vendor" / "callout-schema.json").read_bytes()
    )

    (page / "index.html").write_text(
        PAGE.replace(
            "<h2>Plan</h2>",
            '<h2>Plan</h2><lf-callout id="custom-note">'
            "<strong>Heads up</strong> Custom project instructions."
            "</lf-callout>",
        )
    )
    result = check(page)
    assert result.exit_code == 0, result.output


def _replying_after(page, server, edit):
    """Reply to a user comment after `edit` changes what the page's layer records,
    as a Leaf update leaves it, and return the command's result."""
    stamp_version(page)
    code, response = fetch(
        f"{server}/api/event",
        data=json.dumps({"kind": "comment", "revision": 1, "text": "Hello"}).encode(),
    )
    assert code == 200, response
    woke = CliRunner().invoke(cli_model.cli, ["wait", str(page)])
    assert woke.exit_code == 0, woke.output
    envelope = json.loads(woke.output)
    delivery_model.receive(envelope, "s1")
    reference = envelope["batches"][0]["events"][0]["answer"]["ref"]
    edit(page)
    # A process of its own, as the agent's next command is, so it reads the page as
    # edited rather than as this one remembers it (`page_memory`).
    return subprocess.run(
        [
            *LEAF_COMMAND,
            "thread",
            "reply",
            reference,
            "--ephemeral",
            "--text",
            "Hi",
        ],
        capture_output=True,
        text=True,
        timeout=STATED_TIMEOUT,
        check=False,
    )


def test_a_command_re_vendors_its_sessions_page_an_older_leaf_vendored(
    claimed, server, tmp_path
):
    """A reply through a reference names no page, so it is refused on a page an older
    Leaf vendored, naming the re-vendor. Reads leave the layer as it was, `page
    state` refusing the page as at another page protocol. The session's next write
    naming the page makes that re-vendor itself (`vendoring.renew_layer`), restarting
    the server at its address, and the reply then goes."""
    replied = _replying_after(claimed, server, vendored_at_another_protocol)
    assert replied.returncode != 0, replied.stdout
    assert f"leaf page init {claimed}" in json.loads(replied.stdout)["error"]
    recorded = (claimed / schema_model.LAYER_FILE).read_bytes()
    read = subprocess.run(
        [*LEAF_COMMAND, "page", "state", str(claimed)],
        capture_output=True,
        text=True,
        timeout=STATED_TIMEOUT,
        check=False,
    )
    assert read.returncode != 0, read.stdout
    assert "page protocol" in read.stdout + read.stderr
    subprocess.run(
        [
            *LEAF_COMMAND,
            "page",
            "export",
            str(claimed),
            "--out",
            str(tmp_path / "export.html"),
            "--runtime",
        ],
        capture_output=True,
        text=True,
        timeout=STATED_TIMEOUT,
        check=False,
    )
    assert (claimed / schema_model.LAYER_FILE).read_bytes() == recorded
    for command in (["page", "claim", str(claimed)], replied.args[len(LEAF_COMMAND) :]):
        ran = subprocess.run(
            [*LEAF_COMMAND, *command],
            capture_output=True,
            text=True,
            timeout=STATED_TIMEOUT,
            check=False,
        )
        assert ran.returncode == 0, ran.stderr
        assert "re-initialized" not in ran.stdout + ran.stderr
        assert "older page protocol" not in ran.stdout + ran.stderr
    assert fetch(f"{server}/api/state")[0] == 200


from leaf.base import schema as schema_model
from leaf.pages import vendoring as vendoring_model
from leaf.source import vocabulary as vocabulary_model


def test_read_commands_leave_an_older_page_and_its_server_alone(claimed, server):
    """A read by another session cannot take a held page across a protocol bump."""
    stamp_version(claimed)
    vendored_at_another_protocol(claimed)
    revisions = interact_files.list_revisions(claimed)
    recorded = (claimed / schema_model.LAYER_FILE).read_bytes()
    for command in (
        ["page", "state", str(claimed)],
        ["page", "events", str(claimed)],
        ["page", "reference", str(claimed)],
        ["page", "check", str(claimed)],
    ):
        subprocess.run(
            [*LEAF_COMMAND, *command],
            capture_output=True,
            text=True,
            timeout=STATED_TIMEOUT,
            check=False,
            env={**os.environ, "CLAUDE_CODE_SESSION_ID": "s2"},
        )
        same_record = (claimed / schema_model.LAYER_FILE).read_bytes() == recorded
        assert same_record, command
        assert interact_files.list_revisions(claimed) == revisions
        assert fetch(f"{server}/api/state")[0] == 200
    assert vendoring_model.renew_layer(claimed, None) is None
    assert (claimed / schema_model.LAYER_FILE).read_bytes() == recorded


def test_package_check_and_page_init_refuse_an_upgraded_widget_without_its_module(
    tmp_path, monkeypatch
):
    monkeypatch.chdir(tmp_path)
    runner = CliRunner()
    created = runner.invoke(cli_model.cli, ["package", "init", ".leaf"])
    assert created.exit_code == 0, created.output
    add_test_widget(tmp_path / ".leaf", "lf-unfinished")

    registry_path = tmp_path / ".leaf" / "registry.json"
    registry = json.loads(registry_path.read_text())
    registry["lf-unfinished"]["verbatim"] = True
    registry_path.write_text(json.dumps(registry))

    for args in (
        ["package", "check", ".leaf"],
        ["page", "init", "--package", "./.leaf", str(tmp_path / "page")],
    ):
        result = runner.invoke(cli_model.cli, args)
        assert result.exit_code != 0
        assert "widgets/lf-unfinished.js" in result.output


def test_package_install_makes_a_source_selectable_by_name(tmp_path, monkeypatch):
    """An installed package is a bundled one kept somewhere else.

    The store holds the package contract and none of the rest of the author's
    working directory, and the page reads the store rather than the source, which
    is gone by the time it is vendored.
    """
    monkeypatch.chdir(tmp_path)
    runner = CliRunner()
    source = tmp_path / "src" / "callout"
    created = runner.invoke(cli_model.cli, ["package", "init", str(source)])
    assert created.exit_code == 0, created.output
    add_test_widget(source, "lf-callout", upgrade=True)
    (source / "README.md").write_text("How to work on this package.\n")
    (source / "spec").mkdir()
    (source / "spec" / "case.txt").write_text("the author's own test\n")

    installed = runner.invoke(cli_model.cli, ["package", "install", str(source)])

    assert installed.exit_code == 0, installed.output
    stored = Path(json.loads(installed.output)["package"])
    assert layer_model.named_package("callout") == stored
    assert sorted(path.name for path in stored.iterdir()) == [
        "defaults.css",
        "registry.json",
        "widgets",
    ]

    shutil.rmtree(source)
    page = tmp_path / "page"
    vendored = runner.invoke(
        cli_model.cli, ["page", "init", "--package", "callout", str(page)]
    )

    assert vendored.exit_code == 0, vendored.output
    registry = vocabulary_model.load_registry(page)
    assert registry["$layer"]["packages"] == ["callout"]
    assert "lf-callout" in registry
    assert "/widgets/lf-callout.js" in layer_files(page)


def test_package_init_widget_merges_an_existing_package(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    runner = CliRunner()
    package = tmp_path / ".leaf"
    initialized = runner.invoke(cli_model.cli, ["package", "init", ".leaf"])
    assert initialized.exit_code == 0, initialized.output
    existing = add_test_widget(package, "lf-existing")
    instructions = package / "instructions" / "author.md"
    instructions.parent.mkdir()
    instructions.write_text("Keep this package instructions.\n")
    helper = package / "widgets" / "existing-helper.js"
    helper.parent.mkdir(exist_ok=True)
    helper.write_text("export const existing = true;\n")
    theme = (package / "defaults.css").read_bytes()

    result = runner.invoke(
        cli_model.cli,
        ["package", "init", ".leaf", "--widget", "lf-added-note"],
    )

    assert result.exit_code == 0, result.output
    registry = json.loads((package / "registry.json").read_text())
    assert registry["lf-existing"] == existing
    assert "lf-added-note" in registry
    # The package keeps the rules it had, and the starter's rule follows them.
    styles = (package / "defaults.css").read_bytes()
    assert styles.startswith(theme.rstrip())
    assert styles.endswith(packages_model.starter_widget_styles("lf-added-note"))
    assert instructions.read_text() == "Keep this package instructions.\n"
    assert helper.read_text() == "export const existing = true;\n"


def test_a_revision_reads_its_package_copy_after_the_selection_moves_on(
    tmp_path, monkeypatch
):
    """A saved version keeps the package it was written with: dropping the package
    from the selection leaves its copy for the revisions that name it, and an edit to
    the package reaches them at a new address, never under one a browser cached, and
    in a new layer identity, which an open document reloads on."""
    from leaf.source.revision_artifact import read_artifact
    from leaf.source.runtime_selection import execution_identity

    monkeypatch.chdir(tmp_path)
    custom = tmp_path / "custom"
    (custom / "widgets").mkdir(parents=True)
    (custom / "widgets" / "helper.js").write_text("export const value = 1;\n")
    page = tmp_path / "page"
    init = ["page", "init", "--package", "./custom", str(page)]
    assert CliRunner().invoke(cli_model.cli, init).exit_code == 0
    (page / "index.html").write_text(PLAIN_PAGE)
    assert activate_source(page).error is None
    first = execution_identity(read_artifact(page, 1))
    identity = page_layer(page, 1)["identity"]

    (custom / "widgets" / "helper.js").write_text("export const value = 2;\n")
    assert CliRunner().invoke(cli_model.cli, init).exit_code == 0
    assert execution_identity(read_artifact(page, 1)) != first
    assert page_layer(page, 1)["identity"] != identity

    cleared = CliRunner().invoke(
        cli_model.cli, ["page", "init", "--no-packages", str(page)]
    )
    assert cleared.exit_code == 0, cleared.output
    assert registry_storage.layer_packages(page) == []
    assert "/widgets/helper.js" in layer_files_of_revision(page, 1)


def test_package_instructions_do_not_change_a_revisions_browser_address(
    tmp_path, monkeypatch
):
    from leaf.source.revision_artifact import read_artifact
    from leaf.source.runtime_selection import executing

    monkeypatch.chdir(tmp_path)
    custom = tmp_path / "custom"
    (custom / "instructions").mkdir(parents=True)
    (custom / "instructions" / "author.md").write_text("Initial instructions.\n")
    page = tmp_path / "page"
    init = ["page", "init", "--package", "./custom", str(page)]
    assert CliRunner().invoke(cli_model.cli, init).exit_code == 0
    (page / "index.html").write_text(PLAIN_PAGE)
    assert activate_source(page).error is None
    artifact = read_artifact(page, 1)
    first = executing(artifact)

    (custom / "instructions" / "author.md").write_text("Revised instructions.\n")
    assert CliRunner().invoke(cli_model.cli, init).exit_code == 0
    second = executing(artifact)

    assert second.package_copies != first.package_copies
    assert second.resources == first.resources
    assert second.identity == first.identity


def test_a_layer_that_reads_a_pages_copy_lasts_as_long_as_the_pages_memory(
    tmp_path, monkeypatch
):
    """A layer that reads a page's own copy of a package is kept in the page's memory
    beside the copy's stamp (`layer._held`). Each `page init` that replaces the copy
    replaces that layer rather than keeping another beside it, so a process holds one
    layer for the page however often its package is edited, and none once it drops
    the page's memory. Forgetting the shared layers forgets it too."""
    monkeypatch.chdir(tmp_path)
    package = tmp_path / "notes"
    package.mkdir()
    (package / "registry.json").write_text("{}")
    page = tmp_path / "page"
    kept = weakref.WeakSet()
    for edit in range(3):
        sheet = f".note {{ --edit: {edit}; }}"
        (package / "defaults.css").write_text(sheet + "\n")
        made = CliRunner().invoke(
            cli_model.cli, ["page", "init", "--package", "./notes", str(page)]
        )
        assert made.exit_code == 0, made.output
        record = registry_storage.layer_record(page)
        assert record is not None
        layer = layer_model.selected_layer(record, page)
        assert sheet in layer.files["/theme.css"].decode()
        kept.add(layer)
    del layer
    gc.collect()
    assert len(kept) == 1

    # A process that forgets the tree it read, as a preview does between servers
    # (`layer.forget_layers`), composes the page's layer again.
    [before] = kept
    layer_model.forget_layers()
    after = layer_model.selected_layer(record, page)
    assert after is not before
    kept.add(after)
    del before, after
    gc.collect()
    assert len(kept) == 1

    for n in range(page_memory.PageMemories.LIMIT):
        page_memory.memory_of(tmp_path / f"other-{n}")
    gc.collect()
    assert len(kept) == 0


def test_package_list_describes_each_selectable_package_in_its_own_words(tmp_path):
    """`package list` names bundled and installed packages — including `default`
    (`always: true`) with its entries and contracts — described by the first
    paragraph of each package's author instructions, with an installed package
    overriding the bundled one whose name it takes."""
    team = tmp_path / "src" / "team-charts"
    packages_model.cmd_package_init(team, ("lf-trend",))
    (team / "instructions").mkdir(exist_ok=True)
    (team / "instructions" / "author.md").write_text(
        "## When to select it\n\n"
        "Select this package for the analytics team's pages.\n"
        "It charts in their house style.\n\n"
        "Give every chart a label.\n"
    )
    diagram = tmp_path / "src" / "diagram"
    packages_model.cmd_package_init(diagram)
    for source in (team, diagram):
        installed = CliRunner().invoke(
            cli_model.cli, ["package", "install", str(source)]
        )
        assert installed.exit_code == 0, installed.output

    listed = CliRunner().invoke(cli_model.cli, ["package", "list"])

    assert listed.exit_code == 0, listed.output
    packages = {each["name"]: each for each in json.loads(listed.output)["packages"]}
    assert packages["team-charts"] == {
        "name": "team-charts",
        "installed": True,
        "always": False,
        "description": "Select this package for the analytics team's pages. "
        "It charts in their house style.",
        "entries": ["lf-trend"],
        "contracts": [],
    }
    assert packages["diagram"]["installed"] is True
    assert packages["diagram"]["always"] is False
    assert packages["diagram"]["entries"] == []
    assert packages["playwright"]["installed"] is False
    assert "lf-trace" in packages["playwright"]["entries"]
    assert "playwright-trace" in packages["playwright"]["contracts"]
    assert packages["default"]["always"] is True
    assert "lf-options" in packages["default"]["entries"]
    assert "text-document" in packages["default"]["contracts"]


def test_pages_reading_one_shared_layer_keep_their_revisions_vocabularies(
    tmp_path, monkeypatch
):
    """Pages that select the same packages read one layer vocabulary, held for the
    process (`layer._held`). The vocabulary a page's revision is read in is the
    page's reading, kept in the page's memory
    (`revision_artifact._Revisions`): the page's revisions that declare the same share
    one, a vocabulary composed over a replaced layer replaces the one before it, and
    the shared layer keeps none of them once their pages' memories go."""
    monkeypatch.chdir(tmp_path)
    composed: list[weakref.ref] = []
    compose = artifact_model._compose_revision

    class Composition(list):
        """A revision's composed vocabulary and its inputs, held weakly here, as a
        tuple can't be."""

    def watched(*args):
        composition = Composition(compose(*args))
        composed.append(weakref.ref(composition))
        return composition

    def kept() -> int:
        gc.collect()
        return sum(held() is not None for held in composed)

    monkeypatch.setattr(artifact_model, "_compose_revision", watched)
    pages = [tmp_path / f"page-{n}" for n in range(3)]
    for page in pages:
        page.mkdir()
        made = CliRunner().invoke(cli_model.cli, ["page", "init", str(page)])
        assert made.exit_code == 0, made.output
        for version in ("first", "second"):
            (page / "index.html").write_text(
                "<!doctype html><html><head><title>t</title></head>"
                f"<body><main><p>The {version} version.</p></main></body></html>"
            )
            activation = activate_source(page)
            assert activation.error is None, activation.error
    vocabularies = set()
    for page in pages:
        record = registry_storage.layer_record(page)
        assert record is not None
        vocabularies.add(layer_model.selected_vocabulary(record, page))
    assert len(vocabularies) == 1

    def vocabulary(page, revision):
        manifest = artifact_model.read_revision(page, revision).manifest
        return artifact_model.revision_vocabulary(manifest, None, page)

    for page in pages:
        assert vocabulary(page, 1) is vocabulary(page, 2)
    assert kept() == len(pages)

    # A process that forgets the tree it read (`layer.forget_layers`) reads the
    # page's revisions over the layer it composes again.
    before = vocabulary(pages[0], 1)
    layer_model.forget_layers()
    assert vocabulary(pages[0], 1) is not before
    assert kept() == len(pages)

    for n in range(page_memory.PageMemories.LIMIT):
        page_memory.memory_of(tmp_path / f"other-{n}")
    assert kept() == 0


def test_a_widget_module_under_another_name_is_refused(tmp_path, monkeypatch):
    """A module's name is what ties it to its tag, so one a typo or a renamed tag
    left under another name is loaded by nothing, and its widget would draw as plain
    markup. The package check and `page init` name the file; a helper another module
    imports stands."""
    monkeypatch.chdir(tmp_path)
    runner = CliRunner()
    package = tmp_path / ".leaf"
    add_test_widget(package, "lf-callout")
    widgets = package / "widgets"
    widgets.mkdir()
    callout_module = (WIDGET_FIXTURES / "authored-wrapper.js").read_text()
    (widgets / "lf-calout.js").write_text(callout_module)

    for args in (
        ["package", "check", ".leaf"],
        ["page", "init", "--package", "./.leaf", str(tmp_path / "page")],
    ):
        result = runner.invoke(cli_model.cli, args)
        assert result.exit_code != 0
        assert "widgets/lf-calout.js" in result.output

    (widgets / "lf-calout.js").rename(widgets / "lf-callout.js")
    (widgets / "lf-callout-parts.js").write_text("export const parts = [];\n")
    refused = runner.invoke(cli_model.cli, ["package", "check", ".leaf"])
    assert "widgets/lf-callout-parts.js" in refused.output
    (widgets / "lf-callout.js").write_text(
        'import { parts } from "./lf-callout-parts.js";\nvoid parts;\n' + callout_module
    )
    checked = runner.invoke(cli_model.cli, ["package", "check", ".leaf"])
    assert json.loads(checked.output)["status"] == 0, checked.output


def test_package_check_requires_a_non_empty_widget_description(tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    runner = CliRunner()
    created = runner.invoke(cli_model.cli, ["package", "init", ".leaf"])
    assert created.exit_code == 0, created.output
    add_test_widget(tmp_path / ".leaf", "lf-toned-note")
    registry_path = tmp_path / ".leaf" / "registry.json"
    registry = json.loads(registry_path.read_text())
    registry["lf-toned-note"]["description"] = "   "
    registry_path.write_text(json.dumps(registry))

    result = runner.invoke(cli_model.cli, ["package", "check", ".leaf"])

    assert result.exit_code != 0
    # The refusal is the result's one finding.
    report = json.loads(result.stdout)
    assert (report["status"], report["browser"]) == (1, None)
    [refusal] = report["findings"]
    assert (refusal["code"], refusal["at"], refusal["severity"]) == (
        "invalid-declaration",
        "<lf-toned-note>",
        "error",
    )


@pytest.mark.parametrize("collision", ["tag", "module", "lower-layer"])
def test_package_init_widget_refuses_existing_members_without_writing(
    tmp_path, monkeypatch, collision
):
    monkeypatch.chdir(tmp_path)
    runner = CliRunner()
    package = tmp_path / ".leaf"
    initialized = runner.invoke(cli_model.cli, ["package", "init", ".leaf"])
    assert initialized.exit_code == 0, initialized.output
    tag = "lf-existing-note"
    if collision == "tag":
        add_test_widget(package, tag)
    elif collision == "module":
        (package / "widgets").mkdir()
        (package / "widgets" / f"{tag}.js").write_text("// keep this module\n")
    else:
        tag = "lf-options"
    before = {
        path.relative_to(package): path.read_bytes()
        for path in package.rglob("*")
        if path.is_file()
    }

    result = runner.invoke(
        cli_model.cli,
        ["package", "init", ".leaf", "--widget", tag],
    )

    assert result.exit_code != 0
    # A module no tag names is refused before the starter can collide with it.
    assert (
        "nothing loads these modules"
        if collision == "module"
        else "already exists in the composed layer"
    ) in result.output
    assert {
        path.relative_to(package): path.read_bytes()
        for path in package.rglob("*")
        if path.is_file()
    } == before


def test_a_run_keeps_its_temporary_tree_out_of_the_candidate_payload(tmp_path):
    """The one flag that can put a run's fixtures inside the tree is refused.

    `--basetemp` is the whole reachable condition: it is the only way the run's
    temporary tree lands anywhere but `$TMPDIR`, and inside the checkout it would
    hand the payload test (`test_claude_and_codex_load_the_same_plugin_payload`) every
    page the run writes. The refusal happens at
    configure time, so collecting one node id is enough to ask for it, and the
    outside path is the control that says what is refused is where the basetemp
    points rather than the flag itself.
    """

    def collect(basetemp):
        return subprocess.run(
            [
                sys.executable,
                "-m",
                "pytest",
                "-q",
                "--collect-only",
                f"--basetemp={basetemp}",
                "-o",
                f"cache_dir={tmp_path / 'cache'}",
                f"{ROOT / 'tests/model/test_interact_layer.py'}"
                "::test_claude_and_codex_load_the_same_plugin_payload",
            ],
            capture_output=True,
            text=True,
            timeout=COMPOSITE_TIMEOUT,
            check=False,
        )

    inside = PLUGIN_ROOT / "basetemp-under-test"
    refused = collect(inside)
    assert refused.returncode != 0, refused.stdout + refused.stderr
    assert "would count as shipped payload" in refused.stdout + refused.stderr

    assert collect(tmp_path / "outside").returncode == 0


@pytest.mark.parametrize(
    ("package", "markup"),
    [
        (
            str(ROOT / "examples" / "pr-walkthrough.page"),
            '<lf-pr-brief id="pr" source="pr-data"></lf-pr-brief>',
        ),
        (
            "diff",
            (
                '<lf-call-diff id="calls" source="calls-data" for="patch"></lf-call-diff>'
                '<lf-diff id="patch"><pre>diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n'
                "@@ -1 +1 @@\n-old()\n+new()\n</pre></lf-diff>"
            ),
        ),
    ],
)
def test_review_evidence_packages_export_independently(
    tmp_path, monkeypatch, package, markup
):
    """Call navigation and page-owned PR metadata export with their selected declarations."""
    monkeypatch.chdir(tmp_path)
    selection = (
        "./" + os.path.relpath(package, tmp_path)
        if Path(package).is_absolute()
        else package
    )
    page = tmp_path / "review"
    initialized = leaf("page", "init", "--package", selection, page)
    assert initialized.exit_code == 0, initialized.output
    (page / "index.html").write_text(
        "<!doctype html><html><head><title>Review evidence</title></head><body>"
        f'<main><h1 id="title">Review evidence</h1>{markup}</main></body></html>'
    )
    stamped = leaf("page", "stamp", page, "--text", "Review evidence")
    assert stamped.exit_code == 0, stamped.output
    exported = leaf("page", "export", page, "-o", tmp_path / "export.html", "--runtime")
    assert exported.exit_code == 0, exported.output
