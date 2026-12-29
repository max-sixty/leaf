"""Prepare development dependencies from either a background hook or `wt setup`.

Worktrunk owns background execution and its logs; this command owns the setup
pipeline and its success. Each run asks every installer to bring its part up to date,
and one that finds nothing to do returns quickly, so no readiness record exists to
invalidate. The browsers come last, since most work needs none and a network may refuse
their hosts.

pnpm locks its store and `pinned_assets` its cache. Setup takes a lock of its own for
each of the other things two setups can both write:

- **The machine's Bun runtime.** Two setups installing Bun at once would race on the
  same binary, so `ensure_bun` serializes updates behind `bun.lock` and returns at once
  without locking when `bin/leaf` accepts the host's Bun.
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
from http.client import HTTPException
from pathlib import Path
from urllib.request import Request, urlopen

import click

from leaf_dev import ROOT
from leaf_dev.leaf_assets import pinned_assets
from leaf_dev.page_io import flocked, launcher, leaf_state_home

BROWSERS = ("chromium", "webkit", "firefox")
PLAYWRIGHT = ("uv", "run", "--frozen", "playwright")
# Python's Playwright and Node's are locked apart, and each release drives only the
# browser builds it names, so each installs its own. Where the two agree, the second finds
# nothing to do.
PLAYWRIGHTS = (PLAYWRIGHT, ("pnpm", "exec", "playwright"))
BUN_INSTALL_COMMAND = ("sh", "-c", "curl -fsSL https://bun.sh/install | bash")


def run(*command: str, check: bool = True) -> int:
    click.echo(f"$ {shlex.join(command)}")
    return subprocess.run(command, cwd=ROOT, check=check).returncode


def _check_bun() -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        (str(launcher()), "--root"),
        capture_output=True,
        text=True,
        check=False,
    )


def ensure_bun() -> None:
    """Install or update Bun when `bin/leaf` refuses the host's Bun."""
    check = _check_bun()
    if check.returncode == 0:
        return
    if check.returncode != 127:
        raise click.ClickException(
            check.stderr.strip()
            or f"bin/leaf --root exited with status {check.returncode}"
        )
    with flocked(leaf_state_home() / "bun.lock"):
        if _check_bun().returncode == 0:
            return
        run(*BUN_INSTALL_COMMAND)
        check = _check_bun()
        if check.returncode != 0:
            raise click.ClickException(
                check.stderr.strip()
                or f"bin/leaf --root exited with status {check.returncode}"
            )


def install_system_packages() -> None:
    # Installing Playwright's packages refreshes every apt package list first, which
    # needs sudo and the network, so setup installs them only where one is missing.
    # The dry run asks apt without either.
    if run(*PLAYWRIGHT, "install-deps", "--dry-run", *BROWSERS, check=False):
        run(*PLAYWRIGHT, "install-deps", *BROWSERS)
    # Playwright installs browser libraries, but not the complete DejaVu faces the
    # suite's fixed fontconfig requires, or the sandbox eval authors run in
    # (`dev/ts/lib/harnesses/sandbox.ts`, `linuxSandbox`).
    privilege = () if os.geteuid() == 0 else ("sudo",)
    run(*privilege, "apt-get", "install", "-y", "fonts-dejavu", "bubblewrap")


def fetch_image(path: str) -> bytes:
    url = f"https://mcr.microsoft.com/v2/playwright/{path}"
    accept = {"Accept": "application/vnd.oci.image.manifest.v1+json"}
    with urlopen(Request(url, headers=accept)) as answer:
        return answer.read()


def install_browsers_from_image(playwright: tuple[str, ...]) -> None:
    """Put the browsers of Playwright's own container image where `playwright` looks for
    them. A network that refuses Playwright's download host may allow Microsoft's
    container registry."""
    plan = subprocess.check_output(
        (*playwright, "install", "--dry-run", *BROWSERS), cwd=ROOT, text=True
    )
    installed = Path(re.findall(r"Install location: +(.+)", plan)[0]).parent
    release = platform.freedesktop_os_release().get("VERSION_CODENAME")
    machine = subprocess.check_output(("dpkg", "--print-architecture"), text=True)
    # It prints `Version 1.66.0`.
    version = subprocess.check_output(
        (*playwright, "--version"), cwd=ROOT, text=True
    ).split()[-1]
    tag = f"v{version}-{release}-{machine.strip()}"
    click.echo(f"Fetching the browsers from mcr.microsoft.com/playwright:{tag}")
    # The image's last layers hold one browser each.
    layers = json.loads(fetch_image(f"manifests/{tag}"))["layers"]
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


def install_browsers(playwright: tuple[str, ...]) -> list[str]:
    """Install the browsers `playwright` drives, and return those it couldn't."""
    # Unless told `--no-remove`, Playwright first reads every checkout's Playwright on
    # the machine to remove the browsers none of them uses, and every setup behind this
    # one would wait for that too. A plain `playwright install` reclaims that space.
    #
    # Where CI is set, Playwright reinstalls Chrome on every run, on Linux through apt.
    # Otherwise it installs Chrome only where the host has none.
    install = ("env", "CI=", *playwright, "install", "--no-remove")

    def missing() -> list[str]:
        # Playwright stops at the first browser it can't install, so each takes a run of
        # its own.
        return [
            browser
            for browser in (*BROWSERS, "chrome")
            if run(*install, browser, check=False)
        ]

    refused = missing()
    if sys.platform == "linux" and not set(BROWSERS).isdisjoint(refused):
        try:
            install_browsers_from_image(playwright)
            return missing()
        except (OSError, HTTPException) as error:
            click.echo(f"Playwright's container image didn't serve: {error}")
    return refused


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
        ensure_bun()
        click.echo(f"✓ {pinned_assets()}")
        with flocked(leaf_state_home() / "browsers.lock"):
            if sys.platform == "linux":
                install_system_packages()
            missing = dict.fromkeys(
                browser
                for playwright in PLAYWRIGHTS
                for browser in install_browsers(playwright)
            )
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
