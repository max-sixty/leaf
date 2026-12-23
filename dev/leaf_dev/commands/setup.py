"""Prepare development dependencies from either a background hook or `wt setup`.

Worktrunk owns background execution and its logs; this command owns the setup
pipeline and its success. Each run asks every installer to bring its part up to date,
and one that finds nothing to do returns quickly, so no readiness record exists to
invalidate. The browsers come last, since most work needs none and a network may refuse
their hosts.

pnpm locks its store and `pinned_assets` its cache. Setup takes a lock of its own for
each of the other things two setups can both write:

- **The machine's browsers and system packages.** Playwright and apt each keep a second
  run out, but Playwright's fails after waiting several minutes, which a download can
  outlast, and apt's fails at once. Behind this lock a setup waits until the one before
  it has finished with them.
- **One checkout's `node_modules`.** pnpm lets two installs write it at once. Behind this
  lock a setup waits for any install already writing this checkout's `node_modules`, so a
  foreground setup returns with a complete install whichever of the two went first. Other
  checkouts' installs run beside it.
"""

import hashlib
import io
import json
import os
import platform
import re
import shlex
import subprocess
import sys
import tarfile
import tempfile
from importlib.metadata import version
from pathlib import Path
from urllib.request import Request, urlopen

import click

from leaf.base.state import flocked, state_home
from leaf_dev import ROOT
from leaf_dev.leaf_assets import pinned_assets

BROWSERS = ("chromium", "webkit", "firefox")
PLAYWRIGHT = ("uv", "run", "--frozen", "playwright")


def run(*command: str, check: bool = True) -> int:
    click.echo(f"$ {shlex.join(command)}")
    return subprocess.run(command, cwd=ROOT, check=check).returncode


def install_system_packages() -> None:
    # Installing Playwright's packages refreshes every apt package list first, which
    # needs sudo and the network, so setup installs them only where one is missing.
    # The dry run asks apt without either.
    if run(*PLAYWRIGHT, "install-deps", "--dry-run", *BROWSERS, check=False):
        run(*PLAYWRIGHT, "install-deps", *BROWSERS)
    # Playwright installs browser libraries, but not the complete DejaVu faces the
    # suite's fixed fontconfig requires, or the sandbox eval authors run in
    # (`leaf_dev.sandbox.linux_sandbox`).
    privilege = () if os.geteuid() == 0 else ("sudo",)
    run(*privilege, "apt-get", "install", "-y", "fonts-dejavu", "bubblewrap")


def fetch_image(path: str) -> bytes:
    url = f"https://mcr.microsoft.com/v2/playwright/{path}"
    kinds = "index.v1+json", "manifest.v1+json"
    accept = ", ".join(f"application/vnd.oci.image.{kind}" for kind in kinds)
    with urlopen(Request(url, headers={"Accept": accept})) as answer:
        return answer.read()


def install_browsers_from_image() -> None:
    """Put the browsers of Playwright's own container image where Playwright looks for
    them. A network that refuses Playwright's download host may allow Microsoft's
    container registry."""
    plan = subprocess.check_output(
        (*PLAYWRIGHT, "install", "--dry-run", *BROWSERS), cwd=ROOT, text=True
    )
    installed = Path(re.findall(r"Install location: +(.+)", plan)[0]).parent
    release = platform.freedesktop_os_release().get("VERSION_CODENAME")
    tag = f"v{version('playwright')}-{release}"
    click.echo(f"Fetching the browsers from mcr.microsoft.com/playwright:{tag}")
    machine = subprocess.check_output(("dpkg", "--print-architecture"), text=True)
    [manifest] = (
        image["digest"]
        for image in json.loads(fetch_image(f"manifests/{tag}"))["manifests"]
        if image["platform"]["architecture"] == machine.strip()
    )
    # The image's last layers hold one browser each.
    layers = json.loads(fetch_image(f"manifests/{manifest}"))["layers"]
    installed.mkdir(parents=True, exist_ok=True)
    for layer in layers[-len(BROWSERS) :]:
        blob = fetch_image(f"blobs/{layer['digest']}")
        if f"sha256:{hashlib.sha256(blob).hexdigest()}" != layer["digest"]:
            raise OSError(f"{layer['digest']} arrived with another checksum")
        # A browser's completion marker unpacks before its files, so each moves into
        # place whole.
        with tempfile.TemporaryDirectory(dir=installed) as raw:
            with tarfile.open(fileobj=io.BytesIO(blob)) as archive:
                archive.extractall(raw, filter="data")
            for browser in Path(raw, "ms-playwright").glob("*-*"):
                if not (installed / browser.name).exists():
                    browser.rename(installed / browser.name)


@click.command()
def setup() -> None:
    """Install this checkout's assets, browsers and Node dependencies.

    Worktrunk's post-start hook runs this in the background. Invoke `wt setup`
    before testing to wait for any install under way and verify the checkout.
    """
    try:
        (ROOT / ".tmp").mkdir(exist_ok=True)
        with flocked(ROOT / ".tmp" / "node_modules.lock"):
            run("pnpm", "install", "--frozen-lockfile")
        click.echo(f"✓ {pinned_assets()}")
        with flocked(state_home() / "browsers.lock"):
            if sys.platform == "linux":
                install_system_packages()
            # Unless told `--no-remove`, Playwright first reads every checkout's
            # Playwright on the machine to remove the browsers none of them uses, and
            # every setup behind this one would wait for that too. A plain
            # `playwright install` reclaims that space.
            #
            # Where CI is set, Playwright reinstalls Chrome on every run, on Linux
            # through apt. Otherwise it installs Chrome only where the host has none.
            #
            # Playwright stops at the first browser it can't install, so each takes a
            # run of its own.
            install = ("env", "CI=", *PLAYWRIGHT, "install", "--no-remove")
            missing = [
                browser
                for browser in (*BROWSERS, "chrome")
                if run(*install, browser, check=False)
            ]
            if sys.platform == "linux" and not set(BROWSERS).isdisjoint(missing):
                try:
                    install_browsers_from_image()
                except OSError as error:
                    click.echo(f"Playwright's container image didn't serve: {error}")
                missing = [
                    browser for browser in missing if run(*install, browser, check=False)
                ]
        if missing:
            raise click.ClickException(
                f"Playwright could not install {', '.join(missing)}. Its output above "
                "names the host each download failed from. The rest of setup finished."
            )
    except subprocess.CalledProcessError as error:
        raise click.ClickException(
            f"{shlex.join(error.cmd)} exited with status {error.returncode}"
        ) from error
    except RuntimeError as error:
        raise click.ClickException(str(error)) from error
