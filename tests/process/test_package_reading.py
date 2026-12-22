"""A package is read once: what a check passed is what an install publishes, and a
running server answers from the packages it started with whatever becomes of the
directories they came from."""

import os
import subprocess
import sys

import pytest
from interact_support import STATED_TIMEOUT, install_payload, leaf

from leaf.base.refusals import Refused
from leaf.pages import vendoring
from leaf.source import layer as layer_model
from leaf.source import runtime_selection

# A page whose first version selected other packages than its second, served by a Leaf
# whose tree an update then replaces before anyone opens the first.
OPEN_AN_EARLIER_VERSION = """
import re, shutil, sys, urllib.parse, urllib.request
from pathlib import Path

from leaf.base.schema import ASSETS, BUNDLED_PACKAGES
from leaf.commands.cli import cli
from leaf.pages.hosting import TemporaryPageServer
from leaf.records.revisioning import activate_source
from leaf.source.revision_artifact import revision_path

page = Path("page").absolute()


def version(words, *packages):
    named = [each for name in packages for each in ("--package", name)]
    cli(["page", "init", *named, str(page)], standalone_mode=False)
    (page / "index.html").write_text(
        "<!doctype html><html lang='en'><head><title>t</title></head>"
        f"<body><main><p>{words}</p></main></body></html>"
    )
    activation = activate_source(page)
    assert activation.error is None, activation.error


version("first", "motion", "./project")
version("second", "reading")

from leaf.source.layer import forget_layers

forget_layers()
with TemporaryPageServer(page) as server:
    (BUNDLED_PACKAGES / "motion/defaults.css").write_text(".from-the-update {}")
    if sys.argv[1] == "removed":
        shutil.rmtree(ASSETS)
        shutil.rmtree(BUNDLED_PACKAGES)
    first = f"/revisions/{revision_path(page, 1).name}"
    parts = urllib.parse.urlsplit(server.url)
    address = parts._replace(path=first).geturl()
    opened = urllib.request.build_opener(urllib.request.HTTPCookieProcessor())
    document = opened.open(address).read().decode()
    sheets = re.findall(r'href="([^"]*theme[^"]*css)"', document)
    assert sheets, document
    for sheet in sheets:
        print(opened.open(urllib.parse.urljoin(address, sheet)).read().decode())
"""


@pytest.mark.parametrize("update", ["replaced", "removed"])
def test_an_earlier_version_wears_the_packages_its_server_started_with(
    tmp_path, update
):
    """An update in place replaces the tree a page's server runs from, until its
    successor takes over. A version selecting packages the server hasn't composed yet
    still draws from the copy whose runtime it runs."""
    tree = install_payload(tmp_path / "leaf")
    project = tmp_path / "project"
    (project / "widgets").mkdir(parents=True)
    (project / "widgets/helper.js").write_text(
        'export { Html } from "/vendor/effect-ui.js";\n'
    )
    served = subprocess.run(
        [sys.executable, "-c", OPEN_AN_EARLIER_VERSION, update],
        cwd=tmp_path,
        env=os.environ | {"PYTHONPATH": str(tree / "src")},
        capture_output=True,
        text=True,
        timeout=STATED_TIMEOUT,
        check=False,
    )
    assert served.returncode == 0, f"{served.stdout[-2000:]}{served.stderr}"
    assert ".from-the-update" not in served.stdout
    assert "lf-motion" in served.stdout


def test_page_init_copies_the_bytes_it_composed(tmp_path, monkeypatch):
    """A package edited as `page init` runs reaches the page as it was checked, so a
    sheet no check has read never stands in a page's copy."""
    monkeypatch.chdir(tmp_path)
    package = tmp_path / "project"
    package.mkdir()
    (package / "defaults.css").write_text(".checked { color: red; }\n")
    write = vendoring._write_record

    def edited_meanwhile(page_dir, plan):
        (package / "defaults.css").write_text(".unchecked { color red; }\n")
        write(page_dir, plan)

    monkeypatch.setattr(vendoring, "_write_record", edited_meanwhile)
    made = leaf("page", "init", "--package", "./project", tmp_path / "page")
    assert made.exit_code == 0, made.output
    copy = tmp_path / "page/package-copies/project/defaults.css"
    assert copy.read_text() == ".checked { color: red; }\n"


def test_a_server_starts_beside_a_misshapen_package_its_page_doesnt_select(
    tmp_path, monkeypatch
):
    """An editor's lock file, a link to nowhere, in one shipped package stops only the
    pages that select it."""
    shipped = tmp_path / "packages"
    package = shipped / "draft"
    (package / "widgets").mkdir(parents=True)
    (package / "widgets/.#helper.js").symlink_to("nobody@host")
    monkeypatch.setattr(runtime_selection, "BUNDLED_PACKAGES", shipped)
    assert runtime_selection.read_runtime().identity
    with pytest.raises(Refused, match="must be a file or real directory"):
        layer_model.layer_inputs(("./packages/draft",), tmp_path)
